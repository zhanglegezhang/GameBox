'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname,'../ui/games/ironfist');
const page = fs.readFileSync(path.join(root,'index.html'),'utf8');
const context = vm.createContext({});
for (const [, name] of page.matchAll(/<script defer src="([^"]+)"><\/script>/g)) {
  if (name === 'game.js') break;
  vm.runInContext(fs.readFileSync(path.join(root,name),'utf8'),context,{filename:name});
}
const {Run,floor} = vm.runInContext('({Run:IronFistRun,floor:FLOOR_Y})',context);

function scene(index,x,keep,{y=floor,hp=200,weapon=null}={}) {
  const run = new Run();
  run.enter(index,hp,0,weapon);
  run.enemies = run.enemies.filter(keep);
  Object.assign(run.player,{x,y,safeX:x});
  return run;
}

function roles(...names) {
  return enemy=>names.includes(enemy.encounterRole);
}

function advance(run,count,input={}) {
  for (let i=0;i<count;i++) run.step(typeof input === 'function' ? input() : input);
}

function until(run,done,input={},limit=180) {
  for (let i=0;i<limit && !done();i++) advance(run,1,input);
  assert.ok(done(),'condition did not occur in time');
}

function finishFoe(run,e) {
  run.hitFoe(e,{move:'bullet'},{power:e.hp,push:0});
}

function parleyScene() {
  const run=scene(0,1325,roles('parley'),{hp:151,weapon:{kind:'staff'}});
  until(run,()=>run.encounters.maintenance.phase === 'pleading',{light:true});
  return run;
}

test('6 放过半血的小混混会打开一条可登上的维修侧路',()=>{
  const run=parleyScene(), p=run.player, e=run.enemies[0], door=run.encounters.maintenance;
  const middle=(door.left+door.right)/2;
  assert.ok(e.hp > 0 && e.hp <= e.maxHp/2);
  assert.equal(e.encounterPose,'surrender');
  assert.equal(p.queued,null);
  assert.equal(run.surface(middle,door.y,door.y),null);
  until(run,()=>Math.abs(p.x-middle)<3,()=>({dir:1,down:p.x>1432 && p.x<1530}));
  until(run,()=>door.phase==='open');
  assert.equal(run.surface(middle,door.y,door.y),door.y);
  assert.equal(run.defeated,0);
  const bread=run.items.find(item=>item.x===middle && item.kind==='bread');
  assert.equal(bread.taken,false);
  run.step({jumpTap:true});
  until(run,()=>bread.taken);
  assert.equal(p.hp,179);
});

test('6 投降后继续攻击，混混恢复战斗，侧门和面包保持关闭',()=>{
  const run=parleyScene(), door=run.encounters.maintenance;
  until(run,()=>door.phase==='refused',{light:true});
  assert.equal(run.enemies[0].encounterPose,null);
  advance(run,25,{dir:1});
  assert.equal(run.surface((door.left+door.right)/2,door.y,door.y),null);
});

test('18 装晕混混只在背面爬近，可以回头格挡他的反击',()=>{
  const run=scene(0,2725,roles('feign'),{weapon:{kind:'staff'}});
  const e=run.enemies[0], p=run.player;
  run.step({light:true});
  advance(run,18);
  assert.equal(e.encounterPose,'feign');
  assert.equal(e.deathAge,null);
  assert.equal(run.defeated,0);
  const downAt=e.x;
  run.step({dir:-1});
  advance(run,10);
  assert.ok(e.x < downAt-10);
  const stoppedAt=e.x;
  run.step({dir:1});
  advance(run,12);
  assert.equal(e.x,stoppedAt);
  run.step({dir:-1});
  until(run,()=>e.action==='quickPunch');
  run.step({dir:1});
  assert.equal(p.face,1);
  until(run,()=>run.events.includes('block'),{guard:true});
  assert.equal(p.hp,199);
});

