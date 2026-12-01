#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

//! GameBox —— Windows 桌面小游戏集合（Tauri 外壳）
//!
//! 结构：
//!   ui/                       前端壳（游戏库界面）
//!   ui/games/<id>/...         内置游戏，编译进 exe
//!   %APPDATA%/com.zhang.gamebox/games/<id>/...   用户导入的游戏，运行时热插拔
//!
//! 两类游戏统一通过 game:// 协议加载（Windows 上即 http://game.localhost/）：
//!   /g/<folder>/<path>  → 内置资源（编译进 exe）
//!   /u/<folder>/<path>  → 用户数据目录

use percent_encoding::{percent_decode_str, utf8_percent_encode, AsciiSet, NON_ALPHANUMERIC};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::borrow::Cow;
use std::collections::HashSet;
use std::fs;
use std::path::{Component, Path, PathBuf};
use tauri::http::{Response, StatusCode};
use tauri::{AppHandle, AssetResolver, Manager, Wry};

mod session_store;

/// 编译进 exe 的前端资源解析器，setup 时注入到全局状态
struct Embedded(AssetResolver<Wry>);

const BUILTIN_MANIFEST: &str = "games/manifest.json";
const GAME_ORIGIN_BUILTIN: &str = "g";
const GAME_ORIGIN_USER: &str = "u";

