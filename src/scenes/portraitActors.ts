import { buildPortrait } from './buildPortrait';
import { studioPortrait, poseStudioPortrait } from './studioPortraits';
import { preparedMesh } from './preparedMesh';
import * as T from 'three';
import { deinterleaveGeometry } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { asset, type Character, type Stance } from './portraitOptions';
import { portraitScene } from './portrait';
import { costumeTrim, portraitMaterials, skinResponse, type Surface } from './portraitMaterials';
import { bindDress, bindHead, poseRig, type Joint } from './portraitRig';
import { shadePortrait } from './portraitOcclusion';

const textureLoader = new T.TextureLoader();
async function texture(path: string, flipY: boolean) {
  const url = asset(path);
  if (!url) throw new Error('缺少贴图 ' + path);
  const map = await textureLoader.loadAsync(url);
  await map.image?.decode?.();
  map.colorSpace = T.SRGBColorSpace;
  map.flipY = flipY;
  map.wrapS = map.wrapT = T.RepeatWrapping;
  return map;
}

// Extract iris triangles from shared face/body atlases. Keep original UVs
// and the skinning attributes so the eye follows the actual pose.
function separateEyes(mesh: T.SkinnedMesh, material: T.Material, names: string[]) {
  const geo = mesh.geometry, joints = geo.attributes.skinIndex;
  const eyes = new Set(names.map(name => mesh.skeleton.bones.findIndex(b => b.name === name)));
  const indices = geo.index!;
  const groups = geo.groups.length ? geo.groups.slice() : [{ start: 0, count: indices.count, materialIndex: 0 }];
  const base: number[] = [], iris: number[] = [];
  geo.clearGroups();
  for (const group of groups) {
    const start = base.length;
    for (let j = group.start; j < group.start + group.count; j += 3) {
      const a = indices.getX(j), b = indices.getX(j+1), c = indices.getX(j+2);
      const isEye = eyes.has(joints.getX(a)) && eyes.has(joints.getX(b)) && eyes.has(joints.getX(c));
      (isEye ? iris : base).push(a, b, c);
    }
    if (base.length > start) geo.addGroup(start, base.length - start, group.materialIndex);
  }
  if (!iris.length) throw new Error('Missing iris geometry');
  const list = [mesh.material].flat();
  geo.addGroup(base.length, iris.length, list.length);
  geo.setIndex(base.concat(iris));
  mesh.material = [...list, material];
}

function dressSurface(i: number): Surface {
  if ([0,5,6,12,13,31,32,36].includes(i)) return 'skin';
  if ([4,7,20,21,35,42].includes(i)) return 'metal';
  if ([1,8,9].includes(i)) return 'gem';
  if (i === 37) return 'glass';
  if (i >= 38 && i <= 41) return 'hair';
  if (i === 18 || i === 19) return 'leather';
  return 'cloth';
}

interface MaterialRecord { map: string | null; color: number[]; count: number; name: string }
async function miku(url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('无法读取初音未来模型');
  const data = await response.arrayBuffer();
  const offset = new DataView(data).getUint32(0, true);
  const { vertices, materials, bones }: { vertices: number; materials: MaterialRecord[]; bones: Joint[] } =
    JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, offset - 4)));
  const geo = new T.BufferGeometry();
  const buffer = new T.InterleavedBuffer(new Float32Array(data, offset, vertices * 8), 8);
  geo.setAttribute('position', new T.InterleavedBufferAttribute(buffer, 3, 0));
  geo.setAttribute('normal', new T.InterleavedBufferAttribute(buffer, 3, 3));
  geo.setAttribute('uv', new T.InterleavedBufferAttribute(buffer, 2, 6));
  deinterleaveGeometry(geo);
  geo.setAttribute('skinIndex', new T.BufferAttribute(new Uint16Array(data, offset + vertices * 32, vertices * 4), 4));
  geo.setAttribute('skinWeight', new T.BufferAttribute(new Float32Array(data, offset + vertices * 40, vertices * 4), 4));
  const indices = new Uint16Array(data, offset + vertices * 56);
  for (let i = 0; i < indices.length; i += 3) {
    const first = indices[i]; indices[i] = indices[i + 2]; indices[i + 2] = first;
  }
  geo.setIndex(new T.BufferAttribute(indices, 1));
  geo.scale(1, 1, -1);
  let start = 0;
  const maps = new Map<string, T.Texture>();
  await Promise.all([...new Set(materials.map(m => m.map))].map(async name => {
    if (name) maps.set(name, await texture('/miku/textures/' + name, false));
  }));
  const hair = maps.get('hair_miku.png');
  if (hair) hair.name = 'hair_miku.png';
  const surface = portraitMaterials();
  const list: T.Material[] = [];
  for (const [i, { map, color, count, name }] of materials.entries()) {
    // Omit PMX eye_hi decals. The eye clear coat responds to the scene lights.
    if (i !== 33 && i !== 34) {
      geo.addGroup(start, count, list.length);
      const mat = surface(dressSurface(i), map ? maps.get(map)! : null, color[3]);
      mat.name = name;
      mat.color.fromArray(color);
      list.push(mat);
    }
    start += count;
  }
  const mesh = new T.SkinnedMesh(geo, list);
  mesh.name = 'miku-dress';
  bindDress(mesh, bones);
  separateEyes(mesh, surface('eye', maps.get('face_MikuAp.png')!), ['右目戻', '左目戻']);
  return mesh;
}

