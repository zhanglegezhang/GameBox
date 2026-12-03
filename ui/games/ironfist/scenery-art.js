'use strict';

const DISTRICT_ART = {
  street:   { band:0, plateHeight:213, pitTile:0 },
  workshop: { band:1, plateHeight:188, clerestory:182, pitTile:1 },
  boiler:   { band:2, plateHeight:188, clerestory:132, pitTile:2 },
  canal:    { band:0, plateHeight:226, plate:'district-canal.webp' },
  transfer: { band:1, plateHeight:222, plate:'district-transfer.webp', pitTile:3 },
  control:  { band:2, plateHeight:222, plate:'district-control.webp', pitTile:4 }
};

// Each horizontal band carries the same industrial fittings in the materials of one stage.
const SCENERY_TILES = {
  deck: [0, 0, 320, 168], freight: [0, 172, 320, 136], bridge: [0, 320, 320, 112],
  duct: [324, 0, 240, 504], box: [574, 0, 98, 86], damagedBox: [676, 0, 98, 86],
  closedGate: [576, 99, 156, 302], openGate: [738, 99, 156, 302],
  bank: [907, 0, 100, 170],
  water: [903, 224, 300, 95]
};
const PIT_ART = {
  spikes: [2,2,456,110], slag: [2,116,456,122], roller: [2,242,260,260]
};

class SceneryArt {
  constructor() {
    this.image = new Image();
    this.expansion = new Image();
    this.traps = new Image();
    this.pitInteriors = new Image();
  }

  stamp(c, run, tile, x, y, w, h) {
    const [sx, sy, sw, sh] = SCENERY_TILES[tile];
    const {band, plate} = DISTRICT_ART[run.zone.theme];
    c.drawImage(plate ? this.expansion : this.image, sx, sy + band * (plate ? 512 : 1024), sw, sh, x, y, w, h);
  }

  deck(c, run, left, right, camera, zoom) {
    const start = Math.max(left, Math.floor(camera) - 3);
    const end = Math.min(right, Math.ceil(camera) + CAMERA_WIDTH + 3);
    if (start >= end) return;
    const depth = (FIST_HEIGHT - FLOOR_Y) / zoom + 1;
    c.save();
    c.beginPath();
    c.rect(start, FLOOR_Y, end - start, depth);
    c.clip();
    for (let x = Math.floor(start / 96) * 96; x < end; x += 96) {
      this.stamp(c, run, 'deck', x, FLOOR_Y, 96, depth);
    }
    c.restore();
  }

  gap(c, run, left, right) {
    const trap = run.zone.traps?.find(pit => pit.left === left);
    if (trap) this.pit(c,run,trap);
    else if (run.zone.theme === 'canal') this.water(c,run,left,right,FLOOR_Y+23,false);
    else this.dryPit(c,run,left,right);
    const span = 23;
    // The top lip ends on the collision edge. Only broken rebar extends into the shaft.
    const inset = span * .66;
    this.stamp(c, run, 'bank', left - inset, FLOOR_Y, span, 45);
    c.save(); c.translate(right + inset, 0); c.scale(-1, 1);
    this.stamp(c, run, 'bank', 0, FLOOR_Y, span, 45);
    c.restore();
    if (trap) this.pitEdges(c,left,right);
  }

  dryPit(c, run, left, right) {
    const {pitTile} = DISTRICT_ART[run.zone.theme];
    const size = 512;
    // Sample inside each tile so filtering cannot pick up an adjacent pit.
    const x = pitTile % 3 * size + 2;
    const y = Math.floor(pitTile / 3) * size + 2;
    c.save();
    c.imageSmoothingEnabled = true;
    c.drawImage(this.pitInteriors,x,y,size-4,size-4,left,FLOOR_Y,right-left,58);
    c.restore();
  }

  water(c, run, left, right, y, rapid) {
    const span = rapid ? 74 : 133;
    const shift = (run.frame*(rapid ? 1.14 : -.36)) % span;
    c.save();
    c.beginPath();
    c.rect(left,y,right-left,72);
    c.clip();
    for (let x=left+shift-span; x<right; x+=span) this.stamp(c,run,'water',x,y,span,42);
    if (rapid) {
      for (let i=0; i<9; i++) {
        const x=left+(i*21+run.frame*1.65)%(right-left);
        pixelRect(c,i%3===0?'#8bc6ca':'#4c8c9b',x,y+3+i%4*5,4+(i*3)%9,1);
      }
    }
    c.restore();
    pixelRect(c,rapid?'#588c99':'rgba(124,181,182,.42)',left,y,right-left,1);
  }

