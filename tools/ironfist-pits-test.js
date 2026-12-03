'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const runtime = vm.createContext({});
const dir = path.join(__dirname,'../ui/games/ironfist');
for (const name of ['levels.js','equipment.js','machines.js','encounters.js','world.js','pit-motion.js']) {
  vm.runInContext(fs.readFileSync(path.join(dir,name),'utf8'),runtime,{filename:name});
}
const {Run,floor,spawn,hitHeight,foeRadius,reaction,freshWeapon} = vm.runInContext(
  `({Run:IronFistRun,floor:FLOOR_Y,spawn:spawnFoe,hitHeight:pitContactHeight,foeRadius,
     reaction:reactionPitActor,freshWeapon})`,runtime);
const pitCases = [
  [0,'spikes',24,525],
  [2,'slag',30,869],
  [3,'current',18,2365],
  [4,'roller',24,3245]
];

function create(index) {
  const run = new Run();
  run.enter(index);
  const p = run.player, trap = run.zone.traps[0];
  run.items = [];
  return {run,p,trap};
}

function until(run, done, input = {}, max = 130) {
  for (let i=0; i<max && !done(); i++) run.step(input);
  assert.ok(done(), `第 ${run.zoneIndex+1} 关，主角 ${run.player.x.toFixed(1)}, ${run.player.y.toFixed(1)}`);
}

function cross(run, trap, side) {
  const p = run.player;
  p.x = (side<0 ? trap.left : trap.right) + 16*side;
  run.step({jump:true,dir:-side});
  until(run,()=>p.grounded && (side<0 ? p.x>trap.right : p.x<trap.left),{dir:-side});
  assert.equal(p.hp,200);
}

for (const [index,kind,damage,guardX] of pitCases) {
  test(`第 ${index+1} 关的 ${kind} 可双向跳过，踩空后只扣 ${damage} 并回原岸`, () => {
    for (const side of [-1,1]) {
      const {run,p,trap} = create(index);
      assert.equal(trap.kind,kind);
      assert.ok(run.zone.floor.some(([,right])=>right===trap.left));
      assert.ok(run.zone.floor.some(([left])=>left===trap.right));
      run.enemies = [];
      cross(run,trap,side);
      const edge = side<0 ? trap.left : trap.right;
      Object.assign(p,{x:edge+side*50,y:floor,vy:0});
      // A stale saved point from the other bank can't pull the player through the obstruction.
      p.safeX = side<0 ? trap.right+30 : trap.left-30;
      until(run,()=>p.hp<200,{dir:-side});
      assert.equal(p.hp,200-damage);
      assert.ok(run.events.includes(kind));
      assert.ok(p.pitReturn && p.y>floor && !p.grounded);
      const contact=run.frame;
      const splash=run.pitBodies[0];
      assert.equal(splash.start,contact);
      assert.equal(splash.trap,trap);
      assert.equal(run.pitBodies.length,1);
      run.step({jump:true,dir:-1,heavy:true,exchange:true});
      if (kind==='current') {
        const midstream={...splash,x:(trap.left+trap.right)/2};
        const swept=reaction(midstream,contact+12);
        assert.ok(swept.x>midstream.x && swept.y>midstream.y);
      }
      until(run,()=>!p.pitReturn);
      assert.ok((p.x-edge)*side>=26 && p.y===floor && p.grounded);
      assert.equal(run.frame-contact,trap.reactionTicks);
      assert.equal(p.pitRise,run.frame);
      assert.ok(!p.action && !p.queued && !p.jumpBuffer);
      for (let i=0; i<100; i++) run.step();
      assert.equal(p.hp,200-damage);
    }
  });

  test(`第 ${index+1} 关原有敌人被主角从左右岸击落，触到 ${kind} 即死亡且只计一次`, () => {
    for (const side of [-1,1]) {
      const {run,p,trap} = create(index);
      const guard = run.enemies.find(e=>e.x===guardX);
      assert.ok(guard, '需要一名能被击落的实际关卡敌人');
      const e = side<0 ? guard : spawn({kind:guard.kind,x:trap.right+4,min:trap.right+2,max:trap.right+40,gate:true});
      run.enemies = [e];
      p.face = -side;
      p.x = e.x+side*20;
      e.face = side;
      run.step({heavy:true});
      until(run,()=>!!e.pitFall,{},80);
      assert.ok(e.hp > 0 && e.hp < e.maxHp);
      assert.ok(e.y < hitHeight(trap,e.x,foeRadius(e.kind),run.frame));
      assert.equal(run.defeated,0);
      until(run,()=>e.hp===0,{},40);
      assert.ok(e.y >= hitHeight(trap,e.x,foeRadius(e.kind),run.frame));
      assert.ok(run.events.includes(kind));
      assert.equal(run.defeated,1);
      assert.equal(run.pitBodies.length,1);
      const contact=run.pitBodies[0].start;
      assert.equal(contact,run.frame);
      assert.equal(reaction(run.pitBodies[0],contact).pitPose.progress,.55);
      assert.equal(run.gateLocked(),false);
      assert.equal(p.hp,200);
      if (e.kind==='suit') {
        const guns = run.items.filter(it=>it.kind==='gun');
        assert.equal(guns.length,1);
        assert.ok(side<0 ? guns[0].x<trap.left : guns[0].x>trap.right);
        assert.equal(run.surface(guns[0].x,floor,floor),floor);
        if (!p.weapon) {
          p.x = guns[0].x;
          run.step({exchange:true});
        }
        assert.equal(p.weapon?.kind,'gun');
      }
      until(run,()=>!run.enemies.includes(e));
      assert.equal(run.defeated,1);
      assert.equal(run.pitBodies.length,1);
      until(run,()=>!run.pitBodies.length);
      assert.equal(run.frame-contact,trap.reactionTicks+1);
    }
  });
}

