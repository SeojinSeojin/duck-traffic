/**
 * A* solver over full board states (every family's chain). Transitions mirror rules.ts
 * exactly (forward/left/right, no overlap with any duck incl. own tail, blocks, walls, pond
 * exit removes the family); solutions are re-validated through `apply` in the tests.
 *
 * Heuristic: sum over families of the static-grid BFS distance from the mother to the pond
 * (each move advances one mother by one cell, so it is admissible and consistent) → optimal.
 */
import { DX, DY, type Dir, type Move, type Puzzle, facingOf, reverseOf } from './rules';

export interface SolveResult { moves: Move[]; expanded: number }

/** Static distance (blocks only) from each cell to the nearest pond cell; 255 = unreachable. */
export function pondDistance(p: Pick<Puzzle, 'w' | 'h' | 'pond' | 'blocks'>): Uint8Array {
  const n = p.w * p.h;
  const dist = new Uint8Array(n).fill(255);
  const blocked = new Uint8Array(n);
  for (const b of p.blocks) blocked[b.cell] = 1;
  const q: number[] = [];
  for (const c of p.pond) { dist[c] = 0; q.push(c); }
  for (let i = 0; i < q.length; i++) {
    const c = q[i], x = c % p.w, y = (c / p.w) | 0;
    for (let d = 0; d < 4; d++) {
      const nx = x + DX[d], ny = y + DY[d];
      if (nx < 0 || ny < 0 || nx >= p.w || ny >= p.h) continue;
      const nc = ny * p.w + nx;
      if (blocked[nc] || dist[nc] !== 255) continue;
      dist[nc] = dist[c] + 1;
      q.push(nc);
    }
  }
  return dist;
}

const keyOf = (chains: number[][]) => chains.map((c) => String.fromCharCode(...c.map((v) => v + 48))).join('|');

/** Successors of a state: [move, nextChains]. Pure, mirrors rules.checkMove/apply. */
export function successors(p: Puzzle, chains: number[][], blocked: Uint8Array, pond: Uint8Array): [Move, number[][]][] {
  const occ = new Uint8Array(p.w * p.h);
  for (const c of chains) for (const cell of c) occ[cell] = 1;
  const out: [Move, number[][]][] = [];
  for (let f = 0; f < chains.length; f++) {
    const ch = chains[f];
    if (ch.length === 0) continue;
    const back = reverseOf(facingOf(p, ch));
    const x = ch[0] % p.w, y = (ch[0] / p.w) | 0;
    for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
      if (d === back) continue;
      const nx = x + DX[d], ny = y + DY[d];
      if (nx < 0 || ny < 0 || nx >= p.w || ny >= p.h) continue;
      const t = ny * p.w + nx;
      if (blocked[t] || occ[t]) continue;
      const next = chains.slice();
      next[f] = pond[t] ? [] : [t, ...ch.slice(0, -1)];
      out.push([{ f, d }, next]);
    }
  }
  return out;
}

class Heap {
  private a: number[] = [];
  private pr: number[] = [];
  get size() { return this.a.length; }
  push(v: number, pri: number) {
    const a = this.a, pr = this.pr;
    let i = a.length; a.push(v); pr.push(pri);
    while (i > 0) {
      const j = (i - 1) >> 1;
      if (pr[j] <= pri) break;
      a[i] = a[j]; pr[i] = pr[j]; i = j;
    }
    a[i] = v; pr[i] = pri;
  }
  pop(): number {
    const a = this.a, pr = this.pr;
    const top = a[0];
    const v = a.pop()!, pv = pr.pop()!;
    if (a.length) {
      let i = 0;
      for (;;) {
        const l = 2 * i + 1, r = l + 1;
        let m = i, mp = pv;
        if (l < a.length && pr[l] < mp) { m = l; mp = pr[l]; }
        if (r < a.length && pr[r] < mp) { m = r; mp = pr[r]; }
        if (m === i) break;
        a[i] = a[m]; pr[i] = pr[m]; i = m;
      }
      a[i] = v; pr[i] = pv;
    }
    return top;
  }
}

