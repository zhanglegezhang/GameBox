// 在真实 Chromium 中加载完整游戏页面，驱动主循环、输入和 Canvas。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { execFileSync } = require('node:child_process');
const { gameFile, instrumentGame, seededRandom } = require('./jelly-test');

function findBrowser() {
  if (process.env.GAMEBOX_BROWSER) {
    if (fs.existsSync(process.env.GAMEBOX_BROWSER)) return process.env.GAMEBOX_BROWSER;
    throw new Error('GAMEBOX_BROWSER 指定的浏览器不存在');
  }
  const roots = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  const paths = roots.flatMap(root => [
    path.join(root, 'Microsoft/Edge/Application/msedge.exe'),
    path.join(root, 'Google/Chrome/Application/chrome.exe')
  ]);
  const browser = paths.find(file => fs.existsSync(file));
  if (!browser) throw new Error('未找到 Edge 或 Chrome，可用 GAMEBOX_BROWSER 指定可执行文件');
  return browser;
}

const browser = findBrowser();
const SRC = path.dirname(gameFile);
const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gamebox-smoke-'));
const DIR = path.join(tempRoot, 'jelly');
process.on('exit', () => {
  try { fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
  catch (error) { console.warn('测试目录尚被浏览器占用：', DIR, error.message); }
});
fs.cpSync(SRC, DIR, { recursive: true });
fs.copyFileSync(path.join(__dirname, '../ui/games/session.js'), path.join(tempRoot, 'session.js'));
fs.writeFileSync(path.join(DIR, 'game.js'), instrumentGame(fs.readFileSync(gameFile, 'utf8')));

// 2) 页面：先装错误捕获，再加载游戏，最后跑测试驱动
let html = fs.readFileSync(path.join(SRC, 'index.html'), 'utf8');
const errHook = `<script>
window.__SMOKE_ERRORS__ = [];
Math.random = (${seededRandom.toString()})(20261130);
window.__soundNodes = 0;
for (const type of [window.OscillatorNode, window.AudioBufferSourceNode]) {
  if (!type) continue;
  const start = type.prototype.start;
  type.prototype.start = function(...args) {
    window.__soundNodes++;
    return start.apply(this, args);
  };
}
window.onerror = function(msg, src, line, col){ window.__SMOKE_ERRORS__.push(String(msg)+' @'+line+':'+col); };
window.addEventListener('unhandledrejection', function(e){ window.__SMOKE_ERRORS__.push('unhandledrejection: '+e.reason); });
</script>`;
html = html.replace('</head>', errHook + '\n</head>');

// Runs inside the browser. Read the normal board canvas after the game's own draw call.
function checkGhostPixels(game, canvas, log) {
  const context = canvas.getContext('2d');
  const pixelCell = (column, row) => {
    const left = Math.ceil(column * canvas.width / game.COLS) + 1;
    const top = Math.ceil(row * canvas.height / game.ROWS) + 1;
    const right = Math.floor((column + 1) * canvas.width / game.COLS) - 1;
    const bottom = Math.floor((row + 1) * canvas.height / game.ROWS) - 1;
    return context.getImageData(left, top, right - left, bottom - top).data;
  };
  const same = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);
  const original = { board: game.board, piece: game.piece, countdown: game.countdown };
  const clockDescriptor = Object.getOwnPropertyDescriptor(performance, 'now');
  let now = 0;
  function render(kind, time) {
    now = time;
    game.piece = { type: 'I', rot: 0, x: 2, y: 0, pw: kind ? { sy: 1, sx: 0, kind } : null };
    game.draw();
  }
  try {
    Object.defineProperty(performance, 'now', { configurable: true, value: () => now });
    game.countdown = -500;
    game.board = game.emptyBoard();
    game.board[21][5] = { c: '#aaa', pw: null, oy: 0, ov: 0 };
    // Single-point support leaves x=5 at row 20. The other three land on row 23.
    render(null, 0);
    const unmarked = pixelCell(2, 23);
    const otherLandings = [[3, 23], [4, 23], [5, 20]];
    const ordinaryCells = otherLandings.map(([x, y]) => pixelCell(x, y));
    const icons = [];
    let otherCellsUnchanged = true;
    for (const kind of ['up', 'm1', 'm2', 'm3', 'm4', 'bomb', 'fill', 'p1', 'p2']) {
      render(kind, 0);
      const icon = pixelCell(2, 23);
      const liveIcon = kind === 'fill' ? pixelCell(2, 1) : null;
      icons.push(icon);
      otherCellsUnchanged &&= otherLandings.every(([x, y], i) => same(pixelCell(x, y), ordinaryCells[i]));
      log('幽灵道具 ' + kind + ' 显示在断裂后的目标格', !same(icon, unmarked));
      let stable = true;
      let liveChanged = false;
      for (const time of [337, 1031]) {
        render(kind, time);
        stable &&= same(pixelCell(2, 23), icon);
        if (liveIcon && !same(pixelCell(2, 1), liveIcon)) liveChanged = true;
      }
      log('幽灵道具 ' + kind + ' 在三个动画时刻像素一致', stable);
      if (liveIcon) log('当前方块的补充道具仍有动画', liveChanged);
    }
    log('九种幽灵图标可由实际像素区分', icons.every((a, i) => icons.slice(i + 1).every(b => !same(a, b))));
    log('断裂后的其他三个幽灵格保持普通样式', otherCellsUnchanged);

    const edge = (col, row) => context.getImageData(Math.round(col * canvas.width / 12) - 1,
      Math.round((row + 0.5) * canvas.height / 24) - 3, 3, 7).data;
    const paired = (sx, time, kind = 'sweep') => {
      now = time;
      game.piece.pw = { sy: 1, sx, kind, other: { sy: 1, sx: sx + 1 } };
      game.draw();
    };
    render(null, 0);
    const plainSeam = edge(3, 23);
    paired(0, 0);
    const linkedSeam = edge(3, 23), crown = pixelCell(2, 23), armor = pixelCell(3, 23);
    log('相邻幽灵两个中心图案不同，接缝画出短金链',
      !same(linkedSeam, plainSeam) && !same(crown, armor) && !same(crown, unmarked));
    paired(0, 793);
    log('双格幽灵和金链保持静止', same(linkedSeam, edge(3, 23)) && same(crown, pixelCell(2,23)) && same(armor,pixelCell(3,23)));
    paired(0,0,'bajie');
    const rakeIcon = pixelCell(2,23), helmIcon = pixelCell(3,23);
    log('钉耙和正面钢盔绘制到各自落点，与金冠金甲可区分',
      !same(rakeIcon,helmIcon) && !same(rakeIcon,crown) && !same(helmIcon,armor) && !same(rakeIcon,unmarked));
    paired(0,793,'bajie');
    log('八戒两格幽灵图标平稳',same(rakeIcon,pixelCell(2,23)) && same(helmIcon,pixelCell(3,23)));
    render(null, 0);
    const splitSeam = edge(5, 23), upper = pixelCell(5,20), lower = pixelCell(4,23);
    paired(2, 0);
    log('断开的两格各在真实预测高度绘制，接缝没有残链', same(splitSeam, edge(5,23)) &&
      !same(upper,pixelCell(5,20)) && !same(lower,pixelCell(4,23)));

    // Use the same capped board for both renders, so settled power-up visuals cancel out.
    for (const x of [8, 9, 10]) game.board[23][x] = { c: '#aaa', pw: 'm1', oy: 0, ov: 0 };
    render(null, 337);
    const cappedBaseline = pixelCell(2, 23);
    const capHidesIcons = ['up', 'm1', 'm2', 'm3', 'm4', 'bomb', 'fill', 'p1', 'p2'].every(kind => {
      render(kind, 337);
      return same(pixelCell(2, 23), cappedBaseline);
    });
    log('棋盘已有三个道具时九种预排标记都与普通幽灵像素一致', capHidesIcons);
    const cappedSeam = edge(3,23), cappedSecond = pixelCell(3,23);
    paired(0,337);
    log('上限同时隐藏披挂的两半和金链', same(pixelCell(2,23), cappedBaseline) &&
      same(pixelCell(3,23),cappedSecond) && same(edge(3,23), cappedSeam));
    paired(0,337,'bajie');
    log('上限也隐藏钉耙、钢盔和金链',same(pixelCell(2,23),cappedBaseline) &&
      same(pixelCell(3,23),cappedSecond) && same(edge(3,23),cappedSeam));
  } finally {
    if (clockDescriptor) Object.defineProperty(performance, 'now', clockDescriptor);
    else delete performance.now;
    Object.assign(game, original);
    game.draw();
  }
}

