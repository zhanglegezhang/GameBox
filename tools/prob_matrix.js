// 道具上限触发矩阵：遍历「当前行数 × 已有道具数」，看哪些配置会拦截生成
// 用法：node tools/prob_matrix.js ui/games/jelly/game.js
const { samplePowerups, seededRandom } = require('./jelly-test');
const random = seededRandom(20261130);

const ROWS_LIST = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 16];
const PWS_LIST = [0, 1, 2, 3, 4, 5];
const N = 20000;
const pct = (n) => (n / N * 100).toFixed(2) + '%';

console.log(`每格 ${N.toLocaleString()} 次生成，等级 6。列 = 已有道具数，行 = 当前棋盘行数（预估 = 行数+3）\n`);
console.log('当前行 → 预估 | ' + PWS_LIST.map((p) => ('道具' + p).padStart(8)).join(' '));
console.log('-'.repeat(78));

let pass = 0, fail = 0;
const check = (name, ok, info) => { console.log((ok ? '  PASS ' : '  FAIL ') + name + (info !== undefined ? '  ' + info : '')); if (ok) pass++; else fail++; };
const blocked = [];
for (const rows of ROWS_LIST) {
  const cells = [];
  for (const pws of PWS_LIST) {
    if (rows === 0 && pws > 0) { cells.push('  N/A  '); continue; } // 空盘不可能有道具
    const roll = samplePowerups(rows, pws, random);
    let hits = 0;
    const kinds = { m3: 0, m4: 0 };
    for (let i = 0; i < N; i++) {
      const pw = roll();
      if (pw) { hits++; if (pw.kind === 'm3') kinds.m3++; if (pw.kind === 'm4') kinds.m4++; }
    }
    cells.push(pct(hits).padStart(8));
    const expectBlock = (rows + 3 < 10 && pws >= 3);
    if (expectBlock && hits !== 0) { console.log(`  FAIL 配置 ${rows}行/${pws}道具 应拦截但出了 ${hits}`); fail++; }
    if (!expectBlock && hits === 0) { console.log(`  FAIL 配置 ${rows}行/${pws}道具 不应拦截却为 0`); fail++; }
    if (hits === 0) blocked.push(`${rows}/${pws}`);
  }
  console.log(String(rows).padStart(3) + ' → ' + String(rows + 3).padStart(3) + '    | ' + cells.join(' '));
}

console.log('\n[上限触发边界]');
const boundary = (rows) => { const roll = samplePowerups(rows, 3, random); let h = 0; for (let i = 0; i < N; i++) if (roll()) h++; return h; };
const b1 = boundary(1), b6 = boundary(6), b7 = boundary(7), b9 = boundary(9);
check('预估 4 行（当前1）+3 道具 → 拦截', b1 === 0, `出 ${b1}`);
check('预估 9 行（当前6）+3 道具 → 拦截', b6 === 0, `出 ${b6}`);
check('预估 10 行（当前7）+3 道具 → 放行', b7 > 0, `出 ${b7}`);
check('预估 12 行（当前9）+3 道具 → 放行', b9 > 0, `出 ${b9}`);

console.log('\n[-3 / -4 解锁边界]');
const unlock = (rows, kind) => {
  const roll = samplePowerups(rows, 0, random);
  let h = 0;
  for (let i = 0; i < N; i++) { const pw = roll(); if (pw && pw.kind === kind) h++; }
  return h;
};
const u0m3 = unlock(0, 'm3'), u0m4 = unlock(0, 'm4');
const u1m4 = unlock(1, 'm4');
const u6m3 = unlock(6, 'm3'), u6m4 = unlock(6, 'm4');
check('预估 3 行（当前0）-3 出、-4 不出', u0m3 > 0 && u0m4 === 0, `m3=${u0m3} m4=${u0m4}`);
check('预估 4 行（当前1）-4 出', u1m4 > 0, `m4=${u1m4}`);
check('预估 9 行（当前6）全部可出', u6m3 > 0 && u6m4 > 0, `m3=${u6m3} m4=${u6m4}`);

console.log(`\n触发上限的配置数：${blocked.length} / ${ROWS_LIST.length * PWS_LIST.length}`);
console.log(`结果：通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
