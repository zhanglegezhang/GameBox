// 在受控时钟下运行经典版的正常启动、键盘和帧循环。存档通过正式的 GameSession 回调读写。
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const game = fs.readFileSync(path.join(__dirname, '../ui/games/tetris/game.js'), 'utf8');

function loadGame() {
  let now = 1, nextFrame, session;
  const events = [], listeners = {}, elements = new Map();
  const noop = () => {};
  const canvas = new Proxy({}, { get: () => noop });
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      classList: { remove: noop, add: noop }, setAttribute: noop,
      addEventListener(type, cb) { this[type] = cb; },
      getContext: () => canvas, getBoundingClientRect: () => ({ width: 300, height: 600 })
    });
    return elements.get(id);
  }
  const window = {
    addEventListener(type, cb) { listeners[type] = cb; },
    parent: { postMessage: message => events.push(message.type) },
    GameSession: {
      start: api => { session = api; }, changed: urgent => events.push(urgent ? 'save' : 'changed'),
      ended: () => events.push('ended'), requestRestart: () => events.push('confirm')
    }
  };
  vm.runInNewContext(game, {
    window, document: { addEventListener: noop, getElementById: element },
    performance: { now: () => now }, requestAnimationFrame: cb => { nextFrame = cb; },
    setTimeout: noop, clearTimeout: noop
  });
  listeners.message({ data: { source: 'shell', type: 'settings', sound: false } });
  return {
    session, events, element,
    snapshot: () => JSON.parse(JSON.stringify(session.capture())),
    key: key => listeners.keydown({ key, preventDefault: noop }),
    advance(ms) {
      while (ms > 0) {
        const dt = Math.min(ms, 10);
        now += dt; ms -= dt; nextFrame(now);
      }
    }
  };
}

test('外壳未作选择时保持空闲；开局暂停后原有倒数冻结', () => {
  const g = loadGame();
  g.advance(4000); g.key(' '); g.session.freeze();
  assert.equal(g.snapshot(), null);
  assert.deepEqual(g.events, ['ready']);
  g.session.newGame();
  g.advance(500);
  g.session.freeze();
  const paused = g.snapshot();
  g.advance(4000);
  assert.equal(paused.countdown, 2500);
  assert.deepEqual(g.snapshot(), paused);
  g.element('ov-second').click();
  assert.equal(g.events.at(-1), 'confirm');
  assert.deepEqual(g.snapshot(), paused);
  g.session.restore(paused);
  g.advance(2990);
  g.key(' '); g.key('c');
  assert.deepEqual(g.snapshot(), { ...paused, paused: false });
  g.advance(10);
  assert.ok(g.snapshot().countdown < 0);
  g.key('c');
  assert.equal(g.snapshot().holdType, paused.piece.type);
});

test('快照记录暂存限制、预览和余袋；恢复首块的位置与锁定剩时保持', () => {
  const g = loadGame();
  g.session.newGame(); g.advance(3450);
  g.key('c');
  const s = g.snapshot();
  assert.equal(s.canHold, false);
  s.piece = { type: 'O', rot: 0, x: 4, y: 18 };
  s.dropAcc = 120; s.lockAcc = 460; s.lockResets = 15;
  g.session.restore(s);
  g.key('ArrowLeft'); g.key('c'); g.advance(3000);
  assert.deepEqual(g.snapshot(), s);
  g.advance(10); assert.equal(g.snapshot().lockAcc, 470);
  g.key('c'); assert.equal(g.snapshot().piece.type, 'O');
  g.advance(10);
  const next = g.snapshot();
  assert.equal(next.piece.type, s.queue[0]);
  assert.deepEqual(next.queue, s.queue.slice(1).concat(s.bag[0]));
  assert.equal(next.board[19][4], '#ffd93d');
  assert.equal(next.canHold, true);
});

