import '@fontsource/fredoka/400.css';
import '@fontsource/fredoka/600.css';
import './engine/styles.css';
import './game/duck.css';
import { Stage } from './engine/stage';
import { Shell } from './engine/ui';
import { Tweens } from './engine/tween';
import { Particles } from './engine/particles';
import { runLoop, exposeTestHook, urlSeed } from './engine/loop';
import { randomSeed } from './engine/rng';
import { audio } from './engine/audio';
import {
  type Dir, type GameState, type Puzzle, type Illegal, apply, canUndo, checkMove, legalDirs, newGame, undo, targetCell,
  movesLeft, scoreOf, starsOf, remaining, UNDO_LIMIT, facingOf,
} from './game/rules';
import { generate, mix } from './game/generator';
import { BoardView, FAMILY_COLORS, FAMILY_NAMES } from './game/view';

// ---------------------------------------------------------------- setup
const shell = new Shell({ title: 'Duck Traffic', ns: 'duck-traffic' });
const stage = new Stage(document.getElementById('app')!, {
  background: '#cfe2b4', pitch: 52, sunColor: '#fff1d6', skyColor: '#f6fbe9', groundColor: '#8faa6c', sunIntensity: 2.0, hemiIntensity: 1.45, shadowSize: 9,
});
stage.insets.bottom = 78;
const tweens = new Tweens();
const fx = new Particles(stage.scene);
const view = new BoardView(stage.scene, tweens, fx);
audio.musicRoot = 62;

const params = new URLSearchParams(location.search);
const baseSeed = urlSeed() ?? randomSeed();
let level = Math.max(1, Number(params.get('level')) || 1);
const puzzleSeed = (lv: number) => mix(baseSeed, lv);

let puzzle: Puzzle | null = null;
let state: GameState | null = null;
let selected = -1;
let busy = false;
let generating = false;
let started = false;

// undo button + selection label (bottom HUD)
const hud = document.getElementById('hud')!;
const dock = document.createElement('div');
dock.className = 'dock';
dock.innerHTML = `
  <button class="btn undo" id="btn-undo" aria-label="Undo last move (U)"><svg viewBox="0 0 24 24"><path d="M9 7 4 12l5 5" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/><path d="M5 12h9a5 5 0 0 1 0 10h-2" stroke="currentColor" stroke-width="2.4" fill="none" stroke-linecap="round"/></svg><span>Undo</span><b id="undo-count">3</b></button>`;
hud.appendChild(dock);
const undoBtn = dock.querySelector('#btn-undo') as HTMLButtonElement;
undoBtn.onclick = () => { audio.unlock(); doUndo(); };

shell.stat('puzzle', 'Puzzle', 1);
shell.stat('moves', 'Moves left', '–');
shell.stat('home', 'Home', '0/0');
shell.stat('best', 'Best', shell.store.get('best', 0));
stage.resize();
stage.setFocus(view.focusBox);

// ---------------------------------------------------------------- puzzle loading (worker)
let worker: Worker | null = null;
try { worker = new Worker(new URL('./game/gen.worker.ts', import.meta.url), { type: 'module' }); } catch { worker = null; }
const pending = new Map<number, (p: Puzzle) => void>();
const cache = new Map<string, Promise<Puzzle>>();
let reqId = 0;
if (worker) worker.onmessage = (e: MessageEvent<{ id: number; puzzle: Puzzle }>) => { pending.get(e.data.id)?.(e.data.puzzle); pending.delete(e.data.id); };

function requestPuzzle(lv: number): Promise<Puzzle> {
  const key = `${baseSeed}:${lv}`;
  let p = cache.get(key);
  if (!p) {
    p = new Promise<Puzzle>((resolve) => {
      if (worker) { const id = ++reqId; pending.set(id, resolve); worker.postMessage({ id, seed: puzzleSeed(lv), level: lv }); }
      else setTimeout(() => resolve(generate(puzzleSeed(lv), lv).puzzle), 0);
    });
    cache.set(key, p);
  }
  return p;
}

