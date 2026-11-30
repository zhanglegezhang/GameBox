// 100 万次道具真实出现率测试：直接运行游戏规则，按棋盘状态分场景统计。
// 用法：node tools/prob_1m.js ui/games/jelly/game.js
const { samplePowerups, seededRandom, rules, loadGame } = require('./jelly-test');
const random = seededRandom(20261130);

const KINDS = ['up', 'm1', 'm2', 'm3', 'm4', 'bomb', 'fill', 'p1', 'p2'];
const TARGET = { up: 0.04, m1: 0.015, m2: 0.008, m3: 0.004, m4: 0.002, bomb: 0.015, fill: 0.015, p1: 0.015, p2: 0.008 };
const scenarios = [
  { name: 'A  当前 0 行 / 0 道具（预估 3 行）', rows: 0, pws: 0, n: 200000 },
  { name: 'B  当前 1 行 / 0 道具（预估 4 行）', rows: 1, pws: 0, n: 200000 },
  { name: 'C  当前 6 行 / 0 道具（预估 9 行）', rows: 6, pws: 0, n: 200000 },
  { name: 'D  当前 6 行 / 3 道具（预估 9 行，上限）', rows: 6, pws: 3, n: 200000 },
  { name: 'E  当前 7 行 / 0 道具（预估 10 行，无上限）', rows: 7, pws: 0, n: 200000 }
];
const TOTAL = scenarios.reduce((s, x) => s + x.n, 0);
const results = {};
let pass = 0, fail = 0;
const check = (name, ok, info) => { console.log((ok ? '  PASS ' : '  FAIL ') + name + (info !== undefined ? '  ' + info : '')); if (ok) pass++; else fail++; };
const pct = (n, total) => (n / total * 100).toFixed(3) + '%';

console.log(`样本总数 ${TOTAL.toLocaleString()} 次  |  等级 6（减速 up = 4%）  |  每场景 20 万次\n`);
for (const sc of scenarios) {
  const roll = samplePowerups(sc.rows, sc.pws, random);
  const cnt = { none: 0 };
  for (const k of KINDS) cnt[k] = 0;
  for (let i = 0; i < sc.n; i++) {
    const pw = roll();
    cnt[pw ? pw.kind : 'none'] += 1;
  }
  results[sc.name[0]] = { sc, cnt };
  const withPw = sc.n - cnt.none;
  console.log(`${sc.name}   带道具 ${withPw.toLocaleString()} 次（${pct(withPw, sc.n)}）`);
  console.log('   ' + KINDS.map((k) => `${k} ${pct(cnt[k], sc.n)}`).join(' | '));
}

// 汇总：全部 100 万次（含受限场景）+ 仅正常场景 C/E
const sum = (names) => {
  const out = { none: 0 };
  for (const k of KINDS) out[k] = 0;
  let n = 0;
  for (const key of names) {
    const { sc, cnt } = results[key];
    n += sc.n;
    for (const k of KINDS.concat('none')) out[k] += cnt[k];
  }
  return { out, n };
};
const all = sum(['A', 'B', 'C', 'D', 'E']);
const normal = sum(['C', 'E']);
console.log('\n【全样本 100 万次汇总（含受限场景，被上限稀释）】');
console.log('   ' + KINDS.map((k) => `${k} ${pct(all.out[k], all.n)}`).join(' | '));
console.log('【正常场景 C+E（40 万次，全解锁）】');
console.log('   ' + KINDS.map((k) => `${k} ${pct(normal.out[k], normal.n)}`).join(' | '));

console.log('\n[条件与概率验证]');
const A = results.A.cnt, B = results.B.cnt, C = results.C.cnt, D = results.D.cnt, E = results.E.cnt;
check('队列提前 3 块 + 预估 +3 行', loadGame().previewCount === 3 && rules.PREVIEW_COUNT === 3 && A.m3 > 0 && A.m4 === 0 && B.m4 > 0);
check('0 行（预估 3 行）-3 出现、-4 为 0', A.m3 > 0 && A.m4 === 0, `m3=${A.m3} m4=${A.m4}`);
check('0 行时 -3 概率约 0.4%', Math.abs(A.m3 / 200000 - TARGET.m3) < TARGET.m3 * 0.1, pct(A.m3, 200000));
check('1 行（预估 4 行）-4 解锁', B.m4 > 0, `m4=${B.m4}`);
check('6 行（预估 9 行）-3 / -4 都出现', C.m3 > 0 && C.m4 > 0, `m3=${C.m3} m4=${C.m4}`);
check('6 行/3 道具（预估 9<10）完全不出', D.none === 200000, `none=${D.none}`);
check('7 行/3 道具（预估 10）不受上限限制（另测）', (() => {
  const roll = samplePowerups(7, 3, random);
  let hits = 0;
  for (let i = 0; i < 20000; i++) if (roll()) hits++;
  return hits > 0;
})());
check('正常场景各道具概率贴近设定（±8%）', KINDS.every((k) => Math.abs(normal.out[k] / normal.n - TARGET[k]) < TARGET[k] * 0.08));

console.log(`\n结果：通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
