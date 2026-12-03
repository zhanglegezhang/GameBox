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
  if (kind==='staff' && (!p.moving || air)) {
    if (air && p.airJumpFrame != null) return 'staffJump';
    return air ? 'staffAirDraw' : 'staffDraw';
  }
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
  if (!p.grounded) return p.airJumpFrame != null ? 'airTuck' : 'jump';
  if (p.moving) return WALK_POSES[Math.floor(p.stride * 0.77) % WALK_POSES.length];
  return 'idle';
}

function enemyPose(e) {
  const prefix = e.kind;
  const wind = e.action && enemyWindup(e);
  if (prefix==='punk' || prefix==='bruiser' || prefix==='suit') {
    let pose = 'Ready';
    if (e.action && e.age > wind && e.age <= wind+8) pose = 'Strike';
    else if ((prefix==='suit' && e.action && e.age <= wind) ||
             (prefix!=='suit' && e.moving && Math.sin(e.stride)>0)) pose = 'Step';
    return prefix + pose + (prefix==='punk' && e.shirt ? e.shirt : '');
  }
  if ((e.stun || (e.shieldOpen && !e.action)) && FIST_POSES[prefix + 'Hurt']) return prefix + 'Hurt';
  if (e.action) {
    const timing = ENEMY_MOVES[e.action];
    const sweeping = e.action === 'sweep';
    if (e.action === 'charge' && e.age > wind + timing.active) return 'overseerHurt';
    if (e.age <= wind) {
      if (sweeping) return 'foremanSweepWind';
      if (e.action === 'throw' && e.age > wind * 0.6) return 'throwerWindLate';
      return prefix + 'Wind';
    }
    if (e.age <= wind + timing.active + Math.min(14,timing.rest / 2)) {
      if (sweeping) return 'foremanSweep';
      return prefix + 'Strike';
    }
  }
  if (e.moving && Math.sin(e.stride) > 0) {
    return prefix === 'foreman' ? 'foremanSweepWind' : prefix + 'Walk';
  }
  return prefix + 'Idle';
}

function fallArtworkKey(enemy) {
  return enemy.kind === 'punk' && enemy.shirt ? 'punk' + enemy.shirt : enemy.kind;
}

function drawSurrender(c,atlas,[sx,sy,sw,sh,pivot],unit) {
  // Keep the punk's face and stance. The guard's forearms sit outside the open-handed pose.
  const arm = (hand,elbow,shoulder) => {
    const [x,y] = hand;
    const points = [...shoulder,...elbow,x,y+2];
    strokePath(c,'#2e2422',4.1,points);
    strokePath(c,'#85583b',2.9,points);
    strokePath(c,'#be8b61',1.1,[shoulder[0]-.35,shoulder[1]-.6,elbow[0]-.3,elbow[1]-.55,x-.4,y+1]);
    silhouette(c,'#9e6d4d',[x-1.5,y+2,x-1.9,y-1.2,x-.9,y-3.1,x+.8,y-3.4,x+1.5,y-1,x+1.3,y+1.6]);
    pixelRect(c,'#ce9c77',x-.8,y-2,.75,3);
    pixelRect(c,'#c2a487',x-1.3,y+1.1,2.3,.85);
  };
  arm([11.2,-30.5],[9.4,-23],[4.8,-25.4]);
  c.save();
  c.beginPath();
  c.moveTo(-12,-36); c.lineTo(10,-36); c.lineTo(10,-26);
  c.lineTo(5.3,-25.2); c.lineTo(4.7,-17.4); c.lineTo(12,-15);
  c.lineTo(12,1); c.lineTo(-12,1); c.closePath();
  c.clip();
  c.drawImage(atlas,sx,sy,sw,sh,-pivot*unit,-sh*unit,sw*unit,sh*unit);
  c.restore();
  silhouette(c,'#715639',[-4.7,-26,-.3,-27.8,4.6,-25.4,4.6,-20.1,2.8,-17.2,-3.2,-18.2,-4.9,-21.7]);
  silhouette(c,'#9a784a',[-4.7,-25.4,-1.4,-27,2.9,-25.6,3.5,-22.4,.4,-21.6,-3.2,-22.3]);
  strokePath(c,'#4e3d2d',.8,[-3.5,-19.5,-.6,-20.5,2.9,-19.9]);
  arm([-10.2,-30.8],[-8.7,-23.4],[-4.8,-24.3]);
  silhouette(c,'#a48050',[-4.5,-26.4,-6.2,-25.5,-6.1,-23.8,-4.6,-22.8,-3,-24.6]);
}

