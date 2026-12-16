import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { seededRandom } from './helpers';
import { leafGeometry, type Point } from './modeling';
import { createSurface, fbm2D } from './textures';

/** Closed, tapered branch; the same curve drives offshoot placement. */
export function branchGeometry(points: Point[], radius: number, tip = radius * 0.18, segments = 32) {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const geometry = new THREE.TubeGeometry(curve, segments, radius, radius > .05 ? 24 : radius > .01 ? 14 : 8, false);
  const positions = geometry.attributes.position;
  const center = new THREE.Vector3();
  for (let i = 0; i < positions.count; i++) {
    const t = geometry.attributes.uv.getX(i);
    if (i % (geometry.parameters.radialSegments + 1) === 0) curve.getPointAt(t, center);
    const ratio = THREE.MathUtils.lerp(1, tip / radius, t);
    positions.setXYZ(i, center.x + (positions.getX(i) - center.x) * ratio,
      center.y + (positions.getY(i) - center.y) * ratio, center.z + (positions.getZ(i) - center.z) * ratio);
  }
  geometry.computeVertexNormals();
  return geometry;
}

// One folded, radially spreading tuft, shared by all perch instances.
export function mossTuft() {
  const positions: number[] = [], indices: number[] = [], colors: number[] = [], uv: number[] = [];
  for (let i = 0; i < 9; i++) {
    const angle = i * 2.399963, radius = Math.sqrt((i + 1) / 9);
    const c = Math.cos(angle), s = Math.sin(angle), height = 1.5 - .9 * radius;
    const base = positions.length / 3;
    for (const [side, reach, rise] of [[0, 0, -.35], [-.22, .57, .46], [0, .45, .56],
      [.22, .57, .46], [0, 1, 1]]) {
      const r = radius * reach;
      positions.push(c * r - s * side, height * rise, s * r + c * side);
      const light = .55 + rise * .45;
      colors.push(light, light, light * .78);
      uv.push(side * 2 + .5, reach);
    }
    for (const j of [0, 2, 1, 0, 3, 2, 1, 2, 4, 2, 3, 4]) indices.push(base + j);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

export function barkMaterial(seed = 52) {
  const surface = createSurface({ size: 512, repeat: [2, 3], normalStrength: 2.8,
    height: (u, v) => fbm2D(u, v, 32, 4, seed) * 0.65
      + fbm2D(u, v, 90, 12, seed + 1) * 0.16 + Math.sin(2*Math.PI*u*18 + Math.sin(6*Math.PI*v)) * 0.12,
    color: (u, v, h) => {
      const patch = fbm2D(u, v, 9, 18, seed + 5);
      const lichen = THREE.MathUtils.smoothstep(patch + .14 * (h - .5), .53, .78);
      return [.20 + h * .20 + lichen * .13, .17 + h * .18 + lichen * .19, .12 + h * .16 + lichen * .12];
    }, roughness: (_u, _v, h) => 0.76 + h * 0.2,
  });
  return new THREE.MeshStandardMaterial({ ...surface, roughness: 0.92, normalScale: new THREE.Vector2(0.6, 0.6) });
}

export function foliageMaterial() {
  const surface = createSurface({ size: 384, normalStrength: 2.25,
    height: (u, v) => {
      const midrib = Math.exp(-(((u - 0.5) * 85) ** 2));
      const side = Math.abs(u-.5);
      const phase = v*10 - side*(3.6-2*side) + .16*Math.sin(19*v);
      const veins = Math.max(0,Math.cos(phase*Math.PI*2))**18 * (1-side);
      return 0.3 + midrib * 0.35 + veins * 0.10 + fbm2D(u, v, 25, 25, 33) * 0.12;
    }, color: (u, _v, h) => {
      const edge = Math.abs(u - 0.5) * 0.15;
      return [0.38 + h * 0.14 - edge, 0.51 + h * 0.22, 0.22 + h * 0.10];
    }, roughness: () => 0.66,
  });
  return new THREE.MeshPhysicalMaterial({ ...surface, color: '#e7e8c3', roughness: 0.65,
    sheen: 0.35, sheenColor: new THREE.Color('#b8d96d'), sheenRoughness: 0.8,
    side: THREE.DoubleSide, normalScale: new THREE.Vector2(0.25, 0.25) });
}

/** A folded petal with a shallow notch between the two rounded lobes. */
export function petalGeometry(close = true) {
  const positions: number[] = [], colors: number[] = [], uvs: number[] = [], indices: number[] = [];
  const rows = close ? 4 : 3, cols = close ? 4 : 2;
  const color = new THREE.Color(), rose = new THREE.Color('#ea7a93');
  for (let r = 0; r <= rows; r++) {
    const t = r / rows;
    const width = .43 * Math.pow(Math.sin(Math.PI * (.07 + t * .81)), .75);
    for (let c = 0; c <= cols; c++) {
      const u = c / cols * 2 - 1;
      const x = u * width;
      const y = .06 + .94 * t - t ** 5 * (.11 * u * u + (u === 0 ? .085 : 0));
      const z = .075 + .08 * t * t + .08 * u * u + .025 * u * t + .022 * Math.cos(3.14 * u) * (1-t);
      positions.push(x,y,z);
      color.set('#fff8f5').lerp(rose, .78 * (1-t) ** 2 + .06 * u * u);
      colors.push(color.r,color.g,color.b);
      uvs.push(c/cols,t);
      if (r < rows && c < cols) {
        const i = r * (cols+1)+c;
        indices.push(i,i+1,i+cols+1, i+1,i+cols+2,i+cols+1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uvs,2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

export function blossomGeometry(petalCount = 5, close = false) {
  const geometries: THREE.BufferGeometry[] = [];
  const petal = petalGeometry(close);
  for (let i = 0; i < petalCount; i++) {
    geometries.push(petal.clone().rotateX(.06 * Math.sin(i*2.4)).rotateZ(i / petalCount * Math.PI * 2));
  }
  petal.dispose();
  const center = new THREE.SphereGeometry(0.14, close ? 8 : 6, 3);
  const centerColors: number[] = [];
  const color = new THREE.Color('#e5bd62');
  for (let i = 0; i < center.attributes.position.count; i++) centerColors.push(color.r, color.g, color.b);
  center.setAttribute('color', new THREE.Float32BufferAttribute(centerColors, 3));
  center.translate(0, 0, 0.08);
  geometries.push(center);
  const merged = mergeGeometries(geometries, false)!;
  geometries.forEach((g) => g.dispose());
  return merged;
}

/** Sakura boughs spread over the path. Petals and leaves remain actual 3D surfaces. */
export function cherryTree(seed: number, height: number, bark: THREE.Material) {
  const group = new THREE.Group();
  const rand = seededRandom(seed);
  const branchGeometries: THREE.BufferGeometry[] = [];
  const blossoms: THREE.Vector3[] = [];
  branchGeometries.push(branchGeometry([[0, 0, 0], [0.12, height * 0.4, 0], [-0.08, height * 0.72, 0.08], [0, height, 0]], 0.12, 0.025));
  for (let i = 0; i < 18; i++) {
    const angle = i * 2.4;
    const root = new THREE.Vector3(0, height * (0.47 + rand() * 0.37), 0);
    const end = root.clone().add(new THREE.Vector3(Math.cos(angle) * height * (0.25 + rand() * 0.3), height * (0.1 + rand() * 0.17), Math.sin(angle) * height * 0.45));
    const middle = root.clone().lerp(end, 0.6).add(new THREE.Vector3(0, 0.12, 0));
    branchGeometries.push(branchGeometry([root.toArray(), middle.toArray(), end.toArray()], 0.035, 0.004, 20));
    for (let j = 0; j < 4; j++) {
      const start = middle.clone().lerp(end, rand());
      const tip = start.clone().add(new THREE.Vector3((rand() - 0.5) * 0.8, 0.1 + rand() * 0.4, (rand() - 0.5) * 0.7));
      branchGeometries.push(branchGeometry([start.toArray(), tip.toArray()], 0.006, 0.001, 8));
      for (let k = 0; k < 18; k++) blossoms.push(start.clone().lerp(tip, rand()).add(new THREE.Vector3((rand() - 0.5) * 0.14, (rand() - 0.5) * 0.14, (rand() - 0.5) * 0.14)));
    }
  }
  const wood = mergeGeometries(branchGeometries, false)!;
  branchGeometries.forEach((g) => g.dispose());
  const trunk = new THREE.Mesh(wood, bark);
  trunk.castShadow = trunk.receiveShadow = true;
  group.add(trunk);
  const material = new THREE.MeshPhysicalMaterial({ color: '#ffffff', vertexColors: true,
    roughness: 0.62, sheen: 0.45, sheenColor: new THREE.Color('#ffc8d5'), side: THREE.DoubleSide });
  const flowers = new THREE.InstancedMesh(blossomGeometry(), material, blossoms.length);
  const transform = new THREE.Object3D();
  for (let i = 0; i < blossoms.length; i++) {
    transform.position.copy(blossoms[i]);
    transform.rotation.set(rand() * 6.28, rand() * 6.28, rand() * 6.28);
    transform.scale.setScalar(0.024 + rand() * 0.018);
    transform.updateMatrix();
    flowers.setMatrixAt(i, transform.matrix);
  }
  flowers.castShadow = flowers.receiveShadow = true;
  group.add(flowers);
  return group;
}

/** Near-field leaves and flowers on a branch, with repeatable placement. */
export function leafSpray(points: Point[], seed: number, material: THREE.Material, count = 60, size = 0.12) {
  const rand = seededRandom(seed);
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  const leaves = new THREE.InstancedMesh(leafGeometry(count <= 80 ? 16 : 6), material, count);
  const transform = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    curve.getPointAt((i + rand())/count, transform.position);
    transform.rotation.set(.22 + rand() * 1.2, i*2.4+rand()*.45, (i % 2 ? -1 : 1) * (0.5 + rand()));
    transform.scale.setScalar(size * (0.65 + rand() * 0.7));
    transform.updateMatrix();
    leaves.setMatrixAt(i, transform.matrix);
  }
  leaves.castShadow = leaves.receiveShadow = true;
  return leaves;
}

/** Batched meadow blades, with open ground along the winding footpath. */
export function meadow(height: (x: number, z: number) => number, seed: number, bounds: [number, number, number, number], count: number, distanceToPathEdge: (x: number, z: number) => number) {
  const rand = seededRandom(seed);
  const blade = new THREE.PlaneGeometry(1, 1, 1, 3);
  const positions = blade.attributes.position;
  for (let i = 0; i < positions.count; i++) {
    const t = positions.getY(i) + 0.5;
    positions.setXYZ(i, positions.getX(i) * (1 - t * 0.96), t, t * t * 0.22);
  }
  blade.computeVertexNormals();
  const tint = new Float32Array(positions.count*3);
  for(let i=0;i<positions.count;i++) {
    const t=positions.getY(i);
    tint.set([.32+.8*t,.39+.68*t,.29+.56*t],3*i);
  }
  blade.setAttribute('color',new THREE.BufferAttribute(tint,3));
  const material = new THREE.MeshStandardMaterial({ color: '#ffffff', side: THREE.DoubleSide, roughness: 0.9, vertexColors:true });
  const blades = new THREE.InstancedMesh(blade, material, count);
  const transform = new THREE.Object3D(), color = new THREE.Color();
  let planted = 0, rootX = 0, rootZ = 0;
  for (let i = 0; i < count; i++) {
    if (i%5 === 0) {
      rootX=THREE.MathUtils.lerp(bounds[0],bounds[1],rand());
      rootZ=THREE.MathUtils.lerp(bounds[2],bounds[3],rand());
    }
    const x=rootX+(rand()-.5)*.12, z=rootZ+(rand()-.5)*.12;
    const verge = THREE.MathUtils.smoothstep(distanceToPathEdge(x, z), -0.04, 0.32);
    if (verge === 0) continue;
    transform.position.set(x, height(x, z)-.012, z);
    transform.rotation.set((rand() - 0.5) * 0.15, rand() * 6.28, (rand() - 0.5) * 1.1);
    const length = (0.065 + rand() * 0.16) * (0.2 + 0.8 * verge);
    transform.scale.set(0.007 + rand() * 0.014, length, length);
    transform.updateMatrix();
    blades.setMatrixAt(planted, transform.matrix);
    const dry = fbm2D(rootX/30,rootZ/30,11,9,seed,2);
    color.setHSL(.29-.19*dry+.025*rand(),.29+rand()*.22,.085+dry*.12+rand()*.06);
    blades.setColorAt(planted++, color);
  }
  blades.count = planted;
  blades.userData.previewDensity = .5;
  blades.receiveShadow = true;
  return blades;
}
