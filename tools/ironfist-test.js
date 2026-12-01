'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const folder = path.resolve(__dirname, '../ui/games/ironfist');
const runtime = vm.createContext({Image: class Image {}});
for (const name of ['levels.js', 'equipment.js', 'world.js', 'poses.js', 'arsenal-poses.js',
  'staff-poses.js', 'staff-selected.js', 'weapon-art.js', 'crawl.js', 'fighters.js']) {
  vm.runInContext(fs.readFileSync(path.join(folder, name), 'utf8'), runtime, { filename:name });
}
const Run = vm.runInContext('IronFistRun', runtime);
const model = vm.runInContext('({ STANDING, CRAWLING, BODY_RADIUS, foeRadius })', runtime);
const art = vm.runInContext(`({
  FIST_POSES, ARSENAL_POSES, STAFF_MOTION, AXE_CHOP_MOTION, CRAWL_CARRY_POSES, PROP_ART, HAND_SOCKETS,
  HELD_LENGTH, STRIKES, WEAPON_MOVES, ENEMY_MOVES, CRAWL_WAIST, FIGHTER_SCALE, ART_PIXELS,
  FighterSprites, THRUST_POSES, playerPose, enemyPose, heldWeaponLayout, selectedStaffFrame, selectedStaffTip
})`, runtime);
function advance(run, ticks, input = {}) {
  for (let n = 0; n < ticks; n++) run.step(input);
}
function until(run, predicate, input = {}, max = 140) {
  for (let n = 0; n < max; n++) {
    if (predicate()) return;
    run.step(input);
  }
  assert.ok(predicate(), 'expected state before timeout');
}
function sparring(kind = 'brawler') {
  const run = new Run();
  if (kind === 'shield') run.enter(1);
  const foe = run.enemies.find(e => e.kind === kind);
  run.player.x = foe.x - 27;
  foe.min = foe.max = foe.x;
  foe.hp = foe.maxHp = 100;
  foe.delay = 999;
  run.enemies = [foe];
  return [run, foe];
}
function strike(run, button) {
  run.step({ [button]: true });
  until(run, () => !run.player.action && !run.player.queued && !run.freeze);
}

test('断桥可以跳过，掉落回到同侧安全地面并扣一次体力', () => {
  const run = new Run(), p = run.player;
  run.enemies = [];
  p.x = 509;
  run.step({ jump: true, dir: 1 });
  advance(run, 41, { dir: 1 });
  assert.ok(p.x > 603 && p.grounded);
  assert.equal(p.hp, 100);
  advance(run, 12, { dir: 1 });
  until(run, () => p.hp < 100, { dir: -1 });
  assert.equal(p.hp, 82);
  assert.ok(p.x >= 629 && p.grounded);
  assert.equal(p.y, 202);
});

test('管道阻挡站立进入；松开趴下键仍贴地爬出，可从反方向返回', () => {
  const run = new Run();
  run.enter(1);
  const p = run.player;
  p.x = 182;
  advance(run, 25, { dir: 1 });
  assert.equal(p.x, run.zone.ducts[0].left - model.BODY_RADIUS);
  advance(run, 38, { down: true, dir: 1 });
  assert.ok(p.x > 235 && p.crawl);
  run.step({ jump: true, dir: 1 });
  assert.ok(p.grounded && p.crawl);
  until(run, () => p.x > 354, { dir: 1 });
  assert.equal(p.crawl, false);
  advance(run, 24, { down: true, dir: -1 });
  until(run, () => p.x < 188, { dir: -1 });
  assert.equal(p.crawl, false);
});

// Capture only calls to the final 2D context; pose selection and compositing run as in the game.
function crawlRenderer() {
  const sprites = new art.FighterSprites(), calls = [], scales = [];
  const context = {
    save(){}, restore(){}, translate(){}, rotate(){}, transform(){}, beginPath(){}, moveTo(){}, ellipse(){}, clip(){},
    scale(x,y){ scales.push([x,y]); },
    drawImage(...args){ calls.push(args); }
  };
  function draw(player) {
    calls.length = scales.length = 0;
    sprites.draw(context, player, 0);
    assert.deepEqual(scales[0], [player.face, 1]);
    return calls.slice();
  }
  return {sprites, draw};
}

function crawlTile(n, bank) {
  return [(n % 7) * 456, bank + Math.floor(n / 7) * 120, 456, 120];
}

test('四种爬姿各自走完 28 帧，途中转身、停步和顶墙都按实际位移选帧', () => {
  const {sprites, draw} = crawlRenderer();
  for (const [kind, sheet, bank] of [
    [null, sprites.crawl.sheet, 0], ['staff', sprites.crawl.sheet, 480],
    ['gun', sprites.crawl.equipment, 0], ['axe', sprites.crawl.equipment, 480]
  ]) {
    const run = kind ? equippedRun(kind) : new Run(), p = run.player;
    run.items = [];
    run.enemies = [];
    p.x = 70;
    run.step({down:true});
    let n = 0;
    function checkFrame() {
      const calls = draw(p);
      assert.equal(calls[0][0], sheet, kind || '徒手');
      assert.deepEqual(calls[0].slice(1,5), crawlTile(n, bank));
      if (kind === 'staff') {
        assert.equal(calls[1][2], 960);
        assert.equal(calls[2][0], sprites.arsenal);
        assert.equal(calls.length, 4);
      } else {
        assert.equal(calls.length, 1, '携带时武器和手已画入本帧，不重复叠加');
      }
    }
    checkFrame();
    for (const dir of [1, -1]) {
      for (let i = 0; i < 33; i++) {
        run.step({down:true, dir});
        assert.equal(p.face, dir);
        n = (n + 1) % 28;
        checkFrame();
      }
      advance(run, 11, {down:true});
      checkFrame();
    }
    until(run, () => p.x === 12, {down:true, dir:-1});
    const atWall = draw(p);
    advance(run, 9, {down:true, dir:-1});
    assert.deepEqual(draw(p), atWall);
  }
});

test('贴地出棍的七帧上身各自叠加在同一帧腰腿，收势后恢复握棍姿势', () => {
  const {sprites, draw} = crawlRenderer(), run = equippedRun('staff'), p = run.player;
  advance(run, 9, {down:true, dir:1});
  const stopped = draw(p);
  run.step({down:true, light:true});
  const upper = new Set();
  for (let tick = 0; p.action && tick < art.WEAPON_MOVES.staffLow.end; tick++) {
    const calls = draw(p);
    assert.equal(calls[0][0], sprites.crawl.sheet);
    assert.deepEqual(calls[0], stopped[0]);
    upper.add(calls[1][1]);
    run.step({down:true});
  }
  assert.equal(p.action, null);
  assert.equal(upper.size, art.THRUST_POSES.staffLow.length);
  assert.deepEqual(draw(p), stopped);
});

