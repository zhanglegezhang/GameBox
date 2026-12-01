const { loadGame, seededRandom, rules } = require('./jelly-test');
Math.random = seededRandom(20261130);
let lastScoreMessage;
const G = loadGame(undefined, message => {
  if (message.type === 'score') lastScoreMessage = message;
});
const { PIECES } = G;
const mk = G.emptyBoard;
const put = (b, y, x, c, pw) => { b[y][x] = { c, oy: 0, ov: 0, pw }; };
// 驱动补充链跑完：每步先把 born 归零（模拟动画播完），再推进状态机
const runFill = () => {
  let guard = 0;
  while ((G.fillActive || G.fillPending) && guard++ < 100) {
    for (let y = 0; y < G.ROWS; y++) for (let x = 0; x < G.COLS; x++) {
      const c = G.board[y][x];
      if (c && c.born > 0) { c.born = 0; c.oy = 0; }
    }
    if (G.fillActive) G.fillActive.t = 0;
    G.stepFillChain(1);
  }
};
// rollPowerup 依赖棋盘状态：-3/-4 解锁、早期道具上限。生成类测试统一放在"10 行无道具"环境
const setRollBoard = (rows, pws) => {
  const b = mk();
  for (let y = G.ROWS - rows; y < G.ROWS; y++) for (let x = 0; x < G.COLS; x++) put(b, y, x, 'Y');
  for (let i = 0; i < pws; i++) b[23][i].pw = 'm1';
  G.board = b;
};

let pass = 0, fail = 0;
const check = (name, ok, info) => { (ok ? pass++ : fail++); console.log((ok ? '  PASS ' : '  FAIL ') + name + (info !== undefined ? '  ' + info : '')); };
check('正式代码棋盘为 12 列 × 24 行', G.COLS === 12 && G.ROWS === 24);
check('首局队列有 3 块', G.previewCount === 3);
G.restart();
check('重开队列有 3 块', G.previewCount === 3);

// T1 旋转跟随：rot0 的任一格，换算到每个旋转态都落在该形状的非零格上
console.log('[T1] 道具坐标随旋转换算');
let bad = 0, total = 0;
for (const type of Object.keys(PIECES)) {
  const s0 = PIECES[type][0];
  for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) {
    if (!s0[r] || !s0[r][c]) continue;
    for (let rot = 0; rot < 4; rot++) {
      total++;
      const [y, x] = G.pwPos(type, rot, { sy: r, sx: c });
      if (!PIECES[type][rot][y] || PIECES[type][rot][y][x] !== 1) bad++;
    }
  }
}
check('全部形状×旋转 映射落在非零格', bad === 0, `${total - bad}/${total}`);

// T2 生成：位置合法 + 每种道具的出现概率贴近设定值（在等级 6 下测，up = 6/1.5 = 4%）
console.log('[T2] 道具生成（等级 6）');
G.level = 6; setRollBoard(10, 0);
const N = 400000, TOTAL_LV6 = 0.223;
const TARGET = { up: 0.04, m1: 0.015, m2: 0.008, m3: 0.004, m4: 0.002, bomb: 0.015, fill: 0.015, p1: 0.015, p2: 0.008, bajie: 0.10, sweep: 0.001 };
let withPw = 0, illegal = 0; const kinds = { up: 0, m1: 0, m2: 0, m3: 0, m4: 0, bomb: 0, fill: 0, p1: 0, p2: 0 };
for (let i = 0; i < N; i++) {
  const type = 'IJLOSTZ'[i % 7];
  const pw = G.rollPowerup(type);
  if (!pw) continue;
  withPw++;
  kinds[pw.kind] = (kinds[pw.kind] || 0) + 1;
  if (PIECES[type][0][pw.sy][pw.sx] !== 1) illegal++;
}
check('位置都在方块格子上', illegal === 0);
check('等级6总概率约 22.3%', Math.abs(withPw / N - TOTAL_LV6) < 0.001, (withPw / N * 100).toFixed(3) + '%');
for (const k of Object.keys(TARGET)) {
  const p = kinds[k] / N, tgt = TARGET[k];
  check(`${k} 概率约 ${tgt * 100}%`, Math.abs(p - tgt) < tgt * 0.12, `${(p * 100).toFixed(3)}%  (${kinds[k]} 次)`);
}

// 等距抽样覆盖 6 级完整道具池，验证满额替换也按同样权重选种类。
{
  const board = mk();
  for (let x = 0; x < 3; x++) put(board, 23, x, 'Y', 'm1');
  const picks = { m4: 0, sweep: 0, bajie: 0 };
  for (let i = 0; i < 2230; i++) {
    const { kind } = rules.forcedPowerup('T', board, 6, () => (i + 0.5) / 2230);
    if (Object.hasOwn(picks, kind)) picks[kind]++;
  }
  check('满额替换池中横扫千军的权重是 −4 的一半', picks.m4 === 20 && picks.sweep === 10);
  check('八戒与悟空的替换权重为 100 比 1', picks.bajie === 1000 && picks.sweep === 10);
  const high = { bajie: 0, sweep: 0 };
  for (let i=0; i<10000; i++) {
    const {kind} = rules.forcedPowerup('T',board,150,() => (i+.5)/10000);
    if (Object.hasOwn(high,kind)) high[kind]++;
  }
  check('极高等级仍为八戒和悟空保留各自的基础概率',high.bajie === 1000 && high.sweep === 10);
  check('高等级递增步长可以覆盖全概率区间',G.pwBaseFor(.98) > .97);
}

// T2a 减速概率随等级变化：等级 n → n/1.5 %
console.log('[T2a] 减速概率随等级变化');
for (const lv of [1, 2, 4, 6, 8, 12]) {
  G.level = lv; G.pwFails = 1;
  const M = 300000;
  let hits = 0;
  for (let i = 0; i < M; i++) {
    const pw = G.rollPowerup('T');
    if (pw && pw.kind === 'up') hits++;
  }
  const expect = Math.max(1, lv) / 150;
  check(`等级 ${lv} → up 约 ${(expect * 100).toFixed(1)}%`, Math.abs(hits / M - expect) < expect * 0.14, `${(hits / M * 100).toFixed(3)}%`);
}
G.level = 6; G.pwFails = 1;

// T2c 递增概率：同样的随机数，连续没出之后会更容易出
console.log('[T2c] 递增概率');
{
  const realRandom = Math.random;
  G.pwFails = 1;
  const r = 1.5 * G.pwBaseFor(TOTAL_LV6); // 介于"1 倍步长"和"2 倍步长"之间
  Math.random = () => r;
  const first = G.rollPowerup('T');
  const second = G.rollPowerup('T');
  Math.random = realRandom;
  check('第 1 次（概率 = 1×步长）：不出', first === null);
  check('第 2 次（概率 = 2×步长）：同一个随机数就出了', second !== null);
  check('出过之后计数归 1', G.pwFails === 1);
}

