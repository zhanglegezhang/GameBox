'use strict';

// Tip-to-tip staff, and wooden butt-to-socket axis of the axe, measured in the previous ready frames.
const HELD_LENGTH = {
  staff: 1.2 * Math.hypot(146, 92) / ART_PIXELS,
  axe: 1.2 * Math.hypot(83, 20) / ART_PIXELS
};
const GRIP_FRACTION = {
  staffReady:.34, staffWalk:.34, staffProne:.43, staffJump:.32,
  axeReady:.20, axeWalk:.18, axeProne:.24, axeJump:.18, axeCoil:.16,
  axeStep:.17, axeChop:.11, axeLow:.10, axeAir:.10
};
const PROP_ANGLES = {
  staffProne:0, staffLow:0, axeReady:-.36, axeWalk:-.34,
  axeProne:-.095, axeLow:-.09, axeAir:.30, axeStep:-.36, axeJump:-.15
};
const TURN_VIEWS = ['','Away','Left','Front'];
const TURN_GRIP = .09 * PROP_ART.axe.socket;
const AXE_HEAD = PROP_ART.axe.hull.filter(([x])=>x>=PROP_ART.axe.socket);
const AXE_GRIP_TO_EDGE = (Math.max(...AXE_HEAD.map(([x])=>x))-TURN_GRIP)*HELD_LENGTH.axe/PROP_ART.axe.socket;

// Body frame and both glove centers in the overhead chop atlas.
const AXE_CHOP_MOTION = {
  axeGroundGather: { frame: [3,3,142,198,64], hands: [89.79,41.03,100.71,34.47] },
  axeGroundCock: { frame: [151,3,134,199,64], hands: [54.04,25.97,43.96,11.03] },
  axeGroundCrest: { frame: [291,3,151,191,67], hands: [91.11,22.6,89.69,9.1] },
  axeGroundFall: { frame: [448,3,159,170,63], hands: [130.93,22.69,138.77,11.51] },
  axeGroundDrive: { frame: [613,3,183,149,61], hands: [161.46,47.79,173.54,42.41] },
  axeGroundStrike: { frame: [3,208,239,190,89], hands: [202.0,48.0,231.0,48.0] },
  axeGroundThrough: { frame: [248,208,244,182,89], hands: [206.5,62.27,234.08,71.23] },
  axeGroundFinish: { frame: [498,208,241,170,89], hands: [204.9,77.84,229.23,93.63] },
  axeGroundRelease: { frame: [745,208,169,166,61], hands: [133.16,68.82,157.24,76.18] },
  axeGroundRecover: { frame: [3,404,157,173,68], hands: [78.85,85.68,106.85,79.22] },
  axeLeapGather: { frame: [166,404,84,179,36], hands: [57.92,42.13,67.88,32.17] },
  axeLeapCock: { frame: [256,404,88,177,23], hands: [56.9,22.69,49.4,10.21] },
  axeLeapCrest: { frame: [350,404,83,177,23], hands: [53.91,23.69,52.39,9.21] },
  axeLeapFall: { frame: [439,404,115,172,31], hands: [96.92,26.17,104.78,14.93] },
  axeLeapDrive: { frame: [560,404,124,153,33], hands: [102.82,50.8,115.18,45.3] },
  axeLeapStrike: { frame: [690,404,157,133,53], hands: [124.96,64.34,147.04,66.66] },
  axeLeapThrough: { frame: [3,589,149,121,53], hands: [118.91,76.77,139.19,85.8] },
  axeLeapFinish: { frame: [158,589,134,111,53], hands: [107.43,86.34,122.86,102.31] },
  axeLeapRelease: { frame: [298,589,124,180,37], hands: [83.92,66.02,111.28,74.38] },
  axeLeapRecover: { frame: [428,589,97,144,39], hands: [45.18,64.14,84.92,60.66] },
};

