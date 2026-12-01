// Windows / Node 22+ · node tools/resume-desktop-test.js [GameBox.exe] [tetris|jelly|all]
// 独立原生数据目录和 WebView2 配置。仅终止本脚本启动的测试进程。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');

const exe = path.resolve(process.argv[2] || path.join(__dirname, '..', 'GameBox.exe'));
const tempParent = path.resolve(os.tmpdir());
const ui = path.resolve(__dirname, '../ui');
let temporary, dataDir, child, socket, port, releaseHash, buildStamp;

function fileHash(file) { return createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }

function verifyRelease() {
  const output = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File',
    path.join(__dirname, 'build.ps1'), '-VerifyRelease', '-ExecutablePath', exe], { encoding: 'utf8', windowsHide: true });
  const verified = output.match(/Verified build ([A-F0-9]{64}) \/ EXE SHA256 ([A-F0-9]{64})/i);
  assert.ok(verified, '未找到可核对的构建指纹');
  const stamp = 'GameBoxSource/v1:' + verified[1].toUpperCase();
  if (buildStamp) assert.equal(buildStamp, stamp);
  buildStamp = stamp;
  assert.equal(fileHash(exe), verified[2].toLowerCase());
  console.log(verified[0]);
}

function verifyHash() {
  assert.equal(fileHash(exe), releaseHash, '本轮冻结的 EXE 在测试期间发生了变化');
}

async function verifyEmbedded(evaluate) {
  const shellFiles = ['index.html', 'api.js', 'app.js', 'checkpoints.js', 'styles.css'];
  const files = [...shellFiles, 'games/session.js', 'games/manifest.json'];
  for (const game of ['jelly', 'tetris']) {
    for (const file of fs.readdirSync(path.join(ui, 'games', game), { withFileTypes: true })) {
      if (file.isFile()) files.push('games/' + game + '/' + file.name);
    }
  }
  const shellScripts = await evaluate('performance.getEntriesByType("resource").filter(r => r.initiatorType === "script").map(r => new URL(r.name).pathname)');
  for (const name of shellFiles.filter(f => f.endsWith('.js'))) assert.ok(shellScripts.includes('/' + name), '外壳未加载 ' + name);
  const urls = files.map(file => file.startsWith('games/') ? 'http://game.localhost/g/' + file.slice(6) : '/' + file);
  const hashes = await evaluate('Promise.all(' + JSON.stringify(urls) + `.map(async url => {
    const response = await fetch(url, { cache: 'no-store' });
    if (!response.ok) throw new Error(url + ' HTTP ' + response.status);
    const digest = await crypto.subtle.digest('SHA-256', await response.arrayBuffer());
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
  }))`);
  files.forEach((file, i) => assert.equal(hashes[i], fileHash(path.join(ui, file)), '运行中内嵌资源与当前源码不同：' + file));
  verifyHash();
}

async function until(label, inspect, timeout = 16000) {
  const end = Date.now() + timeout;
  let lastError;
  do {
    try { const result = await inspect(); if (result) return result; }
    catch (error) { lastError = error; }
    await delay(85);
  } while (Date.now() < end);
  throw new Error(label + ' 超时' + (lastError ? ' (' + lastError.message + ')' : ''));
}

async function freePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const value = server.address().port;
  await new Promise(resolve => server.close(resolve));
  return value;
}

function running() {
  return child && child.exitCode === null && child.signalCode === null;
}

async function forceStop() {
  if (!running()) return;
  const pid = child.pid;
  execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'pipe', timeout: 15000 });
  await until('测试进程退出 ' + pid, () => !running());
  verifyHash();
}

