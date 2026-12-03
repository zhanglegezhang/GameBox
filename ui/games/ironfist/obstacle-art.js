'use strict';

// These parts retain the local pixel coordinates of the approved motion studies.
// The contact edges are anchored to the physics surfaces; only non-load-bearing details sway.
const MACHINE_ART = {
  cart: [0, 0, 235, 82], cartAxles: [240, 0, 235, 82], wheel: [480, 0, 47, 47],
  cartTrack: [0, 105, 340, 32],
  basketRear: [530, 0, 162, 100], basketLip: [697, 0, 162, 100],
  railLeft: [345, 105, 189, 63], railMiddle: [534, 105, 131, 63], railRight: [665, 105, 196, 63],
  frame: [0, 240, 352, 301], cylinders: [354, 240, 211, 49], shoe: [569, 240, 261, 57],
  lampOff: [354, 292, 69, 60], lampOn: [426, 292, 69, 60], ram: [502, 295, 20, 12]
};
const TROLLEY_ART = Array.from({length: 6}, (_, i) => [i * 104, 175, 100, 59]);

class ObstacleArt {
  constructor() {
    this.image = new Image();
  }

  part(c, rect, x, y, width = rect[2], height = rect[3]) {
    c.drawImage(this.image, ...rect, x, y, width, height);
  }

  cart(c, m, x) {
    // Native art has the tread at y=13, wheels on y=81 and a 200px usable deck.
    const sx = m.width / 200, sy = (FLOOR_Y + 1.5 - m.y) / 68;
    const railLeft = m.from - m.width / 2 - 6, railRight = m.to + m.width / 2 + 6;
    const tile = MACHINE_ART.cartTrack;
    for (let start = railLeft; start < railRight; start += tile[2] * sx) {
      const span = Math.min(railRight - start, tile[2] * sx);
      c.drawImage(this.image, tile[0], tile[1], span / sx, tile[3], start, FLOOR_Y + 1.5 - 19 * sy, span, tile[3] * sy);
    }
    for (const [stop, direction] of [[railLeft, 1], [railRight, -1]]) {
      c.save();
      c.translate(stop, FLOOR_Y - 5.5 * sy); c.scale(sx * direction, sy);
      silhouette(c, '#443b34', [0,5,1,-8,5,-8,9,5]);
      strokePath(c, '#c3a66b', 1.6, [2,-7,5,-7,6,-5]);
      c.restore();
    }
    c.translate(x, m.y);
    c.scale(sx, sy); c.translate(-117, -13);
    c.fillStyle = 'rgba(27,25,28,.35)';
    c.beginPath(); c.ellipse(117, 82.5, 100, 3.2, 0, 0, Math.PI * 2); c.fill();
    for (const hub of [50, 182]) {
      c.save(); c.translate(hub, 61);
      c.rotate((x - m.from) / (20 * sy));
      this.part(c, MACHINE_ART.wheel, -23, -23);
      c.restore();
    }
    // Once the wheels stop, the sprung bed settles against the buffer.
    const braking = m.phase === 'right' ? m.tick - 81 : m.phase === 'left' ? m.tick - 154 : -1;
    const settle = braking >= 0 && braking < 12
      ? (m.phase === 'right' ? 1 : -1) * 1.3 * Math.exp(-braking / 3.2) * Math.sin(braking * .78) : 0;
    this.part(c, MACHINE_ART.cart, settle, 0);
    this.part(c, MACHINE_ART.cartAxles, 0, 0);
  }

