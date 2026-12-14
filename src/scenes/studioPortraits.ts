import { portraitMaterials, skinResponse } from './portraitMaterials';
import { buildPortrait } from './buildPortrait';
import * as T from 'three';
import type { Character, Stance } from './portraitOptions';

export async function studioPortrait(character: Character) {
  if (character.id === 'academy') {
    if (typeof Worker !== 'undefined') return buildPortrait();
    const { createPortraitModel } = await import('./human');
    const { actor } = createPortraitModel();
    return actor;
  }
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const { scene } = await new GLTFLoader().loadAsync(character.url);
  const size = 128;
  const weave = new Uint8Array(size * size);
  for (let i = 0; i < weave.length; i++) {
    const row = Math.floor(i / size);
    weave[i] = 128 + 53 * Math.sin(i * Math.PI / 2 + Math.cos(row * Math.PI / 4)) + 38 * Math.cos(row * Math.PI);
  }
  const fabric = new T.DataTexture(weave, size, size, T.RedFormat);
  fabric.wrapS = fabric.wrapT = T.RepeatWrapping;
  fabric.magFilter = T.LinearFilter;
  fabric.minFilter = T.LinearMipmapLinearFilter;
  fabric.generateMipmaps = fabric.needsUpdate = true;
  const skin = new Map<T.MeshStandardMaterial, T.MeshPhysicalMaterial>();
  const iris = portraitMaterials()('eye', null);
  iris.name = 'Chestnut';
  iris.vertexColors = true;
  // Spring has a dark, vertex-painted iris without a separate corneal surface.
  iris.clearcoat = .32;
  iris.clearcoatRoughness = .14;
  iris.roughness = .14;
  iris.ior = 1.55;
  iris.specularIntensity = 1;
  const glints: T.Mesh[] = [];
  scene.traverse(o => {
    if (o instanceof T.Mesh) {
      if (/^(Glint|Catchlight)/.test(o.name) || o.material.name === 'Catchlight') {
        glints.push(o);
        return;
      }
      o.castShadow = o.receiveShadow = true;
      if (o.material.name === 'Chestnut') {
        o.material.dispose();
        o.material = iris;
        return;
      }
      if (['Complexion', 'Warm ivory'].includes(o.material.name)) {
        const source = o.material;
        if (!skin.has(source)) {
          const { color, roughness, metalness, side, vertexColors, map, name } = source;
          const physical = new T.MeshPhysicalMaterial({ color, roughness, metalness, side, vertexColors, map, name });
          skinResponse(physical);
          skin.set(source, physical);
          source.dispose();
        }
        o.material = skin.get(source)!;
      }
      if (o.geometry.hasAttribute('uv')) {
        o.material.bumpMap = fabric;
        o.material.bumpScale = .00038;
      }
    }
  });
  // Remove after traversal so neither AO nor the tracing scene sees fixed glints.
  for (const mesh of glints) {
    mesh.removeFromParent();
    mesh.geometry.dispose();
    for (const material of [mesh.material].flat()) material.dispose();
  }
  return scene;
}

// Both studio subjects have a separate head pivot. Apply absolute rotations
// so repeated changes do not accumulate drift in the focus targets.
export function poseStudioPortrait(actor: T.Group, stance: Stance, target: T.Vector3Like) {
  const academy = actor.userData.character === 'academy';
  const head = actor.getObjectByName(academy ? 'portrait-head' : 'SpringHead')!;
  actor.position.setScalar(0);
  actor.rotation.y = academy ? (stance.body + .12) * -.56 : -stance.body * .58;
  if (academy) {
    head.rotation.set(-.045, .24 - actor.rotation.y * .75, .145 + stance.tilt, 'XYZ');
  } else {
    head.rotation.set(-.026, -stance.turn * .58, -.075 + stance.tilt * .52, 'YXZ');
  }
  actor.updateMatrixWorld(true);
  const eyes = [-1, 1].map(side => head.localToWorld(academy
    ? new T.Vector3(side * .0305, .019, .0685)
    : new T.Vector3(side * .03, .026, .065)));
  actor.position.copy(target).sub(eyes[0]);
  actor.userData.eyes = eyes.map(p => p.add(actor.position));
  actor.userData.stance = stance.id;
  actor.updateMatrixWorld(true);
  actor.userData.shoulder = actor.localToWorld(academy
    ? new T.Vector3(-.036, 1.34, .146) : new T.Vector3(.133, 1.35, .061));
  return actor;
}