async function launch(id) {
  assert.ok(!running());
  verifyHash();
  port = await freePort();
  child = spawn(exe, ['--play', id], {
    cwd: path.dirname(exe), stdio: 'ignore', windowsHide: true,
    env: { ...process.env, GAMEBOX_TEST_DATA_DIR: dataDir,
      WEBVIEW2_USER_DATA_FOLDER: path.join(temporary, 'webview-' + port),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-address=127.0.0.1 --remote-debugging-port=' + port +
        ' --disable-features=CalculateNativeWinOcclusion --disable-backgrounding-occluded-windows --disable-renderer-backgrounding' }
  });
  await once(child, 'spawn');
  const target = await until('隔离 WebView2 启动', async () => {
    if (!running()) throw new Error('GameBox 已退出');
    const response = await fetch('http://127.0.0.1:' + port + '/json/list', { signal: AbortSignal.timeout(1000) });
    return (await response.json()).find(t => t.type === 'page' && t.url.startsWith('http://tauri.localhost'));
  }, 30000);
  socket = new WebSocket(target.webSocketDebuggerUrl);
  await once(socket, 'open');
  let serial = 0;
  const calls = new Map();
  socket.addEventListener('message', event => {
    const reply = JSON.parse(event.data);
    const call = calls.get(reply.id);
    if (!call) return;
    calls.delete(reply.id);
    if (reply.error) call.reject(new Error(reply.error.message)); else call.resolve(reply.result);
  });
  socket.addEventListener('close', () => {
    for (const call of calls.values()) call.reject(new Error('WebView2 已退出'));
    calls.clear();
  });
  function cdp(method, params = {}, sessionId) {
    return new Promise((resolve, reject) => {
      const id = ++serial;
      const timer = setTimeout(() => { calls.delete(id); reject(new Error(method + ' 未响应')); }, 5000);
      calls.set(id, {
        resolve: value => { clearTimeout(timer); resolve(value); },
        reject: error => { clearTimeout(timer); reject(error); }
      });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
  async function evaluate(expression, sessionId) {
    const reply = await cdp('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true }, sessionId);
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
    return reply.result.value;
  }
  async function inGame(expression) {
    const { targetInfos } = await cdp('Target.getTargets');
    const target = targetInfos.find(t => t.type === 'iframe' && t.url.startsWith('http://game.localhost/g/' + id + '/'));
    assert.ok(target, '找不到已启动的游戏画面');
    const { sessionId } = await cdp('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    try { return await evaluate(expression, sessionId); }
    finally { await cdp('Target.detachFromTarget', { sessionId }); }
  }
  await cdp('Page.bringToFront');
  const actual = await until('原生测试数据目录', () => evaluate('window.api?.games.list().then(r => r.userDir)'));
  assert.equal(path.resolve(actual).toLowerCase(), path.join(dataDir, 'games').toLowerCase());
  assert.equal(await evaluate('window.api.app.info().then(info => info.buildStamp)'), buildStamp);
  await verifyEmbedded(evaluate);
  return {
    evaluate, inGame,
    async clickGameButton(selector) {
      const center = await inGame(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el?.checkVisibility() || el.disabled) return null;
        const r = el.getBoundingClientRect();
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      })()`);
      assert.ok(center, '游戏按钮不可见 ' + selector);
      const frame = await evaluate('document.querySelector("#frame").getBoundingClientRect().toJSON()');
      const point = { x: frame.x + center.x, y: frame.y + center.y, button: 'left', clickCount: 1 };
      await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', ...point });
      await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point });
    },
    click: selector => evaluate('document.querySelector(' + JSON.stringify(selector) + ').click()'),
    key: async (key, code, virtualKey) => {
      // 焦点可以在外壳或 iframe，操作走 WebView2 的普通键盘事件。
      await cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code, windowsVirtualKeyCode: virtualKey });
      await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: virtualKey });
    }
  };
}

function read(id) {
  return JSON.parse(fs.readFileSync(path.join(dataDir, 'checkpoints', id + '.json'), 'utf8'));
}
function checkpoint(id, predicate, label) {
  return until(label, () => { const record = read(id); return predicate(record) && record; });
}
function boardView(s) {
  return s.board.map(row => row.map(c => typeof c === 'object' && c !== null ? [c.c, c.pw ?? null] : c));
}
function playedState(s) {
  return { board: boardView(s), piece: s.piece, score: s.score, lines: s.lines,
    held: s.holdType ?? s.holdSpec, canHold: s.canHold, queue: s.queue, bag: s.bag, randomState: s.randomState };
}
async function dialog(page, text) {
  await until(text, () => page.evaluate('document.querySelector("#session-dialog").open && ' +
    'document.querySelector("#session-title").textContent.includes(' + JSON.stringify(text) + ')'));
}
async function move(page, id) {
  const before = read(id);
  assert.ok(before.snapshot.piece);
  const right = before.snapshot.piece.x <= 3;
  return until('移动当前块并落盘 ' + id, async () => {
    await page.key(right ? 'ArrowRight' : 'ArrowLeft', right ? 'ArrowRight' : 'ArrowLeft', right ? 39 : 37);
    await delay(300);
    const next = read(id);
    return next.snapshot?.piece && next.snapshot.piece.x !== before.snapshot.piece.x && next;
  }).catch(async error => {
    const record = read(id);
    const view = await page.inGame('({ hidden:document.hidden, focused:document.hasFocus(), overlay:document.querySelector("#overlay")?.hidden })');
    throw new Error(error.message + ' ' + JSON.stringify({ view, initial:before.snapshot.piece, current:record.snapshot?.piece,
      revision:record.revision, previous:before.revision, paused:record.snapshot?.paused, countdown:record.snapshot?.countdown }));
  });
}

async function back(page) {
  await page.click('#btn-back');
  await until('回到游戏库', () => page.evaluate('document.querySelector("#player").hidden && !state.current'));
}
async function openSaved(page, id) {
  await page.click('[data-launch="' + id + '"]');
  await dialog(page, '继续');
  await page.click('#session-primary');
}
async function install(page, id, snapshot) {
  const revision = read(id).revision;
  const saved = await page.evaluate('window.api.checkpoints.put(' +
    [id, revision, snapshot].map(v => JSON.stringify(v)).join(',') + ')');
  assert.equal(read(id).revision, saved.revision);
  return saved;
}

function classicClear(seed) {
  const s = structuredClone(seed);
  s.board = Array.from({ length: 20 }, () => Array(10).fill(null));
  s.board[19].fill('#4f7cff');
  for (const y of [18, 19]) for (const x of [0, 1]) s.board[y][x] = '#ffd93d';
  return Object.assign(s, { piece: { type: 'O', rot: 0, x: 0, y: 18 }, clearing: { rows: [19], t: 110 },
    score: 750, lines: 9, level: 1, combo: 0, hitStop: 20, countdown: -421 });
}

function jellyFill(seed) {
  const s = structuredClone(seed);
  s.board = Array.from({ length: 24 }, () => Array(12).fill(null));
  s.board[22] = Array.from({ length: 12 }, () => ({ c: '#ffeeaa', oy: 0, ov: 0, pw: null }));
  Object.assign(s.board[22][5], { c: '#fffaf0', pw: 'fill', born: 0.95, oy: -1.71, fillPending: true });
  return Object.assign(s, { piece: null, spawnQueued: true, score: 700,
    fillChain: { x: 5, row: 22, ex: 5, phase: 'settle', t: 0 } });
}

function jellyBomb(seed) {
  const s = structuredClone(seed);
  s.piece = { type: 'O', rot: 0, x: 4, y: 2, pw: { sx: 0, sy: 0, kind: 'bomb' } };
  s.board[23][3] = { c: '#4dd4ff', oy: 0, ov: 0, pw: 'up' };
  s.countdown = -421;
  return s;
}

// O 的金冠先随底行消除。下一根横 I 能穿过井口，补齐剩下金甲所在的行。
function jellySweep(seed) {
  const s = structuredClone(seed);
  const cell = (c = '#5598cc') => ({ c, oy: 0, ov: 0 });
  for (let x = 2; x < 12; x++) s.board[23][x] = cell();
  for (const x of [2, 3, 8, 9, 10, 11]) s.board[22][x] = cell();
  const palette = ['#44c7db', '#a781e7', '#ff9672', '#72cd91'];
  const rows = [[0,1,2,8,9,10,11], [0,1,2,3,8,9,10,11], [0,1,2,3,8,9,10,11], [1,3,9,11]];
  rows.forEach((xs, i) => xs.forEach(x => { s.board[14 + i][x] = cell(palette[(i + (x >> 1)) % palette.length]); }));
  s.piece = { type: 'O', x: 0, y: 22, rot: 0, pw: { kind: 'sweep', sx: 0, sy: 1, other: { sx: 0, sy: 0 } } };
  s.queue[0] = { type: 'I', pw: null };
  s.countdown = -421;
  return s;
}

async function testHeroDirections(page, seed) {
  const id = 'jelly';
  for (const [kind, direction, randomState, tiedRight] of [
    ['sweep','rtl',7], ['sweep','ltr',1], ['bajie','up',7], ['bajie','down',1],
    ['bajie','up',7,2], ['bajie','down',1,3], ['bajie','up',0,8], ['bajie','down',4,9]
  ]) {
    const s = jellySweep(seed);
    s.piece.pw = { kind, sx:0, sy:1, other:{sx:1,sy:1} };
    s.randomState = randomState;
    const tied = tiedRight !== undefined;
    if (kind === 'bajie') {
      const heights = tied ? [[2,4],[8,4],[1,7],[3,7],[7,7],[9,7]] : [[direction === 'up' ? 0 : 11,5]];
      for (const [x,y] of heights) s.board[y][x] = {c:'#62b5cc',oy:0,ov:0};
    }
    const fixture = await install(page,id,s);
    await openSaved(page,id);
    await checkpoint(id,r => r.revision > fixture.revision && r.snapshot?.piece?.pw?.kind === kind,'还原双格方块');
    const live = await until('硬降双格方块并消行',async () => {
      const before = read(id).snapshot;
      if (before?.piece?.pw?.kind === kind && before.lines === 0) await page.key(' ', 'Space', 32);
      await delay(70);
      const next = read(id).snapshot;
      return next?.lines === 1 && next.sweeps.length === 1 && next;
    });
    const effect = live.sweeps[0];
    assert.equal(effect.direction,direction); assert.equal(effect.kind,kind);
    assert.equal(live.randomState,(randomState + 0x6d2b79f5) >>> 0);
    assert.equal(live.score,100);
    const xs = (snapshot,y) => snapshot.board[y].flatMap((cell,x) => cell ? [x] : []);
    if (kind === 'sweep') {
      assert.deepEqual(xs(live,15),[]); assert.deepEqual(xs(live,16),[]);
      assert.deepEqual(xs(live,17),direction === 'rtl' ? [1,3,9,11] : [0,2,8,10]);
      assert.deepEqual(xs(live,18),[1,3,9,11]); assert.equal(effect.cells.length,19);
    } else {
      const right = tied ? tiedRight : direction === 'up' ? 1 : 11;
      assert.equal(effect.rightColumn,right);
      assert.ok(live.board.every(row => !row[right-1] && !row[right]));
      if (tied) {
        const peak = right <= 3 ? 2 : 8;
        const neighbor = peak === right ? peak-1 : peak+1;
        assert.ok(effect.cells.some(c => c.x===peak && c.y===5));
        assert.ok(effect.cells.some(c => c.x===neighbor && c.y===8));
        assert.ok(live.board[5][peak===2 ? 8 : 2]);
      } else {
        const edge = direction === 'up' ? 0 : 11;
        assert.deepEqual(effect.cells.map(c => [c.x,c.y]), [[edge,6],
          ...[15,16,17].flatMap(y => [[right-1,y],[right,y]]),[right,18],[right-1,23],[right,23]]);
        assert.deepEqual(xs(live,15),edge === 0 ? [2,8,9,10,11] : [0,1,2,8,9]);
      }
    }
    if (direction === 'down' && !tied) {
      await until('钉耙挥击已开始',async () => {
        await page.inGame('window.GameSession.changed(true)');
        return read(id).snapshot?.sweeps?.[0]?.t > 470;
      });
      await page.key('p','KeyP',80);
      const midway = (await checkpoint(id,r => r.snapshot?.paused && r.snapshot.sweeps.length === 1,'定格下劈')).snapshot;
      await forceStop();
      page = await launch(id);
      await dialog(page,'继续'); await page.click('#session-primary');
      const restored = await checkpoint(id,r => !r.snapshot?.paused && r.snapshot?.sweeps?.length === 1,'下劈读档');
      assert.deepEqual(restored.snapshot.sweeps,midway.sweeps);
      assert.deepEqual(playedState(restored.snapshot),playedState(midway));
    }
    const settled = await checkpoint(id,r => r.snapshot?.piece && !r.snapshot.sweeps.length && r.snapshot.lines === 1,'挥击结束');
    assert.equal(settled.snapshot.score,live.score);
    assert.deepEqual(boardView(settled.snapshot),boardView(live));
    await back(page);
    console.log('PASS jelly',kind,direction,tied ? '双峰及邻列同高，选中第 '+tiedRight+'、'+(tiedRight+1)+' 列' : '实机硬降触发，消除与保留格正确');
  }
  return page;
}

async function testBajieChain(page, seed) {
  const id = 'jelly';
  for (const trigger of ['同一行集齐两套','第一耙击中第二套','第一耙已清空']) {
    const s = structuredClone(seed);
    const block = () => ({c:'#947dd4',oy:0,ov:0});
    s.board = Array.from({length:24}, () => Array(12).fill(null));
    for (let x=4; x<12; x++) s.board[23][x] = block();
    const firstPeak = [[4,4],[3,6],[3,14],[4,14],[3,21],[4,21]];
    const secondPeak = [[7,8],[8,10],[7,14],[8,14],[7,21],[8,21]];
    const selected = trigger === '第一耙已清空' ? [firstPeak] : [firstPeak,secondPeak];
    for (const coords of selected) for (const [x,y] of coords) s.board[y][x] = block();
    if (selected.length === 2) s.board[22][11] = block();
    function pair(y,x,num) {
      Object.assign(s.board[y][x],{pw:'rake',pair:num});
      Object.assign(s.board[y][x+1],{pw:'helm',pair:num});
    }
    pair(23,4,1);
    if (trigger === '第一耙击中第二套') pair(14,3,2);
    else pair(23,6,2);
    s.piece = {type:'I',rot:0,x:0,y:22,pw:null};
    s.countdown = -421;
    s.randomState = 1;
    const fixture = await install(page,id,s);
    await openSaved(page,id);
    await checkpoint(id,r => r.revision>fixture.revision && r.snapshot?.piece?.type==='I','还原双八戒实机布局');
    const live = await until(trigger,async () => {
      const before = read(id).snapshot;
      if (before?.lines===0 && before.piece?.type==='I') await page.key(' ','Space',32);
      await delay(70);
      const next = read(id).snapshot;
      return next?.lines===1 && next.sweeps?.length && next;
    });
    assert.deepEqual(live.sweeps.map(e => e.rightColumn),selected.length===1 ? [4] : [4,8]);
    for (const [i,e] of live.sweeps.entries()) {
      assert.equal(e.kind,'bajie');
      assert.deepEqual(e.cells.map(c => [c.x,c.y]),selected[i].map(([x,y]) => [x,y+1]));
    }
    assert.equal(live.score,100);
    assert.deepEqual(live.board.flatMap((row,y) => row.flatMap((c,x) => c ? [[x,y]] : [])),selected.length===1 ? [] : [[11,23]]);
    if (trigger === '第一耙击中第二套') {
      await until('接扫已移到新的最高列和邻列',async () => {
        await page.inGame('window.GameSession.changed(true)');
        const effect = read(id).snapshot?.sweeps?.[0];
        return effect?.rightColumn===8 && effect.t>280;
      });
      await page.key('p','KeyP',80);
      const mid = (await checkpoint(id,r => r.snapshot?.paused && r.snapshot.sweeps[0]?.rightColumn===8,'冻结第二耙')).snapshot;
      await forceStop();
      page = await launch(id);
      await dialog(page,'继续'); await page.click('#session-primary');
      const restored = await checkpoint(id,r => !r.snapshot?.paused && r.snapshot?.sweeps[0]?.rightColumn===8,'续播移位的第二耙');
      assert.deepEqual(restored.snapshot.sweeps,mid.sweeps);
      assert.deepEqual(playedState(restored.snapshot),playedState(mid));
    }
    const done = await checkpoint(id,r => r.snapshot?.lines===1 && r.snapshot.piece && !r.snapshot.sweeps.length,'接扫完毕后生成下一块').catch(async error => {
      const s = read(id).snapshot;
      const view = await page.inGame('({ hidden:document.hidden, focused:document.hasFocus(), overlay:document.querySelector("#overlay")?.hidden })');
      throw new Error(error.message + ' ' + JSON.stringify({ trigger, view, paused:s?.paused, lines:s?.lines,
        piece:s?.piece, spawnQueued:s?.spawnQueued, sweeps:s?.sweeps?.map(e => [e.rightColumn,e.t]), countdown:s?.countdown }));
    });
    assert.equal(done.snapshot.score,100); assert.deepEqual(boardView(done.snapshot),boardView(live));
    await back(page);
    console.log('PASS jelly',trigger,'每耙按实时列高命中',selected.map(coords => coords.length).join(' + '),'格');
  }
  return page;
}

async function testJellyRestarts(page) {
  const id = 'jelly';
  const launchButton = '[data-launch="jelly"]';
  const cancelButton = '#session-dialog [value="cancel"]';
  await page.evaluate(`window.restartDialogsOpened = 0;
    new MutationObserver(changes => {
      for (const change of changes) if (change.oldValue === null) window.restartDialogsOpened++;
    }).observe(document.querySelector('#session-dialog'), { attributes: true, attributeFilter: ['open'], attributeOldValue: true });`);
  const dialogs = () => page.evaluate('window.restartDialogsOpened');
  const fresh = (revision, label) => checkpoint(id, r => r.revision > revision && r.snapshot?.piece &&
    r.snapshot.score === 0 && r.snapshot.lines === 0 && r.snapshot.queue.length === 3 &&
    r.snapshot.board.every(row => row.every(c => c === null)), label);
  async function placeBlock() {
    await checkpoint(id, r => r.snapshot?.piece && !r.snapshot.paused && r.snapshot.countdown <= 0, '新局开场结束');
    await page.key(' ', 'Space', 32);
    return checkpoint(id, r => r.snapshot?.score > 0 && r.snapshot.piece && r.snapshot.board.some(row => row.some(Boolean)), '落下一块并保存得分');
  }

  const saved = read(id);
  assert.ok(saved.snapshot.score > 0);
  await page.click(launchButton); await dialog(page, '继续');
  await page.click(cancelButton);
  await until('取消后留在游戏库', () => page.evaluate('!state.launching && !state.current && !sessionDialog.open'));
  assert.deepEqual(read(id), saved);
  await page.click(launchButton); await dialog(page, '继续');
  await page.click('#session-secondary');
  await fresh(saved.revision, '游戏库内点一次重新开始即开新局');
  assert.equal(await dialogs(), 2, '两次打开游戏各显示一个选择框');
  console.log('PASS jelly 游戏库取消保留原存档，再进游戏点一次重新开始直接开新局');

  await page.key('r', 'KeyR', 82); await dialog(page, '重新开始');
  const countdown = await checkpoint(id, r => r.snapshot?.paused && r.snapshot.countdown > 0, '在开场倒数内冻结');
  await delay(countdown.snapshot.countdown + 150);
  await page.click(cancelButton);
  await checkpoint(id, r => r.revision > countdown.revision && !r.snapshot?.paused &&
    r.snapshot?.countdown > 0 && r.snapshot.countdown < countdown.snapshot.countdown, '取消后倒数继续逐帧推进');
  assert.equal(await dialogs(), 3);
  console.log('PASS jelly 开场按 R 并停留到原倒数结束后取消，仍从原倒数继续');

  const first = await placeBlock();
  await page.key('Escape', 'Escape', 27);
  await checkpoint(id, r => r.snapshot?.paused && r.snapshot.score === first.snapshot.score, '进入暂停菜单');
  assert.equal(await page.inGame('document.querySelector("#ov-second").innerText'), '重新开始');
  await page.clickGameButton('#ov-second');
  await fresh(first.revision, '暂停菜单点一次重新开始即开新局');
  assert.equal(await dialogs(), 3, '暂停菜单重开不追加外壳弹窗');
  console.log('PASS jelly 暂停菜单点击重新开始直接开新局');

  const second = await placeBlock();
  await page.key('r', 'KeyR', 82); await dialog(page, '重新开始');
  const frozen = await checkpoint(id, r => r.snapshot?.paused && r.snapshot.score === second.snapshot.score, 'R 键确认期间冻结棋盘');
  assert.equal(await page.inGame('document.querySelector("#overlay").hidden'), true, 'R 键只显示外壳确认框');
  await page.click(cancelButton);
  const resumed = await checkpoint(id, r => r.revision > frozen.revision && r.snapshot?.piece && !r.snapshot.paused, '取消后原局继续');
  assert.deepEqual(playedState(resumed.snapshot), playedState(frozen.snapshot));
  assert.equal(await dialogs(), 4);
  await page.key('r', 'KeyR', 82); await dialog(page, '重新开始');
  await page.click('#session-primary');
  await fresh(resumed.revision, 'R 键一次确认后开新局');
  assert.equal(await dialogs(), 5);
  console.log('PASS jelly R 键只弹一个确认框，取消后原棋盘及得分恢复，确认后重置');
}

async function testGame(id) {
  let page = await launch(id);
  const initial = await checkpoint(id, r => r.snapshot?.piece, '新局首个快照');
  await move(page, id);
  await page.key('c', 'KeyC', 67);
  await checkpoint(id, r => r.snapshot?.holdType || r.snapshot?.holdSpec, '暂存记录');
  await page.key(' ', 'Space', 32);
  await checkpoint(id, r => r.snapshot?.score > 0 && r.snapshot.piece, '硬降结算');
  await forceStop();
  const saved = read(id);
  page = await launch(id);
  await dialog(page, '继续');
  await page.click('#session-primary');
  const restored = await checkpoint(id, r => r.revision > saved.revision && r.snapshot, '恢复首帧');
  assert.deepEqual(playedState(restored.snapshot), playedState(saved.snapshot));
  await move(page, id);
  console.log('PASS', id, '实机移动、暂存、硬降，终止测试进程树后从磁盘恢复并继续操作');
  const beforeReturn = read(id).revision;
  await back(page);
  assert.ok(read(id).revision > beforeReturn);
  console.log('PASS', id, '返回大厅前保存当前对局');

  if (id === 'tetris') {
    const fixture = await install(page, id, classicClear(initial.snapshot));
    await openSaved(page, id);
    const during = await checkpoint(id, r => r.revision > fixture.revision && r.snapshot?.clearing, '经典版待消行恢复');
    assert.equal(during.snapshot.score, 750);
    // 消行状态真实落盘。在恢复保护倒数中终止进程，使短暂的待结算窗口可重复命中。
    await forceStop();
    const pendingClear = read(id);
    assert.equal(pendingClear.snapshot.clearing.t, 110);
    page = await launch(id);
    await dialog(page, '继续'); await page.click('#session-primary');
    const again = await checkpoint(id, r => r.revision > pendingClear.revision && r.snapshot?.clearing, '再次读出待消行状态');
    assert.deepEqual(again.snapshot.clearing, pendingClear.snapshot.clearing);
    assert.equal(again.snapshot.score, 750);
    await checkpoint(id, r => r.snapshot?.score === 900 && r.snapshot.lines === 10 &&
      r.snapshot.combo === 1 && !r.snapshot.clearing, '经典版消行结算一次');
    await back(page);
    console.log('PASS tetris 待消行还剩 110ms，恢复保护倒数内强杀并再次恢复，900 分 / 10 行，连击只结算一次');
  } else {
    const fill = await install(page, id, jellyFill(initial.snapshot));
    await openSaved(page, id);
    // 此时恢复倒数已经结束，补格动画必须真实推进，而且最新进度已写到磁盘。
    await checkpoint(id, r => r.revision > fill.revision && r.snapshot?.fillChain?.phase === 'settle' &&
      r.snapshot.board[22][5].born < 0.9 && r.snapshot.board[22][5].born > 0, '果冻实际动画正在补格');
    await forceStop();
    const midway = read(id);
    assert.equal(midway.snapshot.fillChain.phase, 'settle');
    page = await launch(id);
    await dialog(page, '继续'); await page.click('#session-primary');
    const reopened = await checkpoint(id, r => r.revision > midway.revision && r.snapshot?.fillChain, '补格强杀后的恢复首帧');
    assert.deepEqual(reopened.snapshot.board, midway.snapshot.board);
    assert.deepEqual(reopened.snapshot.fillChain, midway.snapshot.fillChain);
    await checkpoint(id, r => r.snapshot?.score === 800 && r.snapshot.lines === 1 && r.snapshot.piece &&
      !r.snapshot.fillChain && r.snapshot.board[23][5] && !r.snapshot.board[23][5].pw, '果冻补满后继续填充及生成');
    await back(page);
    console.log('PASS jelly 实际补格动画进行中强杀、恢复原进度，补满后仅结算一次并继续下一行');

    const setBomb = await install(page, id, jellyBomb(initial.snapshot));
    await openSaved(page, id);
    await checkpoint(id, r => r.revision > setBomb.revision && r.snapshot?.piece?.pw?.kind === 'bomb', '还原待落炸弹');
    // 软降成功表示三秒倒数结束，此时只发送一次硬降。
    await until('炸弹可控', async () => {
      await page.key('ArrowDown', 'ArrowDown', 40); await delay(260);
      return read(id).snapshot?.score > setBomb.snapshot.score;
    });
    await page.key(' ', 'Space', 32);
    await checkpoint(id, r => r.snapshot?.levelDrop === 1 && r.snapshot.rings.length === 2 &&
      r.snapshot.board.every(row => row.every(c => c === null)), '真实硬降触发炸弹和波及道具');
    await page.key('Escape', 'Escape', 27);
    await checkpoint(id, r => r.snapshot?.paused && r.snapshot.rings.length > 0, '定住爆炸冲击波');
    await forceStop();
    const blasted = read(id);
    assert.ok(blasted.snapshot.rings.length > 0 && blasted.snapshot.paused);
    page = await launch(id);
    await dialog(page, '继续'); await page.click('#session-primary');
    const rebuilt = await checkpoint(id, r => r.revision > blasted.revision && r.snapshot?.rings?.length, '爆炸中途恢复');
    assert.deepEqual(rebuilt.snapshot.rings, blasted.snapshot.rings);
    assert.deepEqual(playedState(rebuilt.snapshot), playedState(blasted.snapshot));
    await checkpoint(id, r => r.snapshot?.levelDrop === 1 && !r.snapshot.rings.length &&
      r.snapshot.score === blasted.snapshot.score, '冲击波自然结束，减速和计分没有重复');
    await back(page);
    console.log('PASS jelly 硬降引爆并波及减速道具，冲击波出现后暂停、强杀、重开，爆炸效果只结算一次');
    const fixture = await install(page, id, jellySweep(initial.snapshot));
    await openSaved(page, id);
    await checkpoint(id, r => r.revision > fixture.revision && r.snapshot?.piece?.pw?.kind === 'sweep', '金冠金甲入场');
    await until('第一格消除', async () => {
      if (read(id).snapshot?.piece?.type === 'O') await page.key(' ', 'Space', 32);
      await delay(90);
      return read(id).snapshot?.board[23][0]?.primed;
    });
    await forceStop();
    const half = read(id).snapshot;
    assert.equal(half.board[23][0].pw, 'armor');
    assert.equal(half.lines, 1);
    assert.equal(half.sweeps.length, 0);
    page = await launch(id);
    await dialog(page, '继续'); await page.click('#session-primary');
    await checkpoint(id, r => r.snapshot?.piece?.type === 'I' && r.snapshot.board[23][0]?.primed, '半套披挂恢复');
    await until('第二格消除后出棒', async () => {
      if (read(id).snapshot?.piece?.type === 'I') await page.key(' ', 'Space', 32);
      await delay(90);
      return read(id).snapshot?.sweeps?.length === 1;
    });
    const moving = async (since, label) => until(label, async () => {
      await page.inGame('window.GameSession.changed(true)');
      const effect = read(id).snapshot?.sweeps?.[0];
      return effect && effect.t > since && effect;
    });
    await moving(315, '棒头已经命中，冻结挥击现场');
    await page.key('p', 'KeyP', 80);
    const swinging = (await checkpoint(id, r => r.snapshot?.paused && r.snapshot.sweeps.length === 1, '冻结出棒现场')).snapshot;
    assert.equal(swinging.sweeps[0].cells.length, 19);
    assert.equal(swinging.lines, 2);
    assert.ok(swinging.board[16].every(c => !c) && swinging.board[17].every(c => !c));
    const kept = swinging.sweeps[0].direction === 'ltr' ? [0,2,8,10] : [1,3,9,11];
    assert.deepEqual(swinging.board[18].flatMap((c, x) => c ? [x] : []), kept);
    assert.deepEqual(swinging.board[19].flatMap((c, x) => c ? [x] : []), [1,3,9,11]);
    await forceStop();
    page = await launch(id);
    await dialog(page, '继续'); await page.click('#session-primary');
    const resumed = await checkpoint(id, r => !r.snapshot?.paused && r.snapshot?.sweeps?.length === 1, '横扫演出恢复');
    assert.deepEqual(resumed.snapshot.sweeps, swinging.sweeps);
    const natural = await checkpoint(id, r => r.snapshot?.piece && !r.snapshot.sweeps.length && r.snapshot.lines === 2 &&
      r.snapshot.score === swinging.score, '横扫结束并出下一块');
    await back(page);
    console.log('PASS jelly 两次消除完整披挂，挥棒击碎 7 + 8 + 4 格、保留第四行，强退后从原动画帧续玩且不重复计分');
    await install(page, id, swinging);
    await openSaved(page, id);
    const beforeSkip = await moving(swinging.sweeps[0].t + 15, '恢复后可快进');
    const sent = performance.now();
    await page.key(' ', 'Space', 32);
    const skipped = await checkpoint(id, r => r.snapshot?.piece && !r.snapshot.sweeps.length, '一次空格完成挥棒');
    assert.ok(performance.now() - sent < 1000 - beforeSkip.t, '空格结束演出早于自然播放的收棒时刻');
    assert.deepEqual(playedState(skipped.snapshot), playedState(natural.snapshot));
    await back(page);
    console.log('PASS jelly 同一现场一次空格快进，棋盘、行数、得分、下一块及队列与自然播放一致');
  }

  if (id === 'jelly') {
    page = await testHeroDirections(page,initial.snapshot);
    page = await testBajieChain(page,initial.snapshot);
    await testJellyRestarts(page);
  } else {
    await page.click('[data-launch="' + id + '"]');
    await dialog(page, '继续');
    await page.click('#session-secondary'); await dialog(page, '重新开始');
    const oldRevision = read(id).revision;
    await page.click('#session-dialog [value="cancel"]');
    await dialog(page, '继续');
    assert.equal(read(id).revision, oldRevision);
    await page.click('#session-secondary'); await dialog(page, '重新开始');
    await page.click('#session-primary');
    await checkpoint(id, r => r.revision > oldRevision && r.snapshot?.score === 0 &&
      r.snapshot.board.every(row => row.every(c => c === null)), '重开后的独立新局');
    console.log('PASS', id, '取消重开保留旧档，确认重开后棋盘及分数重置');
    await back(page);
    const s = structuredClone(initial.snapshot);
    Object.assign(s, { piece: { type: 'O', rot: 0, x: 0, y: 18 }, countdown: -421 });
    s.queue[0] = 'O'; s.board[0][4] = '#ffd93d';
    const fixture = await install(page, id, s);
    await openSaved(page, id);
    await checkpoint(id, r => r.revision > fixture.revision && r.snapshot?.piece?.y === 18, '经典版结束现场');
    await until('游戏结束清档', async () => {
      await page.key(' ', 'Space', 32);
      await delay(150);
      return read(id).snapshot === null;
    });
    await back(page);
    await page.click('[data-launch="tetris"]');
    await checkpoint(id, r => r.snapshot?.score === 0, '已结束对局直接启动新局');
    console.log('PASS tetris 出生受阻判定结束、清档，再进入直接新开');
  }
  const beforeClose = read(id).revision;
  if (id === 'tetris') {
    await page.click('[data-win="close"]').catch(e => { if (running() && !e.message.includes('WebView2 已退出')) throw e; });
  } else {
    const cmd = 'if (-not (Get-Process -Id ' + child.pid + ').CloseMainWindow()) { exit 1 }';
    execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true, timeout: 10000 });
  }
  await until('正常关闭 ' + id, () => !running());
  verifyHash();
  const closed = read(id);
  assert.ok(closed.revision > beforeClose && closed.snapshot);
  console.log('PASS', id, id === 'tetris' ? '标题栏自绘关闭时落盘' : 'Windows 系统关闭请求时落盘');
}

(async () => {
  assert.equal(process.platform, 'win32');
  verifyRelease();
  releaseHash = fileHash(exe);
  console.log('EXE SHA-256', releaseHash);
  assert.ok(fs.readFileSync(exe).includes(Buffer.from('GAMEBOX_TEST_DATA_DIR')), '请先构建支持隔离数据目录的版本');
  const selection = process.argv[3] || 'all';
  assert.ok(['all', 'tetris', 'jelly'].includes(selection), '请选择 tetris、jelly 或 all');
  temporary = fs.mkdtempSync(path.join(tempParent, 'gamebox-desktop-resume-'));
  dataDir = path.join(temporary, 'data');
  try {
    for (const id of selection === 'all' ? ['tetris', 'jelly'] : [selection]) await testGame(id);
    verifyRelease();
    verifyHash();
  } finally {
    await forceStop();
    socket?.close();
    assert.equal(path.dirname(fs.realpathSync(temporary)).toLowerCase(), fs.realpathSync(tempParent).toLowerCase());
    await fs.promises.rm(temporary, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  }
})().catch(error => { console.error(error); process.exitCode = 1; });
