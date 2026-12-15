/** requestAnimationFrame loop with clamped delta time; pauses work when the tab is hidden. */
export function runLoop(update: (dt: number, time: number) => void): void {
  let last = performance.now();
  const frame = (now: number) => {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    update(dt, now / 1000);
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/** Read-only test hook, enabled only with ?test in the URL. */
export function exposeTestHook(api: Record<string, unknown>): void {
  if (new URLSearchParams(location.search).has('test')) (window as unknown as { __game: unknown }).__game = api;
}

export function urlSeed(): number | null {
  const s = new URLSearchParams(location.search).get('seed');
  return s != null && /^\d+$/.test(s) ? Number(s) >>> 0 : null;
}
