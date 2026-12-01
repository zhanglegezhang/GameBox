const assert = require('node:assert/strict');
const { loadGame, rules } = require('./jelly-test');
const staff = require('../ui/games/jelly/sweep-motion');
const rake = require('../ui/games/jelly/rake-sweep');

function client() {
  let adapter;
  const signals = [];
  const game = loadGame({
    start(value) { adapter = value; },
    changed(urgent) { signals.push(urgent ? 'save' : 'changed'); },
    requestRestart() { signals.push('confirm'); adapter.freeze(); },
    ended() { signals.push('ended'); }
  });
  return { game, adapter, signals };
}
function playing() {
  const state = client();
  state.adapter.newGame();
  state.game.countdownEnd = 0;
  state.game.countdown = -421;
  return state;
}
function key(game, value) { game.keyDownHandler({ key: value, repeat: false, preventDefault() {} }); }
function settle(game) {
  for (let frame = 0; frame < 1800 && (game.clearing || game.spawnQueued || game.fillPending || game.fillActive); frame++) game.update(16);
  assert.ok(game.piece && !game.spawnQueued && !game.clearing && !game.fillActive && !game.fillPending);
}
function resume(snapshot) {
  const result = client();
  result.adapter.restore(JSON.parse(JSON.stringify(snapshot)));
  const before = result.adapter.capture();
  for (let i = 0; i < 59; i++) result.game.update(50);
  result.game.update(49);
  key(result.game, 'ArrowRight'); key(result.game, ' ');
  assert.deepEqual(result.adapter.capture(), before, '前 2999ms 计分、棋盘、所有计时器和动画保持静止');
  result.game.update(1);
  return result;
}
function logical(state) {
  // 新粒子的方向使用视觉随机数；游戏的方块、格色和抽取序列使用存档随机状态。
  const { particles, labels, rings, countdown, paused, ...simulation } = state.adapter.capture();
  return simulation;
}
function put(g, y, x, color = '#4488cc', pw = null) { g.board[y][x] = { c: color, pw, oy: 0, ov: 0 }; }
function roundTripAt(state, snapshot) {
  const copy = resume(snapshot);
  settle(copy.game);
  assert.deepEqual(logical(copy), logical(state));
  return copy;
}
let count = 0;
function test(name, check) { check(); count++; console.log('PASS ' + name); }

test('桌面尚未初始化时不生成对局，不处理下落或键盘', () => {
  const { game, adapter } = client();
  game.update(50); key(game, 'ArrowLeft'); key(game, ' ');
  assert.equal(game.started, false); assert.equal(adapter.capture(), null);
});
test('暂存、按键释放、队列、保底与跨袋随机序列恢复', () => {
  const state = playing();
  key(state.game, 'c'); key(state.game, 'ArrowUp'); key(state.game, 'ArrowLeft');
  const saved = state.adapter.capture();
  assert.ok(saved.holdSpec && !saved.canHold && saved.queue.length === 3);
  const pos = saved.piece.x;
  state.adapter.restore(saved);
  for (let i = 0; i < 60; i++) state.game.update(50);
  for (let i = 0; i < 14; i++) state.game.update(16);
  assert.equal(state.game.piece.x, pos);
  assert.equal(saved.dropAcc, 0, '捕获对象与真实对局不共享可变状态');
  const second = resume(state.adapter.capture());
  for (let i = 0; i < 28; i++) { state.game.spawn(); second.game.spawn(); }
  assert.deepEqual(logical(state), logical(second));
});
test('暂停阻止动画与计时，R 请求确认，游戏结束清档', () => {
  const { game, adapter, signals } = playing();
  key(game, 'R');
  assert.equal(signals.includes('confirm'), true);
  assert.equal(game.paused, true);
  const before = adapter.capture(); game.update(50); assert.deepEqual(adapter.capture(), before);
  adapter.newGame();
  put(game, 0, 5);
  game.spawn('O');
  assert.equal(adapter.capture(), null);
  assert.equal(signals.at(-1), 'ended');
});
test('开场倒数中按 R 再取消，等待确认的时间不计入倒数', () => {
  const clock = Object.getOwnPropertyDescriptor(performance, 'now');
  let now = 1000;
  Object.defineProperty(performance, 'now', { configurable: true, value: () => now });
  try {
    const { adapter, game } = client();
    adapter.newGame();
    now += 400; game.update(16);
    const remaining = game.countdown;
    assert.equal(remaining, 2600);
    const resume = adapter.freeze('restart');
    now += 5000; game.update(16);
    assert.equal(game.countdown, remaining);
    resume(); game.update(16);
    assert.equal(game.countdown, remaining);
  } finally {
    if (clock) Object.defineProperty(performance, 'now', clock);
    else delete performance.now;
  }
});
test('普通消行闪烁中重开页面，恢复 Set 并仅计一次双行分', () => {
  const state = playing(), g = state.game;
  for (const y of [22, 23]) for (let x = 0; x < 10; x++) put(g, y, x);
  g.piece = { type: 'O', x: 10, y: 22, rot: 0, pw: null };
  g.lockPiece(); g.update(16);
  const saved = state.adapter.capture();
  assert.equal(saved.clearing.cells.length, 24); assert.equal(saved.score, 0);
  settle(g); const copy = roundTripAt(state, saved);
  assert.equal(copy.game.score, 300); assert.equal(copy.game.lines, 2);
});
test('补充链在落位或停顿时恢复，续补下一行且不重计', () => {
  const state = playing(), g = state.game;
  for (let x = 0; x < 10; x++) put(g, 21, x, '#ccaa22', x === 5 ? 'fill' : null);
  for (let x = 0; x < 12; x++) if (x !== 5) put(g, 22, x);
  g.piece = { type: 'O', x: 10, y: 20, rot: 0, pw: null };
  g.lockPiece();
  let queued, settling, clearing;
  for (let i = 0; i < 1000 && !clearing; i++) {
    g.update(16);
    if (!queued && g.fillPending) queued = state.adapter.capture();
    if (!settling && g.fillActive?.phase === 'settle' && g.board[22][5].born < 0.6) settling = state.adapter.capture();
    if (g.fillActive?.phase === 'clear' && g.fillActive.t < 200) clearing = state.adapter.capture();
  }
  assert.ok(queued && settling && clearing);
  settle(g);
  for (const saved of [queued, settling, clearing]) {
    const copy = roundTripAt(state, saved);
    assert.equal(copy.game.score, 200);
    assert.equal(copy.game.board[23][5].c, '#fffaf0');
  }
});
test('断裂级联及后续生成闸门恢复，一次落盘一次出块', () => {
  const state = playing(), g = state.game;
  put(g, 21, 5);
  g.piece = { type: 'I', x: 2, y: 19, rot: 0, pw: { sy: 1, sx: 0, kind: 'p2' } };
  g.lockPiece();
  for (let i = 0; i < 12; i++) g.update(16);
  const saved = state.adapter.capture();
  assert.ok(saved.curStage?.length && saved.spawnQueued && !saved.piece);
  settle(g); const copy = roundTripAt(state, saved);
  assert.equal(copy.game.board[23][2].pw, 'p2');
});
test('炸弹已结算的现场恢复冲击波和命中停顿，不再引爆', () => {
  const state = playing(), g = state.game;
  put(g, 22, 3); put(g, 23, 3);
  g.piece = { type: 'O', x: 4, y: 22, rot: 0, pw: { sy: 0, sx: 0, kind: 'bomb' } };
  g.lockPiece();
  const saved = state.adapter.capture();
  assert.ok(saved.rings.length === 2 && saved.hitStop > 0 && saved.particles.length > 0);
  const copy = resume(saved);
  assert.deepEqual(copy.game.rings, saved.rings);
  assert.deepEqual(copy.game.particles, saved.particles);
  for (let i = 0; i < 48; i++) { g.update(16); copy.game.update(16); }
  assert.deepEqual(logical(copy), logical(state));
  assert.equal(copy.game.rings.length, 0);
});
test('旧存档恢复时立即校正滞后等级，保留已有得分、消行数和棋盘', () => {
  const saved = playing().adapter.capture();
  // 真实试玩第 95 锁结束时的旧值：31 行、累计减速 1 次，应为 3 级。
  Object.assign(saved, { lines: 31, levelDrop: 1, level: 2, score: 9964 });
  const { adapter, game } = client();
  adapter.restore(saved);
  const state = adapter.capture();
  assert.equal(state.level, 3);
  assert.equal(state.score, 9964);
  assert.equal(state.lines, 31);
  assert.equal(state.levelDrop, 1);
  assert.deepEqual(state.board, saved.board);
  assert.deepEqual(state.piece, saved.piece);
  assert.deepEqual(state.queue, saved.queue);
  assert.equal(saved.level, 2, '输入快照保持原样');
  assert.equal(Number(game.hudText('level')), 3);
});

