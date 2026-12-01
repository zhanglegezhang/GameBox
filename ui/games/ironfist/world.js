'use strict';

const MAX_HEALTH = 100;
const STANDING = 44 * FIGHTER_SCALE;
const CRAWLING = 15 * FIGHTER_SCALE;
const WALK = 2.95;
const CRAWL_SPEED = 1.28;
const GRAVITY = .42;
const BODY_RADIUS = 8 * FIGHTER_SCALE;
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

const STRIKES = {
  jab:      { wind: 3, active: 4, end: 16, reach: JAB_REACH, power: 9, push: 3 },
  cross:    { wind: 3, active: 5, end: 17, reach: 36, power: 12, push: 4 },
  heavy:    { wind: 8, active: 6, end: 29, reach: 42, power: 18, push: 7 },
  finish:   { wind: 6, active: 7, end: 27, reach: 48, power: 26, push: 15 },
  airJab:   { wind: 2, active: 9, end: 16, reach: 35, power: 9, push: 2 },
  dive:     { wind: 2, active: 24, end: 28, reach: 40, power: 18, push: 8 }
};
const FOES = {
  punk:    { hp: 22, speed: 1.24, height: STANDING * .85, name: '小混混' },
  bruiser: { hp: 46, speed: .86, height: STANDING * .95, name: '大混混' },
  suit:    { hp: 34, speed: 1.18, height: STANDING * .95, name: '西装混混' },
  brawler: { hp: 32, speed: 1.10, height: 38, name: '打手' },
  shield:  { hp: 46, speed: 0.78, height: 40, name: '持盾工' },
  thrower: { hp: 30, speed: 0.91, height: 38, name: '投掷手' },
  foreman: { hp: 178, speed: 0.94, height: 57, name: '铁锤工头' }
};
const ENEMY_MOVES = {
  quickPunch: { wind: 18, active: 4, rest: 29, reach: 25, power: 6 },
  heavyPunch: { wind: 30, active: 5, rest: 35, reach: 32, power: 12 },
  pistol: { wind: 42, active: 1, rest: 54 },
  punch: { wind: 21, active: 5, rest: 25, reach: 30, power: 9 },
  bash:  { wind: 24, active: 6, rest: 31, reach: 33, power: 12 },
  throw: { wind: 32, active: 1, rest: 54 },
  sweep: { wind: 34, active: 7, rest: 29, reach: 62, power: 18 },
  slam:  { wind: 45, active: 1, rest: 58 }
};
const ALERT_RANGE = { foreman: 238, suit: 155, punk: 98, bruiser: 110 };

function actorScale(kind) {
  return !kind || kind==='punk' || kind==='bruiser' || kind==='suit' ? FIGHTER_SCALE : 1;
}

function foeRadius(kind) {
  return kind==='foreman' ? 15 : 9*actorScale(kind);
}

function spawnFoe(spec) {
  const base = FOES[spec.kind];
  return { ...spec, hp: base.hp, maxHp: base.hp, height: base.height, y: FLOOR_Y,
    face: -1, action: null, age: 0, struck: false, delay: 12, stun: 0, flash: 0,
    shieldOpen: 0, stride: 0, moving: false, nextSlam: false, fallen: 0 };
}

class IronFistRun {
  constructor() {
    this.frame = 0;
    this.defeated = 0;
    this.events = [];
    this.enter(0);
  }

  enter(index, hp = MAX_HEALTH, boost = 0, weapon = null) {
    this.zoneIndex = index;
    this.zone = IRON_DISTRICT[index];
    this.entryDefeats = this.defeated;
    this.entryBoost = boost;
    this.entryWeapon = weapon && { ...weapon };
    this.status = 'active';
    this.camera = 0;
    this.freeze = 0;
    this.notice = null;
    this.areaBanner = 110;
    this.exchangeBuffered = false;
    this.effects = [];
    this.shots = [];
    this.enemies = this.zone.enemies.map(spawnFoe);
    this.boxes = this.zone.boxes.map(box => ({ ...box, hp: 15, y: FLOOR_Y }));
    this.items = this.zone.items.map(item => ({ ...item, taken: false, bob: 0 }));
    this.player = {
      x: 40, y: FLOOR_Y, vy: 0, face: 1, hp, h: STANDING, grounded: true,
      safeX: 40, coyote: 5, jumpBuffer: 0, moving: false, crawl: false, guard: false,
      stride: 0, crawlTravel: null, action: null, queued: null, queueTime: 0, chain: 0, chainTime: 0,
      airLight: false, airHeavy: false, airLink: 0, invuln: 0, stun: 0, boost,
      weapon: weapon && { ...weapon }, reloadOnLanding: false, axeRecoveryAge: null
    };
  }

