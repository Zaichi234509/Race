import { clamp, clamp01, lerp } from './math.js';

/**
 * Every sound in the game is synthesised at runtime — no audio files.
 * Engine, induction roar, tyre scrub, wind, rain, waterfalls and UI blips.
 */
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.muted = false;
    this.master = null;
    this._nodes = {};
    this._lastBlip = 0;
  }

  /** Must be called from a user gesture. */
  init() {
    if (this.ready) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;

    const master = ctx.createGain();
    master.gain.value = 0.85;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 22;
    comp.ratio.value = 8;
    comp.attack.value = 0.004;
    comp.release.value = 0.22;
    master.connect(comp);
    comp.connect(ctx.destination);
    this.master = master;

    // Shared noise buffer (2s of white noise).
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    this.noiseBuffer = buf;

    this._buildEngine();
    this._buildSkid();
    this._buildWind();
    this._buildRain();
    this._buildWaterfall();

    this.ready = true;
  }

  _noiseSource(loop = true) {
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = loop;
    return src;
  }

  _buildEngine() {
    const ctx = this.ctx;
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(this.master);

    // Three detuned saws give a chunky 4-cylinder-ish tone.
    const oscs = [];
    const oscGain = ctx.createGain();
    oscGain.gain.value = 0.5;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 900;
    lp.Q.value = 3.2;
    const shaper = ctx.createWaveShaper();
    shaper.curve = makeDistortionCurve(6);
    shaper.oversample = '2x';

    oscGain.connect(shaper);
    shaper.connect(lp);
    lp.connect(out);

    const ratios = [1, 1.5, 2.02, 0.5];
    const gains = [0.5, 0.28, 0.16, 0.34];
    for (let i = 0; i < ratios.length; i++) {
      const o = ctx.createOscillator();
      o.type = i === 3 ? 'square' : 'sawtooth';
      o.frequency.value = 60 * ratios[i];
      const g = ctx.createGain();
      g.gain.value = gains[i];
      o.connect(g);
      g.connect(oscGain);
      o.start();
      oscs.push({ osc: o, ratio: ratios[i], gain: g });
    }

    // Induction / intake roar.
    const intakeSrc = this._noiseSource();
    const intakeBp = ctx.createBiquadFilter();
    intakeBp.type = 'bandpass';
    intakeBp.frequency.value = 420;
    intakeBp.Q.value = 1.1;
    const intakeGain = ctx.createGain();
    intakeGain.gain.value = 0;
    intakeSrc.connect(intakeBp);
    intakeBp.connect(intakeGain);
    intakeGain.connect(out);
    intakeSrc.start();

    this._nodes.engine = { out, oscs, lp, intakeGain, intakeBp };
  }

  _buildSkid() {
    const ctx = this.ctx;
    const src = this._noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1500;
    bp.Q.value = 5.5;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 700;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(bp);
    bp.connect(hp);
    hp.connect(gain);
    gain.connect(this.master);
    src.start();
    this._nodes.skid = { gain, bp };
  }

  _buildWind() {
    const ctx = this.ctx;
    const src = this._noiseSource();
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 500;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(lp);
    lp.connect(gain);
    gain.connect(this.master);
    src.start();
    this._nodes.wind = { gain, lp };
  }

  _buildRain() {
    const ctx = this.ctx;
    const src = this._noiseSource();
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1800;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 9000;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(hp);
    hp.connect(lp);
    lp.connect(gain);
    gain.connect(this.master);
    src.start();
    this._nodes.rain = { gain };
  }

  _buildWaterfall() {
    const ctx = this.ctx;
    const src = this._noiseSource();
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 300;
    bp.Q.value = 0.7;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(bp);
    bp.connect(gain);
    gain.connect(this.master);
    src.start();
    this._nodes.waterfall = { gain };
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) {
      this.master.gain.setTargetAtTime(m ? 0 : 0.85, this.ctx.currentTime, 0.05);
    }
  }

  /**
   * @param {object} s telemetry: rpm01, throttle, speed01, slip01, rain01,
   *                              waterfall01, active
   */
  update(s) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const k = 0.05;
    const e = this._nodes.engine;

    const rpm = clamp01(s.rpm01 ?? 0);
    const base = 42 + rpm * 190;
    for (const o of e.oscs) {
      o.osc.frequency.setTargetAtTime(base * o.ratio, t, 0.035);
    }
    e.lp.frequency.setTargetAtTime(500 + rpm * 2600 + (s.throttle ?? 0) * 1400, t, k);
    e.out.gain.setTargetAtTime(s.active === false ? 0 : 0.1 + rpm * 0.2, t, k);
    e.intakeGain.gain.setTargetAtTime((s.throttle ?? 0) * 0.16 * (0.4 + rpm), t, k);
    e.intakeBp.frequency.setTargetAtTime(300 + rpm * 900, t, k);

    const skid = this._nodes.skid;
    skid.gain.gain.setTargetAtTime(clamp01(s.slip01 ?? 0) * 0.3, t, 0.04);
    skid.bp.frequency.setTargetAtTime(1100 + clamp01(s.slip01 ?? 0) * 1400, t, 0.06);

    const wind = this._nodes.wind;
    wind.gain.gain.setTargetAtTime(Math.pow(clamp01(s.speed01 ?? 0), 2.1) * 0.24, t, 0.08);
    wind.lp.frequency.setTargetAtTime(320 + (s.speed01 ?? 0) * 1500, t, 0.08);

    const rain = this._nodes.rain;
    rain.gain.gain.setTargetAtTime(clamp01(s.rain01 ?? 0) * 0.15, t, 0.4);

    const wf = this._nodes.waterfall;
    wf.gain.gain.setTargetAtTime(clamp01(s.waterfall01 ?? 0) * 0.22, t, 0.25);
  }

  /** Short UI blip. */
  blip(freq = 660, dur = 0.07, type = 'square', vol = 0.06) {
    if (!this.ready || this.muted) return;
    const now = this.ctx.currentTime;
    if (now - this._lastBlip < 0.02) return;
    this._lastBlip = now;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, now);
    o.frequency.exponentialRampToValueAtTime(Math.max(40, freq * 0.72), now + dur);
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(now);
    o.stop(now + dur + 0.02);
  }

  /** Countdown / race-start beeps. */
  beep(kind = 'tick') {
    if (kind === 'go') this.blip(1046, 0.5, 'sawtooth', 0.1);
    else this.blip(523, 0.16, 'square', 0.08);
  }

  /** Impact thud scaled by severity. */
  impact(severity = 0.5) {
    if (!this.ready || this.muted) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(900, now);
    lp.frequency.exponentialRampToValueAtTime(90, now + 0.22);
    const g = ctx.createGain();
    g.gain.setValueAtTime(clamp(severity, 0, 1) * 0.5, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.master);
    src.start(now);
    src.stop(now + 0.35);
  }
}

function makeDistortionCurve(amount) {
  const n = 1024;
  const curve = new Float32Array(n);
  const deg = Math.PI / 180;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}
