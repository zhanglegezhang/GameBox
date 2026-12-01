/* 横扫千军的残影、刮光、命中和收势。与声音共用每个目标格的命中时间。 */
const JellySweepEffect = (() => {
  'use strict';
  const { clamp, smooth, impact, length, profile } = JellySweep;
  const fullyVisible = [1, 1, 1, 1];
  function appearance(t) {
    if (t >= 320) return fullyVisible;
    const ramp = (start, end) => smooth((t - start) / (end - start));
    const quiet = 0.12 + 0.88 * ramp(14, 226);
    return [ramp(20, 188), ramp(74, 249), ramp(90, 268), ramp(146, 320)].map(value => value * quiet);
  }
  function localLight(reveal, position, edge) {
    const head = smooth((position - 0.09) / 0.83);
    const outline = reveal[2] + (reveal[0] - reveal[2]) * head;
    const fill = reveal[3] + (reveal[1] - reveal[3]) * head;
    return fill + (outline - fill) * edge;
  }
  function along(pose, fraction) {
    const point = pose.world.map((v, i) => v + pose.axis[i] * length * pose.scale * fraction);
    return JellySweep.project(point, pose.ground);
  }
  function trails(ctx, at, t, pose) {
    const lag = at(t - 36);
    const travel = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
    const speed = clamp((travel(pose.head, lag.head) + 0.23 * travel(pose.tail, lag.tail)) / 1.24);
    if (speed < 0.012) return;
    const rearGlow = 1 - 0.72 * smooth((Math.max(Math.abs(pose.axis[2]), Math.abs(lag.axis[2])) - 0.38) / 0.48);
    const steps = 12;
    const history = Array.from({ length: steps + 1 }, (_, i) => {
      const time = t - JellySweep.trail * (1 - i / steps);
      return { pose: i === steps ? pose : at(time), reveal: appearance(time), wake: smooth((time - 96) / 185) };
    });
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = ctx.lineJoin = 'round';
    for (const [begin, end, bloom] of [[0.86, 0.994, 0.085], [0.66, 0.77, 0.038], [0.029, 0.108, 0.028]]) {
      for (let j = 1; j <= steps; j++) {
        const past = history[j - 1], next = history[j];
        const a = along(past.pose, begin), b = along(past.pose, end);
        const c = along(next.pose, end), d = along(next.pose, begin);
        ctx.globalAlpha = bloom * speed * ((j - 0.5) / steps) ** 1.7 * (end < 0.30 ? rearGlow : 1) *
          past.wake * localLight(past.reveal, (begin + end) / 2, 0.24);
        ctx.fillStyle = '#ffd397';
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y);
        ctx.lineTo(c.x, c.y); ctx.lineTo(d.x, d.y); ctx.closePath(); ctx.fill();
      }
    }
    for (const [f, width, strength] of [[0.989,0.037,0.54], [0.945,0.020,0.28], [0.851,0.015,0.13],
      [0.56,0.020,0.11], [0.029,0.027,0.22]]) {
      let prev = along(history[0].pose, f);
      for (let j = 1; j <= steps; j++) {
        const point = along(history[j].pose, f), past = history[j - 1], fade = j / steps;
        ctx.strokeStyle = '#ffe7b1';
        ctx.globalAlpha = strength * speed * fade * fade * (f < 0.60 ? rearGlow : 1) * past.wake *
          localLight(past.reveal, f, 0.60);
        ctx.lineWidth = width * (0.37 + 0.63 * fade);
        ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(point.x, point.y); ctx.stroke();
        prev = point;
      }
    }
    ctx.restore();
  }

  // 预取冲击波三处色标之间的颜色，避免 WebView2 在首次命中时为移动渐变长时间停帧。
  const waveColors = [
    '#ffbb5823', '#ffbe5d35', '#ffc16247', '#ffc4675a', '#ffc76c6c', '#ffca717e',
    '#ffcd7691', '#ffd07ba3', '#ffd686b3', '#ffde93c1', '#ffe6a1d0', '#ffedaede'
  ];

  function strike(ctx, hit, age) {
    if (age < -14 || age > 106 || hit.dist < 0.36) return;
    const x = hit.sweepX + 0.5, y = hit.cell.y + 0.5;
    const progress = clamp((age + 14) / 48), fade = (1 - smooth((age - 19) / 87)) * 0.59;
    const nx = -hit.vy, ny = hit.vx, side = hit.sweepX % 2 === 0 ? 1 : -1;
    const litBands = progress * waveColors.length;
    ctx.save();
    ctx.lineCap = 'butt';
    ctx.globalCompositeOperation = 'lighter';
    for (const [offset, width, strength] of [[0, 0.048, 1], [0.11, 0.027, 0.46]]) {
      const sx = hit.sx + offset * nx, sy = hit.sy + offset * ny;
      const dx = (x - sx) * progress, dy = (y - sy) * progress;
      ctx.globalAlpha = fade * strength;
      ctx.lineWidth = width;
      let prevX = sx, prevY = sy;
      for (let i = 0; i < litBands; i++) {
        const t = Math.min((i + 1) / litBands, 1);
        const bend = side * 0.17 * t * (1 - t);
        const nextX = sx + dx * t + nx * bend, nextY = sy + dy * t + ny * bend;
        ctx.strokeStyle = waveColors[i];
        ctx.beginPath();
        ctx.moveTo(prevX, prevY);
        ctx.lineTo(nextX, nextY);
        ctx.stroke();
        prevX = nextX;
        prevY = nextY;
      }
    }
    ctx.restore();
  }

  function camera(ctx, effect, cw, ch) {
    const { firstHit, ground } = JellySweep.plan(effect);
    const age = effect.t - firstHit;
    // 右端为空时，镜头从扫到第一个实格才开始震动，并从峰值连续回弹。
    const planted = firstHit === impact.start;
    const release = planted ? impact.duration : 20;
    if (age < 0 || age > release + 154) return;
    let recoil;
    if (age < 20) recoil = smooth(age / 20);
    else if (age < release) recoil = 0.61 + 0.39 * (1 - smooth((age - 20) / 55));
    else {
      const progress = (age - release) / 154;
      recoil = (planted ? 0.61 : 1) * Math.exp(-3.45 * progress) * Math.cos(2.3 * Math.PI * progress) * (1 - smooth(progress));
    }
    const side = effect.direction === 'ltr' ? 1 : -1;
    ctx.translate(side * 0.205 * 1.02 * recoil * cw, -0.12 * 0.197 * 1.02 * recoil * ch * JellySweep.directionY(ground));
  }

  function sparks(ctx, t, plan) {
    if (!plan.first) return;
    const age = t - plan.firstHit;
    const hold = plan.firstHit === impact.start ? impact.duration : 0;
    if (age < 0 || age >= hold + 90) return;
    const flip = JellySweep.directionY(plan.ground), after = clamp((age - hold) / 90);
    const alpha = Math.min(1, 0.77 + age / 56) * (1 - smooth(after));
    const lead = 0.11 + 0.12 * clamp(age / 48) + 0.55 * after;
    ctx.save(); ctx.translate(plan.first.sweepX + 0.5, plan.first.cell.y + 0.5); ctx.scale(1, flip);
    ctx.fillStyle = '#ffdd92'; ctx.globalAlpha = alpha * (1 - after) * 0.86;
    for (const [angle, reach, width] of [[-2.78,0.72,0.041], [-2.04,0.53,0.035], [-0.52,0.48,0.029], [0.21,0.27,0.025]]) {
      ctx.save(); ctx.rotate(angle); ctx.translate(lead, 0);
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(reach * 0.23, width);
      ctx.lineTo(reach, 0); ctx.lineTo(reach * 0.32, -width * 0.42);
      ctx.closePath(); ctx.fill(); ctx.restore();
    }
    ctx.restore();
  }

  function windupGlint(ctx, t, pose) {
    const progress = (t - 335) / 150; // 蓄势期间，金纹随移动的棍身掠过。
    if (progress <= 0 || progress >= 1) return;
    const strength = Math.sin(Math.PI * progress);
    if (strength <= 0.03) return;
    const start = along(pose, 0.16 + 0.48 * progress);
    const end = along(pose, 0.31 + 0.47 * progress);
    // 这条细金纹的亮度在前 76% 渐强，末端迅速淡出。移动的 Canvas 渐变会在 WebView2 里产生长帧。
    const bands = 24;
    const width = (end.x - start.x) / bands;
    const height = 0.0325 * pose.scale;
    const top = start.y - 0.0425 - height / 2;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.fillStyle = '#ffdc8d';
    for (let i = 0; i < bands; i++) {
      const position = (i + 0.5) / bands;
      const light = position < 0.76 ? position / 0.76 : 1 - 0.95 * (position - 0.76) / 0.24;
      ctx.globalAlpha = 0.20 * strength * light;
      ctx.fillRect(start.x + i * width, top, width, height);
    }
    ctx.restore();
  }

  function haze(ctx, pose, reveal) {
    const from = along(pose, 0.022), to = along(pose, 0.975);
    const gradient = ctx.createLinearGradient(from.x, from.y, to.x, to.y);
    gradient.addColorStop(0, 'rgba(255,208,139,' + 0.13 * localLight(reveal, 0.022, 0.04) + ')');
    gradient.addColorStop(0.44, 'rgba(255,211,143,' + 0.28 * localLight(reveal, 0.44, 0.04) + ')');
    gradient.addColorStop(1, 'rgba(255,226,168,' + 0.82 * localLight(reveal, 0.975, 0.08) + ')');
    ctx.save(); ctx.globalCompositeOperation = 'lighter'; ctx.fillStyle = gradient;
    for (const [width, alpha] of [[1.84,0.028], [1.33,0.039]]) {
      const half = width * profile.shaftRadius * pose.scale;
      const far = half * from.zoom, near = half * to.zoom;
      ctx.globalAlpha = alpha;
      ctx.beginPath(); ctx.moveTo(from.x, from.y - far); ctx.lineTo(to.x, to.y - near);
      ctx.lineTo(to.x, to.y + near); ctx.lineTo(from.x, from.y + far); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  function rimLight(ctx, p, reveal) {
    const a = p.axis, center = p.world.map((v, i) => v + 0.5 * length * p.scale * a[i]);
    const view = [-center[0], -center[1], p.focal - center[2]];
    const cross = [a[1] * view[2] - a[2] * view[1], a[2] * view[0] - a[0] * view[2], a[0] * view[1] - a[1] * view[0]];
    const magnitude = Math.hypot(...cross);
    if (magnitude < 0.0001) return;
    const side = cross.map(v => v / magnitude);
    const edge = (t, normal, r) => JellySweep.project(p.world.map((v, i) =>
      v + p.scale * (a[i] * length * t + normal[i] * r)), p.ground);
    ctx.save(); ctx.lineCap = ctx.lineJoin = 'round'; ctx.globalCompositeOperation = 'lighter';
    for (const [start, end, sign, gain, phase] of [[0.08,0.66,1,0.37,0.6], [0.48,0.922,-1,0.48,2.3], [0.13,0.38,-1,0.17,3.6]]) {
      let prev;
      for (let j = 0; j <= 20; j++) {
        const t = start + (end - start) * j / 20, r = 0.122 + 0.011 * Math.sin(phase + t * 10.4);
        const n = edge(t, side, r * sign);
        if (prev) {
          const amp = Math.sin(Math.PI * (j - 0.5) / 20) ** 0.70;
          ctx.globalAlpha = gain * amp * (0.67 + 0.33 * Math.cos(phase + t * 9.7)) * localLight(reveal, t, 1);
          ctx.strokeStyle = '#ffe3a0'; ctx.lineWidth = (0.0085 + 0.011 * amp) * p.scale * (n.zoom + prev.zoom) / 2;
          ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(n.x, n.y); ctx.stroke();
        }
        prev = n;
      }
    }
    const facing = a.reduce((sum, v, i) => sum + v * view[i], 0) / Math.hypot(...view);
    const bright = clamp((facing - 0.20) / 0.60);
    if (bright > 0.015) {
      for (const [start, end, gain] of [[3.38,5.18,0.67], [0.22,1.19,0.43]]) {
        let prev;
        for (let j = 0; j <= 18; j++) {
          const theta = start + (end - start) * j / 18;
          const normal = p.up.map((v, i) => v * Math.cos(theta) + p.front[i] * Math.sin(theta));
          const n = edge(0.999, normal, 0.1215);
          if (prev) {
            const amp = Math.sin(Math.PI * (j - 0.5) / 18) ** 0.57;
            ctx.globalAlpha = bright * gain * amp * localLight(reveal, 1, 1); ctx.strokeStyle = '#fff0bf';
            ctx.lineWidth = 0.011 * n.zoom * p.scale;
            ctx.beginPath(); ctx.moveTo(prev.x, prev.y); ctx.lineTo(n.x, n.y); ctx.stroke();
          }
          prev = n;
        }
      }
    }
    ctx.restore();
  }

  function draw(ctx, effect, cw, ch, active, drawCell) {
    if (!active) {
      for (const cell of effect.cells) drawCell(ctx, cell, -1, cw, ch, 0, 0);
      return;
    }
    const plan = JellySweep.plan(effect), { ground, hits, track } = plan, now = JellySweep.clock(effect.t);
    const mirror = effect.direction === 'ltr';
    for (const hit of hits) {
      const dx = hit.nose ? 0.81 : -1.65;
      const slope = hit.nose ? (hit.cell.y + 0.5 < ground ? -0.76 : 0.26) :
        Math.max(-0.98, Math.min(0.58, hit.vy / Math.max(0.43, Math.abs(hit.vx)))) - 0.09;
      drawCell(ctx, hit.cell, now.world - hit.world, cw, ch, slope, dx, mirror);
    }
    const reveal = appearance(effect.t);
    if (reveal[0] <= 0) return;
    const at = elapsed => JellySweep.pose(track, JellySweep.clock(Math.max(0, elapsed)).motion);
    const pose = JellySweep.pose(track, now.motion);
    ctx.save();
    if (mirror) {
      ctx.translate(JellyRules.COLS * cw, 0);
      ctx.scale(-1, 1);
    }
    ctx.save(); ctx.scale(cw, ch);
    trails(ctx, at, effect.t, pose);
    for (const hit of hits) strike(ctx, hit, now.world - hit.world);
    haze(ctx, pose, reveal);
    ctx.restore();
    JellyStaff.draw(ctx, pose, cw, ch, reveal);
    ctx.save(); ctx.scale(cw, ch);
    rimLight(ctx, pose, reveal);
    windupGlint(ctx, effect.t, pose);
    sparks(ctx, effect.t, plan);
    ctx.restore();
    ctx.restore();
  }
  return { camera, draw };
})();
