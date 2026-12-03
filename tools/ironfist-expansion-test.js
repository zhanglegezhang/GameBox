'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const runtime = vm.createContext({});
const root = path.join(__dirname,'../ui/games/ironfist');
for (const name of ['levels.js','equipment.js','machines.js','encounters.js','world.js']) {
  vm.runInContext(fs.readFileSync(path.join(root,name),'utf8'),runtime,{filename:name});
}
const {Run, floor, moves, pressDamage, weapon, shatterEnd} = vm.runInContext(
  `({Run:IronFistRun,floor:FLOOR_Y,moves:ENEMY_MOVES,pressDamage:PRESS_DAMAGE,
     weapon:freshWeapon,shatterEnd:SHATTER_START_TICKS+SHATTER_TICKS})`,runtime);

function advance(run, ticks, input = {}) {
  for (let i=0; i<ticks; i++) run.step(input);
}

function until(run, reached, input = {}, limit = 200) {
  for (let i=0; i<limit && !reached(); i++) run.step(input);
  assert.ok(reached(), `区 ${run.zoneIndex+1} 的坐标 ${run.player.x.toFixed(1)},${run.player.y.toFixed(1)} 未达到预期`);
}

function defeat(run, enemy) {
  run.hitFoe(enemy,{move:'stomp'},{power:enemy.hp,push:0},enemy.x-20);
}

test('铁锤工头的碎片散尽才开第三关东闸，后两道闸门承接体力和枪弹', () => {
  const run = new Run();
  run.enter(2,123,0,weapon('gun'));
  run.player.weapon.rounds = 17;
  run.player.x = run.zone.width-128;
  const foreman = run.enemies.find(e=>e.kind==='foreman');
  defeat(run,foreman);
  advance(run,shatterEnd-1,{dir:1});
  assert.equal(run.status,'bossFalling');
  assert.ok(run.gateLocked());
  run.step({dir:1});
  assert.equal(run.status,'active');
  assert.ok(!run.gateLocked() && !run.enemies.includes(foreman));
  assert.match(run.notice.text,/闸门已开/);
  until(run,()=>run.zoneIndex===3,{dir:1},60);

  for (const zone of [3,4]) {
    assert.deepEqual([run.player.hp,run.player.weapon.rounds],[123,17]);
    const guard = run.enemies.find(e=>e.gate);
    run.player.x = run.zone.width - 56;
    advance(run,6,{dir:1});
    assert.equal(run.zoneIndex,zone);
    defeat(run,guard);
    until(run,()=>run.zoneIndex===zone+1,{dir:1},30);
  }
  assert.deepEqual([run.zoneIndex,run.player.hp,run.player.weapon.rounds],[5,123,17]);
});

test('新增区域的守卫巡逻范围和补给落点都有实体支撑，本区重试恢复入口装备', () => {
  const run = new Run();
  for (const index of [3,4,5]) {
    run.enter(index,116,0,weapon('axe'));
    assert.equal(run.player.x,40);
    assert.ok(run.zone.landmarks.length>=5);
    for (const foe of run.enemies) {
      const spans=foe.y===floor ? run.zone.floor : run.zone.platforms.filter(p=>p.y===foe.y).map(p=>[p.left,p.right]);
      assert.ok(spans.some(([a,b])=>a<=foe.min && b>=foe.max), `${run.zone.name} ${foe.kind} ${foe.x}`);
    }
    for (const item of run.items) assert.equal(run.surface(item.x,item.y,item.y),item.y);
    run.player.weapon=null;
    run.takeHit(999,50,false);
    run.retry();
    assert.deepEqual([run.status,run.zoneIndex,run.player.x,run.player.hp,run.player.weapon.kind],['active',index,40,200,'axe']);
    assert.ok(run.enemies.every(foe=>foe.hp===foe.maxHp));
  }
});

test('冷却渠可以搭吊篮跨越，漏乘跌落会回到同一侧安全地面', () => {
  const run=new Run();
  run.enter(3);
  run.enemies=[];
  const basket=run.machines[0], p=run.player;
  const west=basket.from-15,east=basket.to+15;
  p.x=west-8;
  until(run,()=>p.riding===basket.id,{dir:1},20);
  until(run,()=>basket.phase==='right');
  advance(run,20,{dir:1});
  assert.ok(p.x>east && p.riding===null && p.grounded);
  assert.equal(p.hp,200);

  run.enter(3);
  run.enemies=[];
  const rider=run.player, next=run.machines[0];
  rider.x=west-64;
  until(run,()=>next.phase==='right');
  until(run,()=>rider.x>west,{dir:1});
  until(run,()=>rider.hp<200);
  assert.ok(rider.x<west && rider.grounded);
  assert.equal(rider.hp,182);
});

