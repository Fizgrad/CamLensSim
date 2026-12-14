import { expect, it } from 'vitest';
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
