'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const runtime = vm.createContext({});
for (const name of ['levels.js', 'equipment.js', 'machines.js', 'encounters.js', 'world.js']) {
  const file = path.join(__dirname, '../ui/games/ironfist', name);
  vm.runInContext(fs.readFileSync(file, 'utf8'), runtime, { filename: name });
}
const { IronFistRun, spawnFoe, STRIKES, ENEMY_MOVES, WEAPON_MOVES, BODY_RADIUS, FLOOR_Y } =
  vm.runInContext('({ IronFistRun, spawnFoe, STRIKES, ENEMY_MOVES, WEAPON_MOVES, BODY_RADIUS, FLOOR_Y })', runtime);

function arena() {
  const run = new IronFistRun();
  run.enemies = [];
  run.boxes = [];
  run.items = [];
  run.player.x = 270;
  return run;
}

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < 1e-8, actual + ' should equal ' + expected);
}

function expectSlide(actor, update, distance, ticks) {
  const start = actor.x;
  let previous = Infinity;
  for (let i = 0; i < ticks; ++i) {
    const x = actor.x;
    update();
    const step = (actor.x - x) * Math.sign(distance);
    assert.ok(step > 0 && step < previous, 'each tick moves in the hit direction and decelerates');
    previous = step;
    assert.equal(actor.moving, false, 'no walking animation while pushed');
  }
  close(actor.x, start + distance);
  assert.equal(actor.recoil, null);
}

test('主角挨打后下一帧即后滑，13 帧内完成 8 单位击退，26 帧恢复控制', () => {
  for (const direction of [-1, 1]) {
    const run = arena(), p = run.player;
    const start = p.x;
    const hp = p.hp;
    run.takeHit(6, start - 10 * direction, false);
    assert.equal(p.x, start);
    assert.equal(p.hp, hp - 6);
    assert.equal(run.freeze, 0);
    assert.equal(p.stun, 26);
    const machineTick = run.machines[0].tick;
    run.takeHit(20, start + 10 * direction, false);
    expectSlide(p, () => run.step({ dir: -direction }), 8 * direction, 13);
    assert.equal(p.stun, 13);
    assert.equal(run.machines[0].tick, machineTick + 13);
    const stop = p.x;
    for (let i = 0; i < 13; ++i) run.step({ dir: -direction });
    assert.equal(p.x, stop);
    assert.equal(p.stun, 0);
    assert.equal(p.hp, hp - 6);
    assert.equal(p.stride, 0);
    run.step({ dir: -direction });
    assert.equal(p.moving, true);
  }
});

test('正面格挡减伤 80% 并推开，背后受到全额伤害和正常击退', () => {
  const run = arena(), p = run.player;
  const hp = p.hp;
  p.guard = true;
  run.takeHit(9, p.x + 20, true);
  assert.equal(p.hp, hp - 2);
  assert.equal(p.x, 267);
  assert.equal(p.stun, 0);
  assert.equal(p.invuln, 6);
  assert.equal(p.recoil, null);
  for (let i = 0; i < 6; ++i) run.step({ guard: true });
  run.takeHit(9, p.x - 20, true);
  assert.equal(p.hp, hp - 2 - 9);
  assert.equal(p.recoil.remaining, 8);
});

test('成功格挡至少扣 1 点，体力耗尽后战败且可满血重试', () => {
  const run = arena(), p = run.player;
  p.hp = 1;
  p.guard = true;
  run.takeHit(2, p.x + 20, true);
  assert.equal(p.hp, 0);
  assert.equal(run.status, 'lost');
  assert.deepEqual([...run.events], ['block']);
  run.retry();
  assert.equal(run.player.hp, 200);
  assert.equal(run.status, 'active');
});

test('普通敌人轻重击按 9/16 帧完成左右击退，单发、长棍和徒手保留原距离', () => {
  for (const [move, strike, ticks] of [
    ['staffSwing', WEAPON_MOVES.staffSwing, 9], ['staffSlam', WEAPON_MOVES.staffSlam, 16],
    ['finish', STRIKES.finish, 16], ['bullet', WEAPON_MOVES.gunFire, 9]
  ]) {
    for (const direction of [-1, 1]) {
      const run = arena();
      const e = spawnFoe({ kind: 'bruiser', x: 372, min: 330, max: 420 });
      e.action = 'heavyPunch';
      run.enemies = [e];
      run.hitFoe(e, { move }, strike, e.x - direction * 12, direction);
      assert.equal(e.x, 372);
      assert.equal(e.action, null);
      const freeze = run.freeze;
      assert.equal(freeze, ticks === 16 ? 4 : 2);
      for (let i = 0; i < freeze; ++i) run.step();
      assert.equal(e.x, 372);
      assert.equal(e.stun, ticks * 2);
      expectSlide(e, () => run.step(), direction * strike.push, ticks);
      assert.equal(e.stun, ticks);
      const stop = e.x;
      for (let i = 0; i < ticks; ++i) run.step();
      assert.equal(e.x, stop);
      assert.equal(e.stun, 0);
    }
  }
});

