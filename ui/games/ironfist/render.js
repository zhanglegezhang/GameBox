'use strict';

// One atlas pixel matches one pixel in the approved 1344 × 756 game preview.
const BLUEPRINT_UNIT = CAMERA_WIDTH / (FIST_WIDTH * 3);
const BLUEPRINT_TILE = { staff:0, gun:1, axe:2, glove:3, bread:4 };
const BLUEPRINT_WIDTH = 128, BLUEPRINT_HEIGHT = 80, BLUEPRINT_PIVOT_Y = 32;
// The detachable pointer starts just below the plate. Packed markers still point to the item's world position.
const BLUEPRINT_POINTER_Y = 61;

function drawPickups(c, run, atlas) {
  const rows = new Map();
  let focus = null;
  for (const item of run.items) {
    if (!Object.hasOwn(BLUEPRINT_TILE,item.kind) || item.taken ||
        item.x < run.camera-18 || item.x > run.camera+CAMERA_WIDTH+18) continue;
    if (!rows.has(item.y)) rows.set(item.y, []);
    rows.get(item.y).push(item);
    if (run.touchingItem(item,54) && (!focus || Math.abs(item.x-run.player.x)<Math.abs(focus.x-run.player.x))) focus=item;
  }
  c.save();
  const unit=BLUEPRINT_UNIT, halfWidth=BLUEPRINT_WIDTH*unit/2;
  c.font='650 '+(21*unit)+'px "Microsoft YaHei",sans-serif';
  c.textBaseline='middle'; c.textAlign='left';
  for (const [support, items] of rows) {
    const y=Math.max(43,Math.round(support-STANDING-25+Math.sin(run.frame / 8)));
    const left=run.camera+2;
    const right=run.camera+CAMERA_WIDTH-2;
    let cursor=left;
    const cells=[];
    items.sort((a,b) => a.x-b.x);
    for (const item of items) {
      const label=item===focus
        ? emptyPistol(item.weapon) ? '空手枪' : EQUIPMENT[item.kind]?.name || (item.kind==='bread'?'面包':'强化拳套')
        : '';
      const labelWidth=label ? c.measureText(label).width+22*unit : 0;
      const width=halfWidth*2+(label ? 4*unit+labelWidth : 0);
      const x=Math.max(cursor,item.x-halfWidth);
      cells.push({item,x,width,label,labelWidth});
      cursor=x+width+3;
    }
    // Reserve room for the name within its own cell, even when several drops share a spot.
    cursor=right;
    for (let i=cells.length-1;i>=0;i--) {
      const cell=cells[i];
      cell.x=Math.min(cell.x,cursor-cell.width);
      cursor=cell.x-3;
    }
    for (const cell of cells) {
      const anchor=cell.item.x, center=cell.x+halfWidth;
      const pointerY=y+(BLUEPRINT_POINTER_Y-BLUEPRINT_PIVOT_Y)*unit;
      const pointerHeight=BLUEPRINT_HEIGHT-BLUEPRINT_POINTER_Y;
      if (Math.abs(center-anchor)>1) {
        c.strokeStyle=EQUIPMENT[cell.item.kind]?'#83d3e8':'#8ee0cf';
        c.lineWidth=1.5*unit;
        c.beginPath();
        c.moveTo(center,pointerY); c.lineTo(anchor,pointerY); c.stroke();
      }
      c.drawImage(atlas,BLUEPRINT_TILE[cell.item.kind]*BLUEPRINT_WIDTH,BLUEPRINT_POINTER_Y,BLUEPRINT_WIDTH,pointerHeight,
        anchor-halfWidth,pointerY,BLUEPRINT_WIDTH*unit,pointerHeight*unit);
    }
    for (const cell of cells) {
      c.drawImage(atlas,BLUEPRINT_TILE[cell.item.kind]*BLUEPRINT_WIDTH,0,BLUEPRINT_WIDTH,BLUEPRINT_POINTER_Y,
        cell.x,y-BLUEPRINT_PIVOT_Y*unit,BLUEPRINT_WIDTH*unit,BLUEPRINT_POINTER_Y*unit);
      if (!cell.label) continue;
      const labelX=cell.x+halfWidth+68*unit;
      c.fillStyle='#112736'; c.fillRect(labelX,y-16*unit,cell.labelWidth,32*unit);
      c.fillStyle='#73d6df'; c.fillRect(labelX,y-16*unit,3*unit,32*unit);
      c.fillStyle='#fff3db'; c.fillText(cell.label,labelX+11*unit,y+unit);
    }
  }
  c.restore();
}

