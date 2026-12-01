//! Versioned local checkpoints. The lock is owned by the OS, so killing a process releases it.
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

const MAX_REVISION: u64 = (1u64 << 53) - 1; // JavaScript compares revisions as safe integers.

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub(super) struct Checkpoint {
    revision: u64,
    snapshot: Value,
}

fn next_revision(previous: u64) -> Result<u64, String> {
    if previous >= MAX_REVISION {
        Err("CHECKPOINT_INVALID: 存档版本号已达到上限".into())
    } else {
        Ok(previous + 1)
    }
}

#[cfg(windows)]
fn try_lock(path: &Path) -> io::Result<File> {
    use std::os::windows::fs::OpenOptionsExt;
    OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .share_mode(0)
        .open(path)
}

#[cfg(unix)]
fn try_lock(path: &Path) -> io::Result<File> {
    use std::os::fd::AsRawFd;
    extern "C" {
        fn flock(fd: i32, operation: i32) -> i32;
    }
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(path)?;
    // LOCK_EX | LOCK_NB. The descriptor stays open for the entire transaction.
    if unsafe { flock(file.as_raw_fd(), 2 | 4) } == -1 {
        return Err(io::Error::last_os_error());
    }
    Ok(file)
}

pub(super) fn lock(path: &Path) -> io::Result<File> {
    let deadline = Instant::now() + Duration::from_secs(5);
    loop {
        match try_lock(path) {
            Ok(file) => return Ok(file),
            Err(err) => {
                let busy = err.kind() == io::ErrorKind::WouldBlock
                    || (cfg!(windows) && matches!(err.raw_os_error(), Some(32 | 33)));
                if !busy || Instant::now() >= deadline {
                    return Err(err);
                }
                std::thread::sleep(Duration::from_millis(15));
            }
        }
    }
}

/// Caller owns the destination's lock. A crash leaves either complete destination in place.
/// A leftover staging file is never read and is reused by the next write.
pub(super) fn atomic_write(destination: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut name = destination.as_os_str().to_owned();
    name.push(".tmp");
    let staging = PathBuf::from(name);
    {
        let mut file = File::create(&staging)?;
        file.write_all(bytes)?;
        file.sync_all()?;
    }
    replace_synced(&staging, destination)
}

#[cfg(windows)]
fn replace_synced(staging: &Path, destination: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn MoveFileExW(existing: *const u16, new: *const u16, flags: u32) -> i32;
    }
    let wide = |p: &Path| {
        p.as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>()
    };
    let from = wide(staging);
    let to = wide(destination);
    // Same-volume rename, replacing the old entry and requesting write-through.
    if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), 0x1 | 0x8) } == 0 {
        Err(io::Error::last_os_error())
    } else {
        Ok(())
    }
}

#[cfg(unix)]
fn replace_synced(staging: &Path, destination: &Path) -> io::Result<()> {
    fs::rename(staging, destination)?;
    File::open(destination.parent().unwrap_or_else(|| Path::new(".")))?.sync_all()
}

fn io_error(err: io::Error) -> String {
    format!("CHECKPOINT_IO: {err}")
}

struct Slot {
    primary: PathBuf,
    fallback: PathBuf,
    _lock: File,
}

enum Stored {
    Missing,
    Invalid,
    Valid(Checkpoint),
}

fn read_copy(path: &Path) -> Result<Stored, String> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(Stored::Missing),
        Err(e) => return Err(io_error(e)),
    };
    match serde_json::from_slice::<Checkpoint>(&bytes) {
        Ok(data)
            if (1..=MAX_REVISION).contains(&data.revision)
                && (data.snapshot.is_null() || data.snapshot.is_object()) =>
        {
            Ok(Stored::Valid(data))
        }
        _ => Ok(Stored::Invalid),
    }
}

fn write_copy(path: &Path, record: &Checkpoint) -> Result<(), String> {
    let bytes = serde_json::to_vec(record).map_err(|e| format!("CHECKPOINT_INVALID: {e}"))?;
    atomic_write(path, &bytes).map_err(io_error)
}

impl Slot {
    fn open(dir: &Path, game_id: &str) -> Result<Self, String> {
        if !matches!(game_id, "jelly" | "tetris") {
            return Err("CHECKPOINT_INVALID: 仅支持内置游戏".into());
        }
        fs::create_dir_all(dir).map_err(io_error)?;
        let guard = lock(&dir.join(format!("{game_id}.lock"))).map_err(io_error)?;
        Ok(Slot {
            primary: dir.join(format!("{game_id}.json")),
            fallback: dir.join(format!("{game_id}.bak.json")),
            _lock: guard,
        })
    }

