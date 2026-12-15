import { generate } from '../src/game/generator';
for (const level of [1, 2, 3, 5]) {
  let fails = 0, t0 = performance.now(), opts: number[] = [], att: number[] = [], worst = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const t = performance.now();
    const { puzzle, stats } = generate(seed, level);
    worst = Math.max(worst, performance.now() - t);
    if (puzzle.source !== 'generated') fails++;
    opts.push(puzzle.optimal); att.push(stats.attempts);
  }
  console.log({ level, fails, avgMs: ((performance.now() - t0) / 20).toFixed(0), worstMs: worst.toFixed(0), opts: opts.join(','), att: att.join(',') });
}