const THRUST_POSES = {};
for (const [move,prefix] of [['staffLow','staffLow'],['staffAir','staffAir']]) {
  THRUST_POSES[move] = ['Draw','Start','Push','Mid','Drive','Reach'].map(phase=>prefix+phase).concat(move);
}
const STAFF_END = Math.max(...PROP_ART.staff.hull.map(([x])=>x));

// Both moves pass through the same arc. The airborne swing raises the axe more quickly.
const AXE_WINDUP = {
  axeChop: ['Gather','Gather','Gather','Cock','Cock','Cock','Crest','Crest'],
  axeAir: ['Gather','Cock','Cock','Crest','Crest']
};
const AXE_FALL = ['Fall','Drive','Strike','Through','Finish'];
const AXE_LUNGE = { Gather:0, Cock:0, Crest:0, Fall:.12, Drive:.55, Strike:1, Through:.9, Finish:.5, Release:.15, Recover:0 };
const AXE_CHOP_GRIP = PROP_ART.axe.socket*.07;

function axeChopPose(action, age, grounded) {
  const spec = WEAPON_MOVES[action.move];
  const fromWindup = Math.max(0,age-spec.wind-1);
  let phase;
  if (age <= spec.wind) phase = AXE_WINDUP[action.move][Math.max(0,age)];
  else if (age <= spec.wind+spec.active+2) phase = AXE_FALL[Math.min(fromWindup,AXE_FALL.length-1)];
  else if (age <= spec.wind+spec.active+4) phase = 'Release';
  else if (age <= spec.end-4) phase = 'Recover';
  else phase = 'Gather';
  return (grounded ? 'axeGround' : 'axeLeap')+phase;
}

// The hand axis rotates the actual blade. The same projected head supplies the hit bounds.
function axeChopRig(motion) {
  const [hx,hy,otherX,otherY] = motion.hands;
  const bodyUnit = FIGHTER_SCALE/ART_PIXELS;
  const gx = (hx-motion.frame[4])*bodyUnit, gy = (hy-motion.frame[3])*bodyUnit;
  const angle = Math.atan2(otherY-hy,otherX-hx);
  const xx = Math.cos(angle), xy = Math.sin(angle);
  const unit = HELD_LENGTH.axe/PROP_ART.axe.socket;
  let front=-Infinity, back=Infinity, top=Infinity, bottom=-Infinity;
  for (const [x,y] of AXE_HEAD) {
    const along = (x-AXE_CHOP_GRIP)*unit, across = (y-PROP_ART.axe.axisY)*unit;
    const bx = gx + along*xx - across*xy, by = gy + along*xy + across*xx;
    front=Math.max(front,bx); back=Math.min(back,bx);
    top=Math.min(top,by); bottom=Math.max(bottom,by);
  }
  return {kind:'axe',gx,gy,xx,xy,yx:-xy,yy:xx,unit,grip:AXE_CHOP_GRIP,front,back,top,bottom};
}

// Cache the small fixed set of painted frames. A lunge brings the blade to full reach at impact.
const AXE_CHOP_RIGS = {};
for (const prefix of ['axeGround','axeLeap']) {
  const reach = SWING_REACH;
  const travel = reach-axeChopRig(AXE_CHOP_MOTION[prefix+'Strike']).front;
  for (const [phase,weight] of Object.entries(AXE_LUNGE)) {
    const pose = prefix+phase, rig = axeChopRig(AXE_CHOP_MOTION[pose]);
    rig.shift = Math.min(travel*weight,reach-rig.front);
    rig.tip = rig.front+rig.shift;
    AXE_CHOP_RIGS[pose] = rig;
  }
}

function axeChopBounds(action, age=action.age, grounded=action.move!=='axeAir') {
  const rig = AXE_CHOP_RIGS[axeChopPose(action,age,grounded)];
  return {front:Math.max(0,rig.tip),rear:Math.max(0,-rig.back-rig.shift),top:rig.top,bottom:rig.bottom};
}