async function jahoda(url: string) {
  const source = await buildPortrait(url) as T.Mesh;
  const geo = source.geometry.scale(0.01, 0.01, 0.01);
  const maps = await Promise.all(['颜','髮','体'].map(name =>
    texture('/genshin-impact-jahoda/textures/' + name + '.png', true)));
  // The FBX contains overlapping expression sheets and additive effect passes.
  const surface = portraitMaterials();
  const glass = surface('glass', null, 0.52);
  glass.color.set('#b25267');
  glass.roughness = 0.18;
  const list = [surface('skin', maps[0]), surface('hair', maps[1]), surface('cloth', maps[2]),
    surface('eye', maps[2]), glass, surface('skin', maps[2]), surface('leather', maps[1])];
  costumeTrim(list[2]);
  const groups = geo.groups.slice();
  geo.clearGroups();
  const indices: number[] = [];
  for (const { start, count, materialIndex: i = 0 } of groups) {
    if ((i >= 8 && i < 15) || i >= 24) continue;
    // Iris UVs use the body atlas but must follow the head rotation.
    const material = i === 7 ? 3 : i === 23 ? 4 : i === 17 ? 6 : i === 21 || i === 22 ? 5 : i < 8 ? 0 : i < 18 ? 1 : 2;
    geo.addGroup(indices.length, count, material);
    for (let j = start; j < start + count; j++) indices.push(j);
  }
  geo.setIndex(indices);
  const mesh = new T.SkinnedMesh(geo, list);
  bindHead(mesh);
  return mesh;
}

async function furina(url: string) {
  const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
  const { scene } = await new GLTFLoader().loadAsync(url);
  const surface = portraitMaterials();
  const kinds: Record<string, Surface> = {
    material: 'skin', material_1: 'cloth', material_2: 'hair', material_3: 'cloth', material_4: 'leather',
  };
  scene.traverse(o => {
    if (!(o instanceof T.SkinnedMesh)) return;
    const source = o.material;
    o.material = surface(kinds[source.name] ?? 'cloth', source.map);
    if (source.name === 'material_1' || source.name === 'material_3') costumeTrim(o.material);
    if (source.name === 'material_1') {
      separateEyes(o, surface('eye', source.map), ['Eye_R_07', 'Eye_L_08']);
    }
    source.dispose();
  });
  return scene;
}

// Measure in the posed mesh, not from bind-pose constants or a head-height ratio.
function landmarks(root: T.Group) {
  root.updateMatrixWorld(true);
  const rightEye = new T.Box3(), leftEye = new T.Box3();
  const p = new T.Vector3();
  let floor = Infinity;
  root.traverse(mesh => {
    if (!(mesh instanceof T.SkinnedMesh)) return;
    mesh.computeBoundingBox();
    mesh.boundingSphere = mesh.boundingBox!.getBoundingSphere(new T.Sphere());
    floor = Math.min(floor, mesh.boundingBox!.clone().applyMatrix4(mesh.matrixWorld).min.y);
    const list = [mesh.material].flat();
    const geo = mesh.geometry;
    for (const group of geo.groups) {
      if (list[group.materialIndex!].userData.surface !== 'eye') continue;
      for (let i = group.start; i < group.start + group.count; i++) {
        const index = geo.index!.getX(i);
        const joint = mesh.skeleton.bones[geo.attributes.skinIndex.getX(index)];
        // Identify the anatomical right eye before posing. A profile can
        // put both eyes on the same side of the world-space centreline.
        const right = joint.name === '右目戻' || joint.name === 'Eye_R_07' ||
          (joint.name === 'Head' && geo.attributes.position.getX(index) < 0);
        mesh.getVertexPosition(index, p).applyMatrix4(mesh.matrixWorld);
        (right ? rightEye : leftEye).expandByPoint(p);
      }
    }
  });
  if (rightEye.isEmpty()) throw new Error('Missing right iris landmark');
  // Phrolova's bandage covers her right eye.
  const eye = (root.userData.character === 'phrolova' ? leftEye : rightEye).getCenter(new T.Vector3());
  const eyes = leftEye.isEmpty() ? [eye.clone()] : [rightEye.getCenter(new T.Vector3()), leftEye.getCenter(new T.Vector3())];
  return { eye, eyes, floor };
}