// 一块 O 即将在棋盘中间落地。已有三枚标记不会被这一块正常消行，最底行有两枚。
function drought(locks, configure = () => {}) {
  const saved = playing().adapter.capture();
  put(saved, 23, 1, '左下旧格', 'p2');
  put(saved, 23, 8, '右下旧格', 'fill');
  put(saved, 22, 0, '较高旧格', 'm2');
  Object.assign(saved, { dryLocks: locks, randomState: 521, piece: { type: 'O', pw: null, x: 5, y: 0, rot: 0 },
    queue: ['O', 'T', 'I'].map(type => ({ type, pw: null })) });
  configure(saved);
  return resume(saved);
}
function hardLock(state) {
  key(state.game, ' ');
  settle(state.game);
  return state.adapter.capture();
}
function markedGhost(game) {
  const { board, piece, dryLocks } = game.scene();
  return rules.ghostCells(board, piece, dryLocks).filter(cell => cell.pw);
}
function assertGhostMatchesPowerup(game) {
  const kind = game.piece.pw.kind;
  const expected = kind === 'sweep' ? ['armor', 'crown'] : kind === 'bajie' ? ['helm', 'rake'] : [kind];
  assert.deepEqual(markedGhost(game).map(cell => cell.pw).sort(), expected);
}
test('按真正落地的道具计数，满三只后连续锁完 30 块，才为下一活动块补发', () => {
  const state = drought(28, s => { s.piece.pw = { sy: 0, sx: 0, kind: 'm3' }; });
  const game = state.game;
  key(game, 'ArrowRight'); key(game, 'x');
  assert.equal(state.adapter.capture().dryLocks, 28);
  assert.equal(markedGhost(game).length, 0, '未到阈值，普通队列道具会被上限裁掉');
  const at29 = hardLock(state);
  assert.equal(at29.dryLocks, 29, '被裁掉的手中标记不算落地道具');
  assert.equal(at29.piece.pw, null);
  assert.deepEqual(game.preview().queue, at29.queue);
  assert.deepEqual(at29.queue[0], { type: 'T', pw: null }, '尚未落完30块，NEXT 不预支保底');
  const at30 = hardLock(state);
  assert.equal(at30.dryLocks, 30);
  assert.equal(at30.piece.type, at29.queue[0].type);
  assert.ok(at30.piece.pw && rules.PIECES.T[0][at30.piece.pw.sy][at30.piece.pw.sx] === 1);
  assert.deepEqual(at30.queue.slice(0, 2), at29.queue.slice(1));
  assertGhostMatchesPowerup(game);
  assert.equal(game.board[23][1].pw, 'p2', '生成活动块和渲染幽灵不撤旧标');
  const copy = resume(at30);
  assert.deepEqual(copy.adapter.capture().piece, at30.piece);
  assert.equal(copy.adapter.capture().randomState, at30.randomState, '恢复补发中的块不重抽');
  hardLock(state); hardLock(copy);
  assert.deepEqual(logical(copy), logical(state));
  assert.equal(copy.adapter.capture().dryLocks, 0);
});
test('已有四个标记时沿用队首道具，旋转后的幽灵和落盘一致，只把最底最左旧格变普通', () => {
  const mark = { sy: 1, sx: 3, kind: 'm1' };
  const state = drought(29, s => {
    put(s, 21, 2, '第四旧格', 'm3');
    s.queue[0] = { type: 'I', pw: mark };
  });
  const next = hardLock(state);
  assert.deepEqual(next.piece.pw, mark);
  assert.equal(next.dryLocks, 30);
  key(state.game, 'x');
  const before = state.adapter.capture();
  const ghost = markedGhost(state.game);
  assert.equal(ghost.length, 1);
  let distance = 0;
  while (!rules.collides(before.board, before.piece, 0, distance + 1)) distance++;
  const after = hardLock(state);
  assert.equal(after.dryLocks, 0);
  assert.equal(after.board[ghost[0].y][ghost[0].x].pw, 'm1');
  assert.equal(after.board[23][1].c, '左下旧格');
  assert.ok(!after.board[23][1].pw, '只移除标记，旧 +2 不触发');
  assert.equal(after.board[23][8].pw, 'fill');
  assert.equal(after.board[22][0].pw, 'm2');
  assert.equal(after.board[21][2].pw, 'm3');
  assert.equal(after.board.flat().filter(c => c?.pw).length, 4);
  assert.equal(after.lines, before.lines);
  assert.equal(after.score - before.score, distance * 2);
});
test('阈值期间空暂存和已有暂存均保证新活动块带道具，继续沿用已带的标记', () => {
  for (const held of [null, { type: 'L', pw: null }, { type: 'L', pw: { sy: 0, sx: 2, kind: 'fill' } }]) {
    const state = drought(29, s => { s.holdSpec = held; });
    const current = hardLock(state);
    key(state.game, 'c');
    const swapped = state.adapter.capture();
    assert.equal(swapped.dryLocks, 30);
    assert.equal(swapped.piece.type, held?.type || current.queue[0].type);
    assert.deepEqual(swapped.holdSpec, { type: current.piece.type, pw: current.piece.pw });
    assert.ok(swapped.piece.pw);
    assertGhostMatchesPowerup(state.game);
    if (held?.pw) {
      assert.deepEqual(swapped.piece.pw, held.pw);
      assert.equal(swapped.randomState, current.randomState, '换出已有道具不消耗随机数');
    }
    key(state.game, 'c');
    assert.deepEqual(state.adapter.capture(), swapped, '同一块不能重复暂存或重抽');
    assert.equal(swapped.board[23][1].pw, 'p2');
  }
});
test('以演出完成后的实际棋盘判定资格，消行后分别进入和退出替换条件', () => {
  for (const keepThree of [true, false]) {
    const state = drought(29, s => {
      s.board = rules.emptyBoard();
      for (let y = 14; y < 23; y++) put(s, y, 11, '原行');
      for (let x = 0; x < 12; x++) if (x !== 5 && x !== 6) put(s, 23, x, '原底行');
      put(s, 22, 0, '保留一', 'fill'); put(s, 21, 0, '保留二', 'm2');
      put(s, keepThree ? 20 : 23, 0, '第三枚', 'up');
    });
    const next = hardLock(state);
    assert.equal(next.lines, 1);
    assert.equal(next.dryLocks, 30);
    assert.equal(next.board.filter(row => row.some(Boolean)).length, 9);
    assert.equal(Boolean(next.piece.pw), keepThree);
  }
  const tall = drought(29, s => { for (let y = 14; y < 24; y++) put(s, y, 11, '十行'); });
  assert.equal(hardLock(tall).piece.pw, null, '实际已有10行时不上低堆替换保底');
  assert.equal(hardLock(tall).dryLocks, 30, '连续未落道具计数封顶30');
});
test('刚落地就引爆或在满行中立即消除的道具，都清零连旱', () => {
  for (const kind of ['bomb', 'up']) {
    const state = drought(29, s => {
      s.board = rules.emptyBoard();
      s.piece.pw = { sy: 1, sx: 0, kind };
      if (kind === 'up') {
        for (let x = 0; x < 12; x++) if (x !== 5 && x !== 6) put(s, 23, x, '待消');
      }
    });
    key(state.game, ' ');
    const locked = state.adapter.capture();
    assert.equal(locked.dryLocks, 0, '锁定时清零，不等待消行或演出');
    settle(state.game);
    const after = state.adapter.capture();
    assert.equal(after.dryLocks, 0);
    assert.equal(after.board.flat().filter(c => c?.pw).length, 0);
    assert.equal(after.lines, kind === 'up' ? 1 : 0);
    if (kind === 'up') {
      assert.deepEqual(locked.clearing?.rows, [23]);
      assert.equal(after.levelDrop, 1);
      roundTripAt(state, locked);
    }
  }
});
test('旧档没有连旱字段时按零恢复，开始新局也清零', () => {
  const old = playing().adapter.capture();
  delete old.dryLocks;
  delete old.sweeps;
  assert.equal(resume(old).adapter.capture().dryLocks, 0);
  const state = drought(29);
  assert.equal(state.adapter.capture().dryLocks, 29);
  state.adapter.newGame();
  assert.equal(state.adapter.capture().dryLocks, 0);
});
test('损坏或不相容的存档在改变现有对局之前抛错', () => {
  const state = playing(), before = state.adapter.capture();
  for (const corrupt of [
    s => { s.game = 'tetris'; }, s => { s.schema++; }, s => { s.board.pop(); },
    s => { s.dryLocks = -1; }, s => { s.dryLocks = 31; }, s => { s.dryLocks = 0.5; },
    s => { s.queue[0].pw = { sy: 8, sx: 8, kind: 'up' }; }, s => { s.piece = null; },
    s => { s.fillChain = { x: 1, row: 10, ex: 1, phase: 'clear', t: 30 }; s.piece = null; s.spawnQueued = true; },
    s => { s.clearing = { rows: [2], cells: [24], sticky: [], t: 25 }; s.piece = null; },
    s => { s.rings = [{ x: 0, y: 0, t: 0, life: -1, c: '#fff' }]; },
    s => { s.queue[0] = { type: 'O', pw: { kind: 'sweep', sy: 0, sx: 0, other: { sy: 1, sx: 1 } } }; },
    s => { s.board[23][0] = { c: '#fc0', pw: 'crown', pair: 1, oy: 0, ov: 0 }; }
  ]) {
    const bad = structuredClone(before); corrupt(bad);
    assert.throws(() => state.adapter.restore(bad), /存档/);
    assert.deepEqual(state.adapter.capture(), before);
  }
});
test('横扫跨过空行清空前两条非空行，第三条从左数实格，第四条保留', () => {
  const all = Array.from({ length: rules.COLS }, (_, x) => x);
  for (let n = 1; n <= 12; n++) {
    const game = playing().game;
    put(game, 6, 2); put(game, 6, 10);
    all.forEach(x => put(game, 8, x));
    const occupied = [0, 2, 4, 6, 8, 10, 11, 9, 7, 5, 3, 1].slice(0, n).sort((a,b) => a-b);
    occupied.forEach(x => put(game, 11, x));
    put(game, 20, 6);
    const hits = rules.sweepTargets(game.board);
    assert.deepEqual(hits, [
      ...[2, 10].map(x => ({ x, y: 6 })), ...all.map(x => ({ x, y: 8 })),
      ...occupied.filter((_, i) => n <= 6 || i % 2 === 0).map(x => ({ x, y: 11 }))
    ]);
  }
  const short = rules.emptyBoard();
  for (let rows = 0; rows <= 2; rows++) {
    assert.equal(rules.sweepTargets(short).length, rows * rules.COLS);
    short[rows + 2].fill({ c: '#aaa' });
  }
});
test('第三行只触发被击中的道具，同棒命中 −4 和 +1 抵消后只消三行', () => {
  const g = playing().game;
  g.piece = null; g.spawnQueued = true;
  put(g, 6, 3); put(g, 8, 2);
  const occupied = [0,1,2,3,4,6,7,8,9,10,11];
  occupied.forEach(x => put(g, 12, x));
  const third = g.board[12];
  third[0].pw = 'm4'; third[2].pw = 'p1'; third[3].pw = 'up';
  [20,21,22].forEach(y => put(g, y, 5));
  g.applyPowerups([{ kind: 'armor', pair: 1, primed: true }]);
  assert.deepEqual(g.scene().sweeps[0].cells.filter(cell => cell.y === 12).map(cell => cell.x), [0,2,4,7,9,11]);
  assert.equal(g.lines, 3); assert.equal(g.score, 700);
  assert.equal(g.board.indexOf(third), 15);
  assert.equal(third[3].pw, 'up'); assert.equal(g.levelDrop, 0);
  settle(g);
  assert.equal(g.lines, 3); assert.equal(g.score, 700);
});
test('单棒 30 格，命中停顿和碎片阶段读档、快进与自然收棒结算相同，兼容旧版两行快照', () => {
  const state = playing(), g = state.game;
  g.piece = null; g.spawnQueued = true;
  for (const y of [8, 11, 15]) for (let x = 0; x < rules.COLS; x++) put(g, y, x);
  put(g, 20, 3);
  g.applyPowerups([{ kind: 'armor', pair: 1, primed: true }]);
  const start = state.adapter.capture();
  assert.equal(start.sweeps[0].cells.length, 30);
  assert.equal(start.score, 0); assert.equal(start.lines, 0);
  const kept = start.sweeps[0].direction === 'rtl' ? [1,3,5,7,9,11] : [0,2,4,6,8,10];
  assert.deepEqual(start.board[15].flatMap((cell, x) => cell ? [x] : []), kept);
  assert.ok(start.board[20][3]);
  const oversized = structuredClone(start);
  oversized.sweeps[0].cells.push(oversized.sweeps[0].cells[0]);
  assert.throws(() => state.adapter.restore(oversized), /存档/);
  settle(g);
  const expected = state.adapter.capture();
  for (const time of [380, 570, 650, 840]) {
    for (const skip of [false, true]) {
      const saved = structuredClone(start);
      saved.sweeps[0].t = time;
      const copy = resume(saved);
      assert.deepEqual(copy.adapter.capture().sweeps, saved.sweeps);
      if (skip) { key(copy.game, ' '); assert.equal(copy.game.scene().sweeps.length, 0); }
      settle(copy.game);
      const after = copy.adapter.capture();
      for (const field of ['board', 'lines', 'score', 'level', 'piece', 'queue', 'bag', 'randomState']) {
        assert.deepEqual(after[field], expected[field], field);
      }
    }
  }
  const legacy = structuredClone(start);
  legacy.sweeps[0] = { t: 400, cells: start.sweeps[0].cells.slice(0, 18) };
  for (let x = 0; x < rules.COLS; x++) put(legacy, 15, x);
  const old = resume(legacy);
  assert.deepEqual(old.adapter.capture().sweeps, legacy.sweeps);
  settle(old.game);
  assert.deepEqual(old.game.board[15], legacy.board[15], '继续旧棒时不重新选择第三行');
});
test('七种形状四个朝向的披挂均邻接，金链不影响断裂，保底整套替换', () => {
  for (const type of Object.keys(rules.PIECES)) {
    const pw = rules.forcedPowerup(type, rules.emptyBoard(), 1, () => 0.9999);
    assert.equal(pw.kind, 'sweep');
    for (let rot = 0; rot < 4; rot++) {
      const marks = rules.powerupMarks(type, rot, pw);
      assert.deepEqual(marks.map(m => m.kind), ['crown','armor']);
      marks.forEach(m => assert.equal(rules.PIECES[type][rot][m.y][m.x], 1));
      assert.equal(Math.abs(marks[0].x-marks[1].x) + Math.abs(marks[0].y-marks[1].y), 1);
    }
  }
  const state = playing(), g = state.game;
  put(g, 21, 5);
  const pw = { kind: 'sweep', sy: 1, sx: 2, other: { sy: 1, sx: 3 } };
  g.piece = { type: 'I', x: 2, y: 0, rot: 0, pw };
  const ghost = markedGhost(g);
  assert.deepEqual(ghost.map(c => [c.x,c.y]).sort(), [[4,23],[5,20]]);
  hardLock(state);
  assert.equal(rules.boardStats(g.board).pws, 1);
  for (const c of ghost) assert.equal(g.board[c.y][c.x].pw, c.pw);
  assert.equal(g.board[20][5].pair, g.board[23][4].pair);
  rules.replaceLowestPowerup(g.board);
  assert.equal(rules.boardStats(g.board).pws, 0);
  for (const c of ghost) assert.ok(g.board[c.y][c.x] && !g.board[c.y][c.x].pair);
});
test('两套披挂各记各的，炸弹波及一半可续存，同批 −4 与 +1 先结算再出棒', () => {
  const state = playing(), g = state.game;
  function half(y, x, kind, pair) { put(g, y, x, '#fc0', kind); g.board[y][x].pair = pair; }
  half(21, 0, 'crown', 1); half(22, 0, 'armor', 2);
  half(19, 8, 'armor', 1); half(19, 9, 'crown', 2);
  put(g, 22, 1, '#abc', 'bomb');
  const blast = g.detonateBombs(g.board);
  g.applyPowerups(blast.pws);
  assert.equal(g.scene().sweeps.length, 0);
  assert.ok(g.board[19][8].primed && g.board[19][9].primed);
  const returned = resume(state.adapter.capture()).game;
  const kept = returned.board[19];
  const below = returned.board[20];
  for (const y of [20,21,22,23]) put(returned, y, 11);
  // 补满两套剩余披挂所在行，同时触发净减 3 和两棒。
  for (let x=0; x<12; x++) if (!kept[x]) put(returned,19,x);
  kept[2].pw = 'm4'; kept[4].pw = 'p1';
  put(returned, 12, 0, '#ccf', 'up');
  returned.piece = null;
  returned.clearing = { rows:[19], cells:new Set(kept.map((_,x)=>19*12+x)), sticky:new Set(), t:0 };
  returned.resolveClear();
  assert.equal(returned.scene().sweeps.length, 2);
  assert.equal(returned.lines, 4); assert.equal(returned.score, 800);
  assert.equal(returned.levelDrop, 1);
  assert.equal(below[11], null);
  assert.equal(returned.scene().sweeps[0].cells.length, 2);
  assert.equal(returned.scene().sweeps[1].cells.length, 0);
});
test('金棒击穿另一套也仅结算一次，补充链消甲可触发并继续补原目标行', () => {
  const state = playing(), g = state.game;
  g.piece = null; g.spawnQueued = true;
  put(g, 6, 3, '#abc', 'crown'); put(g, 6, 4, '#abc', 'armor');
  g.board[6][3].pair = 2; g.board[6][4].pair = 2;
  for (let x=0; x<11; x++) put(g, 21, x);
  Object.assign(g.board[21][3], {pw:'armor',pair:1,primed:true});
  put(g, 22, 9); put(g, 23, 3);
  g.applyFillChain(11,21);
  for (let i = 0; i < 180 && !g.scene().sweeps.length; i++) g.update(16);
  assert.deepEqual(g.scene().sweeps.map(effect => effect.cells.length), [4, 0]);
  assert.equal(g.fillActive.row, 22);
  settle(g);
  assert.equal(g.score,100); assert.equal(g.lines,1);
  assert.equal(g.board[22][11]?.c, rules.FILL_COLOR);
  assert.ok(!g.board[23][3] && !g.board[7][3]);
});
test('收势期间可移动下一块，读档只续播棍尾，手动快进和重开也能收干净', () => {
  const state = playing(), g = state.game;
  g.piece = null; g.spawnQueued = true;
  put(g, 0, 10); put(g, 4, 0); put(g, 13, 7); put(g, 20, 3);
  g.applyPowerups([{ kind: 'armor', pair: 1, primed: true }]);
  const start = state.adapter.capture();
  const skip = resume(start);
  key(skip.game, ' ');
  assert.equal(skip.game.scene().sweepAfterglow, null);
  settle(g);
  const tail = state.adapter.capture();
  assert.ok(tail.sweepAfterglow.t >= rules.SWEEP_TIME && tail.piece);
  assert.deepEqual(tail.sweepAfterglow.cells, start.sweeps[0].cells);
  const copy = resume(tail);
  assert.deepEqual(copy.game.scene().sweepAfterglow, tail.sweepAfterglow);
  const previousX = copy.game.piece.x;
  key(copy.game, 'ArrowRight');
  assert.equal(copy.game.piece.x, previousX + 1);
  for (let i = 0; i < 30; i++) copy.game.update(16);
  assert.equal(copy.game.scene().sweepAfterglow, null);
  assert.deepEqual(copy.game.board, tail.board);
  assert.equal(copy.game.score, tail.score); assert.equal(copy.game.lines, tail.lines);
  state.adapter.newGame();
  assert.equal(g.scene().sweepAfterglow, null);

  const invalid = structuredClone(tail);
  invalid.sweepAfterglow.t = 100;
  assert.throws(() => state.adapter.restore(invalid), /存档/);
});
test('连锁两棒分别播放，续存第一棒的棍尾与第二棒的目标', () => {
  const state = playing(), g = state.game;
  g.piece = null; g.spawnQueued = true;
  put(g, 2, 10); put(g, 7, 4); put(g, 15, 6); put(g, 19, 9);
  g.applyPowerups([{ kind: 'crown', pair: 1, primed: true }, { kind: 'armor', pair: 2, primed: true }]);
  assert.deepEqual(g.sweeps.map(s => s.cells.length), [3, 1]);
  for (let i = 0; i < 22; i++) g.update(50);
  const snap = state.adapter.capture();
  assert.equal(snap.sweepAfterglow.cells.length, 3);
  assert.equal(snap.sweeps.length, 1); assert.equal(snap.sweeps[0].t, 100);
  const copy = resume(snap);
  assert.deepEqual(copy.adapter.capture().sweepAfterglow, snap.sweepAfterglow);
  settle(copy.game);
  assert.deepEqual(copy.game.scene().sweepAfterglow.cells, snap.sweeps[0].cells);
  assert.deepEqual(copy.game.board, snap.board);
  assert.equal(copy.game.score, 0); assert.equal(copy.game.lines, 0);
});
test('悟空从两端数第三行，遍历全部含空洞的行，镜像后的每格在同一时刻命中', () => {
  const board = rules.emptyBoard();
  put({board}, 3, 1); put({board}, 7, 4);
  for (let mask = 0; mask < 1 << rules.COLS; mask++) {
    const occupied = [];
    for (let x = 0; x < rules.COLS; x++) {
      board[17][x] = mask & (1 << x) ? {c:'#abc'} : null;
      if (board[17][x]) occupied.push(x);
    }
    for (const direction of ['rtl','ltr']) {
      const selected = rules.sweepTargets(board, direction);
      const fromEnd = direction === 'ltr' ? occupied.slice().reverse() : occupied;
      const wanted = fromEnd.filter((_, i) => occupied.length <= 6 || i % 2 === 0).sort((a,b) => a-b);
      assert.deepEqual(selected.slice(0, 2), [{x:1,y:3},{x:4,y:7}]);
      assert.deepEqual(selected.slice(2).map(c => c.x), wanted);
    }
  }
  const cells = [{x:11,y:6},{x:8,y:7},{x:4,y:14},{x:0,y:14}];
  const right = staff.plan({direction:'rtl',cells});
  const left = staff.plan({direction:'ltr',cells:cells.map(c => ({...c, x:11-c.x}))});
  assert.equal(left.firstHit, right.firstHit);
  assert.deepEqual(left.hits.map(h => [h.sweepX,h.elapsed,h.world,h.sx,h.sy,h.nose]),
    right.hits.map(h => [h.sweepX,h.elapsed,h.world,h.sx,h.sy,h.nose]));
  assert.deepEqual(staff.plan({cells}).hits, right.hits);
});
test('八戒两式在所有堆高和空洞均由实际耙齿命中，第一击定格 34ms', () => {
  for (const direction of ['up','down']) {
    for (let top = 0; top < rules.ROWS; top++) {
      const full = Array.from({length:2*(rules.ROWS-top)}, (_,i) => ({x:10+i%2, y:top+(i>>1)}));
      for (const cells of [full, full.filter(c => c.x === 10), full.filter(c => (c.y+c.x)%3!==0)]) {
        const p = rake.plan({direction,cells});
        assert.equal(p.hits.length, cells.length);
        for (const h of p.hits) {
          assert.ok(p.poseInMotion(h.when).teeth.some(t => Math.floor(t.x)===h.x && Math.floor(t.y)===h.y));
          assert.ok(h.when >= 425 && h.when <= 609);
        }
        assert.equal(p.motionAt(p.freezeAt+34), p.freezeAt);
        assert.equal(p.motionAt(p.freezeAt+35), p.freezeAt+1);
        if (cells.length > 5) {
          const rise = p.hits.at(-1).y - p.hits[0].y;
          assert.ok(direction === 'up' ? rise < 0 : rise > 0);
        }
      }
    }
    const empty = rake.plan({direction,cells:[]});
    assert.equal(empty.firstHit, Infinity); assert.equal(empty.motionAt(700), 700);
  }
});
test('八戒找最高实格，邻列选更高的一侧，边缘、并列和空盘均正确', () => {
  const board = rules.emptyBoard();
  const fill = (x,y) => { board[y][x] = { c:'#abc' }; };
  assert.equal(rules.chooseRakeRightColumn(board,0.4),-1);
  assert.deepEqual(rules.rakeTargets(board),[]);
  fill(4,2); fill(3,6);
  for (let y=7; y<rules.ROWS; y++) fill(5,y);
  assert.equal(rules.chooseRakeRightColumn(board,0.99),4);
  assert.deepEqual(rules.rakeTargets(board),[{x:4,y:2},{x:3,y:6}]);
  fill(5,4);
  assert.equal(rules.chooseRakeRightColumn(board,0),5);
  fill(0,0);
  assert.equal(rules.chooseRakeRightColumn(board,0),1);
  board[0][0] = null; fill(11,0);
  assert.equal(rules.chooseRakeRightColumn(board,0.99),11);

  const tied = rules.emptyBoard();
  for (const x of [2,8]) tied[3][x] = { c:'#abc' };
  for (const x of [1,3,7,9]) tied[10][x] = { c:'#abc' };
  const counts = new Map();
  for (let i=0; i<400; i++) {
    const right = rules.chooseRakeRightColumn(tied,(i+.5)/400);
    counts.set(right,(counts.get(right) ?? 0)+1);
  }
  assert.deepEqual([...counts],[[2,100],[3,100],[8,100],[9,100]]);
});
test('两种英雄各抽一次方向，实际消格、半途快进及恢复均保留同一目标和随机状态', () => {
  for (const [kind, half, directions] of [['bajie','helm',['up','down']], ['sweep','armor',['rtl','ltr']]]) {
    for (const [i, seed] of [7,1].entries()) {
      const base = playing().adapter.capture();
      base.randomState = seed;
      const state = resume(base), g = state.game;
      g.piece = null; g.spawnQueued = true;
      for (const y of [5,10,14,16,23]) for (const x of [0,1,2,4,7,8,10,11]) put(g,y,x);
      put(g,19,10); put(g,22,11); put(g,21,9);
      const targets = kind === 'bajie' ? rules.rakeTargets(g.board,[1,2][i]) : rules.sweepTargets(g.board,directions[i]);
      g.applyPowerups([{kind:half,pair:1,primed:true}]);
      const snap = state.adapter.capture(), effect = snap.sweeps[0];
      assert.equal(effect.kind,kind); assert.equal(effect.direction,directions[i]);
      assert.equal(snap.randomState,(seed+0x6d2b79f5)>>>0);
      assert.deepEqual(effect.cells.map(({x,y}) => ({x,y})),targets);
      assert.equal(snap.score,0); assert.equal(snap.lines,0);
      for (const c of targets) assert.equal(snap.board[c.y][c.x],null);
      assert.ok(snap.board[21][9]);
      settle(g);
      for (const time of [475,740]) {
        const mid = structuredClone(snap);
        mid.sweeps[0].t = time;
        const copy = resume(mid);
        assert.deepEqual(copy.adapter.capture().sweeps,mid.sweeps);
        if (time === 740) key(copy.game,' ');
        settle(copy.game);
        for (const field of ['board','score','lines','piece','queue','bag','randomState'])
          assert.deepEqual(copy.adapter.capture()[field],state.adapter.capture()[field],field);
      }
      const invalid = structuredClone(snap); invalid.sweeps[0].direction = 'sideways';
      assert.throws(() => state.adapter.restore(invalid), /存档/);
    }
  }
});
test('八戒双格随七种方块旋转，半套续玩后可被悟空击中，另一套照常保留', () => {
  for (const type of Object.keys(rules.PIECES)) {
    const pw = rules.forcedPowerup(type,rules.emptyBoard(),1,() => .75);
    assert.equal(pw.kind,'bajie');
    for (let rot=0; rot<4; rot++) {
      const [a,b] = rules.powerupMarks(type,rot,pw);
      assert.deepEqual([a.kind,b.kind],['rake','helm']);
      assert.equal(rules.PIECES[type][rot][a.y][a.x] * rules.PIECES[type][rot][b.y][b.x],1);
      assert.equal(Math.abs(a.x-b.x)+Math.abs(a.y-b.y),1);
    }
  }
  const state = playing(), g = state.game;
  for (const [y,x,pw,pair] of [[19,2,'helm',3],[21,4,'rake',4],[22,5,'helm',4]]) {
    put(g,y,x,'#fff',pw); g.board[y][x].pair = pair;
  }
  put(g,3,0); put(g,6,0); put(g,20,11);
  g.applyPowerups([{kind:'rake',pair:3,x:2,y:12}]);
  const saved = state.adapter.capture();
  assert.ok(saved.board[19][2].primed); assert.equal(saved.sweeps.length,0);
  const bad = structuredClone(saved); bad.board[22][5].pw = 'armor';
  assert.throws(() => state.adapter.restore(bad),/存档/);
  const copy = resume(saved).game;
  copy.piece = null; copy.spawnQueued = true;
  copy.applyPowerups([{kind:'crown',pair:7,primed:true}]);
  assert.deepEqual(copy.sweeps.map(e => e.kind),['sweep','bajie']);
  assert.deepEqual(copy.sweeps[1].cells.map(c => [c.x,c.y]), [[11,20]]);
  assert.equal(rules.boardStats(copy.board).pws,1);
  assert.ok(copy.board[21][4].pair === 4 && !copy.board[21][4].primed);
  rules.replaceLowestPowerup(copy.board);
  assert.equal(rules.boardStats(copy.board).pws,0); assert.equal(copy.board[21][4].pw,null);
});
test('双套同时触发或首耙扫出第二套都重新选峰，暂停续玩和快进只结算一次', () => {
  for (const trigger of ['同一行','扫中两件','扫中最后一件']) {
    const state = playing(), g = state.game;
    g.piece = null; g.spawnQueued = true;
    for (let x=0; x<12; x++) put(g,23,x);
    const firstPeak = [[4,4],[3,6],[3,14],[4,14],[3,21],[4,21]];
    const nextPeak = [[7,8],[8,10],[7,14],[8,14],[7,21],[8,21]];
    for (const [x,y] of [...firstPeak,...nextPeak,[11,22]]) put(g,y,x);
    function mark(y,x,pw,pair) { Object.assign(g.board[y][x],{pw,pair}); }
    mark(23,0,'rake',1); mark(23,1,'helm',1);
    if (trigger === '同一行') {
      mark(23,2,'rake',2); mark(23,3,'helm',2);
    } else {
      mark(14,4,'helm',2);
      if (trigger === '扫中两件') mark(14,3,'rake',2);
      else g.board[14][4].primed = true;
    }
    g.clearing = {rows:[23], cells:new Set(g.board[23].map((_,x)=>23*12+x)), sticky:new Set(), t:0};
    g.resolveClear();
    const saved = state.adapter.capture();
    assert.deepEqual(saved.sweeps.map(e => [e.kind,e.rightColumn,e.cells.length]),[['bajie',4,6],['bajie',8,6]],trigger);
    for (const [i, coordinates] of [firstPeak,nextPeak].entries()) {
      assert.deepEqual(saved.sweeps[i].cells.map(c => [c.x,c.y]),coordinates.map(([x,y]) => [x,y+1]));
    }
    assert.equal(saved.score,100); assert.equal(saved.lines,1);
    assert.deepEqual(saved.board.flatMap((row,y) => row.flatMap((c,x) => c ? [[x,y]] : [])),[[11,23]]);
    settle(g);
    const expected = state.adapter.capture();
    const copy = resume(saved);
    key(copy.game,' ');
    assert.deepEqual(copy.game.sweeps,[saved.sweeps[1]]);
    for (let i=0;i<34;i++) copy.game.update(16);
    const mid = copy.adapter.capture();
    assert.ok(mid.sweeps[0].t>400 && mid.sweeps[0].t<950);
    const reopened = resume(mid);
    assert.deepEqual(reopened.game.sweeps,mid.sweeps);
    assert.equal(reopened.adapter.capture().randomState,saved.randomState);
    key(reopened.game,' '); settle(reopened.game);
    const actual = reopened.adapter.capture();
    for (const field of ['board','score','lines','piece','queue','bag','randomState']) assert.deepEqual(actual[field],expected[field],field);
    for (const badRight of [11,-1,12,1.5,null]) {
      const bad = structuredClone(mid); bad.sweeps[0].rightColumn = badRight;
      assert.throws(() => state.adapter.restore(bad),/存档/);
    }
  }
});
test('连锁逐个清掉孤立和边缘的最高列，清空即收招，旧存档按已选列续播', () => {
  const state = playing(), g = state.game;
  g.piece = null; g.spawnQueued = true;
  function prime(pair) { return {kind:'helm',pair,primed:true}; }
  put(g,8,10,'#abc','rake'); put(g,12,11,'#abc','helm');
  g.board[8][10].pair = g.board[12][11].pair = 2;
  // 第二个峰的左右邻列都空，隔空的下一个峰要等到第三耙。
  put(g,19,7,'#abc','helm'); Object.assign(g.board[19][7],{pair:3,primed:true});
  put(g,21,4); put(g,23,5); put(g,23,0);
  g.applyPowerups([prime(1),prime(4),prime(5)]);
  assert.deepEqual(g.sweeps.map(e => e.cells.map(c => c.x)),[[10,11],[7],[4,5],[0]]);
  assert.equal(g.sweeps.at(-1).rightColumn,1);
  assert.equal(g.board.flat().filter(Boolean).length,0);
  assert.ok(!g.labels.some(l => l.sub === '击碎 0 格'));
  while (g.sweeps.length) g.fastForwardAnim();
  assert.equal(g.animBusy(),false);
  put(g,23,4);
  g.applyPowerups([prime(1),prime(2)]);
  assert.deepEqual(g.sweeps.map(e => e.cells.map(c => c.x)),[[4]]);
  const legacy = state.adapter.capture();
  legacy.labels.push({...legacy.labels[0],text:'九齿钉耙 · 下劈',sub:'击碎 0 格'});
  legacy.sweeps = [{kind:'bajie',direction:'up',t:0,cells:[{x:10,y:3,c:'#abc'}]},
    {kind:'bajie',direction:'down',t:0,cells:[]}];
  const old = resume(legacy);
  assert.deepEqual(old.game.sweeps,[legacy.sweeps[0]]);
  assert.ok(old.game.labels.every(label => label.sub !== '击碎 0 格'));
  assert.equal(rake.plan(old.game.sweeps[0]).rightColumn,11);
  assert.deepEqual(old.game.board,legacy.board);
  legacy.sweeps = [legacy.sweeps[1]];
  const empty = resume(legacy);
  assert.equal(empty.game.animBusy(),false); assert.equal(empty.adapter.capture().randomState,legacy.randomState);
});
test('只扫到一件保留半套，下次独立消行凑齐后按当时的最高列起手', () => {
  const state = playing(), g = state.game;
  g.piece = null; g.spawnQueued = true;
  put(g,16,10,'#abc','rake'); put(g,18,7,'#abc','helm');
  g.board[16][10].pair = g.board[18][7].pair = 2;
  put(g,20,8);
  g.applyPowerups([{kind:'helm',pair:1,primed:true}]);
  assert.equal(g.sweeps.length,1);
  assert.ok(g.board[18][7].primed);
  settle(g);
  const copy = resume(state.adapter.capture()).game;
  copy.piece = null; copy.spawnQueued = true;
  for (let x=0;x<12;x++) if (!copy.board[18][x]) put(copy,18,x);
  put(copy,21,7); put(copy,22,10);
  copy.clearing = {rows:[18],cells:new Set(copy.board[18].map((_,x)=>18*12+x)),sticky:new Set(),t:0};
  copy.resolveClear();
  assert.deepEqual(copy.sweeps.map(e => [e.rightColumn,e.cells.map(c => c.x)]),[[8,[8,7]]]);
  assert.ok(copy.board[22][10]);
});
test('接扫各列时，两种耙影的耙齿和命中时间一起平移', () => {
  for (const direction of ['up','down']) for (let rightColumn=0; rightColumn<rules.COLS; rightColumn++) {
    for (const top of [0,8,23]) {
      const cells = [];
      for (let y=top; y<rules.ROWS; y++) for (let x=Math.max(0,rightColumn-1); x<=rightColumn; x++) cells.push({x,y});
      const offset = rightColumn - 11;
      const original = rake.plan({direction,cells:cells.map(c => ({x:c.x-offset,y:c.y}))});
      const moved = rake.plan({direction,rightColumn,cells});
      assert.deepEqual(moved.hits.map(h => [h.x-offset,h.y,h.when]),original.hits.map(h => [h.x,h.y,h.when]));
      assert.equal(moved.hits.length,cells.length);
      for (const t of [165,425,moved.firstHit,547,640]) {
        const a = original.poseInMotion(t), b = moved.poseInMotion(t);
        for (const [i,p] of [a.head,a.tail,...a.teeth].entries()) {
          const q = [b.head,b.tail,...b.teeth][i];
          assert.ok(Math.abs(p.x+offset-q.x)<1e-9 && p.y===q.y);
        }
      }
    }
  }
});
console.log('苏联解体续玩：通过 ' + count + '，失败 0');
