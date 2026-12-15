import type { BufferGeometry } from 'three';
import { CENTER, MeshBVH, type BVHOptions, type SerializedBVH } from 'three-mesh-bvh';

export interface TraceGeometry {
  positions: Float32Array;
  indices?: Uint16Array | Uint32Array;
  groups: BufferGeometry['groups'];
  options: BVHOptions;
}

// The tracer defaults to one triangle per leaf. Small groups reduce both
// traversal depth and GPU node texture memory without simplifying the mesh.
export function traceBvhBuilder(signal: AbortSignal) {
  return {
    async generate(geometry: BufferGeometry, options: BVHOptions = {}) {
      signal.throwIfAborted();
      const { onProgress, maxLeafTris: _legacy, ...rest } = options;
      const settings = { ...rest, indirect: true, strategy: CENTER, maxLeafSize: 2 };
      let worker: Worker | undefined;
      try {
        const task = new Worker(new URL('./traceBvh.worker.ts', import.meta.url), { type: 'module' });
        worker = task;
        // Copy only position and index. Keep the originals valid for a local
        // build if the browser blocks worker execution or cannot start one.
        const positions = geometry.attributes.position.array.slice() as Float32Array;
        const indices = geometry.index?.array.slice() as TraceGeometry['indices'];
        const data: TraceGeometry = { positions, indices, groups: geometry.groups, options: settings };
        const tree = await new Promise<SerializedBVH>((resolve, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true });
          task.onerror = event => { event.preventDefault(); reject(new Error(event.message)); };
          task.onmessageerror = () => reject(new Error('无法读取光追加速结构'));
          task.onmessage = ({ data }: MessageEvent<number | SerializedBVH>) => {
            if (typeof data === 'number') onProgress?.(data);
            else resolve(data);
          };
          task.postMessage(data, indices ? [positions.buffer, indices.buffer] : [positions.buffer]);
        });
        signal.throwIfAborted();
        return MeshBVH.deserialize(tree, geometry, { setIndex: false });
      } catch (error) {
        signal.throwIfAborted();
        console.warn('Worker unavailable, building the path hierarchy locally', error);
        return new MeshBVH(geometry, { ...settings, onProgress });
      } finally {
        worker?.terminate();
      }
    },
  };
}
