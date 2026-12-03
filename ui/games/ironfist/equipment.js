'use strict';

const MAGAZINE_SIZE = 30;
const ENEMY_RELOAD_TICKS = 28;
const FIGHTER_SCALE = 0.8;
const ART_PIXELS = 4;
// The neutral fighter spans 115 atlas pixels, measured at the same zoom as each attack.
const BODY_SPAN = 115 / ART_PIXELS * FIGHTER_SCALE;
const JAB_REACH = 31;
const SWING_REACH = JAB_REACH + BODY_SPAN;
const SLAM_REACH = SWING_REACH + BODY_SPAN;
const FOOT_SHOCK = BODY_SPAN * .6;
const EQUIPMENT = {
  gun:   { name: '手枪', light: '单发射击', heavy: '换弹' },
  staff: { name: '长棍', light: '跨步前捅', heavy: '腾空重落' },
  axe:   { name: '消防斧', light: '斧击', heavy: '旋风斧' }
};

function freshWeapon(kind) {
  return kind === 'gun' ? { kind, rounds: MAGAZINE_SIZE, spare: 2 } : { kind };
}

function emptyPistol(weapon) {
  return weapon?.kind === 'gun' && weapon.rounds === 0 && weapon.spare === 0;
}

const WEAPON_MOVES = {
  gunFire:   { wind: 1, active: 1, end: 10, power: 15, push: 3 },
  gunReload: { wind: 12, active: 24, end: 47 },
  staffSwing:{ wind: 6, active: 5, end: 22, reach: SWING_REACH, power: 16, push: 5 },
  staffLow:  { wind: 6, active: 5, end: 22, reach: SWING_REACH, power: 12, push: 4 },
  staffAir:  { wind: 6, active: 9, end: 24, reach: SWING_REACH, power: 17, push: 6 },
  staffSlam: { wind: 32, active: 1, end: 42, reach: SLAM_REACH, rear: FOOT_SHOCK, power: 30, push: 8, heavy: true },
  axeChop:   { wind: 7, active: 6, end: 25, reach: SWING_REACH, power: 24, push: 6 },
  axeLow:    { wind: 5, active: 5, end: 22, reach: SWING_REACH, power: 16, push: 4 },
  axeAir:    { wind: 4, active: 9, end: 24, reach: SWING_REACH, power: 23, push: 7 },
  axeSpin:   { wind: 8, active: 17, end: 39, reach: SWING_REACH, power: 32, push: 8, heavy: true }
};

// The low axe holds its reach for three frames after the active strike, then folds back over twenty frames.
const LOW_AXE_RETURN_AGE = WEAPON_MOVES.axeLow.wind + WEAPON_MOVES.axeLow.active + 4;
const LOW_AXE_CARRY_AGE = LOW_AXE_RETURN_AGE + 20;

// These ages mark poses in the original K2 animation. Flight advances faster
// than the grounded windup and recovery; actual ground contact selects footfall.
const STAFF_HOP = { launch: 4, apex: 15, footfall: 26, upSpeed: 4.8, forwardSpeed: 1 };

function staffSlamFrame(action) {
  const age = action.age, hit = WEAPON_MOVES.staffSlam.wind + 1;
  const {launch, apex, footfall} = STAFF_HOP;
  if (age <= launch) return Math.floor(8 * age / launch);
  if (age <= apex) return 8 + Math.floor(12 * (age-launch) / (apex-launch));
  if (age <= footfall) return 20 + Math.floor(7 * (age-apex) / (footfall-apex));
  if (age <= hit) return 27 + Math.floor(8 * (age-footfall) / (hit-footfall));
  return Math.min(38, 35 + Math.floor(3 * (age-hit) / (WEAPON_MOVES.staffSlam.end-1-hit)));
}

function spinAngle(age) {
  const timing = WEAPON_MOVES.axeSpin;
  const turn = (age - timing.wind - 1) / (timing.active - 1);
  return Math.min(1,Math.max(0,turn)) * Math.PI * 2;
}

function weaponMove(kind, button, posture) {
  if (kind === 'gun') return button === 'light' ? 'gunFire' : 'gunReload';
  if (button === 'heavy' && posture !== 'low') return kind === 'staff' ? 'staffSlam' : 'axeSpin';
  if (kind === 'staff') return { stand: 'staffSwing', low: 'staffLow', air: 'staffAir' }[posture];
  return { stand: 'axeChop', low: 'axeLow', air: 'axeAir' }[posture];
}
