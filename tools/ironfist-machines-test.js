'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const runtime = vm.createContext({});
const dir = path.join(__dirname, '../ui/games/ironfist');
for (const file of ['levels.js', 'equipment.js', 'machines.js', 'encounters.js', 'world.js']) {
  vm.runInContext(fs.readFileSync(path.join(dir, file), 'utf8'), runtime, { filename: file });
}
const { Run, createMachine, tickMachine, spawnFoe, freshWeapon, districts, floor, damage } = vm.runInContext(
  '({ Run: IronFistRun, createMachine, tickMachine, spawnFoe, freshWeapon, districts: IRON_DISTRICT, floor: FLOOR_Y, damage: PRESS_DAMAGE })', runtime);

function scene(index) {
  const run = new Run();
  run.enter(index);
  return run;
}

function ticks(run, count, input = {}) {
  for (let i = 0; i < count; i++) run.step(input);
}

function until(run, done, input = {}, max = 300) {
  for (let i = 0; i < max && !done(); i++) run.step(input);
  assert.ok(done(), 'condition did not occur in time');
}

function close(a, b) { assert.ok(Math.abs(a - b) < 1e-7, `${a} differs from ${b}`); }

test('the first three districts retain their six machines and all ten repeat the approved motion', () => {
  const specs = districts.flatMap(zone => zone.machines);
  const original = districts.slice(0,3).flatMap(zone => zone.machines);
  assert.equal(specs.length,10);
  assert.equal(new Set(specs.map(spec => spec.id)).size,specs.length);
  for (const kind of ['cart', 'basket', 'press']) assert.equal(original.filter(spec => spec.kind === kind).length,2);
  for (const spec of specs) {
    const m = createMachine(spec);
    const phases = [], changes = [];
    const init = [m.x, m.bottom];
    for (let t = 0; t < m.period; t++) {
      if (m.phase !== phases.at(-1)) { phases.push(m.phase); changes.push(t); }
      const oldX = m.x, oldBottom = m.bottom;
      tickMachine(m);
      close(m.prevX, oldX);
      if (m.kind === 'press') {
        close(m.prevBottom, oldBottom);
        assert.ok(m.bottom >= floor - 54 && m.bottom <= floor - 18);
      } else assert.ok(m.x >= m.from && m.x <= m.to);
    }
    assert.deepEqual([m.tick, m.x, m.bottom], [0, ...init]);
    if (m.kind === 'press') {
      assert.deepEqual(phases, ['rest', 'warning', 'down', 'hold', 'up', 'rest']);
      assert.deepEqual(changes, [0, 31, 61, 80, 116, 146]);
    } else {
      assert.deepEqual(phases, ['left', 'out', 'right', 'back', 'left']);
      assert.deepEqual(changes, m.kind === 'cart' ? [0,30,81,100,154] : [0,39,84,112,156]);
    }
  }
});

test('both ore carts can be boarded by jumping, carry a standing player and a dropped weapon, and release a jump', () => {
  for (let i = 0; i < 2; i++) {
    const run = scene(0), car = run.machines[i], p = run.player;
    run.enemies = [];
    p.x = car.from - 90;
    run.step({ jump: true, dir: 1 });
    until(run, () => p.riding === car.id, { dir: 1 }, 40);
    close(p.y, car.y);
    const offset = p.x - car.x, stride = p.stride;
    const item = run.placeWeapon(freshWeapon('axe'), p.x + 4, p.y, true);
    until(run, () => car.phase === 'right');
    close(p.x - car.x, offset);
    close(item.x - p.x, 4);
    close(p.stride, stride);
    run.step({ jump: true, dir: 1 });
    assert.equal(p.riding, null);
    until(run, () => p.grounded, { dir: 1 }, 45);
    assert.ok(p.x > car.to + car.width / 2 && p.y === floor,
      `${car.id}: dismounted at ${p.x},${p.y} with ${p.hp} HP`);
    assert.equal(p.hp, 200);
  }
});

test('the cart blocks a walking body and nudges it on approach without pulling an airborne player', () => {
  const run = scene(0), m = run.machines[0], p = run.player;
  run.enemies = [];
  p.x = m.from + m.width / 2 + 12;
  ticks(run, 20, { dir: -1 });
  assert.ok(p.x > m.x + m.width / 2);
  const offset = p.x - m.x;
  ticks(run, 60);
  close(p.x - m.x, offset);
  assert.equal(p.riding, null);
  assert.equal(p.hp, 200);
  Object.assign(p, { x:m.x, y:m.y-40, vy:0, grounded:false, riding:null });
  const start = p.x;
  run.step();
  close(p.x, start);
  assert.equal(p.riding, null);
});

test('both ferries bridge their surface gaps at floor level; the rider can board and disembark in either direction', () => {
  for (const index of [1, 2]) {
    for (const dir of [1, -1]) {
      const run = scene(index), m = run.machines.find(m => m.kind === 'basket'), p = run.player;
      run.enemies = [];
      const west = m.from - 15, east = m.to + 15;
      assert.ok(run.zone.floor.some(([, r]) => r === west));
      assert.ok(run.zone.floor.some(([l]) => l === east));
      if (dir < 0) until(run, () => m.phase === 'right');
      p.x = dir > 0 ? west - 8 : east + 8;
      ticks(run, 7, { dir });
      assert.equal(p.riding, m.id);
      const offset = p.x - m.x;
      until(run, () => m.phase === (dir > 0 ? 'right' : 'left'));
      close(p.x - m.x, offset);
      close(p.y, floor);
      ticks(run, 17, { dir });
      assert.equal(p.riding, null);
      assert.ok(dir > 0 ? p.x > east : p.x < west);
      const onBank = p.x;
      ticks(run, m.period);
      close(p.x, onBank);
      assert.equal(p.hp, 200);
    }
  }
});

