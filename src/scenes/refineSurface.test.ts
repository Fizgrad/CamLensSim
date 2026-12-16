import * as T from 'three';
import { expect, it } from 'vitest';
import { refineSurface } from './refineSurface';

function patch() {
  const g = new T.PlaneGeometry(2, 2, 1, 1);
  const { position, normal } = g.attributes;
  for (let i = 0; i < 4; i++) normal.setXYZ(i, 0.2 * position.getX(i), 0, Math.sqrt(0.96));
  const indices = new Uint16Array(16),
    weights = new Float32Array(16);
  for (let i = 0; i < 4; i++) {
    indices.set([2, 5, 0, 0], 4 * i);
    weights.set([i / 3, 1 - i / 3, 0, 0], 4 * i);
  }
  g.setAttribute('skinIndex', new T.BufferAttribute(indices, 4));
  g.setAttribute('skinWeight', new T.BufferAttribute(weights, 4));
  return g;
}

it('shares one curved midpoint across both triangles and keeps skin, UV and winding', () => {
  const g = patch();
  g.addGroup(0, 6, 3);
  expect(refineSurface(g, 1, 0.001)).toBe(1);
  expect(g.groups).toEqual([{ start: 0, count: 12, materialIndex: 3 }]);
  const { position, normal, uv, skinIndex, skinWeight } = g.attributes;
  expect(position.count).toBe(5);
  expect(position.getZ(4)).toBeCloseTo(0.1);
  expect(normal.getZ(4)).toBeCloseTo(1);
  expect([uv.getX(4), uv.getY(4)]).toEqual([0.5, 0.5]);
  expect([skinIndex.getX(4), skinIndex.getY(4)]).toEqual([2, 5]);
  expect(skinWeight.getX(4) + skinWeight.getY(4)).toBeCloseTo(1);
  const tri = new T.Triangle();
  for (let i = 0; i < 12; i += 3) {
    const ids = Array.from(g.index!.array.slice(i, i + 3));
    expect(ids).toContain(4);
    tri.setFromAttributeAndIndices(position, ids[0], ids[1], ids[2]);
    expect(tri.getNormal(new T.Vector3()).z).toBeGreaterThan(0.95);
  }
});

it('leaves material boundaries, incompatible joints and flat panels alone', () => {
  const seam = patch();
  seam.addGroup(0, 3, 0);
  seam.addGroup(3, 3, 1);
  const rig = patch();
  rig.attributes.skinIndex.setX(1, 7);
  for (const g of [seam, rig, new T.PlaneGeometry(1, 1, 8, 8)]) {
    const index = g.index;
    expect(refineSurface(g, 30, 0.001)).toBe(0);
    expect(g.index).toBe(index);
  }
});

it('keeps a manifold surface closed within the subdivision budget', () => {
  const g = new T.TorusGeometry(1, 0.25, 16, 32);
  const start = g.index!.count;
  const added = refineSurface(g, 200, 0.0001);
  expect(added).toBe(200);
  expect(g.index!.count).toBe(start + 6 * added);
  const edges = new Map<number, number>(),
    v = g.attributes.position.count;
  const ids = g.index!.array;
  for (let i = 0; i < ids.length; i++) {
    const a = ids[i],
      b = ids[i % 3 === 2 ? i - 2 : i + 1];
    const key = Math.min(a, b) * v + Math.max(a, b);
    edges.set(key, (edges.get(key) ?? 0) + 1);
  }
  // The original torus has two pairs of UV boundaries.
  expect([...edges.values()].filter((n) => n === 1)).toHaveLength(2 * (16 + 32));
  expect(Math.max(...edges.values())).toBe(2);
});