test('管内停步按 J 或 K，持枪射击、换弹和斧击沿用当前步态，收势后恢复同一帧', () => {
  const {sprites, draw} = crawlRenderer();
  for (const kind of ['gun', 'axe']) {
    const run = equippedRun(kind, 1), p = run.player;
    p.x = 263;
    advance(run, 11, {down:true, dir:-1});
    run.step(); // The low ceiling keeps the stopped player prone after S is released.
    const stopped = draw(p), travel = p.crawlTravel;
    const n = Math.round(travel / 1.28) % 28;
    const expectedAmmo = [[29,2], [30,1]];
    const upperPoses = ['gunLowFire', 'gunLowReload', 'axeProne', 'axeLow'];
    for (const [i, button] of ['light', 'heavy'].entries()) {
      const expectedMove = kind === 'axe' ? 'axeLow' : button === 'light' ? 'gunFire' : 'gunReload';
      const activePose = kind === 'axe' ? 'axeLow' : button === 'light' ? 'gunLowFire' : 'gunLowReload';
      const seen = new Set();
      let carriedAxeMoves = false;
      run.step({[button]:true});
      assert.equal(p.action.move, expectedMove);
      for (let tick = 0; p.action && tick < art.WEAPON_MOVES[expectedMove].end; tick++) {
        const pose = art.playerPose(p);
        const calls = draw(p);
        assert.equal(p.h, model.CRAWLING);
        assert.equal(p.crawlTravel, travel);
        assert.equal(p.face, -1);
        const oldUpper = pose === 'gunLowFire' || (kind === 'axe' && p.action.age <= 13);
        if (oldUpper && upperPoses.includes(pose)) {
          assert.equal(calls[0][0], sprites.crawl.sheet);
          assert.deepEqual(calls[0].slice(1,5), crawlTile(n, 480));
          assert.ok(calls.some(([image,x,y]) => image === sprites.crawl.equipment &&
            x === upperPoses.indexOf(pose) * 160 && y === 1920), '出招上身必须对应当前动作');
        } else if (oldUpper && pose === 'axeCarry' && calls.length > 1) {
          assert.equal(calls[0][0], sprites.crawl.equipment);
          assert.deepEqual(calls[0].slice(1,5), crawlTile(n, 960));
          assert.ok(calls.some(([image]) => image === sprites.arsenal), '出斧和收斧时绘制活动斧身');
          const fingers = calls.at(-1);
          assert.equal(fingers[0], sprites.crawl.equipment);
          assert.deepEqual(fingers.slice(1,5), crawlTile(n, 1440));
          carriedAxeMoves = true;
        }
        seen.add(pose);
        run.step();
      }
      assert.equal(p.action, null);
      assert.ok(seen.has(activePose));
      if (kind === 'axe') assert.ok(seen.has('axeProne') && carriedAxeMoves);
      if (kind === 'gun') assert.deepEqual([p.weapon.rounds,p.weapon.spare], expectedAmmo[i]);
      if (kind === 'axe') {
        assert.notDeepEqual(draw(p), stopped, '攻击结束时斧刃仍在回收');
        advance(run, 12);
      }
      assert.deepEqual(draw(p), stopped);
    }
  }
});

test('停步换弹时上身逐步抬起和落回，弹药在原结算帧更新一次', () => {
  const {draw} = crawlRenderer(), run = equippedRun('gun'), p = run.player;
  advance(run, 7, {dir:1, down:true});
  run.step({down:true});
  p.weapon.rounds = 16;
  const rest = draw(p), travel = p.crawlTravel;
  run.step({down:true, heavy:true});
  const poses = [];
  for (let age = 1; age < art.WEAPON_MOVES.gunReload.end; age++) {
    assert.equal(p.action.age, age);
    assert.equal(p.crawlTravel, travel);
    assert.deepEqual([p.weapon.rounds, p.weapon.spare], [16, 2]);
    poses.push(JSON.stringify(draw(p).map(call => call.slice(1))));
    run.step({down:true});
  }
  assert.ok(new Set(poses.slice(0, 17)).size >= 5, '抬身经过多个姿势');
  assert.ok(new Set(poses.slice(27)).size >= 5, '压回经过多个姿势');
  assert.deepEqual([p.weapon.rounds, p.weapon.spare], [30, 1]);
  assert.equal(p.action, null);
  assert.deepEqual(draw(p), rest);
});

test('换弹和收斧的脚跟随实际距离，在不同起步相位、退爬和停步时都连续', () => {
  const {sprites, draw} = crawlRenderer();
  for (const kind of ['gun','axe']) {
    for (const [steps, face] of [[0,1], [7,-1], [13,1], [25,-1]]) {
      const run = equippedRun(kind, 1), p = run.player;
      p.x = 258;
      p.face = face;
      if (kind === 'gun') p.weapon.rounds = 11;
      run.step({down:true});
      advance(run, steps, {dir:face, down:true});
      const total = kind === 'gun' ? 47 : 34;
      let expected = p.crawlTravel;
      for (let tick = 1; tick <= total + 4; tick++) {
        const x = p.x;
        const dir = tick < 8 ? face : tick < 14 ? 0 : tick < 21 ? -face : face;
        run.step({down:true, dir, heavy:tick === 1});
        expected += (p.x - x) * p.face;
        assert.ok(Math.abs(p.crawlTravel - expected) < 1e-7);
        const n = ((Math.round(expected / 1.28) % 28) + 28) % 28;
        const [sx,sy] = crawlTile(n, 0);
        const calls = draw(p);
        if (kind === 'gun' && tick >= 2 && tick <= 45) {
          const legs = calls.filter(call => call[0] === sprites.crawl.legs);
          assert.deepEqual(legs.map(call => call.slice(1,5)), [crawlTile(n,0), crawlTile(n,480)]);
          const row = tick - 2;
          assert.equal(calls[1][0], sprites.crawl.reload[Math.floor(row/22)]);
          assert.deepEqual(calls[1].slice(1,3), [(n % 14) * 176, (row % 22) * 104]);
        } else if (kind === 'axe' && tick >= 14 && tick < 34) {
          assert.equal(calls[0][0], sprites.crawl.sheet);
          assert.deepEqual(calls[0].slice(1,5), [sx,sy+480,120,120]);
          const step = tick - 14;
          assert.equal(calls[1][0], sprites.crawl.axeReturn[Math.floor(step/10)]);
          assert.deepEqual(calls[1].slice(1,3), [(n % 7) * 292, ((step % 10)*4 + Math.floor(n/7)) * 84]);
        } else if (tick >= total) {
          assert.equal(calls[0][0], sprites.crawl.equipment);
          assert.deepEqual(calls[0].slice(1,5), crawlTile(n,kind === 'gun' ? 0 : 480));
        }
      }
    }
  }
});

