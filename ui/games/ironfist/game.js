'use strict';

const byId = id => document.getElementById(id);
const arena = byId('arena');
const panel = byId('panel');
const painter = new IronFistRenderer(arena);
const sound = new IronFistAudio();
const held = new Set();
const taps = new Set();
let run = null;
let viewMode = 'title';
let lastTime = null;
let remainder = 0;
let animation = 0;
let shownArea = -1;

function sendToShell(type) {
  if (parent !== window) parent.postMessage({ source: 'gamebox', type }, '*');
}
function resetInput() {
  held.clear();
  taps.clear();
  lastTime = null;
  remainder = 0;
}
function writeText(id, text) {
  const el = byId(id);
  if (el.textContent !== text) el.textContent = text;
}
function showMeter(fillId, current, maximum) {
  const fill = byId(fillId);
  const meter = fill.parentElement;
  if (meter.getAttribute('aria-valuenow') === String(current) && fill.style.transform) return;
  fill.style.transform = 'scaleX(' + (current / maximum) + ')';
  meter.setAttribute('aria-valuenow', String(current));
}

function paint() {
  painter.draw(run);
  const p = run.player;
  if (shownArea !== run.zoneIndex) {
    shownArea = run.zoneIndex;
    writeText('zone-name',run.zone.name);
    writeText('area-name',run.zone.name);
    writeText('area-sign',run.zone.sign);
    document.querySelectorAll('.route i').forEach((mark,i) => mark.classList.toggle('on',i<=shownArea));
  }
  byId('area-banner').hidden = run.areaBanner <= 0;
  writeText('hp-count', p.hp + ' / ' + MAX_HEALTH);
  showMeter('hp-fill',p.hp,MAX_HEALTH);
  const equipped = EQUIPMENT[p.weapon?.kind];
  writeText('weapon-name',equipped?.name || '徒手');
  const gun = p.weapon?.kind === 'gun' ? p.weapon : null;
  byId('weapon-ammo').hidden = !gun;
  if (gun) {
    const reloading = p.action?.move === 'gunReload';
    writeText('weapon-ammo',(reloading ? '换弹中　' : '') + gun.rounds + ' / ' + MAGAZINE_SIZE + '　备用 ' + gun.spare + ' 匣');
  }
  let lightLabel = equipped?.light || '轻击';
  if (p.weapon?.kind === 'staff') {
    if (p.crawl) lightLabel = '贴地前捅';
    else if (!p.grounded) lightLabel = '跳跃棍击';
  }
  writeText('light-label',lightLabel);
  const lowMelee = p.crawl && equipped && !gun;
  writeText('heavy-label',lowMelee ? (p.weapon.kind==='axe' ? '贴地横砍' : '贴地前捅') : equipped?.heavy || '重击');
  writeText('hint',run.hint());
  byId('boost').hidden = p.boost <= 0;
  if (p.boost > 0) writeText('boost','强化拳套　' + Math.ceil(p.boost/60) + ' s');
  byId('notice').hidden = !run.notice;
  if (run.notice) writeText('notice',run.notice.text);
  const boss = run.zoneIndex === 2 ? run.enemies[0] : null;
  byId('boss').hidden = !boss || boss.x-p.x>240;
  if (boss && !byId('boss').hidden) {
    showMeter('boss-fill',boss.hp,boss.maxHp);
    const charging = boss.action && boss.age<=ENEMY_MOVES[boss.action].wind;
    writeText('boss-move',charging ? (boss.action==='slam' ? '举锤　准备跳跃' : '横扫　面向工头格挡') : '');
  }
}

function getInput() {
  const input = {
    dir: Number(held.has('d') || held.has('arrowright')) - Number(held.has('a') || held.has('arrowleft')),
    down: held.has('s') || held.has('arrowdown'), guard: held.has('l'),
    jump: taps.has(' '), light: taps.has('j'), heavy: taps.has('k'), exchange: taps.has('e')
  };
  taps.clear();
  return input;
}

function showPanel(mode, kicker, title, description, buttons) {
  viewMode = mode;
  cancelAnimationFrame(animation);
  resetInput();
  writeText('panel-kicker', kicker);
  writeText('panel-title', title);
  writeText('panel-text', description);
  byId('panel-text').hidden = !description;
  byId('controls').hidden = mode !== 'help';
  const actions = byId('panel-actions');
  actions.replaceChildren();
  buttons.forEach(([label, callback],i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = i===0 ? 'primary' : 'secondary';
    button.textContent = label;
    button.addEventListener('click',callback);
    actions.appendChild(button);
  });
  if (!panel.open) panel.showModal();
  actions.firstElementChild.focus({preventScroll:true});
}

function showTitle() {
  if (panel.open) panel.close();
  cancelAnimationFrame(animation);
  resetInput();
  run = null;
  viewMode = 'title';
  byId('gameplay').hidden = true;
  byId('title').hidden = false;
  byId('start').focus({preventScroll:true});
}

