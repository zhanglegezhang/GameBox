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
let shownZone = null;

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
  if (meter.getAttribute('aria-valuenow') === String(current) &&
      meter.getAttribute('aria-valuemax') === String(maximum) && fill.style.transform) return;
  fill.style.transform = 'scaleX(' + (current / maximum) + ')';
  meter.setAttribute('aria-valuemax', String(maximum));
  meter.setAttribute('aria-valuenow', String(current));
}

function paint(blend = 1) {
  painter.draw(run,blend);
  const p = run.player;
  if (shownZone !== run.zone) {
    shownZone = run.zone;
    writeText('zone-name',run.zone.name);
    const route = byId('route');
    if (route.childElementCount !== IRON_DISTRICT.length) {
      route.replaceChildren(...IRON_DISTRICT.map(() => document.createElement('i')));
    }
    for (const [i, mark] of [...route.children].entries()) mark.classList.toggle('on',i<=run.zoneIndex);
    route.setAttribute('aria-label','第 ' + (run.zoneIndex + 1) + ' 关，共 ' + IRON_DISTRICT.length + ' 关');
  }
  const landmark = run.nearbyLandmark();
  writeText('landmark-name', landmark?.label || '');
  writeText('area-sign', !landmark && run.areaBanner > 0 ? run.zone.sign : '');
  writeText('hp-count', p.hp + ' / ' + MAX_HEALTH);
  showMeter('hp-fill',p.hp,MAX_HEALTH);
  const equipped = EQUIPMENT[p.weapon?.kind];
  writeText('weapon-name',equipped?.name || '徒手');
  const exchangeLabel = equipped ? (run.nearbyWeapon() ? '交换武器' : '丢下武器') : '拾取武器';
  writeText('exchange-label',exchangeLabel);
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
  byId('hint').hidden = Boolean(run.notice);
  if (!run.notice) writeText('hint',run.hint());
  byId('boost').hidden = p.boost <= 0;
  if (p.boost > 0) writeText('boost','强化拳套　' + Math.ceil(p.boost/COMBAT_TICKS_PER_SECOND) + ' s');
  byId('notice').hidden = !run.notice;
  if (run.notice) writeText('notice',run.notice.text);
  const boss = run.enemies.find(e=>isBoss(e.kind));
  byId('boss').hidden = !boss || boss.hp<=0 || Math.abs(boss.x-p.x)>240;
  if (boss && !byId('boss').hidden) {
    writeText('boss-name',FOES[boss.kind].name);
    showMeter('boss-fill',boss.hp,boss.maxHp);
    const move = ENEMY_MOVES[boss.action];
    const wind = move && enemyWindup(boss);
    const warning = move && boss.age <= wind ? move.warning : '';
    const recovering = move && boss.age > wind + move.active;
    writeText('boss-move',recovering ? '收势　可以反击' : warning || '');
  }
}

function getInput() {
  const input = {
    dir: Number(held.has('d') || held.has('arrowright')) - Number(held.has('a') || held.has('arrowleft')),
    down: held.has('s') || held.has('arrowdown'), guard: held.has('l'),
    jump: held.has(' '), jumpTap: taps.has(' '),
    light: taps.has('j'), heavy: taps.has('k'), exchange: taps.has('e')
  };
  taps.clear();
  return input;
}

function showPanel(mode, kicker, title, description, buttons) {
  viewMode = mode;
  const help = mode === 'help';
  panel.classList.toggle('pause-menu', mode === 'paused');
  panel.classList.toggle('help-menu', help);
  cancelAnimationFrame(animation);
  resetInput();
  writeText('panel-kicker', kicker);
  writeText('panel-title', title);
  writeText('panel-text', description);
  byId('panel-text').hidden = !description;
  const controls = byId('controls');
  controls.hidden = !help;
  const actions = byId('panel-actions');
  actions.replaceChildren();
  buttons.forEach(([label, callback],i) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = i===0 ? 'primary' : 'secondary';
    button.textContent = label;
    if (mode === 'paused' && i === 0) {
      const key = document.createElement('kbd');
      key.textContent = 'Esc';
      key.setAttribute('aria-hidden', 'true');
      button.setAttribute('aria-keyshortcuts', 'Escape');
      button.appendChild(key);
    }
    button.addEventListener('click',callback);
    actions.appendChild(button);
  });
  if (!panel.open) panel.showModal();
  actions.firstElementChild.focus({preventScroll:true});
  if (help) controls.scrollTop = 0;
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
  painter.rememberPositions(run);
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
  shownZone = null;
  sendToShell('run-started');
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
  showPanel('paused', run.zone.name, '已暂停', '',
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
    sendToShell('run-won');
    showPanel('won','华沙旧厂区','六关通关','装甲监工倒下了。你穿过了整座厂区，击败 ' + run.defeated + ' 名敌人。',
      [['再闯一次',startGame],[exitLabel,leaveGame]]);
  }
}

function frame(time) {
  if (viewMode !== 'play') return;
  if (lastTime !== null) remainder += Math.min(time - lastTime,100);
  lastTime = time;
  const interval = 1000 / COMBAT_TICKS_PER_SECOND;
  while (remainder >= interval && (run.status==='active' || run.status==='bossFalling')) {
    painter.rememberPositions(run);
    run.step(getInput());
    for (const event of run.events) sound.play(event);
    remainder -= interval;
  }
  paint(run.status==='won' ? 1 : Math.min(1,remainder/interval));
  if (run.status==='lost') finish();
  // Present the cleared arena once before opening the victory dialog.
  else if (run.status==='won') animation=requestAnimationFrame(finish);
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
    if (run.status!=='active') return true;
    if (!repeat && !held.has(key)) { taps.add(key); sound.unlock(); }
    held.add(key);
    return true;
  }
  // A repeated Escape would otherwise trigger the dialog's native cancel action.
  if (repeat) return key==='escape' && panel.open;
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
