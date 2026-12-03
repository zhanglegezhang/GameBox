/* 游戏库状态与桌面桥接。library.json 的字段与旧版共用。 */
const $ = (selector) => document.querySelector(selector);
const state = {
  games: [], gamesDir: '', store: null, featured: null,
  view: 'all', query: '', current: null, timer: null
};
const defaultStats = { plays: 0, seconds: 0, lastPlayed: null, favorite: false, best: null };
const GAME_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' ', 'Escape', 'z', 'Z', 'x', 'X', 'c', 'C', 'p', 'P', 'Shift', 'F11']);
const esc = (value) => String(value ?? '').replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
const icon = (name) => `<svg aria-hidden="true"><use href="#i-${name}"/></svg>`;
const fmtNum = (n) => n == null ? '—' : Number(n).toLocaleString('zh-CN');

function fmtTime(seconds) {
  if (!seconds) return '0 分钟';
  if (seconds < 60) return `${seconds} 秒`;
  if (seconds < 3600) return `${Math.round(seconds / 60)} 分钟`;
  return `${(seconds / 3600).toFixed(1)} 小时`;
}

function relTime(ts) {
  if (!ts) return '尚未游玩';
  const minutes = Math.floor((Date.now() - ts) / 60000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  return days === 1 ? '昨天' : `${days} 天前`;
}

let toastTimer;
function toast(message) {
  $('#toast').textContent = message;
  $('#toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('show'), 2400);
}

let pendingWrite = Promise.resolve();
function saveStore() {
  if (!state.store) return pendingWrite;
  const snapshot = structuredClone(state.store);
  pendingWrite = pendingWrite.then(() => window.api.data.write(snapshot)).catch(() => {
    toast('游戏库记录保存失败，请检查数据目录');
  });
  return pendingWrite;
}

function record(game) {
  state.store.games[game.id] = game.stats;
  return game.stats;
}

async function loadGames() {
  const library = await window.api.games.list();
  state.gamesDir = library.userDir;
  state.games = library.games.map((game) => ({
    ...game,
    stats: { ...defaultStats, ...game.stats, ...state.store.games[game.id] }
  }));
}

function visibleGames() {
  let list = state.games;
  if (state.view === 'recent') {
    list = list.filter((game) => game.stats.lastPlayed).sort((a, b) => b.stats.lastPlayed - a.stats.lastPlayed);
  } else if (state.view === 'fav') {
    list = list.filter((game) => game.stats.favorite);
  }
  const query = state.query.toLocaleLowerCase();
  if (!query) return list;
  return list.filter((game) => [game.name, game.subtitle, game.description, ...(game.tags || [])]
    .join(' ').toLocaleLowerCase().includes(query));
}

function favoriteButton(game, className) {
  const selected = !!game.stats.favorite;
  const label = `${selected ? '取消收藏' : '收藏'}${game.name}`;
  return `<button class="${className}${selected ? ' on' : ''}" data-fav="${esc(game.id)}" aria-pressed="${selected}" title="${esc(label)}">${icon('fav')}</button>`;
}

function renderHero() {
  const list = state.games.filter((game) => game.available);
  const hero = $('#hero');
  hero.hidden = !list.length || !!state.query || state.view !== 'all';
  if (hero.hidden) return;
  const game = list.find((item) => item.id === state.featured)
    || list.find((item) => item.id === state.store.lastGame)
    || list[0];
  state.featured = game.id;
  const st = game.stats;
  const image = game.heroUrl || game.coverUrl;
  hero.style.setProperty('--tint', CSS.supports('color', game.accent) ? game.accent : '#ff906b');
  const stats = [
    ['最高分', fmtNum(st.best?.score)], ['游玩次数', fmtNum(st.plays)],
    ['累计时长', fmtTime(st.seconds)], ['上次游玩', relTime(st.lastPlayed)]
  ];
  hero.innerHTML = `
    <div class="hero-art">
      ${image ? `<img class="hero-bg" src="${esc(image)}" alt="">` : ''}
      <div class="hero-inner">
        ${game.subtitle ? `<p class="hero-eyebrow">${esc(game.subtitle)}</p>` : ''}
        <h1>${esc(game.name)}</h1>
        ${game.description ? `<p class="hero-sub">${esc(game.description)}</p>` : ''}
        <div class="hero-actions">
          <button class="btn-play" data-launch="${esc(game.id)}">${icon('play')}开始游戏</button>
          ${favoriteButton(game, 'btn-fav')}
        </div>
      </div>
      ${list.length > 1 ? `<div class="pager" aria-label="切换精选游戏">
        <span class="page-number">${list.indexOf(game) + 1} / ${list.length}</span>
        <button data-step="-1" title="上一个游戏">${icon('left')}</button>
        <button data-step="1" title="下一个游戏">${icon('right')}</button>
      </div>` : ''}
    </div>
    <dl class="hero-stats">${stats.map(([label, value]) => `<div class="hero-stat"><dt>${label}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>`;
}

function render() {
  const list = visibleGames();
  $('#count-all').textContent = state.games.length;
  document.querySelectorAll('[data-view]').forEach((button) => {
    const active = button.dataset.view === state.view;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  renderHero();
  $('#grid').innerHTML = list.map((game) => {
    const tags = (game.tags || []).join(' · ');
    return `<article class="card">
      <div class="card-cover">${game.coverUrl
        ? `<img src="${esc(game.coverUrl)}" alt="" loading="lazy">`
        : '<svg class="fallback-mark"><use href="#i-brand"/></svg>'}</div>
      <div class="card-body">
        ${game.subtitle ? `<p class="card-sub">${esc(game.subtitle)}</p>` : ''}
        <h3><button class="card-link" data-launch="${esc(game.id)}" title="开始${esc(game.name)}">${esc(game.name)}</button></h3>
        ${tags ? `<p class="card-tags">${esc(tags)}</p>` : ''}
        <div class="card-foot">${game.available
          ? `最高分 <b>${fmtNum(game.stats.best?.score)}</b>`
          : '游戏文件缺失'}</div>
      </div>
      ${favoriteButton(game, 'card-fav')}
    </article>`;
  }).join('');
  $('#empty').hidden = list.length > 0;
  $('#retry-load').hidden = true;
  if (!list.length) {
    $('#empty-text').textContent = state.query ? `没有找到「${state.query}」`
      : state.view === 'fav' ? '还没有收藏的游戏。点击游戏上的星标即可收藏。'
      : state.view === 'recent' ? '开始游戏后，游玩记录会显示在这里。'
      : '游戏库为空，可以导入包含 index.html 的游戏文件夹。';
  }
}

function libraryAction(event) {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-step')) {
    const choices = state.games.filter((game) => game.available);
    const index = choices.findIndex((game) => game.id === state.featured);
    const step = Number(button.dataset.step);
    state.featured = choices[(index + step + choices.length) % choices.length].id;
    renderHero();
    $('#hero').querySelector(`[data-step="${step}"]`).focus({ preventScroll: true });
  } else if (button.hasAttribute('data-fav')) {
    const game = state.games.find((item) => item.id === button.dataset.fav);
    if (!game) return;
    const inHero = !!button.closest('#hero');
    const st = record(game);
    st.favorite = !st.favorite;
    saveStore();
    render();
    const region = inHero ? $('#hero') : $('#grid');
    const replacement = region.querySelector(`[data-fav="${CSS.escape(game.id)}"]`) || $('[data-view="fav"]');
    replacement.focus({ preventScroll: true });
    toast(st.favorite ? '已加入收藏' : '已取消收藏');
  } else if (button.hasAttribute('data-launch')) {
    launch(button.dataset.launch);
  }
}
$('#hero').addEventListener('click', libraryAction);
$('#grid').addEventListener('click', libraryAction);
document.querySelectorAll('[data-view]').forEach((button) => {
  button.addEventListener('click', () => {
    if (!state.store) return;
    state.view = button.dataset.view;
    state.query = '';
    $('#search').value = '';
    render();
    $('#main').scrollTop = 0;
  });
});
$('#search').addEventListener('input', (event) => {
  if (!state.store) return;
  state.query = event.target.value.trim();
  render();
});

function focusGame() {
  if (state.current) $('#frame').focus();
}

async function launch(id) {
  if (state.current || state.launching || state.leaving) return;
  const game = state.games.find((item) => item.id === id);
  if (!game) return;
  if (!game.available) return toast('游戏文件缺失，请检查游戏目录');
  state.launching = true;
  let prepared;
  try {
    prepared = await prepareCheckpoint(game);
  } catch (error) {
    toast(checkpointError(error));
  } finally {
    state.launching = false;
  }
  if (!prepared || state.leaving) return;
  const st = record(game);
  if (!prepared.resumed) st.plays += 1;
  st.lastPlayed = Date.now();
  state.store.lastGame = id;
  state.featured = id;
  saveStore();
  state.current = { game, startTs: Date.now(), score: null, checkpoint: prepared.checkpoint };
  $('#pb-name').textContent = game.name;
  $('#pb-stat').textContent = '00:00';
  const url = new URL(game.entryUrl);
  if (prepared.checkpoint) url.searchParams.set('session', prepared.checkpoint.token);
  $('#frame').src = url.href;
  $('#frame').title = game.name;
  $('#player').hidden = false;
  $('#main').inert = true;
  document.body.classList.add('playing');
  focusGame();
  state.timer = setInterval(() => {
    const current = state.current;
    if (!current) return;
    const seconds = Math.floor((Date.now() - current.startTs) / 1000);
    const time = [Math.floor(seconds / 60), seconds % 60].map((n) => String(n).padStart(2, '0')).join(':');
    $('#pb-stat').textContent = current.score == null ? time : `${fmtNum(current.score)} 分 · ${time}`;
  }, 500);
}

function finishSession() {
  const session = state.current;
  if (!session) return;
  state.current = null;
  clearInterval(state.timer);
  record(session.game).seconds += Math.round((Date.now() - session.startTs) / 1000);
  saveStore();
  return session.game;
}

async function leavePlayer(closeWindow) {
  if (state.leaving) return;
  state.leaving = true;
  const frame = $('#frame');
  const confirmReturn = !closeWindow && state.current?.confirmReturn;
  frame.inert = true;
  try {
    if (sessionDialog.open) sessionDialog.close('cancel');
    if (confirmReturn) {
      frame.contentWindow?.postMessage({ source: 'shell', type: 'pause' }, '*');
      const choice = await sessionChoice('返回游戏库？', '离开后，下次将从第一关重新开始。',
        '返回游戏库', null, { focusCancel: true });
      if (choice !== 'primary') return;
    }
    const checkpoint = state.current?.checkpoint;
    if (checkpoint) {
      try {
        await checkpoint.flush();
      } catch (error) {
        if (String(error).includes('CHECKPOINT_CONFLICT')) {
          if (await sessionChoice('另一个窗口已保存这局', '继续离开会保留另一个窗口的进度。', '离开') !== 'primary') return;
        } else {
          toast(String(error).includes('游戏未响应') ? error.message : checkpointError(error));
          return;
        }
      }
    }
    const game = finishSession();
    if (closeWindow) {
      await pendingWrite;
      await window.api.win.destroy();
    } else if (game) {
      showLibrary(game);
    }
  } finally {
    frame.inert = false;
    state.leaving = false;
    if (confirmReturn) focusGame();
  }
}

function exitGame() {
  return leavePlayer(false);
}

function showLibrary(game) {
  $('#frame').src = 'about:blank';
  $('#player').hidden = true;
  $('#main').inert = false;
  document.body.classList.remove('immersive', 'playing');
  window.api.win.setFullscreen(false).catch(() => toast('无法退出全屏'));
  render();
  const launchButton = $('#grid').querySelector(`[data-launch="${CSS.escape(game.id)}"]`);
  (launchButton || $('[data-view="all"]')).focus({ preventScroll: true });
}

function setHighScore(game, data) {
  if (!Number.isFinite(data.score)) return;
  const st = record(game);
  if (!st.best || data.score > st.best.score) {
    st.best = { score: data.score, level: data.level ?? 1, lines: data.lines ?? 0, at: Date.now() };
  }
}

window.addEventListener('message', (event) => {
  const data = event.data;
  if (!state.current || event.source !== $('#frame').contentWindow || !data || data.source !== 'gamebox') return;
  switch (data.type) {
    case 'checkpoint':
      state.current.checkpoint?.receive(event);
      break;
    case 'ready':
      event.source.postMessage({ source: 'shell', type: 'settings', sound: state.store.settings.sound }, '*');
      break;
    case 'score':
      state.current.score = data.score;
      $('#pb-stat').textContent = `${fmtNum(data.score)} 分`;
      setHighScore(state.current.game, data);
      break;
    case 'gameover':
      setHighScore(state.current.game, data);
      saveStore();
      break;
    case 'run-started':
    case 'run-won':
      if (state.current.game.id === 'ironfist') state.current.confirmReturn = data.type === 'run-started';
      break;
    case 'exit':
      exitGame();
      break;
    case 'toggle-fullscreen':
      setFullscreen(!document.body.classList.contains('immersive'));
      break;
  }
});

$('#frame').addEventListener('load', focusGame);
$('#player').addEventListener('click', (event) => {
  if (!event.target.closest('button')) focusGame();
});
$('#btn-back').addEventListener('click', exitGame);

async function setFullscreen(on) {
  if (!state.current) return;
  try {
    await window.api.win.setFullscreen(on);
    if (state.current) document.body.classList.toggle('immersive', on);
  } catch (_) {
    toast('无法切换全屏');
  }
  focusGame();
}
$('#btn-fullscreen').addEventListener('click', () => setFullscreen(!document.body.classList.contains('immersive')));
$('#exit-full').addEventListener('click', () => setFullscreen(false));
let exitTimer;
document.addEventListener('mousemove', () => {
  if (!document.body.classList.contains('immersive')) return;
  $('#exit-full').classList.add('show');
  clearTimeout(exitTimer);
  exitTimer = setTimeout(() => $('#exit-full').classList.remove('show'), 2200);
});

function forwardKey(event) {
  if (!state.current || state.leaving || sessionDialog.open) return;
  if (event.target.closest?.('button') && [' ', 'Enter', 'Tab'].includes(event.key)) return;
  $('#frame').contentWindow?.postMessage({
    source: 'shell', type: 'key', phase: event.type === 'keydown' ? 'down' : 'up',
    key: event.key, repeat: !!event.repeat
  }, '*');
  if (GAME_KEYS.has(event.key)) event.preventDefault();
}
window.addEventListener('keydown', forwardKey, true);
window.addEventListener('keyup', forwardKey, true);
window.addEventListener('blur', () => {
  if (state.current) $('#frame').contentWindow?.postMessage({ source: 'shell', type: 'pause' }, '*');
});
window.addEventListener('focus', () => {
  if (state.current) setTimeout(focusGame, 60);
});

document.querySelectorAll('[data-win]').forEach((button) => {
  button.addEventListener('click', async () => {
    if (!window.api) return;
    if (button.dataset.win === 'min') return window.api.win.minimize();
    if (button.dataset.win === 'max') return window.api.win.toggleMaximize();
    await leavePlayer(true);
  });
});
window.api?.win.onCloseRequested(event => {
  event.preventDefault();
  leavePlayer(true).catch(() => toast('未能关闭窗口，请重试。'));
});
window.api?.onWindowState((s) => {
  const button = $('[data-win="max"]');
  button.title = s.maximized ? '还原' : '最大化';
  button.innerHTML = s.maximized
    ? '<svg viewBox="0 0 12 12"><rect x="2" y="3.4" width="6.6" height="6.6" rx="1"/><path d="M4 3.4V2.6a.6.6 0 0 1 .6-.6h4.8a.6.6 0 0 1 .6.6v4.8a.6.6 0 0 1-.6.6h-.8"/></svg>'
    : '<svg viewBox="0 0 12 12"><rect x="2.2" y="2.2" width="7.6" height="7.6" rx="1"/></svg>';
  document.body.classList.toggle('immersive', !!s.fullscreen && !!state.current);
});

function syncSettings() {
  document.documentElement.dataset.theme = state.store.settings.theme;
  document.querySelectorAll('#seg-theme button').forEach((button) => {
    const on = button.dataset.val === state.store.settings.theme;
    button.classList.toggle('on', on);
    button.setAttribute('aria-pressed', String(on));
  });
  const on = !!state.store.settings.sound;
  $('#sw-sound').classList.toggle('on', on);
  $('#sw-sound').setAttribute('aria-checked', String(on));
}
function openModal() {
  if (!state.store) return;
  $('#dir-path').textContent = state.gamesDir || 'games';
  syncSettings();
  $('#modal-mask').hidden = false;
  $('#main').inert = true;
  $('.titlebar').inert = true;
  $('#modal-close').focus();
}
function closeModal() {
  $('#modal-mask').hidden = true;
  $('#main').inert = false;
  $('.titlebar').inert = false;
  $('#btn-settings').focus();
}
$('#btn-settings').addEventListener('click', openModal);
$('#modal-close').addEventListener('click', closeModal);
$('#modal-mask').addEventListener('click', (event) => { if (event.target === $('#modal-mask')) closeModal(); });
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && !$('#modal-mask').hidden) closeModal();
});
document.querySelectorAll('#seg-theme button').forEach((button) => {
  button.addEventListener('click', () => {
    state.store.settings.theme = button.dataset.val;
    syncSettings();
    saveStore();
  });
});
$('#sw-sound').addEventListener('click', () => {
  state.store.settings.sound = !state.store.settings.sound;
  syncSettings();
  saveStore();
});

let importing = false;
async function importGame() {
  if (!state.store || importing) return;
  importing = true;
  $('#btn-import').disabled = true;
  try {
    const result = await window.api.games.import();
    if (!result.ok) {
      if (result.reason !== 'canceled' && result.reason !== '取消') toast(result.reason || '导入失败');
      return;
    }
    await loadGames();
    state.view = 'all';
    state.query = '';
    $('#search').value = '';
    state.featured = result.id;
    render();
    toast('游戏已导入');
    launch(result.id);
  } catch (_) {
    toast('游戏导入失败，请检查所选文件夹');
  } finally {
    importing = false;
    $('#btn-import').disabled = false;
  }
}
$('#btn-import').addEventListener('click', importGame);
function openFolder() {
  window.api?.games.openFolder().catch(() => toast('无法打开游戏目录'));
}
$('#btn-open-folder').addEventListener('click', openFolder);
$('#btn-open-folder-2').addEventListener('click', openFolder);

async function init() {
  try {
    const [info, data] = await Promise.all([window.api.app.info(), window.api.data.read()]);
    $('#about-text').textContent = `v${info.version} · ${info.runtime}`;
    state.store = { ...data, settings: { theme: 'dark', sound: true, ...data.settings }, games: Object.assign(Object.create(null), data.games) };
    syncSettings();
    await loadGames();
    render();
  } catch (_) {
    state.store = null;
    $('#empty').hidden = false;
    $('#empty-text').textContent = window.api ? '无法加载游戏库，请检查数据目录后重试。' : '请运行 GameBox.exe 打开游戏大厅。';
    $('#retry-load').hidden = !window.api;
    return;
  }
  try {
    const id = await window.api.app.startupGame();
    if (state.games.some((game) => game.id === id && game.available)) launch(id);
  } catch (_) { /* 无启动参数时停留在游戏库。 */ }
}
$('#retry-load').addEventListener('click', init);
init();
