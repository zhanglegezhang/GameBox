'use strict';

function paintStripes(c, left, top, width, height) {
  pixelRect(c, '#c79853',left,top,width,height);
  c.save();
  c.beginPath(); c.rect(left,top,width,height); c.clip();
  for (let x = left - 8; x < left + width; x += 10) {
    silhouette(c, '#403b3c', [x,top+height,x+4,top+height,x+4+height,top,x+height,top]);
  }
  c.restore();
}

function steelBeam(c, x, y, width, height) {
  pixelRect(c, '#242d37',x,y,width,height);
  pixelRect(c, '#838f87',x,y,width,2);
  pixelRect(c, '#4f6363',x,y+3,width,2);
  pixelRect(c, '#101c29',x,y+height-3,width,3);
  for (let at = x + 5; at < x + width - 3; at += 21) pixelRect(c,'#a7a799',at,y+4,2,2);
}

function deck(c, run, left, right) {
  const y = FLOOR_Y;
  const inside = run.zoneIndex > 0;
  const start = Math.max(left, Math.floor(run.camera)-12);
  const end = Math.min(right, Math.ceil(run.camera)+FIST_WIDTH+12);
  if (end <= start) return;
  c.save(); c.beginPath(); c.rect(start,y-1,end-start,FIST_HEIGHT-y+2); c.clip();
  pixelRect(c, inside?'#3b4244':'#544b50',start,y,end-start,FIST_HEIGHT-y);
  pixelRect(c, inside?'#d1b77e':'#e7bc91',start,y,end-start,2);
  pixelRect(c, inside?'#8b8b76':'#a18a80',start,y+2,end-start,4);
  pixelRect(c, inside?'#667070':'#867579',start,y+6,end-start,5);
  pixelRect(c, '#323b43',start,y+12,end-start,2);
  for (let x=Math.floor(start/46)*46;x<end+46;x+=46) {
    const laneX = x - 6;
    strokePath(c,inside?'#51595a':'#615c63',1,[x+12,y+2,laneX,y+12]);
    pixelRect(c,'#252e37',x,y+16,2,10);
    pixelRect(c,'#878273',x+4,y+17,2,1);
    if ((Math.abs(x/46)%3)===1) {
      pixelRect(c,'#27323a',x+13,y+7,25,3);
      for(let slot=x+14;slot<x+37;slot+=4) pixelRect(c,'#969080',slot,y+7,1,3);
    }
    if (inside) {
      strokePath(c,'#515656',2,[x+2,y+23,x+19,y+38,x+36,y+23]);
    } else {
      pixelRect(c,'#6a6060',x+6,y+18,29,2);
      pixelRect(c,'#46454f',x+18,y+23,24,2);
    }
  }
  pixelRect(c,'#212c38', start,y+29,end-start,2);
  pixelRect(c,'#29313a', start,y+41,end-start,11);
  c.restore();
  if (left > 0 && left > start-2) paintStripes(c,left,y,16,4);
  if (right < run.zone.width && right < end+2) paintStripes(c,right-16,y,16,4);
}

function lowPipe(c, duct) {
  const { left, right, bottom } = duct;
  const w = right-left;
  const top = 55;
  // Structural casing is solid all the way up; the striped underside marks head clearance.
  pixelRect(c,'#253943',left,0,w,bottom);
  pixelRect(c,'#40595a',left+3,0,w-6,bottom-4);
  for(let y=7;y<bottom-20;y+=19){
    pixelRect(c,'#52706c',left+3,y,w-6,4);
    pixelRect(c,'#344e53',left+3,y+7,w-6,2);
  }
  for(let x=left+7;x<right-2;x+=32){
    pixelRect(c,'#273e48',x,0,4,bottom-4);
    for(let y=13;y<bottom-5;y+=28) pixelRect(c,'#a0a38e',x,y,2,2);
  }
  pixelRect(c,'#233b42',left+12,top,w-24,33);
  for(let y=top+4;y<top+30;y+=5) pixelRect(c,'#587270',left+15,y,w-30,2);
  steelBeam(c,left-2,bottom-14,w+4,13);
  paintStripes(c,left,bottom-6,w,5);
  pixelRect(c,'#13202c',left,bottom-1,w,1);
}