function checkSweepPixels(game, canvas, log) {
  const saved = { board: game.board, piece: game.piece, countdown: game.countdown };
  const effect = { t: 0, cells: [1,10].map(x => ({ x, y: 12, c: '#8263cc' })) };
  const { hits, firstHit } = JellySweep.plan(effect);
  const ctx = canvas.getContext('2d'), cw = canvas.width / 12, ch = canvas.height / 24;
  const staff = document.createElement('canvas');
  const unit = 50;
  staff.width = 12 * unit; staff.height = 24 * unit;
  const pen = staff.getContext('2d', { willReadFrequently: true });
  const drawStaff = JellyStaff.draw;
  let pose, reveal, transform, drawCount = 0;
  JellyStaff.draw = function(board, p, w, h, material) {
    transform = board.getTransform();
    pose = p; reveal = material; drawCount++;
    return drawStaff(board, p, w, h, material);
  };
  function frame(t) { effect.t = t; game.draw(); }
  function mesh(t) {
    frame(t);
    pen.clearRect(0, 0, staff.width, staff.height);
    drawStaff(pen, pose, unit, unit, reveal);
    return pen.getImageData(0, 0, staff.width, staff.height).data;
  }
  function thickness(pixels, left, right) {
    let top = staff.height, bottom = -1;
    for (let y = 0; y < staff.height; y++) for (let x = Math.ceil(left * unit); x < right * unit; x++) {
      if (pixels[(y * staff.width + x) * 4 + 3] > 14) {
        top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
    }
    return Math.max(0, bottom - top + 1) / unit;
  }
  const same = (a, b) => a.every((v, i) => v === b[i]);
  const sample = (x, y) => [...ctx.getImageData(Math.floor(x * cw), Math.floor(y * ch), 1, 1).data];
  try {
    Object.assign(game, { board: game.emptyBoard(), piece: null, countdown: -500 });
    game.sweeps.push(effect);
    frame(10); const invisible = drawCount === 0;
    frame(90); const early = [...reveal];
    frame(335);
    log('入场先隐身，金箍边缘先于棍身显现', invisible && early[0] > early[1] &&
      early[1] < 0.05 && early[3] === 0 && reveal.every(v => v === 1));
    const approach = [];
    for (let t = 225; t < 628; t += 5) {
      frame(t);
      approach.push({ head: pose.head.x, tail: pose.tail.x, width: pose.capWidth });
    }
    log('蓄势直至右端停点，棒头和棒尾持续向右，迎面放大后顺势收回',
      approach.every((p, i) => !i || (p.head > approach[i-1].head && p.tail > approach[i-1].tail)) &&
      approach.every((p, i) => !i || (225 + i*5 <= 515 ? p.width > approach[i-1].width : p.width < approach[i-1].width)));
    const peak = mesh(515);
    const head = thickness(peak, pose.head.x - 1.4, 12);
    const tail = thickness(peak, pose.tail.x - 0.05, pose.tail.x + 0.12);
    log('峰值棒头约 2.4 格，棍尾约 0.3 格，金箍棒水平贯穿半幅场地',
      Math.abs(head - 2.4) < 0.12 && tail > 0.21 && tail < 0.42 &&
      Math.abs(pose.head.y - pose.tail.y) < 0.00001 && pose.head.x - pose.tail.x > 6,
      '画布实测 ' + head.toFixed(2) + ' / ' + tail.toFixed(2) + ' 格');
    const midX = Math.floor((pose.tail.x * 0.68 + pose.head.x * 0.32) * unit);
    const midY = Math.floor(pose.head.y * unit);
    const bodyAlpha = peak[4 * (midY * staff.width + midX) + 3] / 255;
    log('棒身半透明，可透出底色', bodyAlpha > 0.04 && bodyAlpha < 0.40);
    log('击中时棒头停住 106ms，随后反向发力', same(mesh(638), mesh(728)) && !same(mesh(728), mesh(780)));

    frame(0); const left = sample(1.5, 12.5), right = sample(10.5, 12.5);
    const hitRight = hits.find(h => h.cell.x === 10), hitLeft = hits.find(h => h.cell.x === 1);
    const mid = 875;
    frame(mid);
    log('右端为空时，经过空列才击碎右边的实格，左格随后破裂',
      firstHit === hitRight.elapsed && firstHit > JellySweep.impact.start + JellySweep.impact.duration &&
      firstHit < mid && mid < hitLeft.elapsed &&
      !same(right, sample(10.5, 12.5)) && same(left, sample(1.5, 12.5)));
    // 右端这块被向左击碎，跟踪真实画布里飞出原格的紫色碎片。
    let outside = 0;
    const x0 = Math.ceil(6 * cw), top = Math.ceil(10 * ch), w = Math.floor(4 * cw), h = Math.ceil(5 * ch);
    const data = ctx.getImageData(x0, top, w, h).data;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i+3] > 100 && Math.abs(data[i] - 130) < 5 && Math.abs(data[i+2] - 204) < 5) outside++;
    }
    log('原色碎片飞出原格', outside > 3, '外侧碎片像素 ' + outside);
    const mirrored = { ...effect, kind:'sweep', direction:'ltr', t:0 };
    game.sweeps[0] = mirrored;
    game.draw(); const wholeRight = sample(10.5,12.5), wholeLeft = sample(1.5,12.5);
    mirrored.t = mid; game.draw();
    log('反向动作在真实棋盘镜像金箍棒，左侧先碎、右侧仍完整',
      transform.a < 0 && !same(wholeLeft,sample(1.5,12.5)) && same(wholeRight,sample(10.5,12.5)));
    const mirroredData = ctx.getImageData(Math.ceil(2*cw),top,w,h).data;
    let flyingRight = 0;
    for (let i=0; i<mirroredData.length; i+=4) {
      if (mirroredData[i+3] > 100 && Math.abs(mirroredData[i]-130)<5 && Math.abs(mirroredData[i+2]-204)<5) flyingRight++;
    }
    log('反向动作把原色碎片向右甩出',flyingRight > 3);
    game.sweeps[0] = effect;
    frame(966); const firstOut = pose.head.x < 0 && pose.tail.x > 8;
    frame(1110); const following = pose.tail.x > 2 && pose.tail.x < 5;
    frame(1280);
    log('收势棒头先出框，棍尾连续跟出', firstOut && following && pose.tail.x < 0);

    // 稀疏堆顶刻意留空右一、右三列。位置直接来自棋盘实际绘制的三维棒头。
    const arc = { t: 0, cells: [[7,10],[3,14],[5,17]].map(([x,y]) => ({ x, y, c: '#8263cc' })) };
    game.sweeps[0] = arc;
    const anchors = [[734,11.5,10.5],[800.91,9.5,14.5],[848.324,6,17.5],[940.361,0.5,14.5]];
    const followsArc = anchors.every(([t,x,y]) => {
      arc.t = t; game.draw();
      return Math.hypot(pose.head.x - x, pose.head.y - y) < 0.001;
    });
    log('跨空列与空行时，棒头仍过右一第一行、右三第二行、中央第三行、左一第二行', followsArc);
    const rakeCells = [8,13,19,22].flatMap(y => [10,11].map(x => ({x,y,c:'#8263cc'})));
    const contactRows = {};
    for (const direction of ['up','down']) {
      const e = {kind:'bajie',direction,cells:rakeCells,t:0};
      const plan = JellyRake.plan(e);
      // On a transparent canvas isolate the gold light from the still occupied tiles.
      function goldAt(t, effect = e) {
        pen.clearRect(0,0,staff.width,staff.height);
        effect.t=t; JellyRake.draw(pen,effect,unit,unit,true,() => {});
        return pen.getImageData(0,0,staff.width,staff.height).data;
      }
      const first = goldAt(plan.freezeAt+1), held = goldAt(plan.freezeAt+33);
      let goldPixels = 0, sumY = 0;
      for (let i=0; i<first.length; i+=4) {
        if (first[i+3]<24 || first[i]<145 || first[i]-first[i+2]<44) continue;
        sumY += Math.floor(i/4/staff.width)/unit;
        goldPixels++;
      }
      contactRows[direction] = sumY/goldPixels;
      log('九齿钉耙 '+direction+' 绘出金色耙影，命中停顿期间像素一致',goldPixels>25 && same(first,held));
      const shifted = {...e,rightColumn:7,cells:rakeCells.map(c => ({...c,x:c.x-4}))};
      const edge = goldAt(plan.firstHit-1), middle = goldAt(plan.firstHit-1,shifted);
      let visible = 0, matched = 0;
      for (let y=0; y<staff.height; y++) for (let x=4*unit; x<staff.width; x++) {
        const src = 4*(y*staff.width+x), dst = src - 4*4*unit;
        if (edge[src+3]<52 || edge[src]<150 || edge[src]-edge[src+2]<44) continue;
        visible++;
        if (Math.abs(edge[src+3]-middle[dst+3])<9 && Math.abs(edge[src]-middle[dst])<9) matched++;
      }
      log('第二耙 '+direction+' 的金色耙影和光带随实格左移四列',visible>25 && matched/visible>.95);
      game.sweeps[0]=e;
      e.t=0; game.draw(); const intact=sample(10.5,13.5);
      e.t=990; game.draw();
      log('九齿钉耙 '+direction+' 正常棋盘绘制后清除实格',!same(intact,sample(10.5,13.5)));
    }
    log('上撩从堆底发力，下劈从堆顶发力',contactRows.up > contactRows.down+8);
  } finally {
    JellyStaff.draw = drawStaff;
    game.sweeps.pop();
    Object.assign(game, saved);
    game.draw();
  }
}