function drawGateKey(c,x,y) {
  pixelRect(c,'#3d2c35',x-8,y-6,10,10);
  pixelRect(c,'#3d2c35',x+1,y-2,9,5);
  pixelRect(c,'#edb55c',x-7,y-5,8,8);
  pixelRect(c,'#ffe3a0',x-6,y-5,7,2);
  pixelRect(c,'#3d2c35',x-5,y-2,3,3);
  pixelRect(c,'#e9a34f',x+1,y-1,9,3);
  for (const tooth of [4,8]) pixelRect(c,'#e9a34f',x+tooth,y+2,2,2);
}

function drawEncounterTerrain(c,run,visible,scenery) {
  const {maintenance:door,looseDeck:deck,oil,floats,steam} = run.encounters;
  if (door && visible(door.left,door.right)) {
    const x = door.left+5, width = door.right-door.left-10, top = door.y-31;
    pixelRect(c,'#292931',x,top,width,31);
    pixelRect(c,'#67615d',x-2,top-3,width+4,4);
    pixelRect(c,'#73665c',x-2,top,3,31);
    pixelRect(c,'#73665c',x+width-1,top,3,31);
    if (door.phase === 'open') {
      pixelRect(c,'#49342b',x+4,top+5,width-8,26);
      pixelRect(c,'#d7b876',x+6,top+2,8,3);
    } else {
      scenery.rackFrame(c,door);
      for (let y=top+3;y<door.y;y+=5) pixelRect(c,'#55443f',x+2,y,width-4,3);
      pixelRect(c,'#a45d4b',x+6,top+2,8,3);
    }
  }
  if (oil && visible(oil.left,oil.right)) {
    const l = oil.left, r = oil.right, y = FLOOR_Y;
    silhouette(c,'#242735',[l,y+1,l+19,y-1,l+50,y-3,r-35,y-3,r,y+1,r-17,y+5,l+36,y+5]);
    for (let x=l+15;x<r-10;x+=21) {
      pixelRect(c,'#526072',x,y+1,11,1);
      pixelRect(c,'#9a846d',x+5,y+3,4,1);
    }
  }
  if (deck && deck.phase !== 'down' && visible(deck.left,deck.right)) {
    const color = deck.phase === 'warning' && (deck.age%6 < 3) ? '#ffd082' : '#3e3532';
    for (const x of [deck.left+2,deck.right-3]) {
      strokePath(c,color,1.4,[x-3,deck.y-2,x+1,deck.y+1,x-1,deck.y+3,x+3,deck.y+6]);
    }
    if (deck.phase === 'warning') {
      const x = deck.left+6+(deck.age*7)%(deck.right-deck.left-10);
      pixelRect(c,'#cfad81',x,deck.y+5+deck.age*.7,3,2);
    }
  }
  for (const box of floats) {
    if (!visible(box.x)) continue;
    const x = box.x-box.width/2, y = box.y, w = box.width;
    pixelRect(c,'#302a30',x,y+1,w,15);
    pixelRect(c,'#987455',x+2,y,w-4,3);
    pixelRect(c,'#654b3b',x+2,y+4,w-4,10);
    pixelRect(c,'#a5835b',x+2,y+8,w-4,1);
    strokePath(c,'#ba9267',2,[x+6,y+13,x+w-6,y+4]);
    if (box.released && box.x > 1050) {
      pixelRect(c,'#729c9a',x-5,y+14,w+10,2);
      pixelRect(c,'#56757f',x+6,y+18,w-10,1);
    } else if (!box.released) {
      strokePath(c,'#d5aa69',1.5,[x+9,y+4,x+6,y+15,x+1,y+15]);
    }
  }
  if (steam && visible(steam.start) && steam.phase !== 'done') {
    const x = steam.start+8;
    pixelRect(c,'#382c30',x-5,FLOOR_Y-22,12,20);
    pixelRect(c,steam.phase === 'warning' && steam.age%19 < 9 ? '#ff9674':'#864b43',x-3,FLOOR_Y-22,8,4);
    for (let i=0;i<3;i++) pixelRect(c,'#91796a',x-3,FLOOR_Y-15+4*i,8,1);
  }
  const guard = run.encounters.emptyGun && run.encounters.foe('gunGuard');
  if (guard?.hp > 0 && guard.shieldX != null && visible(guard.shieldX)) {
    const x=guard.shieldX, y=FLOOR_Y;
    silhouette(c,'#2a2c33',[x-9,y-12,x+3,y-15,x+9,y-3,x-4,y+1]);
    strokePath(c,'#a18b71',2,[x-7,y-11,x+2,y-13,x+6,y-5,x-4,y-2]);
  }
}

