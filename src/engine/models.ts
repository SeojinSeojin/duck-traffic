/** GLB loading with size/pivot normalisation and a matte look. */
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

const loader = new GLTFLoader();
const cache = new Map<string, Promise<THREE.Group>>();

export function loadModel(url: string): Promise<THREE.Group> {
  let p = cache.get(url);
  if (!p) {
    p = loader.loadAsync(url).then((g) => {
      const root = g.scene;
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.castShadow = true; m.receiveShadow = true;
          const mats = Array.isArray(m.material) ? m.material : [m.material];
          for (const mat of mats) {
            const s = mat as THREE.MeshStandardMaterial;
            if ('roughness' in s) { s.roughness = Math.max(s.roughness, 0.75); s.metalness = Math.min(s.metalness, 0.05); }
          }
        }
      });
      return root;
    });
    cache.set(url, p);
  }
  return p;
}

/**
 * Returns a clone wrapped in a pivot group: centred on X/Z, feet on y=0, scaled so the
 * largest dimension (or the given axis) equals `size`.
 */
export async function modelInstance(url: string, size: number, axis: 'max' | 'x' | 'y' | 'z' = 'max'): Promise<THREE.Group> {
  const src = await loadModel(url);
  const inner = src.clone(true);
  const box = new THREE.Box3().setFromObject(inner);
  const dims = box.getSize(new THREE.Vector3());
  const ref = axis === 'max' ? Math.max(dims.x, dims.y, dims.z) : dims[axis];
  const s = size / Math.max(1e-6, ref);
  inner.scale.multiplyScalar(s);
  const c = box.getCenter(new THREE.Vector3()).multiplyScalar(s);
  inner.position.set(-c.x, -box.min.y * s, -c.z);
  const pivot = new THREE.Group();
  pivot.add(inner);
  return pivot;
}

export const assetUrl = (p: string) => `${import.meta.env.BASE_URL}assets/${p}`;
