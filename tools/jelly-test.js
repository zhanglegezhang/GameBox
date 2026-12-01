const fs = require('node:fs');
const path = require('node:path');

const gameFile = path.resolve(process.argv[2] || path.join(__dirname, '../ui/games/jelly/game.js'));
const rules = require(path.join(path.dirname(gameFile), 'logic.js'));
const sweep = require(path.join(path.dirname(gameFile), 'sweep-motion.js'));
const rake = require(path.join(path.dirname(gameFile), 'rake-sweep.js'));

// Only the test copy exposes internals. All rules and transitions run in the real game closure.
function instrumentGame(source) {
  const end = /\n\}\)\(\);\s*$/;
  if (!end.test(source)) throw new Error('无法在游戏入口安装测试钩子');
  const hook = `
  window.__G = {
    COLS, ROWS, PIECES: JellyRules.PIECES, PW_STYLE, BORN_TIME, FILL_DROP_FROM,
    pwPos: JellyRules.pwPos, pwBaseFor: JellyRules.pwBaseFor,
    pwUpRate: () => JellyRules.pwUpRate(level),
    rollPowerup: type => JellyRules.rollPowerup(type, board, level, streak),
    get pwFails() { return streak.attempt; }, set pwFails(v) { streak.attempt = v; },
    get previewCount() { return queue.length; },
    get board() { return board; }, set board(v) { board = v; },
    get piece() { return piece; }, set piece(v) { piece = v; },
    get lines() { return lines; }, set lines(v) { lines = v; },
    get score() { return score; }, set score(v) { score = v; },
    get level() { return level; }, set level(v) { level = v; },
    get levelDrop() { return levelDrop; }, set levelDrop(v) { levelDrop = v; },
    get combo() { return combo; }, get started() { return started; },
    get paused() { return paused; }, get over() { return over; },
    get countdown() { return countdown; }, set countdown(v) { countdown = v; },
    set countdownEnd(v) { countdownEnd = v; },
    get clearing() { return clearing; }, set clearing(v) { clearing = v; },
    get st() { return curStage; }, set st(v) { curStage = v; },
    get fs() { return fallStages; }, set fs(v) { fallStages = v; },
    get spawnQueued() { return spawnQueued; }, set spawnQueued(v) { spawnQueued = v; },
    get fillActive() { return fillChain; }, set fillActive(v) { fillChain = v; },
    get fillPending() { return fillQueue.length; }, clearFillQueue() { fillQueue.length = 0; },
    particles, rings, labels, sweeps, emptyBoard, spawn, restart, hardDrop, lockPiece, resolveClear,
    draw, update, applyPowerups, applyAddRows, detonateBombs, applyFillChain, nextFillChain,
    stepFillChain, settleStructure, pieceCells: JellyRules.pieceCells, buildFallStages, advanceFall, updateJelly,
    animBusy, requestSpawn, tryFlushSpawn, fastForwardAnim, keyDownHandler: keyDown,
    removeRows, bombArea, nearestEmpty, gravityMs
  };
})();`;
  return source.replace(end, '\n' + hook);
}

function loadGame(session, postMessage) {
  // The canvas and host window are exercised separately by smoke_test.js in a real browser.
  const ignore = () => {};
  const window = { addEventListener: ignore, GameSession: session };
  window.parent = postMessage ? { postMessage } : window;
  const elements = new Map();
  const document = {
    addEventListener: ignore,
    getElementById(id) {
      if (!elements.has(id)) elements.set(id, {
        addEventListener: ignore, setAttribute: ignore, contains: () => false,
        classList: { add: ignore, remove: ignore }
      });
      return elements.get(id);
    }
  };
  const audio = new Function('window', 'setTimeout',
    fs.readFileSync(path.join(path.dirname(gameFile), 'audio.js'), 'utf8') + '\nreturn JellyAudio;'
  )(window, ignore);
  audio.setEnabled(false);
  let scene, preview;
  const render = { create(getScene, getPreview) {
    scene = getScene;
    preview = getPreview;
    return { draw: ignore, drawMini: ignore, layout: ignore };
  } };
  const run = new Function('window', 'document', 'requestAnimationFrame', 'JellyRules', 'JellyAudio', 'JellyRender', 'JellySweep', 'JellyRake',
    instrumentGame(fs.readFileSync(gameFile, 'utf8'))
  );
  run(window, document, ignore, rules, audio, render, sweep, rake);
  window.__G.hudText = id => document.getElementById(id).textContent;
  window.__G.scene = scene;
  window.__G.preview = preview;
  return window.__G;
}

// Each probability scenario runs the shipped rules with its own board and pity counter.
function samplePowerups(rows, count, random) {
  const board = rules.emptyBoard();
  for (let y = rules.ROWS - rows; y < rules.ROWS; y++) {
    board[y] = Array.from({ length: rules.COLS }, () => ({ pw: null }));
  }
  for (let x = 0; x < count; x++) board[rules.ROWS - 1][x].pw = 'm1';
  const streak = { attempt: 1 };
  return () => rules.rollPowerup('T', board, 6, streak, random);
}

function seededRandom(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

module.exports = { gameFile, rules, instrumentGame, loadGame, samplePowerups, seededRandom };