function drawEncounterSteam(c,run,visible) {
  const s = run.encounters.steam;
  if (s?.phase !== 'steam' || !visible(s.start,s.front)) return;
  const left = Math.max(s.start,s.front-45), width = s.front-left;
  if (width <= 0) return;
  c.save();
  c.beginPath();
  c.rect(left,s.shelf.y+13,width,FLOOR_Y-s.shelf.y-10);
  c.clip();
  const fade = Math.min(1,(103-s.age)/16);
  c.globalAlpha = .46*fade;
  for (let i=0;i<7;i++) {
    const shift = Math.sin((run.frame+i*7)*.19)*3;
    const y = FLOOR_Y-3-i*4+shift;
    const mist = c.createLinearGradient(left,y,s.front,y);
    mist.addColorStop(0,'#ecdac900');
    mist.addColorStop(.28,i%2 ? '#e5b8a0cd' : '#fff0d5a8');
    mist.addColorStop(.67,'#fff0d58c');
    mist.addColorStop(1,'#fff0d500');
    c.fillStyle = mist;
    c.beginPath();
    c.ellipse(left+width/2+shift,y,width/2+2,6+Math.abs(shift),.1,0,Math.PI*2);
    c.fill();
  }
  c.restore();
}

function impact(c, fx) {
  const age = 1-fx.life/fx.total;
  const x=fx.x,y=fx.y;
  if (PIT_TRAPS[fx.kind]) {
    const water = fx.kind === 'current';
    const colors = water ? ['#bce6dc','#5cacc3'] :
      fx.kind === 'spikes' ? ['#d9d5bd','#8d938e'] : ['#ffe0a3','#e8834a'];
    c.save();
    c.globalAlpha = (1-age)**1.35;
    if (water) {
      c.strokeStyle=colors[1]; c.lineWidth=1.4;
      c.beginPath(); c.ellipse(x+age*8,y,3+20*age,1+4*age,0,0,2*Math.PI); c.stroke();
    }
    for (let i=0; i<13; i++) {
      const dx=(i-6)*(1+age*3)+(water?age*15:fx.face*age*5);
      const dy=Math.sin(Math.PI*age**.63)*(7+i*7%23);
      if (water) pixelRect(c,colors[i%2],x+dx,y-dy,2+(i%2),2);
      else strokePath(c,colors[i%2],1,[x+dx*.9,y-dy*.85,x+dx,y-dy-2]);
    }
    c.restore();
    return;
  }
  if (fx.kind === 'staffImpact') {
    c.save();
    c.translate(x,y); c.scale(fx.face,1);
    c.globalAlpha = Math.min(1,fx.life/5);
    const wave = 2 + age*(SLAM_REACH+FOOT_SHOCK);
    c.strokeStyle = '#f7bd73'; c.lineWidth = 1.1;
    c.beginPath(); c.ellipse(-wave/2,0,wave/2,1+age*2.5,0,0,Math.PI*2); c.stroke();
    for (let i=0; i<7; i++) {
      const spread=(i-3)*(1+age*2.5);
      const lift=Math.sin((.15+age*.85)*Math.PI)*(5+(i*7)%11);
      pixelRect(c,i%2?'#e5a66c':'#f9ce8e',spread,-lift,1.6,2);
    }
    c.restore();
    return;
  }
  const heavy = fx.kind==='smash' || fx.kind==='quake';
  if (['land','fall','debris'].includes(fx.kind)) {
    for(let i=0;i<7;i++){
      const dx=(i-3)*(2+age*4);
      const dy=Math.sin(age*Math.PI)*(3+i%3*3);
      pixelRect(c,fx.kind==='debris'?'#ca9565':'#9c988d',x+dx,y-dy,3,2);
    }
    return;
  }
  const palette = fx.kind==='block'?['#6bbcc3','#ddfff0']:
    fx.kind==='hurt'?['#e95649','#ffac75']:['#f59449','#fff1b3'];
  const radius = (heavy?23:15)*(0.32+age);
  c.save(); c.globalAlpha = Math.min(1,fx.life/4);
  for(let i=0;i<8;i++){
    const angle = i*Math.PI/4 + (heavy?0.23:0);
    const dx=Math.cos(angle),dy=Math.sin(angle);
    strokePath(c,palette[i%2],i%2?1:2,[x+dx*radius*.46,y+dy*radius*.46,x+dx*radius,y+dy*radius]);
  }
  if(age<0.5) silhouette(c,'#fff7cc',[x,y-6,x+2,y-2,x+7,y,x+2,y+2,x,y+7,x-2,y+2,x-7,y,x-2,y-2]);
  c.restore();
}