function selectedStaffFrame(entity) {
  const action = entity.action;
  if (action?.move === 'staffSlam') return staffSlamFrame(action);
  if (action?.move !== 'staffSwing') return null;
  const { wind, active, end } = WEAPON_MOVES.staffSwing;
  // Frame 10 is the first fully extended drawing of the selected thrust.
  if (action.age <= wind) return Math.round(9 * action.age / wind);
  if (action.age <= wind + active) return 10 + Math.round(10 * (action.age - wind - 1) / (active - 1));
  return 20 + Math.round(13 * Math.min(1, (action.age - wind - active) / (end - wind - active)));
}

function staffActionPose(action) {
  if (action.move === 'staffSwing') return 'J1';
  if (action.move === 'staffSlam') return 'K2';
  const timing = WEAPON_MOVES[action.move];
  const age = action.age;
  const frames = THRUST_POSES[action.move];
  const last = frames.length-1;
  if (age<=timing.wind) return frames[Math.max(0,Math.floor((age-1)*last/timing.wind))];
  const recovery = age-timing.wind-timing.active;
  return frames[recovery<=0 ? last : Math.max(0,last-Math.ceil(recovery*.86))];
}

function staffLayout(motion, pose) {
  const shape = PROP_ART.staff, unit = HELD_LENGTH.staff/shape.socket;
  const u = FIGHTER_SCALE/ART_PIXELS, f = motion.frame, hands = motion.hands;
  // The leading glove carries the thrust; the shaft slides through the rear glove.
  const i = motion.thrust ? 2 : 0;
  const gx = (hands[i]-f[4])*u, gy = (hands[i+1]-f[3])*u;
  let grip = .035*shape.socket;
  if (motion.thrust) {
    const full = STAFF_MOTION[motion.thrust];
    const forwardHand = (full.hands[2]-full.frame[4])*u;
    grip = STAFF_END-(SWING_REACH-forwardHand)/unit;
    if (motion.thrust === 'staffLow') {
      // Slide the shaft out from the hip as the two hands extend, then draw it back.
      const start = STAFF_MOTION.staffLowDraw;
      const startHand = (start.hands[2]-start.frame[4])*u;
      const remaining = (forwardHand-gx)/(forwardHand-startHand);
      const carryGrip = .9*shape.socket;
      grip += remaining*(carryGrip-grip);
    }
  }
  const [xx,xy] = motion.axis || [1,0];
  const projection = Math.hypot(xx,xy);
  const yx = -xy/projection, yy = xx/projection;
  const sign = xx<0 ? -1 : 1;
  let tip = -Infinity;
  for (const [x,y] of shape.hull) {
    tip = Math.max(tip,sign*(gx+unit*((x-grip)*xx+(y-shape.axisY)*yx)));
  }
  tip *= sign;
  const shift = pose==='staffSlam' ? SLAM_REACH-tip : 0;
  return {kind:'staff',gx,gy,grip,unit,xx,xy,yx,yy,shift,tip:tip+shift,behind:motion.behind};
}

function spinView(p, age) {
  const quarter = Math.round(spinAngle(age)/(Math.PI/2)) % 4;
  return (p.grounded ? 'axeSpin' : 'axeSpinAir') + TURN_VIEWS[quarter];
}

function spinLunge(grounded, cosine) {
  const side = (grounded ? 'axeSpin' : 'axeSpinAir') + (cosine<0 ? 'Left' : '');
  const hand = (HAND_SOCKETS[side][0]-ARSENAL_POSES[side][4])*FIGHTER_SCALE/ART_PIXELS;
  return cosine*(SWING_REACH-AXE_GRIP_TO_EDGE-Math.abs(hand));
}

function lowAxeExtension(action) {
  const timing = WEAPON_MOVES.axeLow;
  const recovery = action.age - timing.wind - timing.active - 3;
  return Math.max(0,Math.min(1,action.age / timing.wind,1 - recovery / 6));
}