// 补满第 17 行时同时触发增减行和一个新补充分支。用行对象检验两个补格实际落在哪一行。
function checkFillRowTargets(game, pressSpace, log) {
  for (const [minus, plus, expectedRow, expectedLines] of [['m4', 'p1', 21, 4], ['m1', 'p2', 17, 1]]) {
    for (const fast of [false, true]) {
      game.restart();
      game.piece = null;
      game.countdown = 0;
      game.countdownEnd = 0;
      const cell = () => ({ c: '#4dd4ff', oy: 0, ov: 0, pw: null });
      const row = game.board[17];
      for (let x = 0; x < game.COLS - 1; x++) row[x] = cell();
      row[0].pw = minus;
      row[1].pw = plus;
      row[2].pw = 'fill';
      const destination = game.board[18];
      destination[4] = cell();
      for (const y of [21, 22, 23]) game.board[y][0] = cell();

      const lastColumn = game.COLS - 1;
      game.applyFillChain(lastColumn, 17);
      game.requestSpawn();
      if (fast) pressSpace();
      const skipped = !fast || (!game.fillActive && !game.fillPending);
      for (let frame = 0; !game.piece && frame < 550; frame++) game.update(16);

      const hits = [lastColumn, 2].every(x => destination[x]?.c === JellyRules.FILL_COLOR);
      log((fast ? '空格快进' : '自然播放') + '：' + minus + '/' + plus + ' 后，主链及排队分支命中原目标行',
        game.board[expectedRow] === destination && hits && game.lines === expectedLines &&
        skipped && !!game.piece && !game.fillActive && !game.fillPending, '目标行 ' + game.board.indexOf(destination));
    }
  }
}

