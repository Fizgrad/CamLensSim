import { existsSync, readFileSync } from 'node:fs';
import * as T from 'three';
import { expect, it, vi } from 'vitest';
import { stances, supportsOpenArms } from './portraitOptions';
import { bindPortrait, poseRig } from './portraitRig';
import { preparedMesh } from './preparedMesh';

const subjects = ['cartethyia','phoebe','phrolova','elysia','maid','lynae','chisa','summer','denia','jahoda'];

it('exposes open arms only for actors with arm joints', () => {
  for (const id of [...subjects, 'miku', 'furina']) expect(supportsOpenArms(id)).toBe(true);
  for (const id of ['spring', 'academy']) expect(supportsOpenArms(id)).toBe(false);
});

for (const id of subjects) {
  const path = 'models/prepared/' + id + '/actor.bin';
  it.skipIf(!existsSync(path))(id + ' retains normalized weights, iris anchors and articulated arms', async () => {
    const download = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new Uint8Array(readFileSync(path))));
    const textures = vi.spyOn(T.TextureLoader.prototype, 'loadAsync').mockResolvedValue(new T.Texture());
    try {
      const { geo, parts, bones } = await preparedMesh(id, path);
      const mesh = new T.SkinnedMesh(geo);
      expect(bones?.length).toBe(19);
      bindPortrait(mesh, bones!);
      const { skinIndex, skinWeight, position } = geo.attributes;
      const p = new T.Vector3(), rest = new T.Vector3();
      const hands: number[][] = [[], []];
      let invalid = 0, drift = 0;
      for (let i = 0; i < position.count; i++) {
        let total = 0;
        for (let k = 0; k < 4; k++) {
          const w = skinWeight.getComponent(i, k);
          if (skinIndex.getComponent(i, k) >= bones!.length || w < 0) invalid++;
          total += w;
        }
        if (!(Math.abs(total - 1) < 1e-6)) invalid++;
        drift = Math.max(drift, mesh.getVertexPosition(i, p).distanceTo(rest.fromBufferAttribute(position, i)));
        const primary = bones![skinIndex.getX(i)].name;
        if (primary.startsWith('Hand_')) hands[primary.endsWith('L') ? 0 : 1].push(i);
      }
      expect(invalid).toBe(0);
      expect(drift).toBeLessThan(1e-6);
      let iris = 0;
      for (const group of geo.groups) {
        if (parts[group.materialIndex!].kind !== 'eye') continue;
        for (let k = group.start; k < group.start + group.count; k++) {
          const index = geo.index!.getX(k);
          if (bones![skinIndex.getX(index)].name !== 'Head' || skinWeight.getX(index) !== 1) invalid++;
          iris++;
        }
      }
      expect(iris).toBeGreaterThan(0);
      expect(invalid).toBe(0);
      const reach = (id: string) => {
        poseRig(mesh, stances.find(s => s.id === id)!, false);
        mesh.updateMatrixWorld(true);
        return hands.map(indices => indices.reduce((max, i) => Math.max(max, Math.abs(mesh.getVertexPosition(i, p).x)), 0));
      };
      const standing = reach('relaxed');
      expect(Math.max(...standing)).toBeLessThan(.35);
      expect(Math.min(...reach('open'))).toBeGreaterThan(.5);
      expect(reach('relaxed')).toEqual(standing);
      geo.dispose();
      mesh.skeleton.dispose();
      for (const mat of [mesh.material].flat()) mat.dispose();
    } finally {
      download.mockRestore();
      textures.mockRestore();
    }
  });
}
