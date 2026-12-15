import { BufferAttribute, BufferGeometry } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { TraceGeometry } from './traceBvh';

self.onmessage = ({ data }: MessageEvent<TraceGeometry>) => {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(data.positions, 3));
  if (data.indices) geometry.setIndex(new BufferAttribute(data.indices, 1));
  geometry.groups = data.groups;
  let last = -1;
  const bvh = new MeshBVH(geometry, {
    ...data.options,
    onProgress(value) {
      const step = Math.floor(value * 10);
      if (step > last) {
        last = step;
        self.postMessage(step / 10);
      }
    },
  });
  // Indirect construction keeps the renderer's triangle order intact. Only
  // the hierarchy and its permutation need to travel back to the main thread.
  const tree = MeshBVH.serialize(bvh, { cloneBuffers: false }) as
    ReturnType<typeof MeshBVH.serialize> & { indirectBuffer: Uint16Array | Uint32Array };
  const { index: _index, ...result } = tree;
  self.postMessage(result, { transfer: [...tree.roots, tree.indirectBuffer.buffer] });
};