test('收斧的画面可以继续播放，玩家在原有恢复帧即可再次出招或起身', () => {
  const {draw} = crawlRenderer();
  for (const interrupt of ['attack', 'stand', 'hit', 'exchange']) {
    const run = equippedRun('axe'), p = run.player;
    p.x = 140;
    advance(run, 5, {dir:-1, down:true});
    run.step({down:true, light:true});
    advance(run, art.WEAPON_MOVES.axeLow.end - 1, {down:true});
    assert.equal(p.action, null);
    const travel = p.crawlTravel;
    const resting = draw({...p, axeRecoveryAge:null});
    assert.notDeepEqual(draw(p), resting);
    if (interrupt === 'attack') {
      run.step({down:true, heavy:true});
      assert.equal(p.action?.move, 'axeLow');
      assert.equal(p.action.age, 1);
    } else if (interrupt === 'stand') {
      run.step();
      assert.equal(p.crawl, false);
      assert.equal(p.crawlTravel, null);
    } else if (interrupt === 'hit') {
      run.takeHit(11, p.x-18, false);
      assert.ok(p.stun > 0);
    } else {
      run.items = [{kind:'gun', x:p.x, y:p.y, taken:false}];
      run.step({exchange:true, down:true});
      assert.equal(p.weapon.kind, 'gun');
    }
    assert.ok(!p.axeRecoveryAge, interrupt + ' 应清除上一斧的画面');
    if (interrupt !== 'stand') assert.equal(p.crawlTravel, travel);
  }
});

test('趴着退射最后一发时倒放上一帧腰腿，收枪后同一落脚位置衔接徒手', () => {
  const {sprites, draw} = crawlRenderer(), run = equippedRun('gun', 1), p = run.player;
  p.x = 255;
  Object.assign(p.weapon, {rounds:1, spare:0});
  run.step({down:true});
  assert.equal(p.crawlTravel, 0);
  run.step({light:true});
  run.step({dir:-1});
  assert.equal(p.face, 1);
  assert.equal(p.weapon, null);
  assert.equal(art.playerPose(p), 'gunLowFire');
  const calls = draw(p);
  assert.equal(calls[0][0], sprites.crawl.sheet);
  assert.deepEqual(calls[0].slice(1,5), crawlTile(27, 480));
  assert.ok(calls.some(([image,x,y]) => image === sprites.crawl.equipment && x === 0 && y === 1920));
  const travel = p.crawlTravel;
  until(run, () => !p.action);
  assert.equal(p.crawlTravel, travel);
  assert.equal(art.playerPose(p), 'crawl');
  const bare = draw(p);
  assert.equal(bare.length, 1);
  assert.equal(bare[0][0], sprites.crawl.sheet);
  assert.deepEqual(bare[0].slice(1,5), crawlTile(27, 0));
});

test('趴姿停步、顶墙时双脚停在原位，反向趴射时脚仍支撑，起身和掉落后重新起步', () => {
  const run = new Run(), p = run.player;
  p.x = 16;
  advance(run, 8, {down:true, dir:-1});
  assert.equal(p.x, 12);
  const atWall = p.crawlTravel;
  advance(run, 12, {down:true, dir:-1});
  advance(run, 12, {down:true});
  assert.equal(p.crawlTravel, atWall);
  run.step({down:true, dir:1});
  p.weapon = {kind:'gun', rounds:10, spare:1};
  run.step({down:true, dir:1, light:true});
  assert.equal(p.action.posture, 'low');
  const travel = p.crawlTravel, x = p.x;
  run.step({down:true, dir:-1});
  assert.equal(p.face, 1);
  assert.ok(p.x < x && Math.abs((p.crawlTravel - travel) - (p.x - x)) < 1e-8);
  advance(run, 24);
  assert.equal(p.crawlTravel, null);
  run.step({down:true});
  assert.equal(p.crawlTravel, 0);
  p.x = 550;
  run.step({down:true, dir:1});
  assert.equal(p.grounded, false);
  assert.equal(p.crawlTravel, null);
});

test('上层路线可依次登上三段高台并取得有时限的强化拳套', () => {
  const run = new Run();
  run.enter(1);
  const p = run.player;
  p.x = 451;
  for (const y of [160, 127, 99]) {
    run.step({ jump: true, dir: 1 });
    until(run, () => p.grounded && p.y === y, { dir: 1 }, 44);
  }
  until(run, () => p.boost > 0, { dir: 1 });
  assert.ok(p.x > 780 && p.y === 99);
  assert.equal(p.boost, 12 * 60);
  advance(run, 12 * 60);
  assert.equal(p.boost, 0);
});

test('敲碎补给箱才掉落面包，拾取一次，体力封顶', () => {
  const run = new Run(), p = run.player;
  p.x = 660;
  p.hp = 82;
  advance(run, 5, { dir: 1 });
  assert.equal(p.x, run.boxes[0].x - 12 - model.BODY_RADIUS);
  strike(run, 'heavy');
  assert.ok(run.boxes[0].hp <= 0);
  advance(run, 4, { dir: 1 });
  assert.equal(p.hp, 100);
  assert.equal(run.items.filter(item => item.taken).length, 1);
  p.hp = 70;
  advance(run, 5);
  assert.equal(p.hp, 70);
});

test('距离、朝向与有效帧决定命中；每拳每个目标只结算一次', () => {
  const [run, foe] = sparring();
  const p = run.player;
  p.x -= 60;
  strike(run, 'heavy');
  assert.equal(foe.hp, 100);
  p.x += 60;
  p.face = -1;
  strike(run, 'light');
  assert.equal(foe.hp, 100);
  p.face = 1;
  advance(run, 36);
  run.step({ light:true });
  assert.equal(foe.hp, 100);
  until(run, () => !p.action);
  assert.equal(foe.hp, 91);
  strike(run, 'light');
  strike(run, 'heavy');
  assert.equal(foe.hp, 53);
  assert.equal(run.notice.text,'三连击');
});

test('空中轻击命中可接下砸，相同招式一跳只有一次', () => {
  const [run, foe] = sparring(), p = run.player;
  run.step({ jump:true, light:true });
  until(run, () => p.airLink > 0);
  assert.equal(foe.hp, 91);
  run.step({ heavy: true });
  until(run, () => foe.hp < 91);
  assert.equal(foe.hp, 64);
  assert.equal(run.notice.text,'空中连击');
  assert.ok(!p.grounded && p.airHeavy);
  advance(run, 8, { heavy:true });
  assert.equal(foe.hp, 64);
});

test('持盾工能挡正面轻拳，破盾后和身后均可击中', () => {
  const [run, foe] = sparring('shield');
  strike(run, 'light');
  assert.equal(foe.hp, 100);
  strike(run, 'heavy');
  assert.ok(foe.shieldOpen > 0);
  strike(run, 'light');
  assert.ok(foe.hp < 100);
  advance(run,100);
  run.player.x = foe.x + 29;
  run.player.face = -1;
  // The guard has committed to a bash towards the left.
  foe.face = -1;
  foe.action = 'bash';
  foe.age = 1;
  const before = foe.hp;
  strike(run,'light');
  assert.ok(foe.hp < before);
});

