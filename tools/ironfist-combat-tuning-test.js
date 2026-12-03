'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const runtime = vm.createContext({});
for (const name of ['levels', 'equipment', 'machines', 'encounters', 'world', 'arsenal-poses', 'weapon-art']) {
  const file = path.join(__dirname, '../ui/games/ironfist', name + '.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), runtime, { filename: file });
}
const { IronFistRun, spawnFoe, FLOOR_Y, ENEMY_MOVES, WEAPON_MOVES, STRIKES, freshWeapon } =
  vm.runInContext('({ IronFistRun, spawnFoe, FLOOR_Y, ENEMY_MOVES, WEAPON_MOVES, STRIKES, freshWeapon })', runtime);

function arena() {
  const run = new IronFistRun();
  run.zone = { ...run.zone, floor: [[0, 600]], ducts: [], platforms: [] };
  run.enemies = [];
  run.boxes = [];
  run.items = [];
  run.machines = [];
  run.player.x = 200;
  return run;
}

function enemy(run, kind, x) {
  const e = spawnFoe({ kind, x, min: x, max: x });
  run.enemies.push(e);
  return e;
}

function step(run, ticks, input = {}) {
  for (let i = 0; i < ticks; ++i) run.step(input);
}

function dropping(run, y, vy = 4) {
  Object.assign(run.player, { y, vy, grounded: false, coyote: 0 });
}

function finishActiveFrames(run, move, input) {
  const timing = WEAPON_MOVES[move] || STRIKES[move];
  run.step(input);
  for (let tick = 0; tick < 80; ++tick) {
    const action = run.player.action;
    if (action?.move === move && action.age >= timing.wind + timing.active) return action;
    run.step();
  }
  assert.fail(`${move} did not reach its final active frame`);
}

test('轻招 J 结束 2 帧可以回身后撤，提前点的下一次 J 在第 4 帧只出一次', () => {
  for (const [weapon, move, nextMove] of [[null, 'jab', 'cross'], ['staff', 'staffSwing', 'staffSwing'],
    ['axe', 'axeChop', 'axeChop'], ['gun', 'gunFire', 'gunFire']]) {
    const run = arena(), p = run.player;
    p.weapon = weapon && freshWeapon(weapon);
    if (weapon !== 'gun') enemy(run, 'bruiser', p.x + 28).delay = 999;
    const first = finishActiveFrames(run, move, { light: true });
    run.step({ dir: -1, light: true });
    assert.equal(p.face, 1, move);
    const x = p.x;
    run.step({ dir: -1 });
    assert.equal(p.face, -1, move);
    assert.ok(p.x < x - 4, move);
    assert.equal(p.action, null, move);
    run.step({ dir: -1 });
    assert.equal(p.action, null, move);
    run.step({ dir: -1 });
    assert.equal(p.action.move, nextMove);
    assert.notEqual(p.action, first);
    step(run, 60);
    assert.equal(p.action, null);
    assert.equal(p.queued, null);
    if (weapon === 'gun') assert.equal(p.weapon.rounds, 28);
  }
});

test('重拳和旋风斧命中或破盾第 4 帧能挡，第 6 帧接招，空挥则等第 7 和第 9 帧', () => {
  for (const [weapon, move] of [[null, 'heavy'], ['axe', 'axeSpin'], [null, 'finish']]) {
    for (const targetKind of [null, 'bruiser', 'shield']) {
      const run = arena(), p = run.player;
      p.weapon = weapon && freshWeapon(weapon);
      if (move === 'finish') Object.assign(p, { chain: 2, chainTime: 34 });
      const target = targetKind && enemy(run, targetKind, p.x + 28);
      if (target) target.delay = 999;
      const first = finishActiveFrames(run, move, { heavy: true });
      if (targetKind === 'bruiser') assert.ok(target.hp < target.maxHp, move);
      if (targetKind === 'shield') {
        assert.equal(target.hp, target.maxHp);
        assert.ok(target.shieldOpen > 0, move);
      }
      const guardAt = target ? 4 : 7;
      step(run, guardAt - 1, { guard: true });
      assert.equal(p.guard, false, move);
      run.step({ guard: true });
      assert.equal(p.guard, true, move);
      const hp = p.hp;
      run.takeHit(20, p.x + 16, true);
      assert.equal(p.hp, hp - 4);
      run.step({ light: true });
      assert.equal(p.action, null, move);
      run.step();
      assert.equal(p.action.move, weapon ? 'axeChop' : 'jab');
      assert.notEqual(p.action, first);
    }
  }
});

test('高处 K2 棍梢触地前保持朝向，命中后可依次后撤和用已缓冲的空格起跳', () => {
  const run = arena(), p = run.player;
  p.weapon = freshWeapon('staff');
  const target = enemy(run, 'bruiser', p.x + 64);
  target.delay = 999;
  dropping(run, FLOOR_Y - 105, 1);
  const first = finishActiveFrames(run, 'staffSlam', { heavy: true });
  assert.equal(first.age, 33);
  assert.ok(p.grounded);
  assert.ok(run.effects.some(effect => effect.kind === 'staffImpact'));
  assert.equal(target.hp, target.maxHp - 30);
  const contactX = p.x;
  step(run, 3, { dir: -1 });
  run.step({ dir: -1, jumpTap: true });
  assert.equal(p.x, contactX);
  assert.equal(p.face, 1);
  run.step({ dir: -1 });
  assert.ok(p.x < contactX - 4);
  assert.equal(p.face, -1);
  assert.ok(p.grounded);
  run.step();
  assert.ok(!p.grounded && p.vy < 0);
  assert.deepEqual(Array.from(run.events), ['jump']);
  step(run, 60);
  assert.equal(target.hp, target.maxHp - 30);
  assert.equal(run.effects.filter(effect => effect.kind === 'staffImpact').length, 0);
});

test('后摇只消费最后一次预输入，挨打清空 J、K、空格预输入', () => {
  for (const key of ['light', 'heavy', 'jumpTap']) {
    const run = arena(), p = run.player;
    p.weapon = freshWeapon('staff');
    finishActiveFrames(run, 'staffSwing', { light: true });
    run.step({ [key]: true });
    assert.ok(p.queued || p.jumpBuffer);
    run.takeHit(6, p.x - 24, false);
    assert.equal(p.hp, 194);
    assert.ok(!p.action && !p.recovery && !p.queued && !p.jumpBuffer && !p.queueTime);
    for (let tick = 0; tick < 31; ++tick) {
      run.step();
      assert.ok(p.grounded && !p.action);
    }
    run.step({ [key]: true });
    assert.ok(key === 'jumpTap' ? !p.grounded : p.action);
  }

  const run = arena(), p = run.player;
  p.weapon = freshWeapon('staff');
  finishActiveFrames(run, 'staffSwing', { light: true });
  run.step({ heavy: true });
  run.step({ jumpTap: true });
  step(run, 2);
  assert.deepEqual(Array.from(run.events), ['jump']);
  assert.equal(p.action, null);
  assert.equal(p.queued, null);
});

test('普通跳上升穿过敌人时不扣血，落下踩一个目标 12 点，再次起跳可再次命中', () => {
  const run = arena(), p = run.player;
  const e = enemy(run, 'bruiser', p.x);
  const second = enemy(run, 'punk', p.x);
  e.delay = second.delay = 999;
  for (let jump = 1; jump <= 2; ++jump) {
    const hp = e.hp;
    run.step({ jump: true });
    while (p.vy < 0) {
      assert.equal(e.hp, hp);
      run.step();
    }
    assert.ok(p.y < e.y - e.height);
    step(run, 40);
    assert.equal(p.grounded, true);
    assert.equal(e.hp, e.maxHp - 12 * jump);
    assert.equal(second.hp, second.maxHp);
  }
  const x = p.x;
  step(run, 4, { dir: 1 });
  assert.ok(p.x > x);
});

test('实际走下高台踩敌，隔着平台、从侧边擦过、从敌人身体内部下落均不判踩', () => {
  const run = arena(), p = run.player;
  run.zone.platforms = [{ left: 140, right: 201, y: 130 }];
  p.y = 130;
  const e = enemy(run, 'shield', 234);
  step(run, 27, { dir: 1 });
  assert.equal(e.hp, e.maxHp - 12);
  assert.equal(p.grounded, true);

  for (const scenario of ['platform', 'lowDeck', 'side', 'inside', 'dead']) {
    const r = arena(), foe = enemy(r, 'punk', 200);
    const head = foe.y - foe.height;
    dropping(r, scenario === 'inside' ? head + 1 : head - 5, 10);
    if (scenario === 'platform') r.zone.platforms = [{ left: 150, right: 240, y: head - 2 }];
    if (scenario === 'lowDeck') r.zone.platforms = [{ left: 150, right: 240, y: head + 4 }];
    if (scenario === 'side') r.player.x += 18;
    if (scenario === 'dead') foe.hp = 0;
    const hp = foe.hp;
    step(r, 8);
    assert.equal(foe.hp, hp, scenario);
    assert.equal(r.effects.some(effect => effect.kind === 'hit'), false, scenario);
    if (scenario === 'platform') assert.equal(r.player.y, head - 2);
  }
});

test('高处落下可以踩工头，原攻击继续且不进入硬直；踩击致命时仍走正常倒地流程', () => {
  const r = arena(), boss = enemy(r, 'foreman', 200);
  boss.action = 'sweep';
  dropping(r, boss.y - boss.height - 2);
  r.step();
  assert.equal(boss.hp, boss.maxHp - 12);
  assert.equal(boss.stun, 0);
  assert.equal(boss.action, 'sweep');
  assert.equal(boss.age, 1);

  const run = arena(), suit = enemy(run, 'suit', 200);
  suit.hp = 12;
  dropping(run, suit.y - suit.height - 2);
  step(run, 30);
  assert.equal(suit.hp, 0);
  assert.equal(run.defeated, 1);
  assert.ok(run.enemies.includes(suit));
  assert.equal(run.items.filter(item => item.kind === 'gun').length, 1);
});

test('空中徒手 K 和长棍 K2 分别只结算自身 18/30 点；出招中断或提前收招都不会补算踩踏', () => {
  for (const weapon of [null, 'staff']) {
    for (const interrupt of [false, true]) {
      const run = arena(), p = run.player, e = enemy(run, 'bruiser', 200);
      p.weapon = weapon && freshWeapon(weapon);
      e.delay = 999;
      dropping(run, 112);
      run.step({ heavy: true });
      assert.equal(p.action.move, weapon ? 'staffSlam' : 'dive');
      if (interrupt) run.takeHit(1, p.x - 5, false);
      step(run, 56);
      assert.ok(p.grounded);
      assert.equal(e.maxHp - e.hp, interrupt ? 0 : weapon ? 30 : 18);
    }
  }
  const run = arena(), e = enemy(run, 'bruiser', 200);
  dropping(run, -500);
  run.step({ heavy: true });
  step(run, 30);
  assert.equal(run.player.action, null);
  assert.equal(run.player.grounded, false);
  step(run, 36);
  assert.equal(run.player.grounded, true);
  assert.equal(e.hp, e.maxHp);
});

test('从高处俯冲时提速的动作仍能命中地面目标，并且只判定一次', () => {
  const run = arena(), p = run.player, e = enemy(run, 'punk', 212);
  e.delay = 999;
  dropping(run, -45, 0);
  run.step({heavy:true});
  let hits = 0, hp = e.hp;
  for (let i=0; i<35 && (!p.grounded || p.action); i++) {
    run.step();
    if (e.hp < hp) hits++;
    hp = e.hp;
  }
  assert.ok(p.grounded);
  assert.equal(p.action,null);
  assert.equal(hits,1);
  assert.equal(hp,e.maxHp-18);
});

test('已踩中后才按空中 K，同一目标不重复扣血，招式仍可命中旁边的敌人', () => {
  for (const weapon of [null, 'staff']) {
    const run = arena(), p = run.player;
    p.weapon = weapon && freshWeapon(weapon);
    const first = enemy(run, 'bruiser', p.x);
    const second = enemy(run, 'bruiser', p.x + 28);
    first.delay = second.delay = 999;
    dropping(run, first.y - first.height - 2);
    run.step();
    assert.equal(p.grounded, false);
    assert.equal(first.hp, first.maxHp - 12);
    run.step({ heavy: true });
    step(run, 55);
    assert.equal(first.hp, first.maxHp - 12);
    assert.equal(second.hp, second.maxHp - (weapon ? 30 : 18));
  }
});

test('每种敌人必须先进入自己的起手距离，等满 24 帧才抬手，拳击/枪击原前摇保留', () => {
  for (const [kind, range, action] of [
    ['punk', 25, 'quickPunch'], ['bruiser', 25, 'heavyPunch'], ['suit', 128, 'pistol'],
    ['brawler', 25, 'punch'], ['shield', 25, 'bash'], ['thrower', 145, 'throw'],
    ['foreman', 53, 'sweep'], ['foreman', 156, 'slam']
  ]) {
    const run = arena(), p = run.player, e = enemy(run, kind, 390);
    const outerRange = kind === 'foreman' ? 156 : range;
    p.x = e.x - outerRange - 1;
    step(run, 40);
    assert.equal(e.action, null, kind);
    p.x = e.x - range;
    step(run, 24);
    assert.equal(e.action, null, kind);
    run.step();
    assert.equal(e.action, action);
    assert.equal(e.age, 0);
    const hp = p.hp;
    step(run, ENEMY_MOVES[action].wind);
    assert.equal(p.hp, hp);
    assert.equal(run.shots.length, 0);
    run.step();
    if (action === 'pistol' || action === 'throw' || action === 'slam') assert.ok(run.shots.length);
    else assert.ok(p.hp < hp, kind);
  }
});

test('各类敌人在扩大后的警戒边缘开始追击，铁架仍隔开上下两层', () => {
  const distances = {punk:140, bruiser:155, suit:220, brawler:240, shield:240, thrower:240, foreman:285, overseer:295};
  for (const [kind, distance] of Object.entries(distances)) {
    const run = arena(), p = run.player, e = enemy(run,kind,400);
    e.min = 360;
    p.x = e.x - distance - 1;
    run.step();
    assert.equal(e.x,400,kind);
    p.x++;
    run.step();
    assert.ok(e.x < 400 && e.moving,kind);
    assert.equal(e.action,null,kind);
    assert.equal(e.reaction,null,kind);
  }
  const run = arena(), p = run.player, e = enemy(run,'suit',340);
  run.zone.platforms = [{kind:'bridge',left:120,right:380,y:145,supportY:FLOOR_Y}];
  e.min = 140;
  Object.assign(p,{x:210,y:145});
  step(run,60);
  assert.equal(e.x,340);
  assert.equal(e.action,null);
  assert.equal(run.shots.length,0);
});

test('向左右跳过敌人时，主角远离头顶后第 9 个有效帧才转向', () => {
  for (const direction of [-1,1]) {
    const run = arena(), p = run.player, e = enemy(run,'bruiser',310);
    p.x = e.x - 30 * direction;
    e.face = -direction;
    e.delay = 999;
    let closeBehind = false, clearBehind = 0;
    for (let i=0; i<36 && clearBehind<9; i++) {
      run.step({dir:direction,jump:i===0});
      const behind = (p.x - e.x) * direction;
      if (behind>0 && behind<18 && !p.grounded) closeBehind = true;
      if (behind>=18 || (behind>0 && p.grounded)) clearBehind++;
      assert.equal(e.face,clearBehind>=9?direction:-direction);
    }
    assert.ok(closeBehind);
    assert.equal(clearBehind,9);
  }
});

test('在背后近处落地后开始转身计时，回到正面会取消上一次计时', () => {
  const run = arena(), p = run.player, e = enemy(run,'punk',310);
  e.delay = 999;
  Object.assign(p,{x:322,y:148,grounded:false});
  for(let i=0;i<14;i++) run.updateEnemy(e);
  assert.equal(e.face,-1);
  Object.assign(p,{y:FLOOR_Y,grounded:true});
  for(let i=0;i<8;i++) run.updateEnemy(e);
  assert.equal(e.face,-1);
  run.updateEnemy(e);
  assert.equal(e.face,1);

  Object.assign(p,{x:298,y:148,grounded:false});
  run.updateEnemy(e);
  p.x = 284;
  for(let i=0;i<5;i++) run.updateEnemy(e);
  assert.equal(e.face,1);
  p.x = 338;
  run.updateEnemy(e);
  Object.assign(p,{x:298,y:FLOOR_Y,grounded:true});
  run.updateEnemy(e);
  assert.equal(e.face,-1);
});

test('空中过顶时正在攻击的敌人沿原方向打完，结束后按已等待的转身时间行动', () => {
  const run = arena(), p = run.player, e = enemy(run,'suit',310);
  const move = ENEMY_MOVES.pistol;
  Object.assign(e,{action:'pistol',age:move.wind});
  Object.assign(p,{x:322,y:148,grounded:false});
  run.updateEnemy(e);
  assert.equal(e.face,-1);
  assert.equal(run.shots[0].vx < 0,true);
  e.age = move.wind + move.active + move.rest - 4;
  p.x = 347;
  for(let i=0;i<8;i++) run.updateEnemy(e);
  assert.equal(e.action,null);
  assert.equal(e.face,-1);
  run.updateEnemy(e);
  assert.equal(e.face,1);
});

test('小幅拉扯和停帧不会抢先出手；首轮过后的再次出手保留原冷却，远离后重新等满', () => {
  const run = arena(), p = run.player, e = enemy(run, 'punk', 224);
  step(run, 10);
  p.x -= 4;
  step(run, 6);
  run.freeze = 3;
  step(run, 3);
  p.x += 4;
  step(run, 8);
  assert.equal(e.action, null);
  run.step();
  assert.equal(e.action, 'quickPunch');
  const move = ENEMY_MOVES.quickPunch;
  // Keep the same engagement but miss the active frames, so hit-stop cannot affect the count.
  p.x = e.x - 45;
  step(run, move.wind + move.active + move.rest);
  assert.equal(e.action, null);
  p.x = e.x - 23;
  step(run, 10);
  assert.equal(e.action, null);
  run.step();
  assert.equal(e.action, 'quickPunch');
  p.x = e.x - 150;
  step(run, move.wind + move.active + move.rest);
  p.x = e.x - 23;
  step(run, 24);
  assert.equal(e.action, null);
  run.step();
  assert.equal(e.action, 'quickPunch');
});

test('破盾硬直 32 帧，开盾持续 76 帧；主角挨打仍保留原 49 帧无敌', () => {
  const run = arena(), p = run.player, e = enemy(run, 'shield', 225);
  run.hitFoe(e, { move: 'heavy' }, { power: 18, push: 7 }, p.x, 1);
  assert.equal(e.hp, e.maxHp);
  assert.equal(e.stun, 32);
  assert.equal(e.shieldOpen, 76);
  step(run, 32);
  assert.equal(e.stun, 0);
  assert.equal(e.shieldOpen, 44);
  run.takeHit(5, p.x - 10, false);
  assert.equal(p.invuln, 49);
  step(run, 26);
  assert.equal(p.stun, 0);
  assert.equal(p.invuln, 23);
});

test('徒手 J → J → K 完整命中，重击硬直 6 帧内结束，敌人走回攻击距离再出拳', () => {
  const run = arena(), p = run.player;
  const e = spawnFoe({ kind: 'bruiser', x: 226, min: 205, max: 300 });
  run.enemies.push(e);
  for (const [button, move, hp] of [['light', 'jab', 175], ['light', 'cross', 163], ['heavy', 'finish', 137]]) {
    const before = e.hp;
    run.step({ [button]: true });
    for (let tick = 0; tick < 24 && e.hp === before; tick++) run.step();
    assert.equal(p.action.move, move);
    assert.equal(e.hp, hp);
    assert.equal(e.action, null);
    assert.equal(p.hp, 200);
  }
  assert.ok(e.counter);
  step(run, 6);
  assert.equal(e.stun, 0);
  step(run, 70);
  assert.equal(p.hp, 188);
  assert.equal(e.struck, true);
  assert.equal(e.counter, 0);
});

test('长棍连点时大混混能走近反击，手枪连射时精英大混混能继续挥拳', () => {
  for (const kind of ['staff', 'gun']) {
    const run = arena(), p = run.player;
    p.weapon = freshWeapon(kind);
    const e = kind === 'staff' ? spawnFoe({ kind: 'bruiser', x: 253, min: 209, max: 290 })
      : spawnFoe({ kind: 'bruiser', x: 226, min: 226, max: 226, elite: true });
    run.enemies.push(e);
    let readyX = null, windupDamage = 0;
    for (let tick = 0; tick < 130 && p.hp === 200; tick++) {
      const before = e.hp;
      run.step({ light: tick % 3 === 0 });
      if (e.counter && e.comboHits === 0 && readyX === null) readyX = e.x;
      if (e.action === 'heavyPunch' && e.age <= ENEMY_MOVES.heavyPunch.wind && e.hp < before) {
        windupDamage += before - e.hp;
        assert.equal(e.stun, 0);
        assert.equal(run.freeze, 0);
      }
    }
    assert.ok(readyX !== null && e.hp > 0 && e.struck, kind);
    assert.ok(windupDamage > 0, kind);
    assert.equal(p.hp, 188, kind);
    if (kind === 'staff') assert.ok(e.x < readyX - 20);
    step(run, 6);
    assert.equal(e.counter, 0);
    run.hitFoe(e, { move: 'jab' }, STRIKES.jab);
    assert.equal(e.stun, 18);
  }
});

test('持续手枪连射时西装混混与投掷手按各自的反击前摇出手并命中', () => {
  for (const [kind, move, wind, damage] of [['suit', 'pistol', 24, 11], ['thrower', 'throw', 16, 10]]) {
    const run = arena(), p = run.player, e = enemy(run, kind, 226);
    p.weapon = freshWeapon('gun');
    let firstWindFrame = null;
    for (let tick = 0; tick < 60 && !e.struck; tick++) {
      run.step({ light: tick % 3 === 0 });
      if (e.counter && e.action && firstWindFrame === null) {
        firstWindFrame = run.frame;
        assert.equal(e.action, move);
      }
    }
    assert.ok(firstWindFrame !== null && e.struck && e.hp > 0, kind);
    assert.equal(run.frame - firstWindFrame, wind + 1, kind);
    assert.equal(e.counter, 0, kind);
    assert.ok(e.maxHp - e.hp > 3 * WEAPON_MOVES.gunFire.power, kind);
    step(run, 6, { light: true });
    assert.equal(p.hp, 200 - damage, kind);
  }
});

test('远程反击只发一次并按反击时序收招，后续的普通攻击使用原前摇', () => {
  for (const [kind, move, ordinaryWind, counterWind, event] of [
    ['suit', 'pistol', 42, 24, 'shot'], ['thrower', 'throw', 32, 16, 'throw']
  ]) {
    const run = arena(), e = enemy(run, kind, 226);
    for (let i = 0; i < 3; i++) run.hitFoe(e, { move: 'bullet' }, { power: 1, push: 0 });
    for (let tick = 0; tick < 12 && !e.action; tick++) run.step();
    assert.equal(e.action, move);
    assert.equal(e.age, 0);
    step(run, counterWind);
    assert.equal(e.struck, false);
    run.step();
    assert.ok(run.events.includes(event));
    assert.equal(e.counter, 0);
    for (let tick = 0; tick < ENEMY_MOVES[move].rest; tick++) {
      run.step();
      assert.ok(!run.events.includes(event));
    }
    assert.equal(e.action, null);
    step(run, 11);
    assert.equal(e.action, move);
    assert.equal(e.age, 0);
    step(run, ordinaryWind);
    assert.equal(e.struck, false);
    run.step();
    assert.ok(run.events.includes(event));
  }
});

test('反击按敌人计数，命中相隔 36 帧仍连续，37 帧从头计数', () => {
  const run = arena();
  const a = enemy(run, 'bruiser', 230), b = enemy(run, 'brawler', 248);
  const hit = target => run.hitFoe(target, { move: 'jab' }, { power: 9, push: 0 });
  hit(a);
  step(run, 36);
  hit(a);
  hit(b);
  assert.equal(a.comboHits, 2);
  assert.equal(b.comboHits, 1);
  assert.equal(a.counter, 0);
  step(run, 37);
  hit(a);
  assert.equal(a.comboHits, 1);
  for (let i = 0; i < 2; i++) {
    step(run, 36);
    hit(a);
  }
  assert.ok(a.counter);
  assert.equal(b.counter, 0);
  step(run, 6);
  assert.equal(a.stun, 0);
});

test('盾牌格挡、破盾和压机伤害不增加连击次数，Boss 沿用原有受击行为', () => {
  const run = arena(), p = run.player;
  const shield = enemy(run, 'shield', 225), boss = enemy(run, 'foreman', 250);
  for (let i = 0; i < 3; i++) run.hitFoe(shield, { move: 'jab' }, STRIKES.jab);
  run.hitFoe(shield, { move: 'heavy' }, STRIKES.heavy);
  assert.equal(shield.hp, shield.maxHp);
  assert.equal(shield.stun, 32);
  assert.equal(shield.comboHits, 0);
  run.hitFoe(shield, { move: 'press' }, { power: 8, push: 0 });
  assert.equal(shield.comboHits, 0);
  assert.equal(shield.counter, 0);
  Object.assign(boss, { action: 'sweep', age: 13, face: -1 });
  for (let i = 0; i < 3; i++) run.hitFoe(boss, { move: 'jab' }, STRIKES.jab, p.x);
  assert.equal(boss.hp, boss.maxHp - STRIKES.jab.power * 3);
  assert.equal(boss.action, 'sweep');
  assert.equal(boss.counter, 0);
  assert.equal(boss.stun, 0);
});

test('反击可后退或跳跃躲避，格挡时减伤，攻击窗口结束后恢复正常受击', () => {
  for (const defense of ['retreat', 'jump', 'guard']) {
    const run = arena(), p = run.player, e = enemy(run, 'bruiser', 226);
    for (let i = 0; i < 3; i++) run.hitFoe(e, { move: 'jab' }, STRIKES.jab);
    const move = ENEMY_MOVES.heavyPunch;
    for (let i = 0; i < 50 && !(e.action && e.age === move.wind - 3); i++) run.step();
    assert.equal(e.action, 'heavyPunch');
    assert.equal(e.age, move.wind - 3);
    const input = defense === 'guard' ? { guard: true } : defense === 'retreat' ? { dir: -1 } : { jump: true };
    step(run, move.active + 3, input);
    assert.equal(p.hp, defense === 'guard' ? 198 : 200, defense);
    assert.equal(e.struck, defense === 'guard', defense);
    assert.equal(e.counter, 0, defense);
    if (defense === 'guard') assert.ok(run.effects.some(effect => effect.kind === 'block'));
  }
});
