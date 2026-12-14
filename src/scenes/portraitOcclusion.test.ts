import { expect, it, vi } from 'vitest';
import * as T from 'three';
import { originalColors, shadePortrait } from './portraitOcclusion';

it('shades static indexed and triangle-soup meshes without accumulating AO or losing authored tint', () => {
  const actor = new T.Group();
  const g = new T.PlaneGeometry(.15, .15, 16, 16);
  const tint = new T.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(.72), 3);
  g.setAttribute('color', tint);
  const skin = new T.Mesh(g, new T.MeshStandardMaterial({ vertexColors: true }));
  const fringe = new T.Mesh(new T.PlaneGeometry(.15, .15).toNonIndexed(), new T.MeshStandardMaterial());
  fringe.position.z = .02;
  actor.position.y = 1.5;
  actor.add(skin, fringe);
  shadePortrait(actor);
  expect(originalColors(g)).toBe(tint);
  expect(originalColors(fringe.geometry)).toBeNull();
  const shaded = g.attributes.color.array.slice();
  expect(shaded.some(v => v < .65)).toBe(true);
  actor.userData.stance = 'second';
  shadePortrait(actor);
  expect(g.attributes.color.array).toEqual(shaded);
  expect(tint.getX(0)).toBeCloseTo(.72);
});

it('reuses a completed rig worker and ignores cancelled pose results', () => {
  const jobs: TestWorker[] = [];
  class TestWorker {
    onmessage: ((e: { data: Float32Array }) => void) | null = null;
    postMessage = vi.fn();
    terminate = vi.fn();
    constructor() { jobs.push(this); }
  }
  vi.stubGlobal('Worker', TestWorker);
  try {
    const actor = new T.Group();
    const geometry = new T.PlaneGeometry(1, 1);
    const arm = new T.Bone();
    arm.name = 'UpperArm_L';
    const mesh = new T.SkinnedMesh(geometry, new T.MeshStandardMaterial());
    mesh.add(arm);
    geometry.setAttribute('skinIndex', new T.Uint16BufferAttribute(new Uint16Array(16), 4));
    geometry.setAttribute('skinWeight', new T.Float32BufferAttribute([1,0,0,0, 1,0,0,0, 1,0,0,0, 1,0,0,0], 4));
    mesh.bind(new T.Skeleton([arm]));
    actor.add(mesh);
    shadePortrait(actor);
    jobs[0].onmessage!({ data: new Float32Array(4).fill(.8) });
    shadePortrait(actor);
    expect(jobs[0].postMessage).toHaveBeenCalledTimes(2);
    const stale = jobs[0].onmessage!;
    shadePortrait(actor);
    expect(jobs[0].terminate).toHaveBeenCalledOnce();
    stale({ data: new Float32Array(4).fill(.1) });
    expect(actor.userData.aoPending).toBe(true);
    expect(geometry.attributes.color.getX(0)).toBeCloseTo(.8);
    jobs[1].onmessage!({ data: new Float32Array(4).fill(.95) });
    expect(geometry.attributes.color.getX(0)).toBeCloseTo(.95);
    geometry.dispose();
    expect(jobs[1].terminate).toHaveBeenCalledOnce();
  } finally {
    vi.unstubAllGlobals();
  }
});