  retry() {
    if (this.status !== 'lost') return;
    this.defeated = this.entryDefeats;
    this.enter(this.zoneIndex, MAX_HEALTH, this.entryBoost, this.entryWeapon);
  }

  gateLocked() {
    return this.enemies.some(e => e.gate && e.hp > 0);
  }

  hint() {
    const nearby = this.player.weapon && this.nearbyWeapon();
    if (nearby) return 'E 交换为' + EQUIPMENT[nearby.kind].name + '，当前武器会留在这里。';
    if (this.gateLocked() && this.player.x > this.zone.width - 170) return '出口已封闭，击败带菱形标记的守门人。';
    const hints = this.zone.hints;
    for (let i = hints.length - 1; i >= 0; i--) {
      if (this.player.x >= hints[i][0]) return hints[i][1];
    }
    return hints[0][1];
  }

  announce(text, time = 78) {
    this.notice = { text, time };
  }

  effect(kind, x, y, face = 1) {
    const life = kind === 'fall' || kind === 'debris' ? 20 : 12;
    this.effects.push({ kind, x, y, face, life, total: life });
    this.events.push(kind);
  }

  underDuct(x, y, height) {
    return this.zone.ducts.some(d =>
      x + BODY_RADIUS > d.left && x - BODY_RADIUS < d.right && y - height < d.bottom);
  }

  surface(x, before, after) {
    if (after < before) return null;
    let top = Infinity;
    const crosses = y => before <= y + 0.01 && after >= y;
    if (crosses(FLOOR_Y) && this.zone.floor.some(([l, r]) => x >= l && x <= r)) top = FLOOR_Y;
    for (const platform of this.zone.platforms) {
      if (x >= platform.left && x <= platform.right && crosses(platform.y)) top = Math.min(top, platform.y);
    }
    for (const box of this.boxes) {
      if (box.hp > 0 && Math.abs(x - box.x) < 14 && crosses(box.y - 24)) top = Math.min(top, box.y - 24);
    }
    return Number.isFinite(top) ? top : null;
  }

  movePlayer(dx, stopAtFoes = true) {
    const p = this.player;
    const end = this.zone.width - (this.gateLocked() ? 48 : 12);
    let next = clamp(p.x + dx, 12, end);
    for (const d of this.zone.ducts) {
      if (p.y - p.h >= d.bottom) continue;
      if (p.x <= d.left - BODY_RADIUS) next = Math.min(next, d.left - BODY_RADIUS);
      if (p.x >= d.right + BODY_RADIUS) next = Math.max(next, d.right + BODY_RADIUS);
    }
    for (const box of this.boxes) {
      if (box.hp <= 0 || p.y <= box.y - 24 || p.y - p.h >= box.y) continue;
      const separation = 12 + BODY_RADIUS;
      if (p.x <= box.x - separation) next = Math.min(next, box.x - separation);
      if (p.x >= box.x + separation) next = Math.max(next, box.x + separation);
    }
    if (stopAtFoes && p.grounded) {
      for (const e of this.enemies) {
        if (e.hp <= 0 || e.stun > 0 || Math.abs(p.y - e.y) > 12) continue;
        const separation = BODY_RADIUS + foeRadius(e.kind) + (e.kind==='foreman' ? 3 : 4);
        if (p.x <= e.x - separation) next = Math.min(next, e.x - separation);
        if (p.x >= e.x + separation) next = Math.max(next, e.x + separation);
      }
    }
    p.x = next;
  }

