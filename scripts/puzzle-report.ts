// Prints solver stats for the fallback set and a generator seed sweep (used for STATUS.md).
import { FALLBACK } from '../src/game/fallback';
import { solve, pondDistance } from '../src/game/solver';
import { generate } from '../src/game/generator';
for (const p of FALLBACK) {
  const r = solve(p, 400_000)!;
  const d = pondDistance(p);
  const h0 = p.families.reduce((s, f) => s + d[f[0]], 0);
  console.log(`${p.source}: L${p.level} families ${p.families.length} optimal ${r.moves.length} walk ${h0} detour ${r.moves.length - h0} expanded ${r.expanded}`);
}
for (const level of [1, 2, 3, 4, 5]) {
  const opts: number[] = []; let fb = 0, ms = 0, worst = 0;
  for (let seed = 1; seed <= 20; seed++) {
    const t = performance.now(); const { puzzle } = generate(seed, level); const dt = performance.now() - t;
    ms += dt; worst = Math.max(worst, dt); opts.push(puzzle.optimal); if (puzzle.source !== 'generated') fb++;
  }
  console.log(`level ${level}: 20 seeds, fallback used ${fb}, optimal min ${Math.min(...opts)} median ${opts.sort((a, b) => a - b)[10]} max ${Math.max(...opts)}, gen avg ${(ms / 20).toFixed(0)} ms worst ${worst.toFixed(0)} ms (node)`);
}
