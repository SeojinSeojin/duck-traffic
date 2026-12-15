/** Lightweight particle bursts (sparkles, confetti, splashes) with pooled meshes. */
import * as THREE from 'three';

interface P { mesh: THREE.Mesh; v: THREE.Vector3; life: number; max: number; spin: number; grav: number; s0: number }

export class Particles {
  private live: P[] = [];
  private geoms = { sphere: new THREE.IcosahedronGeometry(0.5, 0), quad: new THREE.PlaneGeometry(1, 1), star: new THREE.OctahedronGeometry(0.5, 0) };
  reduced = false;
  constructor(private scene: THREE.Scene) {}

  burst(at: THREE.Vector3, opts: { count?: number; colors?: string[]; speed?: number; size?: number; up?: number; gravity?: number; life?: number; shape?: 'sphere' | 'quad' | 'star' } = {}): void {
    const n = this.reduced ? Math.min(4, opts.count ?? 12) : (opts.count ?? 12);
    const colors = opts.colors ?? ['#ffd27a', '#fff3c8', '#ffb3a7'];
    for (let i = 0; i < n; i++) {
      const mat = new THREE.MeshBasicMaterial({ color: colors[i % colors.length], transparent: true, side: THREE.DoubleSide });
      const mesh = new THREE.Mesh(this.geoms[opts.shape ?? 'sphere'], mat);
      const s = (opts.size ?? 0.12) * (0.6 + Math.random() * 0.8);
      mesh.scale.setScalar(s);
      mesh.position.copy(at);
      const a = Math.random() * Math.PI * 2, sp = (opts.speed ?? 2.5) * (0.5 + Math.random() * 0.7);
      const v = new THREE.Vector3(Math.cos(a) * sp, (opts.up ?? 3) * (0.6 + Math.random() * 0.6), Math.sin(a) * sp);
      this.scene.add(mesh);
      const life = (opts.life ?? 0.8) * (0.7 + Math.random() * 0.6);
      this.live.push({ mesh, v, life, max: life, spin: (Math.random() - 0.5) * 12, grav: opts.gravity ?? 9, s0: s });
    }
  }

  update(dt: number): void {
    this.live = this.live.filter((p) => {
      p.life -= dt;
      if (p.life <= 0) { this.scene.remove(p.mesh); (p.mesh.material as THREE.Material).dispose(); return false; }
      p.v.y -= p.grav * dt;
      p.mesh.position.addScaledVector(p.v, dt);
      p.mesh.rotation.x += p.spin * dt; p.mesh.rotation.y += p.spin * 0.7 * dt;
      const k = p.life / p.max;
      (p.mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(1, k * 2);
      p.mesh.scale.setScalar(p.s0 * (0.4 + 0.6 * k));
      return true;
    });
  }
}