  startStrike(kind) {
    const p = this.player;
    if (p.weapon) {
      const posture = p.crawl ? 'low' : p.grounded ? 'stand' : 'air';
      const move = weaponMove(p.weapon.kind, kind, posture);
      if (move === 'gunReload') {
        if (!p.weapon.spare || p.weapon.rounds === MAGAZINE_SIZE) return;
        if (!p.grounded) { p.reloadOnLanding = true; return; }
      } else if (move === 'gunFire' && !p.weapon.rounds) {
        this.announce('弹匣已空　按 K 换弹');
        return;
      }
      p.action = { move, weapon: p.weapon.kind, posture, age: 0, hit: new Set() };
      if (move === 'staffSlam' && posture === 'air') {
        p.action.age = STAFF_HOP.apex;
        p.vy = Math.max(0, p.vy);
        p.coyote = p.jumpBuffer = 0;
      }
      p.guard = false;
      if (move !== 'gunReload' && move !== 'gunFire') this.events.push('swing');
      return;
    }
    let move;
    if (!p.grounded) {
      if (kind === 'light' && !p.airLight && !p.airHeavy) {
        move = 'airJab';
        p.airLight = true;
      } else if (kind === 'heavy' && !p.airHeavy) {
        move = 'dive';
        p.airHeavy = true;
      } else return;
    } else if (kind === 'heavy') {
      move = p.chain === 2 && p.chainTime > 0 ? 'finish' : 'heavy';
    } else {
      move = p.chain === 1 && p.chainTime > 0 ? 'cross' : 'jab';
    }
    const linked = move === 'dive' && p.airLink > 0;
    if (move === 'dive') p.vy = Math.max(2.2, p.vy);
    p.chain = move === 'jab' ? 1 : move === 'cross' ? 2 : 0;
    p.chainTime = 34;
    p.action = { move, age: 0, hit: new Set(), linked };
    p.guard = false;
    this.events.push('swing');
  }

  updatePlayer(input) {
    const p = this.player;
    if (p.grounded) p.coyote = 5;
    const mustCrawl = this.underDuct(p.x, p.y, STANDING);
    const lowAttack = p.action?.posture === 'low';
    p.crawl = p.grounded && (lowAttack || (!p.action && (input.down || mustCrawl)));
    p.h = p.crawl ? CRAWLING : STANDING;
    if (p.jumpBuffer && p.coyote && !p.stun && !p.action && !p.crawl && !input.guard) {
      p.vy = -8.45;
      p.grounded = false;
      p.jumpBuffer = p.coyote = 0;
      p.chain = 0;
      this.events.push('jump');
    }

    const direction = input.dir || 0;
    if (direction && !p.action && !p.stun) p.face = direction;
    const airCancel = p.action?.move === 'airJab' && p.airLink > 0 && p.queued === 'heavy';
    if (p.grounded && p.reloadOnLanding && !p.action && !p.stun) {
      p.reloadOnLanding = false;
      this.startStrike('heavy');
    }
    if (p.queued && (!p.action || airCancel) && !p.stun && (!p.crawl || p.weapon) && !input.guard) {
      this.startStrike(p.queued);
      p.queued = null;
    }
    p.guard = Boolean(input.guard && p.grounded && !p.crawl && !p.stun && !p.action);
    const slam = p.action?.move === 'staffSlam' ? p.action : null;
    if (slam && slam.age === STAFF_HOP.launch && p.grounded) {
      p.vy = -STAFF_HOP.upSpeed;
      p.grounded = false;
      p.coyote = p.jumpBuffer = 0;
      this.events.push('jump');
    }
    let pace = WALK;
    if (p.crawl) pace = CRAWL_SPEED;
    else if (p.guard) pace = 0.60;
    else if (p.action && p.grounded) pace = 0.33;
    if (p.stun || (p.grounded && slam)) pace = 0;
    const oldX = p.x;
    const hopStep = slam && slam.posture === 'stand' && !p.grounded && slam.age < STAFF_HOP.footfall;
    this.movePlayer(hopStep ? p.face * STAFF_HOP.forwardSpeed : direction * pace);
    p.moving = Math.abs(p.x - oldX) > 0.1;
    p.stride += Math.abs(p.x - oldX) / (p.crawl ? 3.2 : 8);

    const oldY = p.y;
    const airborne = !p.grounded;
    p.vy = Math.min(11.5, p.vy + GRAVITY);
    const nextY = p.y + p.vy;
    const surface = this.surface(p.x, oldY, nextY);
    if (surface !== null) {
      p.y = surface;
      p.vy = 0;
      p.grounded = true;
      if (airborne && nextY - oldY > 2 && p.action?.move!=='staffSlam') this.effect('land', p.x, surface);
      p.airLight = p.airHeavy = false;
      if (p.y === FLOOR_Y && !p.crawl && this.zone.floor.some(([l, r]) => p.x > l + 26 && p.x < r - 26)) p.safeX = p.x;
    } else {
      p.y = nextY;
      p.grounded = false;
      p.crawl = p.guard = false;
      p.h = STANDING;
    }
    // A planted boot follows the floor, including when a low attack locks the facing direction.
    p.crawlTravel = p.crawl ? (p.crawlTravel ?? 0) + (p.x - oldX) * p.face : null;
    if (p.axeRecoveryAge != null) {
      const age = p.axeRecoveryAge + 1;
      p.axeRecoveryAge = p.crawl && !p.action && age < LOW_AXE_CARRY_AGE ? age : null;
    }
    if (p.y > FIST_HEIGHT + 35) {
      this.fall();
      return;
    }
    if (p.action) this.resolveStrike(airborne && p.grounded, oldX, oldY);
    for (const key of ['coyote', 'jumpBuffer', 'chainTime', 'queueTime', 'airLink', 'invuln', 'stun', 'boost']) {
      if (p[key] > 0) p[key]--;
    }
    if (!p.queueTime) p.queued = null;
  }