// T2d 硬保底：连续 29 块没出，第 30 块必出
console.log('[T2d] 30 块硬保底');
{
  // 名额用满时递增计数继续积累，第 30 块恢复名额后用极端随机数检验保底。
  const streak = { attempt: 1 };
  const capped = mk();
  for (let x = 0; x < 3; x++) put(capped, 23, x, 'Y', 'm1');
  const roll = board => rules.rollPowerup('T', board, 1, streak, () => 0.999999);
  const run = [];
  for (let i = 0; i < 29; i++) run.push(roll(capped));
  const forced = roll(G.board);
  check('前 29 块都没出', run.every((x) => x === null));
  check('第 30 块必出，且能选出种类', forced !== null && typeof forced.kind === 'string' && PIECES.T[0][forced.sy][forced.sx] === 1, forced && forced.kind);
  check('保底后计数归 1', streak.attempt === 1);
}

// T2e 长期：概率不变，且连续不出有上限
console.log('[T2e] 长期节奏');
{
  G.pwFails = 1;
  const total = 600000;
  let hits = 0, run = 0, maxRun = 0;
  for (let i = 0; i < total; i++) {
    if (G.rollPowerup('T')) { hits++; maxRun = Math.max(maxRun, run); run = 0; } else run++;
  }
  check('长期概率约 22.3%（等级6）', Math.abs(hits / total - TOTAL_LV6) < 0.001, (hits / total * 100).toFixed(3) + '%');
  check('连续不出的最长纪录 <= 29 块', maxRun <= 29, '最长 ' + maxRun + ' 块');
}

// T3 断裂下坠时道具跟着走、不丢不复制
console.log('[T3] 断裂时道具不丢');
G.board = mk(); put(G.board, 19, 5, 'Y');
const cells = [2, 3, 4, 5].map((x, i) => ({ x, y: 10, c: 'C', pw: i === 0 ? 'm2' : undefined }));
cells.forEach((c) => put(G.board, c.y, c.x, c.c, c.pw));
const res = G.settleStructure(cells.map((c) => ({ ...c })), G.board);
const pwCells = [];
G.board.forEach((row, y) => row.forEach((cl, x) => { if (cl && cl.pw) pwCells.push(x + ',' + y + ':' + cl.pw); }));
const expect = res.cells.filter((c) => c.pw).map((c) => c.x + ',' + c.y + ':' + c.pw);
check('棋盘上恰 1 个道具格', pwCells.length === 1, JSON.stringify(pwCells));
check('位置与下坠结果一致', JSON.stringify(pwCells) === JSON.stringify(expect), JSON.stringify(expect));

// 已排队的道具在实际落盘时仍受早期上限限制，断裂移动不可把它放回。
G.board = mk();
for (const x of [7, 8, 9]) put(G.board, 23, x, 'A', 'm1');
put(G.board, 21, 5, 'B');
G.piece = { type: 'I', rot: 0, x: 2, y: 0, pw: { sy: 1, sx: 0, kind: 'p2' } };
const beforeGhost = JSON.stringify(G.board);
const preview = rules.ghostCells(G.board, G.piece);
const predicted = preview.map(cell => [cell.x, cell.y]).sort();
check('达到三道具上限时幽灵只显示普通格，手中道具仍保留',
  preview.length === 4 && preview.every(cell => !cell.pw) && G.piece.pw.kind === 'p2');
check('幽灵预测断裂时保持真实棋盘完整', JSON.stringify(G.board) === beforeGhost);
G.hardDrop();
const landedPowerups = G.board.flat().filter(cell => cell && cell.pw);
check('锁定时裁掉的第 4 个道具在断裂后也不再出现', landedPowerups.length === 3 && landedPowerups.every(cell => cell.pw === 'm1'));
const locked = G.board.flatMap((row, y) => row.flatMap((cell, x) => cell?.c === rules.COLORS.I ? [[x, y]] : [])).sort();
const expectedLanding = [[2, 23], [3, 23], [4, 23], [5, 20]];
check('坍塌幽灵、实际锁定与单点支撑的已知落点一致',
  JSON.stringify(predicted) === JSON.stringify(expectedLanding) && JSON.stringify(locked) === JSON.stringify(expectedLanding));

{
  const game = loadGame();
  const press = key => game.keyDownHandler({ key, preventDefault() {} });
  const marked = () => rules.ghostCells(game.board, game.piece).filter(cell => cell.pw);
  game.countdown = 0;
  game.piece = { type: 'I', rot: 0, x: 2, y: 0, pw: { sy: 1, sx: 0, kind: 'm2' } };
  put(game.board, 21, 5, 'B');
  const [fractured] = marked();
  check('断裂时道具幽灵跟随落下的格子', fractured?.pw === 'm2' && fractured.x === 2 && fractured.y === 23);
  press('x');
  const [rotated] = marked();
  check('顺时针旋转后幽灵道具位于竖条顶格', game.piece.rot === 1 && rotated?.pw === 'm2' && rotated.x === 4 && rotated.y === 20);
  press('c');
  game.piece = { type: 'O', rot: 0, x: 8, y: 0 };
  game.hardDrop();
  press('c');
  const returned = marked();
  check('换回暂存方块后显示原道具且仅标记一格',
    game.piece.type === 'I' && returned.length === 1 && returned[0].pw === 'm2');
  game.hardDrop();
  check('暂存换回后的幽灵道具坐标与实际硬降一致', game.board[returned[0].y][returned[0].x]?.pw === 'm2');
}

{
  const board = mk();
  for (let y = 14; y < 24; y++) put(board, y, 11, 'A', y < 17 ? 'm1' : undefined);
  const bomb = { type: 'I', rot: 0, x: 2, y: 0, pw: { sy: 1, sx: 0, kind: 'bomb' } };
  const target = rules.ghostCells(board, bomb).filter(cell => cell.pw);
  check('达到十行后第四个道具在其触发位置显示幽灵', target.length === 1 && target[0].pw === 'bomb' && target[0].x === 2 && target[0].y === 23);
}

// T4 removeRows 映射 + 动画队列行号修正
console.log('[T4] 消行映射');
G.board = mk(); put(G.board, 21, 3, 'A'); put(G.board, 5, 4, 'B');
G.st = [{ x: 3, y: 21, c: 'A', startOy: -2, endOy: 0 }]; G.fs = [[{ x: 4, y: 5, c: 'B', startOy: -1, endOy: 0 }]];
const map = G.removeRows([22, 23]);
check('原 21 行 → 新 23 行', map[21] === 23 && G.board[23][3] && G.board[23][3].c === 'A');
check('顶部补了 2 个空行', G.board[0].every((c) => !c) && G.board[1].every((c) => !c));
check('当前级行号已修正', G.st[0].y === 23, G.st[0].y);
check('后续级行号已修正', G.fs[0][0].y === 7, G.fs[0][0].y);
const map2 = G.removeRows([23]);
check('动画格子所在行被消 → 标为 -1', G.st[0].y === -1 && map2[23] === -1);

