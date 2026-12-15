import { generate } from '../src/game/generator';
import { pondDistance } from '../src/game/solver';
const level = Number(process.argv[2] ?? 1);
for (let seed = 1; seed <= 3; seed++) {
  const { puzzle: p, stats } = generate(seed, level);
  const g: string[] = Array(p.w * p.h).fill('.');
  for (const c of p.pond) g[c] = '~';
  for (const b of p.blocks) g[b.cell] = b.kind[0].toUpperCase() === 'R' ? '#' : b.kind === 'bush' ? '%' : '=';
  p.families.forEach((ch, f) => ch.forEach((c, i) => (g[c] = i === 0 ? 'ABCDEFG'[f] : 'abcdefg'[f])));
  const d = pondDistance(p); const h0 = p.families.reduce((s, c) => s + d[c[0]], 0);
  console.log(`seed ${seed} L${level} opt ${p.optimal} h0 ${h0} budget ${p.budget} dep ${stats.dependent} src ${p.source}`);
  for (let y = 0; y < p.h; y++) console.log('  ' + g.slice(y * p.w, y * p.w + p.w).join(' '));
}
