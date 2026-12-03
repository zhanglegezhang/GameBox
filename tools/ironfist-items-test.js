'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const engine = vm.createContext({});
for (const file of ['levels.js', 'equipment.js', 'machines.js', 'encounters.js', 'world.js']) {
  const source = fs.readFileSync(path.join(__dirname, '../ui/games/ironfist', file), 'utf8');
  vm.runInContext(source, engine, { filename: file });
}
const Run = vm.runInContext('IronFistRun', engine);

function quiet(zone = 0) {
  const run = new Run();
  run.enter(zone);
  run.enemies.length = 0;
  return run;
}
function walk(run, dir, steps) {
  for (let i = 0; i < steps; i++) run.step({ dir });
}

test('空手从长棍下经过自动拾取，原地丢下不会吸回，E 或走开再返回可重新拾取', () => {
  const run = quiet(), p = run.player;
  const startingItems = run.items.length;
  walk(run, 1, 18);
  const staff = p.weapon;
  assert.equal(staff.kind, 'staff');
  run.step({ exchange: true });
  assert.equal(p.weapon, null);
  walk(run, 0, 90);
  assert.equal(p.weapon, null);
  assert.equal(run.nearbyWeapon().weapon, staff);
  assert.match(run.hint(), /E 捡回长棍/);
  run.step({ exchange: true });
  assert.equal(p.weapon, staff);
  run.step({ exchange: true });
  walk(run, 1, 8);
  assert.equal(p.weapon, null);
  walk(run, -1, 8);
  assert.equal(p.weapon, staff);
  assert.equal(run.items.length, startingItems);
});

test('附近优先交换，丢下后保留实弹与备用匣，换弹中主动丢下可中断动作', () => {
  const run = quiet(), p = run.player;
  p.x = 94;
  const gun = p.weapon = { kind:'gun', rounds:7, spare:1 };
  run.step({ exchange:true });
  assert.equal(p.weapon.kind, 'staff');
  assert.equal(run.nearbyWeapon().weapon, gun);
  run.step({ exchange:true });
  assert.equal(p.weapon, gun);
  walk(run, 1, 10);
  run.step({ heavy:true });
  assert.equal(p.action.move, 'gunReload');
  run.step({ exchange:true });
  assert.equal(p.action, null);
  assert.equal(p.weapon, null);
  walk(run, 0, 60);
  run.step({ exchange:true });
  assert.equal(p.weapon, gun);
  assert.deepEqual([gun.rounds, gun.spare], [7,1]);
});

test('桥下和上升穿过平台时不能隔层领取，高台上可取拳套与丢下的武器', () => {
  const run = quiet(1), p = run.player, glove = run.items.find(i => i.kind==='glove');
  p.x = glove.x;
  run.step();
  assert.equal(glove.taken,false);
  Object.assign(p, {y:98, grounded:false, vy:-3});
  run.step();
  assert.equal(glove.taken,false);
  Object.assign(p, {y:99, grounded:true, vy:0});
  run.step();
  assert.equal(glove.taken,true);
  assert.equal(p.boost,360);
  Object.assign(p, {weapon:{kind:'axe'},y:76,grounded:false,vy:1});
  run.step({exchange:true});
  const dropped = run.items.find(i => i.kind==='axe' && i.waitForExit);
  assert.equal(dropped.y,99);
  walk(run,0,25);
  assert.equal(p.y,99);
  assert.equal(p.weapon,null);
  run.step({exchange:true});
  assert.equal(p.weapon.kind,'axe');
});

test('断桥中间向近岸放置，落在箱顶的武器随箱碎落地，同位置面包仍独立收集', () => {
  const run = quiet(), p = run.player;
  for (const [x, expected] of [[548, 518], [590, 615]]) {
    Object.assign(p, {x, y:176, grounded:false, vy:1, weapon:{kind:'axe'}});
    run.step({exchange:true});
    const dropped = run.items.find(i => i.x===expected);
    assert.equal(dropped.kind,'axe');
    assert.equal(dropped.y,202);
  }
  const box = run.boxes[0];
  Object.assign(p, {x:box.x, y:box.y-24, grounded:true, vy:0, weapon:{kind:'gun', rounds:2, spare:0}});
  run.step({exchange:true});
  const gun = run.nearbyWeapon();
  assert.equal(gun.y,178);
  p.x -= 17;
  p.y = 202;
  assert.equal(run.nearbyWeapon(),null);
  run.hitBox(box,30,1);
  p.hp = 68;
  run.step();
  assert.equal(gun.y,202);
  assert.equal(p.hp,96);
  assert.equal(p.weapon,null);
  run.step({exchange:true});
  assert.equal(p.weapon.rounds,2);
});

test('命中停顿中按 E 只执行一次，受击硬直时不会丢失武器', () => {
  const run = quiet(), p = run.player;
  p.weapon = {kind:'axe'};
  p.stun = 4;
  run.step({exchange:true});
  assert.equal(p.weapon.kind,'axe');
  walk(run,0,4);
  run.freeze = 2;
  run.step({exchange:true});
  assert.equal(p.weapon.kind,'axe');
  walk(run,0,8);
  assert.equal(p.weapon,null);
  assert.equal(run.items.filter(i => !i.taken && i.kind==='axe' && i.x===p.x).length,1);
});