// T5 道具效果：-2 从底往上跳过带道具的行
console.log('[T5] 道具效果：跳过含道具的行');
G.board = mk(); G.lines = 0; G.level = 1; G.score = 0; G.labels.length = 0;
put(G.board, 19, 0, 'g'); put(G.board, 20, 4, 'h'); put(G.board, 21, 1, 'g', 'm1'); put(G.board, 22, 2, 'g'); put(G.board, 23, 3, 'g', 'm4');
G.applyPowerups([{ kind: 'm2' }]);
check('-2 消掉 2 行（第 22、20 行）', G.lines === 2, 'lines=' + G.lines);
check('最底行带道具 → 保留且不触发', G.board[23][3] && G.board[23][3].pw === 'm4');
check('原第 22 行（无道具）被消', !G.board[22][2] && !G.board[23][2]);
check('原第 20 行（无道具）被消', ![19, 20, 21, 22, 23].some((y) => G.board[y][4]));
check('原第 21 行带道具 → 保留，下移 1 行到 22', G.board[22][1] && G.board[22][1].pw === 'm1');
check('原第 19 行 → 21', G.board[21][0] && G.board[21][0].c === 'g');
check('只触发一次，没有连锁', G.labels.filter((l) => l.text.indexOf('再消') > 0).length === 1);
check('计分按 2 行 = 300', G.score === 300, 'score=' + G.score);

// T5b 可消的行不够时：空行不算，能消多少消多少
console.log('[T5b] 可消的行不够');
G.board = mk(); G.lines = 0; G.score = 0; G.labels.length = 0;
put(G.board, 22, 0, 'a'); put(G.board, 23, 1, 'b', 'm1');
G.applyPowerups([{ kind: 'm4' }]);
check('-4 只有 1 行可消（其余是空行）→ 只消 1 行', G.lines === 1, 'lines=' + G.lines);
check('带道具的底行保留', G.board[23][1] && G.board[23][1].pw === 'm1');
check('计分按实际 1 行 = 100', G.score === 100);
check('飘字说明可消行不足', G.labels[0].text.indexOf('不足') > 0, G.labels[0].text);

// T6 减速：等级计算
console.log('[T6] 减速道具');
G.lines = 25; G.level = 3; G.levelDrop = 0;
G.applyPowerups([{ kind: 'up' }]); check('3 级 → 2 级', G.level === 2, 'level=' + G.level);
G.applyPowerups([{ kind: 'up' }]); check('2 级 → 1 级', G.level === 1);
G.applyPowerups([{ kind: 'up' }]); check('已是最低仍为 1 级', G.level === 1, 'levelDrop=' + G.levelDrop);

check('重力确实变慢', G.gravityMs() === 760);

// T7 resolveClear 全流程：满行里带 -3
console.log('[T7] 消行触发道具');
G.board = mk(); G.lines = 0; G.level = 1; G.score = 0; G.labels.length = 0; G.st = null; G.fs = [];
for (let x = 0; x < G.COLS; x++) put(G.board, 23, x, 'r', x === 4 ? 'm3' : undefined);
for (let x = 0; x < 4; x++) { put(G.board, 20, x, 'a'); put(G.board, 21, x, 'b'); put(G.board, 22, x, 'c'); put(G.board, 19, x, 'd'); }
const keys = new Set(); for (let x = 0; x < G.COLS; x++) keys.add(23 * G.COLS + x);
G.clearing = { rows: [23], cells: keys, sticky: new Set(), t: 0 };
G.resolveClear();
check('满行 1 行 + 道具 3 行 = 4 行', G.lines === 4, 'lines=' + G.lines);
check('计分 = 100 + 700', G.score === 800, 'score=' + G.score);
check('原 19 行下移 4 行到 23', G.board[23][0] && G.board[23][0].c === 'd');
check('底部 3 行为空', !G.board[20][0] && !G.board[21][0] && !G.board[22][0]);

// T8 断裂动画进行中发生消行，不会卡死
console.log('[T8] 断裂动画途中消行');
G.board = mk(); put(G.board, 19, 5, 'Y');
const c8 = [2, 3, 4, 5].map((x) => ({ x, y: 10, c: 'C' }));
c8.forEach((c) => put(G.board, c.y, c.x, c.c));
const r8 = G.settleStructure(c8.map((c) => ({ ...c })), G.board);
r8.cells.forEach((c) => Object.assign(G.board[c.y][c.x], { oy: 0, ov: 0, fall: false, parked: false, targetOy: 0 }));
const st8 = G.buildFallStages(r8.stages);
G.fs = st8.slice(1); G.st = st8[0];
G.st.forEach((s) => Object.assign(G.board[s.y][s.x], { oy: s.startOy, targetOy: s.endOy, fall: true }));
for (let i = 0; i < 30; i++) { G.updateJelly(16); G.advanceFall(); }
const before = G.st ? G.st.length : 0;
// 让第 2 行(逻辑行 23)被消掉——动画中格子的最终位置所在行
G.board[23].forEach((c, x) => { if (c) G.board[23][x] = null; });
const p0 = G.particles.length;
G.removeRows([23]);
for (let i = 0; i < 500; i++) { G.updateJelly(16); G.advanceFall(); }
let stuck = 0, live = 0;
G.board.forEach((row) => row.forEach((cl) => { if (!cl) return; live++; if (cl.fall || cl.parked || cl.oy !== 0) stuck++; }));
check('消行时仍在第 1 级动画中（4 格都在落）', before === 4, 'curStage=' + before);
check('消行后无格子卡在半空', stuck === 0, `卡住 ${stuck}/${live}`);
check('动画队列已清空', G.st === null && G.fs.length === 0);
const dust = G.particles.length - p0;
check('只给真实落地的 1 格播了 1 次落地反馈，没有空打击', dust === 14 + 1 * 4, '碎屑 ' + dust + '（期望 18）');

// T9 全形状随机：道具数量守恒
console.log('[T9] 全形状随机守恒');
let lost = 0;
for (const type of Object.keys(PIECES)) for (let rot = 0; rot < 4; rot++) for (let i = 0; i < 1500; i++) {
  const b = mk();
  for (let y = 12; y < G.ROWS; y++) for (let x = 0; x < G.COLS; x++) if (Math.random() < 0.45) put(b, y, x, 'X');
  const s0 = PIECES[type][rot];
  let gy = 0;
  const hit = (yy) => { for (let y = 0; y < s0.length; y++) for (let x = 0; x < s0[y].length; x++) { if (!s0[y][x]) continue; const by = yy + y, bx = 3 + x; if (by >= G.ROWS || (by >= 0 && b[by][bx])) return true; } return false; };
  while (!hit(gy + 1)) gy++;
  const baseCells = PIECES[type][0].flatMap((row, sy) => row.flatMap((occupied, sx) => occupied ? [{ sy, sx }] : []));
  const pw = { ...baseCells[i % baseCells.length], kind: 'm1' };
  const landed = G.pieceCells({ type, rot, x: 3, y: gy, pw });
  const marked = landed.filter((c) => c.pw).length;
  if (marked !== 1) lost++;
  G.board = b;
  const r = G.settleStructure(landed.map((c) => ({ ...c })), b);
  let n = 0; b.forEach((row) => row.forEach((cl) => { if (cl && cl.pw) n++; }));
  if (n !== 1 || r.cells.length !== 4) lost++;
}
check('42000 局道具数量始终为 1', lost === 0, '异常 ' + lost);

