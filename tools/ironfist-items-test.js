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
const {
  FLOOR_Y, PURSUIT_TRIGGER, PURSUIT_SPEED, COMBAT_TICKS_PER_SECOND, ENEMY_MOVES, spawnFoe
} = vm.runInContext('({FLOOR_Y,PURSUIT_TRIGGER,PURSUIT_SPEED,COMBAT_TICKS_PER_SECOND,ENEMY_MOVES,spawnFoe})',engine);

function quiet(zone = 0) {
  const run = new Run();
  run.enter(zone);
  run.enemies.length = 0;
  return run;
}
function walk(run, dir, steps) {
  for (let i = 0; i < steps; i++) run.step({ dir });
}

function putEnemy(run, x, traits = {}) {
  const foe = spawnFoe({kind:'brawler',x,min:x-12,max:x+12,...traits});
  run.enemies.push(foe);
  return foe;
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

test('六关常规道具合计 31 份，空箱照常打碎且补给箱只掉落一次', () => {
  const counts = [];
  let bread = 0;
  for (let index = 0; index < 6; index++) {
    const run = quiet(index);
    for (const box of run.boxes) {
      const before = run.items.length;
      run.hitBox(box,box.hp,1);
      run.hitBox(box,10,1);
      assert.ok(box.hp <= 0);
      assert.equal(run.items.length-before,box.drop ? 1 : 0);
    }
    counts.push(run.items.length);
    bread += run.items.filter(item => item.kind==='bread').length;
    assert.ok(run.items.every(item => run.surface(item.x,item.y,item.y) === item.y));
  }
  assert.deepEqual(counts,[6,6,4,5,6,4]);
  assert.equal(bread,20);
});

test('普通敌人被越过后会追出警戒范围和原巡逻区，守门人留在岗上，重试重建敌人', () => {
  const run = quiet(), p = run.player;
  run.items = [];
  const chaser = putEnemy(run,125);
  const guard = putEnemy(run,82,{gate:true});
  p.x = chaser.x+PURSUIT_TRIGGER-1;
  run.step();
  assert.ok(!chaser.pursuing);
  p.x = chaser.x+PURSUIT_TRIGGER+1;
  const before = chaser.x;
  run.step({dir:1});
  assert.ok(chaser.pursuing);
  assert.ok(Math.abs(chaser.x-before-PURSUIT_SPEED)<1e-8);
  const separation = p.x-chaser.x;
  walk(run,1,32);
  assert.ok(chaser.x>chaser.max && p.x-chaser.x<separation);
  assert.ok(!guard.pursuing && guard.x<=guard.max);
  run.status = 'lost';
  run.retry();
  assert.ok(run.enemies.every(e=>!e.pursuing && !e.weapon && !e.gloveTicks));
  assert.equal(run.passedX,run.player.x);
});

test('追击者会跳过有落点的短陷阱，在不可达的长断口前停下', () => {
  const street = quiet();
  street.boxes = [];
  street.items = [];
  const jumping = putEnemy(street,515);
  street.player.x = 758;
  let airborne = false;
  for (let step = 0; step < 55; step++) {
    street.step();
    airborne ||= jumping.y < FLOOR_Y;
  }
  assert.ok(airborne && jumping.x>603 && jumping.hp>0);

  const pump = quiet(3);
  pump.items = [];
  const ferry = pump.machines;
  pump.machines = [];
  const waiting = putEnemy(pump,1048);
  pump.player.x = 1420;
  walk(pump,0,100);
  assert.ok(waiting.pursuing && waiting.hp>0);
  assert.ok(waiting.x>=1052 && waiting.x<=1060);
  assert.equal(waiting.y,FLOOR_Y);
  pump.machines = ferry;
  let rodeFerry = false;
  for (let step = 0; step < 110; step++) {
    pump.step();
    rodeFerry ||= waiting.pursuitRide === ferry[0].id;
  }
  assert.ok(rodeFerry && waiting.x>1256 && waiting.hp>0);
});

test('抢同一件时主角优先，敌人随后可拾取丢下的可用武器，钥匙和遭遇奖励留在原处', () => {
  const run = quiet(), p = run.player;
  const foe = putEnemy(run,461);
  foe.pursuing = true;
  p.x = 470;
  const staff = {kind:'staff',x:463,y:FLOOR_Y,taken:false};
  const key = {kind:'gateKey',x:462,y:FLOOR_Y,taken:false,encounterReward:true};
  const eventBread = {kind:'bread',x:462,y:FLOOR_Y,taken:false,encounterReward:true};
  run.items = [staff];
  run.step();
  assert.equal(p.weapon.kind,'staff');
  assert.ok(staff.taken && !foe.weapon);
  foe.hp -= 6;
  p.x = 490;
  const axe = {kind:'axe'};
  const dropped = run.placeWeapon(axe,463,FLOOR_Y,true);
  run.items.push(key,eventBread);
  run.step();
  assert.equal(foe.weapon,axe);
  assert.ok(dropped.taken && !key.taken && !eventBread.taken);
});

test('敌人吃面包最多恢复 28 点，拳套提高近战伤害且每次拾取重新计时 30 秒', () => {
  const run = quiet(), p = run.player, foe = putEnemy(run,220);
  p.x = 380;
  foe.hp = 50;
  run.items = [
    {kind:'bread',x:220,y:FLOOR_Y,taken:false},
    {kind:'glove',x:222,y:FLOOR_Y,taken:false}
  ];
  run.step();
  assert.equal(foe.hp,78);
  run.step();
  const duration = 30*COMBAT_TICKS_PER_SECOND;
  assert.equal(foe.gloveTicks,duration);
  walk(run,0,8);
  run.items.push({kind:'glove',x:foe.x,y:FLOOR_Y,taken:false});
  run.step();
  assert.equal(foe.gloveTicks,duration);

  p.x = foe.x+21;
  Object.assign(foe,{face:1,action:'punch',age:ENEMY_MOVES.punch.wind,struck:false});
  run.step();
  assert.equal(p.hp,200-Math.round(ENEMY_MOVES.punch.power*1.2));
  Object.assign(foe,{passive:true,action:null});
  walk(run,0,foe.gloveTicks-1);
  assert.equal(foe.gloveTicks,1);
  run.step();
  assert.equal(foe.gloveTicks,0);
});

test('追击者用长棍够到更远的主角，消防斧提高伤害', () => {
  for (const [kind,distance,power] of [['staff',41,9],['axe',28,12]]) {
    const run = quiet(), p = run.player, foe = putEnemy(run,210);
    run.items = [];
    p.x = foe.x+distance;
    Object.assign(foe,{pursuing:true,weapon:{kind},face:1,action:'punch',age:ENEMY_MOVES.punch.wind});
    run.step();
    assert.equal(p.hp,200-power);
  }
});

test('敌人射击和换弹消耗原枪的弹药，落坑后只在岸边掉回一把', () => {
  const run = quiet(), p = run.player, foe = putEnemy(run,235);
  const gun = {kind:'gun',rounds:2,spare:1};
  run.items = [{kind:'gun',weapon:gun,x:235,y:FLOOR_Y,taken:false}];
  p.x = 377;
  run.step();
  assert.equal(foe.weapon,gun);
  let shots = 0;
  for (let step = 0; step < 350 && gun.spare; step++) {
    run.step();
    if (run.events.includes('shot')) shots++;
  }
  assert.equal(shots,2);
  assert.deepEqual([gun.rounds,gun.spare],[30,0]);
  Object.assign(foe,{x:525,y:FLOOR_Y,action:null,delay:100});
  p.x = 459;
  run.hitFoe(foe,{move:'bullet'},{power:1,push:120},p.x,1);
  walk(run,0,45);
  assert.equal(foe.hp,0);
  assert.equal(run.defeated,1);
  const drops = run.items.filter(i=>!i.taken && i.weapon===gun);
  assert.equal(drops.length,1);
  assert.ok(drops[0].x<530 && drops[0].y===FLOOR_Y);
  assert.deepEqual([gun.rounds,gun.spare],[30,0]);
});
