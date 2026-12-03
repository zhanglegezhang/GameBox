'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const game = path.resolve(__dirname, '../ui/games/ironfist');
const context = vm.createContext({});
for (const name of ['levels', 'equipment', 'machines', 'encounters', 'world']) {
  vm.runInContext(fs.readFileSync(path.join(game, name + '.js'), 'utf8'), context, { filename:name });
}
const { IronFistRun, spawnFoe, freshWeapon, createMachine, FLOOR_Y } =
  vm.runInContext('({ IronFistRun, spawnFoe, freshWeapon, createMachine, FLOOR_Y })', context);

function arena() {
  const run = new IronFistRun();
  run.zone = { ...run.zone, floor:[[0,800]], ducts:[], platforms:[] };
  run.enemies = [];
  run.machines = [];
  run.boxes = [];
  run.items = [];
  run.player.x = 200;
  return run;
}

function step(run, ticks, input) {
  for (let i = 0; i < ticks; i++) run.step(input);
}

function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) < .001, actual + ' expected ' + expected);
}

function target(run, x) {
  const enemy = spawnFoe({ kind:'bruiser', x, min:x, max:x });
  enemy.delay = 999;
  run.enemies.push(enemy);
  return enemy;
}

test('原地与向左右移动时，单跳27帧高80.8，顶点补跳再升45且最多一次', () => {
  for (const dir of [-1,0,1]) for (const double of [false,true]) {
    const run = arena(), p = run.player, x = p.x;
    let apex = FLOOR_Y, launches = 0, landing = 0;
    for (let t = 1; t <= 45; t++) {
      if (t === 14) close(FLOOR_Y - p.y, 80.8);
      run.step({ dir, jump:t === 1 || (double && (t === 14 || t === 20)) });
      apex = Math.min(apex, p.y);
      if (run.events.includes('jump')) launches++;
      if (p.grounded) { landing=t; break; }
    }
    assert.equal(landing,double ? 40 : 27);
    assert.equal(launches,double ? 2 : 1);
    close(FLOOR_Y - apex,double ? 125.8 : 80.8);
    close(p.x - x,dir * 118 * landing / 27);
    assert.ok(p.airJumpReady);
  }
});

test('按住空格与键盘自动重复不会连跳，真实松开再按即使在相邻两帧也能补跳', () => {
  const run = arena();
  let launches=0;
  for (let i=0; i<65; i++) {
    run.step({jump:true});
    if (run.events.includes('jump')) launches++;
  }
  assert.equal(launches,1);

  // Drive the production key handler and input sampler, including press-release events between ticks.
  const element = { addEventListener() {} }, window = { addEventListener() {} };
  const ui = vm.createContext({ window, parent:window, runUnderTest:run,
    document:{ getElementById:()=>element, addEventListener(){} },
    IronFistRenderer:class {}, IronFistAudio:class {unlock(){}} });
  vm.runInContext(fs.readFileSync(path.join(game,'game.js'),'utf8'),ui);
  const keys = vm.runInContext("viewMode='play'; run=runUnderTest; ({handleKey,getInput})",ui);
  keys.handleKey(' ',true,false);
  run.step(keys.getInput());
  assert.ok(run.events.includes('jump'));
  keys.handleKey(' ',false,false);
  keys.handleKey(' ',true,false);
  run.step(keys.getInput());
  assert.ok(run.events.includes('airJump'));
  for (let i=0; i<45; i++) {
    keys.handleKey(' ',true,true);
    run.step(keys.getInput());
    assert.ok(!run.events.includes('jump'));
  }
});

test('走下高台可以补跳一次，次数耗尽后临落地按键可缓冲为下一次地面跳', () => {
  const run = arena(), p = run.player;
  run.zone.platforms.push({left:150, right:199, y:96});
  Object.assign(p,{x:196,y:96});
  step(run,6,{dir:1});
  assert.ok(!p.grounded && p.coyote===0);
  const launchY=p.y;
  run.step({jump:true});
  assert.ok(run.events.includes('airJump'));
  let peak=p.y;
  for(let i=0; i<70 && p.y<FLOOR_Y-30; i++) {
    run.step();
    peak=Math.min(peak,p.y);
  }
  close(launchY-peak,45);
  assert.ok(!p.grounded);
  run.step({jump:true});
  assert.ok(!run.events.includes('airJump'));
  for (let i=0; i<5 && !p.grounded; i++) run.step();
  assert.ok(p.grounded);
  run.step();
  assert.ok(run.events.includes('jump') && !run.events.includes('airJump'));
  assert.ok(p.airJumpReady);
});