const RIM_DIRECTIONS = [
  [1,0], [Math.SQRT1_2,Math.SQRT1_2], [0,1], [-Math.SQRT1_2,Math.SQRT1_2],
  [-1,0], [-Math.SQRT1_2,-Math.SQRT1_2], [0,-1], [Math.SQRT1_2,-Math.SQRT1_2]
];
const PLAYER_RIM = { radius: 1, tint: 'rgba(255,235,200,.92)', side: 92, above: 68, below: 20 };
const ENEMY_RIM = { radius: 1.65, tint: 'rgba(202,218,229,.60)', side: 43, above: 61, below: 9 };
const FOREMAN_RIM = { ...ENEMY_RIM, side: 64, above: 78, below: 12 };

function drawAirJumpCue(c, player, frame) {
  const age = (frame - player.airJumpFrame) / 9;
  const spread = 4 + 7 * age;
  const drop = 2 + 9 * age;
  c.save();
  c.translate(player.airJumpX,player.airJumpY);
  c.globalAlpha *= .64 * Math.max(0,1-age);
  strokePath(c,'#ddd5bb',1,[-spread-2,drop-2,-spread+1,drop]);
  strokePath(c,'#ddd5bb',1,[spread-1,drop+1,spread+2,drop-2]);
  c.restore();
}

class IronFistRenderer {
  constructor(canvas) {
    // Retain the clustered background pixels while giving illustrated faces and hands their own detail.
    canvas.width = FIST_WIDTH * 3;
    canvas.height = FIST_HEIGHT * 3;
    this.c=canvas.getContext('2d',{ alpha:false });
    // Share two transparent surfaces across all fighters, at the game's backing-pixel scale.
    this.fighterLayer = canvas.ownerDocument.createElement('canvas').getContext('2d');
    this.rimLayer = canvas.ownerDocument.createElement('canvas').getContext('2d');
    this.sprites = new FighterSprites();
    this.pickupBlueprints = new Image();
    this.plate = new Image();
    this.panoramas = Object.fromEntries(Object.keys(DISTRICT_ART)
      .filter(theme => DISTRICT_ART[theme].plate).map(theme => [theme, new Image()]));
    this.scenery = new SceneryArt();
    this.obstacles = new ObstacleArt();
    this.previousPositions = new WeakMap();
    this.loading = null;
    this.load();
  }

  load() {
    if (!this.loading) {
      this.sprites.image.src = 'fighters.webp';
      this.sprites.overseer.src = 'overseer.webp';
      this.sprites.pitHero.src = 'pit-hero.webp';
      this.sprites.arsenal.src = 'arsenal.webp';
      this.pickupBlueprints.src = 'pickup-blueprints.webp';
      this.sprites.staff.src = 'staff.webp';
      this.sprites.selectedStaff.src = 'staff-selected.webp';
      this.sprites.axeChop.src = 'axe-chop.webp';
      this.sprites.axeCarry.src = 'axe-carry.webp';
      this.sprites.crawl.sheet.src = 'crawl.webp';
      this.sprites.crawl.equipment.src = 'crawl-equipment.webp';
      this.sprites.crawl.legs.src = 'crawl-gait-legs.webp';
      this.sprites.crawl.reload.forEach((image, i) => { image.src = 'crawl-reload-' + i + '.webp'; });
      this.sprites.crawl.axeReturn.forEach((image, i) => { image.src = 'crawl-axe-return-' + i + '.webp'; });
      for (const [kind, image] of Object.entries(this.sprites.falls)) image.src = 'fall-' + kind + '.webp';
      this.sprites.fragments.src = 'fall-fragments.webp';
      this.plate.src = 'district.webp';
      for (const [theme, image] of Object.entries(this.panoramas)) image.src = DISTRICT_ART[theme].plate;
      this.scenery.image.src = 'scenery.webp';
      this.scenery.expansion.src = 'scenery-expansion.webp';
      this.scenery.traps.src = 'pit-traps.webp';
      this.scenery.pitInteriors.src = 'pit-interiors.webp';
      this.obstacles.image.src = 'obstacles.webp';
      const images = [this.pickupBlueprints, this.sprites.image, this.sprites.arsenal, this.sprites.staff, this.sprites.selectedStaff, this.sprites.axeChop,
        this.sprites.axeCarry, this.sprites.crawl.sheet, this.sprites.crawl.equipment,
        this.sprites.crawl.legs, ...this.sprites.crawl.reload, ...this.sprites.crawl.axeReturn, ...Object.values(this.sprites.falls), this.plate,
        ...Object.values(this.panoramas), this.scenery.image, this.scenery.expansion, this.scenery.traps,
        this.scenery.pitInteriors, this.obstacles.image,
        this.sprites.fragments, this.sprites.overseer, this.sprites.pitHero];
      this.loading = Promise.all(images.map(image => image.decode()))
        .then(() => true).catch(() => { this.loading = null; return false; });
    }
    return this.loading;
  }