function cargo(c, platform) {
  const {left,right,y,kind} = platform;
  if (kind === 'bridge') {
    for(let x=left+4; x<right; x+=25) pixelRect(c,'#777f78',x,y-12,2,12);
    pixelRect(c,'#b09666',left,y-13,right-left,2);
    steelBeam(c,left,y,right-left,8);
    for(let x=left+7;x<right-10;x+=29) strokePath(c,'#465653',2,[x,y+8,x+8,y+16,x+17,y+8]);
    return;
  }
  // Back-row freight stacks double as jump-through ledges. The near lane stays open.
  const w=right-left, h=FLOOR_Y-y;
  pixelRect(c,'#383c41',left,y,w,h-1);
  pixelRect(c,'#786a50',left+2,y+2,w-4,h-5);
  for(let x=left+5;x<right-2;x+=8) {
    pixelRect(c,'#554f47',x,y+5,2,h-10);
    pixelRect(c,'#877b59',x+2,y+5,2,h-10);
  }
  pixelRect(c,'#b9a47a',left,y,w,3);
  pixelRect(c,'#464542',left+2,y+h-9,w-4,5);
  for(let x=left+4;x<right;x+=w-10) pixelRect(c,'#535954',x,y,4,h-2);
  paintStripes(c,left+3,y,w-6,3);
}

function supplyCrate(c, box) {
  const x=box.x-13,y=box.y-24;
  pixelRect(c,'#322d30',x-1,y-1,28,25);
  pixelRect(c,'#a56b45',x,y,26,23);
  for(let i=4;i<24;i+=6) pixelRect(c,'#714b40',x+i,y+1,2,21);
  strokePath(c,'#d1a06b',3,[x+3,y+19,x+22,y+4]);
  pixelRect(c,'#e3bb84',x,y,26,2);
  pixelRect(c,'#65513e',x,y+20,26,3);
  pixelRect(c,'#efce96',x+2,y+4,2,2);
  if (box.hp<15) strokePath(c,'#3e3030',1,[x+10,y+2,x+14,y+7,x+11,y+12,x+18,y+17]);
}

function pickup(c, item, frame, atlas) {
  const x = item.x, y = item.y - 11 + Math.round(Math.sin(frame / 9) * 2);
  c.save(); c.translate(x,y);
  silhouette(c, 'rgba(251,191,89,0.18)', [0,-13,15,0,0,12,-15,0]);
  if (item.kind === 'bread') {
    silhouette(c,'#4a302c',[-10,0,-6,-5,3,-7,9,-4,10,0,5,4,-5,6,-10,3]);
    silhouette(c,'#d9954d',[-9,0,-5,-4,3,-6,8,-3,8,0,3,3,-5,4,-9,2]);
    for(let x=-5;x<=3;x+=4) strokePath(c,'#ffdda0',2,[x,-2,x+2,0]);
  } else if (EQUIPMENT[item.kind]) {
    if (item.kind === 'gun') {
      silhouette(c,'#1a2229',[-9,-6,11,-6,11,-1,2,-1,-2,7,-7,6,-5,-1,-9,-2]);
      pixelRect(c,'#a6b8b5',-7,-5,17,2);
      strokePath(c,'#89694d',2,[-3,-1,-5,5]);
    } else drawDroppedWeapon(c,atlas,item.kind);
  } else {
    silhouette(c,'#4a262f',[-6,7,-8,-1,-5,-7,-1,-9,3,-8,7,-5,7,0,2,4,3,7]);
    silhouette(c,'#eb5940',[-6,-1,-4,-6,1,-7,6,-4,5,0,0,3,-4,3]);
    pixelRect(c,'#ffbf79',-3,-6,5,2);
    pixelRect(c,'#ecd89e',-5,4,7,3);
  }
  if (frame%36 < 18) {
    pixelRect(c,'#ffda8c',9,-8,5,1); pixelRect(c,'#ffda8c',11,-10,1,5);
  }
  c.restore();
}

