/**
 * Real-browser smoke test (adapted from the gamedev-skills `web-game-playtest` workflow):
 * builds are served with `vite preview`, the game-specific route in scripts/play.mjs drives
 * real pointer/keyboard input on desktop and a touch phone viewport, screenshots go to
 * docs/screenshots/, and any console error / page error / failed request fails the run.
 */
import { chromium } from '@playwright/test';
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { play } from './play.mjs';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const port = Number(/--port (\d+)/.exec(pkg.scripts.preview)[1]);
const base = `http://127.0.0.1:${port}/`;
mkdirSync('docs/screenshots', { recursive: true });
mkdirSync('artifacts', { recursive: true });

const server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { stdio: 'pipe' });
const kill = () => { try { server.kill('SIGTERM'); } catch {} };
process.on('exit', kill);
for (let i = 0; i < 60; i++) {
  try { const r = await fetch(base); if (r.ok) break; } catch {}
  await new Promise((r) => setTimeout(r, 250));
}

const browser = await chromium.launch({ args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const report = { base, started: new Date().toISOString(), runs: [] };
let failed = false;
const viewports = [
  { name: 'desktop', viewport: { width: 1280, height: 800 }, hasTouch: false, isMobile: false },
  { name: 'mobile', viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
];
for (const vp of viewports) {
  const ctx = await browser.newContext({ viewport: vp.viewport, hasTouch: vp.hasTouch, isMobile: vp.isMobile, deviceScaleFactor: vp.deviceScaleFactor ?? 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`console: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('requestfailed', (r) => errors.push(`requestfailed: ${r.url()}`));
  page.on('response', (r) => { if (r.status() >= 400) errors.push(`http ${r.status()}: ${r.url()}`); });
  const run = { viewport: vp.name, checks: [], errors };
  const shot = async (label) => { const p = `docs/screenshots/${vp.name}-${label}.png`; await page.screenshot({ path: p }); run.checks.push({ capture: p }); };
  const check = (name, cond, detail = '') => { run.checks.push({ name, pass: !!cond, detail }); if (!cond) { failed = true; console.log(`FAIL [${vp.name}] ${name} ${detail}`); } else console.log(`ok   [${vp.name}] ${name} ${detail}`); };
  const state = () => page.evaluate(() => window.__game.state());
  try {
    await play({ page, base, vp, shot, check, state, mobile: vp.hasTouch });
  } catch (e) {
    failed = true; run.exception = String(e?.stack || e); console.log(`EXCEPTION [${vp.name}]`, e);
    await page.screenshot({ path: `artifacts/${vp.name}-failure.png` }).catch(() => {});
  }
  if (errors.length) { failed = true; console.log(`ERRORS [${vp.name}]`, errors); }
  report.runs.push(run);
  await ctx.close();
}
await browser.close();
kill();
report.result = failed ? 'FAIL' : 'PASS';
writeFileSync('artifacts/smoke-report.json', JSON.stringify(report, null, 2));
console.log(`SMOKE ${report.result}`);
process.exit(failed ? 1 : 0);
