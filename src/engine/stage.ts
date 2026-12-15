/**
 * Renderer, scene, soft lights and a fixed orthographic camera that always fits a
 * world-space focus box into the part of the screen not covered by the HUD.
 */
import * as THREE from 'three';

export interface Insets { top: number; bottom: number; left: number; right: number }

export interface StageOptions {
  background: string;
  /** Camera elevation in degrees (90 = straight down). */
  pitch?: number;
  /** Camera yaw in degrees around +Y (0 = looking toward -Z). */
  yaw?: number;
  sunColor?: string;
  skyColor?: string;
  groundColor?: string;
  sunIntensity?: number;
  hemiIntensity?: number;
  shadowSize?: number;
}

export class Stage {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 200);
  readonly sun: THREE.DirectionalLight;
  readonly canvas: HTMLCanvasElement;
  insets: Insets = { top: 72, bottom: 16, left: 12, right: 12 };
  /** When true, insets.top follows the bottom edge of the HUD bar on every resize. */
  autoTopInset = true;
  focus = new THREE.Box3(new THREE.Vector3(-4, 0, -4), new THREE.Vector3(4, 1, 4));
  private pitch: number;
  private yaw: number;
  private resizeCbs: ((w: number, h: number) => void)[] = [];
  private raycaster = new THREE.Raycaster();

  constructor(container: HTMLElement, opts: StageOptions) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.canvas = this.renderer.domElement;
    this.canvas.id = 'game-canvas';
    container.appendChild(this.canvas);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    this.scene.background = new THREE.Color(opts.background);
    this.pitch = THREE.MathUtils.degToRad(opts.pitch ?? 55);
    this.yaw = THREE.MathUtils.degToRad(opts.yaw ?? 0);

    const hemi = new THREE.HemisphereLight(opts.skyColor ?? '#fff6e6', opts.groundColor ?? '#a08868', opts.hemiIntensity ?? 1.5);
    this.scene.add(hemi);
    this.sun = new THREE.DirectionalLight(opts.sunColor ?? '#ffe2b8', opts.sunIntensity ?? 2.2);
    this.sun.position.set(-6, 14, 8);
    this.sun.castShadow = true;
    const s = opts.shadowSize ?? 12;
    const sc = this.sun.shadow.camera;
    sc.left = -s; sc.right = s; sc.top = s; sc.bottom = -s; sc.near = 1; sc.far = 50;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.normalBias = 0.02;
    this.sun.shadow.radius = 4;
    this.scene.add(this.sun, this.sun.target);
    const fill = new THREE.DirectionalLight('#d8e6ff', 0.45);
    fill.position.set(8, 6, -4);
    this.scene.add(fill);

    window.addEventListener('resize', () => this.resize());
    this.resize();
  }

  onResize(cb: (w: number, h: number) => void): void { this.resizeCbs.push(cb); }

  setFocus(box: THREE.Box3): void { this.focus.copy(box); this.resize(); }

  resize(): void {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    // Keep the board clear of the HUD bar (which wraps onto two rows on phones).
    const bar = document.querySelector('.bar');
    if (bar && this.autoTopInset) this.insets.top = bar.getBoundingClientRect().bottom + 10;
    for (const cb of this.resizeCbs) cb(w, h);
    this.fit(w, h);
  }

  /** Fit the focus box into the safe window (screen minus HUD insets). */
  private fit(w: number, h: number): void {
    const dir = new THREE.Vector3(Math.sin(this.yaw) * Math.cos(this.pitch), Math.sin(this.pitch), Math.cos(this.yaw) * Math.cos(this.pitch));
    const center = this.focus.getCenter(new THREE.Vector3());
    this.camera.position.copy(center).addScaledVector(dir, 60);
    this.camera.up.set(0, 1, 0);
    if (Math.abs(dir.y) > 0.999) this.camera.up.set(0, 0, -1);
    this.camera.lookAt(center);
    this.camera.updateMatrixWorld(true);
    const inv = this.camera.matrixWorldInverse;
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    const v = new THREE.Vector3();
    const b = this.focus;
    for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) {
      v.set(x, y, z).applyMatrix4(inv);
      x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y);
    }
    const safeW = Math.max(50, w - this.insets.left - this.insets.right);
    const safeH = Math.max(50, h - this.insets.top - this.insets.bottom);
    const unitsPerPx = Math.max((x1 - x0) / safeW, (y1 - y0) / safeH);
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    // centre of the safe window, in px offset from the screen centre
    const offX = (this.insets.left - this.insets.right) / 2;
    const offY = (this.insets.bottom - this.insets.top) / 2;
    const halfW = (w / 2) * unitsPerPx, halfH = (h / 2) * unitsPerPx;
    this.camera.left = cx - offX * unitsPerPx - halfW;
    this.camera.right = cx - offX * unitsPerPx + halfW;
    this.camera.bottom = cy - offY * unitsPerPx - halfH;
    this.camera.top = cy - offY * unitsPerPx + halfH;
    this.camera.near = 1; this.camera.far = 140;
    this.camera.updateProjectionMatrix();
  }

  /** Ray from CSS pixel coordinates. */
  rayFrom(clientX: number, clientY: number): THREE.Raycaster {
    const r = this.canvas.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - r.left) / r.width) * 2 - 1, -((clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    return this.raycaster;
  }

  /** Intersect a pointer with a horizontal plane y = height. */
  pointOnPlane(clientX: number, clientY: number, height = 0): THREE.Vector3 | null {
    const ray = this.rayFrom(clientX, clientY).ray;
    const p = new THREE.Vector3();
    return ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -height), p);
  }

  /** Intersect a pointer with a vertical plane z = depth (for side-on games). */
  pointOnWall(clientX: number, clientY: number, depth = 0): THREE.Vector3 | null {
    const ray = this.rayFrom(clientX, clientY).ray;
    const p = new THREE.Vector3();
    return ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -depth), p);
  }

  toScreen(p: THREE.Vector3): { x: number; y: number } {
    const v = p.clone().project(this.camera);
    const r = this.canvas.getBoundingClientRect();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  }

  render(): void { this.renderer.render(this.scene, this.camera); }
}
