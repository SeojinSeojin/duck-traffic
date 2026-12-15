# Duck Traffic

<!-- play -->
**▶ Play in your browser: [https://seojinseojin.github.io/duck-traffic/](https://seojinseojin.github.io/duck-traffic/)** (desktop or phone)

<p>
  <img src="docs/screenshots/desktop-04-midgame.png" alt="Desktop gameplay" width="620">
  <img src="docs/screenshots/mobile-03-selected.png" alt="Phone gameplay" width="200">
</p>


Untangle waddling duck families and guide them to the pond. A short, turn-based cozy puzzle for
desktop and phones (Vite + TypeScript + Three.js, no backend).

![Duck Traffic on desktop](docs/screenshots/desktop-03-selected.png)

## Rules (one sentence)
Steer each mother duck forward, left or right — her ducklings follow in line — and get every family into the
pond within the move budget.

- 7×7 meadow with a pond on the far edge, rocks / bushes / fences, and 4–7 duck families (a mother plus 1–3
  ducklings, marked by a coloured ring, collar and numbered badge).
- A move steps one mother one cell **forward, left or right** (never backwards). Each duckling takes the cell its
  predecessor just left. Nobody may step onto a rock, off the board, or onto any duck (including the family's own tail).
- A mother stepping onto a pond cell leads her whole family out — they waddle in one by one, splash, and free the space.
- **Win:** every family home. **Lose:** the move budget runs out, or no mother can move at all (detected exactly).
- Budget = solver optimum + slack (`max(3, ⌈30 %⌉)`). Score = 100 per family + 20 per unused move. Stars:
  ★★★ for the optimal move count, ★★ within half the slack, ★ for any solve.
- 3 exact undos per puzzle (also from the loss card). Retry replays the same layout; Next / Skip moves on.

## Controls
| Action | Mouse / touch | Keyboard |
|---|---|---|
| Select a family | tap any of its ducks | `1`–`7`, `Tab` cycles |
| Steer | tap an arrow, or swipe from the mother | arrow keys / WASD |
| Undo | Undo button | `U`, `Z`, `Backspace` |
| Restart puzzle | ⟲ button | `R` |
| Deselect | tap empty grass | `Esc` |

Sound and reduced-motion toggles sit in the top bar and are remembered locally, along with your best score.

## Puzzles
Every puzzle is generated from a seed (`?seed=123&level=2` reproduces one) and kept only if an **A\* solver over
full board states** solves it with an interesting optimum: enough moves, at least 2–3 families that cannot leave
until others move, and a minimum number of detour moves beyond plain walking distance. Generation runs in a Web
Worker; the next puzzle is prefetched while you play. A frozen, solver-verified fallback set
(`src/game/fallback.ts`) is used if a seed yields nothing. Tests re-solve every fallback puzzle and replay solutions
through the real rules.

## Run / build / test
```bash
source ~/.nvm/nvm.sh && nvm use 22
npm ci
npm run dev        # http://127.0.0.1:5302
npm test           # vitest: rules, undo, solver replay, generator
npm run build      # static build in dist/
npm run smoke      # needs a build; Playwright desktop + 390×844 touch, screenshots → docs/screenshots/
npx vite-node scripts/puzzle-report.ts   # solver/generator numbers
```

## Deploy
`dist/` is a static site with relative paths (any static host). A manual GitHub Pages workflow is included
(`.github/workflows/deploy.yml`, `workflow_dispatch` only): enable Pages → Source: GitHub Actions, then run it.
It is **not** enabled.

## Credits
Duck model: Grab3D "Cute Duck" (CC0). Font: Fredoka (OFL). Everything else is procedural. See
[ASSET_CREDITS.md](ASSET_CREDITS.md) and [docs/SKILLS_USED.md](docs/SKILLS_USED.md). Code: MIT ([LICENSE](LICENSE)).
