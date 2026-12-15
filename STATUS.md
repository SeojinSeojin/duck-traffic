# Duck Traffic — status

State: **PLAYABLE, gate checks below run locally on 2026-12-16** (human fun / session length unverified).

## Release gate
| Check | Result | Evidence |
|---|---|---|
| `npm ci` / install | PASS (starter lockfile, `npm install` by bootstrap) | `package-lock.json` |
| `npm test` | PASS — 2 files, 22 tests | `tests/rules.test.ts` (blocked path: rock/wall/duck, following, steering forward/left/right, no reverse, no overlap incl. own tail, random-play overlap/connectivity, exit frees space, exact no-legal-move detection, budget loss, score/stars, undo hash-exact ×1000 + limit, undo revives a loss), `tests/solver.test.ts` (re-solves all 6 fallback puzzles optimally and replays through `apply`; 30 generated puzzles levels 1–5 replay to a win; determinism) |
| `npm run build` | PASS (tsc + vite; main chunk ~700 kB / 183 kB gzip, worker chunk separate) | `dist/` |
| `npm run smoke` | PASS — 30/30 checks (16 desktop 1280×800 mouse+keyboard, 14 mobile 390×844 touch), no console/page/request errors | `scripts/play.mjs`, `artifacts/smoke-report.json` (local) |
| Full successful run in browser | PASS — solver's optimal solution replayed via real taps → win, 3 stars, score matches card, best stored | `docs/screenshots/*-05-win.png` |
| Loss / retry path | PASS — non-exiting moves until the budget runs out → "Out of moves" card → Retry restores the exact start; Restart button | `docs/screenshots/*-07-lost.png` |
| Screenshots inspected | yes (Read tool); fixed: pale pond, pond hidden under HUD, side ponds shrinking the phone board (pond now always on the far edge), badge covering arrows, loss card focus order | `docs/screenshots/` |

## Puzzle numbers (`npx vite-node scripts/puzzle-report.ts`, node 22)
```
fallback-1: L1 families 4 optimal 17 walk 15 detour 2 expanded 70
fallback-2: L1 families 4 optimal 18 walk 10 detour 8 expanded 1025
fallback-3: L2 families 5 optimal 21 walk 17 detour 4 expanded 486
fallback-4: L3 families 6 optimal 26 walk 22 detour 4 expanded 6176
fallback-5: L4 families 6 optimal 25 walk 21 detour 4 expanded 1020
fallback-6: L5 families 6 optimal 30 walk 23 detour 7 expanded 7834
level 1: 20 seeds, fallback used 0, optimal min 13 median 17 max 18, gen avg 10 ms worst 26 ms
level 2: 20 seeds, fallback used 0, optimal min 14 median 20 max 22, gen avg 50 ms worst 287 ms
level 3: 20 seeds, fallback used 0, optimal min 21 median 25 max 27, gen avg 258 ms worst 692 ms
level 4: 20 seeds, fallback used 0, optimal min 15 median 25 max 27, gen avg 156 ms worst 784 ms
level 5: 20 seeds, fallback used 0, optimal min 23 median 30 max 32, gen avg 1797 ms worst 5041 ms
```
("walk" = sum of static distances to the pond, a lower bound; "detour" = optimum − walk.)

## Known issues / unverified
- Fun, difficulty curve and real session length are not playtested by humans. Levels 1–2 lean on walking
  distance (detour ≥ 2–3 moves); the "interesting" filter is heuristic.
- Level 5+ generation can take up to ~5 s (node timing) in the worker; it is prefetched during the previous
  puzzle, but opening `?level=5` directly shows a short "Finding…" wait.
- The fallback set is frozen generator output (verified by the solver), not hand-authored.
- The "no legal move" loss is covered by unit tests; the browser smoke reaches the budget loss, not the jam loss.
- The Grab3D duck is a mallard drake model used for mothers; ducklings are the same model tinted yellow.
- Not tested on real phone hardware (touch emulation only); no glide/auto-advance mode.
- Not deployed; Pages workflow is manual-only and Pages is not enabled.