test('举拳挡住锤扫，站着挡不住震波，读到举锤信号可以跃过', () => {
  function faceBoss(jumpWave) {
    const run = new Run();
    run.enter(2);
    run.player.x = 472;
    const foe = run.enemies[0];
    let blocked = false, sawWave = false, jumped = false;
    for (let i = 0; i < 240; i++) {
      const jump = jumpWave && foe.action === 'slam' && foe.age === 35;
      run.step({ guard: !jump, jump });
      if (jump) jumped = true;
      blocked ||= run.events.includes('block');
      sawWave ||= run.events.includes('quake');
      if (sawWave && i > 200) break;
    }
    return { hp: run.player.hp, blocked, sawWave, jumped };
  }
  const standing = faceBoss(false);
  assert.ok(standing.blocked && standing.sawWave);
  assert.equal(standing.hp, 81);
  const jumping = faceBoss(true);
  assert.ok(jumping.jumped && jumping.sawWave);
  assert.equal(jumping.hp, 100);
});

test('出口守卫需击败；战败重试仅重置本区，新游玩从厂区外街开始', () => {
  const run = new Run();
  run.player.x = run.zone.width - 55;
  advance(run, 25, { dir: 1 });
  assert.equal(run.zoneIndex, 0);
  assert.equal(run.player.x, run.zone.width-48);
  run.enemies.find(e => e.gate).hp = 0;
  advance(run, 12, { dir: 1 });
  assert.equal(run.zoneIndex, 1);
  const count=run.enemies.length;
  run.defeated++;
  run.enemies[0].hp = 0;
  run.items[0].taken = true;
  run.player.hp = 1;
  run.takeHit(9,run.player.x+20,true);
  assert.equal(run.status,'lost');
  run.retry();
  assert.equal(run.zoneIndex,1);
  assert.equal(run.player.hp,100);
  assert.equal(run.defeated,0);
  assert.equal(run.items[0].taken,false);
  assert.equal(run.enemies.filter(e=>e.hp>0).length,count);
  assert.equal(new Run().zoneIndex,0);
});

test('角色关键姿势对应有效帧，两种头目预警使用不同图像', () => {
  const run = new Run();
  for (const [move, spec] of Object.entries(art.STRIKES)) {
    const pose = art.playerPose({ ...run.player, action: { move, age: spec.wind+1 } });
    assert.equal(pose, move);
    assert.ok(art.FIST_POSES[pose]);
  }
  assert.equal(art.playerPose({ ...run.player, crawl: true }), 'crawl');
  assert.equal(art.playerPose({ ...run.player, guard: true }), 'guard');
  for (const [kind, move] of [['brawler','punch'],['shield','bash'],['thrower','throw'],['foreman','sweep'],['foreman','slam']]) {
    const read = age => art.enemyPose({ kind, action:move, age });
    const wind = read(8), strike = read(art.ENEMY_MOVES[move].wind+1);
    assert.ok(art.FIST_POSES[wind] && art.FIST_POSES[strike]);
    assert.notEqual(wind,strike);
  }
  assert.notEqual(art.enemyPose({ kind:'foreman',action:'sweep',age:12 }),
    art.enemyPose({ kind:'foreman',action:'slam',age:12 }));
});

function equippedRun(kind, area = 0) {
  const run = new Run();
  run.enter(area);
  run.enemies = [];
  run.items = [{ kind, x:40, y:202, taken:false }];
  run.step();
  return run;
}

test('遇敌数量、同地面身高、衣着图像与西装混混掉枪', () => {
  const count = { punk:0, bruiser:0, suit:0 }, run = new Run();
  for (let zone = 0; zone < 3; zone++) {
    run.enter(zone);
    for (const e of run.enemies.filter(e => e.kind in count)) {
      count[e.kind]++;
      assert.equal(e.height, run.player.h * (e.kind === 'punk' ? .85 : .95));
    }
  }
  assert.deepEqual(count,{punk:8,bruiser:2,suit:1});
  run.enter(0);
  const e=run.enemies.find(e=>e.kind==='suit');
  run.hitFoe(e,{move:'heavy'},{power:80,push:0});
  const drop=run.items.find(item=>item.kind==='gun');
  run.player.x=drop.x;
  until(run,()=>run.player.weapon?.kind==='gun');
  assert.equal(run.player.weapon.rounds,30);
  assert.equal(run.player.weapon.spare,2);
});

test('30 发加两匣，按次单发，提前换弹弃余，满匣和无备用时均不耗弹', () => {
  const run=equippedRun('gun'), p=run.player, gun=p.weapon;
  strike(run,'heavy');
  assert.equal(gun.spare,2);
  for (let i=0;i<18;i++) strike(run,'light');
  assert.equal(gun.rounds,12);
  strike(run,'heavy');
  assert.deepEqual([gun.rounds,gun.spare],[30,1]);
  for (let i=0;i<30;i++) strike(run,'light');
  strike(run,'light');
  assert.deepEqual([gun.rounds,gun.spare],[0,1]);
  strike(run,'heavy');
  strike(run,'light');
  strike(run,'heavy');
  assert.deepEqual([gun.rounds,gun.spare],[29,0]);
  for (let i=0;i<29;i++) strike(run,'light');
  assert.equal(p.weapon,null);
  run.step({light:true});
  assert.equal(p.action.move,'jab');
});

test('换弹受击中止，空中 K 等落地，趴着换弹不会卡进管顶', () => {
  const run=equippedRun('gun',1), p=run.player;
  strike(run,'light');
  run.step({heavy:true}); advance(run,10);
  run.takeHit(2,p.x+25,true); advance(run,55);
  assert.deepEqual([p.weapon.rounds,p.weapon.spare],[29,2]);
  run.step({jump:true}); advance(run,4);
  run.step({heavy:true});
  assert.ok(p.reloadOnLanding && !p.action);
  until(run,()=>p.action?.move==='gunReload');
  assert.ok(p.grounded);
  until(run,()=>!p.action);
  assert.deepEqual([p.weapon.rounds,p.weapon.spare],[30,1]);
  p.x=250;
  run.step({light:true,down:true});
  advance(run,12);
  run.step({heavy:true,down:true});
  for(let i=0;i<46;i++){ assert.equal(p.h,model.CRAWLING); run.step(); }
  assert.deepEqual([p.weapon.rounds,p.weapon.spare],[30,0]);
});

