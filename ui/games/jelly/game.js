/* 苏联解体：输入、回合状态、道具演出及与 GameBox 的通信。 */
(() => {
  'use strict';

  const {
    COLS, ROWS, PREVIEW_COUNT, COLORS, KICKS, CLEAR_TIME, FILL_COLOR, PW_STYLE,
    emptyBoard, collides, landingCells, settleStructure, bombArea, nearestEmpty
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
  let board;          // ROWS x COLS，null 或颜色
  let piece;          // { type, rot, x, y }
  let holdSpec = null;  // 暂存的方块规格 { type, pw }
  let levelDrop = 0;    // 「减速」道具累计降低的等级数
  let canHold = true;
  let bag = [];
  let queue = [];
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

  let combo = -1;              // -1 = 断连，0 = 首次消行
  let countdown = 0;           // 开局倒数剩余（ms），<=0 表示可以操作
  let countdownEnd = 0;        // 倒数结束的壁钟时间戳（不受掉帧影响）
  let lastCount = 0;
  const labels = [];           // 飘字
  const particles = [];        // 消除粒子
  const rings = [];            // 爆炸冲击波环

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
    () => ({ board, piece, clearing, over, shake, punch, particles, rings, labels, flash, countdown }),
    () => ({ queue, holdSpec, canHold })
  );

  function refill() {
    const types = ['I', 'J', 'L', 'O', 'S', 'T', 'Z'];
    for (let i = types.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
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
    return { type, pw: JellyRules.rollPowerup(type, board, level, streak) };
  }

  // spec = { type, pw }；兼容直接传 type 字符串
  function spawn(spec) {
    const s = typeof spec === 'string' ? { type: spec, pw: null } : (spec || queue.shift());
    while (queue.length < PREVIEW_COUNT) queue.push(nextSpec());
    const t = s.type;
    piece = { type: t, rot: 0, x: t === 'O' ? 5 : 4, y: t === 'I' ? -1 : 0, pw: s.pw ? { ...s.pw } : null };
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
    return true;
  }

  function softDrop() {
    if (collide(piece, 0, 1)) return false;
    piece.y += 1;
    score += 1;
    dropAcc = 0;
    updateHud();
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
  }

  // 硬降加速：演出期间按硬降，快进当前断裂级立即落地（一次按键推进一级），
  // 若无断裂级但有补充过渡动画则直接完成它。
  function fastForwardAnim() {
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
      while ((fillChain || fillQueue.length) && guard++ < ROWS * 4) {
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
    const raw = landingCells(board, piece);
    if (!raw.length) return gameOver();
    // 落盘后立刻撤掉当前方块：演出期间棋盘上方保持空，直到闸门放行下一块
    piece = null;

    // 先让果冻淌进空隙，再按落地位置落定。
    raw.forEach((cell) => {
      board[cell.y][cell.x] = { c: cell.c, oy: 0, ov: 0, pw: cell.pw };
    });
    const res = settleStructure(raw, board);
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
      updateHud();
      send('score', { score, level, lines });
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
    updateHud();
    send('score', { score, level, lines });
  }

  // 消行会让格子换行：同步修正断裂动画队列里记录的行号（被消掉的格子记为 -1，推进时自动跳过）
  function remapFall(map) {
    const fix = (st) => st.forEach((s) => { s.y = map[s.y]; });
    if (curStage) fix(curStage);
    fallStages.forEach(fix);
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
    remapFall(map);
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
        if (cell.pw && cell.pw !== 'bomb' && cell.pw !== 'fill') pws.push({ kind: cell.pw, x: cell.x, y: cell.y });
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
      return;
    }

    if (fc.phase === 'settle') {
      const cell = (fc.row >= 0 && fc.row < ROWS) ? board[fc.row][fc.ex] : null;
      if (cell && cell.born > 0) return; // 落位动画还没结束，继续等
      if (!cell) { nextFillChain(); return; }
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
        if (cell.pw && !cell.fillPending) pws.push({ kind: cell.pw, x: cx, y: row });
        board[row][cx] = null;
      }
      spawnParticles(samples);
      removeRows([row]);
      lines += 1;
      const gain = (SCORES[1] || 100) * level;
      score += gain;
      pushLabel({ text: '补充连锁!', sub: '+' + gain, color: FILL_COLOR, size: 1.1, row });
      sfx.clear(1, 0);
      flash = Math.max(flash, 0.4);

      // 被这行消掉的道具同样生效：fill 重新入队一条补充链，其余走统一触发流程
      pws.forEach((p) => { if (p.kind === 'fill') applyFillChain(p.x, row + 1); });
      applyPowerups(pws.filter((p) => p.kind !== 'fill'));

      fc.x = fc.ex;
      fc.row = row + 1; // 往下继续补；越界时 drop 阶段自然结束链
      fc.phase = 'drop';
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
        if (c) samples.push({ x, y: 0, c: c.c });
      }
      for (let y = 0; y < ROWS - 1; y++) board[y] = board[y + 1];
      // 整盘上移一行 → 同步修正断裂动画队列里记录的行号（顶部被挤出的记为 -1，推进时自动跳过）。
      // 与 removeRows 的 remapFall 同理：不做这步会让正在下坠的格子停在旧行号、卡在半空。
      const fix = (st) => st.forEach((s) => { s.y = s.y <= 0 ? -1 : s.y - 1; });
      if (curStage) fix(curStage);
      fallStages.forEach(fix);
      const row = Array(COLS).fill(null);
      const start = i % 2;
      for (let x = start; x < COLS; x += 2) {
        const c = COLORS[colorKeys[Math.floor(Math.random() * colorKeys.length)]];
        row[x] = { c, oy: -1.2, ov: 0, pw: null };
        samples.push({ x, y: ROWS - 1, c });
      }
      board[ROWS - 1] = row;
    }
    spawnParticles(samples);
    sfx.power(count);
    flash = Math.max(flash, 0.3);
    shake.amp = Math.max(shake.amp, 3 + count);
    shake.t = shake.life = Math.max(shake.t, 130);
  }

  // 特殊道具：被消掉后立即生效。按被消掉的顺序依次执行
  function applyPowerups(list) {
    const pending = list.slice();
    let guard = 0;
    let rank = 0;
    while (pending.length && guard++ < 24) {
      const p = pending.shift();
      rank += 1;
      const st = PW_STYLE[p.kind];
      if (!st) continue;
      if (p.kind === 'up') {
        const before = level;
        levelDrop += 1;
        recalcLevel(false);
        pushLabel({
          text: '减速！等级 -1',
          sub: before > 1 ? 'LV ' + before + ' → ' + level : '已是最低等级',
          color: st.color,
          size: 1.05,
          row: Math.max(0.6, 6.5 - rank),
          delay: 150 * rank
        });
        sfx.power(0);
        continue;
      }
      if (p.kind === 'p1' || p.kind === 'p2') {
        const n = p.kind === 'p1' ? 1 : 2;
        applyAddRows(n);
        pushLabel({
          text: '+' + n + ' 行！',
          sub: '底部新增交错行',
          color: st.color,
          size: 1.15,
          row: Math.max(0.6, 7 - rank),
          delay: 150 * rank
        });
        continue;
      }
      const m = st.rows;
      // 从最底行往上挑 m 个「有方块且不含道具」的行；带道具的行原样保留（道具不触发，随上方一起下移），
      // 空行跳过（消空行等于没消，不计数不计分）。不够 m 行时能消多少消多少
      const bottom = [];
      for (let y = ROWS - 1; y >= 0 && bottom.length < m; y--) {
        let filled = 0;
        let hasPw = false;
        for (let x = 0; x < COLS; x++) {
          const c = board[y][x];
          if (!c) continue;
          filled += 1;
          if (c.pw) { hasPw = true; break; }
        }
        if (filled > 0 && !hasPw) bottom.push(y);
      }
      if (!bottom.length) continue;
      const extra = [];
      bottom.forEach((y) => {
        for (let x = 0; x < COLS; x++) {
          const cell = board[y][x];
          if (!cell) continue;
          extra.push({ x, y, c: cell.c });
          board[y][x] = null;
        }
      });
      removeRows(bottom);
      const k = bottom.length;
      lines += k;
      const gain = (SCORES[k] || 0) * level;
      score += gain;
      pushLabel({
        text: '道具：再消 ' + k + ' 行' + (k < m ? '（可消的行不足）' : ''),
        sub: '+' + gain,
        color: st.glow === 'rainbow' ? '#f472b6' : st.glow,
        size: 1.2,
        row: Math.max(0.6, 9.5 - rank * 1.4),
        delay: 150 * rank
      });
      sfx.power(k);
      spawnParticles(extra);
      flash = Math.max(flash, 0.35 + k * 0.1);
      shake.amp = Math.max(shake.amp, 3 + k * 2);
      shake.t = shake.life = Math.max(shake.t, 150);
    }
  }

  function resolveClear() {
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
      if (cell.pw) pws.push({ kind: cell.pw, x, y });
      board[y][x] = null;
    });

    // 经典消除：满行上方整体下移。整行下移不会凑出新的满行 → 满几行消几行
    const rowMap = removeRows(rows);

    combo += 1;
    const base = (SCORES[n] || 0) * level;
    const comboBonus = combo > 0 ? COMBO_BONUS * combo * level : 0;
    score += base + comboBonus;
    lines += n;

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

    recalcLevel(true);

    spawnParticles(samples);
    hitStop = Math.max(hitStop, 46 + n * 13);
    flash = Math.max(flash, n >= 4 ? 0.9 : 0.42);
    shake.amp = [0, 2.5, 3.5, 5, 7][n] || 3;
    shake.t = shake.life = [0, 90, 120, 170, 240][n] || 120;
    sfx.clear(n, combo);

    // 【补充道具】先处理：被消后给下面一行补一格。用消除前的行号经 rowMap 换算到新棋盘。
    // 必须在 applyPowerups 之前——"-N"道具也会删行，晚做会让 rowMap 换算的行号失效。
    pws.forEach((p) => {
      if (p.kind !== 'fill') return;
      let ty = p.y + 1;
      while (ty < ROWS && rows.indexOf(ty) >= 0) ty += 1; // 下一行若也被消，继续往下找
      if (ty >= ROWS) return;
      const nr = rowMap[ty];
      if (nr === undefined || nr < 0) return;
      applyFillChain(p.x, nr);
    });

    // 其它特殊道具：被消掉后立即生效
    applyPowerups(pws);

    // 只消这一次：塌下来即使又凑成满行也不再自动连锁
    clearing = null;
    requestSpawn();
    updateHud();
    send('score', { score, level, lines });
  }

  function gameOver() {
    over = true;
    paused = false;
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
    if (over || (!started && !force)) return;
    if (paused && force) return;
    paused = true;
    showOverlay('已暂停', '按 Esc 继续', '继续', '重新开始', resume, () => {
      hideOverlay();
      restart();
    });
  }

  function resume() {
    if (over) return;
    paused = false;
    hideOverlay();
    lastTs = performance.now();
  }

  function restart(announce = true) {
    board = emptyBoard();
    bag = [];
    queue = [];
    holdSpec = null;
    canHold = true;
    score = 0; level = 1; lines = 0; levelDrop = 0; streak.attempt = 1;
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
    if (paused || over) return;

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

    // 补充链分步推进：补一格→等落位→（补满则停顿→消除）→补下一格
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

    if (!started || paused || over || clearing || countdown > 0) return;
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
    keys.dir = 0; keys.left = keys.right = keys.down = false;
  }
  window.addEventListener('blur', releaseKeys);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && started && !over && !paused) pause(true);
  });
  window.addEventListener('resize', layout);


  /* ---------------- 启动 ---------------- */
  restart(false);
  layout();
  send('ready', { name: '苏联解体' });
  send('score', { score, level, lines });
  requestAnimationFrame(frame);
})();