    fn read(&self) -> Result<Checkpoint, String> {
        let main = read_copy(&self.primary)?;
        let backup = read_copy(&self.fallback)?;
        match (main, backup) {
            (Stored::Valid(main), Stored::Valid(backup)) if main.revision >= backup.revision => {
                Ok(main)
            }
            (Stored::Valid(main), Stored::Missing | Stored::Invalid) => Ok(main),
            (_, Stored::Valid(mut backup)) => {
                // The backup reserves the incoming revision before the primary is replaced.
                // Recovery advances beyond that revision so a pre-crash writer cannot reuse it.
                backup.revision = next_revision(backup.revision)?;
                write_copy(&self.primary, &backup)?;
                Ok(backup)
            }
            (Stored::Missing, Stored::Missing) => Ok(Checkpoint {
                revision: 0,
                snapshot: Value::Null,
            }),
            _ => Err("CHECKPOINT_CORRUPT: 主存档和备份均无法恢复".into()),
        }
    }
}

pub(super) fn load(dir: &Path, game_id: &str) -> Result<Checkpoint, String> {
    Slot::open(dir, game_id)?.read()
}

pub(super) fn discard_corrupt(dir: &Path, game_id: &str) -> Result<Checkpoint, String> {
    let slot = Slot::open(dir, game_id)?;
    let copies = (read_copy(&slot.primary)?, read_copy(&slot.fallback)?);
    if matches!(
        copies,
        (Stored::Valid(_), _) | (_, Stored::Valid(_)) | (Stored::Missing, Stored::Missing)
    ) {
        return Err("CHECKPOINT_CONFLICT: 当前存档可读取或已清除，请重新加载".into());
    }
    // Both copies have lost the revision counter. Start a fresh epoch that is far
    // away from ordinary sequential revisions, including revisions of this old session.
    let micros = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_err(|e| format!("CHECKPOINT_IO: 系统时间无效: {e}"))?
        .as_micros();
    if micros == 0 || micros >= u128::from(MAX_REVISION) {
        return Err("CHECKPOINT_IO: 系统时间超出可用范围".into());
    }
    let record = Checkpoint {
        revision: micros as u64,
        snapshot: Value::Null,
    };
    write_copy(&slot.fallback, &record)?;
    write_copy(&slot.primary, &record)?;
    Ok(record)
}