test('武器交换保留余弹，跨区快照独立，战败重试与新开一局', () => {
  const run=equippedRun('gun'), p=run.player;
  strike(run,'light');
  run.items.push({kind:'staff',x:p.x,y:p.y,taken:false});
  run.step();
  assert.equal(p.weapon.kind,'gun');
  run.step({exchange:true});
  assert.equal(p.weapon.kind,'staff');
  assert.equal(run.items.at(-1).weapon.rounds,29);
  run.step({exchange:true});
  p.x=run.zone.width-23;run.step();
  assert.equal(run.zoneIndex,1);
  assert.deepEqual([run.player.weapon.rounds,run.entryWeapon.rounds],[29,29]);
  strike(run,'light');
  assert.equal(run.player.weapon.rounds,28);
  run.takeHit(100,run.player.x+30,false);run.retry();
  assert.deepEqual([run.player.weapon.rounds,run.player.weapon.spare],[29,2]);
  assert.equal(new Run().player.weapon,null);
});

test('棍斧站、趴、跳的命中范围；贴地攻击结束后仍能从管口爬出', () => {
  for(const [kind,moves] of [['staff',['staffSwing','staffLow','staffAir']],['axe',['axeChop','axeLow','axeAir']]]){
    for(const [i,posture] of ['stand','low','air'].entries()){
      const run=equippedRun(kind), p=run.player;
      const foe=new Run().enemies.find(e=>e.kind==='bruiser');
      p.x=200;foe.x=foe.min=foe.max=226;foe.delay=999;run.enemies=[foe];
      if(posture==='air'){p.grounded=false;p.y=184;p.vy=0;}
      run.step({down:posture==='low',light:true});
      assert.equal(p.action.move,moves[i]);
      until(run,()=>foe.hp<foe.maxHp, {down:posture==='low'},25);
    }
    const run=equippedRun(kind,1),p=run.player;
    p.x=246;run.step({down:true,heavy:true});
    assert.equal(p.action.move,moves[1]);
    for(let i=0;i<18;i++){assert.equal(p.h,model.CRAWLING);run.step({dir:1});}
    until(run,()=>p.x>356,{dir:1},110);
    assert.equal(p.h,model.STANDING);
  }
});

test('棒击大地落地时震到前方和脚后，空中旋风斧扫过两侧，每个敌人只受击一次', () => {
  for(const kind of ['staff','axe']){
    const run=equippedRun(kind), p=run.player;
    p.x=200;p.y=177;p.grounded=false;p.vy=1;
    run.enemies=(kind === 'staff' ? [-17,29] : [-29,29]).map(dx=>{
      const e=new Run().enemies.find(e=>e.kind==='bruiser');
      e.x=e.min=e.max=p.x+dx; e.delay=999; return e;
    });
    run.step({heavy:true});
    assert.equal(p.action.move,kind==='staff'?'staffSlam':'axeSpin');
    if(kind==='staff')while(!p.grounded){assert.equal(run.enemies[0].hp,46);run.step();}
    until(run,()=>!p.action);
    for(const e of run.enemies)assert.equal(e.hp,kind==='staff'?19:14);
  }
});

test('子弹按方向和高度只打第一个目标，矮管挡高射线，趴下躲过西装混混的射击', () => {
  const run=equippedRun('gun',1),p=run.player;
  p.x=150;
  const a=new Run().enemies.find(e=>e.kind==='bruiser'),b={...a};
  Object.assign(a,{x:270,min:270,max:270,delay:999});
  Object.assign(b,{x:285,min:285,max:285,delay:999});
  run.enemies=[b,a];
  strike(run,'light'); advance(run,25);
  assert.equal(a.hp,46);
  run.step({down:true,light:true});advance(run,23,{down:true});
  assert.deepEqual([a.hp,b.hp],[29,46]);
  run.enemies=[];
  p.x=1170;
  run.fireBullet(p.x+70,p.y-32,-1,false);
  advance(run,17,{down:true});assert.equal(p.hp,100);
  run.fireBullet(p.x+70,p.y-32,-1,false);
  advance(run,17);assert.equal(p.hp,89);
});

test('所有新动作、敌人衣色与站高在图集中有独立的有效画面', () => {
  const {ARSENAL_POSES:poses,playerPose,enemyPose}=art;
  for(const kind of ['gun','staff','axe']){
    const keys=[];
    for(const posture of ['stand','low','air']){
      const run=equippedRun(kind),p=run.player;
      if (posture==='air'){p.grounded=false;p.vy=-2;p.y-=12;}
      run.step({down:posture==='low',light:true});
      advance(run,kind==='gun'?1:7,{down:posture==='low'});
      const pose=playerPose(p);
      if (pose==='J1') {
        assert.equal(kind,'staff');
        assert.equal(posture,'stand');
        assert.ok(Number.isInteger(art.selectedStaffFrame(p)));
      } else {
        const frame = art.AXE_CHOP_MOTION[pose]?.frame || art.STAFF_MOTION[pose]?.frame || poses[pose];
        assert.ok(frame?.[2]>0 && frame[3]>0,pose);
      }
      keys.push(pose);
    }
    assert.equal(new Set(keys).size,3);
  }
  for(const e of new Run().enemies.filter(e=>['punk','bruiser','suit'].includes(e.kind))){
    const frame=poses[enemyPose(e)];
    assert.ok(frame);
    assert.equal(frame[3], e.kind==='punk' ? 173 : 194);
  }
});

function measuredTarget(template, playerX, face, edge) {
  const x = playerX + face * (edge + Math.sign(edge) * model.foeRadius(template.kind));
  return { ...template, x, min:x, max:x, hp:100, maxHp:100, delay:999 };
}

test('趴地、空中 J 均用原七张图平送到 54 后收回，两手全程贴棍', () => {
  const frames=vm.runInContext('STAFF_MOTION',runtime);
  for (const [move,grounded,crawl] of [['staffLow',true,true],['staffAir',false,false]]) {
    const spec=art.WEAPON_MOVES[move],p={grounded,crawl,action:{move,weapon:'staff',age:0}};
    const samples=[];
    for(let age=1;age<spec.end;age++) {
      p.action.age=age;
      const pose=art.playerPose(p),frame=frames[pose],rig=art.heldWeaponLayout(p,pose);
      assert.ok(frame,pose);
      assert.equal(rig.xy,0);
      assert.equal(rig.shift,0);
      const [rearX,rearY,frontX,frontY]=frame.hands;
      assert.equal(rearY,frontY);
      assert.ok((frontX-rearX)*.2>5);
      assert.ok((frontX-rearX)*.2<rig.grip*rig.unit);
      samples.push({pose,tip:rig.tip});
    }
    const forward=samples.slice(0,spec.wind+1);
    assert.equal(new Set(forward.map(s=>s.pose)).size,7);
    assert.ok(forward.slice(1).every((s,i)=>s.tip>forward[i].tip));
    assert.ok(forward.at(-1).tip-forward[0].tip>10);
    assert.ok(samples.slice(spec.wind,spec.wind+spec.active).every(s=>Math.abs(s.tip-54)<1e-6));
    const retreat=samples.slice(spec.wind+spec.active-1);
    assert.ok(retreat.slice(1).every((s,i)=>s.tip<=retreat[i].tip));
    assert.equal(samples.at(-1).tip,samples[0].tip);
  }
});

