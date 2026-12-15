/** Tiny tween/timer system driven by the render loop. Honors reduced motion via `speedScale`. */
export type Ease = (t: number) => number;
export const ease = {
  linear: (t: number) => t,
  outCubic: (t: number) => 1 - Math.pow(1 - t, 3),
  inOutSine: (t: number) => -(Math.cos(Math.PI * t) - 1) / 2,
  outBack: (t: number) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2); },
  outElastic: (t: number) => t === 0 || t === 1 ? t : Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * (2 * Math.PI) / 3) + 1,
  inCubic: (t: number) => t * t * t,
};

interface Job { t: number; dur: number; delay: number; fn: (k: number) => void; ease: Ease; done?: () => void; resolve: () => void }

export class Tweens {
  private jobs: Job[] = [];
  /** 0 = instant (reduced motion), 1 = normal. */
  reduced = false;
  add(dur: number, fn: (k: number) => void, opts: { ease?: Ease; delay?: number; done?: () => void } = {}): Promise<void> {
    return new Promise((resolve) => {
      const job: Job = { t: 0, dur: this.reduced ? Math.min(dur, 0.08) : dur, delay: this.reduced ? 0 : (opts.delay ?? 0), fn, ease: opts.ease ?? ease.outCubic, done: opts.done, resolve };
      this.jobs.push(job);
    });
  }
  wait(sec: number): Promise<void> { return this.add(this.reduced ? 0 : sec, () => {}); }
  update(dt: number): void {
    const jobs = this.jobs;
    this.jobs = [];
    const keep: Job[] = [];
    for (const j of jobs) {
      if (j.delay > 0) { j.delay -= dt; keep.push(j); continue; }
      j.t += dt;
      const k = j.dur <= 0 ? 1 : Math.min(1, j.t / j.dur);
      j.fn(j.ease(k));
      if (k >= 1) { j.done?.(); j.resolve(); } else keep.push(j);
    }
    this.jobs = keep.concat(this.jobs);
  }
  get busy(): boolean { return this.jobs.length > 0; }
  clear(): void { this.jobs = []; }
}
