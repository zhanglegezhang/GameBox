/* 苏联解体：输入、回合状态、道具演出及与 GameBox 的通信。 */
(() => {
  'use strict';

  const {
    COLS, ROWS, PREVIEW_COUNT, COLORS, KICKS, CLEAR_TIME, FILL_COLOR, PW_STYLE,
    REPLACE_AFTER, replacementDue, forcedPowerup, replaceLowestPowerup,
    emptyBoard, collides, landingCells, settleStructure, bombArea, nearestEmpty,
    isRegalia, isPairPowerup, retirePair, sweepTargets, rakeTargets, chooseRakeRightColumn
  } = JellyRules;
  const sfx = JellyAudio;
  const streak = { attempt: 1 };

  /* ---------------- 与外壳通信 ---------------- */
  const IN_SHELL = window.parent !== window;
  const send = (type, payload = {}) => {
    if (IN_SHELL) window.parent.postMessage(Object.assign({ source: 'gamebox', type }, payload), '*');
  };


  window.addEventListener('message', (e) => {
    const d = e.data;
    if (!d || d.source !== 'shell') return;
    if (d.type === 'pause') pause(true);
    if (d.type === 'settings') sfx.setEnabled(d.sound);
    if (d.type === 'key') {
      const fake = { key: d.key, repeat: !!d.repeat, preventDefault() {} };
      if (d.phase === 'down') keyDown(fake);
      else keyUp(fake);
    }
  });

  const DAS = 140;         // 按住后开始连发的延迟
  const ARR = 38;          // 连发间隔
  const SOFT_DROP = 28;    // 软降重复间隔
  const LOCK_DELAY = 480;  // 落地锁定延迟
  const MAX_LOCK_RESETS = 15;

  /* ---------------- 状态 ---------------- */
  let board = emptyBoard();
  let piece;          // { type, rot, x, y }
  let holdSpec = null;  // 暂存的方块规格 { type, pw }
  let levelDrop = 0;    // 「减速」道具累计降低的等级数
  let canHold = true;
  let bag = [];
  let queue = [];
  let dryLocks = 0;   // 连续没有新道具实际落盘的块数，达到替换门槛后保持到下一次道具落盘。
  let score = 0, level = 1, lines = 0;
  let dropAcc = 0, lockAcc = 0, lockResets = 0;
  let clearing = null;   // { rows: [], t: number }
  let fallStages = [];   // 断裂级联：待播放的后续级，每级 [{x, y, c, startOy, endOy}]
  let curStage = null;   // 正在下落的断裂级（同结构）
  let fillChain = null;  // 补充链状态机：{ x, row, ex, phase:'drop'|'settle'|'clear', t }
  const fillQueue = [];  // 待启动的补充链 [{x, row}]，逐条播放
  let spawnQueued = false; // 动画演出期间暂存的"生成下一块"请求，演出完毕才真正 spawn
  let paused = false;
  let over = false;
  let started = false;
  let lastTs = 0;
  let randomState = 0;
  let resumeRemaining = 0;

  let combo = -1;              // -1 = 断连，0 = 首次消行
  let countdown = -421;        // 开局倒数剩余（ms），<=0 表示可以操作
  let countdownEnd = 0;        // 倒数结束的壁钟时间戳（不受掉帧影响）
  let lastCount = 0;
  const labels = [];           // 飘字
  const particles = [];        // 消除粒子
  const rings = [];            // 爆炸冲击波环
  const sweeps = [];           // 棋盘已结算，依次重放被棒头击中的格子。
  let sweepAfterglow = null;   // 最后一段棍尾和碎片可以在下一块可操作时继续播放。

  const shake = { amp: 0, t: 0, life: 1 };
  let hitStop = 0;   // 顿帧（ms）
  let punch = 0;     // 棋盘下沉位移（px）
  let flash = 0;     // 白闪强度 0~1

  const keys = { left: false, right: false, down: false, dir: 0, dasAcc: 0, arrAcc: 0, softAcc: 0 };


  const overlay = document.getElementById('overlay');
  const ovTitle = document.getElementById('ov-title');
  const ovSub = document.getElementById('ov-sub');
  const ovPrimary = document.getElementById('ov-primary');
  const ovSecond = document.getElementById('ov-second');

  const { draw, drawMini, layout } = JellyRender.create(
    () => ({ board, piece, dryLocks, clearing, over, shake, punch, particles, rings, sweeps, sweepAfterglow,
      labels, flash, countdown: resumeRemaining || countdown }),
    () => ({ queue, holdSpec, canHold })
  );

  function captureSession() {
    if (!started || over) return null;
    const data = {
      schema: 1, game: 'jelly', board, piece, holdSpec, canHold, bag, queue, randomState,
      streakAttempt: streak.attempt, dryLocks, score, level, lines, levelDrop, combo, dropAcc, lockAcc, lockResets,
      clearing: clearing && { rows: clearing.rows, cells: [...clearing.cells], sticky: [...clearing.sticky], t: clearing.t },
      fallStages, curStage, fillChain, fillQueue, spawnQueued, labels, particles, rings, sweeps, shake,
      ...(sweepAfterglow && { sweepAfterglow }),
      hitStop: Math.max(0, hitStop), punch, flash, paused, countdown: Math.max(-421, countdown)
    };
    // Drop transient undefined properties and detach every mutable cell from the live board.
    return JSON.parse(JSON.stringify(data));
  }

  function validSession(s) {
    const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
    const num = (value, low, high) => Number.isFinite(value) && value >= low && value <= high;
    const int = (value, low, high = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && num(value, low, high);
    const bool = v => typeof v === 'boolean';
    const str = (v, limit) => typeof v === 'string' && v.length > 0 && v.length <= limit;
    const list = (v, max, valid) => Array.isArray(v) && v.length <= max && v.every(valid);
    const kind = v => typeof v === 'string' && Object.hasOwn(PW_STYLE, v);
    const type = v => typeof v === 'string' && Object.hasOwn(JellyRules.PIECES, v);
    const row = y => int(y, 0, ROWS - 1);
    const column = x => int(x, 0, COLS - 1);
    const cell = c => c === null || (object(c) && str(c.c, 32) && num(c.oy, -ROWS * 2, ROWS * 2) && num(c.ov, -1000, 1000) &&
      (c.pw == null || kind(c.pw)) && (c.targetOy == null || num(c.targetOy, -ROWS * 2, ROWS * 2)) &&
      (c.born == null || num(c.born, 0, 1)) && ['fall','parked','fillPending'].every(k => c[k] === undefined || bool(c[k])));
    function spec(p) {
      if (!object(p) || !type(p.type)) return false;
      const pw = p.pw;
      if (pw === null) return true;
      const inShape = pos => object(pos) && int(pos.sy, 0, 3) && int(pos.sx, 0, 3) &&
        JellyRules.PIECES[p.type][0][pos.sy]?.[pos.sx] === 1;
      if (!inShape(pw)) return false;
      if (isPairPowerup(pw.kind)) return inShape(pw.other) && Math.abs(pw.sy - pw.other.sy) + Math.abs(pw.sx - pw.other.sx) === 1;
      return kind(pw.kind) && !isRegalia(pw.kind);
    }
    const stage = group => list(group, 4, p => object(p) && column(p.x) && int(p.y, -1, ROWS - 1) && str(p.c, 32) &&
      num(p.startOy, -ROWS, 0) && num(p.endOy, p.startOy, 0)) && group.length > 0;
    const target = f => object(f) && column(f.x) && int(f.row, 0, ROWS);
    if (!object(s) || s.schema !== 1 || s.game !== 'jelly' || !Array.isArray(s.board) || s.board.length !== ROWS ||
        !s.board.every(r => Array.isArray(r) && r.length === COLS && r.every(cell)) ||
        !list(s.bag, 12, type) || s.bag.length < 6 || !list(s.queue, PREVIEW_COUNT, spec) || s.queue.length !== PREVIEW_COUNT ||
        !(s.holdSpec === null || spec(s.holdSpec)) || !bool(s.canHold) || !int(s.randomState, 0, 0xffffffff) ||
        !int(s.streakAttempt, 1) || (s.dryLocks !== undefined && !int(s.dryLocks, 0, REPLACE_AFTER)) ||
        !int(s.score, 0) || !int(s.level, 1) || !int(s.lines, 0) ||
        !int(s.levelDrop, 0) || !int(s.combo, -1) || !num(s.dropAcc, 0, 810) || !num(s.lockAcc, 0, LOCK_DELAY + 50) ||
        !int(s.lockResets, 0, MAX_LOCK_RESETS) || !bool(s.spawnQueued) || !bool(s.paused) || !num(s.countdown, -421, 3000) ||
        !list(s.fallStages, ROWS, stage) || !(s.curStage === null || stage(s.curStage)) ||
        !list(s.fillQueue, ROWS * COLS, target) || (s.fallStages.length > 0 && s.curStage === null)) return false;
    const pairs = new Map();
    for (const r of s.board) for (const c of r) {
      if (!c) continue;
      if (!isRegalia(c.pw)) {
        if (c.pair != null || c.primed != null) return false;
        continue;
      }
      if (!int(c.pair, 1, COLS * ROWS) || (c.primed !== undefined && !bool(c.primed))) return false;
      if (!pairs.has(c.pair)) pairs.set(c.pair, []);
      pairs.get(c.pair).push(c);
    }
    for (const halves of pairs.values()) {
      if (halves.length === 1 && halves[0].primed) continue;
      if (halves.length !== 2 || halves[0].pw === halves[1].pw || halves.some(c => c.primed) ||
          PW_STYLE[halves[0].pw].pairKind !== PW_STYLE[halves[1].pw].pairKind) return false;
    }
    function validSweep(effect, from, to) {
      if (!object(effect) || !num(effect.t, from, to)) return false;
      const vertical = effect.kind === 'bajie';
      const right = effect.rightColumn === undefined ? COLS - 1 : effect.rightColumn;
      if (vertical) {
        if (!column(right) || (effect.direction !== 'up' && effect.direction !== 'down')) return false;
      } else if (effect.kind === 'sweep') {
        if (effect.direction !== 'rtl' && effect.direction !== 'ltr') return false;
      } else if (effect.kind !== undefined || effect.direction !== undefined) return false;
      return list(effect.cells, vertical ? 2 * ROWS : JellyRules.SWEEP_MAX_CELLS, c =>
        object(c) && column(c.x) && row(c.y) && (!vertical || (c.x >= right - 1 && c.x <= right)) &&
        str(c.c, 32) && (c.pw == null || kind(c.pw))) &&
        new Set(effect.cells.map(c => c.y * COLS + c.x)).size === effect.cells.length;
    }
    if (s.sweeps !== undefined && !list(s.sweeps, COLS * ROWS, effect => validSweep(effect, 0, JellyRules.SWEEP_TIME))) return false;
    if (s.sweepAfterglow != null && (s.sweepAfterglow.kind === 'bajie' ||
        !validSweep(s.sweepAfterglow, JellyRules.SWEEP_TIME, JellySweep.endTime))) return false;
    if (s.piece !== null) {
      const p = s.piece;
      if (!spec(p) || !int(p.rot, 0, 3) || !int(p.x, -3, COLS - 1) || !int(p.y, -ROWS, ROWS - 1) ||
          collides(s.board, p, 0, 0) || s.clearing !== null || s.spawnQueued || s.curStage !== null ||
          s.fillChain !== null || s.fillQueue.length > 0 || s.sweeps?.length) return false;
    } else if (s.clearing === null && !s.spawnQueued) return false;
    if (s.clearing !== null) {
      const c = s.clearing;
      if (!object(c) || !list(c.rows, ROWS, row) || !c.rows.length || new Set(c.rows).size !== c.rows.length ||
          !num(c.t, 0, CLEAR_TIME) || !c.rows.every(y => s.board[y].every(Boolean)) ||
          !list(c.cells, COLS * ROWS, k => int(k, 0, ROWS * COLS - 1) && c.rows.includes(Math.floor(k / COLS))) ||
          c.cells.length !== c.rows.length * COLS || new Set(c.cells).size !== c.cells.length ||
          !Array.isArray(c.sticky) || c.sticky.length !== 0) return false;
    }
    if (s.fillChain !== null) {
      const f = s.fillChain;
      if (!target(f) || !int(f.ex, -1, COLS - 1) || !['drop', 'settle', 'clear'].includes(f.phase) ||
          !num(f.t, -50, FILL_CLEAR_TIME)) return false;
      if (f.phase !== 'drop') {
        const pending = s.board[f.row]?.[f.ex];
        if (!pending?.fillPending || pending.pw !== 'fill' ||
            (f.phase === 'clear' && (pending.born > 0 || !s.board[f.row].every(Boolean)))) return false;
      }
    }
    const fx = (o, fields) => object(o) && fields.every(k => num(o[k], -1e6, 1e6)) && num(o.life, 1, 60000);
    return list(s.labels, 2048, l => fx(l, ['t','size','row','delay']) && str(l.text, 256) && typeof l.sub === 'string' &&
        l.sub.length <= 256 && str(l.color, 32)) &&
      list(s.particles, 8192, p => fx(p, ['x','y','vx','vy','size','t']) && str(p.c, 32)) &&
      list(s.rings, 2048, r => fx(r, ['x','y','t']) && str(r.c, 32)) &&
      object(s.shake) && num(s.shake.amp, 0, 1000) && num(s.shake.t, 0, 60000) && num(s.shake.life, 1, 60000) &&
      num(s.hitStop, 0, 60000) && num(s.punch, 0, 1000) && num(s.flash, 0, 10);
  }

  function restoreSession(snapshot) {
    if (!validSession(snapshot)) throw new Error('《苏联解体》的对局存档无效');
    const s = structuredClone(snapshot);
    ({ board, piece, holdSpec, canHold, bag, queue, randomState, score, lines, levelDrop, combo, dropAcc, lockAcc,
      lockResets, fallStages, curStage, fillChain, spawnQueued, hitStop, punch, flash, countdown } = s);
    recalcLevel(false);
    streak.attempt = s.streakAttempt;
    dryLocks = s.dryLocks ?? 0;
    if (piece) ensureReplacementPowerup();
    clearing = s.clearing && { ...s.clearing, cells: new Set(s.clearing.cells), sticky: new Set(s.clearing.sticky) };
    fillQueue.splice(0, fillQueue.length, ...s.fillQueue);
    const savedLabels = s.labels.filter(l => l.sub !== '击碎 0 格' || !l.text.startsWith('九齿钉耙'));
    labels.splice(0, labels.length, ...savedLabels);
    particles.splice(0, particles.length, ...s.particles);
    rings.splice(0, rings.length, ...s.rings);
    // 0.9.0 可能已经把零命中的耙影存进队列。旧局只续播实际命中，不再重新消格。
    const savedSweeps = (s.sweeps ?? []).filter(effect => effect.kind !== 'bajie' || effect.cells.length > 0);
    sweeps.splice(0, sweeps.length, ...savedSweeps);
    sweepAfterglow = s.sweepAfterglow ?? null;
    Object.assign(shake, s.shake);
    releaseKeys();
    started = true; paused = false; over = false;
    resumeRemaining = 3000; countdownEnd = 0; lastCount = 0;
    shownScore = -1; lastTs = performance.now();
    hideOverlay(); publishScore(); drawMini(); draw();
  }

  // 独立的可保存随机序列让尚未生成的下一袋方块和道具也能接着原局抽取。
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

  function nextSpec() {
    const type = nextType();
    return { type, pw: JellyRules.rollPowerup(type, board, level, streak, gameRandom) };
  }

  function ensureReplacementPowerup() {
    if (!piece.pw && replacementDue(board, dryLocks)) {
      piece.pw = forcedPowerup(piece.type, board, level, gameRandom);
    }
  }

  // spec = { type, pw }；兼容直接传 type 字符串
  function spawn(spec) {
    const s = typeof spec === 'string' ? { type: spec, pw: null } : (spec || queue.shift());
    while (queue.length < PREVIEW_COUNT) queue.push(nextSpec());
    const t = s.type;
    piece = { type: t, rot: 0, x: t === 'O' ? 5 : 4, y: t === 'I' ? -1 : 0, pw: s.pw ? { ...s.pw } : null };
    ensureReplacementPowerup();
    dropAcc = 0;
    lockAcc = 0;
    lockResets = 0;
    drawMini(); // 队列已前移，预览面板必须跟着重绘
    if (collide(piece, 0, 0, piece.rot)) gameOver();
  }

  function collide(p, dx, dy, rot) {
    return collides(board, p, dx, dy, rot);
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
    publishScore();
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
        sfx.rotate();
        window.GameSession?.changed();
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
    const cur = { type: piece.type, pw: piece.pw ? { ...piece.pw } : null };
    if (holdSpec) {
      const s = holdSpec;
      holdSpec = cur;
      spawn(s);
    } else {
      holdSpec = cur;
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

  /* --------- 果冻物理 --------- */
  const J_K = 90;
  const J_C = 9;
  const J_FALL = 4; // 断裂下坠的匀速速度（格/秒），固定、与硬降无关
  const BORN_TIME = 2000; // 补充格过渡动画时长(ms)：缓慢落位+放大，看得清"补一格"的过程
  const FILL_CLEAR_TIME = 420; // 补充补满一行后，消除前的停顿(ms)，让玩家看清"补满→消失"
  const FILL_DROP_FROM = 1.8;  // 补充格起始高度(格)：从更高处落下，动作更明显

  function kickJelly(cells, power) {
    cells.forEach((c) => {
      const cell = board[c.y] && board[c.y][c.x];
      if (cell) cell.ov = power;
      for (let d = 1; d <= 2; d++) {
        const below = board[c.y + d] && board[c.y + d][c.x];
        if (below) below.ov += (power * 0.35) / d;
      }
    });
  }

  function updateJelly(dt) {
    const t = Math.min(0.05, dt / 1000);
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const c = board[y][x];
        if (!c) continue;
        if (c.born > 0) {
          // 补充格过渡：随 born 进度缓慢落位（更高处→0）并放大，看得清补充过程
          c.oy = -FILL_DROP_FROM * c.born;
          c.ov = 0;
          continue;
        }
        if (c.fall) {
          // 断裂下坠：匀速落到本阶段目标，速度固定为 J_FALL，与硬降/软降无关
          c.oy += J_FALL * t;
          const tgt = c.targetOy || 0;
          if (c.oy >= tgt) {
            c.oy = tgt;
            c.fall = false;
            if (tgt === 0) {
              c.ov = 0.9; // 最终落地：留一点果冻回弹
            } else {
              c.parked = true; // 中间阶段：停在半空等待下一次断裂
              c.ov = 0;
            }
          }
          continue;
        }
        if (c.parked) continue; // 等待下一级断裂，保持静止（不被弹簧吸走）
        if (c.oy === 0 && c.ov === 0) continue;
        c.ov += (-J_K * c.oy - J_C * c.ov) * t;
        c.oy += c.ov * t;
        if (Math.abs(c.oy) < 0.003 && Math.abs(c.ov) < 0.05) { c.oy = 0; c.ov = 0; }
      }
    }
  }

  // 把 settleStructure 的级联记录串成"每个格子的下落链"（上一级的落点 = 下一级的起点），
  // 再按级拆成动画阶段：返回 [[{x, y, c, startOy, endOy}], ...]，第 k 项是第 k+1 级断裂
  function buildFallStages(stages) {
    if (!stages || !stages.length) return [];
    const chains = [];
    stages.forEach((stage) => {
      stage.forEach((s) => {
        let ch = null;
        for (let i = 0; i < chains.length; i++) {
          const k = chains[i];
          if (k.x === s.x && k.steps[k.steps.length - 1].toY === s.fromY) { ch = k; break; }
        }
        if (!ch) { ch = { x: s.x, c: s.c, steps: [] }; chains.push(ch); }
        ch.steps.push({ fromY: s.fromY, toY: s.toY });
      });
    });
    const animStages = [];
    chains.forEach((ch) => {
      const yF = ch.steps[ch.steps.length - 1].toY; // 该格子的最终逻辑位置
      ch.steps.forEach((st, k) => {
        if (!animStages[k]) animStages[k] = [];
        animStages[k].push({ x: ch.x, y: yF, c: ch.c, startOy: st.fromY - yF, endOy: st.toY - yF });
      });
    });
    return animStages;
  }

  // 一级断裂落地：顿帧 + 震屏 + 撞击音 + 碎屑，让每一次断裂都有独立的"落地感"
  function landImpact(stage) {
    const cells = stage.map((s) => ({ x: s.x, y: s.y, color: s.c }));
    const n = stage.length;
    hitStop = Math.max(hitStop, 72); // 顿帧：砸定的一瞬间时间停住
    punch = Math.max(punch, 5); // 棋盘整体下沉一下
    shake.amp = Math.max(shake.amp, 7 + n * 1.5);
    shake.t = shake.life = Math.max(shake.t, 170);
    flash = Math.max(flash, 0.22); // 淡淡的白闪
    sfx.slam();
    spawnDust(cells, 14 + n * 4);
    kickJelly(cells, 6);
  }

  // 当前级全部落地后：给落地打击感，并启动下一级（级联断裂由此逐级演出来）
  function advanceFall() {
    if (!curStage) return;
    let allLanded = true;
    for (let i = 0; i < curStage.length; i++) {
      const s = curStage[i];
      const cell = board[s.y] && board[s.y][s.x];
      if (cell && cell.fall) { allLanded = false; break; }
    }
    if (!allLanded) return;
    window.GameSession?.changed(true);

    // 只对本级里真实存在的格子给落地反馈（被消行带走的格子行号为 -1，不算落地）
    const alive = (s) => s.y >= 0 && board[s.y] && board[s.y][s.x];
    const real = curStage.filter(alive);
    if (real.length) landImpact(real);
    // 后续级若整级的格子都已被消掉，直接跳过，不播空打击
    do {
      curStage = fallStages.length ? fallStages.shift() : null;
    } while (curStage && !curStage.some(alive));
    if (curStage) {
      curStage.forEach((s) => {
        const cell = board[s.y] && board[s.y][s.x];
        if (!cell) return;
        cell.oy = s.startOy;
        cell.targetOy = s.endOy;
        cell.ov = 0;
        cell.parked = false;
        cell.fall = true;
      });
    }
  }

  // 演出是否占用棋盘：断裂级联、消行闪烁、补充/增行过渡动画都算。
  // 占用期间不生成下一块，避免"上一个还在演、下一个已经掉下来"。
  function animBusy() {
    if (sweeps.length) return true;
    if (curStage || fallStages.length) return true;
    if (clearing) return true;
    if (fillChain || fillQueue.length) return true;
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const c = board[y][x];
        if (c && c.born > 0) return true;
      }
    }
    return false;
  }

  // 锁定/消行后请求生成下一块：若仍在演出就排队，等 update 里演出结束再真正 spawn
  function requestSpawn() {
    spawnQueued = true;
    tryFlushSpawn();
  }

  // 演出结束后放行排队中的生成
  function tryFlushSpawn() {
    if (!spawnQueued || animBusy() || over) return;
    spawnQueued = false;
    spawn();
    if (!over) window.GameSession?.changed(true);
  }

  // 硬降加速：演出期间按硬降，快进当前断裂级立即落地（一次按键推进一级），
  // 若无断裂级但有补充过渡动画则直接完成它。
  function fastForwardAnim() {
    if (sweeps.length) { finishSweep(); return; }
    if (curStage) {
      const real = curStage.filter((s) => s.y >= 0 && board[s.y] && board[s.y][s.x]);
      // 直接把当前级所有格子推到本阶段落点
      curStage.forEach((s) => {
        const cell = board[s.y] && board[s.y][s.x];
        if (cell && cell.fall) {
          cell.oy = cell.targetOy || 0;
          cell.fall = false;
          if ((cell.targetOy || 0) === 0) cell.ov = 0.9;
          else cell.parked = true;
        }
      });
      if (real.length) landImpact(real);
      // 推进到下一级
      do {
        curStage = fallStages.length ? fallStages.shift() : null;
      } while (curStage && !curStage.some((s) => s.y >= 0 && board[s.y] && board[s.y][s.x]));
      if (curStage) {
        curStage.forEach((s) => {
          const cell = board[s.y] && board[s.y][s.x];
          if (!cell) return;
          cell.oy = s.startOy; cell.targetOy = s.endOy;
          cell.ov = 0; cell.parked = false; cell.fall = true;
        });
      }
      sfx.move();
      return;
    }
    // 无断裂级：快进整条补充链（逐格立即落位/消除，直到链结束）
    let sped = false;
    if (fillChain || fillQueue.length) {
      let guard = 0;
      while (!sweeps.length && (fillChain || fillQueue.length) && guard++ < ROWS * 4) {
        // 把当前格 born 动画立刻完成，让 settle 能进入下一步
        for (let y = 0; y < ROWS; y++) {
          for (let x = 0; x < COLS; x++) {
            const c = board[y][x];
            if (c && c.born > 0) { c.born = 0; c.oy = 0; }
          }
        }
        if (fillChain) fillChain.t = 0; // clear 阶段停顿也跳过
        stepFillChain(1);
        sped = true;
      }
    } else {
      // 补充链已结束，仅清残留 born（如增行过渡）
      for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
          const c = board[y][x];
          if (c && c.born > 0) { c.born = 0; c.oy = 0; sped = true; }
        }
      }
    }
    if (sped) sfx.move();
  }

  function buildClearing(rows) {
    const cells = new Set();
    const sticky = new Set();
    rows.forEach((y) => {
      for (let x = 0; x < COLS; x++) if (board[y][x]) cells.add(y * COLS + x);
    });
    // "同色贴身一起消"已取消：只消满行本身，sticky 恒为空
    return { rows: rows.slice(), cells, sticky, t: CLEAR_TIME };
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
    const raw = landingCells(board, piece, dryLocks);
    if (!raw.length) return gameOver();
    // 先从旧棋盘选替换对象，再写入新格；落地即引爆或被消除的道具也算一次落盘。
    if (raw.some(cell => cell.pw)) {
      if (replacementDue(board, dryLocks)) replaceLowestPowerup(board);
      dryLocks = 0;
    } else {
      dryLocks = Math.min(REPLACE_AFTER, dryLocks + 1);
    }
    // 落盘后立刻撤掉当前方块：演出期间棋盘上方保持空，直到闸门放行下一块
    piece = null;
    window.GameSession?.changed(true);

    // 先让果冻淌进空隙，再按落地位置落定。
    raw.forEach((cell) => {
      board[cell.y][cell.x] = { c: cell.c, oy: 0, ov: 0, pw: cell.pw };
    });
    const res = settleStructure(raw, board);
    if (raw.some(c => isRegalia(c.pw))) {
      // 只在真实落盘后绑定编号。断裂、预测、队列和暂存都不需要改变物理规则。
      const used = new Set(board.flat().filter(c => c?.pair).map(c => c.pair));
      let pair = 1;
      while (used.has(pair)) pair++;
      for (const c of res.cells) if (isRegalia(c.pw)) board[c.y][c.x].pair = pair;
    }
    const breaks = res.breaks;
    const cells = res.cells.map((c) => ({ x: c.x, y: c.y, color: c.c }));
    // 所有格子先归位静止，再按断裂级联逐级启动下落动画
    res.cells.forEach((c) => {
      const cell = board[c.y][c.x];
      if (!cell) return;
      cell.oy = 0;
      cell.ov = 0;
      cell.fall = false;
      cell.parked = false;
      cell.targetOy = 0;
    });

    // 【炸弹】落地即爆：清 3×3 + 重力下坠 + 炫酷粒子，跳过断裂分级动画
    const det = detonateBombs(board);
    if (det.bombs.length) {
      curStage = null;
      fallStages = [];
      hitStop = Math.max(hitStop, 96);
      punch = Math.max(punch, 11);
      shake.amp = Math.max(shake.amp, 13);
      shake.t = shake.life = Math.max(shake.t, 340);
      flash = Math.max(flash, 0.95);
      sfx.boom();
      pushLabel({
        text: 'BOOM!',
        sub: '炸掉 ' + det.destroyed.length + ' 格',
        color: '#ff8a3d',
        size: 1.6,
        row: Math.max(2, det.bombs[0].y - 1)
      });
      canHold = true;
      // 被爆炸波及的其它道具照样生效（与正常消除一致）
      if (det.pws && det.pws.length) applyPowerups(det.pws);
      const fullAfter = [];
      for (let y = 0; y < ROWS; y++) if (board[y].every((c) => c)) fullAfter.push(y);
      if (fullAfter.length) clearing = buildClearing(fullAfter);
      else { combo = -1; requestSpawn(); }
      publishScore();
      return;
    }

    // 按断裂级联拆成动画阶段，第一级立即开始，其余排队
    const animStages = buildFallStages(res.stages);
    fallStages = animStages.slice(1);
    curStage = animStages[0] || null;
    if (curStage) {
      curStage.forEach((s) => {
        const cell = board[s.y] && board[s.y][s.x];
        if (!cell) return;
        cell.oy = s.startOy;
        cell.targetOy = s.endOy;
        cell.fall = true;
      });
    }

    // 断开瞬间：裂纹音 + 标签。顿帧/震屏改到每级落地时给（landImpact），
    // 这样第二次及以后的断裂也有独立的"落地感"
    if (breaks > 0) {
      sfx.crack();
      pushLabel({
        text: breaks > 1 ? '断裂 ×' + breaks : '断裂',
        sub: '',
        color: '#ff8fd0',
        size: 0.95,
        row: Math.max(1.5, cells[0] ? cells[0].y - 2 : 8)
      });
    }

    if (hard) {
      hitStop = Math.max(hitStop, 34);
      punch = Math.max(punch, 6);
      shake.amp = Math.max(shake.amp, 3);
      shake.t = shake.life = Math.max(shake.t, 95);
      spawnDust(cells, 14);
      sfx.impact();
      kickJelly(cells, 9);
    } else {
      punch = Math.max(punch, 1.2);
      spawnDust(cells, 4);
      sfx.lock();
      kickJelly(cells, 4.5);
    }

    const full = [];
    for (let y = 0; y < ROWS; y++) {
      if (board[y].every((c) => c)) full.push(y);
    }

    canHold = true;
    if (full.length) {
      clearing = buildClearing(full);
    } else {
      combo = -1; // 没消行，连击中断
      requestSpawn();
    }
    publishScore();
  }

  // map 只描述变动前的行。断裂动画跟随格子，填充跟随目标行或其下方最近的幸存行。
  function remapBoardRows(map) {
    const moveStage = stage => stage.forEach(cell => { cell.y = map[cell.y] ?? -1; });
    if (curStage) moveStage(curStage);
    fallStages.forEach(moveStage);

    function moveFill(target) {
      let y = target.row;
      if (y < 0 || y >= ROWS) return;
      if (map[y] < 0 && target === fillChain && target.phase !== 'drop') {
        // 正在播放的那一格也已消失，不能在接替它的行上执行旧的落位或消行。
        target.x = target.ex;
        target.ex = -1;
        target.t = 0;
        target.phase = 'drop';
      }
      while (y < ROWS && map[y] < 0) y++;
      target.row = y < ROWS ? map[y] : ROWS;
    }
    if (fillChain) moveFill(fillChain);
    fillQueue.forEach(moveFill);
  }

  // 删除指定行（行号数组）：上方整体下移、顶部补空行。不逐列压实、不连锁。
  // 返回 原→新 行号映射（被删行为 -1）
  function removeRows(rows) {
    const rowSet = new Set(rows);
    const shift = rows.length;
    const map = new Array(ROWS).fill(-1);
    let k = 0;
    for (let y = 0; y < ROWS; y++) {
      if (rowSet.has(y)) continue;
      map[y] = shift + k;
      k += 1;
    }
    const kept = [];
    for (let i = 0; i < shift; i++) kept.push(Array(COLS).fill(null));
    for (let y = 0; y < ROWS; y++) if (!rowSet.has(y)) kept.push(board[y]);
    for (let y = 0; y < ROWS; y++) board[y] = kept[y];
    remapBoardRows(map);
    return map;
  }

  // 等级 = 按累计消行算出的等级 − 道具累计降低的等级，最低 1 级
  function recalcLevel(announce) {
    const lv = Math.max(1, Math.floor(lines / 10) + 1 - levelDrop);
    if (lv > level && announce) {
      pushLabel({ text: 'LEVEL ' + lv, sub: '', color: '#a78bfa', size: 1.1, row: 8, delay: 200 });
    }
    level = lv;
  }

  // 这一批按消除前的等级计分；后续道具和下一批连消使用更新后的等级。
  function creditLines(count, gain) {
    score += gain;
    lines += count;
    recalcLevel(true);
  }

  // 爆炸粒子 + 冲击波：从中心向四面八方喷射，多色带拖尾
  function spawnExplosion(cx, cy, extraColors) {
    const palette = ['#f0fdf4', '#bbf7d0', '#86efac', '#4ade80', '#22c55e', '#a3e635'].concat((extraColors || []).slice(0, 2));
    for (let i = 0; i < 96; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 4 + Math.random() * 17;
      particles.push({
        x: cx + 0.5 + (Math.random() - 0.5) * 0.5,
        y: cy + 0.5 + (Math.random() - 0.5) * 0.5,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 2.5,
        c: palette[i % palette.length],
        size: 0.12 + Math.random() * 0.28,
        t: 0,
        life: 500 + Math.random() * 680
      });
    }
    if (particles.length > 440) particles.splice(0, particles.length - 440);
    rings.push({ x: cx + 0.5, y: cy + 0.5, t: 0, life: 470, c: '#bbf7d0' });
    rings.push({ x: cx + 0.5, y: cy + 0.5, t: -80, life: 560, c: '#4ade80' });
  }

  // 引爆棋盘上所有炸弹：清掉各自 3×3，受影响列做重力下坠，喷粒子。返回被毁格子与炸弹位置
  function detonateBombs(b) {
    const bombs = [];
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const c = b[y][x];
        if (c && c.pw === 'bomb') bombs.push({ x, y });
      }
    }
    if (!bombs.length) return { destroyed: [], bombs: [], pws: [] };
    const destroyed = [];
    const pws = [];
    const cols = new Set();
    bombs.forEach((bm) => {
      const colors = [];
      bombArea(bm.x, bm.y, b).forEach((cell) => {
        destroyed.push(cell);
        cols.add(cell.x);
        if (cell.c) colors.push(cell.c);
        // 被波及的其它道具也要生效（bomb 由全盘扫描统一引爆；fill 补格位置已被炸乱，不触发）
        if (cell.pw && cell.pw !== 'bomb' && cell.pw !== 'fill') pws.push(powerupHit(cell, cell.x, cell.y));
        b[cell.y][cell.x] = null;
      });
      spawnExplosion(bm.x, bm.y, colors.slice(0, 6));
    });
    // 受影响列重力下坠：把该列剩余格子压到底，保持上下相对顺序
    cols.forEach((x) => {
      let w = ROWS - 1;
      for (let y = ROWS - 1; y >= 0; y--) {
        const c = b[y][x];
        if (!c) continue;
        if (y !== w) { b[w][x] = c; b[y][x] = null; }
        w -= 1;
      }
    });
    return { destroyed, bombs, pws };
  }


  // 补充闪光粒子（过渡动画的火花）
  function spawnFillSpark(x, y) {
    for (let i = 0; i < 16; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.5 + Math.random() * 4;
      particles.push({
        x: x + 0.5, y: y + 0.5,
        vx: Math.cos(ang) * spd, vy: Math.sin(ang) * spd - 1,
        c: i % 2 ? '#fffaf0' : '#ffd166',
        size: 0.1 + Math.random() * 0.14,
        t: 0, life: 320 + Math.random() * 280
      });
    }
  }

  // 补充链：fillX 是触发格所在的列，targetRow 是目标行（新棋盘坐标）。
  // 补一格 → 若该行补满则整行消除、继续往下一行补，级联；否则新格变普通格。
  // 启动一条补充链：入队，由 update 里的 stepFillChain 逐格播放。
  // 分步是为了让玩家看清过程——补一格→等落位→（补满则停顿→消除）→再补下一格。
  function applyFillChain(fillX, targetRow) {
    if (targetRow < 0 || targetRow >= ROWS) return;
    fillQueue.push({ x: fillX, row: targetRow });
  }

  function nextFillChain() {
    if (fillQueue.length) {
      const q = fillQueue.shift();
      fillChain = { x: q.x, row: q.row, ex: -1, phase: 'drop', t: 0 };
    } else {
      fillChain = null;
    }
  }

  // 补充链单步推进，每帧调用一次。
  function stepFillChain(dt) {
    if (!fillChain) nextFillChain();
    if (!fillChain) return;
    const fc = fillChain;

    if (fc.phase === 'drop') {
      // 找离触发列最近的空格补一格
      if (fc.row < 0 || fc.row >= ROWS) { nextFillChain(); return; }
      const ex = nearestEmpty(fc.x, fc.row, board);
      if (ex < 0) { fc.row += 1; return; } // 该行无空位，往下一行找
      board[fc.row][ex] = { c: FILL_COLOR, oy: -FILL_DROP_FROM, ov: 0, pw: 'fill', born: 1, fillPending: true };
      fc.ex = ex;
      spawnFillSpark(ex, fc.row);
      sfx.power(0);
      fc.phase = 'settle'; // 等落位动画播完再判定，避免瞬消
      window.GameSession?.changed(true);
      return;
    }

    if (fc.phase === 'settle') {
      const cell = (fc.row >= 0 && fc.row < ROWS) ? board[fc.row][fc.ex] : null;
      if (cell && cell.born > 0) return; // 落位动画还没结束，继续等
      if (!cell) { nextFillChain(); return; }
      window.GameSession?.changed(true);
      if (board[fc.row].every((c) => c)) {
        // 补满：先停顿一下让玩家看清补满状态，再消除
        fc.phase = 'clear';
        fc.t = FILL_CLEAR_TIME;
      } else {
        // 没补满：变成普通格，链结束
        cell.pw = null;
        cell.fillPending = false;
        nextFillChain();
      }
      return;
    }

    if (fc.phase === 'clear') {
      fc.t -= dt;
      if (fc.t > 0) return;
      window.GameSession?.changed(true);
      // 停顿结束，执行整行消除
      const row = fc.row;
      const samples = [];
      const pws = [];
      for (let cx = 0; cx < COLS; cx++) {
        const cell = board[row][cx];
        if (!cell) continue;
        samples.push({ x: cx, y: row, c: cell.c });
        // 与 resolveClear 一致：被消格上的道具必须收集，不能随格子一起被丢掉。
        // fillPending 是本补充链自己补出的格子，它的 fill 只是动作本身，不能再触发一次补充
        if (cell.pw && !cell.fillPending) pws.push(powerupHit(cell, cx, row));
        board[row][cx] = null;
      }
      // 先在原棋盘上选定当前链及新分支的下一行，再让每次棋盘变动统一更新目标。
      fc.x = fc.ex;
      fc.row = row + 1;
      fc.phase = 'drop';
      pws.forEach(p => { if (p.kind === 'fill') applyFillChain(p.x, fc.row); });

      spawnParticles(samples);
      removeRows([row]);
      const gain = SCORES[1] * level;
      creditLines(1, gain);
      pushLabel({ text: '补充连锁!', sub: '+' + gain, color: FILL_COLOR, size: 1.1, row });
      sfx.clear(1, 0);
      flash = Math.max(flash, 0.4);

      applyPowerups(pws);
      publishScore();
    }
  }


  // 新增底部交错行：整盘上移一格，底行按「有块/空」交错填充。
  // count=1 从第 0 列起填；count=2 时第 2 行从第 1 列起填（错开一列）。
  // 顶行若有方块会被顶出棋盘——用粒子做视觉交代，同时腾出空间。
  function applyAddRows(count) {
    const samples = [];
    const colorKeys = Object.keys(COLORS);
    for (let i = 0; i < count; i++) {
      for (let x = 0; x < COLS; x++) {
        const c = board[0][x];
        if (c?.pair) retirePair(board, c.pair); // 被挤出场或替换均不算消除。
        if (c) samples.push({ x, y: 0, c: c.c });
      }
      for (let y = 0; y < ROWS - 1; y++) board[y] = board[y + 1];
      const row = Array(COLS).fill(null);
      const start = i % 2;
      for (let x = start; x < COLS; x += 2) {
        const c = COLORS[colorKeys[Math.floor(gameRandom() * colorKeys.length)]];
        row[x] = { c, oy: -1.2, ov: 0, pw: null };
        samples.push({ x, y: ROWS - 1, c });
      }
      board[ROWS - 1] = row;
    }
    remapBoardRows(Array.from({ length: ROWS }, (_, y) => y < count ? -1 : y - count));
    spawnParticles(samples);
    sfx.power(count);
    flash = Math.max(flash, 0.3);
    shake.amp = Math.max(shake.amp, 3 + Math.min(count, 4));
    shake.t = shake.life = Math.max(shake.t, 130);
  }

  function powerupHit(cell, x, y) {
    return { kind: cell.pw, x, y, pair: cell.pair, primed: cell.primed };
  }

  function completedPairs(list) {
    const hits = new Map();
    const completed = [];
    for (const hit of list) {
      if (!isRegalia(hit.kind)) continue;
      if (hit.primed || hits.has(hit.pair)) {
        completed.push(PW_STYLE[hit.kind].pairKind);
        hits.delete(hit.pair);
      } else hits.set(hit.pair, hit);
    }
    if (hits.size) for (const row of board) for (const c of row) {
      if (c && hits.has(c.pair)) {
        c.primed = true;
        const hit = hits.get(c.pair);
        const remaining = { crown: '再消金冠出棒', armor: '再消金甲出棒', rake: '再消钉耙出招', helm: '再消钢盔出招' };
        pushLabel({ text: PW_STYLE[c.pw].pairKind === 'bajie' ? '天蓬 1/2' : '披挂 1/2', sub: remaining[c.pw],
          color: '#ffda70', size: 0.9, row: Math.max(2, hit.y - 2) });
      }
    }
    return completed;
  }

  function announceSweep() {
    const { cells, kind, direction } = sweeps[0];
    const title = kind === 'bajie' ? (direction === 'up' ? '九齿钉耙 · 上撩' : '九齿钉耙 · 下劈') : '横扫千军';
    pushLabel({ text: title, sub: '击碎 ' + cells.length + ' 格', color: '#ffda70',
      size: 1.2, row: Math.max(2, (cells[0]?.y ?? 8) - 5.75) });
    sfx.sweep();
  }

  function finishSweep() {
    sweeps.shift();
    if (sweeps.length) announceSweep();
    window.GameSession?.changed(true);
  }

  function sweepBoard(kind) {
    const cells = [], hits = [];
    const vertical = kind === 'bajie';
    const roll = gameRandom();
    const firstDirection = roll < 0.5;
    const direction = vertical ? (firstDirection ? 'up' : 'down') : (firstDirection ? 'rtl' : 'ltr');
    // 上下半区决定方向，半区内的位置决定并列时的选列。每次挥击只推进一次随机序列。
    const rightColumn = vertical ? chooseRakeRightColumn(board, (roll * 2) % 1) : undefined;
    const targets = vertical ? rakeTargets(board, rightColumn) : sweepTargets(board, direction);
    if (vertical && !targets.length) return;
    for (const { x, y } of targets) {
      const cell = board[y][x];
      cells.push({ x, y, c: cell.c, pw: cell.pw });
      if (cell.pw && cell.pw !== 'fill' && cell.pw !== 'bomb') hits.push(powerupHit(cell, x, y));
      board[y][x] = null;
    }
    const effect = { kind, direction, t: 0, cells };
    if (vertical) effect.rightColumn = rightColumn;
    sweeps.push(effect);
    if (sweeps.length === 1) announceSweep();
    if (hits.length) applyPowerups(hits);
  }

  // 同一批先记录披挂，再结算净增减行，最后在新堆顶出棒。
  function applyPowerups(list) {
    const swings = completedPairs(list);
    let netRows = 0;
    let rank = 0;
    for (const { kind } of list) {
      const style = PW_STYLE[kind];
      if (!style) continue;
      netRows += style.rowDelta;
      if (kind !== 'up') continue;

      rank += 1;
      const before = level;
      levelDrop += 1;
      recalcLevel(false);
      pushLabel({
        text: '减速！等级 -1',
        sub: before > 1 ? 'LV ' + before + ' → ' + level : '已是最低等级',
        color: style.color,
        size: 1.05,
        row: Math.max(0.6, 6.5 - rank),
        delay: 150 * rank
      });
      sfx.power(0);
    }
    rank += 1;
    if (netRows > 0) {
      applyAddRows(netRows);
      pushLabel({
        text: '+' + netRows + ' 行！',
        sub: '底部新增交错行',
        color: PW_STYLE.p1.color,
        size: 1.15,
        row: Math.max(0.6, 7 - rank),
        delay: 150 * rank
      });
    } else if (netRows < 0) {
      removePowerupRows(-netRows, rank);
    }
    for (const kind of swings) sweepBoard(kind);
  }

  function removePowerupRows(count, rank) {
    const rows = [];
    const samples = [];
    for (let y = ROWS - 1; y >= 0 && rows.length < count; y--) {
      const row = board[y];
      if (!row.some(Boolean) || row.some(cell => cell && cell.pw)) continue;
      rows.push(y);
      row.forEach((cell, x) => {
        if (cell) samples.push({ x, y, c: cell.c });
      });
    }
    const cleared = rows.length;
    if (!cleared) return;

    removeRows(rows);
    // 多个道具合计可能超过四行，沿用四行及余下行数各自的消行分值。
    const gain = (Math.floor(cleared / 4) * SCORES[4] + (SCORES[cleared % 4] || 0)) * level;
    creditLines(cleared, gain);
    const strength = Math.min(cleared, 4);
    pushLabel({
      text: '道具：再消 ' + cleared + ' 行' + (cleared < count ? '（可消的行不足）' : ''),
      sub: '+' + gain,
      color: PW_STYLE['m' + strength].glow,
      size: 1.2,
      row: Math.max(0.6, 9.5 - rank * 1.4),
      delay: 150 * rank
    });
    sfx.power(cleared);
    spawnParticles(samples);
    flash = Math.max(flash, 0.35 + strength * 0.1);
    shake.amp = Math.max(shake.amp, 3 + strength * 2);
    shake.t = shake.life = Math.max(shake.t, 150);
  }

  function resolveClear() {
    window.GameSession?.changed(true);
    const rows = clearing.rows.slice();
    const n = rows.length;
    const marked = clearing.cells || new Set();

    // 取样并清空；同时收集被消掉的特殊道具
    const samples = [];
    const pws = [];
    marked.forEach((k) => {
      const y = Math.floor(k / COLS);
      const x = k % COLS;
      const cell = board[y][x];
      if (!cell) return;
      samples.push({ x, y, c: cell.c });
      if (cell.pw) pws.push(powerupHit(cell, x, y));
      board[y][x] = null;
    });

    pws.forEach(p => { if (p.kind === 'fill') applyFillChain(p.x, p.y + 1); });
    // 同时消除的行与随后的道具增减行都会更新刚入队的填充目标。
    removeRows(rows);

    combo += 1;
    const base = (SCORES[n] || 0) * level;
    const comboBonus = combo > 0 ? COMBO_BONUS * combo * level : 0;

    const centerRow = rows.reduce((a, b) => a + b, 0) / n;
    const names = ['', 'SINGLE', 'DOUBLE', 'TRIPLE', 'TETRIS!'];
    const big = n >= 4;
    pushLabel({
      text: names[n] || 'TETRIS!',
      sub: '+' + (base + comboBonus),
      color: big ? '#7bf0ff' : '#e9edf5',
      size: big ? 1.55 : 1.1,
      row: Math.max(1.5, centerRow - 0.4)
    });
    if (combo > 0) {
      pushLabel({
        text: 'COMBO ×' + (combo + 1),
        sub: '+' + comboBonus,
        color: '#ffd166',
        size: 0.95,
        row: Math.max(0.6, centerRow - 3.5),
        delay: 190
      });
    }

    creditLines(n, base + comboBonus);

    spawnParticles(samples);
    hitStop = Math.max(hitStop, 46 + n * 13);
    flash = Math.max(flash, n >= 4 ? 0.9 : 0.42);
    shake.amp = [0, 2.5, 3.5, 5, 7][n] || 3;
    shake.t = shake.life = [0, 90, 120, 170, 240][n] || 120;
    sfx.clear(n, combo);

    applyPowerups(pws);

    // 只消这一次：塌下来即使又凑成满行也不再自动连锁
    clearing = null;
    requestSpawn();
    publishScore();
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
    paused = true;
    releaseKeys();
    window.GameSession?.changed(true);
    showOverlay('已暂停', '按 Esc 继续', '继续', '重新开始', resume, () => requestRestart({ fromPauseMenu: true }));
  }

  function requestRestart(options) {
    if (window.GameSession) window.GameSession.requestRestart(options);
    else restart();
  }

  function freezeSession(reason) {
    if (reason === 'restart' && !paused && !over) {
      // R 键弹的是外壳确认框。冻结棋盘但无需展示暂停菜单，取消后接着玩。
      paused = true;
      releaseKeys();
      return resume;
    }
    pause(true);
  }

  function resume() {
    if (over) return;
    paused = false;
    hideOverlay();
    lastTs = performance.now();
    if (countdownEnd) countdownEnd = lastTs + countdown;
    window.GameSession?.changed(true);
  }

  function restart(announce = true) {
    randomState = Math.floor(Math.random() * 4294967296);
    resumeRemaining = 0;
    releaseKeys();
    board = emptyBoard();
    bag = [];
    queue = [];
    holdSpec = null;
    canHold = true;
    score = 0; level = 1; lines = 0; levelDrop = 0; streak.attempt = 1; dryLocks = 0;
    dropAcc = 0; lockAcc = 0; lockResets = 0;
    clearing = null;
    fillChain = null;
    fillQueue.length = 0;
    spawnQueued = false;
    paused = false;
    over = false;
    started = true;
    combo = -1;
    labels.length = 0;
    particles.length = 0;
    rings.length = 0;
    sweeps.length = 0;
    sweepAfterglow = null;
    shake.t = 0;
    hitStop = 0; punch = 0; flash = 0; shownScore = -1; fallStages = []; curStage = null;
    countdownEnd = performance.now() + 3000;
    countdown = 3000;
    lastCount = 0;
    hideOverlay();
    while (queue.length < PREVIEW_COUNT) queue.push(nextSpec());
    spawn(nextSpec());
    updateHud();
    drawMini();
    lastTs = performance.now();
    if (announce) send('score', { score, level, lines });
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
    hideTimer = setTimeout(() => {
      if (!rulesPinned && document.activeElement !== btnRules && !rulesPop.contains(document.activeElement)) showRules(false);
    }, 140);
  }
  function dismissRules(restoreFocus) {
    rulesPinned = false;
    if (restoreFocus && rulesPop.contains(document.activeElement)) btnRules.focus({ preventScroll: true });
    cancelHide();
    showRules(false);
  }

  ['mouseenter', 'focus'].forEach((ev) => {
    btnRules.addEventListener(ev, () => { cancelHide(); showRules(true); });
  });
  btnRules.addEventListener('mouseleave', () => { if (!rulesPinned) scheduleHide(); });
  btnRules.addEventListener('blur', () => { if (!rulesPinned) scheduleHide(); });
  rulesPop.addEventListener('mouseenter', cancelHide);
  rulesPop.addEventListener('mouseleave', () => { if (!rulesPinned) scheduleHide(); });
  rulesPop.addEventListener('focusin', () => { cancelHide(); releaseKeys(); });
  rulesPop.addEventListener('focusout', e => {
    if (e.relatedTarget === btnRules || rulesPop.contains(e.relatedTarget)) return;
    rulesPinned = false;
    scheduleHide();
  });
  btnRules.addEventListener('click', (e) => {
    e.preventDefault();
    rulesPinned = !rulesPinned;
    cancelHide();
    showRules(rulesPinned);
    if (rulesPinned) rulesPop.focus({ preventScroll: true });
  });
  document.addEventListener('pointerdown', e => {
    if (!rulesPop.hidden && !btnRules.contains(e.target) && !rulesPop.contains(e.target)) dismissRules(false);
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

  let shownScore = -1;
  function bumpScore() {
    const el = document.getElementById('score');
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  }

  function publishScore() {
    updateHud();
    send('score', { score, level, lines });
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
    updateJelly(dt);
    advanceFall();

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

    // 补充格过渡动画计时 + 爆炸冲击波推进
    for (let y = 0; y < ROWS; y++) {
      for (let x = 0; x < COLS; x++) {
        const c = board[y][x];
        if (c && c.born > 0) {
          c.born = Math.max(0, c.born - dt / BORN_TIME);
          if (c.born === 0) c.oy = 0; // 过渡结束，落位归零
        }
      }
    }
    for (let i = rings.length - 1; i >= 0; i--) {
      rings[i].t += dt;
      if (rings[i].t >= rings[i].life) rings.splice(i, 1);
    }

    if (sweepAfterglow) {
      sweepAfterglow.t += dt;
      if (sweepAfterglow.t >= JellySweep.endTime) sweepAfterglow = null;
    }
    if (sweeps.length) {
      const effect = sweeps[0];
      const { firstHit } = effect.kind === 'bajie' ? JellyRake.plan(effect) : JellySweep.plan(effect);
      const before = effect.t;
      effect.t += dt;
      if (before < firstHit && effect.t >= firstHit) sfx.sweepHit();
      if (effect.t >= JellyRules.SWEEP_TIME) {
        if (effect.kind !== 'bajie') sweepAfterglow = effect;
        finishSweep();
      }
      return;
    }
    stepFillChain(dt);

    // 生成闸门：断裂/消行/补充演出结束后，才放行排队的下一块
    tryFlushSpawn();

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

    // 演出闸门等待期没有当前方块：跳过重力/锁定/输入处理
    if (!piece) return;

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
    const dt = Math.min(50, ts - (lastTs || ts));
    lastTs = ts;
    update(dt);
    draw();
    requestAnimationFrame(frame);
  }

  /* ---------------- 输入 ---------------- */
  function keyDown(e) {
    const k = e.key;

    if (k === 'F11') { e.preventDefault(); send('toggle-fullscreen'); return; }
    if (k === 'Escape' && !rulesPop.hidden) {
      e.preventDefault();
      dismissRules(true);
      return;
    }
    if (rulesPop.contains(document.activeElement)) return;
    if (document.activeElement === btnRules && (k === ' ' || k === 'Enter')) return;
    if ((k === 'r' || k === 'R') && started && !over && window.GameSession) {
      e.preventDefault();
      if (!e.repeat) requestRestart();
      return;
    }

    if (k === 'Escape' || k === 'p' || k === 'P') {
      e.preventDefault();
      if (over) return;
      if (paused) {
        if (!overlay.hidden && ovTitle.textContent === '已暂停') resume();
      } else if (started) {
        pause();
      }
      return;
    }

    if (!started || paused || over || clearing || countdown > 0 || resumeRemaining > 0) return;
    if (e.repeat) return;

    // 演出闸门等待期（无当前方块）：硬降改为快进演出，其余操作忽略
    if (!piece) {
      if (k === ' ') { e.preventDefault(); fastForwardAnim(); }
      return;
    }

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
  function releaseKeys() {
    Object.assign(keys, { dir: 0, left: false, right: false, down: false, dasAcc: 0, arrAcc: 0, softAcc: 0 });
  }
  window.addEventListener('blur', releaseKeys);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && started && !over && !paused) pause(true);
  });
  window.addEventListener('resize', layout);


  /* ---------------- 启动 ---------------- */
  layout();
  send('ready', { name: '苏联解体' });
  if (window.GameSession) window.GameSession.start({
    capture: captureSession, restore: restoreSession, newGame: restart, freeze: freezeSession
  });
  else restart();
  requestAnimationFrame(frame);
})();
