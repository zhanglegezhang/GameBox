'use strict';

function within(x, band) {
  return x >= band.left && x <= band.right;
}

function floorStep(actor, target, speed) {
  const dx = clamp(target - actor.x, -speed, speed);
  actor.x += dx;
  actor.moving = dx !== 0;
  if (dx) actor.face = Math.sign(dx);
  actor.stride += Math.abs(dx) / 7;
  return actor.x === target;
}

class IronFistEncounters {
  constructor(run) {
    this.run = run;
    const spec = run.zone.encounters || {};
    this.maintenance = spec.maintenance && { ...spec.maintenance, phase:'closed' };
    this.freight = spec.freight && { ...spec.freight, phase:'waiting', age:0, missed:false, key:null };
    this.looseDeck = spec.looseDeck && { ...spec.looseDeck, phase:'ready', age:0 };
    this.steam = spec.steam && { ...spec.steam, phase:'ready', age:0, front:spec.steam.start, hit:false };
    this.ladder = spec.ladder && { ...spec.ladder, phase:'ready', age:0 };
    this.floats = (spec.floats || []).map(box => ({ ...box, released:false }));
    this.oil = spec.oil;
    this.emptyGun = spec.emptyGun && { ...spec.emptyGun, placed:false };
    this.scrap = spec.scrap && { ...spec.scrap, used:false };
    this.falling = new Map();
    this.changedDecks = null;
  }

  foe(role) {
    return this.run.enemies.find(e => e.encounterRole === role);
  }

  get platforms() {
    return this.changedDecks || this.run.zone.platforms;
  }

  hint() {
    const { player:p } = this.run;
    const s = this.freight;
    if (s?.key && !s.key.taken && p.x >= s.start) return '捡起金色钥匙可开东闸。';
    if (s && ['boarding','riding','sprint'].includes(s.phase)) return '跳上运料车截住带钥匙的混混。';
    if (s?.missed && p.x >= s.gateX - 35) return '击败来接应的守卫，再捡钥匙开闸。';
    return null;
  }

  advance(input) {
    this.advanceFreight();
    this.advanceBridge();
    this.advanceFloats(input);
    this.advanceSteam();
    this.advanceLadder();
    this.advanceFalling();
    const empty = this.emptyGun;
    const p = this.run.player;
    if (empty && !empty.placed && Math.abs(empty.x-p.x) < 115) {
      empty.placed = true;
      this.run.placeWeapon({kind:'gun',rounds:0,spare:0},empty.x,empty.y);
    }
  }

  hit(e, fromPlayer) {
    if (!fromPlayer) return;
    if (e.encounterRole === 'keyRunner' && !this.freight.missed) e.recoil = null;
    if (e.encounterRole === 'parley') this.hitParley(e);
    if (e.encounterRole === 'feign' && !e.encounterUsed && !e.pitFall) {
      e.encounterUsed = true;
      e.encounterPose = 'feign';
      e.feignAge = 0;
      e.action = e.actionWind = e.recoil = null;
      e.stun = e.counter = 0;
    }
    if (this.ladder?.phase === 'climb' && e.encounterRole === 'ladderClimber') this.breakLadder(e);
  }

  defeats(e, bank) {
    switch (e.encounterRole) {
      case 'parley':
        if (this.maintenance.phase !== 'open') this.maintenance.phase = 'refused';
        break;
      case 'keyRunner':
        this.dropFreightKey(e,bank);
        break;
      case 'ladderClimber':
        if (this.ladder.phase === 'climb') this.breakLadder(e);
        break;
      case 'evacuate':
        if (e.y !== FLOOR_Y && !e.sheltered) this.startFalling(e);
        break;
      case 'gunGuard':
        if (e.takenGun) this.run.placeWeapon(e.takenGun,bank ?? e.x,bank === undefined ? e.y : FLOOR_Y);
        e.takenGun = null;
        e.shieldX = null;
        return true;
    }
    return false;
  }

