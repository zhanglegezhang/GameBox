'use strict';

// All times are combat ticks. The standing surface uses the same units as level geometry.
const PRESS_DAMAGE = 12;
const MACHINE_SIZE = {
  cart: { width: 88, height: 28, period: 174 },
  basket: { width: 40, height: 0, period: 169 },
  press: { width: 74, height: 54, period: 180 }
};

function smoothTravel(fraction) {
  return fraction * fraction * (3 - 2 * fraction);
}

function cartTravel(fraction) {
  const ramp = .17;
  if (fraction < ramp) return fraction ** 2 / (2 * ramp * (1 - ramp));
  if (fraction > 1 - ramp) return 1 - (1 - fraction) ** 2 / (2 * ramp * (1 - ramp));
  return (fraction - ramp / 2) / (1 - ramp);
}

function positionMachine(m) {
  const t = m.tick;
  if (m.kind === 'press') {
    let descent = 0;
    if (t < 31 || t >= 146) m.phase = 'rest';
    else if (t < 61) m.phase = 'warning';
    else if (t < 80) {
      m.phase = 'down';
      descent = smoothTravel((t - 61) / 19) ** 1.22;
    } else if (t < 116) {
      m.phase = 'hold';
      descent = 1;
    } else {
      m.phase = 'up';
      descent = 1 - smoothTravel((t - 116) / 30);
    }
    m.bottom = m.y + 36 * descent;
    return;
  }
  const cart = m.kind === 'cart';
  const depart = cart ? 30 : 39, arrive = cart ? 81 : 84;
  const returnAt = cart ? 100 : 112, home = cart ? 154 : 156;
  const travel = cart ? cartTravel : smoothTravel;
  let progress = 0;
  if (t < depart || t >= home) m.phase = 'left';
  else if (t < arrive) {
    m.phase = 'out';
    progress = travel((t - depart) / (arrive - depart));
  } else if (t < returnAt) {
    m.phase = 'right';
    progress = 1;
  } else {
    m.phase = 'back';
    progress = 1 - travel((t - returnAt) / (home - returnAt));
  }
  m.x = m.from + (m.to - m.from) * progress;
}

function createMachine(spec) {
  const { width, height, period } = MACHINE_SIZE[spec.kind];
  const m = { ...spec, width, period, tick: 0, x: spec.x ?? spec.from, y: FLOOR_Y - height };
  if (spec.kind === 'press') {
    m.from = m.to = m.x;
    m.struck = new Set();
  }
  positionMachine(m);
  m.prevX = m.x;
  m.prevY = m.y;
  m.prevBottom = m.bottom;
  return m;
}

function tickMachine(m) {
  m.prevX = m.x;
  m.prevBottom = m.bottom;
  m.tick = (m.tick + 1) % m.period;
  if (m.struck && m.tick === 0) m.struck.clear();
  positionMachine(m);
}

function onDeck(m, x) {
  return m.kind !== 'press' && Math.abs(x - m.x) <= m.width / 2;
}

function pressOverlaps(m, x, radius) {
  return m.kind === 'press' && Math.abs(x - m.x) < m.width / 2 + radius;
}

function limitMachineTravel(machines, actor, height, radius, next) {
  for (const m of machines) {
    if (m.kind === 'basket') continue;
    // A press installed underneath a catwalk has clearance above its housing.
    if (m.kind === 'press' ? actor.y <= (m.top ?? -Infinity) || actor.y - height >= m.bottom
      : actor.y <= m.y || actor.y - height >= FLOOR_Y) continue;
    const left = m.x - m.width / 2 - radius, right = m.x + m.width / 2 + radius;
    if (actor.x <= left) next = Math.min(next, left);
    else if (actor.x >= right) next = Math.max(next, right);
    else if (m.kind === 'cart') {
      // A boot stepping off the deck still overlaps the rim until its trailing edge clears.
      if (actor.x < m.x) next = Math.min(next, actor.x);
      else next = Math.max(next, actor.x);
    }
  }
  return next;
}