const driver = `<script>
window.addEventListener('load',function(){
  var R = [];
  var log = function(name, ok, info){ R.push({name:name, ok:!!ok, info: info===undefined?'':String(info)}); };
  var finish = function(){
    var pre = document.createElement('pre');
    pre.id = 'smoke-result';
    pre.textContent = 'SMOKE_JSON:' + JSON.stringify({checks:R, errors:window.__SMOKE_ERRORS__||[]});
    document.body.appendChild(pre);
  };
  var G = window.__G;
  if (!G) { log('导出钩子可用', false, '__G 未定义'); return finish(); }
  // 驱动补充链跑完：每步把 born 归零并跳过停顿时，再推进状态机
  var runFill = function(){
    var guard = 0;
    while ((G.fillActive || G.fillPending) && guard++ < 200) {
      for (var y=0;y<G.ROWS;y++) for (var x=0;x<G.COLS;x++) {
        var c = G.board[y][x];
        if (c && c.born > 0) { c.born = 0; c.oy = 0; }
      }
      if (G.fillActive) G.fillActive.t = 0;
      G.stepFillChain(1);
    }
  };
  try {
    log('棋盘配置 12x24', G.COLS===12 && G.ROWS===24, G.COLS+'x'+G.ROWS);
    log('棋盘数组尺寸正确', G.board.length===24 && G.board[0].length===12);
    log('开局方块已生成', !!G.piece, G.piece && G.piece.type);
    log('游戏已启动', G.started === true);
    log('首局预览 3 块', G.previewCount === 3);
    G.restart();
    log('重开预览 3 块', G.previewCount === 3);

    G.countdown = 0; G.countdownEnd = 0;

    var cv = document.getElementById('board');
    var ctx = cv.getContext('2d');
    G.draw();
    var d = ctx.getImageData(0,0,cv.width,cv.height).data;
    var lit = 0;
    for (var i=0;i<d.length;i+=160) if (d[i]>40||d[i+1]>40||d[i+2]>40) lit++;
    log('画布比例 1:2', Math.abs(cv.width/cv.height-0.5)<0.02, cv.width+'x'+cv.height);
    log('画布已渲染内容', lit>20, '亮点采样 '+lit);
    (${checkGhostPixels.toString()})(G, cv, log);
    (${checkSweepPixels.toString()})(G, cv, log);

    var ncv = document.getElementById('next');
    var nd = ncv.getContext('2d').getImageData(0,0,ncv.width,ncv.height).data;
    var nlit = 0;
    for (var j=0;j<nd.length;j+=160) if (nd[j]>30||nd[j+1]>30||nd[j+2]>30) nlit++;
    log('NEXT 预览已渲染', nlit>5, '亮点采样 '+nlit+' 尺寸 '+ncv.width+'x'+ncv.height);
    var hcv = document.getElementById('hold');
    log('HOLD 画布尺寸有效', hcv.width>0 && hcv.height>0, hcv.width+'x'+hcv.height);

    // resize 后 NEXT/HOLD 不应变空（fitCanvas 会清空画布，必须重绘预览）
    window.dispatchEvent(new Event('resize'));
    var nd2 = ncv.getContext('2d').getImageData(0,0,ncv.width,ncv.height).data;
    var nlit2 = 0;
    for (var j2=0;j2<nd2.length;j2+=160) if (nd2[j2]>30||nd2[j2+1]>30||nd2[j2+2]>30) nlit2++;
    log('resize 后 NEXT 仍渲染', nlit2>5, '亮点采样 '+nlit2);

    var kd = function(k){ window.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true})); };
    var ku = function(k){ window.dispatchEvent(new KeyboardEvent('keyup',{key:k,bubbles:true,cancelable:true})); };

    const rulesButton = document.getElementById('btn-rules');
    const rulesPanel = document.getElementById('rules-pop');
    rulesButton.click();
    log('规则面板打开后可获得焦点', !rulesPanel.hidden && document.activeElement === rulesPanel);
    const readingPiece = G.piece;
    const readingX = readingPiece.x;
    for (const key of ['ArrowLeft', ' ', 'PageDown']) {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      rulesPanel.dispatchEvent(event);
      if (event.defaultPrevented) throw new Error('规则阅读键被游戏捕获：' + key);
    }
    log('阅读规则时滚动键不会移动或硬降方块', G.piece === readingPiece && G.piece.x === readingX);
    kd('Escape');
    log('Esc 先关闭规则且返回按钮焦点', rulesPanel.hidden && !G.paused && document.activeElement === rulesButton);
    rulesButton.click();
    cv.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    log('点击棋盘会关闭固定规则面板', rulesPanel.hidden);
    rulesButton.blur();

    const sound = enabled => window.dispatchEvent(new MessageEvent('message', {data:{source:'shell',type:'settings',sound:enabled}}));
    sound(false);
    const silentNodes = window.__soundNodes;
    kd('ArrowRight'); ku('ArrowRight');
    log('关闭声音时不启动音源', window.__soundNodes === silentNodes);
    sound(true);
    var px = G.piece.x;
    kd('ArrowLeft'); ku('ArrowLeft');
    log('左移按键生效', G.piece.x < px, px+'->'+G.piece.x);
    log('开启声音后原版合成音源启动', window.__soundNodes > silentNodes);
    sound(false);
    kd('ArrowRight'); ku('ArrowRight');
    kd('ArrowUp');
    kd('c'); ku('c');
    kd('Escape'); ku('Escape');
    log('暂停生效', G.paused === true);
    kd('Escape'); ku('Escape');
    log('继续生效', G.paused === false);

    kd(' '); ku(' ');
    log('硬降后方块落盘', G.board.some(function(row){return row.some(Boolean);}), 'score='+G.score);

    // 生成闸门：断裂演出期间不出下一块，演出结束后才恢复生成
    G.board = G.emptyBoard(); G.lines=0; G.score=0; G.level=1; G.clearing=null;
    G.st=null; G.fs=[]; G.spawnQueued=false; G.fillActive=null; G.clearFillQueue();
    var gc = [2,3,4,5].map(function(x,i){return {x:x,y:12,c:'C',pw:i===0?'m1':null};});
    gc.forEach(function(c){G.board[c.y][c.x]={c:c.c,oy:0,ov:0,pw:c.pw};});
    var gsr = G.settleStructure(gc.map(function(c){return Object.assign({},c);}), G.board);
    gsr.cells.forEach(function(c){if(G.board[c.y]&&G.board[c.y][c.x])Object.assign(G.board[c.y][c.x],{oy:0,ov:0,fall:false,parked:false,targetOy:0});});
    var gst = G.buildFallStages(gsr.stages);
    G.st = gst[0]; G.fs = gst.slice(1);
    G.st.forEach(function(s){var cell=G.board[s.y]&&G.board[s.y][s.x];if(cell)Object.assign(cell,{oy:s.startOy,targetOy:s.endOy,ov:0,parked:false,fall:true});});
    G.piece = null; // 模拟 lockPiece 已撤掉当前块
    G.requestSpawn();
    log('断裂演出中闸门排队且不生成', G.spawnQueued===true && G.piece===null, 'piece='+!!G.piece+' queued='+G.spawnQueued);
    // 演出期按空格：快进，不应生成新块
    kd(' '); ku(' ');
    log('演出期硬降仍不出下一块', G.piece===null, 'piece='+!!G.piece);
    // 跑完演出
    for (var gf=0; gf<500; gf++){ G.updateJelly(16); G.advanceFall(); G.tryFlushSpawn(); if(G.piece) break; }
    log('演出结束后恢复生成', !!G.piece && G.spawnQueued===false, 'piece='+!!G.piece+' queued='+G.spawnQueued);

    // 补充动画期间闸门挡住生成，born 归零后放行
    G.board = G.emptyBoard(); G.st=null; G.fs=[]; G.clearing=null; G.spawnQueued=false; G.fillActive=null; G.clearFillQueue();
    G.board[20][5] = {c:'#fff',oy:-1.8,ov:0,pw:'fill',born:1,fillPending:true};
    G.piece = null; // 模拟 lockPiece 已撤掉当前块
    G.requestSpawn();
    log('补充动画中不出下一块', G.piece===null && G.spawnQueued===true, 'piece='+!!G.piece);
    G.board[20][5].born = 0; G.board[20][5].oy = 0;
    G.tryFlushSpawn();
    log('补充动画结束后恢复生成', !!G.piece && G.spawnQueued===false, 'piece='+!!G.piece);

    G.board = G.emptyBoard(); G.lines=0; G.score=0; G.level=1;
    for (var x=0;x<12;x++) G.board[23][x] = {c:'#fff',oy:0,ov:0,pw: x===5?'p1':null};
    G.clearing = {rows:[23], cells:new Set(Array.from({length:12},function(_,x){return 23*12+x;})), sticky:new Set(), t:0};
    G.resolveClear();
    var bf = G.board[23].map(function(c,x){return c?x:-1;}).filter(function(x){return x>=0;});
    log('p1 满行后新增交错行', bf.join(',')==='0,2,4,6,8,10', bf.join(','));
    log('p1 消行与计分更新', G.lines>=1, 'lines='+G.lines+' score='+G.score);

    G.board = G.emptyBoard();
    for (var y=21;y<=23;y++) for (var x2=4;x2<=6;x2++) G.board[y][x2]={c:'#fff',oy:0,ov:0,pw:(y===22&&x2===5)?'bomb':null};
    var br = G.detonateBombs(G.board);
    log('炸弹引爆清 3x3', br.destroyed.length===9, '清掉 '+br.destroyed.length);

    G.board = G.emptyBoard(); var linesBefore = G.lines;
    for (var x3=0;x3<11;x3++) G.board[22][x3]={c:'#fff',oy:0,ov:0,pw:null};
    G.applyFillChain(11,22);
    log('补充链分步启动（未立即消行）', G.lines===linesBefore && (G.fillActive || G.fillPending));
    runFill();
    var rest = G.board.map(function(row,y){return row.reduce(function(a,c,x){return c?a.concat(x):a;},[]).map(function(x){return y+':'+x;});}).reduce(function(a,b){return a.concat(b);},[]);
    log('补充补满触发消除', G.lines>linesBefore, 'lines '+linesBefore+'->'+G.lines);
    log('补充向下继续补 1 格', rest.length===1 && rest[0].indexOf('23:')===0, JSON.stringify(rest));

    // 补充链演出期间不出下一块；硬降快进可一次跑完整条链
    G.board = G.emptyBoard(); G.lines=0; G.clearing=null; G.st=null; G.fs=[]; G.spawnQueued=false; G.fillActive=null; G.clearFillQueue();
    for (var x4=0;x4<11;x4++) G.board[22][x4]={c:'#fff',oy:0,ov:0,pw:null};
    G.piece = null;
    G.applyFillChain(11,22);
    G.requestSpawn();
    log('补充演出中不出下一块', G.piece===null && G.spawnQueued===true && G.animBusy(), 'piece='+!!G.piece);
    kd(' '); ku(' '); // 硬降快进整条补充链
    log('硬降快进后补充链清空', !G.fillActive && G.fillPending===0, 'active='+!!G.fillActive);
    log('快进后补充已消行', G.lines===1, 'lines='+G.lines);
    G.tryFlushSpawn();
    log('补充演出结束后恢复生成', !!G.piece, 'piece='+!!G.piece);

    // p2 双行：顶行挤出 + 两行交错
    G.board = G.emptyBoard();
    G.board[0][5] = {c:'#fff',oy:0,ov:0,pw:null};
    G.applyAddRows(2);
    var b0 = G.board[23].map(function(c,x){return c?x:-1;}).filter(function(x){return x>=0;});
    var b1 = G.board[22].map(function(c,x){return c?x:-1;}).filter(function(x){return x>=0;});
    log('p2 两行交错正确', b1.join(',')==='0,2,4,6,8,10' && b0.join(',')==='1,3,5,7,9,11', b1.join(',')+' | '+b0.join(','));
    log('p2 顶行方块被挤出', !G.board.some(function(row){return row.some(function(c){return c && c.c==='#fff' && c.pw===null;});}));

    // 断裂动画进行中触发 +N 增行：动画队列坐标是否错位
    G.board = G.emptyBoard();
    G.board[15][5] = {c:'#fff',oy:0,ov:0,pw:null};
    var fc = [2,3,4,5].map(function(x,i){return {x:x,y:10,c:'C',pw:i===0?'m1':null};});
    fc.forEach(function(c){G.board[c.y][c.x]={c:c.c,oy:0,ov:0,pw:c.pw};});
    var sr = G.settleStructure(fc.map(function(c){return Object.assign({},c);}), G.board);
    sr.cells.forEach(function(c){ if(G.board[c.y]&&G.board[c.y][c.x]) Object.assign(G.board[c.y][c.x],{oy:0,ov:0,fall:false,parked:false,targetOy:0}); });
    var stages = G.buildFallStages(sr.stages);
    G.fs = stages.slice(1); G.st = stages[0];
    G.st.forEach(function(s){ var cell=G.board[s.y]&&G.board[s.y][s.x]; if(cell) Object.assign(cell,{oy:s.startOy,targetOy:s.endOy,ov:0,parked:false,fall:true}); });
    G.applyAddRows(1); // 动画中增行
    for (var q=0;q<500;q++){ G.updateJelly(16); G.advanceFall(); }
    var stuckAnim = 0, liveAnim = 0;
    G.board.forEach(function(row){row.forEach(function(cl){if(!cl)return;liveAnim++;if(cl.fall||cl.parked||cl.oy!==0)stuckAnim++;});});
    log('动画中增行后无格子卡半空', stuckAnim===0, '卡住 '+stuckAnim+'/'+liveAnim);
    log('动画中增行后动画队列清空', G.st===null && G.fs.length===0);

    (${checkFillRowTargets.toString()})(G, () => { kd(' '); ku(' '); }, log);

    // 连续硬降 120 块压力测试：不崩、不重叠、棋盘始终 12x24
    G.restart();
    var crashed = 0, drops = 0;
    for (var n=0;n<120;n++) {
      try {
        if (G.over) G.restart();
        for (let frame = 0; !G.piece && frame < 300; frame++) {
          G.fastForwardAnim();
          G.update(50);
          G.tryFlushSpawn();
        }
        // 落地演出完成后才可能发现出生点已被堵住，此时从新局继续压力测试。
        if (G.over) G.restart();
        if (!G.piece) throw new Error('没有方块可硬降');
        const active = G.piece;
        G.countdown=0; G.countdownEnd=0;
        kd(' '); ku(' ');
        if (G.piece !== active || G.over) drops++;
        if (!G.board || G.board.length!==24 || G.board[0].length!==12) crashed++;
        // 检查每格只有一个对象（数组天然不重叠，检查越界引用）
        for (var yy=0; yy<24; yy++) for (var xx=0; xx<12; xx++) {
          var cc = G.board[yy][xx];
          if (cc && (!Number.isFinite(cc.oy) || !Number.isFinite(cc.ov))) crashed++;
        }
      } catch(e) { crashed++; }
    }
    log('连续硬降 120 块无崩溃', crashed===0 && drops===120, '实际硬降 '+drops+'，异常 '+crashed);
    log('压力后棋盘尺寸不变', G.board.length===24 && G.board[0].length===12);
    G.draw();
    log('核心流程无异常', true);
  } catch (e) {
    log('冒烟过程异常', false, (e && e.stack) || String(e));
  }
  setTimeout(finish, 500);
});
</script>`;
html = html.replace('</body>', driver + '\n</body>');
fs.writeFileSync(path.join(DIR, 'index.html'), html);