  updateEnemy(e) {
    if (e.passive) return true;
    switch (e.encounterRole) {
      case 'parley': return this.updateParley(e);
      case 'feign': return this.updateFeign(e);
      case 'freightGuard': return !this.freight.missed;
      case 'keyRunner':
        if (!this.freight.missed) {
          e.recoil = null;
          return true;
        }
        break;
      case 'bridgeBruiser': return this.updateBruiser(e);
      case 'evacuate': return this.updateEvacuee(e);
      case 'ladderBase':
        if (this.ladder.supporter === e) return true;
        // The pair move together in advanceLadder.
      case 'ladderClimber': return this.ladder.phase === 'gather' || this.ladder.phase === 'climb';
      case 'gunGuard': return this.updateGunGuard(e);
    }
    return false;
  }

  hitParley(e) {
    const door = this.maintenance;
    if (door.phase === 'pleading' || door.phase === 'leading') {
      door.phase = 'refused';
      e.encounterPose = null;
      return;
    }
    if (door.phase !== 'closed' || e.hp > e.maxHp / 2 || e.pitFall) return;
    door.phase = 'pleading';
    door.age = 0;
    e.encounterPose = 'surrender';
    e.action = e.actionWind = e.recoil = null;
    e.stun = e.counter = 0;
    const p = this.run.player;
    p.queued = null;
    p.queueTime = 0;
    this.run.announce('我就上个夜班……收手，往前走。',95);
  }

  updateParley(e) {
    const door = this.maintenance;
    const { player:p } = this.run;
    if (door.phase === 'pleading') {
      e.face = Math.sign(p.x-e.x) || e.face;
      if (++door.age >= 18 && p.x >= e.x+36) door.phase = 'leading';
      return true;
    }
    if (door.phase === 'leading') {
      const underPipe = this.run.zone.ducts.some(pipe=>within(e.x,pipe));
      e.encounterPose = underPipe ? 'duck' : 'surrender';
      if (floorStep(e,door.left-10,3.5)) {
        door.phase = 'open';
        e.encounterPose = null;
        e.passive = true;
        const x = (door.left + door.right) / 2;
        this.changedDecks = [...this.run.zone.platforms,door];
        this.run.items.push({kind:'bread',x,y:door.y,taken:false,encounterReward:true});
        this.run.announce('维修侧门已开，跳上去拿面包。',100);
        this.run.events.push('serviceDoor');
      }
      return true;
    }
    return door.phase === 'open';
  }

  updateFeign(e) {
    if (e.encounterPose !== 'feign') return false;
    if (e.feignAge < 9) {
      const progress = ++e.feignAge/9;
      e.height = FOES[e.kind].height+(13-FOES[e.kind].height)*progress;
      return true;
    }
    const { player:p } = this.run;
    const dx = p.x-e.x;
    if (dx*p.face <= 0 || Math.abs(dx) > 116 || Math.abs(p.y-e.y) > 35 || e.stun) return true;
    if (Math.abs(dx) > 16) {
      const target = clamp(p.x - p.face * 13,e.min,e.max);
      floorStep(e,target,1.63);
      return true;
    }
    e.encounterPose = null;
    e.height = FOES[e.kind].height;
    e.face = Math.sign(dx) || e.face;
    e.action = 'quickPunch';
    e.actionWind = 14;
    e.age = 0;
    e.struck = false;
    this.run.events.push('ghostRise');
    return true;
  }