async function loadLevel(lv: number): Promise<void> {
  level = lv;
  generating = true;
  shell.setHint('Finding a fresh tangle of ducks…');
  const p = await requestPuzzle(lv);
  await view.build(p);
  puzzle = p;
  stage.setFocus(view.focusBox);
  generating = false;
  startPuzzle();
  void requestPuzzle(lv + 1); // prefetch the next puzzle
}

function startPuzzle(): void {
  if (!puzzle) return;
  state = newGame(puzzle);
  busy = false;
  view.sync(state);
  select(-1);
  refreshHud();
  shell.setHint('Tap a duck family, then an arrow to steer the mother.');
}

// ---------------------------------------------------------------- HUD
function refreshHud(): void {
  if (!state || !puzzle) return;
  shell.stat('puzzle', 'Puzzle', level);
  shell.stat('moves', 'Moves left', movesLeft(state));
  shell.stat('home', 'Home', `${state.rescued}/${puzzle.families.length}`);
  shell.stat('best', 'Best', shell.store.get('best', 0));
  (document.getElementById('undo-count') as HTMLElement).textContent = String(state.undoLeft);
  undoBtn.disabled = !canUndo(state) || busy;
  document.getElementById('stat-moves')!.classList.toggle('low', movesLeft(state) <= 3);
}

function legalTargets(f: number): { d: Dir; cell: number }[] {
  if (!state || f < 0) return [];
  return legalDirs(state, f).map((d) => ({ d, cell: targetCell(state!.puzzle, state!.chains[f], d) }));
}

function select(f: number): void {
  if (!state) return;
  if (f >= 0 && state.chains[f].length === 0) f = -1;
  selected = f;
  view.setSelection(f, state, legalTargets(f));
  if (f >= 0) {
    const n = legalTargets(f).length;
    shell.setHint(n ? `${FAMILY_NAMES[f]} family: tap an arrow, swipe, or use the arrow keys.` : `${FAMILY_NAMES[f]} family is boxed in — free a path first.`);
  }
}

const REASONS: Record<Illegal, string> = {
  reverse: 'Ducks never waddle backwards', block: 'Something is in the way', duck: 'Another duck is there',
  wall: 'That way leaves the meadow', gone: 'Already home', over: '',
};

async function tryMove(f: number, d: Dir): Promise<void> {
  if (!state || busy || state.status !== 'playing') return;
  const bad = checkMove(state, { f, d });
  if (bad) {
    audio.invalid();
    view.shake(f);
    if (REASONS[bad]) shell.toast(REASONS[bad]);
    return;
  }
  const { state: next, events } = apply(state, { f, d });
  state = next;
  busy = true;
  refreshHud();
  view.setSelection(-1, state, []);
  await view.animate(events);
  busy = false;
  if (state !== next) return; // restarted mid-animation
  view.sync(state);
  const ex = events.find((e) => e.type === 'exit');
  if (ex) { shell.toast(remaining(state) ? `${FAMILY_NAMES[f]} family is home!` : 'Everyone is home!'); select(-1); }
  else select(f);
  if (!ex && selected < 0) shell.setHint('Tap a duck family to steer it.');
  refreshHud();
  if (state.status === 'won') onWin();
  else if (state.status === 'lost') onLose();
}

function doUndo(): void {
  if (!state || busy || !canUndo(state)) { audio.invalid(); return; }
  const f = selected;
  state = undo(state);
  shell.hide();
  audio.swish();
  view.sync(state);
  select(f >= 0 && state.chains[f].length ? f : -1);
  refreshHud();
  shell.toast(`Undone · ${state.undoLeft} left`);
}

// ---------------------------------------------------------------- results
function stars(n: number): string {
  return `<div class="stars" aria-label="${n} of 3 stars">${[0, 1, 2].map((i) => `<span class="${i < n ? 'on' : ''}">★</span>`).join('')}</div>`;
}

