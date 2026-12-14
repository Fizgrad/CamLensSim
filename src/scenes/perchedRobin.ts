import * as T from 'three';
import { preparedMesh } from './preparedMesh';

export async function perchedRobin(url: string, focus: T.Vector3Like) {
  const { geo, parts } = await preparedMesh('robin', url);
  const materials = parts.map(({ kind, map }) => new T.MeshPhysicalMaterial({
    map, side: T.DoubleSide, alphaTest: 0.42,
    roughness: kind === 'eye' ? 0.16 : 0.86,
    clearcoat: kind === 'eye' ? 0.8 : 0,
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
  const center = eye.getCenter(p).applyQuaternion(bird.quaternion);
  center.z += (eye.max.x - eye.min.x) / 2;
  // Match the eye-to-toe distance to the height of the existing perch.
  bird.scale.setScalar(1.08);
  bird.position.copy(focus).addScaledVector(center, -bird.scale.x);
  return bird;
}