function fallFrame(enemy) {
  const frames = FALL_FRAMES[fallArtworkKey(enemy)];
  return frames[Math.round(fallenProgress(enemy) * (frames.length - 1))];
}

function shatterProgress(enemy) {
  if (!(enemy.deathAge >= SHATTER_START_TICKS)) return 0;
  return Math.min(1, (enemy.deathAge - SHATTER_START_TICKS) / SHATTER_TICKS);
}

class FighterSprites {
  constructor() {
    this.image = new Image();
    this.overseer = new Image();
    this.pitHero = new Image();
    this.arsenal = new Image();
    this.staff = new Image();
    this.selectedStaff = new Image();
    this.axeChop = new Image();
    this.axeCarry = new Image();
    this.crawl = new CrawlArtwork();
    this.falls = Object.fromEntries(Object.keys(FALL_FRAMES).map(kind => [kind, new Image()]));
    this.fragments = new Image();
  }

  drawFall(c, entity) {
    const progress = shatterProgress(entity);
    if (progress === 1) return;
    const key = fallArtworkKey(entity);
    const fragments = FALL_FRAGMENT_FRAMES[key];
    // The settled sprite supplies frame zero. Frame thirty is completely transparent.
    const tick = Math.min(fragments.length, Math.round(progress * (fragments.length + 1)));
    const [sx, sy, width, height, dx, dy] = tick ? fragments[tick - 1] : fallFrame(entity);
    c.save();
    c.translate(entity.x, entity.y);
    c.scale(entity.face / ART_PIXELS, 1 / ART_PIXELS);
    c.imageSmoothingEnabled = true;
    c.drawImage(tick ? this.fragments : this.falls[key], sx, sy, width, height, dx, dy, width, height);
    c.restore();
  }

  drawPitFighter(c,entity,frame) {
    const pose=entity.pitPose;
    const armedLanding = entity.weapon && pose.mode==='landing';
    const hold = armedLanding ? easePit(clamp((pose.progress-.42)/.58,0,1)) : 1-(pose.blend ?? 1);
    if (hold>0) {
      c.save();
      c.globalAlpha *= hold;
      this.draw(c,{...entity,pitPose:null},frame);
      c.restore();
      if (hold===1) return;
    }
    const key=entity.kind && fallArtworkKey(entity);
    const atlas=key ? this.falls[key] : this.pitHero;
    const rows=key ? FALL_FRAMES[key] : PIT_HERO_FRAMES[pose.mode];
    const forwardEnemy=key && pose.mode==='forward';
    const phase=key ? pose.progress*(forwardEnemy ? .69 : .85) : pose.progress;
    const [sx,sy,w,h,dx,dy,hx,hy,otherX,otherY]=rows[Math.round(phase*(rows.length-1))];
    const unit=(key ? 1 : FIGHTER_SCALE)/ART_PIXELS;
    const pivot=pose.mode==='landing' ? 0 : key ? 14 : 13;
    const turn=pose.turn+(forwardEnemy ? entity.face*pose.progress*1.35 : 0);
    c.save();
    c.globalAlpha *= (pose.alpha ?? 1)*(1-hold);
    c.translate(entity.x,entity.y-pivot);
    c.rotate(turn);
    c.scale(entity.face,1);
    if (pose.hot) c.filter='sepia('+pose.hot+') saturate('+(1+pose.hot)+')';
    c.imageSmoothingEnabled=true;
    const drawBody=()=>c.drawImage(atlas,sx,sy,w,h,dx*unit,dy*unit+pivot,w*unit,h*unit);
    drawBody();
    if (!key && entity.weapon) {
      const kind=entity.weapon.kind;
      const gx=hx*unit, gy=hy*unit+pivot;
      const handSlope=clamp(Math.atan2(otherY-hy,Math.max(14,otherX-hx)),-1,1);
      this.drawWeaponAt(c,kind,gx,gy,handSlope,unit);
      c.save();
      c.beginPath();
      c.ellipse(gx,gy,2.1,1.85,0,0,Math.PI*2);
      c.clip();
      drawBody();
      c.restore();
    }
    c.restore();
  }