/* ----------------------------- 数据模型 ----------------------------- */

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct Entry {
  id: String,
  #[serde(default)]
  name: String,
  #[serde(default)]
  folder: String,
  #[serde(default)]
  subtitle: String,
  #[serde(default)]
  description: String,
  #[serde(default)]
  tags: Vec<String>,
  #[serde(default)]
  accent: String,
  #[serde(default)]
  version: String,
  #[serde(default)]
  entry: Option<String>,
  #[serde(default)]
  cover: Option<String>,
  #[serde(default)]
  hero: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct GameView {
  id: String,
  name: String,
  subtitle: String,
  description: String,
  tags: Vec<String>,
  accent: String,
  version: String,
  entry_url: String,
  cover_url: Option<String>,
  hero_url: Option<String>,
  available: bool,
  builtin: bool,
  stats: Value,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Library {
  games: Vec<GameView>,
  user_dir: String,
  builtin_count: usize,
}

/* ----------------------------- 路径工具 ----------------------------- */

fn data_root(app: &AppHandle) -> Result<PathBuf, String> {
  if let Some(value) = std::env::var_os("GAMEBOX_TEST_DATA_DIR") {
    let dir = PathBuf::from(value);
    if !dir.is_absolute() {
      return Err("GAMEBOX_TEST_DATA_DIR 必须是绝对路径".into());
    }
    return Ok(dir);
  }
  app.path().app_data_dir().map_err(|e| format!("无法定位数据目录: {e}"))
}

fn user_root(app: &AppHandle) -> Result<PathBuf, String> {
  let dir = data_root(app)?.join("games");
  if !dir.exists() {
    fs::create_dir_all(&dir).map_err(|e| format!("创建目录失败: {e}"))?;
  }
  Ok(dir)
}

fn store_file(app: &AppHandle) -> Result<PathBuf, String> {
  let dir = data_root(app)?;
  fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
  Ok(dir.join("library.json"))
}

/// 拒绝 `..` / 绝对路径 / 盘符，防止协议被用来读任意文件
fn safe_join(root: &Path, rel: &str) -> Option<PathBuf> {
  let mut out = root.to_path_buf();
  for part in rel.split(['/', '\\']) {
    if part.is_empty() {
      continue;
    }
    let p = Path::new(part);
    if p.components().any(|c| !matches!(c, Component::Normal(_))) {
      return None;
    }
    out.push(part);
  }
  Some(out)
}

fn entry_name(e: &Entry) -> String {
  e.entry.clone().unwrap_or_else(|| "index.html".into())
}

fn game_url(origin: &str, folder: &str, rel: &str) -> String {
  const SEGMENT: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'_').remove(b'.').remove(b'~');
  let parts = std::iter::once(folder)
    .chain(rel.split(['/', '\\']))
    .map(|part| utf8_percent_encode(part, SEGMENT).to_string())
    .collect::<Vec<_>>();
  format!("http://game.localhost/{origin}/{}", parts.join("/"))
}

fn user_asset_path(root: &Path, uri_path: &str) -> Option<PathBuf> {
  let decoded = percent_decode_str(uri_path).decode_utf8().ok()?;
  safe_join(root, &decoded)
}

/* ----------------------------- 清单读取 ----------------------------- */

fn read_builtin_entries(app: &AppHandle) -> Vec<Entry> {
  let Some(asset) = app.state::<Embedded>().0.get(BUILTIN_MANIFEST.to_string()) else {
    return Vec::new();
  };
  let bytes = asset.bytes().to_vec();
  parse_manifest(&bytes)
}

fn read_user_entries(app: &AppHandle) -> Vec<Entry> {
  let Ok(root) = user_root(app) else { return Vec::new() };
  let file = root.join("manifest.json");
  match fs::read(&file) {
    Ok(bytes) => parse_manifest(&bytes),
    Err(_) => Vec::new(),
  }
}

fn parse_manifest(bytes: &[u8]) -> Vec<Entry> {
  #[derive(Deserialize)]
  struct Wrapper {
    #[serde(default)]
    games: Vec<Entry>,
  }
  serde_json::from_slice::<Wrapper>(bytes)
    .map(|w| w.games)
    .unwrap_or_default()
}

fn write_user_manifest(app: &AppHandle, entries: &[Entry]) -> Result<(), String> {
  let root = user_root(app)?;
  let payload = json!({ "games": entries });
  let text = serde_json::to_string_pretty(&payload).map_err(|e| e.to_string())?;
  fs::write(root.join("manifest.json"), text).map_err(|e| format!("写入清单失败: {e}"))
}

/* ----------------------------- 命令 ----------------------------- */

#[tauri::command]
fn list_games(app: AppHandle) -> Result<Library, String> {
  let store = read_store(app.clone())?;
  let stats_map = store.get("games").cloned().unwrap_or_else(|| json!({}));
  let user_dir = user_root(&app)?;

  let builtin = read_builtin_entries(&app);
  let builtin_count = builtin.len();
  let user = read_user_entries(&app);

  let mut games: Vec<GameView> = Vec::new();
  let mut seen: HashSet<String> = HashSet::new();

  for (entries, origin, is_builtin) in [
    (builtin, GAME_ORIGIN_BUILTIN, true),
    (user, GAME_ORIGIN_USER, false),
  ] {
    for e in entries {
      if e.id.is_empty() || e.folder.is_empty() {
        continue;
      }
      // 用户游戏与内置游戏同 id 时，保留先出现的那个
      if !seen.insert(e.id.clone()) {
        continue;
      }
      let rel = entry_name(&e);
      let (available, cover_url, hero_url) = if is_builtin {
        let resolver = &app.state::<Embedded>().0;
        let ok = resolver.get(format!("games/{}/{}", e.folder, rel)).is_some();
        let cover = e.cover.clone().and_then(|c| {
          resolver
            .get(format!("games/{}/{}", e.folder, c))
            .map(|_| game_url(origin, &e.folder, &c))
        });
        let hero = e.hero.clone().and_then(|h| {
          resolver
            .get(format!("games/{}/{}", e.folder, h))
            .map(|_| game_url(origin, &e.folder, &h))
        });
        (ok, cover, hero)
      } else {
        let base = user_dir.join(&e.folder);
        let ok = base.join(&rel).is_file();
        let cover = e
          .cover
          .clone()
          .and_then(|c| base.join(&c).is_file().then(|| game_url(origin, &e.folder, &c)));
        let hero = e
          .hero
          .clone()
          .and_then(|h| base.join(&h).is_file().then(|| game_url(origin, &e.folder, &h)));
        (ok, cover, hero)
      };

      let stats = stats_map.get(&e.id).cloned().unwrap_or_else(|| {
        json!({
          "plays": 0, "seconds": 0, "lastPlayed": Value::Null,
          "favorite": false, "best": Value::Null
        })
      });

      games.push(GameView {
        id: e.id.clone(),
        name: if e.name.is_empty() { e.id.clone() } else { e.name.clone() },
        subtitle: e.subtitle.clone(),
        description: e.description.clone(),
        tags: e.tags.clone(),
        accent: if e.accent.is_empty() { "#4dd4ff".into() } else { e.accent.clone() },
        version: e.version.clone(),
        entry_url: game_url(origin, &e.folder, &rel),
        cover_url,
        hero_url,
        available,
        builtin: is_builtin,
        stats,
      });
    }
  }

  Ok(Library {
    games,
    user_dir: user_dir.to_string_lossy().to_string(),
    builtin_count,
  })
}

#[tauri::command]
fn read_store(app: AppHandle) -> Result<Value, String> {
  let file = store_file(&app)?;
  match fs::read_to_string(&file) {
    Ok(text) => serde_json::from_str::<Value>(&text).map_err(|e| e.to_string()),
    Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(json!({
      "settings": { "theme": "dark", "sound": true },
      "games": {},
      "lastGame": Value::Null
    })),
    Err(e) => Err(format!("读取游戏库失败: {e}")),
  }
}

async fn run_disk_io<T: Send + 'static>(
  action: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
  tauri::async_runtime::spawn_blocking(action).await.map_err(|e| format!("磁盘任务中断: {e}"))?
}