test('2 跃上运料车截住混混，拾到钥匙即可绕过闸口战斗',()=>{
  const run=scene(0,6600,roles('keyRunner','freightGuard'),{weapon:{kind:'axe'}});
  const p=run.player, runner=run.encounters.foe('keyRunner');
  const guard=run.encounters.foe('freightGuard');
  advance(run,12,{dir:1});
  run.step({dir:1,jumpTap:true});
  const cart=run.machines.find(m=>m.id===run.encounters.freight.cart);
  const towardRunner=()=>Math.abs(runner.x-p.x)>24 ? Math.sign(runner.x-p.x) : 0;
  until(run,()=>p.riding===cart.id,()=>({dir:towardRunner()}),42);
  until(run,()=>runner.hp===0,()=>({dir:towardRunner(),light:true}),66);
  assert.equal(run.encounters.freight.missed,false);
  const key=run.encounters.freight.key;
  assert.equal(key.riding,cart.id);
  assert.equal(run.gateLocked(),true);
  until(run,()=>key.taken,()=>({dir:Math.sign(key.x-p.x)}),40);
  assert.equal(run.gateLocked(),false);
  assert.equal(guard.passive,true);
  assert.equal(guard.hp,guard.maxHp);
  assert.equal(run.items.filter(i=>i.kind==='gateKey').length,1);
});

test('2 追丢后有接应枪手，钥匙落进断口时回到可拾取地面且只生成一次',()=>{
  const run=scene(0,6668,roles('keyRunner','freightGuard'));
  until(run,()=>run.encounters.freight.missed);
  const guard=run.encounters.foe('freightGuard');
  const runner=run.encounters.foe('keyRunner');
  assert.equal(guard.passive,false);
  finishFoe(run,runner);
  const key=run.encounters.freight.key;
  Object.assign(key,{x:6140,y:floor,riding:null});
  advance(run,4);
  assert.equal(run.surface(key.x,key.y,key.y),floor);
  run.player.x=key.x;
  until(run,()=>key.taken);
  assert.equal(run.gateLocked(),true);
  finishFoe(run,guard);
  assert.equal(run.gateLocked(),false);
  assert.equal(run.items.filter(i=>i.kind==='gateKey').length,1);
});

test('17 在油面松开方向仍滑动，低姿态可穿过持盾工，腾空清除惯性',()=>{
  const run=scene(1,1108,e=>e.x===1226), p=run.player, shield=run.enemies[0];
  advance(run,18,{dir:1});
  assert.ok(p.x<shield.x);
  advance(run,16,{dir:1,down:true});
  assert.ok(p.x>shield.x+10);
  const before=p.x;
  run.step();
  assert.ok(p.x>before+1);
  run.step({jumpTap:true});
  assert.ok(p.y<floor && !p.grounded);
  assert.equal(p.oilVelocity,null);
  const enemyRun=scene(1,1175,e=>e.x===1117), bruiser=enemyRun.enemies[0];
  advance(enemyRun,22);
  const x=bruiser.x;
  enemyRun.player.x=1350;
  advance(enemyRun,8);
  assert.ok(bruiser.x>x+3);
});

test('13 壮汉踩上松动栈桥先有警示，随后双方一起落到下层，重试恢复桥面',()=>{
  const run=scene(1,2725,roles('bridgeBruiser'),{y:94});
  const p=run.player, e=run.enemies[0], bridge=run.encounters.looseDeck;
  until(run,()=>run.events.includes('bridgeCreak'));
  assert.equal(bridge.phase,'warning');
  assert.equal(run.surface(p.x,94,94),94);
  until(run,()=>bridge.phase==='down');
  assert.equal(run.surface(p.x,94,94),null);
  assert.equal(run.surface(bridge.left-4,94,94),94);
  until(run,()=>p.y===151 && e.y===151);
  assert.equal(p.hp,200);
  run.status='lost';
  run.retry();
  assert.equal(run.surface(2725,94,94),94);
  assert.equal(run.encounters.looseDeck.phase,'ready');
});

test('7 推箱后可逐个跳过冷却渠，漂箱补给在第二只箱上',()=>{
  const run=scene(3,949,()=>false,{hp:151}), p=run.player;
  const [west,east]=run.encounters.floats;
  until(run,()=>west.released && east.released,{dir:1});
  run.step({jumpTap:true,dir:1});
  until(run,()=>p.riding===west.id,()=>({dir:p.x<west.x-2 ? 1 : 0}),40);
  until(run,()=>west.x===west.stop && east.x===east.stop);
  const bread=run.items.find(i=>i.riding===east.id);
  assert.equal(bread.taken,false);
  run.step({jumpTap:true,dir:1});
  until(run,()=>p.riding===east.id,()=>({dir:p.x<east.x-2 ? 1 : 0}),40);
  assert.equal(bread.taken,true);
  assert.equal(p.hp,179);
  run.step({jumpTap:true,dir:1});
  until(run,()=>p.x>=1256 && p.grounded && p.riding===null,{dir:1},42);
  assert.equal(p.y,floor);
});