function gate(c, run) {
  const x=run.zone.width-55,y=FLOOR_Y,locked=run.gateLocked();
  pixelRect(c,'#17232c',x-6,y-91,42,91);
  if (locked) {
    for(let i=1;i<69;i+=6) {
      pixelRect(c,'#4e5c5d',x,y-68+i,31,4);
      pixelRect(c,'#7b827a',x,y-68+i,31,1);
    }
  }
  steelBeam(c,x-8,y-76,48,9);
  pixelRect(c,'#526161',x-6,y-68,5,68);
  pixelRect(c,'#475453',x+32,y-68,5,68);
  pixelRect(c,'#2b393e',x+2,y-87,28,10);
  pixelRect(c,locked?'#e86753':'#92e1ad',x+6,y-84,4,3);
  strokePath(c,locked?'#af7972':'#a6e4b7',2,[x+17,y-82,x+24,y-82]);
  silhouette(c,locked?'#af7972':'#a6e4b7',[x+22,y-86,x+27,y-82,x+22,y-78]);
}

function impact(c, fx) {
  const age = 1-fx.life/fx.total;
  const x=fx.x,y=fx.y;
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

class IronFistRenderer {
  constructor(canvas) {
    // Retain the clustered background pixels while giving illustrated faces and hands their own detail.
    canvas.width = FIST_WIDTH * 3;
    canvas.height = FIST_HEIGHT * 3;
    this.c=canvas.getContext('2d',{ alpha:false });
    this.sprites = new FighterSprites();
    this.plate = new Image();
    this.loading = null;
    this.load();
  }

  load() {
    if (!this.loading) {
      this.sprites.image.src = 'fighters.webp';
      this.sprites.arsenal.src = 'arsenal.webp';
      this.sprites.staff.src = 'staff.webp';
      this.sprites.selectedStaff.src = 'staff-selected.webp';
      this.sprites.axeChop.src = 'axe-chop.webp';
      this.sprites.axeCarry.src = 'axe-carry.webp';
      this.sprites.crawl.sheet.src = 'crawl.webp';
      this.sprites.crawl.equipment.src = 'crawl-equipment.webp';
      this.sprites.crawl.legs.src = 'crawl-gait-legs.webp';
      this.sprites.crawl.reload.forEach((image, i) => { image.src = 'crawl-reload-' + i + '.webp'; });
      this.sprites.crawl.axeReturn.forEach((image, i) => { image.src = 'crawl-axe-return-' + i + '.webp'; });
      this.plate.src = 'district.webp';
      const images = [this.sprites.image, this.sprites.arsenal, this.sprites.staff, this.sprites.selectedStaff, this.sprites.axeChop,
        this.sprites.axeCarry, this.sprites.crawl.sheet, this.sprites.crawl.equipment,
        this.sprites.crawl.legs, ...this.sprites.crawl.reload, ...this.sprites.crawl.axeReturn, this.plate];
      this.loading = Promise.all(images.map(image => image.decode()))
        .then(() => true).catch(() => { this.loading = null; return false; });
    }
    return this.loading;
  }

  backdrop(run) {
    const c=this.c, w=FIST_WIDTH;
    const top = FLOOR_Y * (1 - CAMERA_WIDTH/FIST_WIDTH);
    const height = FLOOR_Y - top + 1;
    const rowHeight = this.plate.naturalHeight/3;
    const cropHeight = Math.floor(rowHeight)-3;
    const cropWidth = CAMERA_WIDTH*cropHeight/height;
    const progress = run.camera/(run.zone.width-CAMERA_WIDTH);
    const left = (this.plate.naturalWidth-cropWidth)*(0.10+progress*0.80);
    c.imageSmoothingEnabled = true;
    c.drawImage(this.plate, left, Math.round(rowHeight*run.zoneIndex)+1, cropWidth, cropHeight,
      0, top, CAMERA_WIDTH, height);
    c.imageSmoothingEnabled = false;
    pixelRect(c,'rgba(19,28,42,.21)',0,top-1,w,height+1);
    pixelRect(c,'#18232d',0,FLOOR_Y,w,FIST_HEIGHT-FLOOR_Y);
    for(let i=0;i<9;i++){
      const x=(i*67+Math.floor(run.frame/(6+i%4))-Math.floor(run.camera*.43))%(w+64);
      const y=143-((run.frame/(4+i%5)+i*31)%111);
      pixelRect(c,i%3===0?'#e6b276':'#a48d80',x<0?x+w+64:x,y,1,1);
    }
  }

  draw(run) {
    const c=this.c;
    const zoom = FIST_WIDTH / CAMERA_WIDTH;
    c.setTransform(3 * zoom,0,0,3 * zoom,0,3 * FLOOR_Y * (1 - zoom));
    c.imageSmoothingEnabled=false;
    this.backdrop(run);
    c.save();
    const bump=run.freeze>1 ? (run.frame%2===0?1:-1) : 0;
    c.translate(-Math.round(run.camera)+bump,0);
    for(const [left,right] of run.zone.floor) deck(c,run,left,right);
    if(run.zoneIndex===0){
      const gapLeft=run.zone.floor[0][1],gapRight=run.zone.floor[1][0];
      for(let y=FLOOR_Y+7;y<FIST_HEIGHT;y+=12) {
        pixelRect(c,'#564750',gapLeft,y,5,6);
        pixelRect(c,'#67545b',gapRight-6,y+4,6,6);
      }
    }
    for(const platform of run.zone.platforms) cargo(c,platform);
    if(run.zoneIndex<2) gate(c,run);
    for(const box of run.boxes) if(box.hp>0) supplyCrate(c,box);
    for(const item of run.items) if(!item.taken) pickup(c,item,run.frame,this.sprites.arsenal);

    const actors=[...run.enemies,run.player];
    for(const actor of actors){
      if(actor.x<run.camera-48 || actor.x>run.camera+FIST_WIDTH+48 || (actor.hp<=0 && !actor.fallen)) continue;
      const ground=run.surface(actor.x,actor.y, FIST_HEIGHT+3);
      if(ground!==null){
        const size=(actor.kind==='foreman'?34:22)*actorScale(actor.kind);
        const width=Math.max(8,size-(ground-actor.y)*.12);
        pixelRect(c,'rgba(19,23,31,.42)',actor.x-width/2,ground+1,Math.round(width),2);
      }
      this.sprites.draw(c,actor,run.frame);
      if(actor.kind && actor.hp>0) this.enemyMarkers(actor);
    }
    for(const shot of run.shots){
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
    for(const duct of run.zone.ducts) lowPipe(c,duct);
    for(const fx of run.effects) impact(c,fx);
    c.restore();
  }

  enemyMarkers(e) {
    const c=this.c;
    const y=e.y-(e.kind==='foreman'?77:56*actorScale(e.kind));
    if(e.gate){
      silhouette(c,'#f6cc76',[e.x,y-9,e.x+4,y-5,e.x,y-1,e.x-4,y-5]);
      pixelRect(c,'#47372a',e.x-1,y-6,2,2);
    }
    if(e.hp<e.maxHp && e.kind!=='foreman'){
      pixelRect(c,'#2c2832',e.x-10,y,20,3);
      pixelRect(c,'#f0a36b',e.x-10,y,Math.ceil(20*e.hp/e.maxHp),2);
    }
    if(!e.action || e.age>ENEMY_MOVES[e.action].wind) return;
    const wind=ENEMY_MOVES[e.action].wind;
    const ratio=e.age/wind;
    if (e.kind==='foreman') {
      const color=e.action==='slam'?'#ffc56c':'#f78969';
      if(e.action==='slam') {
        for(let x=-74;x<=74;x+=10) pixelRect(c,color,e.x+x,FLOOR_Y-2,5,1);
      } else {
        const x=e.face>0?e.x:e.x-62;
        pixelRect(c,color,x,FLOOR_Y+3,62*ratio,2);
      }
      pixelRect(c,'#322d32',e.x-12,y-2,24,4);
      pixelRect(c,color,e.x-12,y-2,24*ratio,3);
    } else if(ratio>0.25) {
      pixelRect(c,'#f7cf85',e.x+e.face*10,y+5,2,5);
      pixelRect(c,'#f7cf85',e.x+e.face*10,y+12,2,2);
    }
  }
}
