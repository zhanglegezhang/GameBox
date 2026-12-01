'use strict';

function pixelRect(c, color, x, y, w, h) {
  c.fillStyle = color;
  c.fillRect(Math.round(x), Math.round(y), w, h);
}
function silhouette(c, color, points) {
  c.fillStyle = color;
  c.beginPath();
  c.moveTo(Math.round(points[0]), Math.round(points[1]));
  for (let i = 2; i < points.length; i += 2) c.lineTo(Math.round(points[i]), Math.round(points[i + 1]));
  c.closePath();
  c.fill();
}
function strokePath(c, color, width, points) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.lineJoin = 'bevel';
  c.lineCap = 'square';
  c.beginPath();
  c.moveTo(Math.round(points[0]), Math.round(points[1]));
  for (let i = 2; i < points.length; i += 2) c.lineTo(Math.round(points[i]), Math.round(points[i + 1]));
  c.stroke();
}

const WALK_POSES = ['stepA', 'stepB', 'stepC', 'stepB'];
// Register the older painted frames to the walking pose by head and torso size.
const POSE_SIZE = { stepC:1.018, cross:1.025, heavy:1.04, guard:1.016,
  jump:1.035, dive:1.055, crawl:1.045, gunProne:1.075, gunLowFire:1.075,
  shieldWind:1.018, foremanWind:1.025 };

function armedPose(p, kind) {
  const a = p.action;
  const low = p.crawl || a?.posture === 'low';
  const air = !p.grounded;
  if (a?.weapon) {
    const s = WEAPON_MOVES[a.move];
    const active = a.age > s.wind && a.age <= s.wind + s.active + 3;
    if (a.move === 'gunReload') return low ? 'gunLowReload' : 'gunReload';
    if (a.move === 'gunFire' && active) return low ? 'gunLowFire' : air ? 'gunAirFire' : 'gunFire';
    if (kind==='staff') return staffActionPose(a);
    if (a.move === 'axeLow' && !active) return lowAxeExtension(a) < .6 ? 'axeCarry' : 'axeProne';
    if (a.move==='axeChop' || a.move==='axeAir') return axeChopPose(a,a.age,p.grounded);
    if (a.move === 'axeSpin') {
      if (a.age<=s.wind) return air ? 'axeJump' : a.age<=s.wind-3 ? 'axeCoil' : 'axeStep';
      if (a.age<=s.wind+s.active) return spinView(p,a.age);
      return air ? 'axeJump' : 'axeStep';
    }
    if (active && kind !== 'gun') return a.move;
  }
  if (low) return kind === 'gun' ? 'gunProne' : kind + 'Carry';
  if (kind==='staff' && (!p.moving || air)) return air ? 'staffAirDraw' : 'staffDraw';
  if (air) return kind + 'Jump';
  if (p.moving && Math.sin(p.stride*1.22)>0) return kind + 'Walk';
  return kind + 'Ready';
}

function playerPose(p) {
  const kind = p.action?.weapon || p.weapon?.kind;
  if (kind) return armedPose(p,kind);
  if (p.crawl) return 'crawl';
  if (p.stun || p.guard) return 'guard';
  const action = p.action;
  if (action) {
    const timing = STRIKES[action.move];
    if (action.age > timing.wind && action.age <= timing.wind + timing.active + 4) return action.move;
    if (!p.grounded) return 'jump';
    if (action.move === 'heavy' || action.move === 'finish') return 'guard';
  }
  if (!p.grounded) return 'jump';
  if (p.moving) return WALK_POSES[Math.floor(p.stride * 0.77) % WALK_POSES.length];
  return 'idle';
}

function enemyPose(e) {
  const prefix = e.kind;
  if (prefix==='punk' || prefix==='bruiser' || prefix==='suit') {
    let pose = 'Ready';
    if (e.action && e.age > ENEMY_MOVES[e.action].wind && e.age <= ENEMY_MOVES[e.action].wind+8) pose = 'Strike';
    else if ((prefix==='suit' && e.action && e.age <= ENEMY_MOVES.pistol.wind) ||
             (prefix!=='suit' && e.moving && Math.sin(e.stride)>0)) pose = 'Step';
    return prefix + pose + (prefix==='punk' && e.shirt ? e.shirt : '');
  }
  if ((e.stun || e.fallen || (e.shieldOpen && !e.action)) && FIST_POSES[prefix + 'Hurt']) return prefix + 'Hurt';
  if (e.action) {
    const timing = ENEMY_MOVES[e.action];
    const sweeping = e.action === 'sweep';
    if (e.age <= timing.wind) {
      if (sweeping) return 'foremanSweepWind';
      if (e.action === 'throw' && e.age > timing.wind * 0.6) return 'throwerWindLate';
      return prefix + 'Wind';
    }
    if (e.age <= timing.wind + timing.active + Math.min(14,timing.rest / 2)) {
      if (sweeping) return 'foremanSweep';
      return prefix + 'Strike';
    }
  }
  if (e.moving && Math.sin(e.stride) > 0) {
    return prefix === 'foreman' ? 'foremanSweepWind' : prefix + 'Walk';
  }
  return prefix + 'Idle';
}

