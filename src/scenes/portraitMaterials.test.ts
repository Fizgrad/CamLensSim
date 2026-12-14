import { expect, it } from 'vitest';
import * as T from 'three';
import reviews from './portraitSurfaces.json';
import { complexion, portraitMaterials, skinResponse } from './portraitMaterials';

it('keeps reviewed skin intervals ordered and inside the original atlas groups', () => {
  for (const groups of Object.values(reviews)) {
    for (const { skin, count } of Object.values(groups)) {
      expect(skin.length % 2).toBe(0);
      expect(skin.length).toBeGreaterThan(0);
      expect(skin[0]).toBeGreaterThanOrEqual(0);
      expect(skin.at(-1)).toBeLessThanOrEqual(count);
      expect(skin.every((end, i) => !i || end > skin[i - 1])).toBe(true);
    }
  }
  const body = reviews.phrolova[0].skin;
  expect(body.some((start, i) => i % 2 === 0 && start <= 2695 && body[i + 1] >= 9761)).toBe(true);
});

it('retains opaque warm scatter on cloned materials and keeps costume vertices neutral', () => {
  const skin = new T.MeshPhysicalMaterial();
  skinResponse(skin);
  const clone = skin.clone();
  expect(clone.transmission).toBe(0);
  expect(clone.sheen).toBeGreaterThan(0);
  expect(clone.sheenColor.r).toBeGreaterThan(clone.sheenColor.b);
  const geometry = new T.BufferGeometry();
  const world = new T.Float32BufferAttribute([.57, -.34, 0, 0, -.33, 0, 0, -.98, 0,
    .57, -.34, 0, 0, -.33, 0, 0, -.98, 0], 3);
  geometry.addGroup(0, 3, 0);
  geometry.addGroup(3, 3, 1);
  const mesh = new T.Mesh(geometry, [clone, new T.MeshStandardMaterial()]);
  complexion(mesh, world, [new T.Vector3(-.5, 0, 0), new T.Vector3(.5, 0, 0)]);
  const colors = geometry.attributes.color;
  expect(colors.getY(0)).toBeLessThan(colors.getY(1));
  expect(colors.getZ(2)).toBeLessThan(colors.getY(2));
  expect(colors.getY(3)).toBe(1);
});

it('keeps iris reflections subtle and non-refractive when cloned for tracing', () => {
  const eye = portraitMaterials()('eye', null).clone();
  expect(eye.clearcoat).toBeCloseTo(.2);
  expect(eye.clearcoatRoughness).toBeCloseTo(.18);
  expect(eye.transmission).toBe(0);
});

it('limits strand cutouts to hair and keeps the threshold on cloned materials', () => {
  const create = portraitMaterials();
  const map = new T.Texture();
  const hair = create('hair', map).clone();
  expect(hair.map?.anisotropy).toBe(8);
  expect(hair.anisotropy).toBe(0);
  expect(hair.alphaTest).toBe(.4);
  expect(create('glass', null).alphaTest).toBe(.12);
  expect(create('eye', null).alphaTest).toBe(.12);
});