  advanceFreight() {
    const state = this.freight;
    if (!state) return;
    const runner = this.foe('keyRunner');
    const guard = this.foe('freightGuard');
    const p = this.run.player;
    if (guard) guard.passive = !state.missed;
    if (state.key && !state.key.taken) {
      if (p.x >= this.run.zone.width-115 && runner?.hp === 0 &&
          Math.abs(p.x-state.key.x) > 170) this.moveKeyToGate(state.key);
      if (state.key.y > FLOOR_Y || state.key.x >= this.run.zone.width-48 ||
          this.run.surface(state.key.x,state.key.y,state.key.y) === null) this.moveKeyToGate(state.key);
    }
    if (!runner || runner.hp <= 0) return;
    const cart = this.run.machines.find(m => m.id === state.cart);
    if (state.phase === 'waiting' && p.x >= state.start) {
      state.age = 0;
      if (p.x > state.gateX || !cart) {
        this.missFreight(runner);
      } else {
        state.phase = 'boarding';
        state.boardX = runner.x;
        this.run.announce('钥匙被抢走了！跳上运料车截住他。',115);
        this.run.events.push('freightStart');
      }
    }
    if (state.phase === 'boarding') {
      const phase = ++state.age / 14;
      runner.x = state.boardX + (cart.from + 6 - state.boardX)*phase;
      runner.y = FLOOR_Y + (cart.y - FLOOR_Y)*phase - 19*Math.sin(Math.PI*phase);
      runner.face = 1;
      if (phase >= 1) Object.assign(state,{phase:'riding',age:0});
    } else if (state.phase === 'sprint') {
      const arrived = floorStep(runner,state.gateX,4.1);
      if (!cart || !onDeck(cart,runner.x)) runner.y = Math.min(FLOOR_Y,runner.y+(++state.age)*1.1);
      if (arrived) this.missFreight(runner);
    }
  }

  moveCart(m) {
    const state = this.freight;
    if (!state || m.id !== state.cart) return false;
    const runner = this.foe('keyRunner');
    if (!runner || runner.hp <= 0) return false;
    if (state.phase === 'waiting' || state.phase === 'boarding') return true;
    if (state.phase !== 'riding') return false;
    m.prevX = m.x;
    m.tick = Math.min(81,30 + Math.max(0,++state.age-11)*.74);
    positionMachine(m);
    runner.x = m.x+6;
    runner.y = m.y;
    if (m.phase === 'right') {
      state.phase = 'sprint';
      state.age = 0;
    }
    return true;
  }

  missFreight(runner) {
    const state = this.freight;
    Object.assign(state,{phase:'gate',missed:true});
    Object.assign(runner,{x:state.gateX,y:FLOOR_Y,min:state.gateX-65,max:state.gateX+46,face:-1,reaction:8});
    const guard = this.foe('freightGuard');
    if (guard) {
      guard.passive = false;
      guard.reaction = 8;
    }
    this.run.announce('他在闸口叫来了枪手！',100);
    this.run.events.push('freightMiss');
  }

  freightLocked() {
    const state = this.freight;
    return Boolean(state && ((state.key && !state.key.taken) ||
      (state.missed && this.foe('freightGuard')?.hp > 0)));
  }

  moveKeyToGate(key) {
    const x = this.freight.gateX - 32;
    Object.assign(key,{x,y:FLOOR_Y,riding:null});
  }

  dropFreightKey(e, bank) {
    const state = this.freight;
    if (state.key) return;
    const x = bank ?? e.x;
    const y = this.run.surface(x,bank === undefined ? e.y-1 : FLOOR_Y-1,FIST_HEIGHT+3);
    const key = { kind:'gateKey',x,y,taken:false,riding:y === null ? null : this.run.ridingAt(x,y) };
    if (y === null || x >= this.run.zone.width-48) this.moveKeyToGate(key);
    state.key = key;
    state.phase = 'key';
    this.run.items.push(key);
    this.run.announce('闸门钥匙掉落！',95);
  }

  pickupKey() {
    this.run.announce(this.run.gateLocked() ? '钥匙到手！击败接应的枪手。' : '东闸已开　→',105);
  }

  traction(actor, desired) {
    if (!this.oil || actor.y !== FLOOR_Y || actor.grounded === false || !within(actor.x,this.oil)) {
      actor.oilVelocity = null;
      return desired;
    }
    const current = actor.oilVelocity ?? desired*.88;
    const next = desired ? current+(desired-current)*.09 : current*.94;
    actor.oilVelocity = Math.abs(next) < .075 ? 0 : next;
    return actor.oilVelocity;
  }