test('二跳保留本次腾空的轻击和踩踏次数，徒手 K、长棍 K2 各只结算一次', () => {
  const run=arena(), p=run.player;
  const stomped=target(run,p.x);
  run.step({jump:true});
  run.step({light:true});
  for(let i=0; i<50 && !p.stompSpent; i++) run.step();
  assert.ok(p.stompSpent && p.airLight && !p.grounded);
  run.step({jump:true});
  while(run.freeze) run.step();
  run.step();
  assert.equal(p.airJumpReady,false);
  assert.equal(p.airLight,true);
  assert.equal(p.stompTarget,stomped);
  const healthAfterStomp=stomped.hp;
  step(run,50);
  assert.equal(stomped.hp,healthAfterStomp);
  for (const weapon of [null,'staff']) {
    const r=arena(), foe=target(r,r.player.x+24);
    r.player.weapon=weapon && freshWeapon(weapon);
    let previous=foe.hp, hits=0;
    for(let t=1; t<=85; t++) {
      r.step({jump:t===1 || t===14 || t===30, heavy:t===25});
      if (t===25) assert.equal(r.player.action.move,weapon ? 'staffSlam' : 'dive');
      if (foe.hp!==previous) {
        if(weapon) assert.ok(r.player.grounded && r.events.includes('staffImpact'));
        previous=foe.hp;
        hits++;
      }
    }
    assert.equal(hits,1);
    assert.equal(foe.maxHp-foe.hp,weapon ? 30 : 18);
  }
});

test('低管内趴姿不能起跳，受击和格挡不能触发空中补跳', () => {
  const run=arena(), p=run.player;
  run.zone.ducts=[{left:150,right:250,bottom:FLOOR_Y-16}];
  run.step({jump:true});
  assert.ok(p.crawl && p.grounded && !run.events.includes('jump'));
  step(run,7);
  run.zone.ducts=[];
  step(run,10);
  run.step({jump:true});
  run.step();
  run.step({jump:true,guard:true});
  assert.ok(!run.events.includes('airJump') && p.airJumpReady);
  run.takeHit(1,p.x-8,false);
  run.step();
  run.step({jump:true});
  assert.ok(!run.events.includes('airJump') && p.airJumpReady);
});

test('压梁挡住两次上升，停在压梁下不能重新获得空中次数', () => {
  const run=arena(), p=run.player;
  const press=createMachine({kind:'press',id:'overhead',x:p.x});
  run.machines=[press];
  let launches=0;
  for (let tick=1; tick<=22; tick++) {
    run.step({jump:[1,4,6].includes(tick)});
    if (run.events.includes('jump')) launches++;
    assert.ok(p.y-p.h >= press.bottom - .001);
    if (tick===4) assert.ok(run.events.includes('airJump') && !p.grounded);
    if (p.grounded) break;
  }
  assert.equal(launches,2);
  assert.ok(p.grounded && p.airJumpReady);
});

test('站 K2 的真实小跳和空中 K2 都锁住补跳，中途丢棍也不能在落地前再次升空', () => {
  for (const inAir of [false,true]) {
    const run=arena(), p=run.player;
    p.weapon=freshWeapon('staff');
    if (inAir) { run.step({jump:true}); step(run,8); }
    run.step({heavy:true});
    for (let i=0; i<20 && p.grounded; i++) run.step();
    assert.ok(!p.grounded && p.action.move==='staffSlam' && !p.airJumpReady);
    run.step({exchange:true});
    assert.equal(p.action,null);
    assert.equal(p.weapon,null);
    run.step({jump:true});
    assert.ok(!run.events.includes('airJump'));
    for (let i=0; i<35 && !p.grounded; i++) run.step();
    assert.ok(p.grounded && p.airJumpReady);
  }
});
