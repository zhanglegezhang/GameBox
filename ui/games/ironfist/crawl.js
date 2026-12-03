'use strict';

// All four gaits share ground contacts. The torso and axe grip follow the painted landmarks.
const CRAWL_TILE = { width: 456, height: 120, density: 6, columns: 7, rows: 4, upperStride: 160 };
const CRAWL_BANK_HEIGHT = CRAWL_TILE.height * CRAWL_TILE.rows;
const CRAWL_FRAME_DISTANCE = 1.28; // World distance between consecutive painted footprints.
const CRAWL_FRAMES = Array.from({ length: CRAWL_TILE.columns * CRAWL_TILE.rows }, (_, i) => {
  const beat = 4 * Math.PI * i / (CRAWL_TILE.columns * CRAWL_TILE.rows);
  const hipX = 2.35 - .88 * Math.sin(beat - .97);
  const hipY = -4.18 + .21 * Math.sin(beat - .66);
  const shoulderX = 13 - 1.30 * Math.sin(beat + .07);
  const shoulderY = -5.15 + .34 * Math.cos(beat - .05);
  return {
    index: i,
    x: i % CRAWL_TILE.columns * CRAWL_TILE.width,
    y: Math.floor(i / CRAWL_TILE.columns) * CRAWL_TILE.height,
    hipX, hipY,
    axeX: 10.45 - 1.30 * Math.sin(beat + .07) + .18 * Math.cos(beat - .62),
    axeY: -6.07 + .19 * Math.cos(beat - .48),
    axeAngle: Math.PI - .076 + .009 * Math.sin(beat - .35),
    pitch: Math.atan2(shoulderY - hipY, shoulderX - hipX) - Math.atan2(-.97, 10.65)
  };
});

const CRAWL_WAIST = {
  crawl: [-12, 35], gunLowFire: [-6, 22], gunLowReload: [-5, 22],
  axeProne: [0, 25], axeLow: [-12, 20], staffLow: [3, 19]
};

function crawlFrame(travel) {
  const count = CRAWL_FRAMES.length;
  const tick = Math.round(travel / CRAWL_FRAME_DISTANCE);
  return CRAWL_FRAMES[(tick % count + count) % count];
}

const CRAWL_ACTION_UPPERS = ['gunLowFire', 'gunLowReload', 'axeProne', 'axeLow'];

function drawCrawlTile(c, sheet, frame, bank) {
  const {width, height, density} = CRAWL_TILE;
  c.drawImage(sheet, frame.x, frame.y + bank * CRAWL_BANK_HEIGHT, width, height,
    -37, -19, width / density, height / density);
}

class CrawlArtwork {
  constructor() {
    this.sheet = new Image();
    this.equipment = new Image();
    this.legs = new Image();
    this.reload = [new Image(), new Image()];
    this.axeReturn = [new Image(), new Image()];
  }

  drawReload(c, frame, age) {
    const step = age - 1;
    if (step <= 0 || step >= 45) {
      drawCrawlTile(c, this.equipment, frame, 0);
      return;
    }
    // Shoulder lift repeats with either knee. The near and far legs need the full 28-step gait.
    const row = step - 1;
    const page = this.reload[Math.floor(row / 22)];
    drawCrawlTile(c, this.legs, frame, 0);
    c.drawImage(page, (frame.index % 14) * 176, (row % 22) * 104, 176, 104, -13, -25, 44, 26);
    drawCrawlTile(c, this.legs, frame, 1);
  }

  drawAxeReturn(c, frame, age) {
    const step = Math.floor(age - LOW_AXE_RETURN_AGE);
    const page = this.axeReturn[Math.floor(step / 10)];
    const column = frame.index % CRAWL_TILE.columns;
    const row = (step % 10) * CRAWL_TILE.rows + Math.floor(frame.index / CRAWL_TILE.columns);
    // Both pieces meet at x = -17. The right piece includes the hip, moving hand and axe.
    c.drawImage(this.sheet, frame.x, frame.y + CRAWL_BANK_HEIGHT, 120, 120, -37, -19, 20, 20);
    c.drawImage(page, column * 292, row * 84, 292, 84, -17, -20, 73, 21);
  }

  draw(c, player, name, rig, props) {
    const frame = crawlFrame(player.crawlTravel);
    if (name === 'gunLowReload') {
      this.drawReload(c, frame, player.action.age);
      return true;
    }
    const axeAge = player.action?.move === 'axeLow' ? player.action.age : player.axeRecoveryAge;
    if (axeAge >= LOW_AXE_RETURN_AGE && axeAge < LOW_AXE_CARRY_AGE) {
      this.drawAxeReturn(c, frame, axeAge);
      return true;
    }
    if (name === 'crawl' || name === 'gunProne') {
      drawCrawlTile(c, name === 'crawl' ? this.sheet : this.equipment, frame, 0);
      return true;
    }
    if (name === 'axeCarry') {
      if (player.action?.move === 'axeLow' && lowAxeExtension(player.action) > 0) {
        // The hand and face occlude the turning axe on its way out and back.
        drawCrawlTile(c, this.equipment, frame, 2);
        drawHandWeapon(c, props, rig);
        drawCrawlTile(c, this.equipment, frame, 3);
      } else {
        drawCrawlTile(c, this.equipment, frame, 1);
      }
      return true;
    }

    // All weapon actions keep the pelvis and boots from the same movement frame.
    const upper = CRAWL_ACTION_UPPERS.indexOf(name);
    const staffPhase = name === 'staffCarry' ? 0 : THRUST_POSES.staffLow.indexOf(name);
    if (upper < 0 && staffPhase < 0) return false;
    drawCrawlTile(c, this.sheet, frame, 1);
    if (upper >= 0) {
      const [, , fullWidth, h, pivot] = ARSENAL_POSES[name];
      const [waist] = CRAWL_WAIST[name];
      const w = fullWidth - pivot - waist;
      const unit = FIGHTER_SCALE * (POSE_SIZE[name] || 1) / ART_PIXELS;
      const drawUpper = () => c.drawImage(this.equipment, upper * CRAWL_TILE.upperStride, 4 * CRAWL_BANK_HEIGHT,
        w, h, waist * unit, -h * unit, w * unit, h * unit);
      if (rig) drawArmedFighter(c, this.equipment, props, player, name, rig, drawUpper);
      else drawUpper();
      return true;
    }
    const phases = THRUST_POSES.staffLow;
    const pose = phases[staffPhase];
    const [, , fullWidth, h, pivot] = STAFF_MOTION[pose].frame;
    const [waist, hipHeight] = CRAWL_WAIST.staffLow;
    const w = fullWidth - pivot - waist;
    const unit = FIGHTER_SCALE / ART_PIXELS;
    const hipX = (waist + 10) * unit, hipY = -hipHeight * unit;
    // The resting torso follows the painted pelvis. At full reach it meets the weapon hitbox.
    const sway = 1 - staffPhase / (phases.length - 1);
    c.translate(hipX + (frame.hipX - hipX) * sway, hipY + (frame.hipY - hipY) * sway);
    c.rotate(frame.pitch * sway);
    c.translate(-hipX, -hipY);
    const drawUpper = () => c.drawImage(this.sheet, staffPhase * CRAWL_TILE.upperStride, 2 * CRAWL_BANK_HEIGHT,
      w, h, waist * unit, -h * unit, w * unit, h * unit);
    drawArmedFighter(c, this.sheet, props, player, pose, rig, drawUpper);
    return true;
  }
}