  slideEnemy(e, x, recoiling) {
    if (!this.oil || e.hp <= 0 || recoiling || e.recoil || e.pitFall) return;
    const wanted = e.x-x;
    e.x = x;
    const offset = this.traction(e,wanted);
    if (offset === wanted) {
      e.x += wanted;
      return;
    }
    const next = clamp(x+offset,e.min,e.max);
    e.x = this.run.limitObstacleTravel(e,e.height,foeRadius(e.kind),next);
    if (Math.abs(e.x-x-offset) > .01) e.oilVelocity = 0;
    e.moving ||= Math.abs(e.x-x) > .08;
    e.stride += (Math.abs(e.x-x)-Math.abs(wanted))/7;
  }

  advanceBridge() {
    const deck = this.looseDeck;
    if (deck?.phase !== 'warning' || ++deck.age < 18) return;
    const { run } = this;
    deck.phase = 'down';
    this.changedDecks = run.zone.platforms.flatMap(p => p.y === deck.y && p.left < deck.left && p.right > deck.right
      ? [{...p,right:deck.left},{...p,left:deck.right}] : [p]);
    for (const e of run.enemies) {
      if (e.y === deck.y && e.x > deck.left && e.x < deck.right && e.hp > 0) this.startFalling(e);
      else if (e.y === deck.y && e.x <= deck.left) e.max = Math.min(e.max,deck.left);
      else if (e.y === deck.y && e.x >= deck.right) e.min = Math.max(e.min,deck.right);
    }
    run.effect('debris',(deck.left+deck.right)/2,deck.y);
    run.announce('栈桥塌了！');
  }

  updateBruiser(e) {
    const deck = this.looseDeck;
    const p = this.run.player;
    if (deck.phase === 'down') return false;
    if (deck.phase === 'ready' && p.x >= deck.left-116 && p.x <= deck.right+100 && p.y <= 158) {
      if (floorStep(e,deck.left+11,1.65)) {
        deck.phase = 'warning';
        this.run.announce('栈桥松了！补跳到另一边，或落到下层。',80);
        this.run.events.push('bridgeCreak');
      }
    } else if (deck.phase === 'warning') {
      // Lure the player onto the loose span before the supports give.
      const target = clamp(p.x-(p.x>=e.x?16:-16),deck.left+12,deck.right-12);
      floorStep(e,target,1.2);
    }
    return true;
  }

  floatAt(x,y) {
    return this.floats.find(box => box.y === y && Math.abs(x-box.x) <= box.width/2);
  }

  advanceFloats(input) {
    const first = this.floats[0];
    if (!first) return;
    const { run } = this;
    const p = run.player;
    if (!first.released && input.dir > 0 && p.grounded && p.y === FLOOR_Y && !p.stun &&
        p.x >= first.x-first.width/2-BODY_RADIUS-3 && p.x <= first.x-7) {
      for (const box of this.floats) box.released = true;
      run.events.push('floatPush');
      run.announce('漂箱松开了！跳上去，顺水过渠。',85);
    }
    for (const box of this.floats) {
      if (!box.released || box.x >= box.stop) continue;
      const dx = Math.min(box.speed,box.stop - box.x);
      box.x += dx;
      if (p.grounded && p.riding === box.id) run.movePlayer(dx,false);
      for (const e of run.enemies) {
        if (e.hp > 0 && !e.pitFall && e.pursuitRide === box.id) e.x += dx;
      }
      for (const item of run.items) if (!item.taken && item.riding === box.id) item.x += dx;
    }
    const east = this.floats[1];
    if (east.x >= 1180 && !east.supplied) {
      east.supplied = true;
      run.items.push({kind:'bread',x:east.x,y:east.y,taken:false,riding:east.id,encounterReward:true});
    }
  }

