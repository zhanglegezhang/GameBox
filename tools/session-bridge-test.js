const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { randomUUID } = require('node:crypto');
const read = name => fs.readFileSync(path.join(__dirname, '..', 'ui', name), 'utf8');

function hostWith(api, send = () => {}, id = 'tetris') {
  const frame = { contentWindow: { postMessage: send } };
  const context = { window: { api: { checkpoints: api } }, document: { querySelector: () => frame },
    crypto: { randomUUID }, URL, state: {}, toast() {}, setTimeout, clearTimeout };
  const Host = vm.runInNewContext(read('checkpoints.js') + '\nGameCheckpoint;', context);
  const host = new Host({ id, entryUrl: 'http://game.localhost/g/' + id + '/index.html' }, { revision: 4, snapshot: null });
  context.state.current = { checkpoint: host };
  return host;
}

test('暂停菜单连点重开并立即离开，只清一次档，离开快照取自新局', async () => {
  const events = [];
  let finishClear, score = 84;
  const host = hostWith({
    async clear(id, revision) {
      events.push(['clear', revision]);
      await new Promise(resolve => { finishClear = resolve; });
      return { revision: revision + 1 };
    },
    async put(id, revision, snapshot) {
      events.push(['save', revision, snapshot.score]);
      return { revision: revision + 1 };
    }
  }, message => {
    events.push([message.action]);
    if (message.action === 'restart') score = 0;
    if (message.action === 'flush') queueMicrotask(() => host.receive({
      origin: host.origin, data: { token: host.token, action: 'flushed', request: message.request, snapshot: { score } }
    }));
  }, 'jelly');
  host.started = true;
  const choice = { action: 'ask-restart', fromPauseMenu: true };
  const restart = host.chooseRestart(choice);
  await host.chooseRestart(choice);
  const leave = host.flush();
  assert.deepEqual(events, [['clear', 4]]);
  finishClear();
  await Promise.all([restart, leave]);
  assert.deepEqual(events, [['clear', 4], ['restart'], ['flush'], ['save', 5, 0]]);
});

test('重开清档失败时保留原局，可从暂停菜单重试', async () => {
  let attempts = 0;
  const actions = [];
  const host = hostWith({ async clear(id, revision) {
    assert.equal(revision, 4);
    if (++attempts === 1) throw Error('disk busy');
    return { revision: 5 };
  } }, message => actions.push(message.action), 'jelly');
  const choice = { action: 'ask-restart', fromPauseMenu: true };
  await assert.rejects(host.chooseRestart(choice), /disk busy/);
  assert.deepEqual(actions, ['cancel']);
  await host.chooseRestart(choice);
  assert.deepEqual(actions, ['cancel', 'restart']);
});

test('慢盘写入合并连续操作，清档和下一局的写入仍有先后顺序', async () => {
  const calls = [];
  let unblock;
  const write = async (game, rev, value = null) => {
    calls.push([rev, value]);
    if (calls.length === 1) await new Promise(resolve => { unblock = resolve; });
    return { revision: rev + 1 };
  };
  const host = hostWith({ put: write, clear: write });
  const pending = [1, 2, 3, null, 4, 5].map(value => host.write(value));
  unblock();
  await Promise.all(pending);
  assert.deepEqual(calls, [[4, 1], [5, 3], [6, null], [7, 5]]);
  assert.equal(host.revision, 8);
});

test('离开前等待最终快照写完，之前一次写入失败也能重试', async () => {
  let attempts = 0;
  let finish;
  let host;
  host = hostWith({ async put(game, rev) {
    assert.equal(rev, 4);
    if (++attempts === 1) throw Error('disk busy');
    await new Promise(resolve => { finish = resolve; });
    return { revision: 5 };
  } }, message => {
    if (message.action === 'flush') queueMicrotask(() => host.receive({
      origin: host.origin, data: { token: host.token, action: 'flushed', request: message.request, snapshot: { score: 9 } }
    }));
  });
  host.started = true;
  await assert.rejects(host.write({ score: 9 }));
  let left = false;
  const pending = host.flush().then(() => { left = true; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(attempts, 2);
  assert.equal(left, false);
  finish();
  await pending;
  assert.equal(left, true);
});

test('桌面游戏等待原存档，未确认重开及失效通道不能覆盖它', async () => {
  const messages = [];
  let listener, snapshots = 0, newGames = 0, frozen = 0, restored = null;
  const parent = { postMessage: message => messages.push(message) };
  const window = { parent, addEventListener: (_, callback) => { listener = callback; } };
  vm.runInNewContext(read('games/session.js'), { window, location: { search: '?session=test' },
    URLSearchParams, queueMicrotask, setTimeout, clearTimeout, setInterval() {} });
  window.GameSession.start({
    newGame() { newGames++; }, restore(value) { restored = value; },
    capture() { snapshots++; return { game: 'tetris', score: 12 }; }, freeze() { frozen++; }
  });
  function receive(action, extra = {}) {
    listener({ source: parent, data: { source: 'shell', type: 'checkpoint', token: 'test', action, ...extra } });
  }
  receive('init', { token: 'old', snapshot: null });
  assert.equal(messages.length, 1);
  assert.equal(newGames, 0);
  receive('init', { snapshot: { score: 12 } });
  await Promise.resolve();
  assert.equal(restored.score, 12);
  assert.equal(snapshots, 1);
  window.GameSession.requestRestart();
  assert.equal(frozen, 1);
  assert.equal(messages.at(-1).action, 'ask-restart');
  receive('cancel');
  receive('restart');
  assert.equal(newGames, 0);
  window.GameSession.requestRestart();
  receive('restart');
  assert.equal(newGames, 1);
  window.GameSession.ended();
  assert.equal(messages.at(-1).action, 'clear');
});
