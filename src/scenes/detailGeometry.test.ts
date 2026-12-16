import * as T from 'three';
import { expect, it } from 'vitest';
import { ceramicGeometry, leafGeometry } from './modeling';
import { blossomGeometry, mossTuft } from './botanical';

function minFaceArea(geometry: T.BufferGeometry) {
  const position = geometry.attributes.position, index = geometry.index!;
  const tri = new T.Triangle();
  let area = Infinity;
  for (let i = 0; i < index.count; i += 3) {
    tri.a.fromBufferAttribute(position, index.getX(i));
    tri.b.fromBufferAttribute(position, index.getX(i + 1));
    tri.c.fromBufferAttribute(position, index.getX(i + 2));
    area = Math.min(area, tri.getArea());
  }
  return area;
}

it('concentrates rings on curved walls and keeps the glaze continuous across the seam', () => {
  const straight = ceramicGeometry([[.1, 0], [.1, .2], [.1, .4]], 48);
  expect(straight.attributes.position.count).toBe(49 * 3);
  const pot = ceramicGeometry([[0, 0], [.11, .01], [.16, .2], [.08, .32], [.07, .33], [.06, .32]], 48);
  const rows = pot.attributes.position.count / 49;
  expect(rows).toBeGreaterThan(6);
  expect(minFaceArea(pot)).toBeGreaterThan(1e-12);
  const { normal, uv } = pot.attributes;
  for (let i = 0; i < rows; i++) {
    const n = new T.Vector3().fromBufferAttribute(normal, i);
    expect(n.length()).toBeCloseTo(1, 5);
    expect(n.distanceTo(new T.Vector3().fromBufferAttribute(normal, i + 48 * rows))).toBeLessThan(1e-6);
    if (i) expect(uv.getY(i)).toBeGreaterThan(uv.getY(i - 1));
  }
  straight.dispose();
  pot.dispose();
});

it('keeps repeated foliage free of collapsed faces within its per-instance budget', () => {
  for (const [geometry, limit] of [[leafGeometry(), 20], [blossomGeometry(), 86], [mossTuft(), 36]] as const) {
    expect(geometry.index!.count / 3).toBeLessThanOrEqual(limit);
    expect(minFaceArea(geometry)).toBeGreaterThan(1e-10);
    geometry.dispose();
  }
});

it('preserves curved foreground petals and leaf tips without collapsed faces', () => {
  const bloom = blossomGeometry(5, true);
  const leaf = leafGeometry(18);
  for (const geometry of [bloom,leaf]) {
    expect(minFaceArea(geometry)).toBeGreaterThan(1e-10);
    expect(geometry.index!.count / 3).toBeLessThanOrEqual(192);
    expect(geometry.attributes.normal.count).toBe(geometry.attributes.position.count);
    geometry.computeBoundingBox();
    expect(geometry.boundingBox!.max.z - geometry.boundingBox!.min.z).toBeGreaterThan(.08);
    geometry.dispose();
  }
});