class FighterSprites {
  constructor() {
    this.image = new Image();
    this.arsenal = new Image();
    this.staff = new Image();
    this.selectedStaff = new Image();
    this.axeChop = new Image();
    this.axeCarry = new Image();
    this.crawl = new CrawlArtwork();
  }

  draw(c, entity, frame) {
    const player = !entity.kind;
    if (!player && !entity.hp && !entity.fallen) return;
    const name = player ? playerPose(entity) : enemyPose(entity);
    c.save();
    c.translate(entity.x,entity.y);
    c.scale(entity.face,1);
    if (entity.fallen) c.globalAlpha = entity.fallen/25;
    else if (entity.invuln && Math.floor(entity.invuln/4)%2) c.globalAlpha = 0.72;
    if (entity.flash>3) c.filter='brightness(1.38)';
    c.imageSmoothingEnabled = true;
    if (name === 'J1' || name === 'K2') {
      drawSelectedStaff(c,this.selectedStaff,name,selectedStaffFrame(entity));
      c.restore();
      return;
    }
    const extra = ARSENAL_POSES[name];
    const chopFrame = AXE_CHOP_MOTION[name];
    const staffFrame = STAFF_MOTION[name];
    const motionFrame = CRAWL_CARRY_POSES[name] || chopFrame || staffFrame;
    const atlas = name === 'axeCarry' ? this.axeCarry
      : chopFrame ? this.axeChop
      : staffFrame ? this.staff
      : extra ? this.arsenal : this.image;
    const artFrame = motionFrame?.frame || extra || FIST_POSES[name];
    const [sx, sy, sw, sh, pivot] = artFrame;
    const unit = actorScale(entity.kind)*(POSE_SIZE[name] || 1)/ART_PIXELS;
    const w = sw*unit, h = sh*unit;
    const moving = entity.moving && (!player || entity.grounded);
    const motion = moving ? Math.sin(entity.stride) : 0;
    let lean = 0, advance = 0;
    const action = player ? entity.action?.move : entity.action;
    if (action && !motionFrame) {
      const spec = player ? (WEAPON_MOVES[action] || STRIKES[action]) : ENEMY_MOVES[action];
      const age = player ? entity.action.age : entity.age;
      if (age <= spec.wind) {
        const progress = age / spec.wind;
        lean = -0.035 * progress;
        advance = -1.2 * progress;
      } else {
        const recoil = Math.max(0, 1 - Math.max(0,age-spec.wind-spec.active) / 7);
        if (action==='jab') {
          const jab = FIST_POSES.jab;
          advance = recoil*(JAB_REACH-(jab[2]-jab[4])*FIGHTER_SCALE/ART_PIXELS);
        }
        else if (action==='heavy' || action==='finish' || action==='sweep') advance = recoil*5;
        else if (action==='punch' || action==='bash' || action==='cross') advance = recoil*2.5;
      }
    }
    if (entity.stun) lean = -0.07;
    const rig = motionFrame || HAND_SOCKETS[name] ? heldWeaponLayout(entity,name) : null;
    const crawling = player && entity.crawl && entity.crawlTravel != null;
    if (crawling && this.crawl.draw(c,entity,name,rig,this.arsenal)) {
      c.restore();
      return;
    }
    c.translate(advance,0);
    if (entity.fallen) c.rotate(-1.42*(1-entity.fallen/25));
    c.rotate(lean);
    if (!action && !entity.fallen) c.translate(0,moving ? -Math.abs(motion)*.34 : -.12*(1+Math.sin(frame/14)));
    if (rig) drawArmedFighter(c,atlas,this.arsenal,entity,name,rig);
    else c.drawImage(atlas,sx,sy,sw,sh,-pivot*unit,-h,w,h);
    c.restore();
  }
}
