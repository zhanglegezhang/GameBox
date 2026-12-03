'use strict';

const MAX_HEALTH = 200;
const GUARDED_DAMAGE_FRACTION = .2;
// Each combat tick advances a complete physics step. Rendering follows the display refresh rate.
const COMBAT_TICKS_PER_SECOND = 30;
// Eight player action steps per five world steps raise the original half-speed to 0.8.
const PLAYER_ACTION_RATE = { actionTicks: 8, worldTicks: 5 };
const PLAYER_SPEED_SCALE = PLAYER_ACTION_RATE.actionTicks / PLAYER_ACTION_RATE.worldTicks;
const ENEMY_FALL_TICKS = 25;
const PIT_BANK_RISE_TICKS = 8;
const PIT_BANK_LOCK_TICKS = 4;
const SHATTER_START_TICKS = 3 * COMBAT_TICKS_PER_SECOND;
const SHATTER_TICKS = COMBAT_TICKS_PER_SECOND;
const STANDING = 44 * FIGHTER_SCALE;
const CRAWLING = 15 * FIGHTER_SCALE;
const WALK = 2.95;
const CRAWL_SPEED = 1.28;
const AIR_TIME_SCALE = 1.5;
const BASE_GRAVITY = .42;
const GRAVITY = BASE_GRAVITY * AIR_TIME_SCALE ** 2;
const MAX_FALL_SPEED = 11.5 * AIR_TIME_SCALE;
// Gravity is applied before displacement. A jump lasting n ticks rises by
// n*speed - gravity*n*(n+1)/2; match the old apex at the new whole-tick peak.
function acceleratedJump(upSpeed, horizontalSpeed) {
  const oldPeak = Math.floor(upSpeed / BASE_GRAVITY);
  const height = oldPeak * (upSpeed - BASE_GRAVITY * (oldPeak + 1) / 2);
  const peak = Math.round(oldPeak / AIR_TIME_SCALE);
  const launchSpeed = height / peak + GRAVITY * (peak + 1) / 2;
  // Count the landing tick too, so rounding flight time cannot move the touchdown.
  const oldFlight = Math.ceil(2 * upSpeed / BASE_GRAVITY - 1);
  const flight = Math.ceil(2 * launchSpeed / GRAVITY - 1);
  return { launchSpeed, horizontalSpeed: horizontalSpeed * oldFlight / flight };
}
const PLAYER_JUMP = acceleratedJump(8.45, WALK);
// A ten-tick ascent under the same gravity peaks 45 units above the launch point.
const AIR_JUMP_PEAK_TICKS = 10;
const AIR_JUMP_SPEED = 45 / AIR_JUMP_PEAK_TICKS + GRAVITY * (AIR_JUMP_PEAK_TICKS + 1) / 2;
const STAFF_JUMP = acceleratedJump(STAFF_HOP.upSpeed, STAFF_HOP.forwardSpeed);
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

// World ticks after the last active frame, independent of the animation speed.
const LIGHT_RECOVERY = { movement: 2, next: 4 };
const HEAVY_CONTACT_RECOVERY = { movement: 4, next: 6 };
const HEAVY_MISS_RECOVERY = { movement: 7, next: 9 };

function playerRecoveryTiming(action) {
  switch (action.move) {
    case 'gunReload':
    case 'dive':
      return null;
    case 'staffSlam':
      return HEAVY_CONTACT_RECOVERY;
    case 'heavy':
    case 'finish':
    case 'axeSpin':
      return action.connected ? HEAVY_CONTACT_RECOVERY : HEAVY_MISS_RECOVERY;
    default:
      return LIGHT_RECOVERY;
  }
}

const FOES = {
  punk:    { hp: 88, speed: 1.24, height: STANDING * .85, name: '小混混', attack: 'quickPunch' },
  bruiser: { hp: 184, speed: .86, height: STANDING * .95, name: '大混混', attack: 'heavyPunch' },
  suit:    { hp: 136, speed: 1.18, height: STANDING * .95, name: '西装混混', attack: 'pistol' },
  brawler: { hp: 128, speed: 1.10, height: 38, name: '打手', attack: 'punch' },
  shield:  { hp: 184, speed: 0.78, height: 40, name: '持盾工', attack: 'bash' },
  thrower: { hp: 120, speed: 0.91, height: 38, name: '投掷手', attack: 'throw' },
  foreman: { hp: 712, speed: 0.94, height: 57, radius: 15, name: '铁锤工头', boss: true, attack: 'sweep' },
  overseer:{ hp: 540, speed: 1.02, height: 56, radius: 15, scale: 1.14, name: '装甲监工', boss: true, attack: 'armoredBash' }
};
const ENEMY_MOVES = {
  quickPunch: { wind: 18, active: 4, rest: 29, reach: 25, power: 6 },
  heavyPunch: { wind: 30, active: 5, rest: 35, reach: 32, power: 12 },
  pistol: { wind: 42, counterWind: 24, active: 1, rest: 54 },
  punch: { wind: 21, active: 5, rest: 25, reach: 30, power: 9 },
  bash:  { wind: 24, active: 6, rest: 31, reach: 33, power: 12 },
  throw: { wind: 32, counterWind: 16, active: 1, rest: 54 },
  sweep: { wind: 27, active: 7, rest: 24, startRange: 53, reach: 62, power: 18, warning: '横扫　面向工头格挡' },
  slam:  { wind: 36, active: 1, rest: 38, startRange: 156, warning: '举锤　准备跳跃' },
  armoredBash: { wind: 24, active: 5, rest: 30, startRange: 41, reach: 44, power: 15, warning: '盾击　准备闪避' },
  charge: { wind: 30, active: 19, rest: 42, startRange: 130, reach: 22, power: 21, speed: 6.4, warning: '冲撞蓄力　准备跳跃' }
};
const ALERT_RANGE = {
  punk: 140, bruiser: 155, suit: 220, brawler: 240, shield: 240, thrower: 240,
  foreman: 285, overseer: 295
};
const FIRST_ATTACK_WAIT = 24;
const ENEMY_COMBO_HITS = 3;
const ENEMY_COMBO_GAP = Math.round(1.2 * COMBAT_TICKS_PER_SECOND);
const ENEMY_COUNTER_STUN = Math.round(.2 * COMBAT_TICKS_PER_SECOND);
const ENEMY_COUNTER_APPROACH = Math.round(1.2 * COMBAT_TICKS_PER_SECOND);
const OVERHEAD_CLEARANCE = 18;
const OVERHEAD_TURN_TICKS = Math.round(.3 * COMBAT_TICKS_PER_SECOND);
const OVERSEER_TURN_TICKS = 14;
const STOMP = { power: 12, push: 3 };
const PLAYER_RECOIL_TICKS = 13;
const PURSUIT_TRIGGER = CAMERA_WIDTH / 4;
const PURSUIT_SPEED = WALK * PLAYER_SPEED_SCALE * 1.15;
const PURSUIT_JUMP_SPEED = PLAYER_JUMP.launchSpeed;
const PURSUIT_LOOT_RANGE = 64;
const ITEM_REACH = 18;
const BREAD_RECOVERY = 28;
const ENEMY_GLOVE_TICKS = 30 * COMBAT_TICKS_PER_SECOND;
const ENEMY_GLOVE_DAMAGE = 1.2;
const ENEMY_STAFF_REACH = 1.25;
const ENEMY_AXE_DAMAGE = 1.35;

function actorScale(kind) {
  return !kind || kind==='punk' || kind==='bruiser' || kind==='suit' ? FIGHTER_SCALE : FOES[kind]?.scale ?? 1;
}

function foeRadius(kind) {
  return FOES[kind]?.radius ?? 9*actorScale(kind);
}

function isBoss(kind) {
  return Boolean(FOES[kind]?.boss);
}

function enemyWindup(enemy) {
  return enemy.actionWind ?? ENEMY_MOVES[enemy.action].wind;
}

function enemyMeleeDamage(enemy, power) {
  const weapon = enemy.weapon?.kind === 'axe' ? ENEMY_AXE_DAMAGE : 1;
  const glove = enemy.gloveTicks > 0 ? ENEMY_GLOVE_DAMAGE : 1;
  return Math.round(power * weapon * glove);
}

function enemyReach(enemy, reach) {
  return reach !== undefined && enemy.weapon?.kind === 'staff' ? reach * ENEMY_STAFF_REACH : reach;
}

function advanceEnemyTurn(enemy, player, dx) {
  const closeInAir = !player.grounded && Math.abs(dx) < OVERHEAD_CLEARANCE;
  const overhead = closeInAir && player.y - player.h / 2 <= enemy.y - enemy.height + BODY_RADIUS;
  if (overhead) enemy.crossedOverhead = true;
  if (dx * enemy.face >= 0) {
    if (!overhead) enemy.crossedOverhead = false;
    enemy.turnTicks = 0;
    return true;
  }
  if (enemy.crossedOverhead && closeInAir) {
    enemy.turnTicks = 0;
    return false;
  }
  const wait = enemy.kind === 'overseer' ? OVERSEER_TURN_TICKS : enemy.crossedOverhead ? OVERHEAD_TURN_TICKS : 0;
  // Track the pass while the direction of a committed strike is still fixed.
  if (enemy.turnTicks < wait && (enemy.crossedOverhead || (!enemy.action && !enemy.stun))) enemy.turnTicks++;
  return enemy.turnTicks >= wait;
}