// T10 炸弹：3×3 范围（含边界裁剪）
console.log('[T10] 炸弹 3×3 范围');
{
  const b = mk();
  for (let y = 21; y <= 23; y++) for (let x = 3; x <= 5; x++) put(b, y, x, 'X');
  const area = G.bombArea(4, 22, b);
  check('中心 3×3 命中 9 格', area.length === 9, '实际 ' + area.length);
  const b2 = mk();
  for (let y = 22; y <= 23; y++) for (let x = 0; x <= 1; x++) put(b2, y, x, 'X');
  check('边角裁剪不越界', G.bombArea(0, 23, b2).length === 4, '角上 ' + G.bombArea(0, 23, b2).length);
  check('空棋盘范围为空', G.bombArea(5, 5, mk()).length === 0);
}

// T11 炸弹引爆：清 3×3 + 该列重力下坠 + 冲击波粒子
console.log('[T11] 炸弹引爆');
{
  const b = mk();
  // x=4 列堆 4 格，炸弹在 y=22；周围 x=3,5 的 y=21..23 也填格
  for (let y = 20; y <= 23; y++) put(b, y, 4, y === 22 ? 'B' : 'A', y === 22 ? 'bomb' : undefined);
  for (let y = 21; y <= 23; y++) { put(b, y, 3, 'C'); put(b, y, 5, 'D'); }
  put(b, 23, 8, 'K'); // 远处一格，不应被波及
  G.particles.length = 0; G.rings.length = 0;
  const r = G.detonateBombs(b);
  check('找到 1 个炸弹', r.bombs.length === 1);
  check('炸掉自身+周围共 9 格', r.destroyed.length === 9, '实际 ' + r.destroyed.length);
  check('远处格子保留', !!b[23][8] && b[23][8].c === 'K');
  // x=4 列原本 y=20,21 在爆炸区外，重力下坠后应压到底部 y=22,23（炸弹格 y=22 被清，y=23 被清）
  const col4 = [];
  for (let y = 0; y < G.ROWS; y++) if (b[y][4]) col4.push(y);
  check('x=4 列剩余 1 格重力压底到 23', col4.join(',') === '23', col4.join(','));
  check('炸弹已消失', !b.some((row) => row.some((c) => c && c.pw === 'bomb')));
  check('喷出爆炸粒子', G.particles.length >= 90, '粒子 ' + G.particles.length);
  check('产生冲击波环', G.rings.length >= 1, '环 ' + G.rings.length);
}

// T12 最近空格：优先选同列，其次最近的左右
console.log('[T12] 最近空格选择');
{
  const b = mk();
  for (let x = 0; x < G.COLS; x++) put(b, 23, x, 'X');
  b[23][7] = null; b[23][2] = null;
  check('离 x=6 最近的是 x=7', G.nearestEmpty(6, 23, b) === 7, '得到 ' + G.nearestEmpty(6, 23, b));
  check('离 x=0 最近的是 x=2', G.nearestEmpty(0, 23, b) === 2, '得到 ' + G.nearestEmpty(0, 23, b));
  const full = mk();
  for (let x = 0; x < G.COLS; x++) put(full, 23, x, 'X');
  check('满行无空格返回 -1', G.nearestEmpty(5, 23, full) === -1);
}

// T13 补充链：补到最近空格，没补满则变普通格
console.log('[T13] 补充链：未补满变普通格');
{
  G.board = mk(); G.lines = 0; G.score = 0; G.labels.length = 0;
  // 目标行 22 放 3 格（x=0,1,2），留多个空格 → 补 1 格后仍不满
  for (const x of [0, 1, 2]) put(G.board, 22, x, 'A');
  G.applyFillChain(4, 22);
  check('补充链启动后进入待播放', G.fillPending === 1 || !!G.fillActive);
  runFill();
  const added = G.board[22].map((c, x) => c ? x : -1).filter((x) => x >= 0);
  check('目标行补了 1 格（共 4 格）', added.length === 4, '格子 ' + added.join(','));
  check('补在离 x=4 最近的空格 x=4', !!G.board[22][4], 'x4=' + !!G.board[22][4]);
  check('未补满 → 变普通格（无 pw）', G.board[22][4] && !G.board[22][4].pw);
  check('未触发消行', G.lines === 0);
}

// T14 补充链：补满则该行消除 + 继续往下级联
console.log('[T14] 补充链：补满级联');
{
  G.board = mk(); G.lines = 0; G.score = 0; G.labels.length = 0;
  // 行 22 差 1 格补满（缺 x=11），补满后该行消除；行 23 也差 1 格（缺 x=11），应继续被补满并消除
  for (let x = 0; x < G.COLS - 1; x++) put(G.board, 22, x, 'A');
  for (let x = 0; x < G.COLS - 1; x++) put(G.board, 23, x, 'B');
  G.applyFillChain(G.COLS - 1, 22);
  runFill();
  check('级联消掉 2 行', G.lines === 2, 'lines=' + G.lines);
  check('计分按 2 次单行 = 200', G.score === 200, 'score=' + G.score);
  check('棋盘已清空', G.board.every((row) => row.every((c) => !c)));
  check('有补充连锁飘字', G.labels.some((l) => l.text.indexOf('补充连锁') >= 0));
}

// T15 炸弹/补充在断裂下坠中道具不丢（落地后位置改变也能正确引爆/补充）
console.log('[T15] 新道具随断裂移动');
for (const kind of ['bomb', 'fill']) {
  G.board = mk();
  put(G.board, 19, 5, 'Y'); // 单点支撑
  const cells = [2, 3, 4, 5].map((x, i) => ({ x, y: 10, c: 'C', pw: i === 0 ? kind : undefined }));
  cells.forEach((c) => put(G.board, c.y, c.x, c.c, c.pw));
  const r = G.settleStructure(cells.map((c) => ({ ...c })), G.board);
  let n = 0, pos = null;
  G.board.forEach((row, y) => row.forEach((cl, x) => { if (cl && cl.pw === kind) { n++; pos = [x, y]; } }));
  check(`${kind}：断裂后棋盘上仍有 1 个`, n === 1, '数量 ' + n + ' 位置 ' + JSON.stringify(pos));
  check(`${kind}：位置与 settle 结果一致`, JSON.stringify(pos) === JSON.stringify([r.cells.find((c) => c.pw).x, r.cells.find((c) => c.pw).y]));
}
// 炸弹跟随下坠后，detonateBombs 仍能在新位置引爆
{
  G.board = mk();
  put(G.board, 23, 3, 'A'); put(G.board, 23, 4, 'A'); put(G.board, 23, 5, 'A');
  G.board[22][4] = { c: 'B', oy: 0, ov: 0, pw: 'bomb' };
  const before = G.board[22][4];
  const r = G.detonateBombs(G.board);
  check('下坠后的炸弹被引爆', r.bombs.length === 1 && r.bombs[0].y === 22, JSON.stringify(r.bombs));
  check('爆炸清掉底行周边', !G.board[23][3] && !G.board[23][4] && !G.board[23][5]);
}