#[tauri::command]
async fn write_store(app: AppHandle, data: Value) -> Result<(), String> {
  run_disk_io(move || {
    let file = store_file(&app)?;
    let text = serde_json::to_string_pretty(&data).map_err(|e| e.to_string())?;
    let _guard = session_store::lock(&file.with_extension("lock")).map_err(|e| format!("保存失败: {e}"))?;
    session_store::atomic_write(&file, text.as_bytes()).map_err(|e| format!("保存失败: {e}"))
  }).await
}

fn checkpoint_dir(app: &AppHandle) -> Result<PathBuf, String> {
  data_root(app).map(|p| p.join("checkpoints")).map_err(|e| format!("CHECKPOINT_IO: {e}"))
}

#[tauri::command]
async fn checkpoint_load(app: AppHandle, game_id: String) -> Result<session_store::Checkpoint, String> {
  run_disk_io(move || session_store::load(&checkpoint_dir(&app)?, &game_id)).await
}

#[tauri::command]
async fn checkpoint_put(app: AppHandle, game_id: String, expected_revision: u64, snapshot: Value) -> Result<session_store::Checkpoint, String> {
  if !snapshot.is_object() {
    return Err("CHECKPOINT_INVALID: 存档必须是 JSON 对象".into());
  }
  run_disk_io(move || session_store::update(&checkpoint_dir(&app)?, &game_id, expected_revision, snapshot)).await
}

#[tauri::command]
async fn checkpoint_clear(app: AppHandle, game_id: String, expected_revision: u64) -> Result<session_store::Checkpoint, String> {
  run_disk_io(move || session_store::update(&checkpoint_dir(&app)?, &game_id, expected_revision, Value::Null)).await
}

#[tauri::command]
async fn checkpoint_discard_corrupt(app: AppHandle, game_id: String) -> Result<session_store::Checkpoint, String> {
  run_disk_io(move || session_store::discard_corrupt(&checkpoint_dir(&app)?, &game_id)).await
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ImportResult {
  ok: bool,
  id: Option<String>,
  reason: Option<String>,
}

#[tauri::command]
fn import_game(app: AppHandle) -> Result<ImportResult, String> {
  let picked = rfd::FileDialog::new()
    .set_title("选择游戏文件夹（里面要有 index.html）")
    .pick_folder();

  let Some(src) = picked else {
    return Ok(ImportResult { ok: false, id: None, reason: Some("取消".into()) });
  };
  if !src.join("index.html").is_file() {
    return Ok(ImportResult {
      ok: false,
      id: None,
      reason: Some("这个文件夹里没有 index.html".into()),
    });
  }

  let root = user_root(&app)?;
  let raw = src
    .file_name()
    .map(|s| s.to_string_lossy().to_string())
    .unwrap_or_else(|| "game".into());
  let base: String = raw
    .chars()
    .map(|c| if c.is_alphanumeric() || c == '-' || c == '_' { c } else { '_' })
    .collect();
  let base = if base.trim_matches('_').is_empty() { "game".to_string() } else { base };

  let mut id = base.clone();
  let mut n = 2;
  let mut entries = read_user_entries(&app);
  let builtins = read_builtin_entries(&app);
  while root.join(&id).exists() || builtins.iter().chain(&entries).any(|e| e.id == id) {
    id = format!("{base}_{n}");
    n += 1;
  }

  let dest = root.join(&id);
  copy_dir(&src, &dest).map_err(|e| format!("复制失败: {e}"))?;

  entries.push(Entry {
    id: id.clone(),
    name: base.clone(),
    folder: id.clone(),
    description: "通过「导入游戏」添加".into(),
    accent: "#8b95a7".into(),
    version: "1.0.0".into(),
    ..Default::default()
  });
  write_user_manifest(&app, &entries)?;

  Ok(ImportResult { ok: true, id: Some(id), reason: None })
}

#[tauri::command]
fn open_games_dir(app: AppHandle) -> Result<(), String> {
  let dir = user_root(&app)?;
  std::process::Command::new("explorer")
    .arg(dir.as_os_str())
    .spawn()
    .map_err(|e| format!("打开目录失败: {e}"))?;
  Ok(())
}

/// 支持 `GameBox.exe --play tetris` 直接进入某个游戏（方便做单个游戏的快捷方式）
#[tauri::command]
fn startup_game() -> Option<String> {
  let args: Vec<String> = std::env::args().skip(1).collect();
  let mut i = 0;
  while i < args.len() {
    if args[i] == "--play" {
      return args.get(i + 1).cloned();
    }
    if let Some(v) = args[i].strip_prefix("--play=") {
      return Some(v.to_string());
    }
    i += 1;
  }
  None
}

#[tauri::command]
fn app_info() -> Value {
  json!({
    "version": env!("CARGO_PKG_VERSION"),
      "buildStamp": env!("GAMEBOX_BUILD_STAMP"),
    "runtime": "Tauri 2 + WebView2",
    "arch": std::env::consts::ARCH
  })
}

/* ----------------------------- 协议处理 ----------------------------- */

fn mime_of(path: &str) -> &'static str {
  match path.rsplit('.').next().unwrap_or("").to_ascii_lowercase().as_str() {
    "html" | "htm" => "text/html; charset=utf-8",
    "css" => "text/css; charset=utf-8",
    "js" | "mjs" => "text/javascript; charset=utf-8",
    "json" => "application/json; charset=utf-8",
    "svg" => "image/svg+xml",
    "png" => "image/png",
    "jpg" | "jpeg" => "image/jpeg",
    "gif" => "image/gif",
    "webp" => "image/webp",
    "ico" => "image/x-icon",
    "woff2" => "font/woff2",
    "woff" => "font/woff",
    "ttf" => "font/ttf",
    "otf" => "font/otf",
    "mp3" => "audio/mpeg",
    "ogg" => "audio/ogg",
    "wav" => "audio/wav",
    "wasm" => "application/wasm",
    "txt" | "md" => "text/plain; charset=utf-8",
    _ => "application/octet-stream",
  }
}