function onWin(): void {
  if (!state || !puzzle) return;
  shell.setHint('');
  audio.win();
  const score = scoreOf(state), st = starsOf(state);
  const best = shell.store.get('best', 0);
  const record = score > best;
  if (record) shell.store.set('best', score);
  shell.store.set('furthest', Math.max(shell.store.get('furthest', 0), level));
  refreshHud();
  setTimeout(() => shell.card(`
    <h2>Pond party!</h2>
    ${stars(st)}
    <div class="big" id="final-score">${score}</div>
    <p>${puzzle!.families.length} families home in <b>${state!.movesUsed}</b> moves (best possible ${puzzle!.optimal}).</p>
    ${record ? '<p class="record">New best!</p>' : `<p>Best: ${Math.max(best, score)}</p>`}
    <p class="seed">Puzzle ${level} · seed ${baseSeed}</p>`,
  [
    { label: 'Next puzzle', primary: true, id: 'next', onClick: () => void loadLevel(level + 1) },
    { label: 'Retry', id: 'retry', onClick: () => startPuzzle() },
  ], 'result'), 650);
}

function onLose(): void {
  if (!state || !puzzle) return;
  shell.setHint('Undo, retry, or skip to a new puzzle.');
  audio.lose();
  const stuck = state.loss === 'stuck';
  const score = scoreOf(state);
  const buttons = [
    { label: 'Retry', primary: true, id: 'retry', onClick: () => startPuzzle() },
    { label: 'Skip puzzle', id: 'next', onClick: () => void loadLevel(level + 1) },
  ];
  if (canUndo(state)) buttons.splice(1, 0, { label: `Undo (${state.undoLeft})`, primary: false, id: 'undo-card', onClick: () => doUndo() });
  setTimeout(() => shell.card(`
    <h2>${stuck ? 'Traffic jam!' : 'Out of moves'}</h2>
    <p>${stuck ? 'No mother duck can waddle anywhere.' : `The ducks got sleepy after ${puzzle!.budget} moves.`}</p>
    <div class="big" id="final-score">${score}</div>
    <p>${state!.rescued} of ${puzzle!.families.length} families made it home.</p>
    <p class="seed">Puzzle ${level} · seed ${baseSeed}</p>`, buttons, 'result lost'), 500);
}

function showIntro(): void {
  shell.card(`
    <h2>Duck Traffic</h2>
    <p>Guide every duck family to the pond — mothers waddle forward, left or right, and ducklings follow in line.</p>
    <ul>
      <li>Tap a family, then an arrow (or swipe / arrow keys).</li>
      <li>No reversing, no squeezing past other ducks.</li>
      <li>Finish within the move budget. ${UNDO_LIMIT} undos per puzzle.</li>
    </ul>`,
  [{ label: started ? 'Back to the meadow' : 'Play', primary: true, id: 'play', onClick: () => { started = true; } }]);
}

// ---------------------------------------------------------------- input
function cellAt(clientX: number, clientY: number): number {
  if (!puzzle) return -1;
  const p = stage.pointOnPlane(clientX, clientY, 0.3);
  if (!p) return -1;
  const x = Math.round(p.x + (puzzle.w - 1) / 2), y = Math.round(p.z + (puzzle.h - 1) / 2);
  if (x < 0 || y < 0 || x >= puzzle.w || y >= puzzle.h) return -1;
  return y * puzzle.w + x;
}

function familyAt(cell: number): number {
  if (!state || cell < 0) return -1;
  return state.chains.findIndex((c) => c.includes(cell));
}

function onTap(cell: number): void {
  if (!state || busy || state.status !== 'playing' || shell.modalOpen) return;
  if (selected >= 0) {
    const t = legalTargets(selected).find((a) => a.cell === cell);
    if (t) { void tryMove(selected, t.d); return; }
    // tapping an empty-but-illegal neighbour of the mother (rock, behind her) explains why
    for (let d = 0 as Dir; d < 4; d = (d + 1) as Dir) {
      if (targetCell(puzzle!, state.chains[selected], d) === cell && familyAt(cell) < 0) { void tryMove(selected, d); return; }
    }
  }
  const f = familyAt(cell);
  if (f >= 0) { audio.chirp(f === selected ? 1.2 : 1, 1); select(f); }
  else select(-1);
}