test('站立 J1 的整身图实际绘出前送和收势，正反向都在有效段打中 54 的目标', () => {
  for (const face of [-1,1]) {
    const run=equippedRun('staff'), p=run.player, {sprites,draw}=crawlRenderer();
    Object.assign(p,{x:300,face});
    const foe=measuredTarget(new Run().enemies.find(e=>e.kind==='bruiser'),p.x,face,54);
    run.enemies=[foe];
    const spec=art.WEAPON_MOVES.staffSwing, painted=new Set(), frames=[];
    let damageTicks=0, previousHp=foe.hp;
    run.step({light:true});
    for (let tick=0; p.action && tick<spec.end+24; tick++) {
      const n=art.selectedStaffFrame(p);
      assert.equal(art.playerPose(p),'J1');
      assert.ok(Number.isInteger(n) && n>=0 && n<34);
      const actual=draw(p);
      assert.ok(actual.length && actual.every(c=>c[0]===sprites.selectedStaff),'每一层都应来自选定图集');
      painted.add(JSON.stringify(actual.map(c=>c.slice(1,5))));
      frames.push(n);
      if (foe.hp!==previousHp) {
        damageTicks++;
        assert.ok(p.action.age>spec.wind && p.action.age<=spec.wind+spec.active);
        assert.ok(Math.abs(art.selectedStaffTip('J1',n).x-54)<1,'前送到判定边缘');
        previousHp=foe.hp;
      }
      run.step();
    }
    assert.equal(p.action,null);
    assert.equal(damageTicks,1);
    assert.equal(foe.hp,85);
    assert.ok(frames.every((f,i)=>i===0||f>=frames[i-1]));
    assert.ok(painted.size>=5 && frames.at(-1)>=31);
    assert.equal(art.selectedStaffFrame(p),null);
  }
});

test('地面 K2 确实起跳，空中 K2 不二跳，脚落下后才由棍梢触地结算一次', () => {
  for (const airborne of [false,true]) for (const face of [-1,1]) {
    const run=equippedRun('staff'),p=run.player;
    Object.assign(p,{x:300,face});
    if(airborne) Object.assign(p,{grounded:false,y:182,vy:-3.6});
    const originY=p.y,landingX=300+(airborne?0:22*face);
    const template=new Run().enemies.find(e=>e.kind==='bruiser');
    const foe=measuredTarget(template,landingX,face,77),late=measuredTarget(template,landingX,face,92);
    run.enemies=[foe,late];
    let impact=0, footfall=0, lowestY=originY;const seen=new Set();
    for(let i=0;i<100;i++) {
      const wasGrounded=p.grounded;
      run.step(i===0 ? {heavy:true} : airborne ? {} : {dir:-face});
      const action=p.action;
      if(!action)break;
      const frame=art.selectedStaffFrame(p);
      assert.equal(art.playerPose(p),'K2');
      assert.equal(p.face,face);
      lowestY=Math.min(lowestY,p.y);seen.add(frame);
      if(!wasGrounded&&p.grounded){
        footfall=action.age;
        assert.equal(frame,27);
        assert.equal(foe.hp,100,'脚落地尚未伤害');
        assert.equal(p.x,landingX);
      }
      if(run.events.includes('staffImpact')){
        impact++;assert.ok(p.grounded && footfall>0 && action.age>footfall);
        assert.equal(action.age,art.WEAPON_MOVES.staffSlam.wind+1);
        assert.equal(frame,35);
        const tip=art.selectedStaffTip('K2',frame);
        assert.ok(Math.abs(tip.x-77)<1 && Math.abs(tip.y)<1,'棍梢到达落地点');
        assert.ok(run.effects.some(f=>f.kind==='staffImpact'&&f.x===landingX+77*face&&f.y===p.y));
        assert.equal(foe.hp,73);
        late.x=late.min=late.max=p.x+face*45;
      }
    }
    assert.equal(p.action,null);
    assert.equal(footfall,26);assert.equal(impact,1);
    assert.equal(foe.hp,73);assert.equal(late.hp,100);
    assert.ok(airborne ? lowestY===originY : originY-lowestY>20);
    assert.ok(seen.has(27)&&seen.has(35)&&seen.has(38));
  }
});

test('第一拳、普通棍斧与棒击大地在两个朝向都刚好触及目标近缘，迈出一步即落空', () => {
  const cases = [
    [null,'light','stand',31,9],
    ['staff','light','stand',54,15], ['staff','light','low',54,12], ['staff','light','air',54,17],
    ['axe','light','stand',54,22], ['axe','light','low',54,16], ['axe','light','air',54,23],
    ['staff','heavy','stand',77,27], ['axe','heavy','stand',54,32]
  ];
  for (const [kind,button,posture,reach,damage] of cases) {
    for (const face of [-1,1]) {
      const run = new Run(), p = run.player;
      Object.assign(p,{x:300,face,weapon:kind && {kind}});
      if (posture==='air') Object.assign(p,{grounded:false,y:182,vy:0});
      const template = run.enemies.find(e=>e.kind==='bruiser');
      const edges = [reach-.1,reach,reach+.1,reach+2.95];
      const reverse = kind==='staff' && button==='heavy' ? 13.8 : kind==='axe' && button==='heavy' ? 54 : 0;
      if (reverse) edges.push(-reverse,-reverse-.1,-reverse-2.95);
      const center=p.x+(kind==='staff' && button==='heavy' ? 22*face : 0);
      run.enemies = edges.map(d=>measuredTarget(template,center,face,d));
      run.step({[button]:true,down:posture==='low'});
      if (kind==='axe' && button==='light' && posture!=='low') {
        // Check the painted blade against the stationary target at maximum reach.
        const edgeTarget = run.enemies[1];
        const targetTop = edgeTarget.y-edgeTarget.height;
        const targetBottom = edgeTarget.y;
        let previous = [];
        for (let tick=0; tick<60 && p.action && edgeTarget.hp===100; tick++) {
          previous = axeBladePoints(p).map(([x,y]) => [x,y+p.y]);
          run.step();
        }
        assert.ok(p.action && edgeTarget.hp<100,'斧刃须在有效段碰到最远目标');
        const sweep = previous.concat(axeBladePoints(p).map(([x,y]) => [x,y+p.y]));
        assert.ok(Math.max(...sweep.map(point => point[0]))>=reach-.000001);
        assert.ok(Math.min(...sweep.map(point => point[1]))<=targetBottom);
        assert.ok(Math.max(...sweep.map(point => point[1]))>=targetTop);
      }
      until(run,()=>!p.action&&!run.freeze,{down:posture==='low'});
      assert.deepEqual(run.enemies.map(e=>e.hp), reverse
        ? [100-damage,100-damage,100,100,100-damage,100,100]
        : [100-damage,100-damage,100,100], [kind,button,posture,face].join('/'));
    }
  }
});

