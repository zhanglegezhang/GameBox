'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const context = vm.createContext({});
for (const file of ['levels','equipment','machines','encounters','world']) {
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../ui/games/ironfist',file+'.js'),'utf8'),context);
}
const { Run, width, floor } = vm.runInContext('({Run:IronFistRun,width:CAMERA_WIDTH,floor:FLOOR_Y})',context);
function stage(index) {
  const run = new Run();
  run.enter(index);
  return run;
}
function tick(run, count, input = {}) {
  for (let i=0; i<count; i++) run.step(input);
}

test('三区铁架的两层都有支撑，上层奖励和敌人脚底对齐，巡逻及击退都留在钢板边内', () => {
  for (let index=0; index<3; index++) {
    const run = stage(index);
    const decks = run.zone.platforms.filter(p=>p.supportY!==undefined);
    const [upper] = decks.filter(p=>p.supportY!==floor);
    assert.ok(upper);
    const lower = decks.find(p=>p.supportY===floor && p.y===upper.supportY);
    assert.ok(lower);
    assert.ok(upper.left>=lower.left && upper.right<=lower.right);
    assert.ok(decks.every(p=>run.zone.floor.some(([l,r])=>l<=p.left && p.right<=r)));
    assert.ok(run.items.some(i=>i.y===upper.y && i.x>=upper.left && i.x<=upper.right));
    const guards = run.enemies.filter(e=>e.y!==floor);
    assert.ok(guards.length>0);
    for (const e of guards) {
      const deck=decks.find(p=>p.y===e.y && p.left<e.min && e.max<p.right);
      assert.ok(deck);
      const face=1, radius=7;
      assert.ok(e.min-deck.left>=radius && deck.right-e.max>=radius);
      run.hitFoe(e,{move:'bullet'},{power:1,push:800},e.x-30,face);
      for(let t=0;t<20;t++) {
        run.step();
        assert.ok(e.x>=deck.left+radius && e.x<=deck.right-radius);
        assert.equal(e.y,deck.y);
      }
    }
  }
});

test('车间进入同一位置能看见七人；一跳踏上下层，在顶点补跳可直达上层', () => {
  const run = stage(1), entry = 2580, west = entry-.39*width;
  const seen = run.enemies.filter(e=>e.x>=west && e.x<=west+width);
  assert.equal(seen.length,7);
  assert.equal(new Set(seen.map(e=>e.y)).size,3);
  for (const second of [false,true]) {
    const attempt = stage(1);
    attempt.enemies=[];
    attempt.player.x=2540;
    for(let t=0;t<60;t++) {
      attempt.step({dir:1,jump:t===0 || second && t===13});
      if (t>0 && attempt.player.grounded) break;
    }
    assert.equal(attempt.player.y,second?94:151);
    assert.ok(attempt.player.grounded && attempt.player.x>=2595);
  }
});

test('架板隔开上下层近战、手枪和投掷物，上穿时头先露出不会提前挨打，同层射击仍会命中', () => {
  const run = stage(1), p=run.player, guard=run.enemies.find(e=>e.kind==='suit' && e.y===94);
  run.enemies=[guard];
  p.x=guard.x-22; p.y=151;
  tick(run,48);
  assert.equal(guard.reaction,null);
  assert.equal(guard.action,null);
  const x=guard.x;
  const shot = () => ({kind:'bullet',x:x-10,origin:x+15,y:82,vx:-12,ttl:6,friendly:false});
  p.x=x-22; p.y=106; p.grounded=false;
  const hp=guard.hp;
  for (const move of ['jab','axeSpin','staffSlam']) {
    run.meleeHits({move,hit:new Set()},{power:12,push:0,reach:54},60,123,54,54);
    assert.equal(guard.hp,hp);
  }
  run.shots=[shot(),{kind:'bolt',x:p.x+2,y:82,vx:-2,ttl:4}];
  run.updateShots();
  assert.equal(p.hp,200);
  p.y=94; p.grounded=true;
  run.shots=[shot()];
  run.updateShots();
  assert.equal(p.hp,189);
  run.meleeHits({move:'jab',hit:new Set()},{power:12,push:0,reach:54},67,94);
  assert.equal(guard.hp,hp-12);
});

test('上层西装掉枪留在原钢板，架下经过不能拿，落在枪旁可以领取', () => {
  const run = stage(2), p=run.player, suit=run.enemies.find(e=>e.kind==='suit');
  run.enemies=[suit];
  run.hitFoe(suit,{move:'bullet'},{power:suit.hp,push:0});
  const gun=run.items.find(i=>i.kind==='gun');
  assert.equal(gun.y,96);
  assert.equal(run.defeated,1);
  p.x=gun.x; p.y=148; p.grounded=true;
  tick(run,5);
  assert.equal(gun.taken,false);
  p.y=96; p.grounded=true;
  run.step();
  assert.equal(p.weapon.kind,'gun');
  assert.ok(gun.taken);
});