fn reply(status: u16, mime: &str, body: Vec<u8>) -> Response<Cow<'static, [u8]>> {
  Response::builder()
    .status(StatusCode::from_u16(status).unwrap_or(StatusCode::OK))
    .header("Content-Type", mime)
    .header("Cache-Control", "no-store")
    .header("Access-Control-Allow-Origin", "*")
    .body(Cow::Owned(body))
    .unwrap_or_else(|_| {
      Response::builder()
        .status(StatusCode::INTERNAL_SERVER_ERROR)
        .body(Cow::Owned(Vec::new()))
        .expect("empty response")
    })
}

fn handle_request(app: &AppHandle, uri_path: &str) -> Response<Cow<'static, [u8]>> {
  let rel = uri_path.trim_start_matches('/');
  let Some((origin, rest)) = rel.split_once('/') else {
    return reply(404, "text/plain", b"bad request".to_vec());
  };

  // 内置资源（编译进 exe）
  if origin == GAME_ORIGIN_BUILTIN {
    let key = format!("games/{rest}");
    if let Some(asset) = app.state::<Embedded>().0.get(key) {
      let mime = mime_of(rest).to_string();
      return reply(200, &mime, asset.bytes().to_vec());
    }
    return reply(404, "text/plain", b"not found".to_vec());
  }

  // 用户游戏（数据目录）
  if origin == GAME_ORIGIN_USER {
    let Ok(root) = user_root(app) else {
      return reply(500, "text/plain", b"no data dir".to_vec());
    };
    let Some(file) = user_asset_path(&root, rest) else {
      return reply(400, "text/plain", b"bad path".to_vec());
    };
    return match fs::read(&file) {
      Ok(bytes) => reply(200, mime_of(rest), bytes),
      Err(_) => reply(404, "text/plain", b"not found".to_vec()),
    };
  }

  reply(404, "text/plain", b"not found".to_vec())
}

/* ----------------------------- 工具函数 ----------------------------- */

fn copy_dir(src: &Path, dst: &Path) -> std::io::Result<()> {
  fs::create_dir_all(dst)?;
  for item in fs::read_dir(src)? {
    let item = item?;
    let target = dst.join(item.file_name());
    if item.file_type()?.is_dir() {
      copy_dir(&item.path(), &target)?;
    } else {
      fs::copy(item.path(), &target)?;
    }
  }
  Ok(())
}

/* ----------------------------- 启动 ----------------------------- */

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn imported_game_paths_round_trip_through_webview_urls() {
    let url = game_url("u", "我的游戏", "画面/得分 #1 100%.svg");
    let encoded = url.strip_prefix("http://game.localhost/u/").unwrap();
    let root = Path::new("games");
    assert_eq!(user_asset_path(root, encoded), Some(root.join("我的游戏").join("画面").join("得分 #1 100%.svg")));
    assert_eq!(game_url("g", "jelly", "index.html"), "http://game.localhost/g/jelly/index.html");
  }
}

fn main() {
  tauri::Builder::default()
    .register_uri_scheme_protocol("game", |ctx, request| {
      handle_request(ctx.app_handle(), request.uri().path())
    })
    .setup(|app| {
      let resolver = app.asset_resolver();
      app.manage(Embedded(resolver));
      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
      list_games,
      read_store,
      write_store,
      checkpoint_load,
      checkpoint_put,
      checkpoint_clear,
      checkpoint_discard_corrupt,
      import_game,
      open_games_dir,
      startup_game,
      app_info
    ])
    .run(tauri::generate_context!())
    .expect("GameBox 启动失败");
}
