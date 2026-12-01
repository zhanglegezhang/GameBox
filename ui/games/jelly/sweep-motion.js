/* 横扫千军的透视与时间轴。坐标以棋盘格为单位，时间以毫秒为单位。 */
const JellySweep = (() => {
  'use strict';

  const length = 9.45;
  const focal = 8.4;
  const profile = { shaftRadius: 0.126, collarRadius: 0.169, faceRadius: 0.1175, collarLengthScale: 0.1945 };
  const entryLevelTime = 335;
  const impact = { start: 628, duration: 106, x: 11.5 };
  const trail = 92;
  // 动作时间、棒头横坐标、相对高度、纵深转角、棒头直径、整体长度比例、轴向滚转角。
  // 蓄势时两端始终向右，棒头掠近再回收，到第一行的右端才顿住。
  const keys = [
    [0, 0.68, -2.99, 12, 0.17, 0.49, -29],
    [76, 1.89, -3.77, 16, 0.21, 0.7, -26],
    [153, 5.29, -4.55, 22, 0.28, 0.88, -22],
    [180, 6.60, -4.46, 23.95, 0.2998, 0.9205, -19.86],
    [223, 7.88, -4.32, 27, 0.33, 0.98, -16],
    [274, 8.74, -3.99, 30.95, 0.39, 1, -10],
    [335, 9.24, -3.76, 41.45, 0.53, 1, -2],
    [386, 9.61, -3.6, 51.7, 0.8, 1, 5],
    [428, 9.9, -3.36, 59.65, 1.28, 1, 12],
    [471, 10.2, -3.1, 65.1, 2, 1, 19],
    [504, 10.45, -2.9, 67.3, 2.37, 1, 24],
    [515, 10.54, -2.79, 67.75, 2.4, 1, 26],
    [541, 10.77, -2.14, 68, 2.17, 1, 30],
    [566, 11, -1.55, 66.9, 1.68, 1, 33],
    [591, 11.24, -1.05, 63.1, 1.08, 1, 36],
    [611, 11.43, -0.7, 58.36, 0.76, 1, 38],
    [628, 11.5, 0.1, 53, 0.55, 1, 40],
    [652, 9.59, 0.24, 65, 0.50, 1, 46],
    [689, 7.52, 0.48, 101, 0.435, 1, 55],
    [735, 4.84, 0.47, 149, 0.405, 1, 64],
    [782, 1.97, 0.12, 169, 0.40, 1, 73],
    [825, -0.46, -0.36, 173, 0.392, 1, 79],
    [903, -3.56, -1.10, 176, 0.372, 1, 84],
    [1029, -7.56, -1.88, 175, 0.355, 1, 88],
    [1158, -11.39, -2.43, 174, 0.349, 1, 91],
    [1280, -14.65, -2.79, 173, 0.338, 1, 93]
  ];
  const endTime = keys.at(-1)[0] + impact.duration;
  const clamp = value => Math.max(0, Math.min(1, value));
  const smooth = value => { const t = clamp(value); return t * t * (3 - 2 * t); };
  const directionY = ground => ground < 5.8 ? -1 : 1;

  // Hermite 单调插值在换向点的速度为零，近景直径不会越过关键帧的 2.4 格。
  const tangents = keys[0].slice(1).map((_, index) => {
    const column = index + 1;
    const rates = keys.slice(1).map((k, i) => (k[column] - keys[i][column]) / (k[0] - keys[i][0]));
    return keys.map((key, i) => {
      if (i === 0) return rates[0];
      if (i === keys.length - 1) return rates[i - 1];
      const left = rates[i - 1], right = rates[i];
      if (left * right <= 0) return 0;
      const before = key[0] - keys[i - 1][0], after = keys[i + 1][0] - key[0];
      const w1 = 2 * after + before, w2 = after + 2 * before;
      return (w1 + w2) / (w1 / left + w2 / right);
    });
  });

  function interpolate(time) {
    if (time >= keys.at(-1)[0]) return keys.at(-1).slice(1);
    let i = 0;
    while (keys[i + 1][0] < time) i++;
    const a = keys[i], b = keys[i + 1], dt = b[0] - a[0];
    const f = clamp((time - a[0]) / dt), f2 = f * f, f3 = f2 * f;
    return tangents.map((slopes, j) => (2 * f3 - 3 * f2 + 1) * a[j + 1] +
      (f3 - 2 * f2 + f) * dt * slopes[i] + (3 * f2 - 2 * f3) * b[j + 1] + (f3 - f2) * dt * slopes[i + 1]);
  }

  function clock(t) {
    const world = t - Math.max(0, Math.min(impact.duration, t - impact.start));
    return { motion: world, world };
  }
  function elapsedAt(motion) {
    return motion + (motion > impact.start ? impact.duration : 0);
  }
  function project(point, ground) {
    const zoom = focal / (focal - point[2]);
    return { x: 6 + point[0] * zoom, y: ground + point[1] * zoom, zoom };
  }

  // 从最右列中心算行程，空列也占一格。12 列的正中央在第六、七列之间。
  const rightX = impact.x;
  const centerDistance = 5.5;
  const lastColumnDistance = 11;
  const peakSpeed = 0.074;
  const coastSpeed = 0.035;

  function rowTrack(cells) {
    const rows = [...new Set(cells.map(cell => cell.y + 0.5))].sort((a, b) => a - b);
    const first = rows[0] ?? 12;
    const second = rows[1] ?? first;
    const third = rows[2] ?? second;
    return { first, second, third, ground: (first + third) / 2 };
  }
  // 对平滑变化的速度积分求行程，起扫和收势都从上一段的速度接上。
  function travelRamp(time, duration, from, to) {
    const t = Math.max(0, Math.min(duration, time)), u = t / duration;
    return from * t + (to - from) * duration * u ** 4 * (2.5 - 3 * u + u * u);
  }
  function distance(time) {
    const u = Math.max(0, time);
    return travelRamp(u, 80, 0, peakSpeed) +
      peakSpeed * Math.min(40, Math.max(0, u - 80)) +
      travelRamp(u - 120, 106, peakSpeed, coastSpeed) +
      coastSpeed * Math.min(84, Math.max(0, u - 226)) +
      travelRamp(u - 310, 150, coastSpeed, 0.029) +
      0.029 * Math.max(0, u - 460);
  }
  function timeAtDistance(target) {
    if (target <= 0) return 0;
    let lo = 0, hi = 300;
    for (let i = 0; i < 40; i++) {
      const t = (lo + hi) / 2;
      if (distance(t) < target) lo = t;
      else hi = t;
    }
    return (lo + hi) / 2;
  }
  const timesByColumn = Array.from({ length: 12 }, (_, x) => impact.start + timeAtDistance(lastColumnDistance - x));

  function quintic(a, b, d, length, va, vb, aa = 0, ab = 0) {
    const z = clamp(d / length), z2 = z * z, z3 = z2 * z, om = 1 - z;
    const s = z3 * (10 - 15 * z + 6 * z2);
    const left = z * om ** 3 * (1 + 3 * z);
    const right = -z3 * om * (4 - 3 * z);
    return a + (b - a) * s + length * (va * left + vb * right) +
      0.5 * length * length * (aa * z2 * om ** 3 + ab * z3 * om * om);
  }
  function strikeHeight(track, d) {
    const { first, second, third } = track;
    const step1 = (second - first) / 2;
    const step2 = (third - second) / (centerDistance - 2);
    const passSlope = step1 && step2 ? 2 * step1 * step2 / (step1 + step2) : 0;
    const bend = -(third - second) * 0.112;
    const exitSlope = -(third - second) / (lastColumnDistance - centerDistance) * 1.15;
    // 三段曲线在接点共用斜率和曲率。中央只有竖直速度归零，横向仍在发力。
    if (d <= 2) return quintic(first, second, d, 2, step1 * 0.92, passSlope);
    if (d <= centerDistance) return quintic(second, third, d - 2, centerDistance - 2, passSlope, 0, 0, bend);
    if (d <= lastColumnDistance) return quintic(third, second, d - centerDistance, lastColumnDistance - centerDistance, 0, exitSlope, bend, 0);
    return second + 7 * exitSlope * Math.tanh((d - lastColumnDistance) / 7);
  }
  function poseTime(motion) {
    const delta = (motion - impact.start) / 22, r = Math.abs(delta);
    if (r >= 1) return motion;
    return impact.start + Math.sign(delta) * 22 * r ** 3 * (6 - 8 * r + 3 * r * r);
  }
  function displayHeight(track, motion) {
    if (motion >= impact.start) return strikeHeight(track, distance(motion - impact.start));
    const p = clamp(motion / entryLevelTime), ease = p ** 3 * (10 + p * (-15 + 6 * p));
    const start = track.first - 3.09 * directionY(track.first);
    return start + (track.first - start) * ease;
  }
  function pose(track, motion) {
    const ground = track.ground;
    const [approachX, offset, yaw, width, scale, roll] = interpolate(poseTime(motion));
    const x = motion < impact.start ? approachX : rightX - distance(motion - impact.start);
    const y = offset * directionY(ground), slope = y / focal, radians = Math.PI / 180;
    const sin = Math.sin(yaw * radians), cos = Math.cos(yaw * radians);
    // 棍轴位于同一条屏幕水平线的投影平面内，两端仍然具有不同的纵深。
    const norm = Math.hypot(cos, sin, slope * sin), upNorm = Math.hypot(1, slope);
    const axis = [cos / norm, -slope * sin / norm, sin / norm];
    const up = [0, 1 / upNorm, slope / upNorm];
    const front = [axis[1] * up[2] - axis[2] * up[1], -axis[0] * up[2], axis[0] * up[1]];
    // 由金箍最外圈的投影直径反求相机距离，整根棒只做一次刚体投影。
    const radius = profile.collarRadius * scale, k = radius * Math.hypot(focal, y);
    const d = (k + Math.hypot(k, width * radius * up[2])) / width;
    const eyeToCap = Math.hypot(d, radius * front[2]) - 0.102 * profile.collarLengthScale * scale * axis[2];
    const headWorld = [(x - 6) * eyeToCap / focal, y * eyeToCap / focal, focal - eyeToCap];
    const world = headWorld.map((v, i) => v - axis[i] * length * scale);
    const screenGround = displayHeight(track, motion) - y;
    return { axis, up, front, world, head: project(headWorld, screenGround), tail: project(world, screenGround),
      scale, roll: roll * radians, focal, ground: screenGround, capWidth: width };
  }

  // 碎格贴着横扫轨迹破裂；位于棒身之外的格子由同一次冲击的金色震纹带到。
  function nearest(p, x, y) {
    const dx = p.head.x - p.tail.x, dy = p.head.y - p.tail.y, span = dx * dx + dy * dy;
    const f = span < 0.00001 ? 1 : clamp(((x - p.tail.x) * dx + (y - p.tail.y) * dy) / span);
    const sx = p.tail.x + f * dx, sy = p.tail.y + f * dy;
    return { sx, sy, f, dist: Math.hypot(x - sx, y - sy) };
  }

  const plans = new WeakMap();
  function plan(effect) {
    if (plans.has(effect)) return plans.get(effect);
    const track = rowTrack(effect.cells);
    const poses = new Map();
    function at(t) {
      if (!poses.has(t)) poses.set(t, pose(track, t));
      return poses.get(t);
    }
    const hits = effect.cells.map(cell => {
      // 演出的标准坐标从右向左；实际棋盘坐标随存档保存。
      const sweepX = effect.direction === 'ltr' ? lastColumnDistance - cell.x : cell.x;
      const x = sweepX + 0.5, y = cell.y + 0.5;
      const crossing = timesByColumn[sweepX], p = at(crossing);
      const n = nearest(p, x, y);
      // 棒头经过这一列后，离轨迹较远的方块由冲击波稍后击碎。
      const delay = Math.min(34, Math.max(0, n.dist - (p.capWidth * 0.45 + 0.15)) * 17);
      const elapsed = elapsedAt(crossing + delay);
      const d = lastColumnDistance - sweepX, dd = 0.012;
      const rise = (strikeHeight(track, d + dd) - strikeHeight(track, Math.max(0, d - dd))) /
        (d < dd ? dd : 2 * dd);
      const norm = Math.hypot(1, rise);
      return { cell, sweepX, elapsed, world: clock(elapsed).world, ...n, nose: sweepX === lastColumnDistance && delay === 0,
        vx: -1 / norm, vy: rise / norm };
    });
    const first = hits.reduce((best, hit) => !best || hit.elapsed < best.elapsed ? hit : best, null);
    const result = { track, ground: track.ground, hits, first, firstHit: first?.elapsed ?? Infinity };
    plans.set(effect, result);
    return result;
  }

  return { length, profile, impact, trail, endTime, pose, project, clock, plan, directionY, clamp, smooth, distance, timeAtDistance, rowTrack, strikeHeight };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = JellySweep;
