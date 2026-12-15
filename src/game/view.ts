/**
 * Three.js meadow view. Builds the board from a Puzzle, snaps ducks to a GameState (`sync`) and
 * animates rule events (`animate`). Never decides rules: it only replays what rules.ts returned.
 */
import * as THREE from 'three';
import { DX, DY, type Dir, type GameState, type MoveEvent, type Puzzle, dirBetween, facingOf, xyOf } from './rules';
import { modelInstance, assetUrl } from '../engine/models';
import { Tweens, ease } from '../engine/tween';
import { Particles } from '../engine/particles';
import { audio } from '../engine/audio';
import { Rng } from '../engine/rng';

export const FAMILY_COLORS = ['#e9785b', '#f0b53c', '#9a82d1', '#3c9c8c', '#e586ad', '#8a6a4f', '#5b78b8'];
export const FAMILY_NAMES = ['Coral', 'Honey', 'Lavender', 'Teal', 'Rose', 'Cocoa', 'Slate'];

const MOTHER = 1.0, DUCKLING = 0.64;
const STEP = 0.11;
/** The Grab3D duck faces +Z; rotation.y = atan2(dx, dz) points it along a grid direction. */
const yawFor = (d: Dir) => Math.atan2(DX[d], DY[d]);

const mat = (color: string, rough = 0.85) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: 0 });

interface DuckObj { group: THREE.Group; body: THREE.Group; ring: THREE.Mesh; phase: number }

export class BoardView {
  readonly root = new THREE.Group();
  private boardGroup = new THREE.Group();
  private duckGroup = new THREE.Group();
  ducks: DuckObj[][] = [];
  private puzzle!: Puzzle;
  private arrows: THREE.Group[] = [];
  private selRing: THREE.Mesh;
  private ripples: { mesh: THREE.Mesh; t: number }[] = [];
  private badges: THREE.Sprite[] = [];
  private waterMats: THREE.MeshStandardMaterial[] = [];
  private arrowGeo: THREE.ShapeGeometry;
  private shakeT = 0;
  private shakeF = -1;
  selected = -1;