pub(super) fn update(
    dir: &Path,
    game_id: &str,
    expected: u64,
    snapshot: Value,
) -> Result<Checkpoint, String> {
    if !snapshot.is_null() && !snapshot.is_object() {
        return Err("CHECKPOINT_INVALID: 存档必须是 JSON 对象".into());
    }
    let slot = Slot::open(dir, game_id)?;
    let current = slot.read()?;
    if expected != current.revision {
        return Err(format!(
            "CHECKPOINT_CONFLICT: 预期版本 {expected}，当前版本 {}",
            current.revision
        ));
    }
    let revision = next_revision(current.revision)?;
    let next = Checkpoint { revision, snapshot };
    // On first save, duplicate the new snapshot. On deletion, fence *both* copies
    // with a tombstone before acknowledging. Otherwise keep the last complete snapshot.
    let previous = if current.revision == 0 || next.snapshot.is_null() {
        next.snapshot.clone()
    } else {
        current.snapshot
    };
    write_copy(
        &slot.fallback,
        &Checkpoint {
            revision,
            snapshot: previous,
        },
    )?;
    write_copy(&slot.primary, &next)?;
    Ok(next)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::process::{Command, Stdio};
    use std::sync::atomic::{AtomicU64, Ordering};

    struct TestDir(PathBuf);
    impl TestDir {
        fn new() -> Self {
            static ID: AtomicU64 = AtomicU64::new(0);
            let executable = std::env::current_exe().unwrap();
            // Use the build's writable volume so these tests also exercise a real NTFS
            // rename under a sandbox with a virtualized system temporary directory.
            let path = executable.parent().unwrap().join(format!(
                "gamebox-checkpoints-test-{}-{}-{}",
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos(),
                ID.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for TestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn independent_slots_legacy_empty_and_revisions() {
        let dir = TestDir::new();
        let jelly = load(&dir.0, "jelly").unwrap();
        assert_eq!(
            jelly,
            Checkpoint {
                revision: 0,
                snapshot: Value::Null
            }
        );
        let value = json!({"schema":1,"board":[[null, {"pw":"fill"}]],"queue":["O"]});
        let saved = update(&dir.0, "jelly", 0, value.clone()).unwrap();
        assert_eq!(saved.revision, 1);
        assert_eq!(load(&dir.0, "jelly").unwrap().snapshot, value);
        assert_eq!(load(&dir.0, "tetris").unwrap(), jelly);
        assert!(update(&dir.0, "jelly", 0, Value::Null)
            .unwrap_err()
            .starts_with("CHECKPOINT_CONFLICT"));
        assert!(load(&dir.0, "user_game")
            .unwrap_err()
            .starts_with("CHECKPOINT_INVALID"));
        assert!(update(&dir.0, "jelly", 1, json!([1]))
            .unwrap_err()
            .starts_with("CHECKPOINT_INVALID"));
    }

    #[test]
    fn damaged_primary_recovers_previous_complete_board_and_fences_old_writers() {
        let dir = TestDir::new();
        update(&dir.0, "jelly", 0, json!({"turn":10})).unwrap();
        update(&dir.0, "jelly", 1, json!({"turn":11})).unwrap();
        fs::write(dir.0.join("jelly.json"), b"{").unwrap();
        let recovered = load(&dir.0, "jelly").unwrap();
        assert_eq!(recovered.snapshot, json!({"turn":10}));
        assert!(recovered.revision > 2);
        assert_eq!(load(&dir.0, "jelly").unwrap(), recovered);
        assert!(update(&dir.0, "jelly", 2, Value::Null).is_err());
        assert!(update(&dir.0, "jelly", recovered.revision, json!({"turn":12})).is_ok());
    }

    #[test]
    fn clear_survives_corruption_and_interruption() {
        let dir = TestDir::new();
        let first = update(&dir.0, "tetris", 0, json!({"score":900})).unwrap();
        let primary = dir.0.join("tetris.json");
        let old = fs::read(&primary).unwrap();
        let cleared = update(&dir.0, "tetris", first.revision, Value::Null).unwrap();
        assert_eq!(load(&dir.0, "tetris").unwrap(), cleared);
        // This models being killed after writing the tombstone backup but before the main rename.
        fs::write(&primary, old).unwrap();
        let interrupted = load(&dir.0, "tetris").unwrap();
        assert!(interrupted.snapshot.is_null());
        assert!(interrupted.revision > cleared.revision);
        fs::remove_file(primary).unwrap();
        assert!(load(&dir.0, "tetris").unwrap().snapshot.is_null());
    }

    #[test]
    fn do_not_reset_unreadable_or_genuinely_corrupt_data() {
        let dir = TestDir::new();
        fs::write(dir.0.join("jelly.json"), b"{}").unwrap();
        fs::write(
            dir.0.join("jelly.bak.json"),
            br#"{"revision":1,"snapshot":[]}"#,
        )
        .unwrap();
        assert!(load(&dir.0, "jelly")
            .unwrap_err()
            .starts_with("CHECKPOINT_CORRUPT"));
        assert!(update(&dir.0, "jelly", 0, json!({}))
            .unwrap_err()
            .starts_with("CHECKPOINT_CORRUPT"));
        fs::create_dir(dir.0.join("tetris.json")).unwrap();
        assert!(load(&dir.0, "tetris")
            .unwrap_err()
            .starts_with("CHECKPOINT_IO"));
        assert_eq!(fs::read(dir.0.join("jelly.json")).unwrap(), b"{}");
    }

    #[test]
    fn ignored_partial_staging_file_leaves_original_and_is_reusable() {
        let dir = TestDir::new();
        let original = update(&dir.0, "jelly", 0, json!({"turn":3})).unwrap();
        fs::write(dir.0.join("jelly.json.tmp"), b"{unfinished").unwrap();
        assert_eq!(load(&dir.0, "jelly").unwrap(), original);
        let next = update(&dir.0, "jelly", 1, json!({"turn":4})).unwrap();
        assert_eq!(load(&dir.0, "jelly").unwrap(), next);
        assert!(!dir.0.join("jelly.json.tmp").exists());
    }

    #[test]
    fn explicit_discard_is_limited_to_unrecoverable_slots_and_starts_a_new_epoch() {
        let dir = TestDir::new();
        let path = &dir.0;
        assert!(discard_corrupt(path, "jelly")
            .unwrap_err()
            .starts_with("CHECKPOINT_CONFLICT"));
        update(path, "jelly", 0, json!({"turn":2})).unwrap();
        fs::write(path.join("jelly.json"), "{invalid").unwrap();
        // A valid backup is enough to reject a stale discard confirmation.
        assert!(discard_corrupt(path, "jelly")
            .unwrap_err()
            .starts_with("CHECKPOINT_CONFLICT"));
        fs::write(path.join("jelly.bak.json"), "{invalid").unwrap();
        let cleared = discard_corrupt(path, "jelly").unwrap();
        assert!(cleared.snapshot.is_null() && cleared.revision > 2);
        assert_eq!(load(path, "jelly").unwrap(), cleared);
        assert!(update(path, "jelly", 1, json!({"turn":3}))
            .unwrap_err()
            .starts_with("CHECKPOINT_CONFLICT"));
        assert!(update(path, "jelly", cleared.revision, json!({"turn":1})).is_ok());
        assert!(discard_corrupt(path, "jelly")
            .unwrap_err()
            .starts_with("CHECKPOINT_CONFLICT"));
        fs::create_dir(path.join("tetris.json")).unwrap();
        assert!(discard_corrupt(path, "tetris")
            .unwrap_err()
            .starts_with("CHECKPOINT_IO"));
    }

    #[test]
    fn library_replacement_preserves_existing_record_on_staging_error() {
        let dir = TestDir::new();
        let library = dir.0.join("library.json");
        let original = br#"{"settings":{"sound":false},"games":{}}"#;
        let replacement = br#"{"settings":{"sound":true},"games":{}}"#;
        atomic_write(&library, original).unwrap();
        let staging = dir.0.join("library.json.tmp");
        fs::create_dir(&staging).unwrap();
        assert!(atomic_write(&library, replacement).is_err());
        assert_eq!(fs::read(&library).unwrap(), original);
        fs::remove_dir(staging).unwrap();
        atomic_write(&library, replacement).unwrap();
        assert_eq!(fs::read(&library).unwrap(), replacement);
    }

    // Use this test executable as a second process. No user data directory participates.
    const CHILD_ROOT: &str = "GAMEBOX_CHECKPOINT_UNIT_CHILD_ROOT";
    const CHILD_NAME: &str = "GAMEBOX_CHECKPOINT_UNIT_CHILD_NAME";
    #[test]
    fn child_operation() {
        let Some(root) = std::env::var_os(CHILD_ROOT) else {
            return;
        };
        let root = PathBuf::from(root);
        let name = std::env::var(CHILD_NAME).unwrap();
        if name == "holder" {
            let _lock = lock(&root.join("jelly.lock")).unwrap();
            fs::write(root.join("holder.ready"), b"ready").unwrap();
            std::thread::sleep(Duration::from_secs(30));
        } else {
            let status = match update(&root, "jelly", 0, json!({"writer":name})) {
                Ok(_) => "won",
                Err(e) if e.starts_with("CHECKPOINT_CONFLICT") => "conflict",
                Err(e) => panic!("{e}"),
            };
            fs::write(root.join(name), status).unwrap();
        }
    }

    fn child(dir: &TestDir, name: &str) -> std::process::Child {
        Command::new(std::env::current_exe().unwrap())
            .args(["--exact", "session_store::tests::child_operation"])
            .env(CHILD_ROOT, &dir.0)
            .env(CHILD_NAME, name)
            .stdout(Stdio::null())
            .spawn()
            .unwrap()
    }

    #[test]
    fn two_processes_cannot_commit_the_same_revision() {
        let dir = TestDir::new();
        let mut first = child(&dir, "first");
        let mut second = child(&dir, "second");
        assert!(first.wait().unwrap().success());
        assert!(second.wait().unwrap().success());
        let mut results =
            ["first", "second"].map(|name| fs::read_to_string(dir.0.join(name)).unwrap());
        results.sort();
        assert_eq!(results, ["conflict", "won"]);
        assert_eq!(load(&dir.0, "jelly").unwrap().revision, 1);
    }

    #[test]
    fn killed_process_releases_its_lock() {
        let dir = TestDir::new();
        let mut process = child(&dir, "holder");
        let limit = Instant::now() + Duration::from_secs(10);
        while !dir.0.join("holder.ready").exists() && Instant::now() < limit {
            std::thread::sleep(Duration::from_millis(10));
        }
        let locked = dir.0.join("holder.ready").exists();
        process.kill().unwrap();
        process.wait().unwrap();
        assert!(locked);
        assert!(update(&dir.0, "jelly", 0, json!({"turn":1})).is_ok());
    }
}