  rememberPositions(run) {
    this.previousCamera = run.camera;
    this.previousZone = run.zone;
    for (const body of [run.player, ...run.enemies, ...run.shots]) {
      this.previousPositions.set(body, { x:body.x, y:body.y, grounded:body.grounded, hp:body.hp,
        fallen:body.fallen, deathAge:body.deathAge,
        action:body === run.player ? body.action : null, actionAge:body === run.player ? body.action?.age : null });
    }
  }

  displayedBody(body, blend) {
    if (blend >= 1) return body;
    const before = this.previousPositions.get(body);
    if (!before || before.grounded !== body.grounded) return body;
    const dead = body.kind && body.hp===0 && before.hp===0;
    const falling = dead && body.fallen!==before.fallen;
    const shattering = dead && before.deathAge>=SHATTER_START_TICKS && before.deathAge!==body.deathAge;
    const fasterAction = body.action && before.action === body.action && body.action.age >= before.actionAge + 2 &&
      (body.action.move!=='staffSlam' || body.grounded);
    if (!falling && !shattering && !fasterAction && before.x===body.x && before.y===body.y) return body;
    const view = { ...body, x:before.x+(body.x-before.x)*blend, y:before.y+(body.y-before.y)*blend };
    if (falling) view.fallen = before.fallen+(body.fallen-before.fallen)*blend;
    if (shattering) view.deathAge = before.deathAge+(body.deathAge-before.deathAge)*blend;
    if (fasterAction) {
      const first = before.actionAge + 1;
      view.action = { ...body.action, age:Math.round(first+(body.action.age-first)*blend) };
    }
    return view;
  }

  cameraLift(run, zoom, blend) {
    // Keep combat on the same horizon. Only heads that enter the high dead zone raise it.
    const head = run.player.y - STANDING;
    const topAtRest = FLOOR_Y * (1 - 1 / zoom);
    const target = Math.max(0, topAtRest + FIST_HEIGHT * .25 / zoom - head);
    // Entering or retrying an area creates a new player, including same-area retries.
    if (this.cameraPlayer !== run.player || run.frame < this.liftFrame) {
      this.cameraPlayer = run.player;
      this.liftFrame = run.frame;
      this.previousLift = this.lift = target;
    }
    if (run.frame !== this.liftFrame) {
      const elapsed = run.frame - this.liftFrame;
      this.liftFrame = run.frame;
      this.previousLift = this.lift;
      this.lift += (target - this.lift) * (1 - Math.pow(target > this.lift ? .73 : .87, elapsed));
      if (Math.abs(target - this.lift) < .05) this.lift = target;
    }
    return this.previousLift + (this.lift - this.previousLift) * blend;
  }

  backdrop(run, camera, lift, zoom) {
    const c = this.c, floorLine = FLOOR_Y + lift * zoom;
    const art = DISTRICT_ART[run.zone.theme];
    const extra = this.panoramas[run.zone.theme];
    const plate = extra || this.plate;
    const row = plate.naturalHeight / (extra ? 1 : 3);
    const sourceTop = extra ? 0 : Math.round(row * art.band) + 1;
    const sourceHeight = extra ? row : Math.floor(row) - 3;
    const indoor = Boolean(art.clerestory);
    const plateHeight = art.plateHeight;
    const scale = plateHeight / sourceHeight;
    const cropWidth = FIST_WIDTH / scale;
    const panorama = Math.max(0, Math.min(1, camera / (run.zone.width - CAMERA_WIDTH)));
    const left = (plate.naturalWidth - cropWidth) * (extra ? .035 + .93 * panorama : .10 + .80 * panorama);
    const top = floorLine - plateHeight;
    c.save();
    c.setTransform(3, 0, 0, 3, 0, 0);
    c.imageSmoothingEnabled = true;
    if (top > 0 && indoor) {
      // A second, recessed row of clerestory windows follows the existing roof girders.
      const sourceBottom = .58 * sourceHeight;
      const visibleHeight = Math.min(sourceBottom, top / scale);
      const upperLeft = Math.min(plate.naturalWidth - cropWidth, left + art.clerestory);
      c.drawImage(plate, upperLeft, sourceTop + sourceBottom - visibleHeight,
        cropWidth, visibleHeight, 0, 0, FIST_WIDTH, top + 1);
      const shade = c.createLinearGradient(0, 0, 0, top);
      shade.addColorStop(0, 'rgba(8,20,29,.49)');
      shade.addColorStop(1, 'rgba(8,20,29,.58)');
      c.fillStyle = shade;
      c.fillRect(0, 0, FIST_WIDTH, top + 1);
    } else if (top > 0) {
      const visibleHeight = Math.min(sourceHeight, Math.max(3, top / scale));
      c.drawImage(plate, left, sourceTop, cropWidth, visibleHeight, 0, 0, FIST_WIDTH, top + 1);
    }
    c.drawImage(plate, left, sourceTop, cropWidth, sourceHeight, 0, top, FIST_WIDTH, plateHeight);
    if (top > 0 && indoor) {
      pixelRect(c, '#2f4045', 0, top-3, FIST_WIDTH, 2);
      pixelRect(c, '#18252c', 0, top-1, FIST_WIDTH, 3);
      pixelRect(c, 'rgba(12,22,27,.4)', 0, top+2, FIST_WIDTH, 2);
    }
    pixelRect(c, 'rgba(19,28,42,.24)', 0, 0, FIST_WIDTH, FIST_HEIGHT);
    if (floorLine < FIST_HEIGHT) pixelRect(c, '#18232d', 0, floorLine, FIST_WIDTH, FIST_HEIGHT-floorLine);
    c.restore();
    for(let i=0;i<9;i++){
      const x=(i*67+Math.floor(run.frame/(6+i%4))-Math.floor(camera*.43))%(CAMERA_WIDTH+64);
      const y=143-((run.frame/(4+i%5)+i*31)%111);
      pixelRect(c,i%3===0?'#e6b276':'#a48d80',x<0?x+CAMERA_WIDTH+64:x,y,1,1);
    }
  }

