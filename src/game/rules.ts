/**
 * Duck Traffic — pure rules (no THREE / DOM). Single source of truth for movement, exits,
 * undo, end conditions. The view only animates the events `apply` returns.
 *
 * Board cells are indexed `y * w + x`, (0,0) top-left, y grows "south" (toward the camera).
 * A family is a chain of cells: chain[0] is the mother, chain[1..] the ducklings in order.
 * A move steps the mother one cell forward / left / right; every duckling takes its
 * predecessor's old cell. A mother stepping onto a pond cell leads the family out.
 */

export type Dir = 0 | 1 | 2 | 3; // N E S W
export const DX = [0, 1, 0, -1] as const;
export const DY = [-1, 0, 1, 0] as const;
export const DIR_NAMES = ['north', 'east', 'south', 'west'] as const;

export type BlockKind = 'rock' | 'bush' | 'fence';
export interface Block { cell: number; kind: BlockKind }

export interface Puzzle {
  w: number;
  h: number;
  /** Pond cells: a mother entering one leads her family out. */
  pond: number[];
  /** Edge the pond touches (used by the view for the water outside the board). */
  pondSide: Dir;
  blocks: Block[];
  /** Initial chains, mother first. */
  families: number[][];
  /** Minimum number of moves (solver-verified). */
  optimal: number;
  /** Move budget = optimal + slack. */
  budget: number;
  /** One optimal solution (solver output), replayable through `apply`. */
  solution: Move[];
  seed: number;
  level: number;
  /** 'generated' or the fallback id. */
  source: string;
}

export interface Move { f: number; d: Dir }

export type Status = 'playing' | 'won' | 'lost';
export type LossReason = 'budget' | 'stuck' | null;

export interface Snapshot {
  chains: number[][];
  movesUsed: number;
  rescued: number;
  status: Status;
  loss: LossReason;
}

export interface GameState extends Snapshot {
  puzzle: Puzzle;
  undoLeft: number;
  history: Snapshot[];
}

export type MoveEvent =
  | { type: 'move'; f: number; d: Dir; from: number[]; to: number[] }
  | { type: 'exit'; f: number; d: Dir; from: number[]; pondCell: number }
  | { type: 'won' }
  | { type: 'lost'; reason: Exclude<LossReason, null> };

export type Illegal = 'gone' | 'over' | 'reverse' | 'wall' | 'block' | 'duck';

export const UNDO_LIMIT = 3;

export const cellOf = (p: { w: number }, x: number, y: number) => y * p.w + x;
export const xyOf = (p: { w: number }, c: number): [number, number] => [c % p.w, Math.floor(c / p.w)];

/** Direction from cell a to an orthogonally adjacent cell b (or -1). */
export function dirBetween(p: { w: number }, a: number, b: number): Dir | -1 {
  const [ax, ay] = xyOf(p, a), [bx, by] = xyOf(p, b);
  for (let d = 0; d < 4; d++) if (ax + DX[d] === bx && ay + DY[d] === by) return d as Dir;
  return -1;
}

/** A mother faces away from her first duckling. */
export function facingOf(p: { w: number }, chain: number[]): Dir {
  const d = dirBetween(p, chain[1], chain[0]);
  return (d === -1 ? 0 : d) as Dir;
}

export const leftOf = (d: Dir) => ((d + 3) % 4) as Dir;
export const rightOf = (d: Dir) => ((d + 1) % 4) as Dir;
export const reverseOf = (d: Dir) => ((d + 2) % 4) as Dir;

export function newGame(puzzle: Puzzle): GameState {
  return {
    puzzle,
    chains: puzzle.families.map((c) => c.slice()),
    movesUsed: 0,
    rescued: 0,
    status: 'playing',
    loss: null,
    undoLeft: UNDO_LIMIT,
    history: [],
  };
}

function snapshot(s: GameState): Snapshot {
  return { chains: s.chains.map((c) => c.slice()), movesUsed: s.movesUsed, rescued: s.rescued, status: s.status, loss: s.loss };
}

/** Cell -> occupying family index (or -1). */
export function occupancy(p: Puzzle, chains: number[][]): Int8Array {
  const occ = new Int8Array(p.w * p.h).fill(-1);
  chains.forEach((c, f) => { for (const cell of c) occ[cell] = f; });
  return occ;
}

export function blockGrid(p: Puzzle): Uint8Array {
  const g = new Uint8Array(p.w * p.h);
  for (const b of p.blocks) g[b.cell] = 1;
  return g;
}

export function pondGrid(p: Puzzle): Uint8Array {
  const g = new Uint8Array(p.w * p.h);
  for (const c of p.pond) g[c] = 1;
  return g;
}

/** Target cell of moving family f's mother in direction d, or -1 if off-board. */
export function targetCell(p: Puzzle, chain: number[], d: Dir): number {
  const [x, y] = xyOf(p, chain[0]);
  const nx = x + DX[d], ny = y + DY[d];
  if (nx < 0 || ny < 0 || nx >= p.w || ny >= p.h) return -1;
  return cellOf(p, nx, ny);
}