let down: { x: number; y: number; cell: number; id: number } | null = null;
stage.canvas.addEventListener('pointerdown', (e) => {
  down = { x: e.clientX, y: e.clientY, cell: cellAt(e.clientX, e.clientY), id: e.pointerId };
});
stage.canvas.addEventListener('pointerup', (e) => {
  if (!down || down.id !== e.pointerId) return;
  const dx = e.clientX - down.x, dy = e.clientY - down.y;
  const start = down; down = null;
  if (Math.hypot(dx, dy) < 24) { onTap(start.cell); return; }
  // swipe: steer the family under the finger (or the selected one) in the swipe direction
  if (!state || busy || state.status !== 'playing' || shell.modalOpen) return;
  const f = familyAt(start.cell) >= 0 ? familyAt(start.cell) : selected;
  if (f < 0) return;
  const a = stage.pointOnPlane(start.x, start.y, 0.3), b = stage.pointOnPlane(e.clientX, e.clientY, 0.3);
  if (!a || !b) return;
  const wx = b.x - a.x, wz = b.z - a.z;
  const d = (Math.abs(wx) > Math.abs(wz) ? (wx > 0 ? 1 : 3) : (wz > 0 ? 2 : 0)) as Dir;
  select(f);
  void tryMove(f, d);
});
stage.canvas.addEventListener('pointercancel', () => { down = null; });

const KEY_DIR: Record<string, Dir> = { ArrowUp: 0, KeyW: 0, ArrowRight: 1, KeyD: 1, ArrowDown: 2, KeyS: 2, ArrowLeft: 3, KeyA: 3 };
window.addEventListener('keydown', (e) => {
  if (shell.modalOpen || !state) return;
  if (e.code in KEY_DIR) {
    e.preventDefault();
    if (selected < 0) { shell.toast('Pick a family first (1–7 or Tab)'); return; }
    void tryMove(selected, KEY_DIR[e.code]);
  } else if (/^Digit[1-7]$/.test(e.code)) {
    const f = Number(e.code.slice(5)) - 1;
    if (f < state.chains.length && state.chains[f].length) { audio.chirp(1, 1); select(f); }
  } else if (e.code === 'Tab') {
    e.preventDefault();
    const n = state.chains.length;
    for (let k = 1; k <= n; k++) { const f = (selected + k + n) % n; if (state.chains[f].length) { select(f); break; } }
  } else if (e.code === 'KeyU' || e.code === 'KeyZ' || e.code === 'Backspace') doUndo();
  else if (e.code === 'KeyR') shell.onRestart();
  else if (e.code === 'Escape') select(-1);
});

shell.onRestart = () => { if (!generating) { shell.hide(); startPuzzle(); shell.toast('Fresh start'); } };
shell.onHelp = () => showIntro();
const applyMotion = (r: boolean) => { tweens.reduced = fx.reduced = r; };
applyMotion(shell.reducedMotion);
shell.onMotionChange = applyMotion;

// ---------------------------------------------------------------- test hook (read-only, ?test only)
exposeTestHook({
  state: () => ({
    ready: !!state && !generating, busy: busy || tweens.busy, modal: shell.modalOpen,
    level, seed: baseSeed, puzzleSeed: puzzle?.seed, source: puzzle?.source,
    status: state?.status, loss: state?.loss, movesUsed: state?.movesUsed, movesLeft: state ? movesLeft(state) : null,
    budget: puzzle?.budget, optimal: puzzle?.optimal, rescued: state?.rescued, families: puzzle?.families.length,
    remaining: state ? remaining(state) : null, undoLeft: state?.undoLeft, selected,
    chains: state?.chains, facing: state?.chains.map((c) => (c.length ? facingOf(puzzle!, c) : null)),
    legal: state ? state.chains.map((_, f) => legalDirs(state!, f)) : [],
    pond: puzzle?.pond, w: puzzle?.w, score: state ? scoreOf(state) : 0, stars: state ? starsOf(state) : 0,
    solution: puzzle?.solution, best: shell.store.get('best', 0),
  }),
  cellToScreen: (cell: number) => stage.toScreen(view.cellPos(cell, 0.3)),
  colors: FAMILY_COLORS,
});

// ---------------------------------------------------------------- go
showIntro();
void loadLevel(level);
runLoop((dt, t) => {
  tweens.update(dt);
  fx.update(dt);
  view.update(dt, t, shell.reducedMotion);
  stage.render();
});
