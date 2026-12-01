/* 俄罗斯方块 —— 自带外壳通信协议的示例游戏
 * 协议见 ../_template/index.html
 */
(() => {
  'use strict';

  /* ---------------- 与外壳通信 ---------------- */
  const IN_SHELL = window.parent !== window;
  const send = (type, payload = {}) => {
    if (IN_SHELL) window.parent.postMessage(Object.assign({ source: 'gamebox', type }, payload), '*');
  };

  let soundOn = true;
  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || d.source !== 'shell') return;
    if (d.type === 'pause') pause(true);
    if (d.type === 'settings') soundOn = !!d.sound;
    if (d.type === 'key') {
      const fake = { key: d.key, repeat: !!d.repeat, preventDefault() {} };
      if (d.phase === 'down') keyDown(fake);
      else keyUp(fake);
    }
  });

  /* ---------------- 常量 ---------------- */
  const COLS = 10;
  const ROWS = 20;
  const CELL = 30;

  const COLORS = {
    I: '#4dd4ff', J: '#4f7cff', L: '#ff9f43',
    O: '#ffd93d', S: '#3ddc84', T: '#a78bfa', Z: '#ff6b6b'
  };

  const BASE = {
    I: [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
    J: [[1, 0, 0], [1, 1, 1], [0, 0, 0]],
    L: [[0, 0, 1], [1, 1, 1], [0, 0, 0]],
    O: [[1, 1], [1, 1]],
    S: [[0, 1, 1], [1, 1, 0], [0, 0, 0]],
    T: [[0, 1, 0], [1, 1, 1], [0, 0, 0]],
    Z: [[1, 1, 0], [0, 1, 1], [0, 0, 0]]
  };

  const rotateCW = (m) => m[0].map((_, i) => m.map((r) => r[i]).reverse());

  const PIECES = {};
  Object.keys(BASE).forEach((k) => {
    const states = [BASE[k]];
    for (let i = 1; i < 4; i++) states.push(rotateCW(states[i - 1]));
    PIECES[k] = states;
  });

  // SRS 踢墙表（已转成屏幕坐标：y 向下为正）
  const KICKS = {
    JLSTZ: {
      '0>1': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
      '1>0': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
      '1>2': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
      '2>1': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
      '2>3': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
      '3>2': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
      '3>0': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
      '0>3': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]]
    },
    I: {
      '0>1': [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
      '1>0': [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
      '1>2': [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
      '2>1': [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
      '2>3': [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
      '3>2': [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
      '3>0': [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
      '0>3': [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]]
    }
  };

  const DAS = 140;         // 按住后开始连发的延迟
  const ARR = 38;          // 连发间隔
  const SOFT_DROP = 28;    // 软降重复间隔
  const LOCK_DELAY = 480;  // 落地锁定延迟
  const MAX_LOCK_RESETS = 15;
  const CLEAR_TIME = 150;  // 消行闪烁时长

  /* ---------------- 状态 ---------------- */
  let board;          // ROWS x COLS，null 或颜色
  let piece;          // { type, rot, x, y }
  let holdType = null;
  let canHold = true;
  let bag = [];
  let queue = [];
  let randomState = 0;
  let score = 0, level = 1, lines = 0;
  let dropAcc = 0, lockAcc = 0, lockResets = 0;
  let clearing = null;   // { rows: [], t: number }
  let paused = false;
  let over = false;
  let started = false;
  let lastTs = 0;

  let combo = -1;              // -1 = 断连，0 = 首次消行
  let countdown = -421;        // 开局倒数剩余（ms），<=0 表示可以操作
  let resumeRemaining = 0;     // 恢复倒数期间冻结全部对局计时器
  let countdownEnd = 0;        // 倒数结束的壁钟时间戳（不受掉帧影响）
  let lastCount = 0;
  const labels = [];           // 飘字
  const particles = [];        // 消除粒子
  const shake = { amp: 0, t: 0, life: 1 };
  let hitStop = 0;   // 顿帧（ms）
  let punch = 0;     // 棋盘下沉位移（px）
  let flash = 0;     // 白闪强度 0~1

  const keys = { left: false, right: false, down: false, dir: 0, dasAcc: 0, arrAcc: 0, softAcc: 0 };

  function releaseKeys() {
    Object.assign(keys, { left: false, right: false, down: false, dir: 0, dasAcc: 0, arrAcc: 0, softAcc: 0 });
  }

  function captureSession() {
    if (!started || over) return null;
    return {
      schema: 1, game: 'tetris',
      board: board.map(row => row.slice()), piece: { ...piece },
      bag: bag.slice(), queue: queue.slice(), randomState, holdType, canHold,
      score, level, lines, combo, dropAcc, lockAcc, lockResets, paused,
      clearing: clearing ? { rows: clearing.rows.slice(), t: clearing.t } : null,
      hitStop: Math.max(0, hitStop),
      countdown: Math.max(-421, countdownEnd ? countdownEnd - performance.now() : countdown)
    };
  }

  // 消行闪烁时当前块已经写入棋盘，尚未计分；其它阶段的当前块必须能自由占据其位置。
  function validSession(s) {
    const between = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
    const integer = (v, min, max = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(v) && between(v, min, max);
    const types = Object.keys(PIECES);
    const colors = Object.values(COLORS);
    if (!s || s.schema !== 1 || s.game !== 'tetris' || !Array.isArray(s.board) || s.board.length !== ROWS ||
        !s.board.every(row => Array.isArray(row) && row.length === COLS && row.every(c => c === null || colors.includes(c))) ||
        !Array.isArray(s.queue) || s.queue.length !== 5 || !s.queue.every(t => types.includes(t)) ||
        !Array.isArray(s.bag) || !integer(s.bag.length, 6, 12) || !s.bag.every(t => types.includes(t)) ||
        !integer(s.randomState, 0, 0xffffffff) ||
        !(s.holdType === null || types.includes(s.holdType)) || typeof s.canHold !== 'boolean' ||
        typeof s.paused !== 'boolean' || !integer(s.score, 0) || !integer(s.lines, 0) ||
        s.level !== Math.floor(s.lines / 10) + 1 || !integer(s.combo, -1, s.lines) ||
        !between(s.countdown, -421, 3000) || !between(s.hitStop, 0, CLEAR_TIME) ||
        !between(s.dropAcc, 0, 760) || !between(s.lockAcc, 0, LOCK_DELAY + 50) ||
        !integer(s.lockResets, 0, MAX_LOCK_RESETS)) return false;

    const full = s.board.map((row, i) => row.every(Boolean) ? i : -1).filter(i => i >= 0);
    if (s.clearing === null) {
      if (full.length) return false;
    } else if (!s.clearing || !Array.isArray(s.clearing.rows) || !between(s.clearing.t, 0, CLEAR_TIME) ||
               !integer(full.length, 1, 4) || full.length !== s.clearing.rows.length ||
               !full.every((y, i) => y === s.clearing.rows[i])) return false;

    const p = s.piece;
    if (!p || !types.includes(p.type) || !integer(p.rot, 0, 3) ||
        !integer(p.x, -3, COLS - 1) || !integer(p.y, -ROWS, ROWS - 1)) return false;
    return PIECES[p.type][p.rot].every((row, dy) => row.every((filled, dx) => {
      if (!filled) return true;
      const x = p.x + dx, y = p.y + dy;
      return x >= 0 && x < COLS && y < ROWS && (y < 0 || s.board[y][x] === (s.clearing ? COLORS[p.type] : null));
    }));
  }

  function restoreSession(s) {
    if (!validSession(s)) throw new Error('经典俄罗斯方块存档无效');
    board = s.board.map(row => row.slice());
    piece = { type: s.piece.type, rot: s.piece.rot, x: s.piece.x, y: s.piece.y };
    bag = s.bag.slice(); queue = s.queue.slice(); randomState = s.randomState;
    holdType = s.holdType; canHold = s.canHold;
    score = s.score; level = s.level; lines = s.lines; combo = s.combo;
    dropAcc = s.dropAcc; lockAcc = s.lockAcc; lockResets = s.lockResets;
    clearing = s.clearing ? { rows: s.clearing.rows.slice(), t: s.clearing.t } : null;
    countdown = s.countdown; countdownEnd = 0; lastCount = 0;
    hitStop = s.hitStop; punch = 0; flash = 0; shake.t = 0;
    particles.length = 0; labels.length = 0; shownScore = -1;
    releaseKeys();
    started = true; over = false; paused = false;
    resumeRemaining = 3000;
    lastTs = performance.now();
    hideOverlay(); drawMini(); updateHud(); draw();
    send('score', { score, level, lines });
  }

  /* ---------------- DOM ---------------- */
  const boardCv = document.getElementById('board');
  const bctx = boardCv.getContext('2d');
  const holdCv = document.getElementById('hold');
  const hctx = holdCv.getContext('2d');
  const nextCv = document.getElementById('next');
  const nctx = nextCv.getContext('2d');
  const overlay = document.getElementById('overlay');
  const ovTitle = document.getElementById('ov-title');
  const ovSub = document.getElementById('ov-sub');
  const ovPrimary = document.getElementById('ov-primary');
  const ovSecond = document.getElementById('ov-second');

  function fitCanvas(cv, w, h) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }

  let bctxReady = false;
  function layout() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = boardCv.getBoundingClientRect();
    boardCv.width = Math.round(rect.width * dpr);
    boardCv.height = Math.round(rect.height * dpr);
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    fitCanvas(holdCv, 110, 72);
    fitCanvas(nextCv, 110, 340);
    bctxReady = true;
    draw();
  }

  /* ---------------- 音效 ---------------- */
  let actx = null;
  let noiseBuf = null;
  function ensureCtx() {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    return actx;
  }
  // 噪声爆：给冲击加"实感"，纯振荡器听起来发飘
  function noise(dur = 0.07, gain = 0.05, freq = 1200) {
    if (!soundOn) return;
    try {
      const ctx = ensureCtx();
      if (!noiseBuf) {
        noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.3), ctx.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
      }
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
      src.connect(flt).connect(g).connect(ctx.destination);
      src.start();
      src.stop(ctx.currentTime + dur);
    } catch (_) { /* 静默失败 */ }
  }
  function beep(freq, dur = 0.05, type = 'square', gain = 0.045) {
    if (!soundOn) return;
    try {
      const ctx = ensureCtx();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.value = freq;
      g.gain.setValueAtTime(gain, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
      o.connect(g).connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + dur);
    } catch (_) { /* 静默失败 */ }
  }
  const sfx = {
    move: () => beep(220, 0.03, 'square', 0.025),
    rotate: () => beep(330, 0.04, 'square', 0.03),
    lock: () => { beep(96, 0.06, 'sine', 0.06); noise(0.035, 0.028, 1100); },
    impact: () => { beep(68, 0.13, 'sine', 0.1); noise(0.07, 0.07, 620); },
    hold: () => beep(440, 0.05, 'triangle', 0.035),
    drop: () => { beep(72, 0.1, 'sine', 0.08); noise(0.05, 0.05, 800); },
    tick: () => beep(520, 0.06, 'sine', 0.045),
    go: () => beep(880, 0.14, 'triangle', 0.055),
    // 连击越高，音阶整体上移
    clear: (n, cb = 0) => {
      const mult = Math.pow(1.055, Math.min(cb, 12));
      const notes = n >= 4 ? [523, 659, 784, 1047] : [523, 659, 784, 988];
      notes.slice(0, Math.max(2, n)).forEach((f, i) =>
        setTimeout(() => beep(f * mult, 0.1, 'triangle', 0.05), i * 55));
      noise(0.16, 0.075, 2200);
      if (n >= 4) setTimeout(() => beep(131 * 2 * mult, 0.22, 'sine', 0.07), 40);
    },
    over: () => [392, 330, 262, 196].forEach((f, i) =>
      setTimeout(() => beep(f, 0.18, 'sine', 0.06), i * 130))
  };

  /* ---------------- 逻辑 ---------------- */
  const emptyBoard = () => Array.from({ length: ROWS }, () => Array(COLS).fill(null));

  // 七袋使用独立的可保存随机序列。画面粒子和音效所用的随机数不会改变下一袋。
  function gameRandom() {
    randomState = (randomState + 0x6d2b79f5) >>> 0;
    let n = Math.imul(randomState ^ (randomState >>> 15), 1 | randomState);
    n ^= n + Math.imul(n ^ (n >>> 7), 61 | n);
    return ((n ^ (n >>> 14)) >>> 0) / 4294967296;
  }

  function refill() {
    const types = ['I', 'J', 'L', 'O', 'S', 'T', 'Z'];
    for (let i = types.length - 1; i > 0; i--) {
      const j = Math.floor(gameRandom() * (i + 1));
      [types[i], types[j]] = [types[j], types[i]];
    }
    bag.push(...types);
  }

  function nextType() {
    if (bag.length < 7) refill();
    return bag.shift();
  }

  function spawn(type) {
    const t = type || queue.shift();
    while (queue.length < 5) queue.push(nextType());
    piece = { type: t, rot: 0, x: t === 'O' ? 4 : 3, y: t === 'I' ? -1 : 0 };
    dropAcc = 0;
    lockAcc = 0;
    lockResets = 0;
    drawMini(); // 队列已前移，预览面板必须跟着重绘
    if (collide(piece, 0, 0, piece.rot)) gameOver();
  }

  function collide(p, dx, dy, rot) {
    const shape = PIECES[p.type][rot === undefined ? p.rot : rot];
    for (let y = 0; y < shape.length; y++) {
      for (let x = 0; x < shape[y].length; x++) {
        if (!shape[y][x]) continue;
        const bx = p.x + x + dx;
        const by = p.y + y + dy;
        if (bx < 0 || bx >= COLS || by >= ROWS) return true;
        if (by >= 0 && board[by][bx]) return true;
      }
    }
    return false;
  }

  function move(dx) {
    if (collide(piece, dx, 0)) return false;
    piece.x += dx;
    if (grounded()) resetLock();
    window.GameSession?.changed();
    return true;
  }

  function softDrop() {
    if (collide(piece, 0, 1)) return false;
    piece.y += 1;
    score += 1;
    dropAcc = 0;
    updateHud();
    window.GameSession?.changed();
    return true;
  }

  function hardDrop() {
    let d = 0;
    while (!collide(piece, 0, 1)) { piece.y += 1; d++; }
    score += d * 2;
    lockPiece(true);
  }

  function rotate(dir) {
    const from = piece.rot;
    const to = (from + (dir > 0 ? 1 : 3)) % 4;
    const table = piece.type === 'I' ? KICKS.I : KICKS.JLSTZ;
    const kicks = piece.type === 'O' ? [[0, 0]] : table[`${from}>${to}`] || [[0, 0]];
    for (const [kx, ky] of kicks) {
      if (!collide(piece, kx, ky, to)) {
        piece.x += kx;
        piece.y += ky;
        piece.rot = to;
        if (grounded()) resetLock();
        window.GameSession?.changed();
        sfx.rotate();
        return true;
      }
    }
    return false;
  }

  function grounded() {
    return collide(piece, 0, 1);
  }

  function resetLock() {
    if (lockResets < MAX_LOCK_RESETS) {
      lockAcc = 0;
      lockResets++;
    }
  }

  function holdPiece() {
    if (!canHold) return;
    const cur = piece.type;
    if (holdType) {
      const t = holdType;
      holdType = cur;
      spawn(t);
    } else {
      holdType = cur;
      spawn();
    }
    canHold = false;
    sfx.hold();
    drawMini();
    if (!over) window.GameSession?.changed(true);
  }

  // 1 级 760ms/行，之后每级约 -20%，10 级约 100ms，15 级封顶 50ms
  function gravityMs() {
    return Math.max(50, 760 * Math.pow(0.8, level - 1));
  }

  const SCORES = { 1: 100, 2: 300, 3: 700, 4: 1500 };
  const COMBO_BONUS = 50;

  /* --------- 反馈：飘字与粒子 --------- */
  function pushLabel(opt) {
    labels.push({
      text: opt.text,
      sub: opt.sub || '',
      color: opt.color || '#e9edf5',
      size: opt.size || 1,
      row: opt.row,
      delay: opt.delay || 0,
      t: 0,
      life: 950
    });
  }

  // 落定/硬降的碎屑：从方块底边向外喷，部分用白色才看得见
  function spawnDust(cells, count = 7) {
    if (!cells.length) return;
    const maxY = Math.max.apply(null, cells.map((c) => c.y));
    const bottom = cells.filter((c) => c.y === maxY);
    for (let i = 0; i < count; i++) {
      const c = bottom[i % bottom.length];
      particles.push({
        x: c.x + Math.random(),
        y: maxY + 0.45 + Math.random() * 0.2,
        vx: (Math.random() - 0.5) * 7.5,
        vy: -Math.random() * 2.6 - 0.6,
        c: i % 3 === 0 ? '#ffffff' : c.color,
        size: 0.17 + Math.random() * 0.13,
        t: 0,
        life: 210 + Math.random() * 190
      });
    }
  }

  function spawnParticles(samples) {
    if (!samples.length) return;
    const count = Math.min(46, Math.max(10, samples.length));
    for (let i = 0; i < count; i++) {
      const s = samples[Math.floor(Math.random() * samples.length)];
      particles.push({
        x: s.x + Math.random(),
        y: s.y + Math.random(),
        vx: (Math.random() - 0.5) * 11,
        vy: -Math.random() * 8 - 1.5,
        c: s.c,
        size: 0.14 + Math.random() * 0.18,
        t: 0,
        life: 520 + Math.random() * 420
      });
    }
    if (particles.length > 260) particles.splice(0, particles.length - 260);
  }

  function lockPiece(hard = false) {
    const shape = PIECES[piece.type][piece.rot];
    const color = COLORS[piece.type];
    const cells = [];
    let topOut = true;
    for (let y = 0; y < shape.length; y++) {
      for (let x = 0; x < shape[y].length; x++) {
        if (!shape[y][x]) continue;
        const by = piece.y + y;
        const bx = piece.x + x;
        if (by >= 0) {
          board[by][bx] = color;
          cells.push({ x: bx, y: by, color });
          topOut = false;
        }
      }
    }
    if (topOut) return gameOver();

    // 落定手感：硬降顿帧 + 下沉 + 碎屑，普通落块只给一点轻响
    if (hard) {
      hitStop = Math.max(hitStop, 34);
      punch = Math.max(punch, 6);
      shake.amp = Math.max(shake.amp, 3);
      shake.t = shake.life = Math.max(shake.t, 95);
      spawnDust(cells, 14);
      sfx.impact();
    } else {
      punch = Math.max(punch, 1.2);
      spawnDust(cells, 4);
      sfx.lock();
    }

    const full = [];
    for (let y = 0; y < ROWS; y++) {
      if (board[y].every((c) => c)) full.push(y);
    }

    canHold = true;
    if (full.length) {
      clearing = { rows: full, t: CLEAR_TIME };
    } else {
      combo = -1; // 没消行，连击中断
      spawn();
    }
    updateHud();
    send('score', { score, level, lines });
    if (!over) window.GameSession?.changed(true);
  }

  function resolveClear() {
    const rows = clearing.rows.slice();
    const n = rows.length;

    // 消除前取样，用于粒子颜色
    const samples = [];
    rows.forEach((r) => {
      for (let x = 0; x < COLS; x++) if (board[r][x]) samples.push({ x, y: r, c: board[r][x] });
    });

    rows.sort((a, b) => a - b).forEach((r) => {
      board.splice(r, 1);
      board.unshift(Array(COLS).fill(null));
    });

    // 计分：基础 + 连击
    combo += 1;
    const base = (SCORES[n] || 0) * level;
    const comboBonus = combo > 0 ? COMBO_BONUS * combo * level : 0;
    score += base + comboBonus;
    lines += n;

    const centerRow = rows.reduce((a, b) => a + b, 0) / n;

    // 飘字
    const names = ['', 'SINGLE', 'DOUBLE', 'TRIPLE', 'TETRIS!'];
    const big = n >= 4;
    pushLabel({
      text: names[n] || 'TETRIS!',
      sub: '+' + (base + comboBonus),
      color: big ? '#7bf0ff' : '#e9edf5',
      size: big ? 1.55 : 1.1,
      row: centerRow
    });
    if (combo > 0) {
      pushLabel({
        text: 'COMBO ×' + (combo + 1),
        sub: '+' + comboBonus,
        color: '#ffd166',
        size: 0.95,
        row: centerRow - 1.9,
        delay: 90
      });
    }

    // 等级提升
    const newLevel = Math.floor(lines / 10) + 1;
    if (newLevel > level) {
      level = newLevel;
      pushLabel({ text: 'LEVEL ' + level, sub: '', color: '#a78bfa', size: 1.1, row: 8, delay: 180 });
    }

    spawnParticles(samples);
    hitStop = Math.max(hitStop, 46 + n * 13);
    flash = Math.max(flash, n >= 4 ? 0.9 : 0.42);
    shake.amp = [0, 2.5, 3.5, 5, 7][n] || 3;
    shake.t = shake.life = [0, 90, 120, 170, 240][n] || 120;
    sfx.clear(n, combo);

    clearing = null;
    spawn();
    updateHud();
    send('score', { score, level, lines });
    if (!over) window.GameSession?.changed(true);
  }

  function gameOver() {
    over = true;
    paused = false;
    window.GameSession?.ended();
    sfx.over();
    send('gameover', { score, level, lines });
    showOverlay('游戏结束', `得分 ${score}\n消行 ${lines} · 等级 ${level}`, '再来一局', '返回游戏库', () => {
      restart();
    }, () => {
      if (IN_SHELL) send('exit');
      else restart();
    });
  }

  function pause(force) {
    if (over || !started) return;
    if (paused && force) return;
    if (countdownEnd) {
      countdown = Math.max(-421, countdownEnd - performance.now());
      countdownEnd = 0;
    }
    releaseKeys();
    paused = true;
    showOverlay('已暂停', '按 Esc 继续', '继续', '重新开始', resume, () => {
      if (window.GameSession) window.GameSession.requestRestart();
      else restart();
    });
    window.GameSession?.changed(true);
  }

  function resume() {
    if (over) return;
    paused = false;
    hideOverlay();
    lastTs = performance.now();
    if (!resumeRemaining && countdown > -420) countdownEnd = lastTs + countdown;
    window.GameSession?.changed(true);
  }

  function restart() {
    board = emptyBoard();
    randomState = Math.floor(Math.random() * 0x100000000);
    bag = [];
    queue = [];
    for (let i = 0; i < 5; i++) queue.push(nextType());
    holdType = null;
    canHold = true;
    score = 0; level = 1; lines = 0;
    dropAcc = 0; lockAcc = 0; lockResets = 0;
    clearing = null;
    paused = false;
    over = false;
    started = true;
    combo = -1;
    labels.length = 0;
    particles.length = 0;
    shake.t = 0;
    hitStop = 0; punch = 0; flash = 0; shownScore = -1;
    countdownEnd = performance.now() + 3000;
    countdown = 3000;
    resumeRemaining = 0;
    releaseKeys();
    lastCount = 0;
    hideOverlay();
    spawn(nextType());
    updateHud();
    drawMini();
    lastTs = performance.now();
    send('score', { score, level, lines });
    window.GameSession?.changed(true);
  }

  /* ---------------- 规则浮层 ---------------- */
  const btnRules = document.getElementById('btn-rules');
  const rulesPop = document.getElementById('rules-pop');
  let rulesPinned = false;
  let hideTimer = 0;

  function showRules(on) {
    rulesPop.hidden = !on;
    btnRules.setAttribute('aria-expanded', on ? 'true' : 'false');
  }
  function cancelHide() {
    if (hideTimer) { clearTimeout(hideTimer); hideTimer = 0; }
  }
  function scheduleHide() {
    cancelHide();
    hideTimer = setTimeout(() => { if (!rulesPinned) showRules(false); }, 140);
  }

  ['mouseenter', 'focus'].forEach((ev) => {
    btnRules.addEventListener(ev, () => { cancelHide(); showRules(true); });
  });
  btnRules.addEventListener('mouseleave', () => { if (!rulesPinned) scheduleHide(); });
  btnRules.addEventListener('blur', () => { if (!rulesPinned) scheduleHide(); });
  rulesPop.addEventListener('mouseenter', cancelHide);
  rulesPop.addEventListener('mouseleave', () => { if (!rulesPinned) scheduleHide(); });
  btnRules.addEventListener('click', (e) => {
    e.preventDefault();
    rulesPinned = !rulesPinned;
    cancelHide();
    showRules(rulesPinned);
  });

  /* ---------------- 覆盖层 ---------------- */
  let ovAction = null, ovSecondAction = null;
  function showOverlay(title, sub, primary, secondary, onPrimary, onSecond) {
    ovTitle.textContent = title;
    ovSub.textContent = sub;
    ovPrimary.textContent = primary;
    ovSecond.textContent = secondary;
    ovSecond.hidden = !secondary;
    ovAction = onPrimary;
    ovSecondAction = onSecond;
    overlay.hidden = false;
  }
  function hideOverlay() { overlay.hidden = true; ovAction = null; ovSecondAction = null; }

  ovPrimary.addEventListener('click', () => { ovAction && ovAction(); });
  ovSecond.addEventListener('click', () => { ovSecondAction && ovSecondAction(); });

  /* ---------------- 渲染 ---------------- */
  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function block(ctx, px, py, size, color, alpha = 1) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    roundRect(ctx, px + 1, py + 1, size - 2, size - 2, Math.max(3, size * 0.16));
    ctx.fill();

    ctx.fillStyle = 'rgba(255,255,255,0.26)';
    roundRect(ctx, px + size * 0.16, py + size * 0.12, size * 0.68, size * 0.16, size * 0.08);
    ctx.fill();

    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    roundRect(ctx, px + size * 0.16, py + size * 0.74, size * 0.68, size * 0.14, size * 0.07);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function ghostBlock(ctx, px, py, size, color) {
    ctx.globalAlpha = 0.32;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    roundRect(ctx, px + 1.5, py + 1.5, size - 3, size - 3, Math.max(3, size * 0.16));
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  function draw() {
    if (!bctxReady) return;
    const w = boardCv.width / (Math.min(window.devicePixelRatio || 1, 2));
    const h = boardCv.height / (Math.min(window.devicePixelRatio || 1, 2));
    const cw = w / COLS;
    const ch = h / ROWS;

    bctx.setTransform(1, 0, 0, 1, 0, 0);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    bctx.clearRect(0, 0, w, h);

    // 背景网格点
    bctx.fillStyle = 'rgba(255,255,255,0.075)';
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        bctx.fillRect(x * cw + cw / 2 - 0.9, y * ch + ch / 2 - 0.9, 1.8, 1.8);
      }
    }

    if (shake.t > 0) {
      const k = shake.t / shake.life;
      bctx.translate(
        (Math.random() - 0.5) * shake.amp * 2 * k,
        (Math.random() - 0.5) * shake.amp * 2 * k
      );
    }
    if (punch > 0) bctx.translate(0, punch);

    // 已固定方块
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const c = board[y][x];
        if (!c) continue;
        const isClear = clearing && clearing.rows.includes(y);
        block(bctx, x * cw, y * ch, cw, c, isClear ? 0.95 : 1);
        if (isClear) {
          bctx.fillStyle = `rgba(255,255,255,${0.55 * (clearing.t / CLEAR_TIME)})`;
          bctx.fillRect(x * cw, y * ch, cw, ch);
        }
      }
    }

    // 幽灵 + 当前方块
    if (piece && !over && !clearing) {
      let gy = 0;
      while (!collide(piece, 0, gy + 1)) gy++;
      const shape = PIECES[piece.type][piece.rot];
      for (let y = 0; y < shape.length; y++) {
        for (let x = 0; x < shape[y].length; x++) {
          if (!shape[y][x]) continue;
          const bx = piece.x + x;
          const by = piece.y + y;
          if (by < 0) continue;
          ghostBlock(bctx, bx * cw, (by + gy) * ch, cw, COLORS[piece.type]);
        }
      }
      for (let y = 0; y < shape.length; y++) {
        for (let x = 0; x < shape[y].length; x++) {
          if (!shape[y][x]) continue;
          const bx = piece.x + x;
          const by = piece.y + y;
          if (by < 0) continue;
          block(bctx, bx * cw, by * ch, cw, COLORS[piece.type]);
        }
      }
    }

    // 粒子（叠加混合，暗底更亮）
    bctx.globalCompositeOperation = 'lighter';
    for (const p of particles) {
      const a = 1 - p.t / p.life;
      if (a <= 0) continue;
      const s = p.size * cw;
      bctx.globalAlpha = a;
      bctx.fillStyle = p.c;
      bctx.fillRect(p.x * cw - s / 2, p.y * ch - s / 2, s, s);
    }
    bctx.globalAlpha = 1;
    bctx.globalCompositeOperation = 'source-over';

    // 飘字
    bctx.textAlign = 'center';
    bctx.textBaseline = 'middle';
    for (const l of labels) {
      if (l.delay > 0) continue;
      const k = l.t / l.life;
      const alpha = k < 0.6 ? 1 : Math.max(0, 1 - (k - 0.6) / 0.4);
      const fs = Math.max(15, cw * 0.66 * l.size);
      const y = Math.max(fs * 0.8, Math.min(h - fs * 1.4, l.row * ch - 36 * k));
      bctx.globalAlpha = alpha;
      bctx.shadowColor = 'rgba(0,0,0,0.8)';
      bctx.shadowBlur = 12;
      bctx.font = `700 ${fs}px Bahnschrift, "Segoe UI", sans-serif`;
      bctx.fillStyle = l.color;
      bctx.fillText(l.text, w / 2, y);
      if (l.sub) {
        bctx.font = `600 ${fs * 0.5}px Bahnschrift, "Segoe UI", sans-serif`;
        bctx.fillStyle = 'rgba(255,255,255,0.72)';
        bctx.fillText(l.sub, w / 2, y + fs * 0.78);
      }
      bctx.shadowBlur = 0;
      bctx.globalAlpha = 1;
    }
    bctx.textAlign = 'start';
    bctx.textBaseline = 'alphabetic';

    // 命中白闪
    if (flash > 0) {
      bctx.fillStyle = `rgba(255,255,255,${Math.min(0.55, flash * 0.55)})`;
      bctx.fillRect(0, 0, w, h);
    }

    // 开局倒数
    const displayCountdown = resumeRemaining || countdown;
    if (displayCountdown > -420) {
      const n = displayCountdown > 0 ? Math.ceil(displayCountdown / 1000) : 0;
      const p = n > 0 ? 1 - (displayCountdown % 1000) / 1000 : 1 + displayCountdown / 420;
      const txt = n > 0 ? String(n) : 'GO!';
      const scale = n > 0 ? 1.35 - 0.35 * p : 0.92 + 0.28 * p;
      const alpha = n > 0 ? 1 - 0.5 * p * p * p : 1 - p;

      bctx.fillStyle = 'rgba(5,7,11,0.5)';
      bctx.fillRect(0, 0, w, h);
      bctx.textAlign = 'center';
      bctx.textBaseline = 'middle';
      bctx.globalAlpha = alpha;
      bctx.font = `700 ${Math.max(40, cw * 2.4 * scale)}px Bahnschrift, "Segoe UI", sans-serif`;
      bctx.shadowColor = n > 0 ? 'rgba(77,212,255,0.55)' : 'rgba(255,209,102,0.6)';
      bctx.shadowBlur = 26;
      bctx.fillStyle = n > 0 ? '#eafcff' : '#ffd166';
      bctx.fillText(txt, w / 2, h * 0.44);
      bctx.shadowBlur = 0;
      bctx.globalAlpha = 1;
      bctx.textAlign = 'start';
      bctx.textBaseline = 'alphabetic';
    }

    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function drawMini() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    hctx.clearRect(0, 0, 110, 72);
    if (holdType) drawPieceIn(hctx, holdType, 110, 72, 20, canHold ? 1 : 0.4);

    nctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    nctx.clearRect(0, 0, 110, 340);
    // 下一块放最底部，越往后越往上
    queue.slice(0, 5).forEach((t, i) => {
      drawPieceIn(nctx, t, 110, 64, 16, i === 0 ? 1 : 0.6, (4 - i) * 66);
    });
  }

  function drawPieceIn(ctx, type, boxW, boxH, cell, alpha, offsetY = 0) {
    const shape = PIECES[type][0];
    let minX = 9, maxX = -1, minY = 9, maxY = -1;
    shape.forEach((row, y) => row.forEach((v, x) => {
      if (!v) return;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }));
    const w = (maxX - minX + 1) * cell;
    const h = (maxY - minY + 1) * cell;
    const ox = (boxW - w) / 2;
    const oy = offsetY + (boxH - h) / 2;

    ctx.globalAlpha = alpha;
    shape.forEach((row, y) => row.forEach((v, x) => {
      if (!v) return;
      const px = ox + (x - minX) * cell;
      const py = oy + (y - minY) * cell;
      ctx.fillStyle = COLORS[type];
      roundRect(ctx, px + 1, py + 1, cell - 2, cell - 2, cell * 0.18);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.24)';
      roundRect(ctx, px + cell * 0.16, py + cell * 0.12, cell * 0.68, cell * 0.16, cell * 0.08);
      ctx.fill();
    }));
    ctx.globalAlpha = 1;
  }

  let shownScore = -1;
  function bumpScore() {
    const el = document.getElementById('score');
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  }

  function updateHud() {
    const el = document.getElementById('score');
    el.textContent = score.toLocaleString('en-US');
    if (shownScore >= 0 && score - shownScore >= 20) bumpScore();
    shownScore = score;
    document.getElementById('level').textContent = level;
    document.getElementById('lines').textContent = lines;
    const sp = document.getElementById('speed');
    if (sp) sp.textContent = Math.round(gravityMs()) + 'ms/格';
  }

  /* ---------------- 主循环 ---------------- */
  function update(dt) {
    // 倒数与特效在暂停时也要冻结，但暂停前要先把它们推进完
    if (!started || paused || over) return;
    if (resumeRemaining > 0) {
      const previous = Math.ceil(resumeRemaining / 1000);
      resumeRemaining = Math.max(0, resumeRemaining - dt);
      if (!resumeRemaining) {
        // 玩家已经看完恢复倒数，开局倒数无需再重复一次。
        countdown = -421;
        sfx.go();
      } else if (Math.ceil(resumeRemaining / 1000) !== previous) sfx.tick();
      return;
    }

    // 顿帧：所有逻辑连同特效一起冻结，制造"命中停顿"
    if (hitStop > 0) {
      hitStop -= dt;
      return;
    }

    if (punch > 0) punch = Math.max(0, punch - dt * 0.055);
    if (flash > 0) flash = Math.max(0, flash - dt * 0.0075);

    // 飘字 / 粒子 / 屏震按真实时间推进
    for (let i = labels.length - 1; i >= 0; i--) {
      const l = labels[i];
      if (l.delay > 0) { l.delay -= dt; continue; }
      l.t += dt;
      if (l.t >= l.life) labels.splice(i, 1);
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.t += dt;
      const s = dt / 1000;
      p.x += p.vx * s;
      p.y += p.vy * s;
      p.vy += 26 * s;
      if (p.t >= p.life) particles.splice(i, 1);
    }
    if (shake.t > 0) shake.t = Math.max(0, shake.t - dt);

    // 开局倒数：按壁钟算，掉帧也不会被拖长
    if (countdownEnd) {
      countdown = countdownEnd - performance.now();
      const n = countdown > 0 ? Math.ceil(countdown / 1000) : 0;
      if (n !== lastCount) {
        lastCount = n;
        n > 0 ? sfx.tick() : sfx.go();
      }
      if (countdown > 0) return;
      if (countdown < -420) countdownEnd = 0;
    }

    if (clearing) {
      clearing.t -= dt;
      if (clearing.t <= 0) resolveClear();
      return;
    }

    // 左右连发
    if (keys.dir !== 0) {
      keys.dasAcc += dt;
      if (keys.dasAcc >= DAS) {
        keys.arrAcc += dt;
        while (keys.arrAcc >= ARR) {
          keys.arrAcc -= ARR;
          if (move(keys.dir)) sfx.move();
        }
      }
    }

    // 软降
    if (keys.down) {
      keys.softAcc += dt;
      while (keys.softAcc >= SOFT_DROP) {
        keys.softAcc -= SOFT_DROP;
        softDrop();
      }
    }

    // 重力
    dropAcc += dt;
    const g = gravityMs();
    while (dropAcc >= g) {
      dropAcc -= g;
      if (!collide(piece, 0, 1)) {
        piece.y += 1;
      } else break;
    }

    // 落地锁定
    if (grounded()) {
      lockAcc += dt;
      if (lockAcc >= LOCK_DELAY) lockPiece();
    } else {
      lockAcc = 0;
    }
  }

  function frame(ts) {
    const dt = Math.max(0, Math.min(50, ts - (lastTs || ts)));
    lastTs = ts;
    update(dt);
    draw();
    requestAnimationFrame(frame);
  }

  /* ---------------- 输入 ---------------- */
  function keyDown(e) {
    const k = e.key;

    if (k === 'F11') { e.preventDefault(); send('toggle-fullscreen'); return; }

    if (k === 'Escape' || k === 'p' || k === 'P') {
      e.preventDefault();
      if (over) return;
      if (paused) {
        if (ovTitle.textContent === '已暂停') resume();
      } else if (started) {
        pause();
      }
      return;
    }

    if (!started || paused || over || clearing || resumeRemaining > 0 || countdown > 0) return;
    if (e.repeat) return;

    switch (k) {
      case 'ArrowLeft':
        e.preventDefault();
        keys.left = true; keys.dir = -1; keys.dasAcc = 0; keys.arrAcc = 0;
        if (move(-1)) sfx.move();
        break;
      case 'ArrowRight':
        e.preventDefault();
        keys.right = true; keys.dir = 1; keys.dasAcc = 0; keys.arrAcc = 0;
        if (move(1)) sfx.move();
        break;
      case 'ArrowDown':
        e.preventDefault();
        keys.down = true; keys.softAcc = 0;
        softDrop();
        break;
      case 'ArrowUp':
      case 'x':
      case 'X':
        e.preventDefault();
        rotate(1);
        break;
      case 'z':
      case 'Z':
        e.preventDefault();
        rotate(-1);
        break;
      case ' ':
        e.preventDefault();
        hardDrop();
        break;
      case 'c':
      case 'C':
      case 'Shift':
        e.preventDefault();
        holdPiece();
        break;
    }
  }

  function keyUp(e) {
    const k = e.key;
    if (k === 'ArrowLeft') {
      keys.left = false;
      keys.dir = keys.right ? 1 : 0;
      keys.dasAcc = 0; keys.arrAcc = 0;
    } else if (k === 'ArrowRight') {
      keys.right = false;
      keys.dir = keys.left ? -1 : 0;
      keys.dasAcc = 0; keys.arrAcc = 0;
    } else if (k === 'ArrowDown') {
      keys.down = false;
      keys.softAcc = 0;
    }
  }

  window.addEventListener('keydown', keyDown);
  window.addEventListener('keyup', keyUp);
  window.addEventListener('blur', releaseKeys);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && started && !over && !paused) pause(true);
  });
  window.addEventListener('resize', layout);

  /* ---------------- 启动 ---------------- */
  board = emptyBoard();
  updateHud();
  layout();
  send('ready', { name: '俄罗斯方块' });
  if (window.GameSession) {
    window.GameSession.start({ capture: captureSession, restore: restoreSession, newGame: restart, freeze: () => pause(true) });
  } else {
    restart();
  }
  requestAnimationFrame(frame);

})();
