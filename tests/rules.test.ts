import { describe, it, expect } from 'vitest';
import {
  type Puzzle, type GameState, type Dir, apply, checkMove, legalDirs, newGame, undo, facingOf, hashState,
  legalMoves, hasLegalMove, scoreOf, starsOf, UNDO_LIMIT,
} from '../src/game/rules';
import { Rng } from '../src/engine/rng';
import { FALLBACK } from '../src/game/fallback';

const N = 0 as Dir, E = 1 as Dir, S = 2 as Dir, W = 3 as Dir;

/** Tiny test puzzle from an ASCII map. A-G mothers, a-g ducklings listed in chain order. */
function mk(rows: string[], chains: [number, number][][], budget = 50): Puzzle {
  const h = rows.length, w = rows[0].length;
  const pond: number[] = [], blocks: Puzzle['blocks'] = [];
  rows.forEach((r, y) => [...r].forEach((ch, x) => {
    if (ch === '~') pond.push(y * w + x);
    if (ch === '#') blocks.push({ cell: y * w + x, kind: 'rock' });
  }));
  return {
    w, h, pond, pondSide: 0, blocks, families: chains.map((c) => c.map(([x, y]) => y * w + x)),
    optimal: 1, budget, solution: [], seed: 0, level: 1, source: 'test',
  };
}

describe('movement rules', () => {
  // Family 0 at (1,3) mother facing north, ducklings (1,4),(1,5)
  const p = mk([
    '.~~..',
    '.....',
    '.#...',
    '.....',
    '.....',
    '.....',
  ], [[[1, 3], [1, 4], [1, 5]], [[3, 3], [3, 4]]]);

  it('derives facing from the first duckling', () => {
    const s = newGame(p);
    expect(facingOf(p, s.chains[0])).toBe(N);
  });

  it('blocks moves into rocks, walls and other ducks', () => {
    const s = newGame(p);
    expect(checkMove(s, { f: 0, d: N })).toBe('block'); // rock at (1,2)
    const edge = newGame(mk(['~....', '.....', 'A....', 'a....'], [[[0, 2], [0, 3]]]));
    expect(checkMove(edge, { f: 0, d: W })).toBe('wall');
    const crowd = newGame(mk(['~....', '.....', '.AB..', '.ab..'], [[[1, 2], [1, 3]], [[2, 2], [2, 3]]]));
    expect(checkMove(crowd, { f: 0, d: E })).toBe('duck');
    expect(() => apply(crowd, { f: 0, d: E })).toThrow();
  });

  it('allows forward/left/right only, never reversing', () => {
    const s = newGame(p);
    expect(checkMove(s, { f: 1, d: S })).toBe('reverse');
    expect(legalDirs(s, 1).sort()).toEqual([N, E, W].sort());
    expect(legalDirs(s, 0).sort()).toEqual([E, W].sort()); // forward is the rock
  });

  it('ducklings follow the predecessor\'s old cell', () => {
    const s = newGame(p);
    const { state, events } = apply(s, { f: 0, d: E });
    const c = (x: number, y: number) => y * p.w + x;
    expect(state.chains[0]).toEqual([c(2, 3), c(1, 3), c(1, 4)]);
    expect(events[0]).toMatchObject({ type: 'move', f: 0, from: s.chains[0], to: state.chains[0] });
    expect(facingOf(p, state.chains[0])).toBe(E);
    expect(s.chains[0]).toEqual([c(1, 3), c(1, 4), c(1, 5)]); // input not mutated
  });

  it('never overlaps: a mother cannot step onto her own tail', () => {
    // Chain of 4 curled into a square: mother (1,1) facing N from (1,2); tail at (0,1).
    const q = mk(['~...', '....', '....', '....'], [[[1, 1], [1, 2], [0, 2], [0, 1]]]);
    const s = newGame(q);
    expect(checkMove(s, { f: 0, d: W })).toBe('duck');
  });

  it('random play never produces overlap and keeps chains connected', () => {
    for (const fb of FALLBACK) {
      const rng = new Rng(fb.optimal * 77);
      let s: GameState = newGame(fb);
      for (let i = 0; i < 200 && s.status === 'playing'; i++) {
        const ms = legalMoves(s);
        s = apply(s, rng.pick(ms)).state;
        const cells = s.chains.flat();
        expect(new Set(cells).size).toBe(cells.length);
        for (const b of fb.blocks) expect(cells).not.toContain(b.cell);
        for (const ch of s.chains) for (let k = 1; k < ch.length; k++) {
          const dx = Math.abs((ch[k] % fb.w) - (ch[k - 1] % fb.w)), dy = Math.abs(Math.floor(ch[k] / fb.w) - Math.floor(ch[k - 1] / fb.w));
          expect(dx + dy).toBe(1);
        }
      }
    }
  });
});

