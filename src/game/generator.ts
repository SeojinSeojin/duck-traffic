/**
 * Seeded puzzle generator: place a pond, obstacles and snake-like duck families, then keep
 * only layouts the A* solver solves optimally with an interesting minimum (enough moves and
 * at least N families that cannot leave until others move). Deterministic per (seed, level):
 * attempts are bounded by counts, never by wall-clock time. Falls back to the verified
 * authored set when no candidate qualifies.
 */
import { Rng } from '../engine/rng';
import { DX, DY, type Block, type BlockKind, type Dir, type Puzzle, slackFor, hasLegalMove } from './rules';
import { solve, soloCanExit, pondDistance } from './solver';
import { FALLBACK } from './fallback';

export const W = 7, H = 7;

export interface LevelParams {
  families: [number, number]; blocks: [number, number];
  minOpt: number; maxOpt: number;
  /** Families that cannot leave while the others stay put. */
  minDependent: number;
  /** Extra moves the optimum needs beyond the sum of plain walking distances (turn-arounds, side-steps). */
  minDetour: number;
}

export function paramsFor(level: number): LevelParams {
  if (level <= 1) return { families: [4, 4], blocks: [5, 7], minOpt: 9, maxOpt: 18, minDependent: 2, minDetour: 2 };
  if (level === 2) return { families: [4, 5], blocks: [5, 8], minOpt: 11, maxOpt: 22, minDependent: 2, minDetour: 3 };
  if (level <= 4) return { families: [5, 6], blocks: [5, 8], minOpt: 13, maxOpt: 27, minDependent: 3, minDetour: 4 };
  return { families: [6, 7], blocks: [5, 8], minOpt: 16, maxOpt: 32, minDependent: 3, minDetour: 5 };
}

/** Mix seed and level into a sub-seed (deterministic). */
export function mix(a: number, b: number): number {
  let h = (a ^ Math.imul(b + 0x9e3779b9, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/** Build one random candidate layout (not yet verified). */
export function candidate(rng: Rng, level: number): Omit<Puzzle, 'optimal' | 'budget' | 'solution'> | null {
  const prm = paramsFor(level);
  const n = W * H;
  const used = new Uint8Array(n);
  // Pond on the north edge, 2–3 cells wide, at a seeded position.
  // The pond always sits on the far (north) edge so portrait phones keep a tall, readable board.
  const side = 0 as Dir;
  const width = 2 + rng.int(2);
  const start = 1 + rng.int((side === 0 ? W : H) - width - 1);
  const pond: number[] = [];
  for (let i = 0; i < width; i++) {
    const k = start + i;
    const c = side === 0 ? k : side === 1 ? k * W + (W - 1) : k * W;
    pond.push(c); used[c] = 1;
  }
  // Keep the cells right in front of the pond free of obstacles so it is never sealed.
  const apron = new Uint8Array(n);
  for (const c of pond) {
    const x = c % W, y = (c / W) | 0;
    const ix = side === 1 ? x - 1 : side === 3 ? x + 1 : x;
    const iy = side === 0 ? y + 1 : y;
    apron[iy * W + ix] = 1;
  }
  // Pond-edge row/column outside the pond itself is reeds-and-grass: usable cells.
  const blocks: Block[] = [];
  const nb = prm.blocks[0] + rng.int(prm.blocks[1] - prm.blocks[0] + 1);
  const kinds: BlockKind[] = ['rock', 'bush', 'fence'];
  for (let tries = 0; blocks.length < nb && tries < 200; tries++) {
    const c = rng.int(n);
    if (used[c] || apron[c]) continue;
    used[c] = 1;
    blocks.push({ cell: c, kind: rng.pick(kinds) });
  }
  const families: number[][] = [];
  const nf = prm.families[0] + rng.int(prm.families[1] - prm.families[0] + 1);
  for (let tries = 0; families.length < nf && tries < 400; tries++) {
    const len = 2 + rng.int(3); // mother + 1..3 ducklings
    const s = rng.int(n);
    if (used[s]) continue;
    const walk = [s];
    const taken = new Set(walk);
    let ok = true;
    while (walk.length < len) {
      const c = walk[walk.length - 1], x = c % W, y = (c / W) | 0;
      const opts: number[] = [];
      for (let d = 0; d < 4; d++) {
        const nx = x + DX[d], ny = y + DY[d];
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const nc = ny * W + nx;
        if (!used[nc] && !taken.has(nc)) opts.push(nc);
      }
      if (!opts.length) { ok = false; break; }
      const nc = rng.pick(opts);
      walk.push(nc); taken.add(nc);
    }
    if (!ok) continue;
    const chain = walk.reverse(); // head of the walk is the mother
    for (const c of chain) used[c] = 1;
    families.push(chain);
  }
  if (families.length < prm.families[0]) return null;
  return { w: W, h: H, pond, pondSide: side, blocks, families, seed: rng.seed, level, source: 'generated' };
}

export interface GenStats { attempts: number; expanded: number; dependent: number }

/** Verify a candidate; returns the full puzzle or null. */
export function verify(c: Omit<Puzzle, 'optimal' | 'budget' | 'solution'>, prm: LevelParams, cap: number, stats?: GenStats): Puzzle | null {
  const dist = pondDistance(c);
  if (c.families.some((f) => dist[f[0]] === 255)) return null;
  const base: Puzzle = { ...c, optimal: 0, budget: 0, solution: [] };
  if (!hasLegalMove({ puzzle: base, chains: c.families, status: 'playing' })) return null;
  let dependent = 0;
  for (let f = 0; f < c.families.length; f++) if (!soloCanExit(base, c.families, f)) dependent++;
  if (dependent < prm.minDependent) return null;
  const h0 = c.families.reduce((sum, f) => sum + dist[f[0]], 0);
  if (h0 + prm.minDetour > prm.maxOpt) return null;
  const res = solve(base, cap, c.families, prm.maxOpt);
  if (stats) stats.expanded += res?.expanded ?? cap;
  if (!res) return null;
  const opt = res.moves.length;
  if (opt < prm.minOpt || opt > prm.maxOpt) return null;
  if (opt - h0 < prm.minDetour) return null;
  if (stats) stats.dependent = dependent;
  return { ...base, optimal: opt, budget: opt + slackFor(opt), solution: res.moves };
}

export function generate(seed: number, level: number, opts: { attempts?: number; cap?: number } = {}): { puzzle: Puzzle; stats: GenStats } {
  const prm = paramsFor(level);
  const stats: GenStats = { attempts: 0, expanded: 0, dependent: 0 };
  const attempts = opts.attempts ?? 400;
  const cap = opts.cap ?? 25_000;
  for (let a = 0; a < attempts; a++) {
    stats.attempts = a + 1;
    const rng = new Rng(mix(seed, level * 1000 + a));
    const c = candidate(rng, level);
    if (!c) continue;
    const p = verify(c, prm, cap, stats);
    if (p) return { puzzle: { ...p, seed, level }, stats };
  }
  const fb = FALLBACK[(level - 1 + seed) % FALLBACK.length];
  return { puzzle: { ...fb, seed, level }, stats };
}