// Preserve the authored bind orientations, including non-identity FBX axes.
const rest = new WeakMap<T.Object3D, T.Quaternion>();

async function importedActor(id: string, url: string) {
  const { geo, parts, head } = await preparedMesh(id, url);
  const surface = portraitMaterials();
  const mesh = new T.SkinnedMesh(geo, parts.map(({ kind, map }) => surface(kind, map)));
  mesh.name = id;
  const joints = new Uint16Array(head.length * 4), weights = new Float32Array(head.length * 4);
  for (let i = 0; i < head.length; i++) {
    joints[i * 4] = 1;
    weights[i * 4] = head[i];
    weights[i * 4 + 1] = 1 - head[i];
  }
  geo.setAttribute('skinIndex', new T.BufferAttribute(joints, 4));
  geo.setAttribute('skinWeight', new T.BufferAttribute(weights, 4));
  const base = new T.Bone(), neck = new T.Bone();
  neck.name = 'Head';
  neck.position.set(0, -0.075, -0.05);
  mesh.add(base);
  base.add(neck);
  mesh.bind(new T.Skeleton([base, neck]));
  return mesh;
}

export async function makeActor(character: Character, stance: Stance) {
  const actor = new T.Group();
  actor.name = 'outdoor-portrait-model';
  if (character.id === 'spring' || character.id === 'academy') {
    actor.add(await studioPortrait(character));
    actor.userData.character = character.id;
    return setActorPose(actor, stance);
  }
  const load = character.id === 'miku' ? miku : character.id === 'furina' ? furina : character.id === 'jahoda' ? jahoda : undefined;
  actor.add(load ? await load(character.url) : await importedActor(character.id, character.url));
  actor.userData.character = character.id;
  actor.traverse(o => {
    if (o instanceof T.Bone) rest.set(o, o.quaternion.clone());
    if (o instanceof T.Mesh) {
      o.castShadow = o.receiveShadow = true;
      for (const material of [o.material].flat()) {
        if (material.userData.surface === 'skin') skinResponse(material);
      }
    }
  });
  return setActorPose(actor, stance);
}

export function setActorPose(actor: T.Group, stance: Stance) {
  const target = portraitScene.defaultFocusPoint;
  if (actor.userData.character === 'spring' || actor.userData.character === 'academy') {
    poseStudioPortrait(actor, stance, target);
    shadePortrait(actor);
    return actor;
  }
  actor.position.setScalar(0);
  actor.scale.setScalar(1);
  actor.rotation.set(0, 0, 0);
  actor.traverse(o => {
    const initial = rest.get(o);
    if (initial) o.quaternion.copy(initial);
  });
  actor.updateMatrixWorld(true);
  poseRig(actor.children[0], stance, actor.userData.character === 'miku');
  const { eye, eyes, floor } = landmarks(actor);
  actor.rotation.y = stance.body;
  eye.applyQuaternion(actor.quaternion);
  const scale = target.y / (eye.y - floor);
  actor.scale.setScalar(scale);
  actor.position.set(target.x - eye.x * scale, -floor * scale, target.z - eye.z * scale);
  actor.userData.stance = stance.id;
  actor.userData.eyes = eyes.map(point => actor.localToWorld(point));
  shadePortrait(actor);
  // Project the near shoulder onto the visible sleeve/skin for depth shortcuts.
  const right = stance.body > 0;
  const joint = actor.getObjectByName(right ? '右腕' : '左腕') ??
    actor.getObjectByName(right ? 'Right_arm_085' : 'Left_arm_059');
  const shoulder = joint?.getWorldPosition(new T.Vector3()) ??
    new T.Vector3(right ? -0.12 : 0.12, 1.25, 0).applyQuaternion(actor.quaternion);
  const view = portraitScene.defaultPose;
  const origin = new T.Vector3(view.x, view.y, view.z);
  const hit = new T.Raycaster(origin, shoulder.clone().sub(origin).normalize()).intersectObject(actor)[0];
  const { x, y, z } = hit?.point ?? shoulder;
  actor.userData.shoulder = { x, y, z };
  return actor;
}
