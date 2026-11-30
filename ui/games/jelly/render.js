/* 棋盘、暂存、下一块和道具图标共享同套 Canvas 绘制函数。 */
const JellyRender = (() => {
  'use strict';

  const { COLS, ROWS, PREVIEW_COUNT, COLORS, PIECES, CLEAR_TIME, FILL_COLOR, PW_STYLE, pwPos, ghostCells } = JellyRules;

  function roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    if (ctx.roundRect) { ctx.roundRect(x, y, w, h, r); return; }
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function block(ctx, px, py, size, color, alpha = 1) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    roundRect(ctx, px + 1, py + 1, size - 2, size - 2, Math.max(3, size * 0.16));
    ctx.fill();

    ctx.fillStyle = 'rgba(255,255,255,0.26)';
    roundRect(ctx, px + size * 0.16, py + size * 0.12, size * 0.68, size * 0.16, size * 0.08);
    ctx.fill();

    ctx.fillStyle = 'rgba(0,0,0,0.18)';
    roundRect(ctx, px + size * 0.16, py + size * 0.74, size * 0.68, size * 0.14, size * 0.07);
    ctx.fill();
    ctx.globalAlpha = 1;
  }

  function ghostBlock(ctx, px, py, size, color, kind) {
    ctx.globalAlpha = 0.32;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.5;
    roundRect(ctx, px + 1.5, py + 1.5, size - 3, size - 3, Math.max(3, size * 0.16));
    ctx.stroke();
    ctx.globalAlpha = 1;
    if (kind) drawGhostPowerup(ctx, px, py, size, kind);
  }

  function arrowPath(ctx, cx, cy, size) {
    const s = size * 0.27;
    ctx.beginPath();
    ctx.moveTo(cx, cy - s);
    ctx.lineTo(cx + s, cy + s * 0.2);
    ctx.lineTo(cx + s * 0.45, cy + s * 0.2);
    ctx.lineTo(cx + s * 0.45, cy + s);
    ctx.lineTo(cx - s * 0.45, cy + s);
    ctx.lineTo(cx - s * 0.45, cy + s * 0.2);
    ctx.lineTo(cx - s, cy + s * 0.2);
    ctx.closePath();
  }

  function bombFusePath(ctx, cx, cy, size) {
    ctx.beginPath();
    ctx.moveTo(cx + size * 0.08, cy - size * 0.15);
    ctx.quadraticCurveTo(cx + size * 0.24, cy - size * 0.32, cx + size * 0.16, cy - size * 0.42);
  }

  function fillPlus(ctx, cx, cy, size) {
    const g = size * 0.17;
    ctx.fillRect(cx - g, cy - size * 0.045, g * 2, size * 0.09);
    ctx.fillRect(cx - size * 0.045, cy - g, size * 0.09, g * 2);
  }

  // 幽灵仅画轻底色和静态标记。实体与预览仍使用带动效的 drawPowerup。
  function drawGhostPowerup(ctx, px, py, size, kind) {
    const style = PW_STYLE[kind];
    if (!style) return;
    const cx = px + size / 2;
    const cy = py + size / 2;
    ctx.save();
    ctx.globalAlpha = 0.13;
    ctx.fillStyle = style.glow;
    roundRect(ctx, px + 2, py + 2, size - 4, size - 4, size * 0.14);
    ctx.fill();
    ctx.globalAlpha = 0.67;
    ctx.fillStyle = style.color;
    ctx.strokeStyle = style.glow;
    ctx.lineWidth = Math.max(1, size * 0.065);
    if (kind === 'up') {
      arrowPath(ctx, cx, cy, size);
      ctx.fill();
    } else if (kind === 'bomb') {
      ctx.beginPath();
      ctx.arc(cx, cy + size * 0.07, size * 0.27, 0, Math.PI * 2);
      ctx.stroke();
      bombFusePath(ctx, cx, cy, size);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx + size * 0.16, cy - size * 0.44, size * 0.065, 0, Math.PI * 2);
      ctx.fill();
    } else if (kind === 'fill') {
      ctx.setLineDash([size * 0.1, size * 0.07]);
      roundRect(ctx, cx - size * 0.24, cy - size * 0.24, size * 0.48, size * 0.48, size * 0.08);
      ctx.stroke();
      fillPlus(ctx, cx, cy, size);
    } else {
      ctx.font = `800 ${size * 0.62}px "Segoe UI", Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(style.text, cx, cy + size * 0.04);
    }
    ctx.restore();
  }

  // 补充道具的"时隐时现"：整格亮度在 0.38~1 之间呼吸
  function pwBlink(kind) {
    return kind === 'fill' ? 0.38 + 0.62 * (0.5 + 0.5 * Math.sin(performance.now() / 1000 * 4.2)) : 1;
  }

  // 在方块格子上叠加道具标记：朝外脉动的闪光光晕 + 文字/箭头。
  // repaint 用于补回方块底色——光晕只留在外侧，格子本身的颜色与同一方块的其它格完全一致
  function drawPowerup(ctx, px, py, size, kind, repaint) {
    const st = PW_STYLE[kind];
    if (!st) return;
    const t = performance.now() / 1000;
    const pulse = 0.5 + 0.5 * Math.sin(t * 5.5);
    const glow = st.glow === 'rainbow' ? `hsl(${Math.round((t * 140) % 360)} 100% 60%)` : st.glow;
    const rr = Math.max(3, size * 0.16);
    const lw = Math.max(1.5, size * 0.07);
    const a0 = ctx.globalAlpha;

    // 1) 闪光：沿格子边缘的发光描边，亮度随时间脉动
    ctx.save();
    ctx.shadowColor = glow;
    ctx.shadowBlur = size * (0.35 + 0.45 * pulse);
    ctx.strokeStyle = glow;
    ctx.lineWidth = lw;
    ctx.globalAlpha = a0 * (0.55 + 0.45 * pulse);
    roundRect(ctx, px + 1.5, py + 1.5, size - 3, size - 3, rr);
    ctx.stroke();
    ctx.stroke();
    ctx.restore();

    // 2) 补回方块底色（光晕只留在外侧），再描一圈边让标记更清楚
    if (repaint) repaint();

    // 炸弹 / 补充：专属格子本体 + 图标（覆盖在补回的底色之上），画完直接返回
    if (kind === 'bomb' || kind === 'fill' || kind === 'p1' || kind === 'p2') {
      ctx.save();
      const cx = px + size / 2;
      const cy = py + size / 2;
      if (kind === 'p1' || kind === 'p2') {
        // 增行道具：红色亮面本体 + 白色 +N
        const grad = ctx.createLinearGradient(px, py, px, py + size);
        grad.addColorStop(0, '#ff7b6b');
        grad.addColorStop(0.5, '#e63a32');
        grad.addColorStop(1, '#a51612');
        ctx.globalAlpha = a0;
        ctx.fillStyle = grad;
        roundRect(ctx, px + 1.5, py + 1.5, size - 3, size - 3, rr);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.28)';
        roundRect(ctx, px + size * 0.18, py + size * 0.13, size * 0.64, size * 0.14, size * 0.07);
        ctx.fill();
        ctx.font = `800 ${size * 0.5}px "Segoe UI", Arial, sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.shadowColor = '#ff9a8a';
        ctx.shadowBlur = size * 0.28;
        ctx.fillStyle = '#ffffff';
        ctx.fillText(st.text, cx, cy + size * 0.04);
        ctx.shadowBlur = 0;
        ctx.strokeStyle = glow;
        ctx.globalAlpha = a0 * (0.5 + 0.5 * pulse);
        ctx.lineWidth = lw;
        roundRect(ctx, px + 1.5, py + 1.5, size - 3, size - 3, rr);
        ctx.stroke();
      } else if (kind === 'bomb') {
        // 绿色炸弹本体：亮绿渐变 + 高光
        const grad = ctx.createLinearGradient(px, py, px, py + size);
        grad.addColorStop(0, '#4ade80');
        grad.addColorStop(0.5, '#22c55e');
        grad.addColorStop(1, '#14532d');
        ctx.globalAlpha = a0;
        ctx.fillStyle = grad;
        roundRect(ctx, px + 1.5, py + 1.5, size - 3, size - 3, rr);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        roundRect(ctx, px + size * 0.18, py + size * 0.13, size * 0.64, size * 0.14, size * 0.07);
        ctx.fill();
        // 炸弹核心：深绿圆球 + 黄绿引信火花
        ctx.shadowColor = '#a3e635';
        ctx.shadowBlur = size * (0.3 + 0.25 * pulse);
        ctx.fillStyle = '#0b2e18';
        ctx.beginPath();
        ctx.arc(cx, cy + size * 0.07, size * 0.27, 0, Math.PI * 2);
        ctx.fill();
        ctx.shadowBlur = 0;
        ctx.strokeStyle = '#bef264';
        ctx.lineWidth = Math.max(1.5, size * 0.06);
        bombFusePath(ctx, cx, cy, size);
        ctx.stroke();
        ctx.fillStyle = '#ecfccb';
        ctx.shadowColor = '#a3e635';
        ctx.shadowBlur = size * 0.35;
        ctx.beginPath();
        ctx.arc(cx + size * 0.16, cy - size * 0.44, size * (0.05 + 0.035 * pulse), 0, Math.PI * 2);
        ctx.fill();
        // 外圈描边
        ctx.shadowBlur = 0;
        ctx.strokeStyle = glow;
        ctx.globalAlpha = a0 * (0.5 + 0.5 * pulse);
        ctx.lineWidth = lw;
        roundRect(ctx, px + 1.5, py + 1.5, size - 3, size - 3, rr);
        ctx.stroke();
      } else {
        // 米白本体
        ctx.globalAlpha = a0;
        ctx.fillStyle = '#f6f0e2';
        roundRect(ctx, px + 1.5, py + 1.5, size - 3, size - 3, rr);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.7)';
        roundRect(ctx, px + size * 0.18, py + size * 0.13, size * 0.64, size * 0.14, size * 0.07);
        ctx.fill();
        // 补充图标：一个带虚线边框的"＋"（表示补格）
        ctx.strokeStyle = '#c9a227';
        ctx.lineWidth = Math.max(1.5, size * 0.07);
        ctx.globalAlpha = a0 * (0.65 + 0.35 * pulse);
        ctx.setLineDash([size * 0.1, size * 0.07]);
        roundRect(ctx, cx - size * 0.24, cy - size * 0.24, size * 0.48, size * 0.48, size * 0.08);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = '#b9891f';
        ctx.globalAlpha = a0;
        fillPlus(ctx, cx, cy, size);
        ctx.strokeStyle = glow;
        ctx.globalAlpha = a0 * (0.5 + 0.5 * pulse);
        ctx.lineWidth = lw;
        roundRect(ctx, px + 1.5, py + 1.5, size - 3, size - 3, rr);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    ctx.save();
    ctx.strokeStyle = glow;
    ctx.globalAlpha = a0 * (0.6 + 0.4 * pulse);
    ctx.lineWidth = lw;
    roundRect(ctx, px + 1.5, py + 1.5, size - 3, size - 3, rr);
    ctx.stroke();

    // 3) 文字 / 箭头：深色描边保证在任何方块底色上都看得清
    ctx.globalAlpha = a0;
    ctx.shadowBlur = size * 0.25;
    ctx.shadowColor = glow;
    ctx.fillStyle = st.color;
    ctx.lineJoin = 'round';
    const cx = px + size / 2;
    const cy = py + size / 2;
    if (kind === 'up') {
      arrowPath(ctx, cx, cy, size);
      ctx.stroke();
      ctx.fill();
    } else {
      ctx.font = `800 ${size * 0.62}px "Segoe UI", Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = Math.max(2, size * 0.12);
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.strokeText(st.text, cx, cy + size * 0.04);
      ctx.fillText(st.text, cx, cy + size * 0.04);
    }
    ctx.restore();
  }

  function drawPieceIn(ctx, spec, boxW, boxH, cell, alpha, offsetY = 0) {
    const type = typeof spec === 'string' ? spec : spec.type;
    const shape = PIECES[type][0];
    let minX = 9, maxX = -1, minY = 9, maxY = -1;
    shape.forEach((row, y) => row.forEach((v, x) => {
      if (!v) return;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }));
    const w = (maxX - minX + 1) * cell;
    const h = (maxY - minY + 1) * cell;
    const ox = (boxW - w) / 2;
    const oy = offsetY + (boxH - h) / 2;

    ctx.globalAlpha = alpha;
    shape.forEach((row, y) => row.forEach((v, x) => {
      if (!v) return;
      const px = ox + (x - minX) * cell;
      const py = oy + (y - minY) * cell;
      const pkind = (spec.pw && spec.pw.sy === y && spec.pw.sx === x) ? spec.pw.kind : null;
      const blink = pkind ? pwBlink(pkind) : 1;
      ctx.save();
      ctx.globalAlpha *= blink;
      miniCell(ctx, px, py, cell, COLORS[type], alpha);
      if (pkind) drawPowerup(ctx, px, py, cell, pkind, () => miniCell(ctx, px, py, cell, COLORS[type], alpha));
      ctx.restore();
    }));
    ctx.globalAlpha = 1;
  }

  // 预览面板里的一个格子（比棋盘上的方块更简洁：只有底色 + 高光）
  function miniCell(ctx, px, py, cell, color, alpha = 1) {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = color;
    roundRect(ctx, px + 1, py + 1, cell - 2, cell - 2, cell * 0.18);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.24)';
    roundRect(ctx, px + cell * 0.16, py + cell * 0.12, cell * 0.68, cell * 0.16, cell * 0.08);
    ctx.fill();
  }

  function create(getScene, getPreview) {
    const boardCv = document.getElementById('board');
    const bctx = boardCv.getContext('2d');
    const holdCv = document.getElementById('hold');
    const hctx = holdCv.getContext('2d');
    const nextCv = document.getElementById('next');
    const nctx = nextCv.getContext('2d');
    const previewHeight = PREVIEW_COUNT * 66 + 2;

    function fitCanvas(cv, w, h) {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
      const ctx = cv.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      return ctx;
    }

    let bctxReady = false;
    function layout() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = boardCv.getBoundingClientRect();
      boardCv.width = Math.round(rect.width * dpr);
      boardCv.height = Math.round(rect.height * dpr);
      bctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      fitCanvas(holdCv, 110, 72);
      fitCanvas(nextCv, 110, previewHeight);
      bctxReady = true;
      drawMini(); // 重设尺寸会清空画布，必须重绘 NEXT/HOLD 预览
      draw();
    }

    function draw() {
      if (!bctxReady) return;
      const { board, piece, clearing, over, shake, punch, particles, rings, labels, flash, countdown } = getScene();
      const w = boardCv.width / (Math.min(window.devicePixelRatio || 1, 2));
      const h = boardCv.height / (Math.min(window.devicePixelRatio || 1, 2));
      const cw = w / COLS;
      const ch = h / ROWS;

      bctx.setTransform(1, 0, 0, 1, 0, 0);
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      bctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      bctx.clearRect(0, 0, w, h);

      // 背景网格点
      bctx.fillStyle = 'rgba(255,255,255,0.075)';
      for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
          bctx.fillRect(x * cw + cw / 2 - 0.9, y * ch + ch / 2 - 0.9, 1.8, 1.8);
        }
      }

      if (shake.t > 0) {
        const k = shake.t / shake.life;
        bctx.translate(
          (Math.random() - 0.5) * shake.amp * 2 * k,
          (Math.random() - 0.5) * shake.amp * 2 * k
        );
      }
      if (punch > 0) bctx.translate(0, punch);

      // 已固定方块
      for (let y = 0; y < ROWS; y++) {
        for (let x = 0; x < COLS; x++) {
          const cell = board[y][x];
          if (!cell) continue;
          const isClear = clearing && clearing.cells && clearing.cells.has(y * COLS + x);
          const dy = cell.oy || 0;
          const py = (y + dy) * ch;
          const blink = pwBlink(cell.pw);
          const born = cell.born || 0;
          if (Math.abs(dy) > 0.003 && !cell.parked) {
            const sq = Math.max(-0.22, Math.min(0.24, dy * 0.6));
            bctx.save();
            bctx.translate(x * cw + cw / 2, py + ch / 2);
            bctx.scale(1 + sq * 0.5, 1 - sq);
            bctx.globalAlpha *= blink;
            block(bctx, -cw / 2, -ch / 2, cw, cell.c, isClear ? 0.95 : 1);
            if (cell.pw) drawPowerup(bctx, -cw / 2, -ch / 2, cw, cell.pw, () => block(bctx, -cw / 2, -ch / 2, cw, cell.c, isClear ? 0.95 : 1));
            bctx.restore();
          } else {
            bctx.save();
            bctx.globalAlpha *= blink;
            if (born > 0) {
              const s = 0.55 + 0.45 * (1 - born);
              bctx.translate(x * cw + cw / 2, py + ch / 2);
              bctx.scale(s, s);
              bctx.translate(-(x * cw + cw / 2), -(py + ch / 2));
            }
            block(bctx, x * cw, py, cw, cell.c, isClear ? 0.95 : 1);
            if (cell.pw) drawPowerup(bctx, x * cw, py, cw, cell.pw, () => block(bctx, x * cw, py, cw, cell.c, isClear ? 0.95 : 1));
            bctx.restore();
          }
          if (isClear) {
            bctx.fillStyle = `rgba(255,255,255,${0.5 * (clearing.t / CLEAR_TIME)})`;
            bctx.fillRect(x * cw, py, cw, ch);
            if (clearing.sticky && clearing.sticky.has(y * COLS + x)) {
              const k = clearing.t / CLEAR_TIME;
              bctx.strokeStyle = `rgba(255,143,208,${0.55 + 0.45 * Math.sin(k * 26)})`;
              bctx.lineWidth = 2;
              bctx.strokeRect(x * cw + 1.5, py + 1.5, cw - 3, ch - 3);
            }
          }
        }
      }

      // 幽灵 + 当前方块
      if (piece && !over && !clearing) {
        // 幽灵 = 流淌之后的真实落点（不是直线下落的位置）
        // 先让棋子整体落到底，再算坍塌；否则幽灵会把方块"溶解"成别的形状
        ghostCells(board, piece).forEach((c) => ghostBlock(bctx, c.x * cw, c.y * ch, cw, COLORS[piece.type], c.pw));
        const shape = PIECES[piece.type][piece.rot];
        const [pwy, pwx] = piece.pw ? pwPos(piece.type, piece.rot, piece.pw) : [-1, -1];
        for (let y = 0; y < shape.length; y++) {
          for (let x = 0; x < shape[y].length; x++) {
            if (!shape[y][x]) continue;
            const bx = piece.x + x;
            const by = piece.y + y;
            if (by < 0) continue;
            const pblink = (y === pwy && x === pwx) ? pwBlink(piece.pw && piece.pw.kind) : 1;
            bctx.save();
            bctx.globalAlpha *= pblink;
            block(bctx, bx * cw, by * ch, cw, COLORS[piece.type]);
            if (y === pwy && x === pwx) drawPowerup(bctx, bx * cw, by * ch, cw, piece.pw.kind, () => block(bctx, bx * cw, by * ch, cw, COLORS[piece.type]));
            bctx.restore();
          }
        }
      }

      // 粒子（叠加混合，暗底更亮）
      bctx.globalCompositeOperation = 'lighter';
      for (const p of particles) {
        const a = 1 - p.t / p.life;
        if (a <= 0) continue;
        const s = p.size * cw;
        bctx.globalAlpha = a;
        bctx.fillStyle = p.c;
        bctx.fillRect(p.x * cw - s / 2, p.y * ch - s / 2, s, s);
      }
      // 爆炸冲击波环
      for (const r of rings) {
        if (r.t < 0) continue;
        const k = r.t / r.life;
        bctx.globalAlpha = (1 - k) * 0.85;
        bctx.strokeStyle = r.c;
        bctx.lineWidth = Math.max(1.5, (1 - k) * cw * 0.4);
        const rad = (0.4 + k * 4.2) * cw;
        bctx.beginPath();
        bctx.arc(r.x * cw, r.y * ch, rad, 0, Math.PI * 2);
        bctx.stroke();
      }
      bctx.globalAlpha = 1;
      bctx.globalCompositeOperation = 'source-over';

      // 飘字
      bctx.textAlign = 'center';
      bctx.textBaseline = 'middle';
      for (const l of labels) {
        if (l.delay > 0) continue;
        const k = l.t / l.life;
        const alpha = k < 0.6 ? 1 : Math.max(0, 1 - (k - 0.6) / 0.4);
        const fs = Math.max(15, cw * 0.66 * l.size);
        const y = Math.max(fs * 0.8, Math.min(h - fs * 1.4, l.row * ch - 36 * k));
        bctx.globalAlpha = alpha;
        bctx.shadowColor = 'rgba(0,0,0,0.8)';
        bctx.shadowBlur = 12;
        bctx.font = `700 ${fs}px Bahnschrift, "Segoe UI", sans-serif`;
        bctx.fillStyle = l.color;
        bctx.fillText(l.text, w / 2, y);
        if (l.sub) {
          bctx.font = `600 ${fs * 0.5}px Bahnschrift, "Segoe UI", sans-serif`;
          bctx.fillStyle = 'rgba(255,255,255,0.72)';
          bctx.fillText(l.sub, w / 2, y + fs * 0.78);
        }
        bctx.shadowBlur = 0;
        bctx.globalAlpha = 1;
      }
      bctx.textAlign = 'start';
      bctx.textBaseline = 'alphabetic';

      // 命中白闪
      if (flash > 0) {
        bctx.fillStyle = `rgba(255,255,255,${Math.min(0.55, flash * 0.55)})`;
        bctx.fillRect(0, 0, w, h);
      }

      // 开局倒数
      if (countdown > -420) {
        const n = countdown > 0 ? Math.ceil(countdown / 1000) : 0;
        const p = n > 0 ? 1 - (countdown % 1000) / 1000 : 1 + countdown / 420;
        const txt = n > 0 ? String(n) : 'GO!';
        const scale = n > 0 ? 1.35 - 0.35 * p : 0.92 + 0.28 * p;
        const alpha = n > 0 ? 1 - 0.5 * p * p * p : 1 - p;

        bctx.fillStyle = 'rgba(5,7,11,0.5)';
        bctx.fillRect(0, 0, w, h);
        bctx.textAlign = 'center';
        bctx.textBaseline = 'middle';
        bctx.globalAlpha = alpha;
        bctx.font = `700 ${Math.max(40, cw * 2.4 * scale)}px Bahnschrift, "Segoe UI", sans-serif`;
        bctx.shadowColor = n > 0 ? 'rgba(77,212,255,0.55)' : 'rgba(255,209,102,0.6)';
        bctx.shadowBlur = 26;
        bctx.fillStyle = n > 0 ? '#eafcff' : '#ffd166';
        bctx.fillText(txt, w / 2, h * 0.44);
        bctx.shadowBlur = 0;
        bctx.globalAlpha = 1;
        bctx.textAlign = 'start';
        bctx.textBaseline = 'alphabetic';
      }

      bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function drawMini() {
      const { queue, holdSpec, canHold } = getPreview();
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      hctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      hctx.clearRect(0, 0, 110, 72);
      if (holdSpec) drawPieceIn(hctx, holdSpec, 110, 72, 20, canHold ? 1 : 0.4);

      nctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      nctx.clearRect(0, 0, 110, previewHeight);
      // 下一块放最底部，越往后越往上
      queue.slice(0, PREVIEW_COUNT).forEach((t, i) => {
        drawPieceIn(nctx, t, 110, 64, 16, i === 0 ? 1 : 0.6, (PREVIEW_COUNT - 1 - i) * 66);
      });
    }

    return { draw, drawMini, layout };
  }

  return { create, block, drawPowerup, pwBlink };
})();