test('a missed ferry leaves an open gap; falling returns the player to the last safe bank', () => {
  const run = scene(1), m = run.machines[0], p = run.player;
  run.enemies = [];
  p.x = m.from - 50;
  until(run, () => m.phase === 'right');
  const west = m.from - 15;
  until(run, () => p.x > west, { dir: 1 });
  assert.ok(!p.grounded && !p.riding);
  until(run, () => p.hp < 200);
  assert.equal(p.hp, 182);
  assert.ok(p.x < west && p.grounded);
  assert.equal(p.riding, null);
});

test('a single stroke damages each ordinary enemy independently, including shields; the next stroke can hit again', () => {
  const run = scene(2), m = run.machines.find(m => m.kind === 'press');
  run.player.x = 100;
  const foes = ['shield','suit','foreman'].map((kind, i) => {
    const x = m.x + i * 5;
    return spawnFoe({ kind, x, min:x, max:x });
  });
  run.enemies = foes;
  const hp = foes.map(e => e.hp);
  until(run, () => m.tick === 115);
  assert.deepEqual(foes.map(e=>e.hp), [hp[0]-damage, hp[1]-damage, hp[2]]);
  until(run, () => m.tick === 0);
  until(run, () => m.tick === 115);
  assert.deepEqual(foes.map(e=>e.hp), [hp[0]-2*damage, hp[1]-2*damage, hp[2]]);
  assert.equal(run.defeated, 0);
  assert.equal(run.status, 'active');
});

test('a finishing stroke opens the gate and drops one suit pistol exactly once', () => {
  const run = scene(2), m = run.machines.find(m => m.kind === 'press');
  const e = spawnFoe({ kind:'suit', x:m.x, min:m.x, max:m.x, gate:true });
  e.hp = damage;
  run.enemies = [e];
  assert.ok(run.gateLocked());
  ticks(run, 2 * m.period);
  assert.equal(run.defeated, 1);
  assert.equal(e.hp, 0);
  assert.equal(run.gateLocked(), false);
  assert.equal(run.items.filter(i => i.kind === 'gun' && i.x === e.x).length, 1);
  assert.equal(run.status, 'active');
});

test('standing under either press costs one hit per stroke while a crawling player can cross completely', () => {
  for (const spec of districts[2].machines.filter(m => m.kind === 'press')) {
    const run = scene(2), m = run.machines.find(machine => machine.id === spec.id), p = run.player;
    run.enemies = [];
    p.x = m.x;
    until(run, () => m.tick === 115);
    assert.equal(p.hp, 200 - damage);
    p.x = m.x;
    until(run, () => m.tick === 0);
    until(run, () => m.tick === 115);
    assert.equal(p.hp, 200 - 2*damage);
    p.x = m.x - m.width / 2 - 10;
    until(run, () => m.tick === 60);
    ticks(run, 77, { dir:1, down:true });
    assert.ok(p.x > m.x + m.width / 2);
    assert.equal(p.hp, 200 - 2*damage);
  }
});

test('a crouching player stays low when releasing down under a lowered beam; a standing player cannot walk into it', () => {
  const run = scene(2), m = run.machines.find(m => m.kind === 'press'), p = run.player;
  run.enemies = [];
  p.x = m.x - m.width / 2 - 16;
  until(run, () => m.tick === 81);
  ticks(run, 9, { dir:1 });
  assert.ok(p.x < m.x - m.width / 2);
  ticks(run, 12, { dir:1,down:true });
  assert.ok(p.x > m.x - m.width / 2);
  run.step({});
  assert.ok(p.crawl);
  assert.equal(p.hp, 200);
});

test('bullets hit the moving plate, and clear the space under a raised press', () => {
  const run = scene(2), m = run.machines.find(m => m.kind === 'press');
  run.enemies = [];
  const x = m.x - m.width / 2;
  const ray = y => {
    const s = { x:x+3, vx:8, origin:x-5, y, ttl:10, friendly:true };
    run.traceBullet(s, x-5);
    return s.ttl;
  };
  assert.equal(ray(m.bottom-2), 0);
  assert.equal(ray(floor-20), 10);
  until(run, () => m.phase === 'hold');
  assert.equal(ray(floor-20), 0);
  assert.equal(ray(floor-10), 10);
});

test('hit-stop and death pause all machines, area retry resets every machine', () => {
  const run = scene(2), m = run.machines.find(m => m.kind === 'press');
  ticks(run, 35);
  run.freeze = 4;
  ticks(run, 4);
  assert.equal(m.tick, 35);
  assert.ok(run.machines.every(machine => machine.tick === 35));
  ticks(run, 70);
  assert.ok(run.machines.every(machine => machine.tick === 105));
  run.status = 'lost';
  ticks(run, 20);
  assert.equal(m.tick, 105);
  run.retry();
  assert.equal(run.machines[0].tick, 0);
  assert.ok(run.machines.every(machine => machine.tick === 0));
  assert.ok(!run.machines.includes(m));
});