// T16 新增底部交错行（+1 / +2）
console.log('[T16] 新增底部交错行');
{
  G.board = mk(); G.labels.length = 0; G.particles.length = 0;
  put(G.board, 23, 3, 'K', 'm1'); // 带道具的格子，上移后道具必须保留
  put(G.board, 0, 7, 'TOP');      // 顶行格子会被顶出
  G.applyAddRows(1);
  const bottom = G.board[23].map((c, x) => c ? x : -1).filter((x) => x >= 0);
  check('+1：底行 6 格交错（0,2,4,6,8,10）', bottom.join(',') === '0,2,4,6,8,10', bottom.join(','));
  check('+1：原底行上移 1 行且道具保留', !!G.board[22][3] && G.board[22][3].pw === 'm1');
  check('+1：顶行被顶出', !G.board.some((row) => row.some((c) => c && c.c === 'TOP')));
  check('+1：有粒子反馈', G.particles.length > 0, '粒子 ' + G.particles.length);

  G.board = mk(); G.labels.length = 0;
  G.applyAddRows(2);
  const b0 = G.board[23].map((c, x) => c ? x : -1).filter((x) => x >= 0);
  const b1 = G.board[22].map((c, x) => c ? x : -1).filter((x) => x >= 0);
  check('+2：先加的一行（现第 22 行）从第 0 列起交错', b1.join(',') === '0,2,4,6,8,10', b1.join(','));
  check('+2：后加的一行（底行）从第 1 列起错开', b0.join(',') === '1,3,5,7,9,11', b0.join(','));
  const used = new Set(G.board[23].concat(G.board[22]).filter(Boolean).map((c) => c.c));
  check('+2：新行使用合法颜色值', used.size > 0 && [...used].every((c) => /^#[0-9a-f]{6}$/i.test(c)), [...used].join(','));
}

// T17 applyPowerups 触发 +1/+2
console.log('[T17] 消行触发新增行');
{
  G.board = mk(); G.labels.length = 0; G.particles.length = 0;
  G.applyPowerups([{ kind: 'p1' }]);
  const cnt = G.board[23].filter(Boolean).length;
  check('p1 触发后底行有 6 格', cnt === 6, '实际 ' + cnt);
  check('p1 有飘字反馈', G.labels.some((l) => l.text.indexOf('+1') >= 0));

  G.board = mk(); G.labels.length = 0;
  G.applyPowerups([{ kind: 'p2' }]);
  const c2 = G.board[22].filter(Boolean).length + G.board[23].filter(Boolean).length;
  check('p2 触发后共新增 12 格', c2 === 12, '实际 ' + c2);
  check('p2 有飘字反馈', G.labels.some((l) => l.text.indexOf('+2') >= 0));
}

// T18 动画进行中触发增行：动画队列行号必须跟着上移，否则格子卡半空
console.log('[T18] 断裂动画中触发增行');
{
  G.board = mk(); G.lines = 0;
  put(G.board, 19, 5, 'Y');
  const cells = [2, 3, 4, 5].map((x) => ({ x, y: 10, c: 'C' }));
  cells.forEach((c) => put(G.board, c.y, c.x, c.c));
  const r = G.settleStructure(cells.map((c) => ({ ...c })), G.board);
  r.cells.forEach((c) => Object.assign(G.board[c.y][c.x], { oy: 0, ov: 0, fall: false, parked: false, targetOy: 0 }));
  const stages = G.buildFallStages(r.stages);
  G.fs = stages.slice(1); G.st = stages[0];
  G.st.forEach((s) => Object.assign(G.board[s.y][s.x], { oy: s.startOy, targetOy: s.endOy, ov: 0, parked: false, fall: true }));
  G.applyAddRows(1);
  for (let i = 0; i < 500; i++) { G.updateJelly(16); G.advanceFall(); }
  let stuck = 0;
  G.board.forEach((row) => row.forEach((cl) => { if (cl && (cl.fall || cl.parked || cl.oy !== 0)) stuck++; }));
  check('动画中增行后无格子卡半空', stuck === 0, '卡住 ' + stuck);
  check('动画队列已清空', G.st === null && G.fs.length === 0);
}

// T19 生成闸门：演出期间不生成下一块，演出完毕才放行；硬降可快进
console.log('[T19] 生成闸门与硬降快进');
{
  // animBusy 判定
  G.board = mk(); G.st = null; G.fs = []; G.clearing = null; G.spawnQueued = false;
  check('干净棋盘 animBusy=false', G.animBusy() === false);
  put(G.board, 10, 5, 'W'); G.board[10][5].born = 0.5;
  check('补充过渡 born>0 → animBusy=true', G.animBusy() === true);
  G.board[10][5].born = 0;
  G.st = [{ x: 5, y: 10, c: 'W', startOy: -1, endOy: 0 }];
  check('断裂级联 curStage → animBusy=true', G.animBusy() === true);
  G.st = null; G.fs = [[{ x: 5, y: 10, c: 'W', startOy: -1, endOy: 0 }]];
  check('待播级 fallStages → animBusy=true', G.animBusy() === true);
  G.fs = []; G.clearing = { rows: [23], cells: new Set(), sticky: new Set(), t: 100 };
  check('消行闪烁 clearing → animBusy=true', G.animBusy() === true);
  G.clearing = null;

  // 演出期间请求生成：不立即 spawn
  G.piece = null;
  G.board = mk(); put(G.board, 10, 5, 'W'); G.board[10][5].born = 1;
  G.requestSpawn();
  check('演出中 requestSpawn 不立即生成', G.spawnQueued === true && G.piece === null);
  G.tryFlushSpawn();
  check('演出中 tryFlushSpawn 仍被挡住', G.piece === null && G.spawnQueued === true);
  // born 归零后放行
  G.board[10][5].born = 0;
  G.tryFlushSpawn();
  check('演出结束后放行且只生成一次', G.piece !== null && G.spawnQueued === false);
  const spawned = G.piece;
  G.tryFlushSpawn();
  check('重复 flush 不再生成', G.piece === spawned);

  // 补充格随 born 缓慢落位：updateJelly 后 oy=-1.8*born（幅度加大看得清）
  G.board = mk(); put(G.board, 12, 6, 'W'); G.board[12][6].born = 0.6; G.board[12][6].oy = 0;
  G.updateJelly(16);
  check('补充格 oy 随 born 落位', Math.abs(G.board[12][6].oy - (-1.8 * 0.6)) < 0.01, 'oy=' + G.board[12][6].oy.toFixed(3));
  check('补充动画时长 2000ms', G.BORN_TIME === 2000);
  check('补充落位高度 1.8 格', G.FILL_DROP_FROM === 1.8);
  check('补充链为分步状态机', typeof G.stepFillChain === 'function' && typeof G.nextFillChain === 'function');

  // 硬降快进：当前断裂级立即落地并推进下一级
  G.board = mk();
  const fc = [1, 2, 3].map((x) => ({ x, y: 5, c: 'C' }));
  fc.forEach((c) => put(G.board, c.y, c.x, c.c));
  const rr = G.settleStructure(fc.map((c) => ({ ...c })), G.board);
  rr.cells.forEach((c) => Object.assign(G.board[c.y][c.x], { oy: 0, ov: 0, fall: false, parked: false, targetOy: 0 }));
  const st = G.buildFallStages(rr.stages);
  G.fs = st.slice(1); G.st = st[0];
  G.st.forEach((s) => Object.assign(G.board[s.y][s.x], { oy: s.startOy, targetOy: s.endOy, ov: 0, parked: false, fall: true }));
  const hadNext = G.fs.length > 0;
  G.fastForwardAnim();
  const stillFalling = G.st && G.st.some((s) => { const c = G.board[s.y] && G.board[s.y][s.x]; return c && c.fall; });
  check('硬降快进后当前级不再下落', !stillFalling);
  check('硬降快进推进一级', hadNext ? G.fs.length === st.length - 2 : G.st === null, 'fs=' + G.fs.length);
}

// T20 补充链分步播放：落位动画播完前不消除，补满有停顿，才补下一格
console.log('[T20] 补充链分步播放');
{
  G.board = mk(); G.lines = 0; G.score = 0; G.labels.length = 0;
  // 行 22 差 1 格补满（缺 x=11）
  for (let x = 0; x < G.COLS - 1; x++) put(G.board, 22, x, 'A');
  G.applyFillChain(G.COLS - 1, 22);

  // 第 1 步 drop：补一格，born=1，处于落位阶段
  G.stepFillChain(16);
  check('T20 补一格后 born=1（开始落位动画）', G.board[22][G.COLS - 1] && G.board[22][G.COLS - 1].born === 1);
  check('T20 落位未完成时尚未消行', G.lines === 0);
  check('T20 落位中 animBusy=true 挡住生成', G.animBusy() === true);

  // 落位进行到一半：born=0.5，仍不该消除
  G.board[22][G.COLS - 1].born = 0.5;
  G.stepFillChain(16);
  check('T20 落位到一半仍未消行', G.lines === 0);

  // 落位完成 born=0 → settle 判定补满 → 进入 clear 停顿
  G.board[22][G.COLS - 1].born = 0;
  G.stepFillChain(16);
  check('T20 补满后进入停顿（仍未消行）', G.lines === 0 && G.fillActive && G.fillActive.phase === 'clear');

  // 停顿未结束（t>0）不消除
  G.fillActive.t = 200;
  G.stepFillChain(100);
  check('T20 停顿未结束不消除', G.lines === 0);

  // 停顿结束 → 真正消除
  G.fillActive.t = 1;
  G.stepFillChain(16);
  check('T20 停顿结束后才消行', G.lines === 1, 'lines=' + G.lines);
  check('T20 该行已清空', G.board[22].every((c) => !c));
}

// T21 补充消除时，被消掉的道具必须生效（原来会被直接清掉）
console.log('[T21] 补充消除时道具生效');
{
  // up：补充消掉带减速的行 → 等级 -1
  G.board = mk(); G.lines = 0; G.level = 3; G.labels.length = 0;
  const beforeDrop = G.levelDrop;
  for (let x = 0; x < G.COLS - 1; x++) put(G.board, 22, x, 'A');
  G.board[22][4].pw = 'up';
  G.applyFillChain(G.COLS - 1, 22);
  runFill();
  check('补充消除 up → 等级下降', G.levelDrop === beforeDrop + 1, 'levelDrop ' + beforeDrop + '→' + G.levelDrop);

  // m1：补充消掉带 -1 的行 → 额外再消 1 行
  G.board = mk(); G.lines = 0; G.level = 1; G.score = 0; G.labels.length = 0;
  for (let x = 0; x < G.COLS - 1; x++) put(G.board, 22, x, 'A');
  G.board[22][4].pw = 'm1';
  put(G.board, 23, 5, 'B');
  G.applyFillChain(G.COLS - 1, 22);
  runFill();
  check('补充消除 m1 → 额外消 1 行', G.lines === 2, 'lines=' + G.lines);

  // fill（非本链补出的）：补充消掉后再触发一条补充链
  G.board = mk(); G.lines = 0; G.score = 0; G.labels.length = 0;
  for (let x = 0; x < G.COLS - 1; x++) put(G.board, 22, x, 'A');
  G.board[22][4].pw = 'fill';
  put(G.board, 23, 5, 'B');
  G.applyFillChain(G.COLS - 1, 22);
  runFill();
  check('补充消除 fill → 下一行再补 1 格', G.board[23].some((c) => c && c.c === '#fffaf0'));

  // 本链自己补出的 fill 不能再触发一次（否则会无限级联）
  G.board = mk(); G.lines = 0; G.score = 0; G.labels.length = 0;
  for (let x = 0; x < G.COLS - 1; x++) put(G.board, 22, x, 'A');
  G.applyFillChain(G.COLS - 1, 22);
  runFill();
  const n19 = G.board[23].filter(Boolean).length;
  check('本链补出的 fill 不自触发', G.lines === 1 && n19 === 1, 'lines=' + G.lines + ' 行23格数=' + n19);
}

// T22 炸弹波及的其它道具不能被直接清掉，必须收集起来交给 applyPowerups
console.log('[T22] 炸弹波及道具收集');
{
  G.board = mk();
  put(G.board, 23, 5, 'Y', 'bomb');
  put(G.board, 22, 5, 'A', 'up');
  put(G.board, 23, 6, 'B', 'm1');
  G.particles.length = 0; G.rings.length = 0;
  const det = G.detonateBombs(G.board);
  check('炸弹波及道具被收集', det.pws.length === 2, 'pws=' + JSON.stringify(det.pws));
  check('炸弹自身不重复收集', !det.pws.some((p) => p.kind === 'bomb'));
  check('爆炸反馈仍在', G.particles.length === 96 && G.rings.length === 2);
}

console.log('[T23] 同批增减行按净额结算');
const powerups = kinds => kinds.map(kind => ({ kind }));
for (const kinds of [['p2', 'm2'], ['m2', 'p2']]) {
  G.restart();
  put(G.board, 0, 1, '顶行');
  put(G.board, 23, 2, '底行');
  const before = JSON.stringify(G.board);
  G.applyPowerups(powerups(kinds));
  check(kinds.join('、') + ' 净零保留原棋盘和分数', JSON.stringify(G.board) === before && G.lines === 0 && G.score === 0);
  check(kinds.join('、') + ' 净零不产生道具提示、粒子或增行动画', !G.labels.length && !G.particles.length && !G.animBusy());
}
{
  G.restart();
  put(G.board, 2, 0, '挤出');
  put(G.board, 3, 0, '保留');
  G.applyPowerups(powerups(['p2', 'p2', 'm1']));
  const pattern = G.board.slice(-3).map(row => row.flatMap((c, x) => c ? [x] : []).join(','));
  check('净增三行连续交错且只挤出三行', pattern.join('|') === '0,2,4,6,8,10|1,3,5,7,9,11|0,2,4,6,8,10' && G.board[0][0]?.c === '保留');
  check('净增三行不计消行分，仅产生一次道具提示', G.lines === 0 && G.score === 0 && G.labels.length === 1);
}
for (const kinds of [['m4', 'p1', 'up'], ['up', 'p1', 'm4']]) {
  G.restart();
  G.lines = 20; G.level = 3;
  put(G.board, 17, 2, 'A');
  put(G.board, 20, 3, 'B');
  put(G.board, 23, 4, '保护行', 'fill');
  G.applyPowerups(powerups(kinds));
  check(kinds.join('、') + ' 净减三行跳过空行及带道具行，实际消两行',
    G.lines === 22 && G.board.flat().filter(Boolean).length === 1 && G.board[23][4]?.pw === 'fill');
  check(kinds.join('、') + ' 独立减速后按两行和有效等级计分', G.level === 2 && G.levelDrop === 1 && G.score === 600);
}
{
  G.restart();
  for (let y = 18; y < 24; y++) put(G.board, y, 2, '保留' + y);
  G.applyPowerups(powerups(['m4', 'p1', 'm2']));
  check('净减五行只移除五个最低可消行，分数按四行加一行',
    G.board[23][2]?.c === '保留18' && G.lines === 5 && G.score === 1600);
}

console.log('[T24] 普通消行、炸弹与补充链各自的实际批次');
for (const [left, right] of [['m1', 'p1'], ['p1', 'm1']]) {
  G.restart();
  for (let x = 0; x < 10; x++) put(G.board, 23, x, 'A');
  G.board[23][1].pw = left;
  G.board[23][8].pw = right;
  put(G.board, 4, 3, '上方格');
  G.piece = { type: 'O', rot: 0, x: 10, y: 22, pw: null };
  G.lockPiece();
  const clearedOnlyBottom = G.clearing?.rows.join(',') === '23';
  if (clearedOnlyBottom) G.resolveClear();
  // 原上方格和 O 的上半部分各下移一行，其余位置都应为空。
  const remaining = G.board.flatMap((row, y) => row.flatMap((cell, x) => cell ? [[x, y, cell.c, cell.pw || null]] : []));
  const expected = [[3, 5, '上方格', null], [10, 23, rules.COLORS.O, null], [11, 23, rules.COLORS.O, null]];
  check('同一满行左 ' + left + ' 右 ' + right + ' 仅原行消除，盘面正确且得 100 分',
    clearedOnlyBottom && JSON.stringify(remaining) === JSON.stringify(expected) && G.lines === 1 && G.score === 100);
}
for (const [first, second] of [['p1', 'm1'], ['m1', 'p1']]) {
  G.restart();
  // O 正好填上两行右侧缺口，两个行数道具分别位于不同满行。
  for (const y of [22, 23]) for (let x = 0; x < 10; x++) put(G.board, y, x, 'A');
  G.board[22][1].pw = first;
  G.board[23][2].pw = second;
  put(G.board, 4, 0, '剩余格');
  G.piece = { type: 'O', rot: 0, x: 10, y: 22, pw: null };
  G.lockPiece();
  check('真实落盘同时填满两行', G.clearing?.rows.join(',') === '22,23');
  G.resolveClear();
  check(first + '/' + second + ' 跨行抵消，只结算原始双行及其分数',
    G.lines === 2 && G.score === 300 && G.combo === 0 && G.board[6][0]?.c === '剩余格');
}
{
  G.restart();
  put(G.board, 0, 0, '顶行');
  put(G.board, 21, 3, 'A', 'p2');
  put(G.board, 22, 3, 'B', 'm2');
  G.piece = { type: 'O', rot: 0, x: 4, y: 22, pw: { sy: 0, sx: 0, kind: 'bomb' } };
  G.lockPiece();
  check('落地炸弹同次波及的增减行抵消，原爆炸仍生效',
    G.rings.length === 2 && G.board[0][0]?.c === '顶行' && !G.board[21][3] && !G.board[22][3] && G.lines === 0 && G.score === 0);
}
{
  G.restart();
  for (const y of [21, 22]) for (let x = 0; x < G.COLS - 1; x++) put(G.board, y, x, 'A');
  G.board[21][0].pw = 'p1'; G.board[21][1].pw = 'm2';
  G.board[22][0].pw = 'm1'; G.board[22][1].pw = 'p2';
  put(G.board, 19, 4, '供第一步消除');
  G.applyFillChain(G.COLS - 1, 21);
  runFill();
  check('补充链两次补满分别净减一、净增一，各次原始消行照常计分',
    G.lines === 3 && G.score === 300 && !G.fillActive && !G.fillPending && G.board[23].filter(Boolean).length >= 6);
}

console.log('[T25] 棋盘移动后补充仍跟随原目标行');
function startFillFixture(row, powerCells, prepareBoard) {
  G.restart();
  G.countdown = -500; G.countdownEnd = 0;
  for (let x = 0; x < 10; x++) put(G.board, row, x, '触发行');
  for (const [x, kind] of powerCells) G.board[row][x].pw = kind;
  prepareBoard();
  G.piece = { type: 'O', rot: 0, x: 10, y: row - 1, pw: null };
  G.lockPiece();
  if (G.clearing?.rows.join(',') !== String(row)) throw new Error('补充测试未由落盘触发预期满行 ' + row);
}
function settleFillFrames(fast = false) {
  const seen = new WeakSet();
  const visits = [];
  for (let frame = 0; frame < 1200 && (G.clearing || G.fillActive || G.fillPending || G.spawnQueued); frame++) {
    if (fast && (G.fillActive || G.fillPending)) G.fastForwardAnim();
    G.update(16);
    if (!fast) G.board.forEach((row, y) => row.forEach((cell, x) => {
      if (cell?.fillPending && !seen.has(cell)) { visits.push(x + ',' + y); seen.add(cell); }
    }));
  }
  if (G.clearing || G.fillActive || G.fillPending || G.spawnQueued) throw new Error('补充演出未结束');
  return visits;
}
const whiteCells = () => G.board.flatMap((row, y) => row.flatMap((cell, x) => cell?.c === rules.FILL_COLOR ? [x + ',' + y] : [])).join('|');
function almostFull(y, missing) {
  for (let x = 0; x < G.COLS; x++) if (x !== missing) put(G.board, y, x, '差一格');
}
function supportBelow(y) {
  for (; y < G.ROWS; y++) for (const x of [10, 11]) put(G.board, y, x, '支撑');
}

// 第 16 行的 fill 补满 17。第 17 行道具生效后，原第 18 行仍应被补满。
for (const [name, kinds, targetY, lines, score] of [
  ['−4', ['m4'], 22, 7, 1800], ['−4/+1', ['m4', 'p1'], 21, 6, 1000],
  ['净零', ['m1', 'p1'], 18, 3, 300], ['净增二', ['p2'], 16, 3, 300]
]) {
  for (const fast of [false, true]) {
    startFillFixture(16, [[5, 'fill']], () => {
      almostFull(17, 5); almostFull(18, 5); supportBelow(19);
      kinds.forEach((kind, x) => { G.board[17][x].pw = kind; });
    });
    const visits = settleFillFrames(fast);
    const finalWhite = '5,' + (targetY + 1);
    check(name + (fast ? ' 快进' : ' 正常帧') + ' 继续补原 18 行及其下一行',
      (fast || visits.join('|') === '5,17|5,' + targetY + '|' + finalWhite) &&
      whiteCells() === finalWhite && G.lines === lines && G.score === score);
  }
}
{
  // 两个 fill 来自同一次非相邻的双行消除，各自的下一行不同。
  G.restart(); G.countdown = -500; G.countdownEnd = 0;
  almostFull(15, 10); almostFull(17, 10); supportBelow(19);
  G.board[15][2].pw = 'fill'; G.board[15][7].pw = 'm4'; G.board[17][6].pw = 'fill';
  G.piece = { type: 'I', rot: 1, x: 8, y: 15, pw: null };
  G.lockPiece();
  const double = G.clearing?.rows.join(',') === '15,17';
  const visits = settleFillFrames();
  check('多行共同结算 −4 后两个待补目标分别移动', double && visits.join('|') === '2,21|6,22' &&
    whiteCells() === '2,21|6,22' && G.lines === 6 && G.score === 1800);
}
{
  startFillFixture(16, [[5, 'fill']], () => {
    almostFull(17, 5); supportBelow(18);
    G.board[17][0].pw = 'm4'; G.board[17][8].pw = 'fill';
  });
  const visits = settleFillFrames();
  check('连锁中额外触发的 fill 与原链都补移动后的第 22 行',
    visits.join('|') === '5,17|5,22|8,22' && whiteCells() === '5,22|8,22' && G.lines === 6 && G.score === 1700);
}
{
  startFillFixture(17, [[5, 'fill'], [2, 'm4']], () => {
    almostFull(18, 5); supportBelow(20); G.board[23][10].pw = 'up';
    // 原 18、20、21、22 行会被删除；原 19 是最近幸存空行。
  });
  settleFillFrames();
  check('原目标被删除，补下面最近幸存的原空行', whiteCells() === '5,22' && G.lines === 5 && G.score === 1600);
}
{
  startFillFixture(22, [[5, 'fill'], [2, 'm1']], () => almostFull(23, 5));
  const visits = settleFillFrames();
  check('原底行随 −1 删除且下方无幸存原行，补充结束', !visits.length && !whiteCells() && G.lines === 2 && G.score === 200);
}
{
  startFillFixture(22, [[5, 'fill']], () => { almostFull(23, 5); G.board[23][1].pw = 'p2'; });
  const visits = settleFillFrames();
  check('补满底行触发 +2 后不转入新增的交错行',
    visits.join('|') === '5,23' && !whiteCells() && G.board.slice(-2).every(row => row.filter(Boolean).length === 6));
}
{
  G.restart(); G.countdown = -500; G.countdownEnd = 0;
  almostFull(22, 4);
  for (const x of [0, 4, 5, 6]) put(G.board, 23, x, '支撑');
  put(G.board, 15, 4, '幸存', 'fill');
  put(G.board, 20, 4, '波及', 'fill');
  G.piece = { type: 'O', rot: 0, x: 5, y: 20, pw: { sy: 0, sx: 0, kind: 'bomb' } };
  G.lockPiece();
  check('被炸的 fill 不入队，幸存 fill 随列落入满行',
    !G.fillPending && !G.fillActive && G.clearing?.rows.join(',') === '22' && G.board[22][4]?.c === '幸存' && G.board[22][4]?.pw === 'fill');
  G.resolveClear();
  const queued = G.fillPending;
  settleFillFrames();
  check('炸后新满行只触发幸存 fill，在新位置下方补一次', queued === 1 && whiteCells() === '3,23');
}

console.log('[T26] 达到整十行后升级、计分及对局面板与大厅同步');
function published(score, lines, level) {
  return G.score === score && G.lines === lines && G.level === level &&
    G.hudText('score') === score.toLocaleString('en-US') &&
    Number(G.hudText('lines')) === lines && Number(G.hudText('level')) === level &&
    lastScoreMessage?.score === score && lastScoreMessage.lines === lines && lastScoreMessage.level === level;
}
{
  // 原始满行从 8 到 9。补充连续补满下面两行，其中第 10 行立刻升级。
  startFillFixture(20, [[5, 'fill']], () => {
    G.lines = 8;
    almostFull(21, 5); almostFull(22, 5); supportBelow(23);
  });
  const seen = new Set();
  for (let frame = 0; frame < 1200 && (G.clearing || G.fillActive || G.fillPending || G.spawnQueued); frame++) {
    G.update(16);
    if (G.lines === 8 || seen.has(G.lines)) continue;
    seen.add(G.lines);
    if (G.lines === 9) check('原满行按 1 级计分并通知 HUD 和大厅', published(100, 9, 1));
    if (G.lines === 10) check('首次补满即升 2 级，本帧 HUD、速度和大厅同步',
      published(200, 10, 2) && G.hudText('speed') === '608ms/格');
    if (G.lines === 11) check('第二次补满按新等级计 200 分并同步', published(400, 11, 2));
  }
  check('自然演出依次经过 9、10、11 行并生成下一块', [...seen].join(',') === '9,10,11' && !!G.piece);
}
for (const kinds of [['m2', 'up', 'p1'], ['p1', 'up', 'm2']]) {
  startFillFixture(22, kinds.map((kind, x) => [x, kind]), () => {
    G.lines = 18; G.level = 2; supportBelow(23);
  });
  G.resolveClear();
  // 原行按 LV2 加 200，减速到 LV1，净减的 1 行加 100 后从 19 到 20。
  check(kinds.join('/') + ' 抵消后跨十行，减速先计，HUD 与大厅最终为 2 级',
    G.levelDrop === 1 && published(300, 20, 2));
}
{
  startFillFixture(22, [[3, 'p2']], () => { G.lines = 9; supportBelow(23); });
  G.resolveClear();
  check('普通消行跨十，新增两排交错方块不增加消行数',
    published(100, 10, 2) && G.board.slice(-2).every(row => row.filter(Boolean).length === 6));
}
{
  G.restart(); G.lines = 9;
  put(G.board, 22, 3, '波及', 'm1');
  put(G.board, 23, 0, '普通可消行');
  G.piece = { type: 'O', rot: 0, x: 4, y: 22, pw: { sy: 0, sx: 0, kind: 'bomb' } };
  G.lockPiece();
  check('仅炸弹触发 −1 即可跨十升级，HUD 和大厅同步',
    !G.clearing && !G.board.some(row => row.some(Boolean)) && published(100, 10, 2));
}

console.log('[T27] 软降每得一分即同步到大厅');
{
  G.restart();
  G.countdownEnd = 0; G.countdown = -421;
  G.piece = { type: 'O', x: 5, y: 20, rot: 0, pw: null };
  const down = () => G.keyDownHandler({ key: 'ArrowDown', repeat: false, preventDefault() {} });
  down();
  check('单击软降一格即同步，两处都显示 1 分', published(1, 0, 1));
  G.update(30);
  check('按住软降再下一格，两处都显示 2 分', published(2, 0, 1));
  const last = lastScoreMessage;
  down();
  check('软降受阻时不重复加分或发布新成绩', published(2, 0, 1) && lastScoreMessage === last);
}

console.log(`\n结果：通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
