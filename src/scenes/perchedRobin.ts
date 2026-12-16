import { refineSurface } from './refineSurface';
import * as T from 'three';
import barbRelief from './assets/robin/feather-normal.png?url';
import normal from './assets/robin/normal.png?url';
import roughness from './assets/robin/rough.png?url';
import specular from './assets/robin/spec.png?url';
import { preparedMesh } from './preparedMesh';

export async function perchedRobin(url: string, focus: T.Vector3Like) {
  const { geo, parts } = await preparedMesh('robin', url);
  const loader = new T.TextureLoader();
  const [normalMap,roughnessMap,specularColorMap,featherNormal] = await Promise.all(
    [normal,roughness,specular,barbRelief].map(url => loader.loadAsync(url)));
  for (const texture of [normalMap,roughnessMap,specularColorMap,featherNormal,...parts.map(part=>part.map)]) {
    texture.anisotropy = 8;
    texture.wrapS = texture.wrapT = T.RepeatWrapping;
  }
  // Three reads specular intensity from alpha, while the supplied atlas
  // stores it as grey RGB. Use that atlas for the RGB specular tint.
  specularColorMap.colorSpace = T.NoColorSpace;
  const materials = parts.map(({ kind, map, feathers }) => feathers ? new T.MeshPhysicalMaterial({
    map, side: T.DoubleSide, vertexColors: true, alphaTest: .36, alphaToCoverage: true,
    normalMap: featherNormal, normalScale: new T.Vector2(.35, .35),
    roughness: .84, sheen: .24, sheenColor: 0xddc9af, sheenRoughness: .74,
  }) : new T.MeshPhysicalMaterial({
    map, side: T.DoubleSide,
    normalMap:kind==='eye' ? null : normalMap,
    normalScale:new T.Vector2(.55,.55),
    roughnessMap, specularColorMap,
    roughness: kind === 'eye' ? 0.22 : 1,
    clearcoat: kind === 'eye' ? 0.8 : 0,
    clearcoatRoughness: .09,
    sheenRoughness: .68,
    sheen: kind === 'eye' ? 0 : 0.2, sheenColor: 0xddc9af,
  }));
  const mesh = new T.Mesh(geo, materials);
  mesh.name = 'eurasian-robin';
  mesh.castShadow = mesh.receiveShadow = true;
  const bird = new T.Group();
  bird.name = 'life-size-robin';
  bird.add(mesh);
  bird.rotation.y = 1.14;
  // Align the visible surface of the near eye with the scene's focus shortcut.
  const eye = new T.Box3(), p = new T.Vector3();
  for (const group of geo.groups) {
    if (parts[group.materialIndex!].kind !== 'eye') continue;
    for (let j = group.start; j < group.start + group.count; j++) {
      p.fromBufferAttribute(geo.attributes.position, geo.index!.getX(j));
      if (p.x < 0) eye.expandByPoint(p);
    }
  }
  // The posed feather cards intersect the eye spheres. Move only the
  // overlapping face vertices behind each corneal cap, in head coordinates.
  const position = geo.attributes.position;
  const nearEye = eye.getCenter(new T.Vector3());
  const radius = eye.getSize(new T.Vector3()).x*.5;
  const delta = new T.Vector3(), axis = new T.Vector3();
  const eyes = new Set<number>();
  for (const group of geo.groups) if (parts[group.materialIndex!].kind === 'eye') {
    for (let j=group.start;j<group.start+group.count;j++) eyes.add(geo.index!.getX(j));
  }
  for (let i=0;i<position.count;i++) {
    if (eyes.has(i)) continue;
    p.fromBufferAttribute(position,i);
    axis.copy(nearEye).multiplyScalar(p.x<0 ? 1 : -1);
    delta.copy(p).sub(axis);
    if (delta.lengthSq()>4*radius*radius) continue;
    axis.normalize();
    const depth = delta.dot(axis);
    if (depth<=0) continue;
    const radial = delta.addScaledVector(axis,-depth).length()/radius;
    const amount = 1-T.MathUtils.smoothstep(radial,.55,1.16);
    p.addScaledVector(axis,-amount*Math.max(0,depth-radius*.5));
    position.setXYZ(i,p.x,p.y,p.z);
  }
  // Keep the alpha-cut feather cards planar. Only round the solid anatomy.
  const cards = new Set(parts.flatMap((part,i) => part.feathers ? [i] : []));
  refineSurface(geo, 9000, .000009, cards);
  const center = nearEye.applyQuaternion(bird.quaternion);
  center.z += (eye.max.x - eye.min.x) / 2;
  // Match the eye-to-toe distance to the height of the existing perch.
  bird.scale.setScalar(1.08);
  bird.position.copy(focus).addScaledVector(center, -bird.scale.x);
  return bird;
}