function fallenProgress(enemy) {
  return enemy.hp <= 0 ? 1 - enemy.fallen / ENEMY_FALL_TICKS : null;
}

function startRecoil(actor, distance, ticks) {
  if (!distance) return;
  const remaining = actor.recoil?.remaining || 0;
  // A follow-up in the same direction carries the unspent push forward.
  actor.recoil = { remaining: distance + (remaining * distance > 0 ? remaining : 0), ticks };
}

function recoilStep(actor) {
  const slide = actor.recoil;
  const dx = 2 * slide.remaining / (slide.ticks + 1);
  slide.remaining -= dx;
  if (--slide.ticks === 0) actor.recoil = null;
  return dx;
}

function spawnFoe(spec) {
  const base = FOES[spec.kind];
  const hp = spec.encounterHp ?? (spec.elite ? Math.round(base.hp * 1.5) : base.hp);
  return { ...spec, hp, maxHp: hp, height: base.height, y: spec.y ?? FLOOR_Y,
    face: -1, action: null, actionWind: null, age: 0, struck: false, delay: 0, reaction: null, stun: 0, flash: 0,
    crossedOverhead: false, turnTicks: 0, comboHits: 0, lastComboHit: 0, counter: 0,
    shieldOpen: 0, stride: 0, moving: false, recoil: null, nextSlam: false, openingChargeDone: false,
    fallen: 0, deathAge: null };
}

function populateZone(zone) {
  return {
    machines: (zone.machines || []).map(createMachine),
    enemies: zone.enemies.map(spawnFoe),
    boxes: zone.boxes.map(box => ({ ...box, hp: 15, y: FLOOR_Y })),
    items: zone.items.map(item => ({ ...item, taken: false, bob: 0 }))
  };
}