  draw(run, blend = 1) {
    const c=this.c;
    const zoom = FIST_WIDTH / CAMERA_WIDTH;
    // Show the collision position immediately on hit-stop, landing or respawn.
    if (this.previousZone !== run.zone || run.freeze ||
        run.events.some(event => ['fall','land','shot','staffImpact'].includes(event))) blend = 1;
    const camera = blend < 1 ? this.previousCamera+(run.camera-this.previousCamera)*blend : run.camera;
    const lift = this.cameraLift(run, zoom, blend);
    c.setTransform(3 * zoom,0,0,3 * zoom,0,3 * (FLOOR_Y * (1 - zoom) + lift * zoom));
    c.imageSmoothingEnabled=false;
    this.backdrop(run,camera,lift,zoom);
    c.save();
    const bump=run.freeze>1 ? (run.frame%2===0?1:-1) : 0;
    c.translate(-Math.round(camera*3*zoom)/(3*zoom)+bump,0);
    const visible = (left,right=left) => right>camera-80 && left<camera+CAMERA_WIDTH+80;
    for (const [left, right] of run.zone.floor) {
      if (visible(left, right)) this.scenery.deck(c, run, left, right, camera, zoom);
    }
    for (let i = 1; i < run.zone.floor.length; i++) {
      const left = run.zone.floor[i - 1][1], right = run.zone.floor[i][0];
      if (visible(left, right)) this.scenery.gap(c, run, left, right);
    }
    for (const platform of run.encounters.platforms) {
      if (visible(platform.left, platform.right)) this.scenery.platform(c, run, platform);
    }
    if (run.zoneIndex < IRON_DISTRICT.length - 1 && visible(run.zone.width - 55)) this.scenery.gate(c, run);
    for (const box of run.boxes) if (box.hp > 0 && visible(box.x)) this.scenery.box(c, run, box);
    const machines = run.machines.filter(m => visible(m.from - m.width, m.to + m.width));
    for (const machine of machines) this.obstacles.draw(c, machine, blend);
    drawEncounterTerrain(c,run,visible,this.scenery);

    const fighterTransform = this.fighterLayer && this.rimLayer ? c.getTransform() : null;
    const trapTick = Math.max(0,run.frame-1+blend);
    const exposedTraps = new Set();
    const drawInTrap=(actor,pit)=>{
      const cover = (pit.kind==='slag' || pit.kind==='current') ? FLOOR_Y+pit.depth+.25 : FIST_HEIGHT+54;
      c.save();
      c.beginPath();
      c.rect(camera-100,-FIST_HEIGHT,CAMERA_WIDTH+200,FLOOR_Y+FIST_HEIGHT);
      c.rect(pit.left,FLOOR_Y,pit.right-pit.left,cover-FLOOR_Y);
      c.clip();
      if (fighterTransform) this.drawOutlinedFighter(actor,run.frame,fighterTransform);
      else this.sprites.draw(c,actor,run.frame);
      c.restore();
      exposedTraps.add(pit);
    };
    const drawActor = entity => {
      let actor = this.displayedBody(entity,blend);
      if(!visible(actor.x)) return;
      const breakup = actor.kind && actor.hp<=0 ? shatterProgress(actor) : 0;
      if (breakup === 1) return;
      const pit = actor.y > FLOOR_Y && run.trapAt(actor.x);
      if (pit) {
        const falling=actor.pitFall || !actor.kind;
        drawInTrap(falling ? {...actor,pitPose:fallingPitPose(actor,pit,trapTick)} : actor,pit);
        return;
      }
      if (!actor.kind && actor.pitRise != null) {
        const progress=clamp((trapTick-actor.pitRise)/PIT_BANK_RISE_TICKS,0,1);
        actor={...actor,pitPose:{mode:'landing',progress,turn:0}};
      }
      const ground=run.surface(actor.x,actor.y, FIST_HEIGHT+3);
      if(ground!==null){
        let width = Math.max(8, (isBoss(actor.kind) ? 34 : 22) * actorScale(actor.kind) - (ground - actor.y) * .12);
        let left = actor.x - width / 2;
        if (actor.kind && actor.hp <= 0) {
          const [, , , , , , shadowLeft, shadowRight] = fallFrame(actor);
          left = actor.x + (actor.face > 0 ? shadowLeft : -shadowRight) / ART_PIXELS;
          width = (shadowRight - shadowLeft) / ART_PIXELS;
        }
        const shadowAlpha = .42 * Math.max(0, 1 - 2 * breakup);
        if (shadowAlpha > 0) pixelRect(c, 'rgba(19,23,31,' + shadowAlpha + ')', left, ground + 1, Math.round(width), 2);
      }
      if (!actor.kind && actor.airJumpFrame != null) drawAirJumpCue(c,actor,run.frame);
      if (fighterTransform && actor.hp > 0) this.drawOutlinedFighter(actor,run.frame,fighterTransform);
      else this.sprites.draw(c,actor,run.frame);
      if(actor.kind && actor.hp>0 && !actor.pitFall && actor.encounterPose !== 'feign') this.enemyMarkers(actor);
      if(actor.encounterRole === 'keyRunner' && actor.hp > 0) drawGateKey(c,actor.x+actor.face*17,actor.y-25);
    };
    for(const enemy of run.enemies) if(enemy.hp<=0) drawActor(enemy);
    for(const enemy of run.enemies) if(enemy.hp>0) drawActor(enemy);
    for(const body of run.pitBodies) {
      if (visible(body.x)) drawInTrap(reactionPitActor(body,trapTick),body.trap);
    }
    for (const machine of machines) if (machine.kind === 'press') this.obstacles.draw(c, machine, blend, true);
    if(!run.player.pitReturn && (run.player.hp>0 || run.player.fallen)) drawActor(run.player);
    for(const pit of exposedTraps) this.scenery.pitFront(c,run,pit);
    for (const machine of machines) if (machine.kind === 'basket') this.obstacles.draw(c, machine, blend, true);
    for(const projectile of run.shots){
      const shot = this.displayedBody(projectile,blend);
      if(shot.kind==='bullet'){
        const face = Math.sign(shot.vx);
        strokePath(c,shot.friendly ? '#e9a452' : '#eb735c',2,[shot.x-face*8,shot.y,shot.x,shot.y]);
        pixelRect(c,'#fff5c9',shot.x-1,shot.y-1,3,2);
      } else if(shot.kind==='bolt'){
        pixelRect(c,'#bbad85',shot.x-(shot.vx>0?6:-2),shot.y-1,5,2);
        pixelRect(c,'#353842',shot.x-3,shot.y-3,6,6);
        pixelRect(c,'#e3ce9a',shot.x-2,shot.y-2,4,3);
        pixelRect(c,'#5b6771',shot.x,shot.y-1,1,1);
      } else {
        const dir=Math.sign(shot.vx);
        c.save(); c.translate(Math.round(shot.x),FLOOR_Y); c.scale(dir,1);
        silhouette(c,'#ee6843',[-15,0,-10,-6,-6,-3,-1,-13,3,-8,7,-15,7,-4,12,0]);
        silhouette(c,'#ffe295',[-9,0,-2,-6,0,-2,6,-8,4,-1,8,0]);
        c.restore();
      }
    }
    for (const duct of run.zone.ducts) if (visible(duct.left, duct.right)) this.scenery.duct(c, run, duct);
    drawEncounterSteam(c,run,visible);
    const key = run.encounters.freight?.key;
    if (key && !key.taken && visible(key.x)) drawGateKey(c,key.x,key.y-12+Math.sin(run.frame/6)*2);
    drawPickups(c,run,this.pickupBlueprints);
    for(const fx of run.effects) impact(c,fx);
    c.restore();
  }