function leaveGame() {
  if (parent === window) showTitle();
  else sendToShell('exit');
}

function play() {
  if (panel.open) panel.close();
  resetInput();
  viewMode = 'play';
  byId('title').hidden = true;
  byId('gameplay').hidden = false;
  arena.focus({preventScroll:true});
  paint();
  cancelAnimationFrame(animation);
  animation = requestAnimationFrame(frame);
}

async function startGame() {
  if (viewMode === 'loading') return;
  viewMode = 'loading';
  sound.unlock();
  if (!await painter.load()) {
    showPanel('error','波兰铁拳','游戏画面加载失败','请重新加载本地游戏资源。',
      [['重新加载',startGame],['返回标题',showTitle]]);
    return;
  }
  run = new IronFistRun();
  shownArea = -1;
  play();
}

function retryArea() {
  if (run?.status !== 'lost') return;
  sound.unlock();
  run.retry();
  play();
}

function pauseGame() {
  if (viewMode !== 'play') return;
  showPanel('paused', run.zone.name, '已暂停', '继续后从当前动作恢复。',
    [['继续游戏', play], ['操作说明', showHelp], [parent===window?'回到标题':'返回游戏库', leaveGame]]);
}

function showHelp() {
  const fromGame = Boolean(run);
  showPanel('help', '波兰铁拳', '操作说明', '',
    [[fromGame?'返回暂停菜单':'返回标题', () => {
      if (fromGame) { viewMode='play'; pauseGame(); } else showTitle();
    }]]);
}

function finish() {
  const exitLabel = parent===window?'返回标题':'返回游戏库';
  if (run.status==='lost') {
    showPanel('lost',run.zone.name,'拳手倒下了','可以恢复全部体力，从本区域入口重新挑战。',
      [['重试本区',retryArea],[exitLabel,leaveGame]]);
  } else {
    showPanel('won','华沙旧厂区','首关通关','铁锤工头倒下了。你穿过了全部三个区域，击败 ' + run.defeated + ' 名敌人。',
      [['再闯一次',startGame],[exitLabel,leaveGame]]);
  }
}

function frame(time) {
  if (viewMode !== 'play') return;
  if (lastTime !== null) remainder += Math.min(time - lastTime,100);
  lastTime = time;
  const interval = 1000 / 60;
  while (remainder >= interval && run.status==='active') {
    run.step(getInput());
    for (const event of run.events) sound.play(event);
    remainder -= interval;
  }
  paint();
  if (run.status!=='active') finish();
  else animation=requestAnimationFrame(frame);
}

const controlKeys = new Set(['a','d','s','arrowleft','arrowright','arrowdown',' ','j','k','l','e']);
function handleKey(raw, down, repeat) {
  const key = raw.toLowerCase();
  if (!down) { held.delete(key); return controlKeys.has(key) && viewMode==='play'; }
  if (key==='f11' && parent!==window) {
    if (!repeat) sendToShell('toggle-fullscreen');
    return true;
  }
  if (viewMode==='play') {
    if (key==='escape' || key==='p') {
      if (!repeat) pauseGame();
      return true;
    }
    if (!controlKeys.has(key)) return false;
    if (!repeat && !held.has(key)) { taps.add(key); sound.unlock(); }
    held.add(key);
    return true;
  }
  if (repeat) return false;
  if (key==='enter' && viewMode==='title') { startGame(); return true; }
  if (viewMode==='lost' && key==='r') { retryArea(); return true; }
  if (viewMode==='paused' && (key==='p' || key==='escape')) { play(); return true; }
  if (viewMode==='help' && key==='escape') { byId('panel-actions').firstElementChild.click(); return true; }
  return false;
}

window.addEventListener('keydown', e => {
  if ((e.key==='Enter' || e.key===' ') && e.target.closest?.('button')) return;
  if (handleKey(e.key,true,e.repeat)) e.preventDefault();
});
window.addEventListener('keyup',e => { if (handleKey(e.key,false,false)) e.preventDefault(); });
window.addEventListener('blur',pauseGame);
document.addEventListener('visibilitychange',() => { if (document.hidden) pauseGame(); });
panel.addEventListener('cancel',e => {
  e.preventDefault();
  if (viewMode==='paused') play();
  else if (viewMode==='help') byId('panel-actions').firstElementChild.click();
});
window.addEventListener('message', e => {
  if (e.source!==parent || e.data?.source!=='shell') return;
  const msg=e.data;
  if (msg.type==='settings') sound.enabled=Boolean(msg.sound);
  if (msg.type==='pause') pauseGame();
  if (msg.type==='key' && typeof msg.key==='string') {
    if (msg.phase==='down' && msg.key==='Enter' && panel.open && !msg.repeat) document.activeElement?.click();
    else handleKey(msg.key,msg.phase==='down',msg.repeat);
  }
});
byId('start').addEventListener('click',startGame);
byId('instructions').addEventListener('click',showHelp);
byId('pause').addEventListener('click',pauseGame);
sendToShell('ready');
