/* 九齿钉耙 · 黄金幽灵。坐标以棋盘格为单位，击碎时间取自九齿扫过实格的第一帧。 */
const JellyRake = (() => {
  'use strict';

  const clamp01 = value => Math.min(1, Math.max(0, value));
  const ease = value => { const u = clamp01(value); return u * u * (3 - 2 * u); };
  const mix = (a, b, u) => a + (b - a) * u;
  const radians = degrees => degrees * Math.PI / 180;
  const windStart = 110, strikeStart = 425, strikeTime = 184, holdTime = 34;

  const rakeScale = 0.8;
  const lightWidth = 1.5;
  const originalRightColumn = 11;

  function geometry(head, edgeAngle, hookAngle, shaftAngle, span, state) {
    const edge = radians(edgeAngle), hook = radians(hookAngle), shaft = radians(shaftAngle);
    const teeth = Array.from({length:9}, (_, i) => {
      const across = (i - 4) * span * rakeScale / 4;
      const reach = (.74 + .19 * (1 - ((i - 4) / 4) ** 2)) * rakeScale;
      return {x:head.x + across * Math.cos(edge) + reach * Math.cos(hook),
              y:head.y + across * Math.sin(edge) + reach * Math.sin(hook)};
    });
    return {...state, head, teeth, tail:{x:head.x + (3.7 * rakeScale) * Math.cos(shaft),
                                          y:head.y + (3.7 * rakeScale) * Math.sin(shaft)}};
  }

  function poseUp(ms, topRow, shiftX) {
    if (ms <= strikeStart) {
      const u = ease((ms - windStart) / (strikeStart - windStart));
      // Recoil around a low pivot. The head dips, while the tail sweeps outside the pile.
      const turn = radians(mix(-142, -224, u));
      const head = {x:shiftX + 12.43 + 2.03 * Math.cos(turn), y:23.95 + 2.03 * Math.sin(turn)};
      return geometry(head, mix(-58,24,u), mix(-135,-94,u), mix(4,-68,u), mix(.76,1.24,u),
        {phase:ms < windStart ? 'idle' : 'windup', opacity:.80 * ease((ms-windStart)/140),
         power:.12 + .34*u, progress:0});
    }
    const u = clamp01((ms - strikeStart) / strikeTime), s = ease(u);
    const v = 1 - s;
    // A single steep bow: sweep out to the right, roll over, and finish to the upper left.
    const startX = 12.43 + 2.03 * Math.cos(radians(-224));
    const startY = 23.95 + 2.03 * Math.sin(radians(-224));
    const linger = ease((ms - strikeStart - strikeTime) / 130);
    const head = {x:shiftX + v*v*startX + 2*v*s*13.14 + s*s*8.45 - 2.1*linger,
                  y:startY - (26.3 + 1.55 * Math.max(0, 7 - topRow))*s - .8*linger};
    const release = ms >= strikeStart + strikeTime;
    return geometry(head, 24 - 44*s - 38*s*s, -94 - 40*s, -68 + 193*s, 1.24 + .36 * Math.sin(Math.PI*s),
      {phase:release ? 'release':'strike', opacity:release ? 1 - linger : mix(.80,1,ease(u/.20)),
       power:release ? 1-linger : .62 + .38*Math.sin(Math.PI*u), progress:s});
  }

  function poseDown(ms, topRow, shiftX) {
    const launch = {x:11.22, y:topRow-1.56};
    if (ms <= strikeStart) {
      const u = ease((ms-windStart)/(strikeStart-windStart));
      const lift = Math.sin(Math.PI*u);
      // Draw the head back in clear air. The tail rolls out as the teeth turn into the pile.
      const head = {x:shiftX + mix(12.95,launch.x,u) + .42*lift,
                    y:mix(topRow-1.80,launch.y,u) - 1.32*lift};
      return geometry(head, mix(58,-24,u), mix(135,94,u), mix(-4,68,u), mix(.76,1.24,u),
        {phase:ms < windStart ? 'idle' : 'windup', opacity:.80 * ease((ms-windStart)/140),
         power:.12 + .34*u, progress:0});
    }
    const u = clamp01((ms-strikeStart)/strikeTime), s=ease(u);
    const linger=ease((ms-strikeStart-strikeTime)/130);
    // Bow around the outer edge. Turn inward below the last row so the follow-through
    // can exit freely without crossing any of the neighbouring live blocks.
    const depth = 24 - launch.y + 5;
    const head = {x:shiftX + launch.x + 1.05*Math.sin(Math.PI*s) + .36*s - 3.45*ease((s-.80)/.27) - 1.7*linger,
                  y:launch.y + depth*s + 1.1*linger};
    const release=ms>=strikeStart+strikeTime;
    return geometry(head, -24 + 44*s + 38*s*s, 94 + 40*s, 68 - 193*s, 1.24 + .36*Math.sin(Math.PI*s),
      {phase:release ? 'release':'strike', opacity:release ? 1-linger : mix(.80,1,ease(u/.20)),
       power:release ? 1-linger : .62+.38*Math.sin(Math.PI*u), progress:s});
  }

  // Effect cells are the saved snapshot. Reconstruct contact and hit-stop from that snapshot only.
  const cached = new WeakMap();
  function plan(effect) {
    if (cached.has(effect)) return cached.get(effect);
    const down = effect.direction === 'down';
    const rightColumn = effect.rightColumn ?? originalRightColumn;
    const leftColumn = Math.max(0, rightColumn - 1);
    const top = effect.cells.reduce((row, cell) => Math.min(row, cell.y), 24);
    const pose = down ? poseDown : poseUp;
    const poseInMotion = ms => pose(ms, top === 24 ? 18 : top, rightColumn - originalRightColumn);
    const pending = new Map(effect.cells.map(cell => [cell.y * 12 + cell.x, cell]));
    const hits = [];
    for (let ms = strikeStart; pending.size && ms <= strikeStart + strikeTime; ms++) {
      for (const tip of poseInMotion(ms).teeth) {
        const x = Math.floor(tip.x), y = Math.floor(tip.y);
        if (x < leftColumn || x > rightColumn || (down ? tip.y - y < .04 : tip.y - y > .96)) continue;
        const key = y * 12 + x, cell = pending.get(key);
        if (cell) {
          hits.push({ ...cell, when: ms });
          pending.delete(key);
        }
      }
    }
    const firstHit = hits[0]?.when ?? Infinity;
    const freezeAt = firstHit + 3;
    const motionAt = t => t <= freezeAt ? t : Math.max(freezeAt, t - holdTime);
    const result = { hits, firstHit, freezeAt, motionAt, poseInMotion, rightColumn };
    cached.set(effect, result);
    return result;
  }

  function drawGhost(ctx, t, poseAt) {
    const now = poseAt(t);
    if (!now || now.opacity <= 0 || !now.teeth || now.teeth.length !== 9) return;

    const mix = (a, b, k) => ({ x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k });
    const shift = (p, u, v) => ({ x: p.x + u, y: p.y + v });
    const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
    const clamped = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
    const heat = clamped(now.power, 0, 1);
    const gold = ['#e39728', '#ffc961', '#fff1ac'];
    const ivory = ['#fabc48', '#ffe39a', '#fffbe0'];
    const amber = ['#b8611e', '#ed9e3d', '#ffc876'];

    // Sample the observed geometry. A hit stop naturally collapses coincident trail samples.
    const history = [now];
    for (const age of [13, 27, 42, 58, 75, 92]) {
      const older = poseAt(Math.max(0, t - age));
      if (!older || older.opacity <= 0.015 || !older.teeth || older.teeth.length !== 9) break;
      if (dist(older.head, history[history.length - 1].head) > 8) break;
      history.push(older);
    }
    const outerTravel = history.length < 2 ? 0 : Math.max(
      dist(now.teeth[0], history[history.length - 1].teeth[0]),
      dist(now.teeth[8], history[history.length - 1].teeth[8])
    );
    const flow = clamped(outerTravel / 1.8, 0, 1);
    const baseAlpha = ctx.globalAlpha * clamped(now.opacity, 0, 1);

    function quadraticPoints(a, c, b, count = 9) {
      const points = [];
      for (let i = 0; i <= count; i++) {
        const u = i / count, v = 1 - u;
        points.push({ x: v * v * a.x + 2 * u * v * c.x + u * u * b.x,
                      y: v * v * a.y + 2 * u * v * c.y + u * u * b.y });
      }
      return points;
    }

    function curvedEdge(edge) {
      for (let i = 1; i < edge.length - 1; i++) {
        const mid = mix(edge[i], edge[i + 1], 0.5);
        ctx.quadraticCurveTo(edge[i].x, edge[i].y, mid.x, mid.y);
      }
      const end = edge[edge.length - 1];
      ctx.lineTo(end.x, end.y);
    }

    // Closed tapered ink, divided by real arc length so dwell/acceleration do not change the nib.
    function brush(samples, width, alpha, colors, bulge = 0) {
      if (alpha < 0.006 || samples.length < 2) return;
      const points = [samples[0]], lengths = [0];
      let length = 0;
      for (let i = 1; i < samples.length; i++) {
        const d = dist(points[points.length - 1], samples[i]);
        if (d < 0.006) continue;
        length += d;
        points.push(samples[i]);
        lengths.push(length);
      }
      if (length < 0.025) return;
      if (points.length === 2) {
        points.splice(1, 0, mix(points[0], points[1], 0.5));
        lengths.splice(1, 0, length / 2);
      }
      const left = [], right = [];
      for (let i = 0; i < points.length; i++) {
        const p = points[i], prev = points[Math.max(0, i - 1)];
        const next = points[Math.min(i + 1, points.length - 1)];
        const span = dist(prev, next) || 1;
        const nx = -(next.y - prev.y) / span, ny = (next.x - prev.x) / span;
        const progress = lengths[i] / length;
        const arc = Math.sin(Math.PI * progress);
        const thick = width * lightWidth * Math.pow(Math.max(0, arc), 0.72) * (0.38 + 0.25 * progress);
        left.push(shift(p, nx * (thick + arc * bulge), ny * (thick + arc * bulge)));
        right.push(shift(p, nx * (arc * bulge - thick), ny * (arc * bulge - thick)));
      }
      const a = points[0], b = points[points.length - 1];
      const ink = ctx.createLinearGradient(a.x, a.y, b.x + 0.00001, b.y);
      ink.addColorStop(0, colors[0]); ink.addColorStop(0.55, colors[1]); ink.addColorStop(1, colors[2]);
      ctx.fillStyle = ink;
      ctx.globalAlpha = baseAlpha * alpha;
      ctx.beginPath();
      ctx.moveTo(left[0].x, left[0].y);
      curvedEdge(left);
      curvedEdge(right.reverse());
      ctx.closePath(); ctx.fill();
    }

    function geometry(pose) {
      const teeth = pose.teeth, h = pose.head, tail = pose.tail;
      const midTip = mix(teeth[0], teeth[8], 0.5);
      const width = dist(teeth[0], teeth[8]) || 0.01;
      const tangent = { x: (teeth[8].x - teeth[0].x) / width, y: (teeth[8].y - teeth[0].y) / width };
      const handleLen = dist(tail, h) || 0.01;
      const n = { x: -(h.y - tail.y) / handleLen, y: (h.x - tail.x) / handleLen };
      const roots = teeth.map(tip => shift(h, (tip.x - midTip.x) * 0.93, (tip.y - midTip.y) * 0.93));
      return { h, tail, n, roots, teeth, width, tangent };
    }

    function hookPoints(g, i) {
      const a = g.roots[i], b = g.teeth[i];
      const d = dist(a, b), along = clamped(d * 0.49, 0.10 * rakeScale, 0.49 * rakeScale);
      const belly = shift(mix(a, b, 0.49), -g.tangent.x * along, -g.tangent.y * along);
      const bend = shift(mix(a, b, 0.80), -g.tangent.x * along * 0.70, -g.tangent.y * along * 0.70);
      const knee = mix(belly, bend, 0.64);
      return quadraticPoints(a, belly, knee, 5).concat(quadraticPoints(knee, bend, b, 5).slice(1));
    }

    function silhouette(pose, alpha, echo) {
      const g = geometry(pose), { h, tail, n, roots, width } = g;
      // Keep brush dimensions independent of the smaller silhouette.
      const weight = clamped(width / (2 * rakeScale), 0.68, 1.13);
      const spine = shift(mix(tail, h, 0.55), 0.046 * rakeScale * n.x, 0.046 * rakeScale * n.y);
      const shaft = quadraticPoints(tail, spine, h, 12);
      const crown = quadraticPoints(roots[0], shift(h, n.x * 0.09 * rakeScale, n.y * 0.09 * rakeScale), roots[8], 12);
      brush(shaft, (echo ? 0.075 : 0.13) * weight, alpha * (echo ? 0.78 : 0.90), gold);
      brush(crown, (echo ? 0.088 : 0.20) * weight, alpha, echo ? amber : ivory);
      if (!echo) {
        // Broken offset glints leave dark slivers between the main strokes.
        const offset = p => shift(p, n.x * 0.08 * weight, n.y * 0.08 * weight);
        brush(shaft.slice(1, 6).map(offset), 0.037 * weight, alpha * 0.78, ivory);
        brush(shaft.slice(8, 12).map(offset), 0.045 * weight, alpha * 0.96, ivory);
        brush(crown.slice(2, 8), 0.050 * weight, alpha * 0.93, ivory, -0.057 * weight);
      }
      const indices = echo ? [0, 3, 6, 8] : [0, 1, 2, 3, 4, 5, 6, 7, 8];
      for (const i of indices) {
        const stroke = hookPoints(g, i);
        const edge = i === 0 || i === 8;
        const pigment = edge ? 0.89 : (i % 2 ? 0.47 : 0.66);
        brush(stroke, (edge ? 0.125 : 0.094) * weight, alpha * pigment, echo ? amber : gold);
        if (!echo && (i === 0 || i === 5 || i === 8)) {
          brush(stroke.slice(5), 0.049 * weight, alpha * 0.84, ivory);
        }
      }
    }

    ctx.save();
    try {
      ctx.globalCompositeOperation = 'source-over';
      const elapsed = history.slice().reverse();
      if (flow > 0.02) {
        // The bright crescent rides one moving edge, with an interrupted companion on the far tine.
        const edge = elapsed.map(p => p.teeth[0]);
        const far = elapsed.map(p => p.teeth[8]);
        brush(edge, 0.32, (0.17 + heat * 0.18) * flow, gold, 0.095);
        brush(edge.slice(1), 0.075, (0.53 + heat * 0.23) * flow, ivory, 0.080);
        brush(far, 0.12, (0.20 + heat * 0.14) * flow, gold, 0.055);
        brush(elapsed.slice(1, 6).map(p => p.teeth[6]), 0.053, 0.30 * flow, ivory);
        brush(elapsed.map(p => mix(p.head, p.tail, 0.71)), 0.083, 0.24 * flow, amber, -0.07);
        for (const [index, strength] of [[6, 0.16], [3, 0.28]]) {
          const p = history[index];
          if (p && dist(now.teeth[0], p.teeth[0]) > 0.19) silhouette(p, strength * flow * p.opacity, true);
        }
      }
      silhouette(now, 0.80 + 0.14 * heat, false);
    } finally {
      ctx.restore();
    }
  }

  function polygon(c, points) {
    c.beginPath();
    c.moveTo(points[0][0], points[0][1]);
    for (const [x,y] of points.slice(1)) c.lineTo(x,y);
    c.closePath();
  }

  const shardShapes = [
    [[-.45,-.45],[.22,-.45],[-.13,.09],[-.45,.35]],
    [[.22,-.45],[.45,-.44],[.45,.05],[.14,.27],[-.13,.09]],
    [[-.45,.35],[-.13,.09],[.14,.27],[.45,.05],[.45,.45],[-.45,.45]]
  ];
  function fracture(c, cell, age, sign, rightColumn) {
    if (age < 0 || age > 350) return;
    const u = clamp01(age / 350);
    const seed = cell.x * 19 + cell.y * 31;
    const kick = 1 - (1-u) ** 3;
    c.save();
    c.translate(cell.x + .5, cell.y + .5);
    for (let i=0;i<3;i++) {
      const horizontal = ((seed + 11*i) % 9 - 4) * .14 + (cell.x < rightColumn ? -.23:.55);
      const speed = mix(1.35,2.75,((seed + 7*i)%13)/12);
      c.save();
      c.translate(horizontal*kick, sign*speed*kick + (sign < 0 ? 2 : 1.35)*u*u);
      c.rotate((i-1.12) * (cell.x < rightColumn ? sign:-sign) * kick * 1.8);
      const zoom = 1-.66*u;
      c.scale(zoom,zoom);
      c.globalAlpha = 1 - ease((u-.23)/.77);
      polygon(c,shardShapes[i]);
      c.fillStyle = cell.c;
      c.fill();
      c.lineWidth = .035;
      c.strokeStyle = age < 30 ? '#fff0aa' : '#232533';
      c.stroke();
      c.restore();
    }
    if (age < 74) {
      const flash = 1-age/74;
      c.globalAlpha = .87*flash;
      c.strokeStyle = '#ffe6a0'; c.lineWidth=.062*flash;
      c.beginPath(); c.moveTo(-.58,-sign*.44); c.lineTo(-.13,-sign*.09); c.lineTo(.46,sign*.44);
      c.stroke();
    }
    c.restore();
  }

  // A broad, feathered crescent follows the turn of the *outside edge*, with a long
  // transparent centre. It connects the initial snap to the opposite end of the pile.
  function slashWake(c, ms, poseInMotion) {
    const from = Math.max(strikeStart, ms-100), to = Math.min(ms,strikeStart+strikeTime);
    if (to-from < 6) return;
    const ridge=[], hollow=[];
    for (let i=0; i<=18; i++) {
      const s=i/18, p=poseInMotion(mix(from,to,s)), leading=p.teeth[8], inner=p.teeth[0];
      // The edges come from the scaled teeth. Convert back to board units for the light ribbon.
      const breadth = (.62 * lightWidth / rakeScale) * Math.sin(Math.PI*s) ** .78;
      ridge.push([leading.x,leading.y]);
      hollow.push([mix(leading.x,inner.x,breadth),mix(leading.y,inner.y,breadth)]);
    }
    const tail=ridge[0], nose=ridge.at(-1);
    const ink=c.createLinearGradient(tail[0],tail[1],nose[0]+.0001,nose[1]);
    ink.addColorStop(0,'rgba(246,146,26,0)');
    ink.addColorStop(.42,'rgba(244,155,28,.16)');
    ink.addColorStop(.72,'rgba(255,198,65,.38)');
    ink.addColorStop(1,'rgba(255,238,164,.10)');
    c.save();
    c.globalCompositeOperation='lighter'; c.fillStyle=ink;
    polygon(c,ridge.concat(hollow.reverse())); c.fill();
    c.restore();
  }

  function motes(c, ms, hits, sign, rightColumn) {
    c.save();
    c.globalCompositeOperation='lighter';
    for (const hit of hits) {
      const age = ms-hit.when;
      if (age < 0 || age > 265) continue;
      const seed = 13*hit.y + 31*hit.x;
      for(let i=0;i<3;i++){
        const u=clamp01(age/(180+(seed+7*i)%84));
        if(u>=1) continue;
        const drift = ((seed+5*i)%13-5)/5;
        const x = hit.x + .5 + .6*drift*u + (hit.x === rightColumn ? .40 : -.28)*u;
        const y=hit.y + (sign < 0 ? .55 : .45) + sign*(1.4+(seed+5*i)%7*.32)*u+.63*u*u;
        c.globalAlpha=(1-u)**1.3;
        c.strokeStyle=i===0?'#fff3b9':'#eaa447';
        c.lineWidth=(i===0?.074:.045)*(1-.65*u);
        c.beginPath(); c.moveTo(x,y); c.lineTo(x+.12*drift*(1-u),y+sign*.27*(1-u)); c.stroke();
      }
    }
    c.restore();
  }

  function camera(ctx, effect, cw, ch) {
    const { motionAt, freezeAt } = plan(effect);
    const vibration = motionAt(effect.t) - freezeAt;
    if (vibration <= 0) return;
    const shake = .085 * Math.sin(vibration * .16) * Math.exp(-vibration / 42);
    ctx.translate(shake * .7 * cw, shake * ch);
  }

  function draw(ctx, effect, cw, ch, active, drawCell) {
    if (!active) {
      for (const cell of effect.cells) drawCell(ctx, cell, -1, cw, ch, 0, 0);
      return;
    }
    const { hits, motionAt, poseInMotion, rightColumn } = plan(effect);
    const ms = motionAt(effect.t), sign = effect.direction === 'up' ? -1 : 1;
    for (const hit of hits) {
      if (ms < hit.when) drawCell(ctx, hit, -1, cw, ch, 0, 0);
    }
    ctx.save();
    ctx.scale(cw, ch);
    for (const hit of hits) fracture(ctx, hit, ms - hit.when, sign, rightColumn);
    slashWake(ctx, ms, poseInMotion);
    drawGhost(ctx, ms, poseInMotion);
    motes(ctx, ms, hits, sign, rightColumn);
    ctx.restore();
  }

  return { plan, camera, draw };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = JellyRake;