  drawOutlinedFighter(actor, frame, { a: scale, e: offsetX, f: offsetY }) {
    const c = this.c, sprite = this.fighterLayer, rim = this.rimLayer;
    const style = !actor.kind ? PLAYER_RIM : isBoss(actor.kind) ? FOREMAN_RIM : ENEMY_RIM;
    const { radius, tint, side, above, below } = style;
    const x = Math.floor((actor.x - side) * scale + offsetX);
    const y = Math.floor((actor.y - above) * scale + offsetY);
    const width = Math.ceil(2 * side * scale) + 1;
    const height = Math.ceil((above + below) * scale) + 1;
    if (x >= c.canvas.width || y >= c.canvas.height || x + width <= 0 || y + height <= 0) return;
    // The shifted outline samples past the crop, so keep two clear backing pixels at its right and bottom.
    const bufferWidth = width + 2;
    const bufferHeight = height + 2;
    for (const layer of [sprite,rim]) {
      const tile = layer.canvas;
      if (tile.width < bufferWidth) tile.width = bufferWidth;
      if (tile.height < bufferHeight) tile.height = bufferHeight;
      layer.resetTransform();
      layer.clearRect(0,0,bufferWidth,bufferHeight);
    }
    sprite.save();
    sprite.beginPath();
    sprite.rect(0,0,width,height);
    sprite.clip();
    sprite.setTransform(scale,0,0,scale,offsetX-x,offsetY-y);
    this.sprites.draw(sprite,actor,frame);
    sprite.restore();
    rim.globalCompositeOperation = 'source-over';
    rim.save();
    rim.beginPath();
    rim.rect(0,0,width,height);
    rim.clip();
    for (const [dx,dy] of RIM_DIRECTIONS) {
      rim.drawImage(sprite.canvas,0,0,width,height,dx*radius,dy*radius,width,height);
    }
    // Color only the outer ring. The completed sprite supplies the exact silhouette and original interior.
    rim.globalCompositeOperation = 'destination-out';
    rim.drawImage(sprite.canvas,0,0,width,height,0,0,width,height);
    rim.globalCompositeOperation = 'source-in';
    rim.fillStyle = tint;
    rim.fillRect(0,0,width,height);
    rim.restore();
    c.save();
    c.resetTransform();
    c.drawImage(rim.canvas,0,0,width,height,x,y,width,height);
    c.drawImage(sprite.canvas,0,0,width,height,x,y,width,height);
    c.restore();
  }