/** Why a move is illegal, or null if it is legal. */
export function checkMove(s: Pick<GameState, 'puzzle' | 'chains' | 'status'>, m: Move): Illegal | null {
  if (s.status !== 'playing') return 'over';
  const p = s.puzzle;
  const chain = s.chains[m.f];
  if (!chain || chain.length === 0) return 'gone';
  if (m.d === reverseOf(facingOf(p, chain))) return 'reverse';
  const t = targetCell(p, chain, m.d);
  if (t < 0) return 'wall';
  if (p.blocks.some((b) => b.cell === t)) return 'block';
  if (s.chains.some((c) => c.includes(t))) return 'duck'; // includes own body/tail: no overlap ever
  return null;
}

/** Legal directions for family f, in order forward, left, right. */
export function legalDirs(s: Pick<GameState, 'puzzle' | 'chains' | 'status'>, f: number): Dir[] {
  const chain = s.chains[f];
  if (!chain || chain.length === 0 || s.status !== 'playing') return [];
  const fw = facingOf(s.puzzle, chain);
  return [fw, leftOf(fw), rightOf(fw)].filter((d) => checkMove(s, { f, d }) === null);
}

export function legalMoves(s: Pick<GameState, 'puzzle' | 'chains' | 'status'>): Move[] {
  const out: Move[] = [];
  s.chains.forEach((_, f) => { for (const d of legalDirs(s, f)) out.push({ f, d }); });
  return out;
}

export function hasLegalMove(s: Pick<GameState, 'puzzle' | 'chains' | 'status'>): boolean {
  return legalMoves(s).length > 0;
}

/** Remaining families on the board. */
export const remaining = (s: Pick<GameState, 'chains'>) => s.chains.filter((c) => c.length > 0).length;

/** Apply a move. Returns a new state (input is not mutated) and the events to animate. */
export function apply(s: GameState, m: Move): { state: GameState; events: MoveEvent[] } {
  const bad = checkMove(s, m);
  if (bad) throw new Error(`illegal move ${JSON.stringify(m)}: ${bad}`);
  const p = s.puzzle;
  const history = s.history.concat([snapshot(s)]);
  const chains = s.chains.map((c) => c.slice());
  const from = chains[m.f];
  const t = targetCell(p, from, m.d);
  const events: MoveEvent[] = [];
  let rescued = s.rescued;
  if (p.pond.includes(t)) {
    chains[m.f] = [];
    rescued++;
    events.push({ type: 'exit', f: m.f, d: m.d, from: from.slice(), pondCell: t });
  } else {
    const to = [t, ...from.slice(0, -1)];
    chains[m.f] = to;
    events.push({ type: 'move', f: m.f, d: m.d, from: from.slice(), to });
  }
  const next: GameState = { ...s, chains, rescued, movesUsed: s.movesUsed + 1, history };
  if (remaining(next) === 0) {
    next.status = 'won';
    events.push({ type: 'won' });
  } else if (next.movesUsed >= p.budget) {
    next.status = 'lost'; next.loss = 'budget';
    events.push({ type: 'lost', reason: 'budget' });
  } else if (!hasLegalMove(next)) {
    next.status = 'lost'; next.loss = 'stuck';
    events.push({ type: 'lost', reason: 'stuck' });
  }
  return { state: next, events };
}

export function canUndo(s: GameState): boolean { return s.undoLeft > 0 && s.history.length > 0; }

/** Exact snapshot restore of the state before the last move; costs one undo token. */
export function undo(s: GameState): GameState {
  if (!canUndo(s)) return s;
  const snap = s.history[s.history.length - 1];
  return {
    ...s,
    chains: snap.chains.map((c) => c.slice()),
    movesUsed: snap.movesUsed,
    rescued: snap.rescued,
    status: snap.status,
    loss: snap.loss,
    history: s.history.slice(0, -1),
    undoLeft: s.undoLeft - 1,
  };
}

export const movesLeft = (s: GameState) => Math.max(0, s.puzzle.budget - s.movesUsed);

/** Score: 100 per rescued family, +20 per unused move on a win. */
export function scoreOf(s: GameState): number {
  return s.rescued * 100 + (s.status === 'won' ? movesLeft(s) * 20 : 0);
}

/** 3 stars = optimal, 2 = within half the slack, 1 = solved. 0 if not won. */
export function starsOf(s: GameState): number {
  if (s.status !== 'won') return 0;
  const p = s.puzzle;
  const slack = p.budget - p.optimal;
  if (s.movesUsed <= p.optimal) return 3;
  if (s.movesUsed <= p.optimal + Math.ceil(slack / 2)) return 2;
  return 1;
}

export function slackFor(optimal: number): number { return Math.max(3, Math.ceil(optimal * 0.3)); }

/** Canonical full-state hash for tests (undo exactness). */
export function hashState(s: GameState): string {
  return JSON.stringify([s.chains, s.movesUsed, s.rescued, s.status, s.loss]);
}
