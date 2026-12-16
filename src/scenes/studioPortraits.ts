import { portraitMaterials, skinResponse } from './portraitMaterials';
import { buildPortrait } from './buildPortrait';
import * as T from 'three';
import type { Character, Stance } from './portraitOptions';

// Spring's face and its separate eyelids, lashes and mouth share head-local
// coordinates in metres. Deform them together so their seams stay aligned.
function shapeSpringFace(mesh: T.Mesh<T.BufferGeometry, T.Material>) {
  const g = mesh.geometry, pos = g.attributes.position;
  const fringe = mesh.name.startsWith('Fringe');
  const brow = mesh.name.startsWith('Brows');
  if (brow) {
    mesh.material.vertexColors = true;
    g.setAttribute('color', new T.BufferAttribute(new Float32Array(pos.count * 3), 3));
  }
  const face = mesh.material.name === 'Complexion';
  const color = g.attributes.color;
  const iris = mesh.material.name === 'Chestnut';
  const bell = (v: number) => Math.exp(-v * v);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const u = Math.abs(x);
    const front = T.MathUtils.smoothstep(z, .018, .052);
    if (fringe) {
      // Sweep the loose ends away from the brow, keeping the roots fixed.
      const tip = front * (1 - T.MathUtils.smoothstep(y, .04, .112));
      const part = Math.tanh((x + .009) / .012);
      pos.setXYZ(i, x + .009 * tip * part, y + .008 * tip * bell((x + .01) / .033),
        z + .002 * tip * (1 - part * part));
      continue;
    }
    const eye = front * bell((u - .030) / .021) * bell((y - .026) / .014);
    const smile = front * bell(x / .029) * bell((y + .028) / .014);
    const jaw = bell((y + .042) / .036) * T.MathUtils.smoothstep(z, -.04, .04);
    pos.setXYZ(i, x * (1 - .065 * jaw - .028 * smile),
      y + .19 * eye * (y - .026) - .26 * smile * (y + .028),
      z - .003 * front * bell(x / .013) * bell((y + .002) / .014));
    if (brow) {
      // Let the fine inner ends fade into the skin.
      const tint = 1.6 + 3.2 * (1 - T.MathUtils.smoothstep(u, .013, .03));
      color.setXYZ(i, tint, tint, tint);
    } else if (face) {
      const blush = front * bell((u - .037) / .019) * bell((y - .003) / .014);
      // The nostrils already have geometry and receive contact shadows.
      const lift = front * bell((u - .007) / .005) * bell((y + .007) / .003);
      color.setXYZ(i, color.getX(i) * (1.04 + .05 * blush) + .15 * lift,
        color.getY(i) * (1.02 - .11 * blush) + .084 * lift,
        color.getZ(i) * (1.065 - .035 * blush) + .066 * lift);
    } else if (iris) {
      const amber = bell((y - .023) / .0027);
      color.setXYZ(i, color.getX(i) * (1 + .85 * amber),
        color.getY(i) * (1 + .65 * amber), color.getZ(i) * (1 + .35 * amber));
    }
  }
  if (!fringe) g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
}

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
  const surfaces = new Map<T.MeshStandardMaterial, T.MeshPhysicalMaterial>();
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
      if (/^(Face|Iris|EyeWhite|Eyelid|Fringe|Crease|Lash|Smile|Nostril|Teeth|Brows)/.test(o.name)) {
        shapeSpringFace(o);
      }
      if (o.material.name === 'Rose balm') {
        o.material.color.setRGB(.59, .125, .155);
        o.material.roughness = .43;
      }
      if (o.material.name === 'Mouth') o.material.color.setRGB(.23, .055, .056);
      if (/^Silk/.test(o.material.name)) o.material.roughness = .44;
      if (o.material.name === 'Chestnut') {
        o.material.dispose();
        o.material = iris;
        return;
      }
      if (['Complexion', 'Warm ivory', 'Sky knit', 'Cotton', 'Rib'].includes(o.material.name)) {
        const source = o.material;
        if (!surfaces.has(source)) {
          const { color, roughness, metalness, side, vertexColors, map, name } = source;
          const physical = new T.MeshPhysicalMaterial({ color, roughness, metalness, side, vertexColors, map, name });
          if (name === 'Complexion' || name === 'Warm ivory') {
            skinResponse(physical);
          } else {
            physical.sheen = .24;
            physical.sheenColor.copy(color);
            physical.sheenRoughness = .78;
          }
          surfaces.set(source, physical);
          source.dispose();
        }
        o.material = surfaces.get(source)!;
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
