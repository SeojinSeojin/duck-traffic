// Freezes a small verified fallback set from fixed generator seeds (re-verified by tests/solver.test.ts).
import { writeFileSync } from 'node:fs';
import { generate } from '../src/game/generator';
const picks: [number, number][] = [[101, 1], [202, 1], [303, 2], [404, 3], [505, 4], [606, 5]];
const out = picks.map(([seed, level], i) => {
  const { puzzle } = generate(seed, level);
  if (puzzle.source !== 'generated') throw new Error('fallback seed failed');
  return { ...puzzle, source: `fallback-${i + 1}` };
});
writeFileSync('src/game/fallback.ts', `/** Verified fallback puzzles (frozen from generator seeds ${picks.map((p) => p.join('/')).join(', ')}; re-solved in tests). */
import type { Puzzle } from './rules';
export const FALLBACK: Puzzle[] = ${JSON.stringify(out)};
`);
console.log(out.map((p) => `${p.source} L${p.level} opt ${p.optimal} budget ${p.budget}`).join('\n'));