  constructor(scene: THREE.Scene, private tweens: Tweens, private fx: Particles) {
    scene.add(this.root);
    this.root.add(this.boardGroup, this.duckGroup);
    this.selRing = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.5, 40), new THREE.MeshBasicMaterial({ color: '#fffaf0', transparent: true, opacity: 0.95 }));
    this.selRing.rotation.x = -Math.PI / 2;
    this.selRing.visible = false;
    this.root.add(this.selRing);
    const s = new THREE.Shape();
    s.moveTo(-0.13, -0.2); s.lineTo(0.13, -0.2); s.lineTo(0.13, 0.02); s.lineTo(0.27, 0.02); s.lineTo(0, 0.3); s.lineTo(-0.27, 0.02); s.lineTo(-0.13, 0.02); s.closePath();
    this.arrowGeo = new THREE.ShapeGeometry(s);
    this.buildMeadow();
  }

  /** World position of a cell centre at height y. */
  cellPos(cell: number, y = 0): THREE.Vector3 {
    const [x, z] = xyOf(this.puzzle, cell);
    return new THREE.Vector3(x - (this.puzzle.w - 1) / 2, y, z - (this.puzzle.h - 1) / 2);
  }

  /** Point one cell beyond a pond cell, out in open water. */
  private outside(cell: number, k = 1): THREE.Vector3 {
    const d = this.puzzle.pondSide;
    return this.cellPos(cell).add(new THREE.Vector3(DX[d] * k, 0, DY[d] * k));
  }

  /** Board plus a strip of the pond so the exit is always on screen. */
  get focusBox(): THREE.Box3 {
    const w = this.puzzle?.w ?? 7, h = this.puzzle?.h ?? 7;
    const b = new THREE.Box3(new THREE.Vector3(-w / 2 - 0.15, 0, -h / 2 - 0.15), new THREE.Vector3(w / 2 + 0.15, 0.6, h / 2 + 0.15));
    const side = this.puzzle?.pondSide ?? 0;
    if (side === 0) b.min.z -= 1.3; else if (side === 1) b.max.x += 1.3; else if (side === 2) b.max.z += 1.3; else b.min.x -= 1.3;
    return b;
  }

  private buildMeadow(): void {
    const ground = new THREE.Mesh(new THREE.CircleGeometry(30, 48), mat('#b7d197', 1));
    ground.rotation.x = -Math.PI / 2; ground.position.y = -0.32; ground.receiveShadow = true;
    this.root.add(ground);
    // scattered flowers and tufts around the board (decor only, fixed layout)
    const rng = new Rng(7);
    const tuft = new THREE.ConeGeometry(0.06, 0.28, 4);
    const petal = new THREE.SphereGeometry(0.06, 8, 6);
    for (let i = 0; i < 70; i++) {
      const a = rng.float() * Math.PI * 2, r = 5.4 + rng.float() * 6;
      const x = Math.cos(a) * r, z = Math.sin(a) * r;
      if (rng.float() < 0.55) {
        const g = new THREE.Group();
        for (let k = 0; k < 3; k++) { const t = new THREE.Mesh(tuft, mat(k % 2 ? '#7fa55c' : '#8db567')); t.position.set((k - 1) * 0.07, -0.2, (k % 2) * 0.05); t.rotation.z = (k - 1) * 0.3; g.add(t); }
        g.position.set(x, 0, z); this.root.add(g);
      } else {
        const f = new THREE.Mesh(petal, mat(rng.pick(['#fff6e0', '#f6d06a', '#f2b9c8', '#d9ccf2'])));
        f.position.set(x, -0.25, z); this.root.add(f);
      }
    }
  }

  /** Rebuild the board for a new puzzle. */
  async build(p: Puzzle): Promise<void> {
    this.puzzle = p;
    this.boardGroup.clear();
    this.duckGroup.clear();
    this.waterMats = [];
    this.ducks = [];
    const n = p.w * p.h;
    const isPond = new Uint8Array(n); p.pond.forEach((c) => (isPond[c] = 1));
    const rng = new Rng(p.seed ^ 0x5bd1e995);

    // board slab + grass tiles
    const slab = new THREE.Mesh(new THREE.BoxGeometry(p.w + 0.24, 0.3, p.h + 0.24), mat('#a08e66', 1));
    slab.position.y = -0.33; slab.receiveShadow = true;
    this.boardGroup.add(slab);
    const tileGeo = new THREE.BoxGeometry(0.96, 0.24, 0.96);
    const grassA = mat('#a7c784', 0.95), grassB = mat('#9cbd79', 0.95);
    for (let c = 0; c < n; c++) {
      if (isPond[c]) continue;
      const [x, y] = xyOf(p, c);
      const t = new THREE.Mesh(tileGeo, (x + y) % 2 ? grassA : grassB);
      t.position.copy(this.cellPos(c, -0.12));
      t.receiveShadow = true;
      this.boardGroup.add(t);
    }
    // the pond: water cells on the board plus open water outside the edge
    const water = new THREE.MeshStandardMaterial({ color: '#4f9bcc', roughness: 0.4, metalness: 0 });
    this.waterMats.push(water);
    const pondCenter = p.pond.reduce((a, c) => a.add(this.cellPos(c)), new THREE.Vector3()).divideScalar(p.pond.length);
    const along = p.pondSide === 0 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 0, 1);
    const out = new THREE.Vector3(DX[p.pondSide], 0, DY[p.pondSide]);
    const pondW = p.pond.length;
    const bed = new THREE.Mesh(new THREE.CircleGeometry(1, 40), mat('#6f9a78', 1));
    bed.rotation.x = -Math.PI / 2;
    const rx = pondW / 2 + 1.0, ry = 2.0;
    const sx = p.pondSide === 0 ? rx : ry, sz = p.pondSide === 0 ? ry : rx;
    bed.scale.set(sx + 0.25, sz + 0.25, 1);
    const pc = pondCenter.clone().addScaledVector(out, 0.9);
    bed.position.set(pc.x, -0.31, pc.z);
    this.boardGroup.add(bed);
    const sheet = new THREE.Mesh(new THREE.CircleGeometry(1, 40), water);
    sheet.rotation.x = -Math.PI / 2; sheet.scale.set(sx, sz, 1); sheet.position.set(pc.x, -0.14, pc.z);
    sheet.receiveShadow = true;
    this.boardGroup.add(sheet);
    for (const c of p.pond) {
      const wt = new THREE.Mesh(new THREE.BoxGeometry(1, 0.06, 1), water);
      wt.position.copy(this.cellPos(c, -0.17)); wt.receiveShadow = true;
      this.boardGroup.add(wt);
    }
    // lily pads, reeds and stones around the pond
    const pad = new THREE.CircleGeometry(0.2, 14, 0.3, Math.PI * 2 - 0.6);
    for (let i = 0; i < 4; i++) {
      const lp = new THREE.Mesh(pad, mat('#6fa35a'));
      lp.rotation.x = -Math.PI / 2; lp.rotation.z = rng.float() * 6;
      const t = (rng.float() - 0.5) * pondW;
      lp.position.copy(pondCenter).addScaledVector(along, t).addScaledVector(out, 1.2 + rng.float() * 0.9).setY(-0.12);
      this.boardGroup.add(lp);
    }
    const reedGeo = new THREE.CylinderGeometry(0.025, 0.03, 0.9, 5);
    const tipGeo = new THREE.CapsuleGeometry(0.05, 0.16, 3, 6);
    for (const sgn of [-1, 1]) {
      const base = pondCenter.clone().addScaledVector(along, sgn * (pondW / 2 + 0.75)).addScaledVector(out, 0.9);
      for (let k = 0; k < 6; k++) {
        const r = new THREE.Group();
        const st = new THREE.Mesh(reedGeo, mat('#6f8f45')); st.position.y = 0.45; r.add(st);
        if (k % 2 === 0) { const tip = new THREE.Mesh(tipGeo, mat('#8a6040')); tip.position.y = 0.82; r.add(tip); }
        r.position.copy(base).add(new THREE.Vector3((rng.float() - 0.5) * 0.6, -0.3, (rng.float() - 0.5) * 0.6));
        r.rotation.set((rng.float() - 0.5) * 0.25, 0, (rng.float() - 0.5) * 0.25);
        r.scale.setScalar(0.8 + rng.float() * 0.5);
        r.traverse((o) => { (o as THREE.Mesh).castShadow = true; });
        this.boardGroup.add(r);
      }
    }
    const stoneGeo = new THREE.DodecahedronGeometry(0.16, 0);
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * Math.PI * 2;
      const pos = pc.clone().add(new THREE.Vector3(Math.cos(a) * (sx + 0.25), -0.26, Math.sin(a) * (sz + 0.25)));
      // skip stones that would land on the board
      if (Math.abs(pos.x) < p.w / 2 + 0.1 && Math.abs(pos.z) < p.h / 2 + 0.1) continue;
      const st = new THREE.Mesh(stoneGeo, mat(i % 2 ? '#d8cfbf' : '#c3b8a5'));
      st.position.copy(pos); st.scale.set(1.3, 0.6, 1); st.rotation.y = a;
      st.castShadow = true; this.boardGroup.add(st);
    }
    // obstacles
    for (const b of p.blocks) this.boardGroup.add(this.makeBlock(b.kind, b.cell, rng));

    // duck families
    const badges: THREE.Sprite[] = [];
    for (let f = 0; f < p.families.length; f++) {
      const fam: DuckObj[] = [];
      for (let i = 0; i < p.families[f].length; i++) {
        const size = i === 0 ? MOTHER : DUCKLING;
        const model = await modelInstance(assetUrl('cute-duck.glb'), size);
        if (i > 0) model.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && m.name.includes('body')) m.material = ducklingMaterial(m.material as THREE.MeshStandardMaterial); });
        const group = new THREE.Group();
        const body = new THREE.Group();
        body.add(model);
        // family collar: a soft coloured scarf ring around the neck
        const collar = new THREE.Mesh(new THREE.TorusGeometry(size * 0.13, size * 0.04, 8, 20), mat(FAMILY_COLORS[f], 0.7));
        collar.rotation.x = Math.PI / 2 - 0.35;
        collar.position.set(0, size * 0.5, size * 0.22);
        collar.castShadow = true;
        body.add(collar);
        const ring = new THREE.Mesh(new THREE.RingGeometry(size * 0.36, size * 0.5, 32), new THREE.MeshBasicMaterial({ color: FAMILY_COLORS[f], transparent: true, opacity: 0.9 }));
        ring.rotation.x = -Math.PI / 2; ring.position.y = 0.012;
        group.add(body, ring);
        if (i === 0) {
          const badge = makeBadge(String(f + 1), FAMILY_COLORS[f]);
          badge.position.set(0, size * 0.95, -0.05);
          group.add(badge); badges.push(badge);
        }
        this.duckGroup.add(group);
        fam.push({ group, body, ring, phase: rng.float() * 6 });
      }
      this.ducks.push(fam);
    }
    this.badges = badges;
  }

  private makeBlock(kind: string, cell: number, rng: Rng): THREE.Group {
    const g = new THREE.Group();
    if (kind === 'rock') {
      const geo = new THREE.DodecahedronGeometry(0.3, 0);
      const a = new THREE.Mesh(geo, mat('#b9ae9c')); a.scale.set(1.1, 0.8, 1); a.position.set(-0.06, 0.2, 0.02); a.rotation.y = rng.float() * 3;
      const b = new THREE.Mesh(geo, mat('#a59a88')); b.scale.setScalar(0.55); b.position.set(0.22, 0.12, 0.16); b.rotation.y = rng.float() * 3;
      const moss = new THREE.Mesh(new THREE.SphereGeometry(0.12, 8, 6), mat('#86a85e')); moss.scale.set(1.3, 0.4, 1); moss.position.set(-0.1, 0.42, -0.02);
      g.add(a, b, moss);
    } else if (kind === 'bush') {
      const geo = new THREE.IcosahedronGeometry(0.26, 1);
      const pts: [number, number, number, number, string][] = [[-0.14, 0.24, 0.05, 1, '#6c9a55'], [0.15, 0.22, -0.05, 0.9, '#78a85c'], [0, 0.4, 0, 0.85, '#84b265']];
      for (const [x, y, z, s, c] of pts) { const m = new THREE.Mesh(geo, mat(c, 0.9)); m.position.set(x, y, z); m.scale.setScalar(s); g.add(m); }
      const berry = new THREE.SphereGeometry(0.045, 8, 6);
      for (let i = 0; i < 4; i++) { const m = new THREE.Mesh(berry, mat('#d9675e', 0.6)); const a = i * 1.7 + rng.float(); m.position.set(Math.cos(a) * 0.27, 0.3 + rng.float() * 0.15, Math.sin(a) * 0.27); g.add(m); }
    } else {
      const wood = mat('#c09265', 0.9), dark = mat('#a77a52', 0.9);
      const post = new THREE.BoxGeometry(0.11, 0.56, 0.11);
      const rail = new THREE.BoxGeometry(0.86, 0.08, 0.06);
      for (const x of [-0.36, 0.36]) { const m = new THREE.Mesh(post, dark); m.position.set(x, 0.28, 0); g.add(m); }
      for (const y of [0.22, 0.42]) { const m = new THREE.Mesh(rail, wood); m.position.set(0, y, 0); g.add(m); }
      const [x, y] = xyOf(this.puzzle, cell);
      g.rotation.y = (x + y) % 2 ? Math.PI / 2 : 0;
    }
    g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
    g.position.copy(this.cellPos(cell));
    return g;
  }

  /** Snap every duck to the state (start, retry, undo). */
  sync(s: GameState): void {
    this.tweens.clear();
    s.chains.forEach((chain, f) => {
      this.ducks[f].forEach((d, i) => {
        const on = chain.length > 0;
        d.group.visible = on;
        d.body.scale.setScalar(1); d.body.position.set(0, 0, 0); d.body.rotation.set(0, 0, 0);
        (d.ring.material as THREE.MeshBasicMaterial).opacity = 0.9;
        if (!on) return;
        d.group.position.copy(this.cellPos(chain[i]));
        const dir = i === 0 ? facingOf(this.puzzle, chain) : dirBetween(this.puzzle, chain[i], chain[i - 1]);
        d.group.rotation.y = yawFor((dir === -1 ? 0 : dir) as Dir);
      });
    });
  }

  /** Highlight the selected family and show arrows on its legal target cells. */
  setSelection(f: number, s: GameState, legal: { d: Dir; cell: number }[]): void {
    this.selected = f;
    for (const a of this.arrows) this.root.remove(a);
    this.arrows = [];
    this.selRing.visible = f >= 0;
    this.badges.forEach((b, i) => (b.visible = i !== f));
    if (f < 0) return;
    const head = s.chains[f][0];
    this.selRing.position.copy(this.cellPos(head, 0.02));
    for (const { d, cell } of legal) {
      const g = new THREE.Group();
      const bg = new THREE.Mesh(new THREE.CircleGeometry(0.34, 28), new THREE.MeshBasicMaterial({ color: FAMILY_COLORS[f], transparent: true, opacity: 0.92 }));
      bg.rotation.x = -Math.PI / 2;
      const ar = new THREE.Mesh(this.arrowGeo, new THREE.MeshBasicMaterial({ color: '#fffaf0' }));
      ar.rotation.x = -Math.PI / 2; ar.position.y = 0.01;
      const pivot = new THREE.Group(); pivot.add(ar);
      pivot.rotation.y = -Math.atan2(DX[d], -DY[d]);
      g.add(bg, pivot);
      g.position.copy(this.cellPos(cell, this.puzzle.pond.includes(cell) ? -0.1 : 0.03));
      g.userData = { d, base: g.position.clone() };
      this.root.add(g);
      this.arrows.push(g);
    }
  }

  /** Little "no" wiggle on a mother. */
  shake(f: number): void { this.shakeF = f; this.shakeT = 0.35; }

  /** Animate a list of rule events. Resolves when every duck has settled. */
  async animate(events: MoveEvent[]): Promise<void> {
    for (const e of events) {
      if (e.type === 'move') await this.animMove(e.f, e.from, e.to);
      else if (e.type === 'exit') await this.animExit(e.f, e.from, e.pondCell);
      else if (e.type === 'won') this.celebrate();
    }
  }

  private stepDuck(d: DuckObj, from: THREE.Vector3, to: THREE.Vector3, dur: number, delay: number): Promise<void> {
    const dx = to.x - from.x, dz = to.z - from.z;
    const yaw0 = d.group.rotation.y;
    let yaw1 = Math.atan2(dx, dz);
    while (yaw1 - yaw0 > Math.PI) yaw1 -= Math.PI * 2;
    while (yaw1 - yaw0 < -Math.PI) yaw1 += Math.PI * 2;
    return this.tweens.add(dur, (k) => {
      d.group.position.lerpVectors(from, to, k);
      d.group.rotation.y = yaw0 + (yaw1 - yaw0) * Math.min(1, k * 2.2);
      d.body.position.y = Math.sin(k * Math.PI) * 0.09;
      d.body.rotation.z = Math.sin(k * Math.PI * 2) * 0.18;
    }, { delay, ease: ease.inOutSine });
  }

  private async animMove(f: number, from: number[], to: number[]): Promise<void> {
    audio.tap(1.1 + f * 0.04);
    const fam = this.ducks[f];
    const jobs = fam.map((d, i) => this.stepDuck(d, this.cellPos(from[i]), this.cellPos(to[i]), STEP, i * 0.03));
    // patter for the ducklings
    for (let i = 1; i < fam.length; i++) setTimeout(() => audio.pop(1.6 + i * 0.15), i * 30);
    await Promise.all(jobs);
    for (const d of fam) d.body.rotation.z = 0;
  }

  private async animExit(f: number, from: number[], pondCell: number): Promise<void> {
    const fam = this.ducks[f];
    this.setSelection(-1, null as unknown as GameState, []);
    // each duck follows the exact path of the ones in front: from[i] → … → from[0] → pond → open water
    const paths = fam.map((_, i) => {
      const pts: THREE.Vector3[] = [];
      for (let k = i; k >= 0; k--) pts.push(this.cellPos(from[k]));
      pts.push(this.cellPos(pondCell, -0.12));
      pts.push(this.outside(pondCell, 1.0 + (i % 2) * 0.3).setY(-0.12).add(new THREE.Vector3((i - 1) * 0.15 * (this.puzzle.pondSide === 0 ? 1 : 0), 0, (i - 1) * 0.15 * (this.puzzle.pondSide === 0 ? 0 : 1))));
      return pts;
    });
    const ticks = Math.max(...paths.map((p) => p.length - 1));
    const tickDur = 0.09;
    audio.chirp(1, 3);
    for (let t = 0; t < ticks; t++) {
      const jobs: Promise<void>[] = [];
      fam.forEach((d, i) => {
        const p = paths[i];
        if (t + 1 >= p.length) return;
        jobs.push(this.stepDuck(d, p[t], p[t + 1], tickDur, 0).then(() => {
          if (t + 1 === p.length - 2) this.splash(p[t + 1], i === 0);
        }));
      });
      await Promise.all(jobs);
    }
    // paddle off and fade into the pond
    await Promise.all(fam.map((d, i) => {
      const p0 = d.group.position.clone();
      const out = new THREE.Vector3(DX[this.puzzle.pondSide], 0, DY[this.puzzle.pondSide]);
      return this.tweens.add(0.35, (k) => {
        d.group.position.copy(p0).addScaledVector(out, k * 0.6);
        d.body.scale.setScalar(1 - k);
        (d.ring.material as THREE.MeshBasicMaterial).opacity = 0.9 * (1 - k);
      }, { delay: i * 0.03, ease: ease.inCubic });
    }));
    fam.forEach((d) => (d.group.visible = false));
  }

  private splash(at: THREE.Vector3, mother: boolean): void {
    audio.splash();
    if (mother) setTimeout(() => audio.chirp(1.15, 2), 90);
    this.fx.burst(at.clone().setY(0), { count: mother ? 12 : 7, colors: ['#d8f0fb', '#ffffff', '#a6d4ea'], speed: 1.4, up: 2.6, size: 0.09, gravity: 8, life: 0.6 });
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.2, 0.26, 32), new THREE.MeshBasicMaterial({ color: '#f4fbff', transparent: true, opacity: 0.9 }));
    ring.rotation.x = -Math.PI / 2; ring.position.copy(at).setY(-0.1);
    this.root.add(ring);
    this.ripples.push({ mesh: ring, t: 0 });
  }

  private celebrate(): void {
    const c = this.puzzle.pond.reduce((a, cell) => a.add(this.outside(cell, 1)), new THREE.Vector3()).divideScalar(this.puzzle.pond.length);
    this.fx.burst(c.setY(0.3), { count: 30, colors: ['#ffd27a', '#fff3c8', '#f2b9c8', '#bfe3f3'], speed: 2.6, up: 4.2, size: 0.12, shape: 'star', life: 1.1 });
  }

  update(dt: number, time: number, reduced: boolean): void {
    // idle bobbing and looking around
    if (!this.tweens.busy) {
      this.ducks.forEach((fam, f) => fam.forEach((d, i) => {
        if (!d.group.visible) return;
        const sel = f === this.selected;
        const amp = reduced ? 0 : (sel ? 0.05 : 0.018);
        d.body.position.y = Math.abs(Math.sin(time * (sel ? 6 : 2.2) + d.phase)) * amp;
        d.body.rotation.y = reduced ? 0 : Math.sin(time * 0.9 + d.phase + i) * (i === 0 ? 0.12 : 0.22);
      }));
    }
    if (this.shakeT > 0 && this.shakeF >= 0) {
      this.shakeT -= dt;
      const d = this.ducks[this.shakeF]?.[0];
      if (d) d.body.rotation.z = this.shakeT > 0 ? Math.sin(this.shakeT * 50) * 0.2 * (this.shakeT / 0.35) : 0;
    }
    this.selRing.scale.setScalar(1 + (reduced ? 0 : Math.sin(time * 5) * 0.06));
    for (const a of this.arrows) {
      const d = a.userData.d as Dir, base = a.userData.base as THREE.Vector3;
      const k = reduced ? 0 : (Math.sin(time * 5) * 0.5 + 0.5) * 0.07;
      a.position.set(base.x + DX[d] * k, base.y, base.z + DY[d] * k);
    }
    this.ripples = this.ripples.filter((r) => {
      r.t += dt;
      const k = r.t / 0.9;
      r.mesh.scale.setScalar(1 + k * 3.2);
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.9 * (1 - k));
      if (k >= 1) { this.root.remove(r.mesh); r.mesh.geometry.dispose(); (r.mesh.material as THREE.Material).dispose(); return false; }
      return true;
    });
    for (const m of this.waterMats) m.color.setHSL(0.565, 0.55, 0.44 + Math.sin(time * 0.8) * 0.015);
  }
}

let ducklingMat: THREE.MeshStandardMaterial | null = null;
/** Ducklings share the mallard texture, warmed to a fluffy yellow so they read as babies. */
function ducklingMaterial(src: THREE.MeshStandardMaterial): THREE.MeshStandardMaterial {
  if (!ducklingMat) { ducklingMat = src.clone(); ducklingMat.color.set('#ffe07a'); }
  return ducklingMat;
}

/** Numbered family badge (keyboard 1–7) drawn on a canvas sprite. */
function makeBadge(text: string, color: string): THREE.Sprite {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#fffaf0'; g.beginPath(); g.arc(64, 64, 60, 0, Math.PI * 2); g.fill();
  g.fillStyle = color; g.beginPath(); g.arc(64, 64, 50, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#fffaf0'; g.font = '600 68px Fredoka, system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 64, 69);
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
  s.scale.setScalar(0.36);
  s.renderOrder = 10;
  return s;
}