  basket(c, m, x, front) {
    const scale = m.width / 150;
    c.translate(x, m.y); c.scale(scale, scale);
    if (front) {
      this.part(c, MACHINE_ART.basketLip, -79, -75);
      return;
    }
    const leftStop = (m.from - x) / scale, rightStop = (m.to - x) / scale;
    // In the full game frame the hanger tops are visible against the far wall.
    const midHanger = leftStop + (rightStop - leftStop) * 56 / 131;
    for (const hanger of [leftStop - 154, midHanger, rightStop + 140]) {
      c.fillStyle = '#29363b'; c.fillRect(hanger - 18, -276, 26, 13);
      c.fillStyle = '#768179'; c.fillRect(hanger - 17, -275, 24, 2);
      c.fillStyle = '#ab9d78';
      for (const dx of [-14, 3]) c.fillRect(hanger + dx, -271, 2, 2);
    }
    // Keep both bumper plates opposite the trolley shoulders at the two docks.
    this.part(c, MACHINE_ART.railLeft, leftStop - 189, -269);
    this.part(c, MACHINE_ART.railMiddle, leftStop, -269, rightStop - leftStop, 63);
    this.part(c, MACHINE_ART.railRight, rightStop, -269);
    const travel = (x - m.from) / scale;
    // The cables give slightly with the trolley's speed; the deck under the feet stays level.
    const lead = Math.max(-2, Math.min(2, (m.x - m.prevX) / scale * .26));
    for (const [upper, lower] of [[-23, -66], [20, 61]]) {
      const top = upper + lead;
      strokePath(c, '#192428', 5, [top,-192, lower,-10]);
      strokePath(c, '#9c967c', 1.7, [top-.6,-192, lower-.6,-10]);
      for (let dy = 7; dy < 176; dy += 7) {
        const cableX = top + (lower - top) * dy / 182;
        strokePath(c, '#6a756d', 1.1, [cableX-1,-191+dy, cableX+1,-193+dy]);
      }
      strokePath(c, '#405053', 5, [lower,-20, lower,-9]);
    }
    this.part(c, TROLLEY_ART[Math.round(Math.abs(travel) / 1.6) % 6], -48 + lead, -233);
    this.part(c, MACHINE_ART.basketRear, -79, -75);
  }

  press(c, m, bottom, shoeOnly) {
    const sx = m.width / 242, sy = 54 / 170;
    c.translate(m.x, FLOOR_Y); c.scale(sx, sy); c.translate(-351, -304);
    const workingEdge = 304 + (bottom - FLOOR_Y) / sy;
    if (shoeOnly) {
      this.part(c, MACHINE_ART.shoe, 220, workingEdge - 55);
      return;
    }
    // Rear columns, telescoping rods and lamp occupy the back lane. The shoe
    // passes in front of struck enemies; the crawling player's silhouette stays clear.
    this.part(c, MACHINE_ART.frame, 175, 0);
    c.fillStyle = 'rgba(104,83,54,.38)'; c.fillRect(226, 306, 249, 5);
    for (let mark = 227; mark < 471; mark += 23) {
      silhouette(c, '#a8814c', [mark,306,mark+8,306,mark+14,311,mark+6,311]);
    }
    for (const piston of [265, 430]) {
      this.part(c, MACHINE_ART.ram, piston-1, 89, 20, Math.max(8, workingEdge - 46 - 89));
      c.fillStyle = '#555b53'; c.fillRect(piston-3, workingEdge-54, 23, 4);
      c.fillStyle = '#aca188'; c.fillRect(piston-2, workingEdge-52, 20, 1.2);
    }
    this.part(c, MACHINE_ART.cylinders, 250, 61);
    this.part(c, MACHINE_ART.lampOff, 315, 0);
    const t = m.tick % m.period;
    let light = 0;
    if (m.phase === 'warning') light = .33 + .67 * (.5 + .5 * Math.sin((t - 34) * .48));
    if (m.phase === 'down' || m.phase === 'hold') light = .76;
    if (m.phase === 'up') light = .76 * Math.max(0, 1 - (t - 116) / 15);
    if (light > 0) {
      c.globalAlpha *= light;
      this.part(c, MACHINE_ART.lampOn, 315, 0);
    }
  }

  draw(c, m, blend, front = false) {
    if (front && m.kind === 'cart') return;
    const x = m.prevX + (m.x - m.prevX) * blend;
    c.save();
    c.imageSmoothingEnabled = true;
    if (m.kind === 'cart') this.cart(c, m, x);
    if (m.kind === 'basket') this.basket(c, m, x, front);
    if (m.kind === 'press') this.press(c, m, m.prevBottom + (m.bottom - m.prevBottom) * blend, front);
    c.restore();
  }
}