/**
 * Optimal solve from `chains` (defaults to the puzzle's start). Returns null if unsolvable or
 * if more than `cap` states are expanded (treated as "too hard / unknown" by the generator).
 * `maxCost` prunes every node whose f = g + h exceeds it (solutions longer than that are ignored).
 */
export function solve(p: Puzzle, cap = 200_000, start: number[][] = p.families, maxCost = Infinity): SolveResult | null {
  const blocked = new Uint8Array(p.w * p.h);
  for (const b of p.blocks) blocked[b.cell] = 1;
  const pond = new Uint8Array(p.w * p.h);
  for (const c of p.pond) pond[c] = 1;
  const dist = pondDistance(p);
  const h = (chains: number[][]) => {
    let s = 0;
    for (const c of chains) if (c.length) s += dist[c[0]] === 255 ? 1e6 : dist[c[0]];
    return s;
  };
  const states: number[][][] = [];
  const g: number[] = [];
  const parent: number[] = [];
  const pmove: Move[] = [];
  const seen = new Map<string, number>();
  const heap = new Heap();
  const h0 = h(start);
  if (h0 >= 1e6 || h0 > maxCost) return null;
  states.push(start.map((c) => c.slice())); g.push(0); parent.push(-1); pmove.push({ f: -1, d: 0 });
  seen.set(keyOf(start), 0);
  // priority: f * 64 - g (prefer deeper nodes among equal f)
  heap.push(0, h0 * 64);
  const closed: boolean[] = [];
  let expanded = 0;
  while (heap.size) {
    const i = heap.pop();
    if (closed[i]) continue;
    closed[i] = true;
    const cur = states[i];
    if (cur.every((c) => c.length === 0)) {
      const moves: Move[] = [];
      for (let k = i; parent[k] !== -1; k = parent[k]) moves.push(pmove[k]);
      return { moves: moves.reverse(), expanded };
    }
    if (++expanded > cap) return null;
    for (const [mv, next] of successors(p, cur, blocked, pond)) {
      const k = keyOf(next);
      const ng = g[i] + 1;
      const j = seen.get(k);
      if (j !== undefined && g[j] <= ng) continue;
      const hn = h(next);
      if (hn >= 1e6 || ng + hn > maxCost) continue;
      let idx: number;
      if (j === undefined) { idx = states.length; states.push(next); g.push(ng); parent.push(i); pmove.push(mv); seen.set(k, idx); }
      else { idx = j; g[j] = ng; parent[j] = i; pmove[j] = mv; closed[j] = false; }
      heap.push(idx, (ng + hn) * 64 - ng);
    }
  }
  return null;
}

/**
 * Can family f reach the pond on its own if every other family stays frozen?
 * Used by the generator to require untangling (some families depend on others moving first).
 */
export function soloCanExit(p: Puzzle, chains: number[][], f: number, cap = 20_000): boolean {
  const solo = chains.map((c, i) => (i === f ? c : []));
  const frozen = new Uint8Array(p.w * p.h);
  chains.forEach((c, i) => { if (i !== f) for (const cell of c) frozen[cell] = 1; });
  const blocked = new Uint8Array(p.w * p.h);
  for (const b of p.blocks) blocked[b.cell] = 1;
  for (let i = 0; i < frozen.length; i++) if (frozen[i]) blocked[i] = 1;
  const pond = new Uint8Array(p.w * p.h);
  for (const c of p.pond) pond[c] = 1;
  const seen = new Set<string>([keyOf(solo)]);
  const q = [solo];
  for (let i = 0; i < q.length && i < cap; i++) {
    for (const [, next] of successors(p, q[i], blocked, pond)) {
      if (next[f].length === 0) return true;
      const k = keyOf(next);
      if (!seen.has(k)) { seen.add(k); q.push(next); }
    }
  }
  return false;
}
