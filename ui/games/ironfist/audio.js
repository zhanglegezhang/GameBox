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
      case 'dryFire': this.tone(880,425,.035,.045,'square'); break;
      case 'bridgeCreak': this.tone(210,76,.24,.055,'triangle'); this.burst(620,.18,.07); break;
      case 'floatPush': this.burst(960,.19,.10); this.tone(150,76,.15,.04); break;
      case 'steamBell': this.tone(980,950,.27,.12,'square'); this.tone(1450,1400,.18,.035); break;
      case 'steamRelease': this.burst(1830,.38,.13); break;
      case 'serviceDoor': this.burst(490,.16,.10); this.tone(320,500,.11,.06); break;
      case 'staffImpact': this.burst(1200,0.15,0.15); this.tone(115,33,0.18,0.14); break;
      case 'debris': this.burst(1850, 0.19, 0.20); break;
      case 'spikes': this.burst(1650,.12,.12); this.tone(425,171,.14,.10); break;
      case 'slag': this.burst(2750,.29,.13); this.tone(149,45,.25,.055); break;
      case 'current': this.burst(1580,.26,.17); this.tone(210,64,.21,.045,'sine'); break;
      case 'roller': this.burst(1450,.19,.16); this.tone(312,87,.15,.105,'square'); break;
      case 'rollerTurn': this.burst(720,.15,.035); this.tone(81,65,.095,.042); break;
      case 'armorPhase': this.burst(930,0.17,0.14); this.tone(240,62,0.26,0.12,'triangle'); break;
      case 'armorCharge': this.tone(185,315,0.21,0.075,'triangle'); this.burst(520,0.13,0.09); break;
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