function heldWeaponLayout(p, pose) {
  if (AXE_CHOP_RIGS[pose]) return AXE_CHOP_RIGS[pose];
  if (STAFF_MOTION[pose]) return staffLayout(STAFF_MOTION[pose],pose);
  const kind = pose.startsWith('staff') ? 'staff' : 'axe';
  const carry = CRAWL_CARRY_POSES[pose];
  const frame = carry?.frame || ARSENAL_POSES[pose], shape = PROP_ART[kind];
  const [hx,hy,otherX,otherY] = carry?.hands || HAND_SOCKETS[pose];
  const bodyUnit = FIGHTER_SCALE/ART_PIXELS;
  const gait = (carry || pose === 'axeProne') && p.crawlTravel != null ? crawlFrame(p.crawlTravel) : null;
  const gx = carry && gait ? gait.axeX : (hx-frame[4])*bodyUnit;
  const gy = carry && gait ? gait.axeY : (hy-frame[3])*bodyUnit;
  const gripFraction = carry?.gripFraction ?? GRIP_FRACTION[pose];
  let grip = gripFraction === undefined ? TURN_GRIP : gripFraction*shape.socket;
  const unit = HELD_LENGTH[kind]/shape.socket;
  const a = p.action;
  const spinning = pose.startsWith('axeSpin');
  const phase = spinning ? spinAngle(a.age) : 0;
  const tuckedAngle = gait?.axeAngle ?? CRAWL_CARRY_POSES.axeCarry.angle;
  const angle = carry ? tuckedAngle : PROP_ANGLES[pose] ?? Math.atan2(otherY-hy,otherX-hx);

  // Project a rotation about the vertical axis. The back and front views foreshorten the haft.
  let xx = spinning ? Math.cos(phase) : Math.cos(angle);
  let xy = spinning ? -.34*Math.sin(phase) : Math.sin(angle);
  if (a?.move === 'axeLow' && (pose === 'axeCarry' || pose === 'axeProne')) {
    // Turn the axe around the wrist in the horizontal plane, even under a low pipe.
    const tucked = CRAWL_CARRY_POSES.axeCarry;
    const turn = lowAxeExtension(a);
    const t = (1-Math.cos(Math.PI*turn))/2;
    const fromX = Math.cos(tuckedAngle), fromY = Math.sin(tuckedAngle);
    const toX = Math.cos(PROP_ANGLES.axeProne), toY = Math.sin(PROP_ANGLES.axeProne);
    xx = fromX*(1-t) + toX*t;
    xy = fromY*(1-t) + toY*t - .12*Math.sin(Math.PI*turn);
    grip = shape.socket*(tucked.gripFraction*(1-t) + GRIP_FRACTION.axeProne*t);
  }
  const yx = spinning ? -.14*Math.sin(phase) : -xy;
  const yy = spinning ? 1 : xx;
  let shift = 0;
  if (spinning) {
    // Ease the body around the planted foot. Project the blade from the painted hands
    // to the moving edge of the sweep, including the change of grip between views.
    shift = spinLunge(p.grounded,xx);
    const distance = (SWING_REACH*xx-shift-gx)/unit;
    let projection = distance>=0 ? Infinity : -Infinity;
    for (const [x,y] of AXE_HEAD) {
      const candidate = (distance-(y-shape.axisY)*yx)/(x-grip);
      projection = distance>=0 ? Math.min(projection,candidate) : Math.max(projection,candidate);
    }
    xx = projection;
  }
  const sign = spinning && xx<0 ? -1 : 1;
  let tip = -Infinity;
  for (const [x,y] of shape.hull) {
    const projected = gx + unit*((x-grip)*xx + (y-shape.axisY)*yx);
    tip = Math.max(tip,sign*projected);
  }
  tip *= sign;
  // Keep the anatomical proportions and the prop length fixed. The lunge carries the hands forward.
  if (!spinning && a && pose===a.move) shift = WEAPON_MOVES[a.move].reach-tip;
  return { kind, gx, gy, grip, unit, xx, xy, yx, yy, shift, tip:tip+shift, phase, spinning };
}

