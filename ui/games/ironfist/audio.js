'use strict';

class IronFistAudio {
  constructor() {
    this.enabled = true;
    this.context = null;
  }

  unlock() {
    if (!this.enabled) return;
    try {
      if (!this.context) {
        this.context = new AudioContext();
        this.noise = this.context.createBuffer(1, this.context.sampleRate * 0.22, this.context.sampleRate);
        const channel = this.noise.getChannelData(0);
        for (let i = 0; i < channel.length; i++) channel[i] = Math.random() * 2 - 1;
      }
      if (this.context.state === 'suspended') this.context.resume().catch(() => {});
    } catch (_) { /* Sound is optional on WebViews without an audio output. */ }
  }

  tone(start, end, duration, volume, type = 'triangle', offset = 0) {
    const ctx = this.context;
    const at = ctx.currentTime + offset;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(start, at);
    osc.frequency.exponentialRampToValueAtTime(end, at + duration);
    gain.gain.setValueAtTime(0.001, at);
    gain.gain.exponentialRampToValueAtTime(volume, at + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
    osc.connect(gain).connect(ctx.destination);
    osc.start(at);
    osc.stop(at + duration);
  }

  burst(hz, duration, volume) {
    const ctx = this.context;
    const at = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = hz;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(volume, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + duration);
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start(at);
    src.stop(at + duration);
  }

  play(kind) {
    if (!this.enabled || this.context?.state !== 'running') return;
    switch (kind) {
      case 'hit': case 'hurt': this.burst(1700, 0.09, 0.17); this.tone(116, 49, 0.12, 0.14); break;
      case 'smash': case 'quake': this.burst(2300, 0.17, 0.22); this.tone(145, 35, 0.19, 0.18); break;
      case 'block': this.tone(780, 395, 0.11, 0.08, 'square'); break;
      case 'shot': this.burst(3900,0.07,0.17); this.tone(180,53,0.08,0.10,'triangle'); break;
      case 'reload': this.burst(2400,0.035,0.06); this.tone(620,330,0.045,0.04,'square'); break;
      case 'staffImpact': this.burst(1200,0.15,0.15); this.tone(115,33,0.18,0.14); break;
      case 'debris': this.burst(1850, 0.19, 0.20); break;
      case 'swing': case 'throw': this.burst(1050, 0.065, 0.10); break;
      case 'land': case 'fall': this.burst(430, 0.09, 0.15); break;
      case 'jump': this.tone(135, 245, 0.065, 0.04); break;
      case 'pickup': case 'area': this.tone(440, 660, 0.09, 0.07); this.tone(660, 880, 0.14, 0.07, 'triangle', 0.08); break;
      case 'win':
        [330, 392, 494, 660].forEach((pitch, i) => this.tone(pitch, pitch + 5, 0.22, 0.08, 'triangle', i * 0.12));
        break;
    }
  }
}