  resolveStrike(landed, oldX, oldY) {
    const p = this.player;
    const a = p.action;
    if (a.weapon) { this.resolveWeapon(a, landed, oldX, oldY); return; }
    const s = STRIKES[a.move];
    a.age++;
    const diving = a.move === 'dive';
    const air = diving || a.move === 'airJab';
    if ((a.age > s.wind && a.age <= s.wind + s.active) || (landed && diving)) {
      const top = p.y - (diving ? 27 : 36)*FIGHTER_SCALE;
      const bottom = p.y + (air ? 9 : -11)*FIGHTER_SCALE;
      this.meleeHits(a, s, top, bottom);
    }
    if (a.age >= s.end || (landed && air)) {
      p.action = null;
      if (landed) p.airLink = 0;
    }
  }

  meleeHits(action, strike, top, bottom, front = strike.reach, rear = strike.rear || 0, blade = null) {
    const p = this.player;
    const overlaps = (target, radius, height) => {
      const ahead = (target.x - p.x) * p.face;
      // Include exact contact after subtracting fractional world positions.
      const tolerance = 1e-8;
      return target.hp > 0 && !action.hit.has(target) && ahead >= -rear-radius-tolerance &&
        ahead <= front+radius+tolerance && top <= target.y && bottom >= target.y-height;
    };
    const contact = (target, radius, height) => blade && {
      x: clamp(blade.x, target.x - radius, target.x + radius),
      y: clamp(blade.y, target.y - height, target.y)
    };
    for (const e of this.enemies) {
      const radius = foeRadius(e.kind);
      if (!overlaps(e, radius, e.height)) continue;
      action.hit.add(e);
      this.hitFoe(e, action, strike, p.x, rear ? Math.sign(e.x-p.x) || p.face : p.face, contact(e, radius, e.height));
    }
    for (const box of this.boxes) {
      if (!overlaps(box,12,24)) continue;
      action.hit.add(box);
      this.hitBox(box, strike.power, p.face, contact(box, 12, 24));
    }
  }

  hitBox(box, power, face, contact) {
    box.hp -= power;
    this.effect(box.hp <= 0 ? 'debris' : 'hit', contact?.x ?? box.x, contact?.y ?? box.y - 14, face);
    if (box.hp <= 0) this.items.push({ kind: box.drop, x: box.x, y: box.y, taken: false });
  }