  advanceSteam() {
    const s = this.steam;
    if (!s || s.phase === 'done') return;
    const { run } = this;
    const p = run.player;
    if (s.phase === 'ready') {
      if (p.x < s.start+4 || p.x >= s.end) return;
      s.phase = 'warning';
    }
    s.age++;
    if ([1,20,39].includes(s.age)) {
      run.events.push('steamBell');
      run.announce('锅炉警报 ' + (s.age === 1 ? '1' : s.age === 20 ? '2' : '3') +
        '/3　上架躲避，或钻检修通道。',29);
    }
    if (s.age < 55) return;
    s.phase = 'steam';
    s.front = Math.min(s.end,s.start+(s.age-55)*3.6);
    if (s.age === 55) run.events.push('steamRelease');
    if (!s.hit && !p.invuln && p.x >= Math.max(s.start,s.front-45) && p.x <= s.front &&
        p.x < s.end && p.y >= s.shelf.y+14) {
      s.hit = true;
      run.takeHit(22,s.start-10,false);
      if (p.hp > 0) {
        Object.assign(p,{x:s.safeX,safeX:s.safeX,y:FLOOR_Y,vy:0,grounded:true,riding:null,recoil:null});
        run.announce('被蒸汽逼出走廊　体力 -22',75);
      }
    }
    if (s.age >= 102) s.phase = 'done';
  }

  updateEvacuee(e) {
    const s = this.steam;
    if (s.phase === 'ready' || e.sheltered || (s.phase === 'done' && !e.evacAge)) return false;
    e.action = e.actionWind = null;
    if (!floorStep(e,e.refugeX,2.65)) return true;
    const age = e.evacAge = (e.evacAge || 0)+1;
    const progress = Math.min(1,age/18);
    e.y = FLOOR_Y + (s.shelf.y-FLOOR_Y)*progress - 8*Math.sin(Math.PI*progress);
    e.moving = true;
    e.stride += .35;
    if (progress === 1) Object.assign(e,{sheltered:true,min:s.shelf.left,max:s.shelf.right,reaction:null});
    return true;
  }

  advanceLadder() {
    const l = this.ladder;
    if (!l || l.phase === 'done' || l.phase === 'broken') return;
    const base = this.foe('ladderBase'), climber = this.foe('ladderClimber');
    if (!base?.hp || !climber?.hp) {
      if (climber && l.phase === 'climb') this.breakLadder(climber);
      else l.phase = 'done';
      return;
    }
    const p = this.run.player;
    if (l.phase === 'ready') {
      if (!p.grounded || p.y > l.y || !within(p.x,l)) return;
      l.phase = 'gather';
      l.face = p.face;
      l.x = clamp(p.x+l.face*16,l.left+18,l.right-23);
      this.run.announce('他们在搭人梯！可打落上面那个。',92);
    }
    if (l.phase === 'gather') {
      if (base.stun || climber.stun || base.recoil || climber.recoil) return;
      if (Math.abs(p.x-l.x) > 164) { l.phase = 'done'; return; }
      const planted = floorStep(base,l.x,2.05);
      const close = floorStep(climber,l.x-15*l.face,2.2);
      base.action = base.actionWind = climber.action = climber.actionWind = null;
      if (planted && close) {
        l.phase = 'climb';
        base.encounterPose = 'kneel';
        base.height = 19;
        climber.encounterPose = 'climb';
      }
      return;
    }
    if (base.stun || climber.stun) { this.breakLadder(climber); return; }
    const shoulder = FLOOR_Y-base.height;
    const step = Math.min(1,++l.age/9);
    const rise = clamp((l.age-11)/21,0,1);
    climber.x = l.x+(-15*(1-step)+8*rise)*l.face;
    climber.y = FLOOR_Y+(shoulder-FLOOR_Y)*step+(l.y-shoulder)*rise-11*Math.sin(Math.PI*rise);
    climber.face = Math.sign(p.x-climber.x) || climber.face;
    climber.moving = true;
    climber.stride += .68;
    if (rise === 1) {
      Object.assign(climber,{encounterPose:null,min:l.left,max:l.right,reaction:0,delay:17});
      this.releaseBase(base);
      l.phase = 'done';
    }
  }

  usingLadder(e) {
    return (this.ladder?.phase === 'gather' || this.ladder?.phase === 'climb') &&
      (e.encounterRole === 'ladderBase' || e.encounterRole === 'ladderClimber');
  }