test('K2 棍梢悬在断桥上方时，已有脚步落地，仍不伤敌、不破箱、不产生击地波', () => {
  const run=new Run(), p=run.player;
  Object.assign(p,{x:485,weapon:{kind:'staff'}});
  const template=run.enemies.find(e=>e.kind==='bruiser');
  run.enemies=[-12,28].map(edge=>measuredTarget(template,507,1,edge));
  run.boxes=[{x:500,y:202,hp:15}];
  let footfall=false, wave=false;
  run.step({heavy:true});
  for(let tick=0;p.action&&tick<100;tick++){
    run.step();
    footfall ||= run.events.includes('land');
    wave ||= run.events.includes('staffImpact');
  }
  assert.equal(p.action,null);assert.ok(footfall);assert.equal(wave,false);
  assert.deepEqual(run.enemies.map(e=>e.hp),[100,100]);assert.equal(run.boxes[0].hp,15);
});

function drawnWeaponHull(rig, vertices = art.PROP_ART[rig.kind].hull) {
  const axisY = art.PROP_ART[rig.kind].axisY;
  return vertices.map(([x,y]) => [
    rig.shift + rig.gx + rig.unit*((x-rig.grip)*rig.xx + (y-axisY)*rig.yx),
    rig.gy + rig.unit*((x-rig.grip)*rig.xy + (y-axisY)*rig.yy)
  ]);
}

function axeBladePoints(player) {
  const rig = art.heldWeaponLayout(player,art.playerPose(player));
  const axe = art.PROP_ART.axe;
  return drawnWeaponHull(rig,axe.hull.filter(([x]) => x>=axe.socket));
}

test('趴着持械时，棍沿身侧放平，斧头靠胯、斧柄朝肩，两件武器都低于管底', () => {
  const unit = art.FIGHTER_SCALE / art.ART_PIXELS;
  const [waist, hipHeight] = art.CRAWL_WAIST.crawl;
  const hip = [(waist + 10) * unit, -hipHeight * unit];
  for (const kind of ['staff', 'axe']) {
    const run = equippedRun(kind, 1), p = run.player;
    p.x = 260;
    run.step({down:true});
    const pose = art.playerPose(p);
    assert.equal(pose, kind + 'Carry');
    const rig = art.heldWeaponLayout(p, pose);
    const points = drawnWeaponHull(rig);
    const xs = points.map(([x]) => x), ys = points.map(([,y]) => y);
    assert.ok(p.y + Math.min(...ys) >= run.zone.ducts[0].bottom);
    assert.ok(Math.max(...ys) <= 1e-6, kind + ' 携带时不能穿进地板');
    const shape = art.PROP_ART[kind];
    const [butt, socket] = drawnWeaponHull(rig, [[0,shape.axisY], [shape.socket,shape.axisY]]);
    if (kind === 'staff') {
      const {hands, frame} = art.STAFF_MOTION[pose];
      assert.equal(hands.length, 4);
      for (let i=0; i<hands.length; i+=2) {
        assert.ok((hands[i]-frame[4])*unit > butt[0] && (hands[i]-frame[4])*unit < socket[0]);
        assert.ok(Math.abs((hands[i+1]-frame[3])*unit-rig.gy) < .1, '两只手都握在棍身上');
      }
      assert.ok(rig.tip-rig.gx < p.h/2, '棍头在前手只露出一小截');
      assert.ok(Math.abs(butt[1] - socket[1]) <= 2, '长棍沿趴姿水平放好');
      assert.ok(Math.min(...xs) < hip[0] - p.h, '棍尾伸向双脚');
    } else {
      const body = art.CRAWL_CARRY_POSES[pose].frame;
      assert.deepEqual(body.slice(2), art.FIST_POSES.crawl.slice(2));
      assert.ok(Math.max(...xs) <= (body[2]-body[4])*unit, '斧头携带时不能探出撑地手');
      const blade = axeBladePoints(p);
      const centerX = (Math.min(...blade.map(([x]) => x)) + Math.max(...blade.map(([x]) => x))) / 2;
      const centerY = (Math.min(...blade.map(([,y]) => y)) + Math.max(...blade.map(([,y]) => y))) / 2;
      assert.ok(Math.hypot(centerX - hip[0], centerY - hip[1]) < p.h, '斧头靠近胯部');
      assert.ok(butt[0] > rig.gx && rig.gx > socket[0], '斧柄从胯侧朝向身前的肩');
      assert.ok(socket[1] - butt[1] >= 1, '斧柄靠肩的一端明显高于斧座');
    }
  }
});

test('棍斧都能贴身左右爬行，停住后以 J 或 K 低位出招，再收回身侧', () => {
  for (const kind of ['staff', 'axe']) {
    const run = equippedRun(kind, 1), p = run.player;
    p.x = 265;
    for (const dir of [-1, 1]) {
      const previousX = p.x;
      advance(run, 10, {down:true, dir});
      assert.ok((p.x - previousX) * dir > 0);
      assert.equal(p.face, dir);
      const travel = p.crawlTravel;
      run.step(); // The low duct still requires a crawl when S is released.
      assert.equal(p.crawlTravel, travel);
      assert.equal(p.h, model.CRAWLING);
      assert.equal(art.playerPose(p), kind + 'Carry');
      for (const button of ['light', 'heavy']) {
        const tucked = art.heldWeaponLayout(p, art.playerPose(p)).tip;
        run.step({[button]:true});
        const move = kind + 'Low';
        assert.equal(p.action.move, move);
        const spec = art.WEAPON_MOVES[move], tips = [];
        for (let age = 1; age < spec.end; age++) {
          assert.equal(p.action.age, age);
          const pose = art.playerPose(p), rig = art.heldWeaponLayout(p, pose);
          tips.push(rig.tip);
          if (age === spec.wind + 1) assert.equal(pose, move);
          const ys = drawnWeaponHull(rig).map(([,y]) => y);
          assert.ok(p.y + Math.min(...ys) >= run.zone.ducts[0].bottom, pose + ' 不能穿过管顶');
          assert.ok(Math.max(...ys) <= .5, pose + ' 不能穿进地板');
          run.step();
        }
        const between = tip => tip > tucked + 2 && tip < spec.reach - 2;
        assert.ok(tips.slice(0, spec.wind).some(between), move + ' 平滑出招');
        assert.ok(tips.slice(spec.wind + spec.active).some(between), move + ' 逐步收回身侧');
        assert.equal(p.action, null);
        assert.equal(art.playerPose(p), kind + 'Carry');
        assert.equal(p.crawlTravel, travel);
      }
    }
    until(run, () => !p.crawl, {dir:1});
    assert.equal(p.h, model.STANDING);
    assert.notEqual(art.playerPose(p), kind + 'Carry');
  }
});