test('工头后滑时依然按原时机打出地震波，并保留霸体', () => {
  const run = arena();
  const boss = spawnFoe({ kind: 'foreman', x: 175, min: 140, max: 220 });
  boss.action = 'slam';
  const startingAge = ENEMY_MOVES.slam.wind - 4;
  boss.age = startingAge;
  run.hitFoe(boss, { move: 'staffSlam' }, WEAPON_MOVES.staffSlam, 145, 1);
  assert.equal(boss.stun, 0);
  let tick = 0;
  expectSlide(boss, () => {
    run.updateEnemy(boss);
    assert.equal(boss.age, startingAge + ++tick);
    assert.equal(run.shots.length, tick < 5 ? 0 : 2);
  }, 8, 16);
  assert.equal(boss.action, 'slam');
});

test('同向连击累计未完成的距离，反向命中立即改变方向，致命一击终止剩余位移', () => {
  const run = arena();
  run.player.x = 170;
  const e = spawnFoe({ kind: 'bruiser', x: 375, min: 200, max: 500 });
  run.enemies = [e];
  const strike = { push: 4, power: 1 };
  run.hitFoe(e, { move: 'jab' }, strike, 360, 1);
  for (let i = 0; i < 3; ++i) run.updateEnemy(e);
  const remaining = 379 - e.x;
  run.hitFoe(e, { move: 'jab' }, strike, 360, 1);
  expectSlide(e, () => run.updateEnemy(e), remaining + 4, 9);
  close(e.x, 383);
  // The reversal below tests fresh knockback outside the three-hit window.
  for (let i = 0; i < 37; i++) run.step();
  run.hitFoe(e, { move: 'jab' }, strike, 360, 1);
  run.updateEnemy(e);
  run.hitFoe(e, { move: 'jab' }, strike, 400, -1);
  expectSlide(e, () => run.updateEnemy(e), -4, 9);
  run.hitFoe(e, { move: 'jab' }, strike, 360, 1);
  run.updateEnemy(e);
  const x = e.x;
  run.hitFoe(e, { move: 'jab' }, { push: 4, power: e.hp });
  run.step();
  assert.equal(e.recoil, null);
  assert.equal(e.x, x);
  assert.equal(e.fallen, 24);
});

test('主角连续后退会被箱体挡住，跨过地板边缘则正常落坑并回到安全点', () => {
  const run = arena(), p = run.player;
  run.boxes = [{ hp: 15, x: p.x + 2 + 12 + BODY_RADIUS, y: FLOOR_Y }];
  run.takeHit(2, p.x - 15, false);
  for (let i = 0; i < 8; ++i) run.step();
  close(p.x, 272);
  assert.equal(p.recoil, null);
  assert.ok(p.stun > 0);
  run.boxes[0].hp = 0;
  for (let i = 0; i < 8; ++i) run.step();
  close(p.x, 272);

  const pit = arena(), hero = pit.player;
  const hp = hero.hp;
  hero.x = 1986;
  hero.safeX = 1948;
  pit.takeHit(2, 1969, false);
  for (let i = 0; i < 8; ++i) pit.step();
  assert.ok(hero.x > 1988 && !hero.grounded);
  for (let i = 0; i < 50 && hero.x !== 1948; ++i) pit.step();
  assert.equal(hero.hp, hp - 20);
  assert.equal(hero.x, 1948);
  assert.equal(hero.grounded, true);
  assert.equal(hero.recoil, null);
});

test('杂兵击退遵守巡逻边界、实心箱与地面边缘', () => {
  for (const [x, max, boxX, expected] of [
    [378, 380, null, 380], [462, 510, 484, 463], [1986, 2058, null, 1988]
  ]) {
    const run = arena();
    if (boxX) run.boxes = [{ hp: 15, x: boxX, y: FLOOR_Y }];
    const e = spawnFoe({ kind: 'brawler', x, min: x - 20, max });
    run.hitFoe(e, { move: 'finish' }, STRIKES.finish, x - 20, 1);
    for (let i = 0; i < 16; ++i) run.updateEnemy(e);
    close(e.x, expected);
    assert.equal(e.recoil, null);
  }
});

test('致命受击和重新挑战不会带入之前的后滑', () => {
  const run = arena(), p = run.player;
  const hp = p.hp;
  run.takeHit(hp - 1, p.x - 15, false);
  p.invuln = 0;
  run.takeHit(5, p.x + 15, false);
  assert.equal(run.status, 'lost');
  assert.equal(p.recoil, null);
  run.step({ dir: 1 });
  assert.equal(p.x, 270);
  run.retry();
  assert.equal(run.player.recoil, null);
  assert.equal(run.player.hp, hp);
});
