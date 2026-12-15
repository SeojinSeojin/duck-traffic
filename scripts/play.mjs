/**
 * Duck Traffic browser route (driven by scripts/smoke.mjs on desktop + 390×844 touch).
 * Real clicks/taps at hook-provided screen coordinates; the hook is read-only.
 *  1. intro → Play; select a family; one move by keyboard (desktop) / tap (mobile) + Undo button
 *  2. a mouse swipe move + Undo (desktop)
 *  3. replay the solver's optimal solution through real taps → win card, 3 stars, score
 *  4. Next puzzle → level 2; play non-exiting moves until the puzzle is lost → loss card → Retry
 */
const DX = [0, 1, 0, -1], DY = [-1, 0, 1, 0];

export async function play({ page, base, shot, check, state, mobile }) {
  await page.goto(base + '?test&seed=20261216');
  await page.waitForSelector('#play');
  await page.waitForFunction(() => window.__game?.state().ready, null, { timeout: 30000 });
  await page.waitForTimeout(400);
  await shot('01-intro');
  await page.click('#play');
  await page.waitForFunction(() => !window.__game.state().modal);

  const idle = async () => {
    await page.waitForFunction(() => { const s = window.__game.state(); return !s.busy; }, null, { timeout: 15000 });
    await page.waitForTimeout(40);
  };
  const xy = (cell) => page.evaluate((c) => window.__game.cellToScreen(c), cell);
  const tapCell = async (cell) => {
    const p = await xy(cell);
    if (mobile) await page.touchscreen.tap(p.x, p.y); else await page.mouse.click(p.x, p.y);
  };
  const target = (s, f, d) => { const c = s.chains[f][0], w = s.w; const x = (c % w) + DX[d], y = Math.floor(c / w) + DY[d]; return y * w + x; };
  const doMove = async (f, d, midShot) => {
    let s = await state();
    if (s.selected !== f) { await tapCell(s.chains[f][0]); await page.waitForTimeout(60); s = await state(); }
    if (s.selected !== f) return false;
    const before = s.movesUsed;
    await tapCell(target(s, f, d));
    if (midShot) { await page.waitForTimeout(midShot.ms); await shot(midShot.label); }
    await idle();
    return (await state()).movesUsed === before + 1;
  };

  let s = await state();
  check('puzzle loaded', s.ready && s.status === 'playing' && s.families >= 4 && s.solution.length === s.optimal, `L${s.level} families ${s.families} optimal ${s.optimal} budget ${s.budget} source ${s.source}`);
  const initial = JSON.stringify(s.chains);
  await shot('02-board');

  // --- select by tap
  const first = s.solution[0];
  await tapCell(s.chains[first.f][0]);
  await page.waitForTimeout(250);
  s = await state();
  check('tap selects a family and shows its legal directions', s.selected === first.f && s.legal[first.f].includes(first.d), `selected ${s.selected}`);
  await shot('03-selected');

  // --- one move (keyboard on desktop, arrow tap on phone), then Undo button
  if (!mobile) {
    await page.keyboard.press(['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'][first.d]);
  } else {
    await tapCell(target(s, first.f, first.d));
  }
  await idle();
  s = await state();
  check(`${mobile ? 'tap arrow' : 'arrow key'} moves the mother and ducklings follow`, s.movesUsed === 1 && JSON.stringify(s.chains) !== initial);
  await page.click('#btn-undo');
  await page.waitForTimeout(150);
  s = await state();
  check('Undo restores the exact start', s.movesUsed === 0 && JSON.stringify(s.chains) === initial && s.undoLeft === 2, `undoLeft ${s.undoLeft}`);

  // --- swipe (desktop mouse drag) + undo via key
  if (!mobile) {
    const a = await xy(s.chains[first.f][0]);
    const b = await xy(target(s, first.f, first.d));
    const k = 1.4;
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, { steps: 6 });
    await page.mouse.up();
    await idle();
    s = await state();
    check('swipe from a mother steers her', s.movesUsed === 1);
    await page.keyboard.press('KeyU');
    await page.waitForTimeout(150);
    s = await state();
    check('U undoes', s.movesUsed === 0 && JSON.stringify(s.chains) === initial && s.undoLeft === 1);
  }

  // --- illegal: reverse into own duckling is refused (no state change)
  {
    s = await state();
    const f = s.chains.findIndex((c) => c.length > 0);
    await tapCell(s.chains[f][0]);
    await page.waitForTimeout(80);
    const back = (s.facing[f] + 2) % 4;
    if (!mobile) { await page.keyboard.press(['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft'][back]); await page.waitForTimeout(150); }
    const s2 = await state();
    check('reversing is refused', s2.movesUsed === 0 && JSON.stringify(s2.chains) === initial);
  }

  // --- replay the solver's optimal solution through real taps
  const sol = s.solution;
  let ok = true, exitShot = false;
  for (let i = 0; i < sol.length; i++) {
    const pre = await state();
    const exiting = pre.pond.includes(target(pre, sol[i].f, sol[i].d));
    const moved = await doMove(sol[i].f, sol[i].d, exiting && !exitShot ? { ms: 420, label: '04b-splash' } : null);
    if (exiting) exitShot = true;
    if (!moved) { ok = false; check(`solution move ${i} applied`, false, JSON.stringify(sol[i])); break; }
    if (i === Math.floor(sol.length / 2)) await shot('04-midgame');
  }
  check(`replayed ${sol.length} optimal moves through taps`, ok);
  await page.waitForSelector('#next', { timeout: 10000 });
  await page.waitForTimeout(500);
  s = await state();
  check('all families home → win', s.status === 'won' && s.remaining === 0 && s.rescued === s.families, `rescued ${s.rescued}/${s.families}`);
  check('optimal run earns 3 stars and a score', s.stars === 3 && s.score === s.families * 100 + (s.budget - s.optimal) * 20, `score ${s.score}`);
  const shown = await page.textContent('#final-score');
  check('result card shows the score', Number(shown) === s.score, `card ${shown}`);
  check('best score stored', s.best === s.score, `best ${s.best}`);
  await shot('05-win');

  // --- next puzzle
  await page.click('#next');
  await page.waitForFunction(() => { const g = window.__game.state(); return g.ready && g.level === 2 && !g.modal; }, null, { timeout: 30000 });
  await page.waitForTimeout(300);
  s = await state();
  check('Next loads puzzle 2', s.level === 2 && s.movesUsed === 0 && s.status === 'playing', `families ${s.families} optimal ${s.optimal}`);
  const start2 = JSON.stringify(s.chains);
  await shot('06-puzzle2');

  // --- loss path: only non-exiting moves until budget runs out or the ducks jam
  let guard = 0, turn = 0;
  while ((s = await state()).status === 'playing' && guard++ < 80) {
    const opts = [];
    s.legal.forEach((ds, f) => ds.forEach((d) => { if (!s.pond.includes(target(s, f, d))) opts.push({ f, d }); }));
    if (!opts.length) break;
    const m = opts[(turn++ * 7) % opts.length];
    if (!(await doMove(m.f, m.d))) { check('loss-path move applied', false, JSON.stringify(m)); break; }
  }
  await page.waitForSelector('#retry', { timeout: 10000 });
  await page.waitForTimeout(400);
  s = await state();
  check('puzzle lost (budget or jam)', s.status === 'lost' && (s.loss === 'budget' || s.loss === 'stuck'), `loss ${s.loss} after ${s.movesUsed}/${s.budget}`);
  await shot('07-lost');
  await page.click('#retry');
  await page.waitForTimeout(300);
  s = await state();
  check('Retry restarts the same puzzle', s.status === 'playing' && s.movesUsed === 0 && s.level === 2 && JSON.stringify(s.chains) === start2 && s.undoLeft === 3);

  // --- restart button
  await doMove(...(() => { const m = s.solution[0]; return [m.f, m.d]; })());
  await page.click('#btn-restart');
  await page.waitForTimeout(200);
  s = await state();
  check('Restart button resets', s.movesUsed === 0 && JSON.stringify(s.chains) === start2);
}