function arrivalPose(x) {
  return {
    x, y: FLOOR_Y, vy: 0, h: STANDING, grounded: true, riding: null, safeX: x, coyote: 5,
    jumpBuffer: 0, moving: false, crawl: false, guard: false, stride: 0, crawlTravel: null,
    airJumpReady: true, airJumpFrame: null, airJumpX: x, airJumpY: FLOOR_Y,
    action: null, recovery: null, queued: null, queueTime: 0, chain: 0, chainTime: 0, airLight: false,
    airHeavy: false, airLink: 0, stompSpent: false, stompTarget: null,
    stun: 0, recoil: null, reloadOnLanding: false, axeRecoveryAge: null
  };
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
    this.fallingBoss = null;
    this.camera = 0;
    this.freeze = 0;
    this.notice = null;
    this.areaBanner = Math.round(1.83 * COMBAT_TICKS_PER_SECOND);
    this.passedX = 40;
    this.exchangeBuffered = false;
    this.jumpHeld = false;
    this.effects = [];
    this.pitBodies = [];
    this.shots = [];
    Object.assign(this, populateZone(this.zone));
    this.player = {
      ...arrivalPose(40), face: 1, hp, invuln: 0, boost, weapon: weapon && { ...weapon }
    };
    this.encounters = new IronFistEncounters(this);
  }

  retry() {
    if (this.status !== 'lost') return;
    this.defeated = this.entryDefeats;
    this.enter(this.zoneIndex, MAX_HEALTH, this.entryBoost, this.entryWeapon);
  }

  gateLocked() {
    return Boolean(this.fallingBoss?.gate) || this.enemies.some(e => e.gate && e.hp > 0) || this.encounters.freightLocked();
  }

  nearbyLandmark() {
    let closest = null;
    let distance = Infinity;
    for (const landmark of this.zone.landmarks || []) {
      const dx = Math.abs(this.player.x - landmark.x);
      if (dx <= LANDMARK_RADIUS && dx < distance) {
        closest = landmark;
        distance = dx;
      }
    }
    return closest;
  }

  hint() {
    const nearby = this.nearbyWeapon();
    if (nearby && this.player.weapon) return '按 E 换成' + EQUIPMENT[nearby.kind].name + '，原武器留在这里。';
    if (nearby && emptyPistol(nearby.weapon)) return '按 E 捡起空手枪，可以拿去引开持盾工。';
    if (nearby?.waitForExit) return '按 E 捡回' + EQUIPMENT[nearby.kind].name + '，也可走开后再回来拾取。';
    const encounterHint = this.encounters.hint();
    if (encounterHint) return encounterHint;
    if (this.gateLocked() && this.player.x > this.zone.width - 170) return '出口已封闭，击败带菱形标记的守门人。';
    const hints = this.zone.hints;
    for (let i = hints.length - 1; i >= 0; i--) {
      if (this.player.x >= hints[i][0]) return hints[i][1];
    }
    return hints[0][1];
  }

  announce(text, time = Math.round(1.3 * COMBAT_TICKS_PER_SECOND)) {
    this.notice = { text, time };
  }

  effect(kind, x, y, face = 1) {
    const life = PIT_TRAPS[kind] ? 22 : kind === 'fall' || kind === 'debris' ? 20 : 12;
    this.effects.push({ kind, x, y, face, life, total: life });
    this.events.push(kind);
  }

  underDuct(x, y, height) {
    return this.zone.ducts.some(d =>
      x + BODY_RADIUS > d.left && x - BODY_RADIUS < d.right && y - height < d.bottom);
  }

  ridingAt(x, y) {
    // At the overlapping dock joint, the bank gets the player's weight first.
    if (y === FLOOR_Y && this.zone.floor.some(([l, r]) => x >= l && x <= r)) return null;
    return this.encounters.floatAt(x,y)?.id ?? this.machines.find(m => y === m.y && onDeck(m,x))?.id ?? null;
  }

  advanceMachines() {
    const p = this.player;
    for (const m of this.machines) {
      if (!this.encounters.moveCart(m)) tickMachine(m);
      const dx = m.x - m.prevX;
      if (!dx) continue;
      if (p.grounded && p.riding === m.id) this.movePlayer(dx);
      for (const e of this.enemies) {
        if (e.hp > 0 && !e.pitFall && e.pursuitRide === m.id) {
          e.x = this.limitObstacleTravel(e, e.height, foeRadius(e.kind),
            clamp(e.x + dx, 12, this.zone.width - 12));
          e.pursuitRide = this.ridingAt(e.x,e.y);
        }
      }
      for (const item of this.items) {
        if (!item.taken && item.riding === m.id) item.x += dx;
      }
      if (m.kind !== 'cart') continue;
      // Only the leading edge pushes a body on the street; a jumping boot above the rim clears it.
      const push = (actor, radius, height) => {
        if (actor.y <= m.y || actor.y - height >= FLOOR_Y) return;
        const side = Math.sign(dx), offset = side * (m.width / 2 + radius);
        if ((actor.x - m.prevX) * side < m.width / 2 - radius || (actor.x - m.x - offset) * side >= 0) return;
        const next = this.limitObstacleTravel(actor, height, radius, m.x + offset);
        actor.x = clamp(next, 12, this.zone.width - 12);
      };
      push(p, BODY_RADIUS, p.h);
      for (const e of this.enemies) if (e.hp > 0) push(e, foeRadius(e.kind), e.height);
    }
  }

  resolvePresses() {
    const p = this.player;
    for (const m of this.machines) {
      if (m.phase !== 'down' && m.phase !== 'hold') continue;
      const touches = (actor, radius, height) =>
        !m.struck.has(actor) && pressOverlaps(m, actor.x, radius) &&
        actor.y > m.y - 13 && actor.y - height <= m.bottom;
      for (const e of this.enemies) {
        if (e.hp <= 0 || isBoss(e.kind) || !touches(e, foeRadius(e.kind), e.height)) continue;
        m.struck.add(e);
        const face = Math.sign(e.x - m.x) || 1;
        this.hitFoe(e, { move: 'press' }, { power: PRESS_DAMAGE, push: 8 }, m.x, face,
          { x: e.x, y: m.bottom });
      }
      if (!p.invuln && touches(p, BODY_RADIUS, p.h)) {
        m.struck.add(p);
        this.takeHit(PRESS_DAMAGE, m.x, false);
      }
    }
  }

  surface(x, before, after) {
    if (after < before) return null;
    let top = Infinity;
    const crosses = y => before <= y + 0.01 && after >= y;
    if (crosses(FLOOR_Y) && this.zone.floor.some(([l, r]) => x >= l && x <= r)) top = FLOOR_Y;
    for (const platform of this.encounters.platforms) {
      if (x >= platform.left && x <= platform.right && crosses(platform.y)) top = Math.min(top, platform.y);
    }
    for (const box of this.boxes) {
      if (box.hp > 0 && Math.abs(x - box.x) < 14 && crosses(box.y - 24)) top = Math.min(top, box.y - 24);
    }
    for (const m of this.machines) {
      if (onDeck(m, x) && crosses(m.y)) top = Math.min(top, m.y);
    }
    for (const box of this.encounters.floats) {
      if (Math.abs(x-box.x) <= box.width/2 && crosses(box.y)) top = Math.min(top,box.y);
    }
    return Number.isFinite(top) ? top : null;
  }

  trapAt(x) {
    return this.zone.traps?.find(trap => trap.left < x && x < trap.right);
  }

  pitBankSpot(trap, side, preferred) {
    const edge = side < 0 ? trap.left : trap.right;
    const [left, right] = this.zone.floor.find(([l,r]) => (side < 0 ? r : l) === edge);
    const clearance = (preferred - edge) * side;
    if (clearance >= 26 && clearance <= 100 && preferred > left + 8 && preferred < right - 8) return preferred;
    return edge + side * Math.min(33,(right-left)/2);
  }

  limitObstacleTravel(actor, height, radius, next) {
    for (const d of this.zone.ducts) {
      if (actor.y - height >= d.bottom) continue;
      if (actor.x <= d.left - radius) next = Math.min(next, d.left - radius);
      if (actor.x >= d.right + radius) next = Math.max(next, d.right + radius);
    }
    for (const box of this.boxes) {
      if (box.hp <= 0 || actor.y <= box.y - 24 || actor.y - height >= box.y) continue;
      const separation = 12 + radius;
      if (actor.x <= box.x - separation) next = Math.min(next, box.x - separation);
      if (actor.x >= box.x + separation) next = Math.max(next, box.x + separation);
    }
    return limitMachineTravel(this.machines, actor, height, radius, next);
  }

  movePlayer(dx, stopAtFoes = true) {
    const p = this.player;
    const end = this.zone.width - (this.gateLocked() ? 48 : 12);
    let next = this.limitObstacleTravel(p, p.h, BODY_RADIUS, clamp(p.x + dx, 12, end));
    if (stopAtFoes && p.grounded) {
      for (const e of this.enemies) {
        if (e.hp <= 0 || e.stun > 0 || e.passive || Math.abs(p.y-e.y) > 12 ||
            e.encounterPose === 'surrender' || e.encounterPose === 'duck' || e.encounterPose === 'feign') continue;
        if (p.crawl && Math.abs(p.oilVelocity) > WALK && e.kind === 'shield' &&
            this.encounters.oil && within(e.x,this.encounters.oil)) continue;
        const separation = BODY_RADIUS + foeRadius(e.kind) + (isBoss(e.kind) ? 3 : 4);
        if (p.x <= e.x - separation) next = Math.min(next, e.x - separation);
        if (p.x >= e.x + separation) next = Math.max(next, e.x + separation);
      }
    }
    const pit = p.y > FLOOR_Y && this.trapAt(p.x);
    p.x = pit ? clamp(next,pit.left+.5,pit.right-.5) : next;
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
        if (emptyPistol(p.weapon)) this.events.push('dryFire');
        return;
      }
      p.action = { move, weapon: p.weapon.kind, posture, age: 0, hit: new Set() };
      p.recovery = null;
      if (move === 'staffSlam' && posture === 'air') {
        p.airJumpReady = false;
        p.stompSpent = true;
        if (p.stompTarget) p.action.hit.add(p.stompTarget);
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
        p.airJumpReady = false;
        p.airHeavy = true;
        p.stompSpent = true;
      } else return;
    } else if (kind === 'heavy') {
      move = p.chain === 2 && p.chainTime > 0 ? 'finish' : 'heavy';
    } else {
      move = p.chain === 1 && p.chainTime > 0 ? 'cross' : 'jab';
    }
    const linked = move === 'dive' && p.airLink > 0;
    if (move === 'dive') p.vy = Math.max(2.2 * AIR_TIME_SCALE, p.vy);
    p.chain = move === 'jab' ? 1 : move === 'cross' ? 2 : 0;
    p.chainTime = 34;
    p.action = { move, age: 0, hit: new Set(), linked };
    p.recovery = null;
    if (move === 'dive' && p.stompTarget) p.action.hit.add(p.stompTarget);
    p.guard = false;
    this.events.push('swing');
  }

  updatePlayer(input) {
    const p = this.player;
    const bankAge = p.pitRise == null ? Infinity : this.frame - p.pitRise;
    if (p.pitReturn || bankAge < PIT_BANK_LOCK_TICKS) {
      for (const key of ['invuln','stun','boost']) if (p[key] > 0) p[key]--;
      return;
    }
    if (p.pitRise != null) {
      if (bankAge >= PIT_BANK_RISE_TICKS || input.dir || input.down || input.guard || p.jumpBuffer ||
          p.queued || this.exchangeBuffered) p.pitRise = null;
    }
    const recovery = p.recovery;
    const canMove = recovery ? this.frame >= recovery.moveAt : !p.action;
    const canAct = recovery ? this.frame >= recovery.nextAt : !p.action;
    if (canAct && !p.action) p.recovery = null;
    if (p.airJumpFrame != null && this.frame - p.airJumpFrame >= 9) p.airJumpFrame = null;
    if (p.grounded) {
      p.coyote = 5;
      p.stompSpent = false;
      p.stompTarget = null;
    }
    const mustCrawl = this.underDuct(p.x, p.y, STANDING) || (p.crawl && this.machines.some(m =>
      pressOverlaps(m, p.x, BODY_RADIUS) && p.y - STANDING < m.bottom));
    const lowAttack = p.action?.posture === 'low';
    p.crawl = Boolean(p.grounded && (canMove ? input.down || mustCrawl : lowAttack));
    if (p.action && recovery && canMove && p.grounded && lowAttack !== p.crawl) p.action = null;
    p.h = p.crawl ? CRAWLING : STANDING;
    if (p.jumpBuffer && p.coyote && !p.stun && canAct && !p.crawl && !input.guard) {
      p.action = p.recovery = null;
      p.vy = -PLAYER_JUMP.launchSpeed;
      p.grounded = false;
      p.jumpBuffer = p.coyote = 0;
      p.chain = 0;
      this.events.push('jump');
    } else if (p.jumpBuffer && !p.grounded && p.airJumpReady && this.status === 'active' &&
               canAct && !p.stun && !input.guard && !p.crawl && !p.queued) {
      p.action = p.recovery = null;
      p.airJumpReady = false;
      p.airJumpFrame = this.frame;
      p.airJumpX = p.x;
      p.airJumpY = p.y;
      p.jumpBuffer = p.coyote = 0;
      p.vy = -AIR_JUMP_SPEED;
      this.events.push('jump', 'airJump');
    }

    const direction = input.dir || 0;
    if (direction && canMove && !p.stun) {
      if (p.recovery && direction !== p.face) p.action = null;
      p.face = direction;
    }
    const airCancel = p.action?.move === 'airJab' && p.airLink > 0 && p.queued === 'heavy';
    const gun = p.weapon;
    const reloadDue = gun?.kind === 'gun' && gun.spare > 0 && (gun.rounds === 0 || p.reloadOnLanding);
    if (this.status === 'active' && reloadDue && p.grounded && !p.action && canAct && !p.stun) {
      p.reloadOnLanding = false;
      this.startStrike('heavy');
    } else if (p.queued && (canAct || airCancel) && !p.stun && (!p.crawl || p.weapon) && !input.guard) {
      this.startStrike(p.queued);
      p.queued = null;
      p.queueTime = 0;
    }
    const movementLocked = !canMove || (p.action && !p.recovery);
    p.guard = Boolean(input.guard && p.grounded && !p.crawl && !p.stun && !movementLocked);
    if (p.guard && p.recovery) p.action = null;
    const slam = p.action?.move === 'staffSlam' ? p.action : null;
    if (slam && this.status === 'active' && slam.age === STAFF_HOP.launch && p.grounded) {
      p.vy = -STAFF_JUMP.launchSpeed;
      p.grounded = false;
      p.stompSpent = true;
      p.airJumpReady = false;
      p.coyote = p.jumpBuffer = 0;
      this.events.push('jump');
    }
    let pace = p.grounded ? WALK : PLAYER_JUMP.horizontalSpeed;
    if (p.crawl) pace = CRAWL_SPEED;
    else if (p.guard) pace = 0.60;
    else if (movementLocked && p.grounded) pace = 0.33;
    if (p.grounded) pace *= PLAYER_SPEED_SCALE;
    if (p.stun || (p.grounded && slam && movementLocked)) pace = 0;
    const oldX = p.x;
    const hopStep = slam && slam.posture === 'stand' && !p.grounded && slam.age < STAFF_HOP.footfall;
    const sliding = Boolean(p.recoil);
    if (sliding) {
      p.oilVelocity = null;
      const dx = recoilStep(p);
      this.movePlayer(dx, false);
      if (Math.abs(p.x - oldX - dx) > 1e-8) p.recoil = null;
    } else {
      const desired = hopStep ? p.face * STAFF_JUMP.horizontalSpeed : direction * pace;
      this.movePlayer(this.encounters.traction(p,desired));
      p.stride += Math.abs(p.x - oldX) / (p.crawl ? 3.2 : 8);
    }
    p.moving = !sliding && Math.abs(p.x - oldX) > 0.1;

    const pit = this.trapAt(p.x);
    if (!pit) p.pitSide = 0;
    else if (oldX <= pit.left || oldX >= pit.right) p.pitSide = oldX <= pit.left ? -1 : 1;
    const oldY = p.y;
    const airborne = !p.grounded;
    p.vy = Math.min(MAX_FALL_SPEED, p.vy + GRAVITY);
    let nextY = p.y + p.vy;
    if (p.vy < 0) {
      for (const m of this.machines) {
        if (!pressOverlaps(m, p.x, BODY_RADIUS) || oldY - p.h < m.prevBottom - .01) continue;
        if (nextY - p.h < m.bottom) {
          nextY = Math.min(oldY, m.bottom + p.h);
          p.vy = 0;
        }
      }
    }
    const surface = this.surface(p.x, oldY, nextY);
    if (airborne && !p.stompSpent && nextY > oldY && this.status === 'active') {
      this.stompOnDescent(oldX, oldY, nextY, surface);
    }
    p.riding = surface === null ? null : this.ridingAt(p.x, surface);
    if (surface !== null) {
      p.y = surface;
      p.vy = 0;
      p.grounded = true;
      p.airJumpReady = true;
      p.airJumpFrame = null;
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
      const age = p.axeRecoveryAge + PLAYER_SPEED_SCALE;
      p.axeRecoveryAge = p.crawl && !p.action && age < LOW_AXE_CARRY_AGE ? age : null;
    }
    const hitTrap = pit && !p.grounded && p.vy >= 0 &&
      p.y >= pitContactHeight(pit,p.x,BODY_RADIUS,this.frame);
    if (hitTrap || p.y > FIST_HEIGHT + 35) {
      this.fall(hitTrap ? pit : undefined);
      return;
    }
    if (p.action) this.resolveStrike(airborne && p.grounded, oldX, oldY);
    for (const key of ['coyote', 'jumpBuffer', 'chainTime', 'queueTime', 'airLink', 'invuln', 'stun', 'boost']) {
      if (p[key] > 0) p[key]--;
    }
    if (!p.queueTime) p.queued = null;
  }

  resolveStrike(landed, oldX, oldY) {
    const p = this.player, action = p.action;
    const status = this.status;
    const move = action.weapon ? WEAPON_MOVES[action.move] : STRIKES[action.move];
    const slam = action.move === 'staffSlam' && status === 'active';
    // The K2 flight and footfall follow the real jump, once per physics step.
    if (slam && action.age <= WEAPON_MOVES.staffSlam.wind && (!p.grounded || landed)) {
      this.resolveStaffSlam(action, landed);
      return;
    }
    if (action.move === 'dive' && !p.grounded) action.diveTicks = (action.diveTicks ?? 0) + 1;

    // Visit every authored action age so one-frame shots, impacts and reloads cannot be skipped.
    const { actionTicks, worldTicks } = PLAYER_ACTION_RATE;
    action.tickRemainder = (action.tickRemainder ?? 0) + actionTicks;
    while (action.tickRemainder >= worldTicks && p.action === action) {
      action.tickRemainder -= worldTicks;
      const age = action.age;
      this.resolveStrikeFrame(landed, oldX, oldY);
      if (slam && (action.age === STAFF_HOP.launch || action.age === WEAPON_MOVES.staffSlam.end - 1)) {
        // Let the next physics step launch the hop and give the final recovery pose a visible frame.
        action.tickRemainder = 0;
        break;
      }
      if (action.age === age || this.freeze || this.status !== status) {
        action.tickRemainder %= worldTicks;
        break;
      }
      landed = false;
      oldX = p.x;
      oldY = p.y;
    }
    if (!p.recovery && this.status === 'active' && p.action === action && action.age >= move.wind + move.active) {
      const timing = playerRecoveryTiming(action);
      if (timing) p.recovery = { moveAt: this.frame + timing.movement, nextAt: this.frame + timing.next };
    }
  }

  resolveStrikeFrame(landed, oldX, oldY) {
    const p = this.player;
    const a = p.action;
    if (this.status === 'bossFalling') {
      // Let the finishing pose recover without applying another strike or spending ammo.
      const move = a.weapon ? WEAPON_MOVES[a.move] : STRIKES[a.move];
      if (++a.age >= move.end || (landed && ['airJab', 'dive', 'staffAir'].includes(a.move))) p.action = null;
      return;
    }
    if (a.weapon) { this.resolveWeapon(a, landed, oldX, oldY); return; }
    const s = STRIKES[a.move];
    const diving = a.move === 'dive';
    const air = diving || a.move === 'airJab';
    const holdDive = diving && !p.grounded && a.age === s.wind + s.active && a.diveTicks <= s.wind + s.active;
    // On a high drop, hold the active dive until contact within its original travel window.
    if (!holdDive) a.age++;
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

  rackBetween(x1, y1, x2, y2) {
    if (y1 === y2) return false;
    // The lower fighter can stand on a deck. A deck above their boots separates the two.
    for (const deck of this.encounters.platforms) {
      if (deck.supportY === undefined || deck.y < Math.min(y1, y2) || deck.y >= Math.max(y1, y2)) continue;
      const x = x1 + (x2 - x1) * (deck.y - y1) / (y2 - y1);
      if (x >= deck.left && x <= deck.right) return true;
    }
    return false;
  }

  meleeHits(action, strike, top, bottom, front = strike.reach, rear = strike.rear || 0, blade = null) {
    const p = this.player;
    const overlaps = (target, radius, height) => {
      const ahead = (target.x - p.x) * p.face;
      // Include exact contact after subtracting fractional world positions.
      const tolerance = 1e-8;
      return target.hp > 0 && !action.hit.has(target) && ahead >= -rear-radius-tolerance &&
        ahead <= front+radius+tolerance && top <= target.y && bottom >= target.y-height &&
        !this.rackBetween(p.x,p.y,target.x,this.encounters.hurtFeet(target));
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
      if (this.status !== 'active') return;
    }
    for (const box of this.boxes) {
      if (!overlaps(box,12,24)) continue;
      action.hit.add(box);
      this.hitBox(box, strike.power, p.face, contact(box, 12, 24));
    }
  }

  hitBox(box, power, face, contact) {
    if (box.hp <= 0) return;
    box.hp -= power;
    this.effect(box.hp <= 0 ? 'debris' : 'hit', contact?.x ?? box.x, contact?.y ?? box.y - 14, face);
    if (box.hp <= 0 && box.drop) this.items.push({ kind: box.drop, x: box.x, y: box.y, taken: false });
  }

  resolveStaffSlam(a, landed) {
    const p = this.player, s = WEAPON_MOVES.staffSlam;
    if (!p.grounded && a.age <= s.wind) {
      if (p.vy < 0) {
        a.age = p.vy + GRAVITY >= 0 ? STAFF_HOP.apex :
          Math.min(STAFF_HOP.apex, a.age + AIR_TIME_SCALE);
      } else {
        const support = this.surface(p.x, p.y, FIST_HEIGHT + 3);
        // A new platform can enter the path during descent. Follow the real drop
        // and retain the last airborne drawing until the collision resolves.
        const b = p.vy + GRAVITY / 2;
        const remaining = support === null ? 1 :
          Math.max(1, Math.ceil((Math.sqrt(b*b + 2*GRAVITY*(support-p.y)) - b) / GRAVITY));
        a.age = Math.min(STAFF_HOP.footfall-1,
          Math.max(a.age, STAFF_HOP.apex, STAFF_HOP.footfall-remaining*AIR_TIME_SCALE));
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
          if (this.encounters.emptyGun) this.placeWeapon(p.weapon,p.x,p.y,true);
          p.weapon = null;
          p.reloadOnLanding = false;
          this.announce('弹药用尽，已丢弃手枪');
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

  stompOnDescent(oldX, oldY, nextY, surface) {
    const p = this.player;
    let target = null;
    let top = Infinity;
    let offset = Infinity;
    for (const e of this.enemies) {
      if (e.hp <= 0) continue;
      const head = e.y - e.height;
      if (head < oldY || head > nextY || head > top || (surface !== null && surface <= head)) continue;
      const footX = oldX + (p.x - oldX) * (head - oldY) / (nextY - oldY);
      const dx = Math.abs(footX - e.x);
      if (dx >= BODY_RADIUS + foeRadius(e.kind) || (head === top && dx >= offset)) continue;
      // A tall sprite can extend above a low deck while its feet are on the floor below.
      const contactX = clamp(footX, e.x - foeRadius(e.kind), e.x + foeRadius(e.kind));
      const cover = this.surface(contactX, oldY, e.y);
      if (cover !== null && cover < e.y) continue;
      target = e;
      top = head;
      offset = dx;
    }
    if (!target) return;
    p.stompSpent = true;
    p.stompTarget = target;
    this.hitFoe(target, { move: 'stomp' }, STOMP, p.x, Math.sign(target.x - p.x) || p.face,
      { x: target.x, y: top });
  }

  hitFoe(e, a, strike, sourceX = this.player.x, face = this.player.face, contact) {
    if (e.hp <= 0 || this.status !== 'active') return;
    const p = this.player;
    const fistHeavy = ['heavy', 'finish', 'dive'].includes(a.move);
    const heavy = fistHeavy || strike.heavy;
    const fromPlayer = a.move !== 'press';
    const protectedCounter = fromPlayer && e.counter > 0;
    const armored = e.kind === 'overseer';
    const guarding = !e.action || (armored && e.age <= ENEMY_MOVES[e.action].wind);
    const shielded = (e.kind === 'shield' || armored) && !protectedCounter && !e.shieldOpen && !e.stun && guarding &&
      (sourceX - e.x) * e.face >= 0 && a.move !== 'dive' && a.move !== 'press' && a.move !== 'stomp';
    if (shielded) {
      this.effect('block', contact?.x ?? e.x + 9 * e.face, contact?.y ?? e.y - 22, p.face);
      if (heavy) {
        a.connected = true;
        e.shieldOpen = 76;
        e.stun = 32;
        if (armored) {
          e.action = e.actionWind = null;
          e.delay = 20;
        }
        this.announce('破盾');
      }
      return;
    }
    const damage = strike.power + (fistHeavy && p.boost ? 11 : 0) + (a.linked ? 9 : 0);
    const previousHp = e.hp;
    a.connected = true;
    e.hp = Math.max(0, e.hp - damage);
    e.flash = 7;
    this.effect(heavy ? 'smash' : 'hit', contact?.x ?? e.x - face * 4, contact?.y ?? e.y - e.height * 0.60, face);
    const hitStop = heavy ? 4 : 2;
    if ((!protectedCounter || e.hp <= 0) && (fromPlayer || Math.abs(e.x - p.x) < CAMERA_WIDTH)) this.freeze = hitStop;
    if (a.move === 'airJab' && !p.grounded) {
      p.airLink = 20;
      p.vy = Math.min(p.vy, -1.8 * AIR_TIME_SCALE);
    }
    if (a.linked) this.announce('空中连击');
    else if (a.move === 'finish') this.announce('三连击');
    if (e.hp <= 0) {
      if (e.pitFall) this.finishPitEnemy(e);
      else this.defeatFoe(e);
      return;
    }
    if (armored && previousHp > e.maxHp / 2 && e.hp <= e.maxHp / 2) {
      this.announce('装甲监工进入第二阶段');
      this.events.push('armorPhase');
    }
    // Keep the damage and hit effects without interrupting the counter's movement or windup.
    if (protectedCounter) return;
    const ticks = heavy ? 16 : 9;
    if (e.action !== 'charge' || e.age <= ENEMY_MOVES.charge.wind ||
        e.age > ENEMY_MOVES.charge.wind + ENEMY_MOVES.charge.active) {
      startRecoil(e, face * strike.push, ticks);
      if (strike.push && e.recoil) e.recoil.fromPlayer = fromPlayer;
    }
    if (!isBoss(e.kind)) {
      e.stun = ticks * 2;
      e.delay = heavy ? 10 : 5;
      e.action = e.actionWind = null;
      if (!fromPlayer || e.pitFall) {
        e.counter = 0;
      } else {
        e.comboHits = this.frame - e.lastComboHit <= ENEMY_COMBO_GAP ? e.comboHits + 1 : 1;
        e.lastComboHit = this.frame;
        if (e.comboHits === ENEMY_COMBO_HITS) {
          e.comboHits = 0;
          e.counter = ENEMY_COUNTER_APPROACH;
          // The impact pause also counts towards the final hit's stun window.
          e.stun = ENEMY_COUNTER_STUN - hitStop;
        }
      }
    }
    this.encounters.hit(e,fromPlayer);
  }

  defeatFoe(e, bank) {
    const p = this.player;
    e.hp = 0;
    e.recoil = e.action = e.actionWind = e.pitFall = null;
    e.pursuitFlight = e.pursuitRide = null;
    e.counter = 0;
    e.moving = false;
    e.fallen = bank === undefined ? ENEMY_FALL_TICKS : 0;
    e.deathAge = bank === undefined ? 0 : SHATTER_START_TICKS + SHATTER_TICKS;
    this.defeated++;
    const handledDrop = this.encounters.defeats(e,bank);
    const drop = e.weapon || (e.kind === 'suit' && !handledDrop ? freshWeapon('gun') : null);
    e.weapon = null;
    if (drop) {
      this.placeWeapon(drop,bank ?? e.x,bank === undefined ? e.y : FLOOR_Y);
      this.announce(EQUIPMENT[drop.kind].name + '掉落');
    }
    if (isBoss(e.kind)) {
      this.status = 'bossFalling';
      this.fallingBoss = e;
      this.shots.length = 0;
      this.freeze = 0;
      this.exchangeBuffered = false;
      p.queued = p.recoil = p.recovery = null;
      p.jumpBuffer = p.queueTime = 0;
      p.reloadOnLanding = false;
      p.vy = Math.max(0, p.vy);
    } else if (e.gate && !this.gateLocked()) this.announce('闸门已开　→');
  }

  takeHit(power, sourceX, blockable) {
    const p = this.player;
    if (p.invuln > 0 || this.status !== 'active') return;
    const front = (sourceX - p.x) * p.face >= -1;
    if (blockable && front && p.guard) {
      const damage = Math.max(1, Math.round(power * GUARDED_DAMAGE_FRACTION));
      p.hp = Math.max(0, p.hp - damage);
      this.effect('block', p.x + p.face * 11, p.y - 24, -p.face);
      this.movePlayer(-p.face * 3, false);
      p.invuln = 6;
      if (p.hp === 0) this.status = 'lost';
      return;
    }
    p.hp = Math.max(0, p.hp - power);
    p.action = p.queued = p.recovery = null;
    p.jumpBuffer = p.queueTime = 0;
    p.axeRecoveryAge = null;
    p.reloadOnLanding = false;
    p.stun = PLAYER_RECOIL_TICKS * 2;
    p.guard = false;
    p.invuln = 49;
    if (p.hp > 0) startRecoil(p, sourceX <= p.x ? 8 : -8, PLAYER_RECOIL_TICKS);
    else p.recoil = null;
    this.effect('hurt', p.x, p.y - 19);
    if (p.hp === 0) this.status = 'lost';
  }

  fall(trap) {
    const p = this.player;
    const damage = trap?.damage ?? 18;
    const side = p.pitSide || (trap && p.safeX >= trap.right ? 1 : -1);
    const bank = trap ? this.pitBankSpot(trap,side,p.safeX) : p.safeX;
    if (trap) this.pitContact(p,trap,side);
    p.riding = null;
    p.recoil = null;
    p.hp = Math.max(0, p.hp - damage);
    p.vy = 0;
    p.airJumpReady = true;
    p.airJumpFrame = null;
    p.crawl = p.guard = p.airLight = p.airHeavy = false;
    p.crawlTravel = null;
    p.axeRecoveryAge = null;
    p.action = p.queued = p.recovery = null;
    p.reloadOnLanding = false;
    p.h = STANDING;
    p.airLink = p.chain = p.jumpBuffer = p.queueTime = 0;
    p.moving = false;
    p.invuln = 75;
    if (trap) {
      this.exchangeBuffered = false;
      p.pitReturn = {bank,at:this.frame+trap.reactionTicks};
      if (p.hp > 0) this.announce(trap.label + '　体力 −' + damage);
    } else {
      this.returnFromFall(bank);
      this.effect('fall',p.x,p.y);
      if (!p.hp) this.status = 'lost';
      else this.announce('失足　体力 −18');
    }
  }

  returnFromFall(bank) {
    const p = this.player;
    p.x = p.safeX = bank;
    p.y = FLOOR_Y;
    p.pitSide = 0;
    p.pitReturn = p.pitRise = null;
    p.crawl = false;
    p.grounded = true;
  }

  finishPitEnemy(e) {
    const {trap, side} = e.pitFall;
    this.pitContact(e,trap,side);
    this.announce('敌人坠入' + trap.label);
    this.defeatFoe(e,this.pitBankSpot(trap,side));
  }

  pitContact(entity,trap,side) {
    const radius = entity.kind ? foeRadius(entity.kind) : BODY_RADIUS;
    const height = pitContactHeight(trap,entity.x,radius,this.frame);
    const y = Math.min(entity.y,height);
    // The contact settles damage immediately. A separate copy carries the pose through the trap.
    this.pitBodies.push({
      actor:{kind:entity.kind,shirt:entity.shirt,face:entity.face,weapon:entity.weapon},
      trap,x:entity.x,y,side,start:this.frame
    });
    this.effect(trap.kind,entity.x,y,-side);
  }

  advanceEnemyRecoil(e) {
    const before = e.x;
    const {remaining, fromPlayer} = e.recoil;
    const direction = Math.sign(remaining);
    const floor = e.y === FLOOR_Y ? this.zone.floor.find(([l,r]) => l <= before && before <= r) : null;
    const edge = direction > 0 ? floor?.[1] : floor?.[0];
    const trap = e.pitFall?.trap ?? (fromPlayer && floor && this.zone.traps?.find(pit =>
      edge === (direction > 0 ? pit.left : pit.right) && (before + remaining - edge) * direction > 0));
    const target = before + recoilStep(e);
    const bounded = e.pitFall ? clamp(target,trap.left+.5,trap.right-.5)
      : trap ? (direction > 0 ? Math.min(target,trap.right-.5) : Math.max(target,trap.left+.5))
      : e.pursuing ? clamp(target,12,this.zone.width-12) : clamp(target,e.min,e.max);
    let next = this.limitObstacleTravel(e,e.height,foeRadius(e.kind),bounded);
    if (floor && !trap) next = clamp(next,floor[0],floor[1]);
    e.x = next;
    if (Math.abs(next - target) > 1e-8) e.recoil = null;
    if (trap && !e.pitFall && trap.left < next && next < trap.right && this.surface(next,e.y,e.y) === null) {
      e.pitFall = {trap,side:-direction,vy:0};
      e.action = e.actionWind = null;
      e.pursuitFlight = e.pursuitRide = null;
      e.counter = 0;
    }
  }

  advanceDeaths() {
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const enemy = this.enemies[i];
      if (enemy.deathAge == null) continue;
      enemy.deathAge++;
      enemy.fallen = Math.max(0, ENEMY_FALL_TICKS - enemy.deathAge);
      if (enemy.flash > 0) enemy.flash--;
      if (enemy.deathAge >= SHATTER_START_TICKS + SHATTER_TICKS) this.enemies.splice(i, 1);
    }
  }

  advanceCharge(e, move) {
    const p = this.player;
    const before = e.x;
    const span = this.zone.floor.find(([left, right]) => left <= before && before <= right);
    const target = clamp(before + e.face * move.speed,
      Math.max(e.min, span?.[0] ?? e.min), Math.min(e.max, span?.[1] ?? e.max));
    e.x = this.limitObstacleTravel(e, e.height, foeRadius(e.kind), target);
    const ahead = (p.x - before) * e.face;
    if (!e.struck && ahead >= -BODY_RADIUS && ahead <= Math.abs(e.x - before) + move.reach + BODY_RADIUS &&
        p.y > e.y - 45 && p.y - p.h <= e.y - 8 && !this.rackBetween(e.x,e.y,p.x,p.y)) {
      this.takeHit(move.power, before, true);
      e.struck = true;
    }
    if (e.x === before || e.age === move.wind + move.active) {
      e.age = move.wind + move.active + 1;
      e.openingChargeDone = true;
      this.effect('land',e.x,e.y);
    }
  }

  pursuitAirStep(actor, vx, vy) {
    const radius = foeRadius(actor.kind);
    const x = this.limitObstacleTravel(actor,actor.height,radius,
      clamp(actor.x + vx,12,this.zone.width-12));
    vy = Math.min(MAX_FALL_SPEED,vy + GRAVITY);
    let nextY = actor.y + vy;
    if (vy < 0) {
      for (const m of this.machines) {
        if (pressOverlaps(m,x,radius) && actor.y-actor.height >= m.prevBottom-.01 &&
            nextY-actor.height < m.bottom) {
          nextY = Math.min(actor.y,m.bottom+actor.height);
          vy = 0;
        }
      }
    }
    const ground = this.surface(x,actor.y,nextY);
    const pit = ground === null && vy >= 0 ? this.trapAt(x) : null;
    const contact = pit && nextY >= pitContactHeight(pit,x,radius,this.frame) ? pit : null;
    return {x,y:ground ?? nextY,vy,grounded:ground !== null,pit,contact};
  }

  startPursuitJump(e, vx, launchSpeed, climb) {
    // Check the same arc the enemy will follow before committing at an edge.
    const sample = { kind:e.kind, height:e.height, x:e.x, y:e.y };
    let vy = launchSpeed;
    for (let tick = 0; tick < 40; tick++) {
      const next = this.pursuitAirStep(sample,vx,vy);
      if (next.grounded) {
        if (this.ridingAt(next.x,next.y) !== null) return false;
        if (climb ? next.y >= e.y-.5 : Math.abs(next.x-e.x) <= 8) return false;
        e.pursuitFlight = {vx,vy:launchSpeed};
        e.pursuitRide = null;
        return true;
      }
      if (next.contact || next.y > FIST_HEIGHT+35) return false;
      sample.x = next.x;
      sample.y = next.y;
      vy = next.vy;
    }
    return false;
  }

  advancePursuitFlight(e, sliding) {
    const flight = e.pursuitFlight;
    const next = this.pursuitAirStep(e,sliding || e.stun ? 0 : flight.vx,flight.vy);
    e.stride += Math.abs(next.x-e.x)/7;
    e.moving = next.x !== e.x;
    e.x = next.x;
    e.y = next.y;
    flight.vy = next.vy;
    if (next.grounded) {
      e.pursuitFlight = null;
      e.pursuitRide = this.ridingAt(e.x,e.y);
      if (next.vy > 2) this.effect('land',e.x,e.y);
    } else if (next.pit && (next.contact || next.y > FIST_HEIGHT+35)) {
      e.pitFall = {trap:next.pit,side:flight.vx > 0 ? -1 : 1,vy:next.vy};
      this.finishPitEnemy(e);
    } else if (next.y > FIST_HEIGHT+35) {
      this.defeatFoe(e);
    }
  }

  movePursuer(e, x, y, stop, divided) {
    const heightDifference = y-e.y;
    if (divided && heightDifference > 0 && Math.abs(x-e.x) < 32) {
      const deck = this.encounters.platforms.find(p => p.y === e.y && within(e.x,p));
      if (deck) x = e.x-deck.left <= deck.right-e.x ? deck.left-14 : deck.right+14;
      stop = 0;
    }
    const gap = x-e.x, direction = Math.sign(gap);
    const climb = divided && heightDifference < 0 && Math.abs(gap) <= 84;
    const canTryJump = this.frame >= (e.pursuitRetryAt ?? 0);
    if (climb && canTryJump) {
      e.pursuitRetryAt = this.frame + 8;
      const vx = clamp(gap/15,-PURSUIT_SPEED,PURSUIT_SPEED);
      if (this.startPursuitJump(e,vx,-PURSUIT_JUMP_SPEED,true)) return;
    }
    const dx = direction*Math.min(PURSUIT_SPEED,Math.max(0,Math.abs(gap)-stop));
    if (!dx) return;
    const open = this.limitObstacleTravel(e,e.height,foeRadius(e.kind),
      clamp(e.x+dx,12,this.zone.width-12));
    if (open !== e.x && this.surface(open,e.y,e.y) !== null) {
      let next = open;
      for (const other of this.enemies) {
        const ahead = (other.x-e.x)*direction;
        if (other === e || other.hp <= 0 || other.passive || other.pitFall ||
            Math.abs(other.y-e.y)>8 || ahead<=0 || ahead>28) continue;
        const clearance = Math.max(0,ahead-foeRadius(e.kind)-foeRadius(other.kind));
        next = e.x + direction*Math.min(Math.abs(next-e.x),clearance);
      }
      e.moving = next !== e.x;
      e.stride += Math.abs(next-e.x)/7;
      e.x = next;
      e.pursuitRide = this.ridingAt(e.x,e.y);
    } else if (!climb && canTryJump) {
      e.pursuitRetryAt = this.frame + 8;
      const vx = direction*PURSUIT_SPEED;
      if (e.y < FLOOR_Y && this.startPursuitJump(e,vx,0,false)) return;
      this.startPursuitJump(e,vx,-PURSUIT_JUMP_SPEED,false);
    }
  }

  reloadPursuitGun(e) {
    const gun = e.weapon;
    if (gun?.kind !== 'gun' || gun.rounds > 0) return false;
    if (!gun.spare) {
      this.placeWeapon(gun,e.x,e.y);
      e.weapon = null;
      e.reloadTicks = 0;
      return false;
    }
    e.reloadTicks = (e.reloadTicks ?? 0) + 1;
    if (e.reloadTicks === ENEMY_RELOAD_TICKS) {
      gun.rounds = MAGAZINE_SIZE;
      gun.spare--;
      e.reloadTicks = 0;
      e.delay = 8;
      this.events.push('reload');
    }
    return true;
  }

  updateEnemy(e) {
    if (e.hp <= 0) return;
    if (e.gloveTicks > 0) e.gloveTicks--;
    if (this.encounters.falling.has(e)) {
      if (e.stun) e.stun--;
      if (e.flash) e.flash--;
      return;
    }
    if (!this.encounters.usingLadder(e)) e.moving = false;
    const sliding = Boolean(e.recoil);
    if (sliding) this.advanceEnemyRecoil(e);
    if (e.flash) e.flash--;
    if (e.pitFall) {
      const fall = e.pitFall;
      fall.vy = Math.min(MAX_FALL_SPEED,fall.vy+GRAVITY);
      e.y += fall.vy;
      if (e.y >= pitContactHeight(fall.trap,e.x,foeRadius(e.kind),this.frame)) this.finishPitEnemy(e);
      return;
    }
    if (e.shieldOpen) e.shieldOpen--;
    if (e.pursuing && !e.pursuitFlight && this.surface(e.x,e.y,e.y) === null) {
      e.pursuitFlight = {vx:0,vy:0};
      e.pursuitRide = null;
    }
    if (e.pursuitFlight) {
      this.advancePursuitFlight(e,sliding);
      if (e.stun > 0) e.stun--;
      return;
    }
    if (!e.stun && this.encounters.updateEnemy(e)) return;
    const p = this.player;
    const dx = p.x - e.x;
    const distance = Math.abs(dx);
    if (!e.pursuing && !e.gate && !isBoss(e.kind) && !e.passive && e.encounterRole !== 'gunGuard' &&
        dx >= PURSUIT_TRIGGER) e.pursuing = true;
    const alerted = e.pursuing || distance <= ALERT_RANGE[e.kind];
    if (!alerted) e.reaction = null;
    const lob = this.encounters.lobLane(e);
    const divided = !lob && (this.rackBetween(e.x,e.y,p.x,p.y) ||
      (e.pursuing && p.grounded && Math.abs(p.y-e.y) > 28));
    const canPursue = e.pursuing || (alerted && !divided);
    const turnReady = canPursue && advanceEnemyTurn(e,p,dx);
    if (!canPursue) {
      e.crossedOverhead = false;
      e.turnTicks = 0;
    }
    if (e.stun > 0) { e.stun--; return; }
    if (e.action) {
      const move = ENEMY_MOVES[e.action];
      const wind = enemyWindup(e);
      const activeEnd = wind + move.active;
      e.age++;
      const attacking = e.age > wind && e.age <= activeEnd;
      if (e.action === 'charge' && attacking) {
        e.recoil = null;
        this.advanceCharge(e, move);
      } else if (!e.struck && attacking) {
        if (e.action === 'pistol') {
          this.fireBullet(e.x, e.y-32*actorScale(e.kind), e.face, false);
          const gun = e.weapon?.kind === 'gun' ? e.weapon : e.takenGun;
          if (gun) gun.rounds--;
          e.struck = true;
        } else if (e.action === 'throw') {
          if (!this.encounters.throwScrap(e))
            this.shots.push({ kind: 'bolt', x: e.x + 14 * e.face, y: e.y - 24, vx: e.face * 2.9, ttl: 108 });
          this.events.push('throw');
          e.struck = true;
        } else if (e.action === 'slam') {
          for (const face of [-1, 1]) this.shots.push({ kind: 'wave', x: e.x + face * 12, y: FLOOR_Y, vx: face * 3.45, ttl: 116 });
          this.effect('quake', e.x, FLOOR_Y);
          e.struck = true;
        } else if (dx * e.face >= -8 && distance <= enemyReach(e,move.reach) + BODY_RADIUS &&
                   p.y > e.y - (e.action === 'sweep' ? 42 : 30) && p.y - p.h <= e.y - 7 &&
                   !this.rackBetween(e.x,e.y,p.x,p.y)) {
          this.takeHit(enemyMeleeDamage(e,move.power), e.x, true);
          e.struck = true;
        }
      }
      if (e.age >= activeEnd) e.counter = 0;
      if (e.age >= activeEnd + move.rest) {
        e.action = e.actionWind = null;
        e.delay = isBoss(e.kind) ? 16 : 11;
      }
      return;
    }
    if (!canPursue) {
      e.counter = 0;
      return;
    }
    if (this.reloadPursuitGun(e)) return;
    if (e.delay > 0) e.delay--;
    const kind = e.kind;
    const foe = FOES[kind];
    let move = e.weapon?.kind === 'gun' ? 'pistol' : e.weapon && kind === 'thrower' ? 'punch' : foe.attack;
    if (kind === 'foreman' && (e.nextSlam || distance > ENEMY_MOVES.sweep.startRange)) move = 'slam';
    if (kind === 'overseer' && e.hp <= e.maxHp / 2 &&
        (!e.openingChargeDone || distance > ENEMY_MOVES.armoredBash.startRange)) move = 'charge';
    const timing = ENEMY_MOVES[move];
    const range = enemyReach(e,timing.startRange ?? (move === 'pistol' ? 128 : move === 'throw' ? (lob ? 240 : 145) : 25));
    const reach = enemyReach(e,timing.reach);
    const countering = e.counter > 0;
    const attackRange = countering && reach !== undefined ? reach + BODY_RADIUS : range;
    if (e.reaction === null && distance <= range) e.reaction = FIRST_ATTACK_WAIT;
    const responding = e.reaction > 0;
    if (responding) e.reaction--;
    // A counter can start during a short slide if the strike will still reach when the slide ends.
    const inReach = distance <= attackRange &&
      (!countering || !e.recoil || Math.abs(dx - e.recoil.remaining) <= attackRange);
    const inView = !e.pursuing || (e.x >= this.camera && e.x <= this.camera+CAMERA_WIDTH);
    const canStart = turnReady && inReach && !divided && inView && (countering || (!responding && e.delay === 0));
    if (countering && !canStart && !sliding) e.counter--;
    if (!turnReady) return;
    if (dx * e.face < 0) {
      e.face = Math.sign(dx);
      e.crossedOverhead = false;
      e.turnTicks = 0;
    }
    if (canStart) {
      e.action = move;
      e.lobAim = lob ? {x:p.x,y:p.y} : null;
      // Keep the selected windup through recovery, even after counter protection ends.
      e.actionWind = countering ? timing.counterWind ?? null : null;
      e.age = 0;
      e.struck = false;
      if (countering) e.reaction = 0;
      if (move === 'charge') this.events.push('armorCharge');
      if (kind === 'foreman') e.nextSlam = move === 'sweep';
    } else if (!sliding && e.pursuing) {
      const item = this.pursuitLoot(e,PURSUIT_LOOT_RANGE);
      const stop = divided ? 0 : Math.max(0,Math.min(attackRange-3,move === 'pistol' || move === 'throw' ? 65 : 20));
      if (item) {
        e.face = Math.sign(item.x-e.x) || e.face;
        this.movePursuer(e,item.x,item.y,ITEM_REACH/2,false);
      } else this.movePursuer(e,p.x,p.y,stop,divided);
    } else if (!sliding && distance > attackRange - 3) {
      const next = limitMachineTravel(this.machines, e, e.height, foeRadius(kind),
        clamp(e.x + e.face * foe.speed, e.min, e.max));
      e.moving = e.x !== next;
      if (countering && !e.moving) e.counter = 0;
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
      if (shot.gravity) {
        this.encounters.updateScrap(shot,prev);
        continue;
      }
      const wave = shot.kind === 'wave';
      if (!wave && this.encounters.platforms.some(deck => deck.supportY !== undefined &&
          shot.y >= deck.y && shot.y <= deck.y + 5 &&
          Math.max(prev,shot.x) >= deck.left && Math.min(prev,shot.x) <= deck.right)) {
        shot.ttl = 0;
        continue;
      }
      if (Math.abs(shot.x - p.x) > (wave ? 15 : BODY_RADIUS+2)) continue;
      const overlaps = wave ? p.y >= FLOOR_Y - 13 : shot.y >= p.y - p.h - 2 && shot.y <= p.y + 2;
      if (overlaps && (wave || !this.rackBetween(shot.x,shot.y,p.x,p.y))) {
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
      if (distance <= Math.abs(shot.vx) && distance < nearest &&
          (target === 'wall' || !this.rackBetween(from,shot.y,target.x,this.encounters.hurtFeet(target)))) {
        nearest = distance;
        hit = target;
      }
    };
    for (const duct of this.zone.ducts) consider(duct.left,duct.right,0,duct.bottom,'wall');
    for (const plat of this.encounters.platforms) {
      consider(plat.left,plat.right,plat.y,plat.kind === 'bridge' ? plat.y+5 : FLOOR_Y,'wall');
    }
    for (const box of this.boxes) if (box.hp>0) consider(box.x-13,box.x+13,box.y-24,box.y,box);
    for (const m of this.machines) {
      const top = m.kind === 'press' ? m.bottom - 13 : m.y;
      const bottom = m.kind === 'press' ? m.bottom : m.kind === 'cart' ? FLOOR_Y : m.y + 5;
      consider(m.x - m.width / 2, m.x + m.width / 2, top, bottom, 'wall');
    }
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
    else if (hit.kind) this.hitFoe(hit,{ move:'bullet' },WEAPON_MOVES.gunFire,shot.origin,face);
    else this.hitBox(hit,15,face);
  }

  placeWeapon(weapon, x, feet, waitForExit = false) {
    let y = this.surface(x, feet - 1, FIST_HEIGHT + 3);
    if (y === null) {
      // A weapon discarded above the gap remains reachable from the nearer bank.
      let nearest = Infinity, bank = x;
      for (const [left, right] of this.zone.floor) {
        const spot = clamp(x, left + 12, right - 12);
        if (Math.abs(spot - x) < nearest) {
          nearest = Math.abs(spot - x);
          bank = spot;
        }
      }
      x = bank;
      y = FLOOR_Y;
    }
    const drop = { kind: weapon.kind, weapon, x, y, taken: false, waitForExit, riding: this.ridingAt(x, y) };
    const previous = this.items.find(i => i.taken && EQUIPMENT[i.kind]);
    if (previous) return Object.assign(previous, drop);
    this.items.push(drop);
    return drop;
  }

  touchingItem(item, reach = ITEM_REACH) {
    const p = this.player;
    return !item.taken && (p.grounded || p.vy >= 0) && Math.abs(item.x-p.x) <= reach && p.y >= item.y-20 &&
      p.y <= item.y+1 && this.surface(p.x, p.y-1, FIST_HEIGHT+3) === item.y;
  }

  nearbyWeapon(allowDropped = true) {
    let closest = null;
    for (const item of this.items) {
      if (!EQUIPMENT[item.kind] || (!allowDropped && (item.waitForExit || emptyPistol(item.weapon))) ||
          !this.touchingItem(item)) continue;
      if (!closest || Math.abs(item.x-this.player.x) < Math.abs(closest.x-this.player.x)) closest = item;
    }
    return closest;
  }

  canPickUpWeapon(exchange) {
    const p = this.player;
    return !p.stun && !p.pitReturn && (exchange || (!p.weapon && !p.action));
  }

  pursuitLoot(e, reach) {
    let closest = null;
    let distance = reach;
    for (const item of this.items) {
      if (item.taken || item.encounterReward || item.x > this.passedX || item.y !== e.y) continue;
      const dx = Math.abs(item.x-e.x);
      if (dx > distance || (dx === distance && closest)) continue;
      if (item.kind === 'bread' && e.hp >= e.maxHp) continue;
      if (item.kind !== 'bread' && item.kind !== 'glove' &&
          (!EQUIPMENT[item.kind] || e.weapon || e.kind === 'suit' || e.kind === 'shield' ||
            emptyPistol(item.weapon))) continue;
      if (this.surface((item.x+e.x)/2,e.y,e.y) === null ||
          this.limitObstacleTravel(e,e.height,foeRadius(e.kind),item.x) !== item.x) continue;
      closest = item;
      distance = dx;
    }
    return closest;
  }

  collectPursuitItems() {
    for (const e of this.enemies) {
      if (!e.pursuing || e.hp <= 0 || e.passive || e.stun || e.action || e.recoil || e.pitFall ||
          e.pursuitFlight || e.encounterPose || this.encounters.falling.has(e)) continue;
      const item = this.pursuitLoot(e,ITEM_REACH);
      if (!item) continue;
      item.taken = true;
      if (item.kind === 'bread') {
        e.hp = Math.min(e.maxHp,e.hp+BREAD_RECOVERY);
      } else if (item.kind === 'glove') {
        e.gloveTicks = ENEMY_GLOVE_TICKS;
      } else {
        e.weapon = item.weapon || freshWeapon(item.kind);
      }
      this.effect('pickup',item.x,item.y-12);
    }
  }

  collectItems(exchange) {
    const p = this.player;
    for (const item of this.items) {
      if (item.taken) continue;
      if (item.waitForExit && Math.abs(item.x - p.x) > ITEM_REACH) item.waitForExit = false;
      // If a crate supporting an item breaks, the item belongs to the surface below.
      if (item.y < FLOOR_Y) item.y = this.surface(item.x, item.y-1, FIST_HEIGHT+3) ?? item.y;
      if (EQUIPMENT[item.kind] || !this.touchingItem(item)) continue;
      item.taken = true;
      if (item.kind === 'gateKey') {
        this.encounters.pickupKey();
      } else if (item.kind === 'bread') {
        const recovered = Math.min(BREAD_RECOVERY, MAX_HEALTH - p.hp);
        p.hp += recovered;
        this.announce(recovered ? '面包　体力 +' + recovered : '面包　体力已满');
      } else {
        p.boost = 12 * COMBAT_TICKS_PER_SECOND;
        this.announce('强化拳套　重击增强 12 秒');
      }
      this.effect('pickup', item.x, item.y - 12);
    }
    if (!this.canPickUpWeapon(exchange)) return;
    const old = p.weapon;
    let item = this.nearbyWeapon(Boolean(exchange));
    if (item) {
      p.weapon = item.weapon || freshWeapon(item.kind);
      if (old) Object.assign(item, { kind: old.kind, weapon: old, waitForExit: true });
      else item.taken = true;
      this.announce(emptyPistol(p.weapon) ? '已拾起空手枪' : '已装备' + EQUIPMENT[p.weapon.kind].name);
    } else if (exchange && old) {
      item = this.placeWeapon(old, p.x, p.y, true);
      p.weapon = null;
      this.announce('已丢下' + EQUIPMENT[old.kind].name + '　恢复拳击');
    } else return;
    p.action = p.queued = p.recovery = null;
    p.axeRecoveryAge = null;
    p.reloadOnLanding = false;
    p.queueTime = p.chain = p.chainTime = p.airLink = 0;
    this.effect('pickup',item.x,item.y-12);
  }

  step(input = {}) {
    this.events.length = 0;
    if (this.status !== 'active' && this.status !== 'bossFalling') return;
    this.frame++;
    if (this.pitBodies.length) {
      this.pitBodies = this.pitBodies.filter(body=>this.frame-body.start<=body.trap.reactionTicks);
    }
    // Age only deaths from earlier ticks, even while a new hit briefly freezes combat.
    this.advanceDeaths();
    const p = this.player;
    if (p.pitReturn && this.frame >= p.pitReturn.at) {
      this.returnFromFall(p.pitReturn.bank);
      if (!p.hp) {
        this.status = 'lost';
        return;
      }
      p.pitRise = this.frame;
      this.effect('land',p.x,p.y);
    }
    const recoveringPit = p.pitReturn || (p.pitRise != null && this.frame-p.pitRise<PIT_BANK_LOCK_TICKS);
    if (this.status === 'active' && !recoveringPit) {
      const waiting = p.action || p.recovery;
      if (input.light || input.heavy) {
        if (waiting) p.jumpBuffer = 0;
        p.queued = input.heavy ? 'heavy' : 'light';
        p.queueTime = 13;
      }
      const jumpPressed = input.jumpTap ?? (input.jump && !this.jumpHeld);
      if (jumpPressed && (p.grounded || (!p.stun && (!p.action || p.recovery) && !input.guard))) {
        if (waiting) {
          p.queued = null;
          p.queueTime = 0;
        }
        p.jumpBuffer = 6;
      }
      this.jumpHeld = Boolean(input.jump);
      if (input.exchange) this.exchangeBuffered = true;
    }
    if (this.freeze > 0 || this.status === 'bossFalling') {
      // A stationary tick must not replay the last interpolation as hit-stop ends.
      for (const m of this.machines) {
        m.prevX = m.x;
        m.prevBottom = m.bottom;
      }
    }
    if (this.freeze > 0) { this.freeze--; return; }
    if (this.areaBanner > 0) this.areaBanner--;
    if (this.notice && --this.notice.time <= 0) this.notice = null;
    this.effects = this.effects.filter(effect => --effect.life > 0);
    if (this.status === 'bossFalling') {
      const boss = this.fallingBoss;
      this.updatePlayer({});
      // Move only as far as necessary to fit the body, including its final horizontal pose.
      const margin = boss.height + 8;
      const framed = clamp(this.camera, boss.x + margin - CAMERA_WIDTH, boss.x - margin);
      const target = clamp(framed, 0, this.zone.width - CAMERA_WIDTH);
      this.camera += (target - this.camera) * .22;
      if (boss.deathAge >= SHATTER_START_TICKS + SHATTER_TICKS) {
        this.camera = target;
        this.fallingBoss = null;
        if (this.zoneIndex === IRON_DISTRICT.length - 1) {
          this.status = 'won';
          this.events.push('win');
        } else {
          this.status = 'active';
          this.announce('闸门已开　→');
        }
      }
      return;
    }
    this.encounters.advance(input);
    if (this.status !== 'active') return;
    this.advanceMachines();
    this.updatePlayer(input);
    if (this.status !== 'active') return;
    this.passedX = Math.max(this.passedX,p.x);
    if (this.frame % 26 === 0 && this.zone.traps?.some(pit =>
      pit.kind === 'roller' && Math.abs(p.x - rollerCenter(pit,this.frame)) < 168)) {
      this.events.push('rollerTurn');
    }
    for (const enemy of this.enemies) {
      const x = enemy.x, recoiling = Boolean(enemy.recoil);
      this.updateEnemy(enemy);
      this.encounters.slideEnemy(enemy,x,recoiling);
    }
    this.resolvePresses();
    if (this.status !== 'active') return;
    this.updateShots();
    if (this.status !== 'active') return;
    if (!p.pitReturn) this.collectItems(this.exchangeBuffered);
    this.collectPursuitItems();
    this.exchangeBuffered = false;
    const target = clamp(p.x - CAMERA_WIDTH * 0.39, 0, this.zone.width - CAMERA_WIDTH);
    this.camera += (target - this.camera) * 0.13;
    if (this.zoneIndex < IRON_DISTRICT.length - 1 &&
        !this.gateLocked() && p.x >= this.zone.width - 23) {
      this.enter(this.zoneIndex + 1, p.hp, p.boost, p.weapon);
      this.events.push('area');
    }
  }
}