  resolveStaffSlam(a, landed) {
    const p = this.player, s = WEAPON_MOVES.staffSlam;
    if (!p.grounded && a.age <= s.wind) {
      if (p.vy < 0) {
        a.age = Math.min(STAFF_HOP.apex, a.age + 1);
      } else {
        const support = this.surface(p.x, p.y, FIST_HEIGHT + 3);
        // A new platform can enter the path during descent. Follow the real drop
        // and retain the last airborne drawing until the collision resolves.
        const b = p.vy + GRAVITY / 2;
        const remaining = support === null ? 1 :
          Math.max(1, Math.ceil((Math.sqrt(b*b + 2*GRAVITY*(support-p.y)) - b) / GRAVITY));
        a.age = Math.min(STAFF_HOP.footfall-1,
          Math.max(a.age, STAFF_HOP.apex, STAFF_HOP.footfall-remaining));
      }
      return;
    }
    if (landed && a.age <= s.wind) {
      a.age = STAFF_HOP.footfall;
      this.effect('land', p.x, p.y);
      return;
    }
    a.age++;
    if (a.age === s.wind + 1 && p.grounded) {
      const tip = p.x + p.face * s.reach;
      const contact = this.surface(tip, p.y-1, p.y+1);
      if (contact !== null) {
        this.effect('staffImpact', tip, contact, p.face);
        this.meleeHits(a, s, p.y-13*FIGHTER_SCALE, p.y+(a.posture==='air'?16:2)*FIGHTER_SCALE);
      }
    }
    if (a.age >= s.end) p.action = null;
  }

  resolveWeapon(a, landed, oldX, oldY) {
    const p = this.player, s = WEAPON_MOVES[a.move];
    if (a.move === 'staffSlam') {
      this.resolveStaffSlam(a, landed);
      return;
    }
    a.age++;
    if (a.move === 'gunReload') {
      if (a.age === s.end) {
        p.weapon.rounds = MAGAZINE_SIZE;
        p.weapon.spare--;
        this.events.push('reload');
      }
    } else if (a.move === 'gunFire') {
      if (a.age === s.wind + 1) {
        const height = a.posture === 'low' ? 9 : a.posture === 'air' ? 27 : 36;
        this.fireBullet(p.x, p.y-height*FIGHTER_SCALE, p.face, true);
        p.weapon.rounds--;
        if (!p.weapon.rounds && !p.weapon.spare) {
          p.weapon = null;
          p.reloadOnLanding = false;
          this.announce('弹药用尽　恢复拳击');
        }
      }
    } else if (a.age > s.wind && a.age <= s.wind + s.active) {
      let front = s.reach, rear = s.rear || 0;
      let blade = null;
      let top = p.y - (a.posture === 'low' ? 15 : 41)*FIGHTER_SCALE;
      let bottom = p.y + (a.posture === 'air' ? 16 : -3)*FIGHTER_SCALE;
      if (a.move === 'axeChop' || a.move === 'axeAir') {
        // Sweep the descending blade between its painted positions, including travel during a jump.
        const before = axeChopBounds(a, a.age - 1, p.grounded && !landed);
        const now = axeChopBounds(a, a.age, p.grounded);
        front = Math.max(0, now.front, before.front + (oldX - p.x) * p.face);
        top = Math.min(oldY + before.top, p.y + now.top);
        bottom = Math.max(oldY + before.bottom, p.y + now.bottom);
        blade = { x: p.x + p.face * now.front, y: p.y + now.bottom };
      } else if (a.move === 'axeSpin') {
        // Sweep between ticks so a moving blade cannot skip a target on either side.
        const before = s.reach*Math.cos(spinAngle(a.age-1));
        const now = s.reach*Math.cos(spinAngle(a.age));
        front = Math.max(0,before,now);
        rear = Math.max(0,-before,-now);
      }
      this.meleeHits(a,s,top,bottom,front,rear,blade);
    }
    if (a.age >= s.end || (landed && a.move === 'staffAir')) {
      // The hand can finish its return while movement and the next input are already available.
      if (a.move === 'axeLow' && p.crawl) p.axeRecoveryAge = a.age;
      p.action = null;
    }
  }

