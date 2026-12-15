// Runs the seeded generator + solver off the main thread so the meadow never freezes.
import { generate } from './generator';

self.onmessage = (e: MessageEvent<{ id: number; seed: number; level: number }>) => {
  const { id, seed, level } = e.data;
  const { puzzle, stats } = generate(seed, level);
  (self as unknown as Worker).postMessage({ id, puzzle, stats });
};
