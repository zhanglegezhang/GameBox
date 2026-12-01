/* 原版 Web Audio 合成音效。设置在每个音符播放时生效。 */
const JellyAudio = (() => {
  'use strict';
  let soundOn = true;

  let actx = null;
  let noiseBuf = null;
  function ensureCtx() {
    if (!actx) actx = new (window.AudioContext || window.webkitAudioContext)();
    return actx;
  }
  // 噪声爆：给冲击加"实感"，纯振荡器听起来发飘
  function noise(dur = 0.07, gain = 0.05, freq = 1200) {
    if (!soundOn) return;
    try {
      const ctx = ensureCtx();
      if (!noiseBuf) {
        noiseBuf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * 0.3), ctx.sampleRate);
        const d = noiseBuf.getChannelData(0);
        for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length);
      }
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      const flt = ctx.createBiquadFilter();
      flt.type = 'lowpass';
      flt.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.setValueAtTime(gain, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
      src.connect(flt).connect(g).connect(ctx.destination);
      src.start();
      src.stop(ctx.currentTime + dur);
    } catch (_) { /* 静默失败 */ }
  }
  function beep(freq, dur = 0.05, type = 'square', gain = 0.045) {
    if (!soundOn) return;
    try {
      const ctx = ensureCtx();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.value = freq;
      g.gain.setValueAtTime(gain, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
      o.connect(g).connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + dur);
    } catch (_) { /* 静默失败 */ }
  }
  function slide(f0, f1, dur, type = 'sine', gain = 0.06) {
    if (!soundOn) return;
    try {
      const ctx = ensureCtx();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = type;
      o.frequency.setValueAtTime(f0, ctx.currentTime);
      o.frequency.exponentialRampToValueAtTime(f1, ctx.currentTime + dur);
      g.gain.setValueAtTime(gain, ctx.currentTime);
      g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + dur);
      o.connect(g).connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + dur);
    } catch (_) { /* 静默失败 */ }
  }

  const sfx = {
    move: () => beep(220, 0.03, 'square', 0.025),
    rotate: () => beep(330, 0.04, 'square', 0.03),
    lock: () => { slide(280, 120, 0.13, 'sine', 0.075); noise(0.03, 0.02, 900); },
    impact: () => { slide(320, 70, 0.19, 'sine', 0.105); noise(0.06, 0.055, 700); },
    slam: () => { slide(180, 38, 0.28, 'sine', 0.16); noise(0.14, 0.11, 420); }, // 断裂落地的重击音
    // 道具生效：消行数越多琶音越长；减速用下行琶音
    power: (m) => {
      const notes = m > 0 ? [523, 659, 784, 1047].slice(0, Math.min(4, m + 1)) : [784, 659, 523];
      notes.forEach((f, i) => setTimeout(() => beep(f, 0.12, 'triangle', 0.08), i * 75));
    },
    crack: () => { noise(0.12, 0.075, 3200); slide(180, 60, 0.22, 'triangle', 0.07); },
    sweep: () => { slide(190, 730, 0.28, 'triangle', 0.055); noise(0.23, 0.055, 2400); },
    sweepHit: () => { beep(1480, 0.12, 'triangle', 0.07); slide(220, 58, 0.20, 'triangle', 0.08); noise(0.12, 0.09, 3000); },
    boom: () => { slide(150, 26, 0.44, 'sine', 0.2); noise(0.22, 0.15, 240); setTimeout(() => beep(72, 0.3, 'sine', 0.1), 30); },
    hold: () => beep(440, 0.05, 'triangle', 0.035),
    drop: () => { beep(72, 0.1, 'sine', 0.08); noise(0.05, 0.05, 800); },
    tick: () => beep(520, 0.06, 'sine', 0.045),
    go: () => beep(880, 0.14, 'triangle', 0.055),
    // 连击越高，音阶整体上移
    clear: (n, cb = 0) => {
      const mult = Math.pow(1.055, Math.min(cb, 12));
      const notes = n >= 4 ? [523, 659, 784, 1047] : [523, 659, 784, 988];
      notes.slice(0, Math.max(2, n)).forEach((f, i) =>
        setTimeout(() => beep(f * mult, 0.1, 'triangle', 0.05), i * 55));
      noise(0.16, 0.075, 2200);
      if (n >= 4) setTimeout(() => beep(131 * 2 * mult, 0.22, 'sine', 0.07), 40);
    },
    over: () => [392, 330, 262, 196].forEach((f, i) =>
      setTimeout(() => beep(f, 0.18, 'sine', 0.06), i * 130))
  };

  return { ...sfx, setEnabled(enabled) { soundOn = Boolean(enabled); } };
})();