  fireBullet(x, y, face, friendly) {
    this.shots.push({ kind: 'bullet', friendly, origin: x, x: x + face*9, y,
      vx: face*(friendly ? 12 : 5.4), ttl: friendly ? 23 : 43 });
    this.events.push('shot');
  }

  hitFoe(e, a, strike, sourceX = this.player.x, face = this.player.face, contact) {
    const p = this.player;
    const fistHeavy = ['heavy', 'finish', 'dive'].includes(a.move);
    const heavy = fistHeavy || strike.heavy;
    const shielded = e.kind === 'shield' && !e.shieldOpen && !e.stun && !e.action &&
      (sourceX - e.x) * e.face >= 0 && a.move !== 'dive';
    if (shielded) {
      this.effect('block', contact?.x ?? e.x + 9 * e.face, contact?.y ?? e.y - 22, p.face);
      if (heavy) {
        e.shieldOpen = 76;
        e.stun = 16;
        this.announce('破盾');
      }
      return;
    }
    const damage = strike.power + (fistHeavy && p.boost ? 11 : 0) + (a.linked ? 9 : 0);
    e.hp = Math.max(0, e.hp - damage);
    e.flash = 7;
    this.effect(heavy ? 'smash' : 'hit', contact?.x ?? e.x - face * 4, contact?.y ?? e.y - e.height * 0.60, face);
    this.freeze = heavy ? 4 : 2;
    if (a.move === 'airJab' && !p.grounded) {
      p.airLink = 20;
      p.vy = Math.min(p.vy, -1.8);
    }
    if (a.linked) this.announce('空中连击');
    else if (a.move === 'finish') this.announce('三连击');
    if (e.hp <= 0) {
      e.action = null;
      e.fallen = 25;
      this.defeated++;
      if (e.kind === 'suit') {
        this.items.push({ kind: 'gun', weapon: freshWeapon('gun'), x: e.x, y: e.y, taken: false });
        this.announce('手枪掉落');
      }
      if (e.gate && !this.gateLocked()) this.announce('闸门已开　→');
      if (e.kind === 'foreman') {
        this.shots = [];
        this.status = 'won';
        this.events.push('win');
      }
      return;
    }
    if (e.kind !== 'foreman') {
      e.x = clamp(e.x + face * strike.push, e.min, e.max);
      e.stun = heavy ? 16 : 9;
      e.delay = heavy ? 10 : 5;
      e.action = null;
    }
  }

  takeHit(power, sourceX, blockable) {
    const p = this.player;
    if (p.invuln > 0 || this.status !== 'active') return;
    const front = (sourceX - p.x) * p.face >= -1;
    if (blockable && front && p.guard) {
      this.effect('block', p.x + p.face * 11, p.y - 24, -p.face);
      this.movePlayer(-p.face * 3, false);
      p.invuln = 6;
      return;
    }
    p.hp = Math.max(0, p.hp - power);
    p.action = p.queued = null;
    p.axeRecoveryAge = null;
    p.reloadOnLanding = false;
    p.stun = 13;
    p.guard = false;
    p.invuln = 49;
    this.movePlayer((sourceX <= p.x ? 1 : -1) * 8, false);
    this.effect('hurt', p.x, p.y - 19);
    this.freeze = 3;
    if (p.hp === 0) this.status = 'lost';
  }

  fall() {
    const p = this.player;
    p.hp = Math.max(0, p.hp - 18);
    p.x = p.safeX;
    p.y = FLOOR_Y;
    p.vy = 0;
    p.grounded = true;
    p.crawl = p.guard = p.airLight = p.airHeavy = false;
    p.crawlTravel = null;
    p.axeRecoveryAge = null;
    p.action = p.queued = null;
    p.reloadOnLanding = false;
    p.h = STANDING;
    p.airLink = p.chain = p.jumpBuffer = 0;
    p.invuln = 75;
    this.effect('fall', p.x, p.y);
    if (p.hp === 0) this.status = 'lost';
    else this.announce('失足　体力 −18');
  }

