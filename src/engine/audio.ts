/**
 * Procedural Web Audio: all sounds are synthesised, so no audio files or licences are needed.
 * Adapted from the author's Autumn Pantry audio engine. The context starts only after a user gesture.
 */
type Bus = 'sfx' | 'music';
const PENTA = [0, 2, 4, 7, 9];
export const midi = (n: number) => 440 * Math.pow(2, (n - 69) / 12);

export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private buses = {} as Record<Bus, GainNode>;
  private noiseBuf: AudioBuffer | null = null;
  private musicTimer: number | null = null;
  private last = new Map<string, number>();
  private musicStarted = false;
  muted = false;
  /** Root note for the generative music (MIDI). */
  musicRoot = 60;

  unlock(): void {
    if (!this.ctx) {
      const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : 0.9;
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -18; comp.ratio.value = 3;
      this.master.connect(comp).connect(this.ctx.destination);
      for (const [b, v] of [['sfx', 0.75], ['music', 0.16]] as [Bus, number][]) {
        const g = this.ctx.createGain(); g.gain.value = v; g.connect(this.master); this.buses[b] = g;
      }
      const buf = this.ctx.createBuffer(1, this.ctx.sampleRate * 2, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      let b0 = 0, b1 = 0, b2 = 0;
      for (let i = 0; i < d.length; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
        d[i] = (b0 + b1 + b2 + w * 0.1848) * 0.18;
      }
      this.noiseBuf = buf;
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
    if (!this.musicStarted) { this.musicStarted = true; this.startMusic(); }
  }

  setMuted(m: boolean): void {
    this.muted = m;
    if (this.ctx) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.05);
  }

  private ok(key: string, ms: number): boolean {
    if (!this.ctx || this.muted) return false;
    const now = performance.now();
    if ((this.last.get(key) ?? 0) + ms > now) return false;
    this.last.set(key, now);
    return true;
  }

  tone(freq: number, o: { type?: OscillatorType; a?: number; d?: number; gain?: number; when?: number; glide?: number; bus?: Bus } = {}): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + (o.when ?? 0);
    const a = o.a ?? 0.005, d = o.d ?? 0.25;
    const osc = this.ctx.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(freq, t);
    if (o.glide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq * o.glide), t + a + d);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.gain ?? 0.2), t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    osc.connect(g).connect(this.buses[o.bus ?? 'sfx']);
    osc.start(t); osc.stop(t + a + d + 0.05);
  }

  noise(o: { type?: BiquadFilterType; freq?: number; q?: number; a?: number; d?: number; gain?: number; when?: number; sweep?: number } = {}): void {
    if (!this.ctx || !this.noiseBuf) return;
    const t = this.ctx.currentTime + (o.when ?? 0);
    const a = o.a ?? 0.005, d = o.d ?? 0.15, f0 = o.freq ?? 1200;
    const src = this.ctx.createBufferSource(); src.buffer = this.noiseBuf; src.loop = true;
    const f = this.ctx.createBiquadFilter(); f.type = o.type ?? 'bandpass';
    f.frequency.setValueAtTime(f0, t);
    if (o.sweep) f.frequency.exponentialRampToValueAtTime(f0 * o.sweep, t + a + d);
    f.Q.value = o.q ?? 1;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, o.gain ?? 0.2), t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + d);
    src.connect(f).connect(g).connect(this.buses.sfx);
    src.start(t, Math.random()); src.stop(t + a + d + 0.05);
  }

  // ---- generic cozy cues ------------------------------------------------------------
  click(): void { if (this.ok('click', 40)) this.tone(880, { d: 0.05, gain: 0.05 }); }
  tap(pitch = 1): void {
    if (!this.ok('tap', 30)) return;
    this.tone(320 * pitch, { type: 'triangle', d: 0.09, gain: 0.12, glide: 0.75 });
    this.noise({ freq: 1600 * pitch, q: 3, d: 0.04, gain: 0.05 });
  }
  thud(size = 1): void {
    if (!this.ok('thud', 35)) return;
    this.tone(110 / Math.sqrt(size), { d: 0.18, gain: 0.16, glide: 0.5 });
    this.noise({ type: 'lowpass', freq: 500, d: 0.1, gain: 0.08 });
  }
  swish(): void { if (this.ok('swish', 50)) this.noise({ freq: 2200, q: 2, a: 0.02, d: 0.12, gain: 0.06, sweep: 1.8 }); }
  pop(pitch = 1): void {
    if (!this.ok('pop' + pitch.toFixed(2), 25)) return;
    this.tone(600 * pitch, { d: 0.08, gain: 0.1, glide: 1.6 });
  }
  splash(): void {
    if (!this.ok('splash', 60)) return;
    this.noise({ type: 'bandpass', freq: 1400, q: 0.8, a: 0.01, d: 0.3, gain: 0.12, sweep: 0.4 });
    this.tone(520, { d: 0.12, gain: 0.05, glide: 2.2, when: 0.02 });
  }
  invalid(): void {
    if (!this.ok('invalid', 150)) return;
    this.tone(220, { d: 0.14, gain: 0.08, glide: 0.8 });
    this.tone(180, { d: 0.18, gain: 0.06, glide: 0.8, when: 0.08 });
  }
  /** Rising pentatonic arpeggio; more notes for bigger rewards. */
  chime(notes = 3, step = 0): void {
    if (!this.ok('chime', 60)) return;
    const root = 72 + Math.min(6, step) * 2;
    for (let i = 0; i < Math.min(8, notes); i++) {
      const f = midi(root + PENTA[i % 5] + 12 * Math.floor(i / 5));
      this.tone(f, { d: 0.45, gain: 0.08, when: i * 0.06 });
      this.tone(f * 2, { d: 0.2, gain: 0.02, when: i * 0.06 });
    }
  }
  chirp(pitch = 1, n = 2): void {
    if (!this.ok('chirp', 160)) return;
    for (let i = 0; i < n; i++) this.tone((1900 + Math.random() * 500) * pitch, { d: 0.05, gain: 0.045, when: i * 0.075, glide: 1.25 });
  }
  win(): void { [60, 64, 67, 72, 76, 79].forEach((n, i) => this.tone(midi(n + 12), { d: 0.7, gain: 0.06, when: i * 0.09, type: 'triangle' })); }
  lose(): void { [67, 64, 60, 55].forEach((n, i) => this.tone(midi(n), { a: 0.02, d: 1.0, gain: 0.06, when: i * 0.26 })); }

  private startMusic(): void {
    const chords = [[0, 7, 16], [-3, 4, 12], [-7, 0, 9], [-5, 2, 11]];
    const scale = [0, 2, 4, 7, 9, 12, 14, 16];
    let step = 0, mi = 3;
    const tick = () => {
      if (this.ctx && this.ctx.state === 'running' && !this.muted) {
        const bar = Math.floor(step / 8) % chords.length, pos = step % 8;
        const r = this.musicRoot - 12;
        if (pos === 0) chords[bar].forEach((n, i) => this.pluck(midi(r + n), i * 0.04, 0.05, 2.4));
        if (Math.random() < (pos % 2 === 0 ? 0.4 : 0.15)) {
          mi = Math.max(0, Math.min(scale.length - 1, mi + Math.round((Math.random() - 0.5) * 3)));
          this.pluck(midi(this.musicRoot + scale[mi]), 0, 0.035, 1.2);
        }
      }
      step++;
      this.musicTimer = window.setTimeout(tick, 330);
    };
    this.musicTimer = window.setTimeout(tick, 1200);
  }

  private pluck(freq: number, when: number, gain: number, decay: number): void {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + when;
    const f = this.ctx.createBiquadFilter(); f.type = 'lowpass';
    f.frequency.setValueAtTime(Math.min(6000, freq * 6), t);
    f.frequency.exponentialRampToValueAtTime(Math.max(200, freq * 1.2), t + decay * 0.6);
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + decay);
    for (const det of [-4, 5]) {
      const o = this.ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = freq; o.detune.value = det;
      o.connect(f); o.start(t); o.stop(t + decay + 0.05);
    }
    f.connect(g).connect(this.buses.music);
  }

  dispose(): void { if (this.musicTimer) clearTimeout(this.musicTimer); void this.ctx?.close(); }
}

export const audio = new Audio();