test('14 持盾工拾起空枪，扣三下空扳机后捡回盾牌',()=>{
  const run=scene(1,5150,roles('gunGuard')), e=run.enemies[0];
  let clicks=0, firstShieldX;
  until(run,()=>e.gunPhase==='done',()=>{
    if (run.events.includes('dryFire')) clicks++;
    if (e.shieldX!=null) firstShieldX=e.shieldX;
    assert.equal(run.events.includes('shot'),false);
    return {};
  },160);
  assert.equal(clicks,3);
  assert.equal(e.kind,'shield');
  assert.equal(e.x,firstShieldX);
  const gun=run.items.filter(i=>!i.taken && i.weapon?.kind==='gun');
  assert.equal(gun.length,1);
  assert.equal(gun[0].weapon.rounds,0);
});

test('14 丢有弹的手枪会被持盾工捡到，枪内弹量随每次射击消耗',()=>{
  const run=scene(1,5240,roles('gunGuard'),{weapon:{kind:'gun',rounds:2,spare:0}});
  const e=run.enemies[0];
  run.step({exchange:true});
  until(run,()=>e.gunPhase==='armed');
  assert.equal(e.kind,'suit');
  assert.equal(e.takenGun.rounds,2);
  until(run,()=>e.takenGun.rounds===1);
  assert.ok(run.events.includes('shot'));
  finishFoe(run,e);
  const loaded=run.items.filter(i=>!i.taken && i.kind==='gun' && i.weapon?.rounds>0);
  assert.equal(loaded.length,1);
  assert.equal(loaded[0].weapon.rounds,1);
  assert.equal(loaded[0].weapon.spare,0);
});

test('20 三声铃后放出蒸汽，守卫爬上避险架，落伍只受一次伤',()=>{
  const run=scene(2,2775,roles('evacuate')), s=run.encounters.steam, p=run.player;
  let bells=0;
  until(run,()=>s.phase==='done',()=>{
    if (run.events.includes('steamBell')) bells++;
    return {};
  });
  assert.equal(bells,3);
  assert.ok(run.enemies.every(e=>e.sheltered && e.y===s.shelf.y));
  assert.deepEqual([p.hp,p.x,p.y],[178,s.safeX,floor]);
  advance(run,60);
  assert.equal(p.hp,178);
  assert.equal(run.surface(p.x,p.y,p.y),p.y);
});

test('20 警报后及时钻进检修通道可带着原有体力通过',()=>{
  const run=scene(2,2768,roles('evacuate')), p=run.player;
  until(run,()=>p.x>2948,()=>({dir:1,down:p.x>2848}),120);
  until(run,()=>run.encounters.steam.phase==='done');
  assert.equal(run.encounters.steam.hit,false);
  assert.equal(p.hp,200);
});

test('16 攀爬者露头时可被打落并撞到搭梯同伙',()=>{
  const run=scene(4,1509,roles('ladderBase','ladderClimber'),{y:130,weapon:{kind:'staff'}});
  const [base,climber]=run.enemies, l=run.encounters.ladder;
  until(run,()=>l.phase==='climb' && climber.y<156);
  assert.equal(base.encounterPose,'kneel');
  run.step({light:true});
  until(run,()=>l.phase==='broken');
  assert.ok(climber.hp>0 && climber.hp<climber.maxHp);
  until(run,()=>climber.y===floor && base.hp<base.maxHp);
  assert.equal(base.encounterPose,null);
  assert.equal(run.defeated,0);
});

test('3 从合适站位能让投掷手的废铁先打歪同伙的盾，无盾时飞向玩家',()=>{
  for (const protectedByShield of [true,false]) {
    const run=scene(5,1901,roles('scrapThrower',...(protectedByShield ? ['scrapShield'] : [])));
    const p=run.player, guard=run.encounters.foe('scrapShield');
    until(run,()=>run.shots.some(s=>s.gravity>0));
    until(run,()=>protectedByShield ? run.encounters.scrap.used : p.hp<200);
    if (protectedByShield) {
      assert.equal(p.hp,200);
      assert.ok(guard.shieldOpen>0 && guard.stun>0);
      assert.equal(run.defeated,0);
    } else {
      assert.equal(p.hp,190);
    }
  }
});