  enemyMarkers(e) {
    const c=this.c;
    const boss = isBoss(e.kind);
    const y=e.y-(boss?77:56*actorScale(e.kind));
    if(e.elite) {
      for(const offset of [-4,0]) strokePath(c,'#f3a25b',2,[e.x+offset-2,y-5,e.x+offset+1,y-8]);
    }
    if(e.gate){
      silhouette(c,'#f6cc76',[e.x,y-9,e.x+4,y-5,e.x,y-1,e.x-4,y-5]);
      pixelRect(c,'#47372a',e.x-1,y-6,2,2);
    }
    if(e.hp<e.maxHp && !boss){
      pixelRect(c,'#2c2832',e.x-10,y,20,3);
      pixelRect(c,'#f0a36b',e.x-10,y,Math.ceil(20*e.hp/e.maxHp),2);
    }
    if(!e.action) return;
    const wind=enemyWindup(e);
    if(e.age>wind) return;
    const ratio=e.age/wind;
    if (boss) {
      const color=e.action==='slam' || e.action==='charge'?'#ffc56c':'#f78969';
      if(e.action==='slam') {
        for(let x=-74;x<=74;x+=10) pixelRect(c,color,e.x+x,FLOOR_Y-2,5,1);
      } else if (e.action==='charge') {
        const move = ENEMY_MOVES.charge;
        const end = clamp(e.x+e.face*move.active*move.speed,e.min,e.max);
        for (let x=e.x+e.face*20; (end-x)*e.face > 0; x+=e.face*13) {
          strokePath(c,color,1,[x-e.face*4,FLOOR_Y-4,x,FLOOR_Y-1,x-e.face*4,FLOOR_Y+2]);
        }
      } else {
        const reach = ENEMY_MOVES[e.action].reach;
        const x=e.face>0?e.x:e.x-reach;
        pixelRect(c,color,x,FLOOR_Y+3,reach*ratio,2);
      }
      pixelRect(c,'#322d32',e.x-12,y-2,24,4);
      pixelRect(c,color,e.x-12,y-2,24*ratio,3);
    } else if(e.counter || ratio>0.25) {
      const color = e.counter ? '#fff1af' : '#f7cf85';
      pixelRect(c,color,e.x+e.face*10,y+5,2,5);
      pixelRect(c,color,e.x+e.face*10,y+12,2,2);
    }
  }
}
