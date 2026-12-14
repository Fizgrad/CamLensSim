import { complexion } from './portraitMaterials';
import { visibility, type Buffers } from './portraitVisibility';
import * as T from 'three';
import { StaticGeometryGenerator } from 'three-mesh-bvh';

// Snapshot only for geometric queries and the static path-tracing BVH.
// Keep groups, since the generator otherwise emits one group per mesh.
export function posedGeometry(mesh: T.SkinnedMesh) {
  mesh.skeleton.update();
  const generator = new StaticGeometryGenerator(mesh);
  generator.applyWorldTransforms = false;
  generator.attributes = ['position', 'normal', 'uv'];
  const geo = generator.generate();
  geo.clearGroups();
  for (const group of mesh.geometry.groups) geo.addGroup(group.start, group.count, group.materialIndex);
  return geo;
}

// Preserve authored colours separately. Raster AO is never accumulated on
// pose changes or baked into the path tracer's indirect illumination.
const originals = new WeakMap<T.BufferGeometry, T.BufferAttribute | null>();
// Studio geometry and poses are deterministic. Reuse the visibility field
// when the photographer returns to a previously seen stance.
const studioCache = new WeakMap<T.Group, Map<string, Float32Array>>();
const workers = new WeakMap<T.Group, { worker: Worker; release: () => void }>();

export function originalColors(geometry: T.BufferGeometry) {
  return originals.get(geometry);
}

export function shadePortrait(root: T.Group) {
  // Cancel unfinished poses. A completed worker can service the next pose
  // without parsing and compiling the visibility module again.
  if (root.userData.aoPending) workers.get(root)?.release();
  root.updateMatrixWorld(true);
  const meshes: T.Mesh[] = [];
  root.traverseVisible(o => {
    if (o instanceof T.Mesh && o.geometry.attributes.normal) meshes.push(o);
  });
  if (!meshes.length) return;
  const stance = root.userData.stance;
  if (!studioCache.has(root) && meshes.every(mesh => !(mesh instanceof T.SkinnedMesh))) {
    studioCache.set(root, new Map());
  }
  const cache = studioCache.get(root);
  const cached = cache?.get(stance);
  if (cached) return apply(cached);
  let vertices = 0, indices = 0;
  for (const { geometry: g } of meshes) {
    vertices += g.attributes.position.count;
    indices += g.index?.count ?? g.attributes.position.count;
  }
  const xyz = new Float32Array(vertices * 3), normals = new Float32Array(vertices * 3);
  const triangles = new Uint32Array(indices);
  let first = 0, offset = 0;
  for (const mesh of meshes) {
    const source = mesh.geometry;
    const g = mesh instanceof T.SkinnedMesh ? posedGeometry(mesh) : source;
    const n = g.attributes.position.count;
    const positions = new T.BufferAttribute(xyz.subarray(first*3, (first+n)*3), 3);
    const directions = new T.BufferAttribute(normals.subarray(first*3, (first+n)*3), 3);
    positions.copyArray(g.attributes.position.array).applyMatrix4(mesh.matrixWorld);
    directions.copyArray(g.attributes.normal.array).applyNormalMatrix(new T.Matrix3().getNormalMatrix(mesh.matrixWorld));
    if (g.index) {
      for (const index of g.index.array) triangles[offset++] = first + index;
    } else {
      for (let j = 0; j < n; j++) triangles[offset++] = first + j;
    }
    first += n;
    if (g !== source) g.dispose();
    if (!originals.has(source)) {
      if (mesh instanceof T.SkinnedMesh && root.userData.character !== 'miku') {
        complexion(mesh, positions, root.userData.eyes ?? []);
      }
      const base = source.getAttribute('color') as T.BufferAttribute | undefined;
      originals.set(source, base ?? null);
      const colors = new Float32Array(n * 3).fill(1);
      if (base) {
        for (let i = 0; i < n; i++) {
          colors[3*i] = base.getX(i);
          colors[3*i+1] = base.getY(i);
          colors[3*i+2] = base.getZ(i);
        }
      }
      source.setAttribute('color', new T.BufferAttribute(colors, 3));
      for (const mat of [mesh.material].flat()) mat.vertexColors = true;
      mesh.userData.portraitAO = true;
    }
  }
  function apply(values: Float32Array) {
    cache?.set(stance, values);
    let start = 0;
    for (const { geometry } of meshes) {
      const base = originals.get(geometry);
      const color = geometry.getAttribute('color');
      for (let i = 0; i < color.count; i++) {
        const v = values[start++];
        if (base) color.setXYZ(i, v * base.getX(i), v * base.getY(i), v * base.getZ(i));
        else color.setXYZ(i, v, v, v);
      }
      color.needsUpdate = true;
    }
    root.userData.aoPending = false;
    root.userData.onShaded?.();
  }
  const buffers: Buffers = { xyz, normals, triangles };
  if (typeof Worker === 'undefined') return apply(visibility(buffers));
  let job = workers.get(root);
  if (!job) {
    const worker = new Worker(new URL('./portraitVisibility.worker.ts', import.meta.url), { type: 'module' });
    const geometry = meshes[0].geometry;
    const release = () => {
      worker.terminate();
      geometry.removeEventListener('dispose', release);
      if (workers.get(root)?.worker === worker) {
        workers.delete(root);
        root.userData.aoPending = false;
      }
    };
    job = { worker, release };
    workers.set(root, job);
    geometry.addEventListener('dispose', release);
    worker.onerror = release;
  }
  const { worker, release } = job;
  root.userData.aoPending = true;
  worker.onmessage = ({ data }) => {
    if (workers.get(root) !== job) return;
    worker.onmessage = null;
    if (!root.getObjectByName('UpperArm_L')) release();
    apply(data);
  };
  worker.postMessage(buffers, [xyz.buffer, normals.buffer, triangles.buffer]);
}
