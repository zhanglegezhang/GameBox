/* 苏联解体的棋盘、方块、坍塌与道具规则。 */
const JellyRules = (() => {
  'use strict';

  const COLS = 12;
  const ROWS = 24;
  const PREVIEW_COUNT = 3;
  const REPLACE_AFTER = 30; // 连续没有新道具落盘的块数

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

  const CLEAR_TIME = 280;  // 消行闪烁时长
  const SWEEP_FULL_ROWS = 2;
  const SWEEP_MAX_CELLS = COLS * SWEEP_FULL_ROWS + COLS / 2;
  const SWEEP_TIME = 1000;
  const FILL_COLOR = '#fffaf0'; // 补充道具：米白色

  const emptyBoard = () => Array.from({ length: ROWS }, () => Array(COLS).fill(null));

  // 固定道具概率；减速 up 按等级动态算：等级 n → n/1.5 %（6 级 = 4%）
  const FOUR_LINE_RATE = 0.002;
  const BAJIE_RATE = 0.10; // 便于试玩的临时基础出现率。
  const PW_RATE = { m1: 0.015, m2: 0.008, m3: 0.004, m4: FOUR_LINE_RATE, bomb: 0.015, fill: 0.015, p1: 0.015, p2: 0.008, bajie: BAJIE_RATE, sweep: FOUR_LINE_RATE / 2 };
  const PW_KINDS = ['up', ...Object.keys(PW_RATE)];
  const PAIR_MARKS = { sweep: ['crown', 'armor'], bajie: ['rake', 'helm'] };
  const isPairPowerup = kind => Object.hasOwn(PAIR_MARKS, kind);
  const isRegalia = kind => Boolean(PW_STYLE[kind]?.pairKind);
  // 棋盘占用行数 + 现有道具格数：-3/-4 解锁条件、早期道具数量上限都基于它
  function boardStats(b) {
    let rows = 0, pws = 0;
    const pairs = new Set();
    if (!b) return { rows, pws };
    for (let y = 0; y < ROWS; y++) {
      let has = false;
      for (let x = 0; x < COLS; x++) {
        const c = b[y][x];
        if (!c) continue;
        has = true;
        if (c.pair) pairs.add(c.pair);
        else if (c.pw) pws++;
      }
      if (has) rows++;
    }
    return { rows, pws: pws + pairs.size };
  }

  function pwUpRate(level) { return Math.max(1, level) / 150; } // 等级/1.5 %：1→0.67%，6→4%

  function atPowerupLimit(rows, pws) {
    return rows < 10 && pws >= 3;
  }

  function replacementDue(board, dryLocks = 0) {
    if (dryLocks >= REPLACE_AFTER) {
      const { rows, pws } = boardStats(board);
      return atPowerupLimit(rows, pws);
    }
    return false;
  }

  // 在写入新落点前调用。旧道具变成普通格，颜色、位置和动画数据都保留。
  function replaceLowestPowerup(board) {
    for (let y = ROWS - 1; y >= 0; y--) {
      for (let x = 0; x < COLS; x++) {
        const cell = board[y][x];
        if (!cell || !cell.pw) continue;
        const kind = cell.pw;
        if (cell.pair) retirePair(board, cell.pair);
        else cell.pw = null;
        return { x, y, kind };
      }
    }
    return null;
  }

  function retirePair(board, pair) {
    for (const row of board) for (const cell of row) {
      if (cell?.pair !== pair) continue;
      cell.pw = null;
      delete cell.pair;
      delete cell.primed;
    }
  }

  function sweepTargets(board, direction = 'rtl') {
    const hits = [];
    let rows = 0;
    for (let y = 0; y < ROWS && rows <= SWEEP_FULL_ROWS; y++) {
      const occupied = [];
      board[y].forEach((cell, x) => { if (cell) occupied.push({ x, y }); });
      if (!occupied.length) continue;
      if (rows < SWEEP_FULL_ROWS || occupied.length <= COLS / 2) {
        hits.push(...occupied);
      } else {
        // 原式从左端起隔格；镜像从最右实格起数，空列不占序号。
        const first = direction === 'ltr' ? (occupied.length - 1) % 2 : 0;
        for (let i = first; i < occupied.length; i += 2) hits.push(occupied[i]);
      }
      rows++;
    }
    return hits;
  }

  function chooseRakeRightColumn(board, roll = Math.random()) {
    // 行号越小，堆顶越高。列中的空洞不改变堆顶高度。
    const tops = Array.from({ length: COLS }, (_, x) => {
      const y = board.findIndex(row => row[x]);
      return y < 0 ? ROWS : y;
    });
    const top = Math.min(...tops);
    if (top === ROWS) return -1;
    const peaks = tops.flatMap((y, x) => y === top ? [x] : []);
    // 每个并列峰分两个等宽签位，先等概率选峰，左右邻列同高时再用签位区分。
    const slot = Math.floor(roll * peaks.length * 2);
    const peak = peaks[Math.floor(slot / 2)];
    const leftTop = tops[peak - 1] ?? Infinity;
    const rightTop = tops[peak + 1] ?? Infinity;
    if (leftTop === rightTop) return peak + slot % 2;
    return rightTop < leftTop ? peak + 1 : peak;
  }

  function rakeTargets(board, rightColumn = chooseRakeRightColumn(board)) {
    const hits = [];
    const leftColumn = Math.max(0, rightColumn - 1);
    for (let y = 0; y < ROWS; y++) {
      for (let x = leftColumn; x <= rightColumn; x++) {
        if (board[y][x]) hits.push({ x, y });
      }
    }
    return hits;
  }

  // 出现节奏：递增概率 + 硬保底，避免"有时连出、有时很久不出"。
  // 连续没出 f 块时，下一块出的概率 = f × base；base 按"当前目标总概率"动态校准，
  // 使长期出现率始终等于目标（总概率随等级变化）。出了就从头累积，f >= PITY 必出。
  const PW_PITY = 30;    // 硬保底：连续 30 块没出，第 30 块必出

  // PRD 期望间隔公式二分求 base，按目标概率缓存（等级不变时零重复计算）
  const pwBaseCache = new Map();
  function pwBaseFor(target) {
    const key = target.toFixed(6);
    if (pwBaseCache.has(key)) return pwBaseCache.get(key);
    const rateOf = (base) => {
      let E = 0, surv = 1;
      for (let k = 0; k < PW_PITY; k++) { E += surv; surv *= 1 - Math.min(1, (k + 1) * base); }
      return 1 / E;
    };
    let lo = 0, hi = 1;
    for (let i = 0; i < 60; i++) {
      const m = (lo + hi) / 2;
      if (rateOf(m) < target) lo = m; else hi = m;
    }
    const base = (lo + hi) / 2;
    pwBaseCache.set(key, base);
    return base;
  }
  // rowDelta 是道具触发时对棋盘行数的影响，同一批次直接求和。
  const PW_STYLE = {
    crown: { color: '#ffe89b', glow: '#ffc84a', rowDelta: 0, pairKind: 'sweep' },
    armor: { color: '#ffe89b', glow: '#ffc84a', rowDelta: 0, pairKind: 'sweep' },
    rake: { color: '#ffe89b', glow: '#ffc84a', rowDelta: 0, pairKind: 'bajie' },
    helm: { color: '#ffe89b', glow: '#ffc84a', rowDelta: 0, pairKind: 'bajie' },
    up: { text: '', color: '#4ade80', glow: '#22c55e', rowDelta: 0 },
    m1: { text: '-1', color: '#ffffff', glow: '#facc15', rowDelta: -1 },
    m2: { text: '-2', color: '#dcfce7', glow: '#86efac', rowDelta: -2 },
    m3: { text: '-3', color: '#bbf7d0', glow: '#4ade80', rowDelta: -3 },
    m4: { text: '-4', color: '#86efac', glow: '#22c55e', rowDelta: -4 },
    bomb: { text: '', color: '#a3e635', glow: '#a3e635', rowDelta: 0 },
    fill: { text: '', color: '#fffaf0', glow: '#ffe9b0', rowDelta: 0 },
    p1: { text: '+1', color: '#ffffff', glow: '#ff6b6b', rowDelta: 1 },
    p2: { text: '+2', color: '#ffffff', glow: '#ef4444', rowDelta: 2 }
  };

  function powerupPool(rows, level) {
    const avail = PW_KINDS.filter((k) => (k === 'm3' ? rows >= 3 : k === 'm4' ? rows >= 4 : true));
    const fixed = avail.reduce((sum, k) => sum + (PW_RATE[k] ?? 0), 0);
    // 单块只抽一个道具。极高等级时，减速最多使用固定道具以外的剩余概率。
    const up = Math.min(pwUpRate(level), 1 - fixed);
    return { up, avail, total: up + fixed };
  }

  function drawPowerup(type, { up, avail, total }, random) {
    let r = random() * total;
    let kind = avail[0];
    for (const k of avail) {
      const rate = k === 'up' ? up : PW_RATE[k];
      if (r < rate) { kind = k; break; }
      r -= rate;
    }
    const shape = PIECES[type][0];
    const cells = [];
    shape.forEach((row, y) => row.forEach((v, x) => { if (v) cells.push([y, x]); }));
    const [sy, sx] = cells[Math.floor(random() * cells.length)];
    if (isPairPowerup(kind)) {
      const neighbors = cells.filter(([y, x]) => Math.abs(y - sy) + Math.abs(x - sx) === 1);
      const [y, x] = neighbors[Math.floor(random() * neighbors.length)];
      return { kind, sy, sx, other: { sy: y, sx: x } };
    }
    return { sy, sx, kind };
  }

  // 队列提前三块生成，按预计行数判数量上限和 −3/−4 的解锁门槛。
  function rollPowerup(type, board, level, streak, random = Math.random) {
    const st = boardStats(board);
    const rows = st.rows + PREVIEW_COUNT;
    if (atPowerupLimit(rows, st.pws)) { streak.attempt += 1; return null; }
    const pool = powerupPool(rows, level);
    const base = pwBaseFor(pool.total);
    const p = streak.attempt >= PW_PITY ? 1 : Math.min(1, streak.attempt * base);
    if (random() >= p) {
      streak.attempt += 1;
      return null;
    }
    streak.attempt = 1;
    return drawPowerup(type, pool, random);
  }

  // 替换名额已经确定，只抽道具种类与形状内的格子，不推进普通生成保底。
  function forcedPowerup(type, board, level, random = Math.random) {
    const rows = boardStats(board).rows + PREVIEW_COUNT;
    return drawPowerup(type, powerupPool(rows, level), random);
  }

  // 形状内坐标随旋转态换算（顺时针 90°：(r,c) → (c, N-1-r)），道具因此跟着格子一起转
  function pwPos(type, rot, p) {
    const N = PIECES[type][0].length;
    let r = p.sy, c = p.sx;
    for (let i = 0; i < rot; i++) { const nr = c, nc = N - 1 - r; r = nr; c = nc; }
    return [r, c];
  }

  function powerupMarks(type, rot, pw) {
    if (!pw) return [];
    const mark = (pos, kind) => {
      const [y, x] = pwPos(type, rot, pos);
      return { y, x, kind };
    };
    if (!isPairPowerup(pw.kind)) return [mark(pw, pw.kind)];
    const [first, second] = PAIR_MARKS[pw.kind];
    return [mark(pw, first), mark(pw.other, second)];
  }

  function pieceCells(pc) {
    const shape = PIECES[pc.type][pc.rot];
    const marks = powerupMarks(pc.type, pc.rot, pc.pw);
    const out = [];
    for (let y = 0; y < shape.length; y++) {
      for (let x = 0; x < shape[y].length; x++) {
        if (!shape[y][x]) continue;
        const by = pc.y + y;
        if (by < 0) continue;
        out.push({ x: pc.x + x, y: by, c: COLORS[pc.type], pw: marks.find(m => m.y === y && m.x === x)?.kind });
      }
    }
    return out;
  }

  function collides(board, p, dx, dy, rot = p.rot) {
    const shape = PIECES[p.type][rot];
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

  // 把一群格子按四邻接切成互不相连的簇
  function splitClusters(cells) {
    const left = cells.slice();
    const used = new Set();
    const clusters = [];
    for (let i = 0; i < left.length; i++) {
      if (used.has(i)) continue;
      const stack = [i];
      used.add(i);
      const cl = [];
      while (stack.length) {
        const k = stack.pop();
        const c = left[k];
        cl.push(c);
        for (let j = 0; j < left.length; j++) {
          if (used.has(j)) continue;
          const o = left[j];
          if (Math.abs(o.x - c.x) + Math.abs(o.y - c.y) === 1) {
            used.add(j);
            stack.push(j);
          }
        }
      }
      clusters.push(cl);
    }
    return clusters;
  }

  function settleStructure(startCells, b) {
    const final = [];
    if (!startCells.length) return { cells: final, breaks: 0, hold: 0, loose: 0, moved: 0, stages: [] };

    // 先把待判定格子放进棋盘：保证"脚下是自己"的竖向判定能在 b 上查到自身。
    // 否则上层格子会被误判成悬空，下坠后和 hold 格重叠（幽灵只显示 3 格的根因）。
    // 幂等：真实锁定若已预先放置，这里不会重复覆盖。
    startCells.forEach((c) => {
      if (b[c.y] && !b[c.y][c.x]) b[c.y][c.x] = { c: c.c, oy: 0, ov: 0, pw: c.pw };
    });

    const canDrop = (cl, dy) => {
      for (let i = 0; i < cl.length; i++) {
        const ny = cl[i].y + dy;
        if (ny >= ROWS) return false;
        if (b[ny][cl[i].x]) return false;
      }
      return true;
    };

    // 待判定的组；断下来的簇会被丢回去再判一次（整簇下坠，不散开）
    let pending = [startCells.map((c) => ({ x: c.x, y: c.y, c: c.c, from: c.from, pw: c.pw }))];
    let breaks = 0;
    let holdShown = 0;
    let looseShown = 0;
    let guard = 0;
    const stages = []; // 每一级断裂下落的格子：[{x, fromY, toY, c}]，供分阶段动画使用

    while (pending.length && guard++ < 24) {
      const nextGroups = [];
      let stageArr = null; // 本轮（同一级）新断裂的格子
      pending.forEach((group) => {
        const ownCells = new Set(group.map((cell) => cell.y * COLS + cell.x));

        const hold = [];
        const loose = [];
        const stableKeys = new Set();
        // 从下往上判：压在"已经稳住的格子"上才算撑住，压在悬空格上不算
        group
          .slice()
          .sort((a, c) => c.y - a.y || a.x - c.x)
          .forEach((c) => {
            const belowY = c.y + 1;
            let ok = false;
            if (belowY >= ROWS) {
              ok = true;
            } else if (b[belowY][c.x]) {
              const bk = belowY * COLS + c.x;
              ok = ownCells.has(bk) ? stableKeys.has(bk) : true;
            }
            if (ok) {
              stableKeys.add(c.y * COLS + c.x);
              hold.push(c);
            } else {
              loose.push(c);
            }
          });

        if (guard === 1) {
          holdShown = hold.length;
          looseShown = loose.length;
        }

        const chunks = splitClusters(loose).filter((cl) => cl.length > hold.length);
        if (!chunks.length) {
          group.forEach((c) => final.push(c));
          return;
        }

        const fallKeys = new Set();
        chunks.forEach((cl) => cl.forEach((c) => fallKeys.add(c.y * COLS + c.x)));
        group.forEach((c) => {
          if (!fallKeys.has(c.y * COLS + c.x)) final.push(c);
        });

        // 低的簇先落
        chunks
          .slice()
          .sort((a, c) => Math.max(...c.map((v) => v.y)) - Math.max(...a.map((v) => v.y)))
          .forEach((cl) => {
            cl.forEach((c) => {
              if (b[c.y] && b[c.y][c.x]) b[c.y][c.x] = null;
            });
            let dy = 0;
            while (canDrop(cl, dy + 1)) dy += 1;
            const placed = cl.map((c) => {
              const ny = c.y + dy;
              b[ny][c.x] = { c: c.c, oy: 0, ov: 0, pw: c.pw };
              return { x: c.x, y: ny, c: c.c, from: c.from !== undefined ? c.from : c.y, pw: c.pw };
            });
            if (dy > 0) {
              breaks += 1;
              if (!stageArr) { stageArr = []; stages.push(stageArr); }
              cl.forEach((c) => stageArr.push({ x: c.x, fromY: c.y, toY: c.y + dy, c: c.c }));
              nextGroups.push(placed); // 只有真落下去的才重新判
            } else {
              placed.forEach((c) => final.push(c)); // 落不动，就地结束
            }
          });
      });
      pending = nextGroups;
    }

    // 兜底：万一循环打满还没收敛
    pending.forEach((g) => g.forEach((c) => final.push(c)));

    return {
      cells: final,
      breaks,
      hold: holdShown,
      loose: looseShown,
      moved: breaks,
      stages
    };
  }

  // 队列生成按预计行数判断，幽灵和锁定则用落地前的实际棋盘。
  function landingCells(board, piece, dryLocks = 0) {
    if (piece.pw && dryLocks < REPLACE_AFTER) {
      const { rows, pws } = boardStats(board);
      if (atPowerupLimit(rows, pws)) return pieceCells({ ...piece, pw: null });
    }
    const cells = pieceCells(piece);
    if (isPairPowerup(piece.pw?.kind) && cells.filter(c => c.pw).length !== 2) {
      for (const c of cells) c.pw = undefined;
    }
    return cells;
  }

  // 幽灵与落盘共用坍塌判定，预测时只修改棋盘副本。
  function ghostCells(board, piece, dryLocks = 0) {
    let distance = 0;
    while (!collides(board, piece, 0, distance + 1)) distance++;
    const landed = landingCells(board, { ...piece, y: piece.y + distance }, dryLocks);
    const copy = board.map(row => row.slice());
    return settleStructure(landed, copy).cells;
  }

  // 以 (bx,by) 为中心的 3×3 内所有存在的格子（含自身），按棋盘边界裁剪
  function bombArea(bx, by, b) {
    const out = [];
    for (let dy = -1; dy <= 1; dy++) {
      const y = by + dy;
      if (y < 0 || y >= ROWS) continue;
      for (let dx = -1; dx <= 1; dx++) {
        const x = bx + dx;
        if (x < 0 || x >= COLS) continue;
        const cell = b[y][x];
        if (cell) out.push({ ...cell, x, y });
      }
    }
    return out;
  }

  // 在 row 行找离 x 最近的空格列；没有空格返回 -1
  function nearestEmpty(x, row, b) {
    let best = -1, bestD = 1e9;
    for (let cx = 0; cx < COLS; cx++) {
      if (b[row][cx]) continue;
      const d = Math.abs(cx - x);
      if (d < bestD) { bestD = d; best = cx; }
    }
    return best;
  }

  return {
    COLS, ROWS, PREVIEW_COUNT, REPLACE_AFTER, COLORS, PIECES, KICKS, CLEAR_TIME, FILL_COLOR, PW_STYLE,
    emptyBoard, boardStats, pwUpRate, pwBaseFor, rollPowerup, forcedPowerup, replacementDue, replaceLowestPowerup, pwPos, pieceCells,
    collides, landingCells, settleStructure, ghostCells, bombArea, nearestEmpty,
    isRegalia, isPairPowerup, powerupMarks, retirePair, sweepTargets, rakeTargets, chooseRakeRightColumn, SWEEP_MAX_CELLS, SWEEP_TIME
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = JellyRules;
