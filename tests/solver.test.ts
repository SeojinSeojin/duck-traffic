import { describe, it, expect } from 'vitest';
import { apply, newGame, type GameState, type Puzzle, slackFor } from '../src/game/rules';
import { solve } from '../src/game/solver';
import { generate } from '../src/game/generator';
import { FALLBACK } from '../src/game/fallback';

/** Replays moves through the real rules; returns the final state. */
function replay(p: Puzzle, moves: Puzzle['solution']): GameState {
  let s = newGame(p);
  for (const m of moves) s = apply(s, m).state; // apply throws on any illegal move
  return s;
}

describe('solver', () => {
  for (const fb of FALLBACK) {
    it(`re-solves fallback ${fb.source} optimally and its solution replays to a win`, () => {
      const res = solve(fb, 400_000);
      expect(res).not.toBeNull();
      expect(res!.moves.length).toBe(fb.optimal);
      expect(fb.budget).toBe(fb.optimal + slackFor(fb.optimal));
      const end = replay(fb, res!.moves);
      expect(end.status).toBe('won');
      expect(end.movesUsed).toBe(fb.optimal);
      expect(replay(fb, fb.solution).status).toBe('won');
      console.log(`${fb.source}: L${fb.level} families ${fb.families.length} optimal ${fb.optimal} expanded ${res!.expanded}`);
    });
  }

  it('generated puzzles (levels 1-5, seeds 1-6) are solvable and replay to a win', () => {
    for (let level = 1; level <= 5; level++) for (let seed = 1; seed <= 6; seed++) {
      const { puzzle } = generate(seed, level);
      const end = replay(puzzle, puzzle.solution);
      expect(end.status).toBe('won');
      expect(puzzle.solution.length).toBe(puzzle.optimal);
      expect(puzzle.families.length).toBeGreaterThanOrEqual(4);
      expect(puzzle.families.length).toBeLessThanOrEqual(7);
      expect(puzzle.optimal).toBeGreaterThanOrEqual(8);
    }
  }, 120_000);

  it('generation is deterministic per seed and level', () => {
    expect(JSON.stringify(generate(42, 2).puzzle)).toBe(JSON.stringify(generate(42, 2).puzzle));
    expect(JSON.stringify(generate(42, 2).puzzle)).not.toBe(JSON.stringify(generate(43, 2).puzzle));
  });

  it('solver optimum matches a re-solve of a generated puzzle with a bigger cap', () => {
    const { puzzle } = generate(7, 1);
    expect(solve(puzzle, 500_000)!.moves.length).toBe(puzzle.optimal);
  });
});