test('二段跳进冷却渠上层栈桥，可以拿补给并从上层抵达东岸', () => {
  const run=new Run();
  run.enter(3,173);
  run.enemies=[];
  const p=run.player;
  p.x=920;
  run.step({jumpTap:true,dir:1});
  advance(run,12,{dir:1});
  run.step({jumpTap:true,dir:1});
  assert.ok(run.events.includes('airJump'));
  until(run,()=>p.grounded&&p.y===105,{dir:1},45);
  until(run,()=>p.x>=1130,{dir:1});
  run.step({jumpTap:true,dir:1});
  until(run,()=>p.grounded&&p.y===111,{dir:1},50);
  until(run,()=>p.x>=1300,{dir:1});
  assert.ok(p.hp>173 && p.boost>0);
  assert.equal(p.riding,null);
});

test('跳上运料车并从车顶二段跳上货架，上层在压梁下压时可通行', () => {
  const run=new Run();
  run.enter(4);
  run.enemies=[];
  const [cart,press]=run.machines,p=run.player;
  p.x=cart.from-90;
  run.step({jumpTap:true,dir:1});
  until(run,()=>p.riding===cart.id,{dir:1},36);
  until(run,()=>cart.phase==='right');
  until(run,()=>p.x>=1400,{dir:1},20);
  assert.equal(p.riding,cart.id);
  run.step({jumpTap:true,dir:1});
  advance(run,12,{dir:1});
  run.step({jumpTap:true,dir:1});
  until(run,()=>p.grounded&&p.y===81,{dir:1},39);
  until(run,()=>p.x>=press.x-70,{dir:1});
  until(run,()=>press.phase==='hold');
  until(run,()=>p.x>press.x+45,{dir:1},50);
  assert.deepEqual([p.hp,p.y],[200,81]);
  until(run,()=>p.x>1945,{dir:1});
  assert.ok(p.boost>0);
});

test('转运场也可在地面趴过压梁，追入落点的普通敌人每次下压只受击一次', () => {
  const run=new Run();
  run.enter(4);
  const press=run.machines[1], p=run.player;
  const chaser=run.enemies.find(e=>e.kind==='brawler');
  run.enemies=[chaser];
  Object.assign(chaser,{x:press.x,min:press.x,max:press.x,delay:999});
  p.x=press.x-63;
  const hp=chaser.hp;
  until(run,()=>p.x>press.x+50,{down:true,dir:1},140);
  assert.equal(p.hp,200);
  assert.equal(p.y,floor);
  assert.equal(chaser.hp,hp-pressDamage);
});

test('装甲监工能正面挡轻击，重击破盾，背击降低到半血触发冲撞', () => {
  const run=new Run();
  run.enter(5);
  const boss=run.enemies.find(e=>e.kind==='overseer');
  run.enemies=[boss];
  const hit=(move,x,power=18)=>run.hitFoe(boss,{move},{power,push:0},x);
  const front=boss.x-30, rear=boss.x+30;
  hit('bullet',front);
  assert.equal(boss.hp,boss.maxHp);
  hit('jab',rear,18);
  assert.equal(boss.hp,boss.maxHp-18);
  hit('heavy',front);
  assert.ok(boss.shieldOpen>0);
  hit('bullet',front);
  assert.equal(boss.hp,boss.maxHp-36);
  hit('jab',rear,boss.hp-boss.maxHp/2);
  assert.equal(boss.hp,boss.maxHp/2);
  assert.ok(run.events.includes('armorPhase'));
  run.player.x=boss.x-102;
  until(run,()=>boss.action==='charge',{},130);
  const x=boss.x;
  advance(run,moves.charge.wind);
  assert.equal(boss.x,x);
  until(run,()=>boss.age>moves.charge.wind+moves.charge.active);
  assert.equal(run.player.hp,200-moves.charge.power);
  assert.ok(boss.x<x-90 && boss.struck);
  const hp=boss.hp;
  boss.shieldOpen=0;
  hit('bullet',boss.x+60);
  assert.equal(boss.hp,hp-18);
});