  pit(c, run, trap) {
    const {left,right,kind,depth} = trap;
    const width = right-left, y = FLOOR_Y+depth, frame = run.frame;
    c.save();
    c.beginPath();
    c.rect(left,FLOOR_Y,width,FIST_HEIGHT);
    c.clip();
    c.imageSmoothingEnabled = true;
    const shaft = c.createLinearGradient(0,FLOOR_Y,0,FLOOR_Y+58);
    shaft.addColorStop(0,'#202733');
    shaft.addColorStop(.42,'#121922');
    shaft.addColorStop(1,'#101216');
    c.fillStyle=shaft;
    c.fillRect(left,FLOOR_Y,width,68);
    if (kind === 'current') {
      this.water(c,run,left,right,y,true);
    } else if (kind === 'spikes') {
      c.drawImage(this.traps,...PIT_ART.spikes,left+.4,y,width-.8,33);
      pixelRect(c,'#3e3430',left,y+32,width,4);
      pixelRect(c,'#786459',left,y+33,width,1);
    } else if (kind === 'slag') {
      const glow = c.createLinearGradient(0,y-17,0,y+6);
      glow.addColorStop(0,'rgba(104,36,14,0)');
      glow.addColorStop(1,'rgba(253,107,32,.53)');
      c.fillStyle = glow;
      c.fillRect(left,y-17,width,24);
      const span=181, phase=(frame*.78)%(2*span);
      for (let i=0; i<3; i++) {
        const x=left+phase+(i-2)*span;
        c.save();
        c.translate(i%2===0?x:x+span,0);
        c.scale(i%2===0?1:-1,1);
        c.drawImage(this.traps,...PIT_ART.slag,0,y-1,span,43);
        c.restore();
      }
      for (let i=0; i<5; i++) {
        const lift=(frame*.48+i*8)%24, x=left+5+(i*27)%(width-10)+Math.sin(frame*.1+i)*2;
        c.globalAlpha=.76*(1-lift/24);
        strokePath(c,i%2?'#ffc16a':'#ff7135',1,[x,y-lift+2,x+1.4,y-lift]);
      }
      c.globalAlpha=1;
      for (let i=0; i<3; i++) {
        const crest=frame*.15+i*1.6, x=left+11+i*19;
        strokePath(c,'rgba(221,122,72,.22)',1,[x,y-4,x+Math.sin(crest)*3,y-10,
          x+Math.sin(crest+2)*3,y-15,x+Math.sin(crest+3)*3,y-20]);
      }
    } else {
      const x=rollerCenter(trap,frame), r=trap.radius;
      pixelRect(c,'#3b4142',left,y-11,width,5);
      pixelRect(c,'#786a57',left,y-11,width,1);
      this.drawRoller(c,trap,frame);
      const spark=(frame%17)/17;
      c.globalAlpha=1-spark;
      for (let i=0; i<4; i++) {
        const dx=(8+i*2.4)*spark, dy=Math.sin(spark*Math.PI)*(4+i*2);
        strokePath(c,i%2?'#ffd294':'#f4904c',1,[x+r*.5+dx,y-r*.7-dy,x+r*.5+dx+3,y-r*.7-dy-2]);
      }
    }
    c.restore();
  }

  drawRoller(c,trap,frame) {
    const r=trap.radius;
    c.save();
    c.translate(rollerCenter(trap,frame),FLOOR_Y+trap.depth);
    c.rotate(frame*.12);
    c.drawImage(this.traps,...PIT_ART.roller,-r,-r,r*2,r*2);
    c.restore();
  }

  pitFront(c,run,trap) {
    if (trap.kind!=='spikes' && trap.kind!=='roller') return;
    const width=trap.right-trap.left;
    c.save();
    c.beginPath();
    c.rect(trap.left,FLOOR_Y,width,70);
    c.clip();
    c.imageSmoothingEnabled=true;
    if (trap.kind==='spikes') {
      c.drawImage(this.traps,...PIT_ART.spikes,trap.left+.4,FLOOR_Y+trap.depth,width-.8,33);
    } else this.drawRoller(c,trap,run.frame);
    c.restore();
  }

  pitEdges(c, left, right) {
    for (const x of [left-20,right]) {
      pixelRect(c,'#373a38',x,FLOOR_Y+.5,20,5);
      for (let i=0; i<4; i++) {
        const a=x+i*5;
        silhouette(c,'#d2a15f',[a,FLOOR_Y+1,a+2,FLOOR_Y+1,a+5,FLOOR_Y+5,a+3,FLOOR_Y+5]);
      }
      pixelRect(c,'#cdb489',x,FLOOR_Y,20,1);
    }
  }

  platform(c, run, platform) {
    const {left, right, y, kind} = platform;
    if (platform.supportY !== undefined) this.rackFrame(c, platform);
    const bridge = kind === 'bridge';
    const bays = Math.max(1, Math.round((right - left) / (bridge ? 83 : 74)));
    const width = (right - left) / bays;
    const height = bridge ? 30 : FLOOR_Y - y;
    const top = bridge ? y - height * 43 / 112 : y;
    for (let i = 0; i < bays; i++) {
      this.stamp(c, run, bridge ? 'bridge' : 'freight', left + i * width, top, width, height);
    }
  }

  rackFrame(c, { left, right, y, supportY }) {
    const bays = Math.max(1, Math.round((right - left) / 69));
    const spacing = (right - left - 6) / bays;
    c.save();
    c.strokeStyle = '#373f40';
    c.lineWidth = 2;
    c.beginPath();
    for (let i = 0; i < bays; i++) {
      const west = left + 3 + i * spacing, east = west + spacing;
      c.moveTo(i % 2 ? east : west, y + 7);
      c.lineTo(i % 2 ? west : east, supportY - 2);
    }
    c.stroke();
    for (let i = 0; i <= bays; i++) {
      const x = Math.round(left + 3 + i * spacing), top = y + 5;
      c.fillStyle = '#283132'; c.fillRect(x - 2, top, 4, supportY - top);
      c.fillStyle = '#595b52'; c.fillRect(x - 2, top, 1, supportY - top);
      c.fillStyle = '#393e3b'; c.fillRect(x - 4, supportY - 3, 8, 3);
      c.fillStyle = '#817766'; c.fillRect(x - 2, top + 3, 1, 1);
      c.fillRect(x - 2, supportY - 3, 1, 1);
    }
    c.restore();
  }

  duct(c, run, duct) {
    this.stamp(c, run, 'duct', duct.left, 0, duct.right - duct.left, duct.bottom);
  }

  box(c, run, box) {
    this.stamp(c, run, box.hp < 15 ? 'damagedBox' : 'box', box.x - 13, box.y - 24, 26, 24);
  }

  gate(c, run) {
    this.stamp(c, run, run.gateLocked() ? 'closedGate' : 'openGate', run.zone.width - 63, FLOOR_Y - 91, 48, 91);
  }
}