function drawHandWeapon(c, atlas, rig) {
  const [sx,sy,sw,sh] = ARSENAL_POSES[rig.kind+'Prop'];
  c.save();
  c.translate(rig.gx,rig.gy);
  c.transform(rig.xx,rig.xy,rig.yx,rig.yy,0,0);
  c.scale(rig.unit,rig.unit);
  c.drawImage(atlas,sx,sy,sw,sh,-rig.grip,-PROP_ART[rig.kind].axisY,sw,sh);
  c.restore();
  // The thin end face stays visible when the broad painted blade turns edge-on.
  if (rig.spinning && Math.abs(rig.xx)<.6) {
    const shape = PROP_ART.axe;
    const x = rig.gx + (shape.socket+25-rig.grip)*rig.unit*rig.xx;
    const y = rig.gy + (shape.socket+25-rig.grip)*rig.unit*rig.xy;
    const thickness = 1.4*Math.abs(Math.sin(rig.phase));
    c.save();
    c.lineCap = 'round';
    c.beginPath(); c.moveTo(rig.gx,rig.gy); c.lineTo(x,y);
    c.lineWidth = 1.65*thickness; c.strokeStyle = '#513624'; c.stroke();
    c.lineWidth = .76*thickness; c.strokeStyle = '#bd8151'; c.stroke();
    c.translate(x,y);
    c.fillStyle = '#812f29';
    c.strokeStyle = '#362a28';
    c.lineWidth = .45;
    c.beginPath();
    c.moveTo(-thickness,-3.2);
    c.lineTo(thickness,-3.5);
    c.lineTo(thickness*.65,3.3);
    c.lineTo(-thickness*.65,4);
    c.closePath(); c.fill(); c.stroke();
    c.fillStyle = '#dcc8a5';
    c.fillRect(-thickness*.65,2.3,thickness*1.3,1.1);
    c.restore();
  }
}

function drawArmedFighter(c, atlas, props, p, pose, rig = heldWeaponLayout(p,pose), torso) {
  const motion = CRAWL_CARRY_POSES[pose] || AXE_CHOP_MOTION[pose] || STAFF_MOTION[pose];
  const [sx,sy,w,h,foot] = motion?.frame || ARSENAL_POSES[pose];
  const u = FIGHTER_SCALE/ART_PIXELS;
  const drawBody = torso || (() => c.drawImage(atlas,sx,sy,w,h,-foot*u,-h*u,w*u,h*u));
  if (rig.spinning) {
    c.save();
    const ry = SWING_REACH*.16;
    const bladeY = rig.gy + (PROP_ART.axe.socket-rig.grip)*rig.unit*rig.xy;
    c.strokeStyle = '#ffcf8d88'; c.lineWidth = .85;
    c.beginPath();
    c.ellipse(0,bladeY+ry*Math.sin(rig.phase),SWING_REACH,ry,0,-rig.phase,-rig.phase+1.45);
    c.stroke();
    c.restore();
  }
  c.translate(rig.shift,0);
  if (rig.behind || (rig.spinning && Math.sin(rig.phase)>.35)) {
    drawHandWeapon(c,props,rig);
    drawBody();
    return;
  }
  drawBody();
  drawHandWeapon(c,props,rig);
  // Only the fingers cover the grip; the shaft remains visible across the shirt and between hands.
  c.save();
  const sockets = motion?.hands || HAND_SOCKETS[pose];
  c.beginPath();
  for (let i=0;i<sockets.length;i+=2) {
    const x=(sockets[i]-foot)*u, y=(sockets[i+1]-h)*u;
    c.moveTo(x+2.25,y);
    c.ellipse(x,y,2.25,2.05,0,0,Math.PI*2);
  }
  c.clip();
  drawBody();
  c.restore();
}

function drawDroppedWeapon(c, atlas, kind) {
  const [sx,sy,w,h]=ARSENAL_POSES[kind+'Prop'];
  const shape=PROP_ART[kind], u=HELD_LENGTH[kind]/shape.socket;
  c.save();
  c.rotate(-.22);
  c.imageSmoothingEnabled=true;
  c.drawImage(atlas,sx,sy,w,h,-w*u/2,-shape.axisY*u,w*u,h*u);
  c.restore();
}