test('消行动画中恢复时棋盘、连击和结算只推进一次', () => {
  const g = loadGame();
  g.session.newGame();
  const s = g.snapshot();
  s.countdown = -421; s.hitStop = 20;
  s.piece = { type: 'O', rot: 0, x: 0, y: 18 };
  s.board[19].fill('#4f7cff');
  for (const y of [18, 19]) for (const x of [0, 1]) s.board[y][x] = '#ffd93d';
  s.clearing = { rows: [19], t: 110 };
  s.combo = 0; s.lines = 9; s.score = 750;
  g.session.restore(s); g.advance(3000);
  assert.deepEqual(g.snapshot(), s);
  g.advance(120);
  assert.equal(g.snapshot().clearing.t, 10);
  g.advance(10);
  const result = g.snapshot();
  assert.equal(result.clearing, null);
  assert.deepEqual([result.score, result.lines, result.level, result.combo], [900, 10, 2, 1]);
  assert.equal(result.piece.type, s.queue[0]);
  g.advance(160); assert.equal(g.snapshot().score, 900);
});

test('读档后生成的后续七袋顺序可重现，与特效随机数无关', () => {
  const original = loadGame(), resumed = loadGame();
  original.session.newGame();
  const s = original.snapshot();
  s.randomState = 20261130;
  s.piece = { type: 'O', rot: 0, x: 4, y: 0 };
  s.queue = ['I','J','L','O','S'];
  s.bag = ['T','Z','S','O','L','J'];
  s.countdown = -421;
  for (const instance of [original, resumed]) {
    instance.session.restore(s);
    instance.advance(3000);
  }
  const sequence = [];
  for (let i = 0; i < 24; i++) {
    for (const instance of [original, resumed]) {
      const target = [0, 6, 3][i % 3];
      const dx = target - instance.snapshot().piece.x;
      for (let step = 0; step < Math.abs(dx); step++) instance.key(dx < 0 ? 'ArrowLeft' : 'ArrowRight');
      instance.key(' ');
    }
    const a = original.snapshot(), b = resumed.snapshot();
    assert.ok(a && b, '测试盘面仍在游戏中');
    assert.deepEqual([a.piece, a.queue, a.bag, a.randomState], [b.piece, b.queue, b.bag, b.randomState]);
    sequence.push(a.piece.type);
  }
  assert.deepEqual(sequence.slice(0, 11), [...s.queue, ...s.bag]);
  assert.equal(new Set(sequence.slice(11, 18)).size, 7);
});

test('损坏存档遭拒后不覆盖对局；允许有效的 SRS 负坐标', () => {
  const g = loadGame();
  g.session.newGame(); const s = g.snapshot();
  s.piece = { type: 'I', rot: 1, x: -2, y: -1 };
  g.session.restore(s);
  const current = g.snapshot();
  for (const bad of [{ game: 'jelly' }, { queue: ['O'] }, { lockResets: 16 }, { bag: ['__proto__'] },
                     { board: [] }, { score: NaN }, { piece: { ...s.piece, x: -3 } },
                     { clearing: { rows: [19], t: 1 } }]) {
    assert.throws(() => g.session.restore({ ...s, ...bad }), /存档无效/);
    assert.deepEqual(g.snapshot(), current);
  }
});

test('下一块出生受阻时结束存档，重新开始另起一局', () => {
  const g = loadGame();
  g.session.newGame(); const s = g.snapshot();
  s.countdown = -421;
  s.piece = { type: 'O', rot: 0, x: 0, y: 18 };
  s.queue[0] = 'O'; s.board[0][4] = '#ffd93d';
  g.session.restore(s); g.advance(3000); g.key(' ');
  assert.equal(g.snapshot(), null);
  assert.equal(g.events.filter(t => t === 'ended').length, 1);
  g.element('ov-primary').click();
  assert.equal(g.snapshot().score, 0);
  assert.ok(g.snapshot().board.every(row => row.every(c => c === null)));
});