  updateEnemy(e) {
    e.moving = false;
    if (e.hp <= 0) { if (e.fallen) e.fallen--; return; }
    if (e.flash) e.flash--;
    if (e.shieldOpen) e.shieldOpen--;
    if (e.stun > 0) { e.stun--; return; }
    const p = this.player;
    const dx = p.x - e.x;
    const distance = Math.abs(dx);
    if (e.action) {
      const move = ENEMY_MOVES[e.action];
      e.age++;
      if (!e.struck && e.age > move.wind && e.age <= move.wind + move.active) {
        if (e.action === 'pistol') {
          this.fireBullet(e.x, e.y-32*actorScale(e.kind), e.face, false);
          e.struck = true;
        } else if (e.action === 'throw') {
          this.shots.push({ kind: 'bolt', x: e.x + 14 * e.face, y: e.y - 24, vx: e.face * 2.9, ttl: 108 });
          this.events.push('throw');
          e.struck = true;
        } else if (e.action === 'slam') {
          for (const face of [-1, 1]) this.shots.push({ kind: 'wave', x: e.x + face * 12, y: FLOOR_Y, vx: face * 3.45, ttl: 116 });
          this.effect('quake', e.x, FLOOR_Y);
          e.struck = true;
        } else if (dx * e.face >= -8 && distance <= move.reach + BODY_RADIUS &&
                   p.y > e.y - (e.action === 'sweep' ? 42 : 30) && p.y - p.h <= e.y - 7) {
          this.takeHit(move.power, e.x, true);
          e.struck = true;
        }
      }
      if (e.age >= move.wind + move.active + move.rest) {
        e.action = null;
        e.delay = e.kind === 'foreman' ? 16 : 11;
      }
      return;
    }
    if (distance > (ALERT_RANGE[e.kind] || 170)) return;
    if (e.delay > 0) e.delay--;
    if (dx !== 0) e.face = Math.sign(dx);
    const kind = e.kind;
    const range = kind === 'suit' ? 128 : kind === 'thrower' ? 145 : kind === 'foreman' ? (e.nextSlam ? 156 : 53) : 25;
    if (distance <= range && e.delay === 0) {
      const move = { punk:'quickPunch', bruiser:'heavyPunch', suit:'pistol', brawler:'punch',
        shield:'bash', thrower:'throw', foreman:e.nextSlam ? 'slam' : 'sweep' }[kind];
      e.action = move;
      e.age = 0;
      e.struck = false;
      if (kind === 'foreman') e.nextSlam = !e.nextSlam;
    } else if (distance > range - 3) {
      const next = clamp(e.x + e.face * FOES[kind].speed, e.min, e.max);
      e.moving = e.x !== next;
      e.stride += Math.abs(next - e.x) / 7;
      e.x = next;
    }
  }

  updateShots() {
    const p = this.player;
    for (const shot of this.shots) {
      const prev = shot.x;
      shot.x += shot.vx;
      shot.ttl--;
      if (shot.kind === 'bullet') {
        this.traceBullet(shot, prev);
        continue;
      }
      const wave = shot.kind === 'wave';
      if (Math.abs(shot.x - p.x) > (wave ? 15 : BODY_RADIUS+2)) continue;
      const overlaps = wave ? p.y >= FLOOR_Y - 13 : shot.y >= p.y - p.h - 2 && shot.y <= p.y + 2;
      if (overlaps) {
        this.takeHit(wave ? 19 : 10, prev - shot.vx * 3, !wave);
        shot.ttl = 0;
      }
    }
    this.shots = this.shots.filter(shot => shot.ttl > 0);
  }