test('工头近身按横扫和震波交替出招，巡逻边界也会用震波应对中距离', () => {
  for (const atBoundary of [false, true]) {
    const run = new Run();
    run.enter(2);
    const boss = run.enemies.find(e => e.kind === 'foreman');
    run.enemies = [boss];
    if (atBoundary) boss.x = boss.min;
    Object.assign(run.player, { x: boss.x - (atBoundary ? 85 : 40), invuln: 600 });
    const turns = atBoundary ? [['slam', 36, 1, 54, 'slam']]
      : [['sweep', 27, 7, 40, 'slam'], ['slam', 36, 1, 54, 'sweep']];
    until(run, () => boss.action !== null);
    for (const [attack, wind, active, gap, next] of turns) {
      assert.equal(boss.action, attack);
      assert.equal(boss.age, 0);
      advance(run, wind);
      assert.equal(boss.age, wind);
      assert.equal(boss.struck, false);
      run.step();
      assert.equal(boss.struck, true);
      advance(run, active - 1);
      assert.equal(boss.age, wind + active);
      advance(run, gap - 1);
      assert.equal(boss.action, null);
      run.step();
      assert.equal(boss.action, next);
      assert.equal(boss.age, 0);
    }
  }
});

test('监工打完半血切换前的盾击，先冲撞一次，随后按距离选择盾击或冲撞', () => {
  const run = new Run();
  run.enter(5);
  const boss = run.enemies.find(e => e.kind === 'overseer');
  const p = run.player;
  run.enemies = [boss];
  boss.hp = boss.maxHp / 2 + 1;
  Object.assign(p, { x: boss.x - 35, invuln: 600 });
  until(run, () => boss.action === 'armoredBash');
  advance(run, 8);
  run.hitFoe(boss, { move: 'jab' }, { power: 1, push: 0 }, boss.x + 5);
  assert.ok(run.events.includes('armorPhase'));
  assert.equal(boss.hp, boss.maxHp / 2);
  assert.equal(boss.action, 'armoredBash');
  until(run, () => boss.age === 24);
  assert.equal(boss.struck, false);
  advance(run, 5);
  assert.ok(boss.struck);
  advance(run, 45);
  assert.equal(boss.action, null);
  run.step();
  assert.equal(boss.action, 'charge');
  assert.equal(boss.age, 0);
  const launchX = boss.x;
  advance(run, 30);
  assert.equal(boss.x, launchX);
  run.step();
  assert.ok(boss.x < launchX);
  until(run, () => boss.openingChargeDone);
  assert.equal(boss.age, 50);
  p.x = boss.x + 35;
  advance(run, 40);
  assert.equal(boss.action, 'charge');
  run.step();
  assert.equal(boss.action, null);
  advance(run, 15);
  assert.equal(boss.action, null);
  run.step();
  assert.equal(boss.action, 'armoredBash');
  p.x = boss.x + 85;
  until(run, () => boss.action === 'charge');
  assert.equal(boss.age, 0);
});

test('顶着装甲监工的冲撞可以格挡，跳过后也有反击时间', () => {
  for (const airborne of [true,false]) {
    const run=new Run();
    run.enter(5);
    const boss=run.enemies.find(e=>e.kind==='overseer');
    run.enemies=[boss];
    boss.hp=boss.maxHp/2;
    run.player.x=boss.x-74;
    run.player.face=1;
    until(run,()=>boss.action==='charge');
    advance(run,moves.charge.wind-8,airborne?{}:{guard:true});
    run.step(airborne?{jumpTap:true}:{guard:true});
    until(run,()=>boss.age>moves.charge.wind+moves.charge.active,airborne?{}:{guard:true});
    assert.equal(run.player.hp,airborne?200:196);
    assert.equal(boss.action,'charge');
  }
});

test('只有末关装甲监工碎片散尽才触发一次通关', () => {
  const run=new Run();
  run.enter(5);
  const boss=run.enemies.find(e=>e.kind==='overseer');
  defeat(run,boss);
  advance(run,shatterEnd-1,{dir:1});
  assert.equal(run.status,'bossFalling');
  assert.equal(boss.deathAge,shatterEnd-1);
  assert.ok(run.enemies.includes(boss));
  run.step();
  assert.ok(run.events.includes('win'));
  assert.ok(!run.enemies.includes(boss));
  assert.equal(run.status,'won');
  run.step();
  assert.ok(!run.events.includes('win'));
});