  releaseBase(base) {
    if (!base) return;
    base.encounterPose = null;
    base.height = FOES[base.kind].height;
  }

  breakLadder(climber) {
    const base = this.foe('ladderBase');
    this.ladder.phase = 'broken';
    this.releaseBase(base);
    Object.assign(climber,{encounterPose:null,recoil:null,min:this.ladder.left-46,max:this.ladder.right+15});
    this.startFalling(climber,base);
    this.ladder.supporter = base?.hp > 0 ? base : null;
    if (this.ladder.supporter) base.encounterPose = 'kneel';
  }

  startFalling(e, base = null) {
    e.action = e.actionWind = null;
    this.falling.set(e,{vy:0,base});
  }

  advanceFalling() {
    for (const [e,fall] of this.falling) {
      const next = e.y + (fall.vy = Math.min(MAX_FALL_SPEED,fall.vy+GRAVITY));
      const ground = fall.base ? (next >= FLOOR_Y ? FLOOR_Y : null) : this.run.surface(e.x,e.y,next);
      if (ground === null) { e.y = next; continue; }
      e.y = ground;
      this.falling.delete(e);
      if (fall.base) {
        this.releaseBase(fall.base);
        this.ladder.supporter = null;
      }
      if (fall.base?.hp > 0 && Math.abs(fall.base.x-e.x) < 25) {
        const a = {move:'ladderFall'};
        this.run.hitFoe(fall.base,a,{power:22,push:7,heavy:true},e.x,Math.sign(fall.base.x-e.x) || 1);
        this.run.announce('攀爬者撞倒了搭梯的同伙');
      }
      if (e.encounterRole === 'bridgeBruiser') Object.assign(e,{min:2500,max:2815,delay:15});
    }
  }

  hurtFeet(e) {
    return e.encounterPose === 'climb' ? Math.min(e.y,this.ladder.y) : e.y;
  }

  findGun(e) {
    const { run } = this;
    if (Math.abs(run.player.x-e.x) > 150) return null;
    let target = null;
    for (const item of run.items) {
      if (item.taken || item.kind !== 'gun' || item.y !== e.y ||
          Math.abs(item.x-e.x) > 110 || item.x < e.min-18 || item.x > e.max+18 ||
          !run.zone.floor.some(([l,r]) => e.x >= l && e.x <= r && item.x >= l && item.x <= r)) continue;
      if (!target || Math.abs(item.x-e.x) < Math.abs(target.x-e.x)) target = item;
    }
    return target;
  }

  updateGunGuard(e) {
    const { run } = this;
    switch (e.gunPhase) {
      case undefined: {
        if (!this.findGun(e)) return false;
        e.gunPhase = 'spot';
        e.gunAge = 0;
        e.action = e.actionWind = null;
        return true;
      }
      case 'spot': {
        const target = this.findGun(e);
        if (!target) { e.gunPhase = undefined; return false; }
        e.face = Math.sign(target.x-e.x) || e.face;
        if (++e.gunAge < 9) return true;
        e.shieldX = e.x;
        this.changeKind(e,'brawler');
        e.gunPhase = 'fetch';
        run.announce('持盾工丢下盾，去抢手枪！',80);
        return true;
      }
      case 'fetch': {
        const target = this.findGun(e);
        if (!target) { e.gunPhase = 'return'; return true; }
        if (!floorStep(e,target.x,2.3)) return true;
        const exchange = run.exchangeBuffered;
        if (run.canPickUpWeapon(exchange) && run.nearbyWeapon(exchange) === target) return true;
        e.takenGun = target.weapon || freshWeapon('gun');
        target.taken = true;
        this.changeKind(e,'suit');
        e.gunPhase = 'armed';
        e.reaction = 8;
        return true;
      }
      case 'armed':
        if (e.takenGun.rounds > 0) return false;
        if (e.takenGun.spare > 0) {
          e.gunPhase = 'reload';
          e.gunAge = 0;
          e.action = e.actionWind = null;
        } else {
          e.gunPhase = 'dry';
          e.gunAge = 0;
          Object.assign(e,{action:'pistol',age:12,actionWind:null,struck:true,delay:0});
        }
        return true;
      case 'reload':
        if (++e.gunAge === ENEMY_RELOAD_TICKS) {
          e.takenGun.rounds = MAGAZINE_SIZE;
          e.takenGun.spare--;
          e.gunPhase = 'armed';
          e.reaction = 8;
          run.events.push('reload');
        }
        return true;
      case 'dry':
        e.gunAge++;
        e.face = Math.sign(run.player.x-e.x) || e.face;
        if ([1,10,19].includes(e.gunAge)) {
          e.age = ENEMY_MOVES.pistol.wind+1;
          run.events.push('dryFire');
          if (e.gunAge === 1) run.announce('咔嗒——没子弹！',70);
        } else e.age = 18;
        if (e.gunAge >= 50) {
          run.placeWeapon(e.takenGun,e.x,e.y,true);
          e.takenGun = null;
          this.changeKind(e,'brawler');
          e.gunPhase = 'return';
        }
        return true;
      case 'return':
        if (floorStep(e,e.shieldX,2.15)) {
          e.shieldX = null;
          this.changeKind(e,'shield');
          e.gunPhase = 'done';
          e.delay = 16;
        }
        return true;
      default: return false;
    }
  }