  traceBullet(shot, from) {
    // Resolve the first crossed edge, including thin targets between two simulation ticks.
    const face = Math.sign(shot.vx);
    let nearest = Math.abs(shot.x - from) + 1, hit = null;
    const consider = (left, right, top, bottom, target) => {
      if (shot.y < top || shot.y > bottom || (face > 0 ? right < from : left > from)) return;
      const distance = Math.max(0, face > 0 ? left-from : from-right);
      if (distance <= Math.abs(shot.vx) && distance < nearest) { nearest = distance; hit = target; }
    };
    for (const duct of this.zone.ducts) consider(duct.left,duct.right,0,duct.bottom,'wall');
    for (const plat of this.zone.platforms) {
      consider(plat.left,plat.right,plat.y,plat.kind === 'bridge' ? plat.y+5 : FLOOR_Y,'wall');
    }
    for (const box of this.boxes) if (box.hp>0) consider(box.x-13,box.x+13,box.y-24,box.y,box);
    if (shot.friendly) {
      for (const e of this.enemies) if (e.hp > 0) {
        const radius = foeRadius(e.kind);
        consider(e.x-radius,e.x+radius,e.y-e.height,e.y,e);
      }
    } else {
      const p = this.player;
      consider(p.x-BODY_RADIUS,p.x+BODY_RADIUS,p.y-p.h,p.y,p);
    }
    if (!hit) return;
    shot.ttl = 0;
    if (hit === 'wall') this.effect('block',from + face*nearest,shot.y,face);
    else if (hit === this.player) this.takeHit(11,shot.origin,false);
    else if (hit.kind) this.hitFoe(hit,{ move:'bullet' },{ power:17, push:3 },shot.origin,face);
    else this.hitBox(hit,15,face);
  }

  touchingItem(item) {
    const p = this.player;
    return !item.taken && Math.abs(item.x-p.x) <= 18 && p.y >= item.y-20 && p.y-p.h <= item.y-3;
  }

  nearbyWeapon() {
    let closest = null;
    for (const item of this.items) {
      if (!EQUIPMENT[item.kind] || !this.touchingItem(item)) continue;
      if (!closest || Math.abs(item.x-this.player.x) < Math.abs(closest.x-this.player.x)) closest = item;
    }
    return closest;
  }

  collectItems(exchange) {
    const p = this.player;
    for (const item of this.items) {
      if (EQUIPMENT[item.kind] || !this.touchingItem(item)) continue;
      item.taken = true;
      if (item.kind === 'bread') {
        const recovered = Math.min(28, MAX_HEALTH - p.hp);
        p.hp += recovered;
        this.announce(recovered ? '面包　体力 +' + recovered : '面包　体力已满');
      } else {
        p.boost = 720;
        this.announce('强化拳套　重击增强 12 秒');
      }
      this.effect('pickup', item.x, item.y - 12);
    }
    if ((p.weapon && !exchange) || (p.action && !exchange) || p.stun) return;
    const item = this.nearbyWeapon();
    if (!item) return;
    const old = p.weapon;
    p.weapon = item.weapon || freshWeapon(item.kind);
    if (old) {
      item.kind = old.kind;
      item.weapon = old;
    } else item.taken = true;
    p.action = p.queued = null;
    p.axeRecoveryAge = null;
    p.reloadOnLanding = false;
    p.chain = p.airLink = 0;
    this.announce('已装备' + EQUIPMENT[p.weapon.kind].name);
    this.effect('pickup',item.x,item.y-12);
  }

  step(input = {}) {
    this.events.length = 0;
    if (this.status !== 'active') return;
    this.frame++;
    const p = this.player;
    if (input.light || input.heavy) {
      p.queued = input.heavy ? 'heavy' : 'light';
      p.queueTime = 13;
    }
    if (input.jump) p.jumpBuffer = 6;
    if (input.exchange) this.exchangeBuffered = true;
    if (this.freeze > 0) { this.freeze--; return; }
    if (this.areaBanner > 0) this.areaBanner--;
    if (this.notice && --this.notice.time <= 0) this.notice = null;
    this.effects = this.effects.filter(effect => --effect.life > 0);
    this.updatePlayer(input);
    if (this.status !== 'active') return;
    for (const enemy of this.enemies) this.updateEnemy(enemy);
    this.updateShots();
    if (this.status !== 'active') return;
    this.collectItems(this.exchangeBuffered);
    this.exchangeBuffered = false;
    const target = clamp(p.x - CAMERA_WIDTH * 0.39, 0, this.zone.width - CAMERA_WIDTH);
    this.camera += (target - this.camera) * 0.13;
    if (this.zoneIndex < IRON_DISTRICT.length - 1 && !this.gateLocked() && p.x >= this.zone.width - 23) {
      this.enter(this.zoneIndex + 1, p.hp, p.boost, p.weapon);
      this.events.push('area');
    }
  }
}