describe('exit, win and loss', () => {
  it('a mother entering the pond leads her family out and frees space', () => {
    const p = mk(['.~..', '.A..', '.a..', '.a..'], [[[1, 1], [1, 2], [1, 3]]]);
    const s = newGame(p);
    const { state, events } = apply(s, { f: 0, d: N });
    expect(state.chains[0]).toEqual([]);
    expect(state.rescued).toBe(1);
    expect(events.map((e) => e.type)).toEqual(['exit', 'won']);
    expect(state.status).toBe('won');
    expect(checkMove(state, { f: 0, d: N })).toBe('over');
  });

  it('exiting frees cells for other families', () => {
    // B (2,1) facing west into A's chain; A exits north, then B's path is clear.
    const p = mk(['.~...', '.AB..', '.a.b.', '.....'], [[[1, 1], [1, 2]], [[2, 1], [3, 1]]]);
    // fix B: mother (2,1), duckling (3,1) → facing west
    let s = newGame(p);
    expect(checkMove(s, { f: 1, d: W })).toBe('duck');
    s = apply(s, { f: 0, d: N }).state;
    expect(checkMove(s, { f: 1, d: W })).toBeNull();
  });

  it('detects "no legal move" exactly', () => {
    // Mother boxed in: rock ahead, wall left, other family right.
    const p = mk(['#~..', 'AB..', 'ab..', '##..'], [[[0, 1], [0, 2]], [[1, 1], [1, 2]]]);
    const s0 = newGame(p);
    // family 1 can move north into pond → not stuck yet
    expect(hasLegalMove(s0)).toBe(true);
    const q = mk(['#~#.', 'A#B.', 'a.b#', '....'], [[[0, 1], [0, 2]], [[2, 1], [2, 2]]]);
    const s1 = newGame(q);
    // A: N rock, E rock, W wall. B: N rock, E free → legal
    expect(legalDirs(s1, 0)).toEqual([]);
    expect(legalDirs(s1, 1)).toEqual([E]);
    expect(hasLegalMove(s1)).toBe(true);
    // A legal move for B into a pocket ends the game when nobody can move afterwards.
    const pocket = mk(['#~#.', 'A#.#', 'a#B#', '.#b#'], [[[0, 1], [0, 2]], [[2, 2], [2, 3]]]);
    const p1 = apply(newGame(pocket), { f: 1, d: N }); // B → (2,1): N (2,0) rock, E/W rock; A: N rock, E rock, W wall
    expect(p1.state.status).toBe('lost');
    expect(p1.state.loss).toBe('stuck');
    // Exact dead end: single family in a pocket.
    const dead = mk(['~##', '#.#', '#A#', '#a#'], [[[1, 2], [1, 3]]]);
    const d1 = apply(newGame(dead), { f: 0, d: N });
    expect(d1.state.status).toBe('lost');
    expect(d1.state.loss).toBe('stuck');
    expect(d1.events.at(-1)).toEqual({ type: 'lost', reason: 'stuck' });
  });

  it('loses when the move budget runs out', () => {
    const p = mk(['~....', '.....', '.....', '....A', '....a'], [[[4, 3], [4, 4]]], 2);
    let s = newGame(p);
    s = apply(s, { f: 0, d: N }).state;
    expect(s.status).toBe('playing');
    s = apply(s, { f: 0, d: N }).state;
    expect(s.status).toBe('lost');
    expect(s.loss).toBe('budget');
    expect(scoreOf(s)).toBe(0);
  });

  it('scores rescues plus unused moves and rates stars against the optimum', () => {
    const p = mk(['.~..', '.A..', '.a..', '....'], [[[1, 1], [1, 2]]], 5);
    const s = apply(newGame({ ...p, optimal: 1 }), { f: 0, d: N }).state;
    expect(scoreOf(s)).toBe(100 + 4 * 20);
    expect(starsOf(s)).toBe(3);
  });
});

describe('undo', () => {
  it('restores the exact previous state and is limited', () => {
    const fb = FALLBACK[0];
    const rng = new Rng(9);
    for (let trial = 0; trial < 1000; trial++) {
      let s = newGame(fb);
      const steps = rng.int(8);
      for (let i = 0; i < steps && s.status === 'playing'; i++) s = apply(s, rng.pick(legalMoves(s))).state;
      if (s.status !== 'playing') continue;
      const before = hashState(s);
      const after = apply(s, rng.pick(legalMoves(s))).state;
      const back = undo(after);
      expect(hashState(back)).toBe(before);
      expect(back.undoLeft).toBe(s.undoLeft - 1);
    }
    let s = newGame(fb);
    for (let i = 0; i < UNDO_LIMIT + 2; i++) s = apply(s, legalMoves(s)[0]).state;
    for (let i = 0; i < UNDO_LIMIT; i++) s = undo(s);
    expect(s.undoLeft).toBe(0);
    const h = hashState(s);
    expect(hashState(undo(s))).toBe(h); // no tokens left → no-op
  });

  it('undo revives a lost game', () => {
    const dead = mk(['~##', '#.#', '#A#', '#a#'], [[[1, 2], [1, 3]]]);
    const lost = apply(newGame(dead), { f: 0, d: N }).state;
    const back = undo(lost);
    expect(back.status).toBe('playing');
    expect(back.loss).toBeNull();
  });
});
