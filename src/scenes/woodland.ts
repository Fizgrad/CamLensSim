import * as T from 'three';
import { seededRandom } from './helpers';
import { leafGeometry } from './modeling';
import { createSurface, fbm2D } from './textures';

/** Continuous woodland floor, worn trail and its verge share the same height field. */
export function woodland(scene: T.Scene, garden: boolean, bark: T.Material, foliage: T.Material) {
  const seed = garden ? 427 : 139;
  const rand = seededRandom(seed);
  const level = garden ? -0.01 : -0.2;
  const lift = garden ? 0.013 : 0.008;
  const center = (z: number) => (garden ? 0.65 + 0.65 * Math.sin(z * 0.15) : 1.1 + 0.36 * Math.sin((z + 1) * 0.37));
  const width = (z: number) => (garden ? 0.85 : 0.6) + 0.045 * Math.sin(3.5 * z) + 0.025 * Math.sin(7 * z);
  const edge = (x: number, z: number) => Math.abs(x - center(z)) - width(z);
  const height = (x: number, z: number) => {
    const bank = T.MathUtils.smoothstep(-z, 7, 26);
    return level + bank * (2.4 + 0.75 * Math.sin(0.52 * x + 0.18 * z) + 0.62 * Math.sin(0.23 * x - 0.5 * z));
  };
  const soil = createSurface({
    size: 512,
    repeat: [28, 28],
    normalStrength: 3.4,
    height: (u, v) => 0.58 * fbm2D(u, v, 15, 19, seed, 3) + 0.42 * fbm2D(u, v, 130, 114, seed + 1, 2),
    color: (u, v, h) => {
      const moss = T.MathUtils.smoothstep(fbm2D(u, v, 5, 6, seed + 2, 3), 0.28, 0.68);
      const l = 0.16 + 0.31 * h;
      return [l + 0.07 - 0.06 * moss, l + 0.13 * moss, l * 0.63];
    },
  });
  const floor = new T.PlaneGeometry(60, 60, 120, 150).rotateX(-Math.PI / 2);
  const p = floor.attributes.position;
  const colors = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i),
      z = p.getZ(i) - 10;
    p.setXYZ(i, x, height(x, z), z);
    const patch = fbm2D(x / 60, z / 60, 18, 13, seed + 5, 3);
    const tone = 0.42 + 0.8 * patch;
    colors.set([tone, tone * (0.8 + 0.44 * patch), tone * 0.88], i * 3);
  }
  floor.setAttribute('color', new T.BufferAttribute(colors, 3));
  floor.computeVertexNormals();
  const ground = new T.Mesh(floor, new T.MeshStandardMaterial({ ...soil, vertexColors: true, roughness: 0.98 }));
  ground.receiveShadow = true;
  scene.add(ground);

  const gravel = createSurface({
    size: 384,
    repeat: [1, 20],
    normalStrength: 2.3,
    height: (u, v) => 0.6 * fbm2D(u, v, 56, 56, 41, 3) + 0.4 * fbm2D(u, v, 140, 140, 42, 2),
    color: (_u, _v, h) => [0.37 + 0.43 * h, 0.31 + 0.39 * h, 0.23 + 0.32 * h],
  });
  const ribbon = new T.PlaneGeometry(2, 32, 12, 256).rotateX(-Math.PI / 2);
  const pp = ribbon.attributes.position,
    tint = new Float32Array(pp.count * 3);
  for (let i = 0; i < pp.count; i++) {
    const u = pp.getX(i),
      z = pp.getZ(i) - 10,
      x = center(z) + u * width(z);
    const verge = T.MathUtils.smoothstep(Math.abs(u), 0.62, 1);
    pp.setXYZ(i, x, height(x, z) + lift - 0.024 * verge, z);
    const l = 1 - 0.55 * verge - 0.14 * fbm2D(x, z / 32, 3, 41, 59, 2);
    tint.set([l, l + 0.07 * verge, l * 0.93], 3 * i);
  }
  ribbon.setAttribute('color', new T.BufferAttribute(tint, 3));
  ribbon.computeVertexNormals();
  const trail = new T.Mesh(ribbon, new T.MeshStandardMaterial({ ...gravel, vertexColors: true, roughness: 0.96 }));
  trail.name = garden ? 'cherry-path' : 'woodland-walking-trail';
  trail.receiveShadow = true;
  scene.add(trail);

  // Each leaf starts on a stem. Leave sight lines along the path and near the model.
  const bushes = garden ? 54 : 78,
    shoots = bushes * 7,
    perShoot = 12;
  const stems = new T.InstancedMesh(new T.CylinderGeometry(0.003, 0.016, 1, 4, 1, true), bark, shoots);
  const leaves = new T.InstancedMesh(leafGeometry(5), foliage, shoots * perShoot);
  const base = new T.Vector3(),
    axis = new T.Vector3(),
    up = new T.Vector3(0, 1, 0);
  const pose = new T.Object3D(),
    color = new T.Color();
  for (let b = 0; b < bushes; b++) {
    const z = -3 - rand() * 18;
    const x = center(z) + (b % 2 ? -1 : 1) * (width(z) + 0.68 + rand() * 9);
    const size = (0.8 + rand() * 2.4) * (garden ? 0.83 : 1.14);
    base.set(x, height(x, z) - 0.075, z);
    const hue = 0.19 + rand() * 0.12;
    for (let j = 0; j < 7; j++) {
      const a = j * 2.4 + b,
        k = b * 7 + j;
      axis.set(0.34 * Math.cos(a), 0.45 + rand() * 0.56, 0.34 * Math.sin(a)).multiplyScalar(size);
      pose.position.copy(base).addScaledVector(axis, 0.5);
      pose.quaternion.setFromUnitVectors(up, axis.clone().normalize());
      pose.scale.set(1, axis.length(), 1);
      pose.updateMatrix();
      stems.setMatrixAt(k, pose.matrix);
      for (let m = 0; m < perShoot; m++) {
        const t = 0.28 + (0.72 * (m + rand())) / perShoot,
          slot = k * perShoot + m;
        pose.position.copy(base).addScaledVector(axis, t);
        pose.rotation.set(0, a + m * 2.4, 0.8 + rand() * 1.1, 'YXZ');
        pose.scale.setScalar((0.17 + 0.16 * rand()) * Math.sqrt(size));
        pose.updateMatrix();
        leaves.setMatrixAt(slot, pose.matrix);
        leaves.setColorAt(slot, color.setHSL(hue + 0.04 * rand(), 0.32, 0.37 + 0.26 * t));
      }
    }
  }
  leaves.receiveShadow = stems.receiveShadow = true;
  leaves.castShadow = true;
  scene.add(stems, leaves);
  return {
    height,
    edge,
    pathHeight: (x: number, z: number) =>
      height(x, z) + Math.max(0, lift - 0.024 * T.MathUtils.smoothstep(Math.abs(x - center(z)) / width(z), 0.62, 1)),
  };
}