  drawWeaponAt(c,kind,gx,gy,angle,unit,scale = 1) {
    if (kind==='gun') {
      c.save();
      c.translate(gx,gy);
      c.rotate(angle);
      const [x,y,w,h,px,py]=PIT_GUN;
      c.drawImage(this.pitHero,x,y,w,h,-px*unit,-py*unit,w*unit,h*unit);
      c.restore();
    } else {
      const shape=PROP_ART[kind];
      const xx=Math.cos(angle), xy=Math.sin(angle);
      drawHandWeapon(c,this.arsenal,{
        kind,gx,gy,xx,xy,yx:-xy,yy:xx,unit:scale*HELD_LENGTH[kind]/shape.socket,
        grip:(kind==='staff' ? .37 : .22)*shape.socket
      });
    }
  }

  draw(c, entity, frame) {
    if (entity.pitPose) {
      this.drawPitFighter(c,entity,frame);
      return;
    }
    const player = !entity.kind;
    if (!player && entity.hp<=0) {
      this.drawFall(c,entity);
      return;
    }
    if (entity.encounterPose === 'feign') {
      const y = entity.y-(entity.moving ? Math.max(0,Math.sin(entity.stride)) : 0);
      const fallen = ENEMY_FALL_TICKS*Math.max(0,1-entity.feignAge/9);
      this.drawFall(c,{...entity,y,hp:0,fallen,deathAge:0});
      return;
    }
    const name = player ? playerPose(entity) : enemyPose(entity);
    c.save();
    c.translate(entity.x,entity.y);
    c.scale(entity.face,1);
    if (entity.encounterPose === 'kneel' || entity.encounterPose === 'duck') c.scale(1,.63);
    if (entity.invuln && Math.floor(entity.invuln/4)%2) c.globalAlpha = 0.72;
    if (entity.flash>3) c.filter='brightness(1.38)';
    c.imageSmoothingEnabled = true;
    if (name === 'J1' || name === 'K2') {
      drawSelectedStaff(c,this.selectedStaff,name,selectedStaffFrame(entity));
      c.restore();
      return;
    }
    const extra = name==='airTuck' ? ARSENAL_POSES.staffJump : ARSENAL_POSES[name];
    const chopFrame = AXE_CHOP_MOTION[name];
    const staffFrame = STAFF_MOTION[name];
    const motionFrame = CRAWL_CARRY_POSES[name] || chopFrame || staffFrame;
    const atlas = entity.kind === 'overseer' ? this.overseer
      : name === 'axeCarry' ? this.axeCarry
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
      const wind = player ? spec.wind : enemyWindup(entity);
      const age = player ? entity.action.age : entity.age;
      if (age <= wind) {
        const progress = age / wind;
        lean = -0.035 * progress;
        advance = -1.2 * progress;
      } else {
        const recoil = Math.max(0, 1 - Math.max(0,age-wind-spec.active) / 7);
        if (action==='jab') {
          const jab = FIST_POSES.jab;
          advance = recoil*(JAB_REACH-(jab[2]-jab[4])*FIGHTER_SCALE/ART_PIXELS);
        }
        else if (action==='heavy' || action==='finish' || action==='sweep') advance = recoil*5;
        else if (action==='punch' || action==='bash' || action==='armoredBash' || action==='cross') advance = recoil*2.5;
        else if (action==='charge' && age<=wind+spec.active) lean = .05 + Math.sin(age*.9)*.025;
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
    c.rotate(lean);
    if (!action) c.translate(0,moving ? -Math.abs(motion)*.34 : -.12*(1+Math.sin(frame/14)));
    if (rig) drawArmedFighter(c,atlas,this.arsenal,entity,name,rig);
    else if (entity.encounterPose === 'surrender' && !entity.moving) drawSurrender(c,atlas,artFrame,unit);
    else c.drawImage(atlas,sx,sy,sw,sh,-pivot*unit,-h,w,h);
    if (!player && entity.weapon) {
      const kind = entity.weapon.kind;
      const wind = action ? enemyWindup(entity) : 0;
      const active = action && entity.age > wind;
      const gx = Math.min(active ? 14 : 8,w-pivot*unit-3);
      const gy = -h*(kind === 'gun' && action ? .64 : .49);
      const angle = kind === 'gun' ? (action ? 0 : .45) : active ? .10 : kind === 'axe' ? -.64 : -.40;
      this.drawWeaponAt(c,kind,gx,gy,angle,unit,.85);
    }
    if (!player && entity.gloveTicks > 0) {
      const glow = 1+Math.sin(frame/5)*.25;
      c.globalAlpha *= glow*.72;
      pixelRect(c,'#f7c16b',8,-h*.53,2,2);
      pixelRect(c,'#f7c16b',5,-h*.53-3,1,1);
    }
    c.restore();
  }
}
