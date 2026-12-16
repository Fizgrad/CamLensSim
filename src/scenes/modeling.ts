import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { SurfaceTextures } from './textures';

export type Point = [number, number, number];

/** Small modelling vocabulary shared by the photographic sets. Units are metres. */
export function createModeling(parent: THREE.Object3D) {
  const mesh = (geometry: THREE.BufferGeometry, material: THREE.Material, position: Point = [0, 0, 0]) => {
    const object = new THREE.Mesh(geometry, material);
    object.position.set(...position);
    object.castShadow = true;
    object.receiveShadow = true;
    parent.add(object);
    return object;
  };
  const ellipsoid = (material: THREE.Material, position: Point, scale: Point, detail = 40) => {
    const object = mesh(new THREE.SphereGeometry(1, detail, Math.round(detail * 0.7)), material, position);
    object.scale.set(...scale);
    return object;
  };
  const tube = (material: THREE.Material, points: Point[], radius: number, segments = 32) =>
    mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p))), segments, radius, radius > .025 ? 24 : radius > .004 ? 12 : 8, false), material);
  const box = (material: THREE.Material, position: Point, size: Point, bevel = 0.01) =>
    mesh(new RoundedBoxGeometry(...size, bevel < .001 ? 1 : 3, bevel), material, position);
  return { mesh, ellipsoid, tube, box };
}

/** Subdivide the meridian by chord error in metres. Check the quarters too:
 * the midpoint alone can sit on the chord at a change of curvature. */
export function ceramicGeometry(profile: Array<[number, number]>, segments = 128, tolerance = .00012) {
  const curve = new THREE.CatmullRomCurve3(profile.map(([r, y]) => new THREE.Vector3(r, y, 0)));
  const points = [curve.getPoint(0)], times = [0], lengths = [0];
  const chord = new THREE.Line3(), sample = new THREE.Vector3(), nearest = new THREE.Vector3();
  function refine(start: number, end: number, depth: number) {
    const a = points[points.length - 1], b = curve.getPoint(end);
    chord.set(a, b);
    for (const f of [.25, .5, .75]) {
      curve.getPoint(start + f * (end - start), sample);
      chord.closestPointToPoint(sample, true, nearest);
      if (depth < 8 && nearest.distanceToSquared(sample) > tolerance * tolerance) {
        const mid = (start + end) / 2;
        refine(start, mid, depth + 1);
        refine(mid, end, depth + 1);
        return;
      }
    }
    b.x = Math.max(0, b.x);
    points.push(b);
    lengths.push(lengths[lengths.length - 1] + a.distanceTo(b));
    times.push(end);
  }
  const spans = profile.length - 1;
  for (let i = 0; i < spans; i++) refine(i / spans, (i + 1) / spans, 0);

  const geometry = new THREE.LatheGeometry(points.map(p => new THREE.Vector2(p.x, p.y)), segments);
  const { uv, normal } = geometry.attributes;
  // The glaze maps wrap twice horizontally. Match that scale along the wall.
  const rows = points.length, tileHeight = Math.PI * Math.max(...points.map(p => p.x));
  const tangents = times.map(t => curve.getTangent(t));
  const indices: number[] = [];
  for (let i = 0; i <= segments; i++) {
    const phi = i * 2 * Math.PI / segments;
    for (let j = 0; j < rows; j++) {
      const k = i * rows + j, tangent = tangents[j];
      uv.setY(k, lengths[j] / tileHeight);
      // A pole has one normal for all UV copies. Omit collapsed triangles.
      if (points[j].x < 1e-8) normal.setXYZ(k, 0, -Math.sign(tangent.x), 0);
      else normal.setXYZ(k, tangent.y * Math.sin(phi), -tangent.x, tangent.y * Math.cos(phi));
      if (i === segments || j === rows - 1) continue;
      if (points[j].x >= 1e-8) indices.push(k, k + rows, k + 1);
      if (points[j+1].x >= 1e-8) indices.push(k + rows + 1, k + 1, k + rows);
    }
  }
  geometry.setIndex(indices);
  return geometry;
}

export function surfaceMaterial(surface: SurfaceTextures, color: string, roughness = 0.85) {
  return new THREE.MeshStandardMaterial({
    ...surface, color, roughness, normalScale: new THREE.Vector2(0.18, 0.18),
  });
}

/** Release shared and instanced resources once, including material-owned maps. */
export function disposeScene(scene: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  scene.traverse((object) => {
    if (object instanceof THREE.Mesh) {
      if (object instanceof THREE.SkinnedMesh) object.skeleton.dispose();
      geometries.add(object.geometry);
      const list = Array.isArray(object.material) ? object.material : [object.material];
      list.forEach((material) => materials.add(material));
      if (object instanceof THREE.InstancedMesh) object.dispose();
    }
    if (object instanceof THREE.Light && 'shadow' in object) {
      (object as THREE.DirectionalLight).shadow?.dispose();
    }
  });
  materials.forEach((material) => {
    Object.values(material).forEach((value: unknown) => {
      if (value instanceof THREE.Texture) textures.add(value);
    });
    material.dispose();
  });
  geometries.forEach((geometry) => geometry.dispose());
  textures.forEach((texture) => texture.dispose());
  scene.clear();
}

/** A cupped leaf with a centre ridge, tapered tip and real silhouette. */
export function leafGeometry(rows = 6): THREE.BufferGeometry {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  for (let i = 0; i <= rows; i++) {
    const t = .5 - .5 * Math.cos(Math.PI * i / rows);
    const width = Math.sin(Math.PI * t) ** .75 * (.34 - .12 * t);
    for (let j = 0; j < 3; j++) {
      if ((i === 0 || i === rows) && j !== 1) continue;
      const tooth = rows > 8 ? .045 * (i % 2 ? 1 : -1) : 0;
      const x = (j - 1) * width * (1 + tooth);
      positions.push(x + .04 * t * t, t, .12 * t * t + .32 * x * (t - .5)
        + (j === 1 ? .045 * Math.sin(Math.PI * t) : 0));
      uvs.push(j / 2, t);
    }
    if (i < rows) for (let j = 0; j < 2; j++) {
      const a = i * 3 + j - 2;
      // A single vertex at each tip avoids collapsed faces in every instance.
      if (i === 0) indices.push(0, j + 2, j + 1);
      else if (i === rows - 1) indices.push(a, a + 1, rows * 3 - 2);
      else indices.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