  changeKind(e,kind) {
    Object.assign(e,{kind,height:FOES[kind].height,action:null,actionWind:null,reaction:null,struck:false});
  }

  lobLane(e) {
    const p = this.run.player;
    return e.encounterRole === 'scrapThrower' && !this.scrap.used && p.y >= FLOOR_Y-1 && within(p.x,this.scrap);
  }

  throwScrap(e) {
    const aim = e.lobAim;
    if (!aim) return false;
    const s = this.scrap;
    const x = e.x-14, y = e.y-24;
    const ticks = Math.max(15,Math.ceil((x-aim.x)/5.8));
    const vx = (aim.x-x)/ticks;
    const endY = aim.y-13;
    const lipTick = (s.deckEdge-x)/vx;
    const lipHeight = y+(endY-y)*lipTick/ticks;
    const gravity = clamp(2*(lipHeight-(s.deckY-6))/(lipTick*(ticks-lipTick)),.04,.41);
    const vy = (endY-y)/ticks-gravity*(ticks+1)/2;
    this.run.shots.push({kind:'bolt',x,y,vx,vy,gravity,ttl:ticks+7});
    return true;
  }

  updateScrap(shot,from) {
    const { run } = this;
    const top = shot.y;
    shot.vy += shot.gravity;
    const guard = this.foe('scrapShield'), p = run.player;
    const segments = Math.ceil(Math.abs(shot.x-from)/2);
    for (let i = 1; i <= segments; i++) {
      const x = from+(shot.x-from)*i/segments, y = top+shot.vy*i/segments;
      const lastX = x-(shot.x-from)/segments, lastY = y-shot.vy/segments;
      if (run.rackBetween(lastX,lastY,x,y) || y >= FLOOR_Y+2) {
        shot.ttl = 0;
        return;
      }
      if (!this.scrap.used && guard?.hp > 0 && Math.abs(guard.x-x) <= foeRadius(guard.kind)+2 &&
          y >= guard.y-guard.height && y <= guard.y) {
        this.scrap.used = true;
        guard.shieldOpen = 78;
        guard.stun = 25;
        guard.action = guard.actionWind = null;
        startRecoil(guard,Math.sign(shot.vx)*5,9);
        run.effect('block',x,y,Math.sign(shot.vx));
        run.announce('废铁砸歪了盾，可以进攻！',75);
        shot.ttl = 0;
        return;
      }
      if (Math.abs(p.x-x) <= BODY_RADIUS+2 && y >= p.y-p.h && y <= p.y+2) {
        run.takeHit(10,lastX-Math.sign(shot.vx)*8,true);
        shot.ttl = 0;
        return;
      }
    }
    shot.y += shot.vy;
  }
}