test('普通巡逻、盾牌格挡及范围不足的击退均不会把敌人送进尖刺', () => {
  const {run,p,trap} = create(0);
  const shield = spawn({kind:'shield',x:trap.left-2,min:trap.left-16,max:trap.left-1});
  run.enemies = [shield];
  p.x = shield.x-20;
  run.hitFoe(shield,{move:'jab'},{power:10,push:15},p.x,1);
  assert.equal(shield.recoil,null);
  assert.equal(shield.hp,shield.maxHp);
  shield.x = trap.left-16;
  shield.shieldOpen = 30;
  run.hitFoe(shield,{move:'jab'},{power:10,push:7},shield.x-25,1);
  until(run,()=>!shield.recoil);
  assert.ok(shield.hp>0 && !shield.pitFall && shield.x<trap.left);
  shield.x = trap.left-2;
  run.hitFoe(shield,{move:'press'},{power:10,push:15},shield.x-25,1);
  until(run,()=>!shield.recoil);
  assert.ok(shield.hp>0 && !shield.pitFall && shield.x<trap.left);
  p.x = trap.right-10;
  for (let i=0; i<110; i++) run.step();
  assert.ok(shield.hp>0 && shield.x<trap.left);
});

test('主角受击掉进熔渣会分别结算攻击和陷阱伤害，体力归零后能重试本关', () => {
  const {run,p,trap} = create(2);
  run.enemies = [];
  p.hp=35; p.x=trap.left-2; p.safeX=trap.left-40;
  run.takeHit(6,p.x-10,false);
  assert.equal(p.hp,29);
  until(run,()=>p.hp===0);
  assert.ok(run.events.includes('slag') && p.pitReturn && run.status==='active');
  const contact=run.frame;
  until(run,()=>run.status==='lost');
  assert.ok(p.hp===0 && p.x<trap.left);
  assert.equal(run.frame-contact,trap.reactionTicks);
  run.retry();
  assert.equal(run.zoneIndex,2);
  assert.equal(run.player.hp,200);
  assert.equal(run.pitBodies.length,0);
});

test('三种武器回岸后仍在手，落坑期间的换枪和攻击输入不会补发', () => {
  for (const kind of ['staff','gun','axe']) {
    const {run,p,trap}=create(3);
    run.enemies=[];
    p.x=trap.left-24;
    p.weapon=freshWeapon(kind);
    if (kind==='gun') Object.assign(p.weapon,{rounds:14,spare:1});
    const original={...p.weapon};
    until(run,()=>!!p.pitReturn,{dir:1});
    const held=run.pitBodies[0].actor.weapon;
    assert.equal(held.kind,kind);
    until(run,()=>!p.pitReturn,{jumpTap:true,heavy:true,exchange:true});
    assert.deepEqual({...p.weapon},original);
    assert.equal(run.items.length,0);
    assert.ok(!p.action && !p.queued && !p.jumpBuffer);
    until(run,()=>run.frame-p.pitRise===4);
    run.step({dir:-1,jumpTap:true});
    assert.equal(p.pitRise,null);
    assert.equal(p.grounded,false);
  }
});

test('上方栈桥的落脚碰撞和主冷却渠的吊篮依然可以托住主角', () => {
  for (const index of [2,3,4]) {
    const {run,p,trap}=create(index);
    run.enemies=[];
    const bridge = run.zone.platforms.find(d=>d.left<=trap.left && d.right>trap.right);
    assert.ok(bridge);
    Object.assign(p,{x:(trap.left+trap.right)/2,y:bridge.y-6,vy:0,grounded:false});
    until(run,()=>p.grounded);
    assert.deepEqual([p.y,p.hp],[bridge.y,200]);
  }
  const {run,p} = create(3), ferry = run.machines[0];
  run.enemies = [];
  p.x = ferry.from-24;
  until(run,()=>p.riding===ferry.id,{dir:1});
  until(run,()=>ferry.phase==='right');
  assert.equal(p.hp,200);
});