test('站立和空中 J 将斧刃举过头顶再向前下劈，劈完抽斧回手', () => {
  for (const move of ['axeChop','axeAir']) {
    const run = equippedRun('axe'), player = run.player;
    run.step({ light:true, jump:move==='axeAir' });
    assert.equal(player.action.move,move);
    const spec = art.WEAPON_MOVES[move];
    assert.equal(spec.end,move==='axeAir' ? 24 : 25);
    const frames = [];
    const bodyFrames = new Set();
    while (player.action && frames.length<spec.end) {
      const pose = art.playerPose(player);
      if (art.AXE_CHOP_MOTION[pose]) bodyFrames.add(pose);
      const points = axeBladePoints(player);
      frames.push({
        age:player.action.age,
        y:Math.max(...points.map(point => point[1])),
        front:Math.max(...points.map(point => point[0]))
      });
      run.step();
    }
    assert.equal(frames.length,spec.end-1,move);
    assert.ok(bodyFrames.size>=3,move+' 人物有举斧、下劈和收势动作');
    const lift = frames.filter(frame => frame.age<=spec.wind);
    const cut = frames.filter(frame => frame.age>spec.wind && frame.age<=spec.wind+spec.active);
    const highest = Math.min(...lift.map(frame => frame.y));
    const lowest = Math.max(...cut.map(frame => frame.y));
    assert.ok(highest < -model.STANDING,move+' 高点时斧刃须全部高于头顶');
    assert.ok(lowest-highest > model.STANDING*.7,move+' 斧刃从头顶向前下方劈落');
    assert.ok(new Set(cut.map(frame => Math.round(frame.y))).size >= 3,move+' 下劈中有过渡帧');
    assert.ok(frames.at(-1).front < Math.max(...cut.map(frame => frame.front))-6,move+' 收回斧头');
  }
});

test('即将落地时按空中 J，着地后继续下劈并完整收势，每个敌人只掉一次血', () => {
  for (const face of [-1,1]) {
    const run = equippedRun('axe'), player = run.player;
    Object.assign(player,{x:300,face,grounded:false,y:201,vy:1});
    const template = new Run().enemies.find(enemy => enemy.kind==='bruiser');
    const foe = measuredTarget(template,player.x,face,34);
    run.enemies = [foe];
    run.step({light:true});
    assert.equal(player.action?.move,'axeAir');
    assert.ok(player.grounded);
    const spec = art.WEAPON_MOVES.axeAir;
    let lastAge = 0, previousHp = foe.hp, hits = 0;
    for (let tick=0; player.action && tick<spec.end+30; tick++) {
      const age = player.action.age;
      if (foe.hp < previousHp) {
        hits++;
        assert.ok(age>spec.wind && age<=spec.wind+spec.active,'只在下劈有效段产生伤害');
      }
      previousHp = foe.hp;
      lastAge = age;
      run.step();
    }
    assert.equal(player.action,null);
    assert.equal(lastAge,spec.end-1);
    assert.equal(hits,1);
    assert.equal(foe.hp,100-spec.power);
  }
});

test('独立的棍身斧柄维持旧长的 1.2 倍，实际画出的尖端对齐普通、砸地及回旋的判定', () => {
  const close=(actual,expected,tolerance=.000001)=>assert.ok(Math.abs(actual-expected)<tolerance,actual+' ≠ '+expected);
  close(model.STANDING,44*.8); close(model.CRAWLING,15*.8);
  close(art.FIST_POSES.idle[2]/4*.8,23);
  close(art.HELD_LENGTH.staff,1.2*Math.hypot(146,92)/4);
  close(art.HELD_LENGTH.axe,1.2*Math.hypot(83,20)/4);
  for (const move of ['staffLow','staffAir','axeChop','axeLow','axeAir','axeSpin']) {
    const spec=art.WEAPON_MOVES[move],kind=move.startsWith('axe')?'axe':'staff';
    const air=move.endsWith('Air');
    const p={weapon:{kind},grounded:!air,crawl:move.endsWith('Low'),action:{move,weapon:kind,age:spec.wind+1}};
    const allPoses=new Set();
    let previousShift, farthest = -Infinity;
    for(let i=0;i<spec.active;i++){
      p.action.age=spec.wind+1+i;
      const pose=art.playerPose(p),rig=art.heldWeaponLayout(p,pose);
      const points=drawnWeaponHull(rig);
      allPoses.add(pose);
      const tip=rig.spinning && rig.xx<0 ? Math.min(...points.map(v=>v[0])) : Math.max(...points.map(v=>v[0]));
      const expected=move==='axeSpin'?54*Math.cos(2*Math.PI*i/(spec.active-1)):54;
      if (move==='axeChop' || move==='axeAir') {
        assert.ok(tip<=spec.reach+.000001);
        farthest = Math.max(farthest,tip);
      } else close(tip,expected);
      if (move==='axeLow') assert.ok(Math.max(...points.map(v=>v[1]))<=0);
      if (move==='axeSpin') {
        if (previousShift!==undefined) assert.ok(Math.abs(rig.shift-previousShift)<5.3);
        assert.ok(Math.abs(rig.xx)<=1.000001);
        previousShift=rig.shift;
        const airborne=art.playerPose({...p,grounded:false});
        assert.ok(airborne.startsWith('axeSpinAir') && art.HAND_SOCKETS[airborne]);
      }
    }
    if (move==='axeChop' || move==='axeAir') close(farthest,spec.reach);
    if(move==='axeSpin') assert.equal(allPoses.size,4);
  }
});

test('步行、爬行、跳起和趴射不压扁人物，手枪各姿势的头部与步行同倍率', () => {
  let scale;
  const context = {
    save(){},restore(){},translate(){},rotate(){},scale(){},
    drawImage(image,sx,sy,sw,sh,dx,dy,dw,dh){ scale=[dw/sw,dh/sh]; }
  };
  const sprites = Object.create(art.FighterSprites.prototype);
  const base = new Run().player;
  for (const change of [{},{moving:true,stride:2},{crawl:true},{grounded:false},{guard:true}]) {
    sprites.draw(context,{...base,...change},10);
    assert.ok(Math.abs(scale[0]-scale[1])<1e-8);
    assert.ok(Math.abs(scale[0]-.2)<.012);
  }
  // Crown-to-chin measurements in the cropped artwork, before drawing on screen.
  for (const [changes,headPixels] of [
    [{},34.64], [{moving:true,stride:1},35.50], [{crawl:true},32.97],
    [{crawl:true,action:{move:'gunFire',weapon:'gun',posture:'low',age:2}},32.97],
    [{crawl:true,action:{move:'gunReload',weapon:'gun',posture:'low',age:14}},35.65],
    [{grounded:false},35.04], [{grounded:false,action:{move:'gunFire',weapon:'gun',posture:'air',age:2}},35.18]
  ]) {
    sprites.draw(context,{...base,weapon:{kind:'gun'},...changes},10);
    assert.ok(Math.abs(scale[0]-scale[1])<1e-8);
    assert.ok(Math.abs(scale[1]*headPixels-7.1)<.22);
  }
});