// 3) 用 Edge 无头加载真实页面
const url = pathToFileURL(path.join(DIR, 'index.html')).href;
let out = '';
try {
  out = execFileSync(browser, [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--autoplay-policy=no-user-gesture-required',
    '--virtual-time-budget=4000', '--allow-file-access-from-files', '--dump-dom',
    '--user-data-dir=' + path.join(DIR, '_profile'),
    url
  ], { encoding: 'utf8', timeout: 90000, stdio: ['ignore', 'pipe', 'ignore'] });
} catch (e) {
  console.error('浏览器运行失败：', e.code || e.status || e.signal, e.message);
  process.exit(2);
}

const m = out.match(/SMOKE_JSON:(\{.*?\})<\/pre>/s);
if (!m) {
  console.error('未找到冒烟结果。DOM 尾部：\n' + out.slice(-1200));
  process.exit(2);
}
const result = JSON.parse(m[1]);
let pass = 0, fail = 0;
for (const c of result.checks) {
  (c.ok ? pass++ : fail++);
  console.log((c.ok ? '  PASS ' : '  FAIL ') + c.name + (c.info ? '  ' + c.info : ''));
}
for (const e of result.errors) { fail++; console.log('  ERROR ' + e); }
console.log('\n冒烟结果：通过 ' + pass + '，失败 ' + fail);
process.exit(fail ? 1 : 0);
