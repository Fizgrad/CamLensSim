import * as THREE from 'three';
import { createModeling } from './modeling';
import { createSurface, fbm2D } from './textures';
import { seededRandom } from './helpers';
import { organicGeometry } from './organicGeometry';

const BODY_ROWS = 144;
const BODY_SIDES = 88;

/** Continuous body-and-head loft. The neck narrows just enough to read as a
 * robin's round head, while the breast stays full and the rump tapers to the tail. */
function robinGeometry() {
  const profile: Array<[number, number, number, number]> = [
    [-0.150, 0.016, 0.022, -0.062], [-0.128, 0.040, 0.052, -0.055],
    [-0.100, 0.062, 0.078, -0.042], [-0.070, 0.078, 0.096, -0.028],
    [-0.035, 0.103, 0.121, -0.012], [0.000, 0.105, 0.124, 0.000],
    [0.035, 0.098, 0.120, 0.010], [0.070, 0.090, 0.109, 0.020],
    [0.100, 0.078, 0.094, 0.030], [0.125, 0.071, 0.081, 0.040],
    [0.145, 0.062, 0.067, 0.048], [0.163, 0.058, 0.063, 0.052],
    [0.182, 0.058, 0.063, 0.054], [0.200, 0.053, 0.057, 0.052],
    [0.214, 0.037, 0.041, 0.047], [0.222, 0.006, 0.008, 0.042],
  ];
  const rx = new THREE.SplineCurve(profile.map(([y, x]) => new THREE.Vector2(y, x)));
  const rz = new THREE.SplineCurve(profile.map(([y, _x, z]) => new THREE.Vector2(y, z)));
  const center = new THREE.SplineCurve(profile.map(([y, _x, _z, zc]) => new THREE.Vector2(y, zc)));
  const positions: number[] = [], colors: number[] = [], uv: number[] = [], indices: number[] = [];
  const color = new THREE.Color();
  const brown = new THREE.Color('#6d684d'), buff = new THREE.Color('#d6cdb6');
  const rust = new THREE.Color('#d97328'), gold = new THREE.Color('#c3a377');
  const cream = new THREE.Color('#eae5d5'), gray = new THREE.Color('#74787a');
  const flank = new THREE.Color('#a08f74');

  for (let row = 0; row <= BODY_ROWS; row++) {
    const t = row / BODY_ROWS, p = rx.getPoint(t), depth = Math.max(0.001, rz.getPoint(t).y), zc = center.getPoint(t).y;
    for (let j = 0; j <= BODY_SIDES; j++) {
      const a = j / BODY_SIDES * Math.PI * 2, front = Math.sin(a), side = Math.cos(a);
      const x = side * Math.max(0.001, p.y), z = zc + front * depth;
      positions.push(x, p.x, z);

      // Grey-brown crown and back, warm buff flanks, cream belly and the red bib.
      const back = Math.max(0, -front);
      const belly = THREE.MathUtils.smoothstep(front, -0.35, 0.25)
        * (1 - THREE.MathUtils.smoothstep(p.x, -0.08, 0.10));
      const bib = Math.max(
        THREE.MathUtils.smoothstep(front, -0.18, 0.42)
          * (1 - THREE.MathUtils.smoothstep(p.x, 0.145, 0.195))
          * THREE.MathUtils.smoothstep(p.x, -0.07, 0.05),
        THREE.MathUtils.smoothstep(front, -0.25, 0.30)
          * THREE.MathUtils.smoothstep(p.x, 0.115, 0.165)
          * (1 - THREE.MathUtils.smoothstep(p.x, 0.205, 0.225)) * 0.92,
      );
      const mottle = fbm2D(j / BODY_SIDES, t, 26, 34, 407, 3) - 0.5;
      const bibEdge = -0.028 + Math.sin(a * 5.0 + 1.2) * 0.022 + mottle * 0.07 - Math.max(0, front) * 0.018;
      const bibSoft = THREE.MathUtils.smoothstep(p.x, bibEdge - 0.06, bibEdge + 0.06);
      color.copy(brown).lerp(gray, back * 0.35 + THREE.MathUtils.smoothstep(p.x, 0.12, 0.20) * 0.3)
        .lerp(flank, (1 - Math.abs(front)) * 0.42)
        .lerp(buff, belly * 0.55)
        .lerp(gold, bib * 0.35)
        .lerp(rust, bib * bibSoft)
        .lerp(cream, belly * (1 - bib) * 0.75);
      color.multiplyScalar(0.97 + mottle * 0.24);
      colors.push(color.r, color.g, color.b);
      uv.push(j / BODY_SIDES, t);
      if (row < BODY_ROWS && j < BODY_SIDES) {
        const v = row * (BODY_SIDES + 1) + j;
        indices.push(v, v + BODY_SIDES + 1, v + 1, v + 1, v + BODY_SIDES + 1, v + BODY_SIDES + 2);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  // Smooth the wrap seam so the belly gradient does not show a hard line.
  const normals = geometry.attributes.normal;
  const seam = new THREE.Vector3(), other = new THREE.Vector3();
  for (let row = 0; row <= BODY_ROWS; row++) {
    const a = row * (BODY_SIDES + 1), b = a + BODY_SIDES;
    seam.fromBufferAttribute(normals, a).add(other.fromBufferAttribute(normals, b)).normalize();
    normals.setXYZ(a, seam.x, seam.y, seam.z); normals.setXYZ(b, seam.x, seam.y, seam.z);
  }
  return geometry;
}

/** Rounded pennaceous feather with a curved rachis, asymmetric vanes and a soft tip. */
function featherGeometry() {
  const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
  const rows = 16, cols = 7;
  for (let r = 0; r <= rows; r++) {
    const t = r / rows;
    const width = 0.5 * Math.pow(Math.sin(Math.PI * (0.01 + t * 0.99)), 0.62) * (1 - 0.24 * t);
    for (let c = 0; c <= cols; c++) {
      const u = c / cols, x = u * 2 - 1;
      const vane = x < 0 ? 0.86 : 1.0;
      const rachis = Math.exp(-((x * 9) ** 2)) * 0.05 * (1 - 0.4 * t);
      const cup = (1 - x * x) * 0.07 * Math.sin(Math.PI * t) + t * t * 0.03;
      positions.push(x * width * vane, t, cup + rachis);
      uvs.push(u, t);
      if (r < rows && c < cols) {
        const i = r * (cols + 1) + c;
        indices.push(i, i + 1, i + cols + 1, i + 1, i + cols + 2, i + cols + 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** A sparse layer of contour feathers that breaks the silhouette without hiding
 * the loft. They follow the sampled body surface, so no tips float. */
function contourPlumage(body: THREE.BufferGeometry, random: () => number) {
  const source = body.attributes.position, normals = body.attributes.normal, colors = body.attributes.color;
  const positions: number[] = [], uv: number[] = [], tints: number[] = [], surfaceNormals: number[] = [], indices: number[] = [];
  const point = new THREE.Vector3(), normal = new THREE.Vector3(), color = new THREE.Color();
  const sample = (attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, row: number, column: number, out: THREE.Vector3 | THREE.Color) => {
    const r = THREE.MathUtils.clamp(row, 1, BODY_ROWS - 1), c = ((column % BODY_SIDES) + BODY_SIDES) % BODY_SIDES;
    const r0 = Math.floor(r), c0 = Math.floor(c), fr = r - r0, fc = c - c0;
    const ids = [r0 * (BODY_SIDES + 1) + c0, r0 * (BODY_SIDES + 1) + c0 + 1,
      (r0 + 1) * (BODY_SIDES + 1) + c0, (r0 + 1) * (BODY_SIDES + 1) + c0 + 1];
    const weights = [(1 - fr) * (1 - fc), (1 - fr) * fc, fr * (1 - fc), fr * fc];
    const components = [0, 0, 0];
    for (let i = 0; i < 4; i++) {
      components[0] += attribute.getX(ids[i]) * weights[i];
      components[1] += attribute.getY(ids[i]) * weights[i];
      components[2] += attribute.getZ(ids[i]) * weights[i];
    }
    if (out instanceof THREE.Color) out.setRGB(...components as [number, number, number]);
    else out.set(...components as [number, number, number]);
  };
  const rows = 4, cols = 4;
  for (let r = 8; r < BODY_ROWS - 8; r += 2.4) for (let c = 0; c < BODY_SIDES; c += 1.9) {
    const rootR = r + random() * 1.6, rootC = c + random() * 1.2;
    sample(source, rootR, rootC, point);
    // Keep the bill and the eyes clear.
    if (point.y > 0.15 && point.z > 0.085) continue;
    const length = point.y > 0.12 ? 1.8 : 3.4 + random() * 1.6;
    const width = 0.85 + random() * 0.35, base = positions.length / 3;
    const tone = 0.89 + random() * 0.20;
    const sweep = -Math.cos(rootC / BODY_SIDES * 2 * Math.PI) * 1.4 + random() * 0.65 - 0.325;
    for (let i = 0; i <= rows; i++) for (let j = 0; j <= cols; j++) {
      const t = i / rows, x = j / cols * 2 - 1;
      const taper = Math.pow(Math.sin(Math.PI * (0.1 + t * 0.9)), 0.6);
      const row = rootR - t * length, col = rootC + sweep * t + x * width * taper;
      sample(source, row, col, point); sample(normals, row, col, normal); normal.normalize();
      sample(colors, row, col, color); color.multiplyScalar(tone);
      const lift = 0.0002 + t * 0.0011 + (1 - x * x) * Math.sin(Math.PI * t) * 0.00055;
      point.addScaledVector(normal, lift);
      positions.push(point.x, point.y, point.z); uv.push(j / cols, t);
      surfaceNormals.push(normal.x, normal.y, normal.z);
      const edge = 0.88 + Math.abs(x) * 0.06 + 0.13 * t;
      tints.push(color.r * edge, color.g * edge, color.b * edge);
      if (i < rows && j < cols) {
        const a = base + i * (cols + 1) + j;
        indices.push(a, a + 1, a + cols + 1, a + 1, a + cols + 2, a + cols + 1);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(surfaceNormals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(tints, 3));
  geometry.setIndex(indices);
  return geometry;
}

/** Local modelling units are scaled to a small, life-size perched subject. */
export function createRobin() {
  const bird = new THREE.Group();
  bird.name = 'life-size-robin';
  bird.position.set(0, 2.05, 0);
  bird.rotation.y = Math.PI / 2 - 0.38;
  bird.scale.setScalar(0.4);
  const model = createModeling(bird), rand = seededRandom(41629);

  // Soft, overlapping feather shingles rather than reptile-like scales.
  const texture = createSurface({ size: 256, repeat: [1, 1], normalStrength: 0.75,
    height: (u, v) => 0.5
      + Math.sin((v * 13 + Math.sin(u * Math.PI * 2.4) * 0.32) * Math.PI * 2) * 0.11
      + Math.sin(u * Math.PI * 2 * 22) * 0.025
      + fbm2D(u, v, 36, 30, 41, 3) * 0.1,
    color: (u, _v, h) => {
      const barb = 0.96 + Math.sin(u * Math.PI * 2 * 22) * 0.025;
      const tone = (0.9 + h * 0.1) * barb;
      return [tone, tone, tone];
    },
  });
  const plumage = new THREE.MeshPhysicalMaterial({ ...texture, vertexColors: true,
    roughness: 0.88, normalScale: new THREE.Vector2(0.16, 0.16), sheen: 0.55,
    sheenColor: new THREE.Color('#d9c39b'), sheenRoughness: 0.68 });
  const body = robinGeometry();
  model.mesh(body, plumage).name = 'continuous-robin-plumage';

  // Obsidian eye set into a buff orbital ring, with a wet corneal highlight.
  const eye = new THREE.MeshPhysicalMaterial({ color: '#0b0806', roughness: 0.05,
    clearcoat: 1, clearcoatRoughness: 0.02, ior: 1.45 });
  const iris = new THREE.MeshPhysicalMaterial({ color: '#3b2417', roughness: 0.25, clearcoat: 0.6 });
  const rim = new THREE.MeshStandardMaterial({ color: '#a08e6f', roughness: 0.85 });
  const lid = new THREE.MeshStandardMaterial({ color: '#6d684d', roughness: 0.9 });
  const eyeSpark = new THREE.MeshBasicMaterial({ color: '#ffffff' });
  for (const side of [-1, 1]) {
    // The eye looks out sideways, as on a real songbird, not forward like a human eye.
    const eyeGroup = new THREE.Group();
    eyeGroup.position.set(side * 0.0425, 0.1815, 0.092);
    eyeGroup.rotation.y = side * Math.PI / 2;
    bird.add(eyeGroup);
    const eyeModel = createModeling(eyeGroup);
    eyeModel.ellipsoid(rim, [0, 0, 0], [0.0122, 0.0128, 0.0075], 28);
    eyeModel.ellipsoid(eye, [0, 0, 0], [0.0094, 0.0098, 0.0092], 36);
    eyeModel.ellipsoid(iris, [0, 0, 0.0082], [0.0060, 0.0062, 0.0016], 24);
    eyeModel.ellipsoid(eye, [0, 0, 0.0093], [0.0045, 0.0046, 0.0009], 24);
    const spark = new THREE.Mesh(new THREE.SphereGeometry(0.0013, 8, 6), eyeSpark);
    spark.position.set(0.0018, 0.0030, 0.0100);
    eyeGroup.add(spark);
    // A soft upper lid gives the eye a natural, slightly hooded look.
    const eyelid = eyeModel.ellipsoid(lid, [0, 0.0078, 0.0004], [0.0102, 0.0046, 0.0096], 20);
    eyelid.rotation.x = -0.18;
  }

  // Two dark horn mandibles with a fine gape line and a nostril at the base.
  const horn = new THREE.MeshPhysicalMaterial({ color: '#2b2620', roughness: 0.4, clearcoat: 0.3 });
  const upper = organicGeometry([[0, 0.1725, 0.102], [0, 0.1715, 0.122], [0, 0.1685, 0.142], [0, 0.165, 0.158]],
    [[0.0125, 0.009], [0.0092, 0.007], [0.0055, 0.0045], [0.0008, 0.0008]], 28, 16);
  model.mesh(upper, horn).name = 'robin-upper-mandible';
  const lower = organicGeometry([[0, 0.1645, 0.106], [0, 0.163, 0.126], [0, 0.161, 0.145]],
    [[0.0092, 0.005], [0.0066, 0.0038], [0.0012, 0.0012]], 24, 14);
  model.mesh(lower, horn).name = 'robin-lower-mandible';
  const gape = new THREE.MeshStandardMaterial({ color: '#6e5840', roughness: 0.65 });
  for (const side of [-1, 1]) {
    model.tube(gape, [[side * 0.0105, 0.168, 0.110], [side * 0.0068, 0.166, 0.132], [0, 0.1635, 0.154]], 0.0005, 12);
    model.ellipsoid(eye, [side * 0.0046, 0.173, 0.115], [0.0015, 0.0010, 0.0019], 10);
  }

  const vaneSurface = createSurface({ size: 192, repeat: [1, 1], normalStrength: 0.9,
    height: (u, v) => 0.5 + Math.cos((v - Math.abs(u - 0.5) * 0.3) * 210) * 0.08
      + Math.exp(-(((u - 0.5) * 60) ** 2)) * 0.2
      + Math.sin(u * Math.PI * 2 * 30) * 0.02,
    color: (u, _v, h) => {
      const edge = THREE.MathUtils.smoothstep(Math.abs(u - 0.5), 0.3, 0.49);
      const tone = 0.72 + h * 0.18 + edge * 0.18;
      return [tone, tone, tone];
    },
  });
  const vaneMaterial = new THREE.MeshPhysicalMaterial({ ...vaneSurface, color: '#ffffff',
    side: THREE.DoubleSide, roughness: 0.84, normalScale: new THREE.Vector2(0.2, 0.2),
    sheen: 0.5, sheenColor: new THREE.Color('#dcc7a4'), sheenRoughness: 0.7 });
  const feather = featherGeometry();
  const wings = new THREE.InstancedMesh(feather, vaneMaterial, 2 * (10 + 9 + 30));
  wings.name = 'layered-folded-wings';
  const transform = new THREE.Object3D(), color = new THREE.Color();
  // Local +Y follows the vane; local +Z points away from the body.
  const orient = (direction: THREE.Vector3, normal: THREE.Vector3) => {
    const y = direction.clone().normalize();
    const x = new THREE.Vector3().crossVectors(y, normal).normalize();
    const z = new THREE.Vector3().crossVectors(x, y).normalize();
    transform.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(x, y, z));
  };
  let index = 0;
  const put = (position: THREE.Vector3, direction: THREE.Vector3, normal: THREE.Vector3,
    scale: THREE.Vector3, tint: string, tone: number) => {
    transform.position.copy(position);
    orient(direction, normal);
    transform.scale.copy(scale);
    transform.updateMatrix(); wings.setMatrixAt(index, transform.matrix);
    color.set(tint).multiplyScalar(tone);
    wings.setColorAt(index++, color);
  };
  for (const side of [-1, 1]) {
    // A small shoulder patch closes the gap between body and folded wing.
    const mantle = new THREE.MeshStandardMaterial({ ...vaneSurface, color: '#776d54', roughness: 0.94,
      normalScale: new THREE.Vector2(0.3, 0.3) });
    model.ellipsoid(mantle, [side * 0.079, 0.052, 0.006], [0.010, 0.030, 0.042], 24).rotation.z = side * 0.2;
    const outward = new THREE.Vector3(side, 0.15, 0.05);

    // Ten long primaries fan back over the tail; roots sit along the wrist.
    for (let j = 0; j < 10; j++) {
      const t = j / 9;
      const root = new THREE.Vector3(side * (0.104 - 0.006 * t), 0.040 - 0.070 * t, -0.010 - 0.052 * t);
      const direction = new THREE.Vector3(-side * (0.10 + 0.10 * t), -0.42 - 0.34 * t, -1);
      const length = 0.185 - 0.028 * t;
      put(root, direction, outward,
        new THREE.Vector3(0.024, length, 0.0055), j % 3 === 0 ? '#7c6a4c' : '#5f553f', 0.9 + t * 0.12);
    }
    // Nine secondaries form the inner trailing edge.
    for (let j = 0; j < 9; j++) {
      const t = j / 8;
      const root = new THREE.Vector3(side * (0.101 + 0.005 * t), 0.070 - 0.058 * t, 0.010 - 0.040 * t);
      put(root, new THREE.Vector3(-side * 0.06, -0.52 - 0.1 * t, -1), outward,
        new THREE.Vector3(0.022, 0.125 - 0.02 * t, 0.005), '#6a6049', 0.92 + rand() * 0.1);
    }
    // Three shingled rows of coverts across the folded wing.
    for (let row = 0; row < 3; row++) for (let j = 0; j < 10; j++) {
      const t = j / 9;
      const root = new THREE.Vector3(side * (0.106 + row * 0.003 - 0.005 * (1 - t) ** 2), 0.078 - 0.070 * t - row * 0.016,
        0.020 - 0.055 * t + row * 0.010);
      put(root, new THREE.Vector3(-side * (0.035 + row * 0.016), -0.72 + t * 0.22, -1), outward,
        new THREE.Vector3(0.026, 0.066 + row * 0.012, 0.004),
        row === 2 ? '#907c59' : '#756749', 0.85 + rand() * 0.26);
    }
  }
  wings.castShadow = wings.receiveShadow = true;
  bird.add(wings);

  // Twelve rectrices form a soft, slightly drooping fan above the perch.
  const tail = new THREE.InstancedMesh(feather, vaneMaterial, 12);
  tail.name = 'robin-tail-fan';
  for (let i = 0; i < tail.count; i++) {
    const spread = (i - 5.5) / 5.5;
    transform.position.set(spread * 0.034, -0.106 - Math.abs(spread) * 0.004, -0.098 + Math.abs(spread) * 0.006);
    orient(new THREE.Vector3(spread * 0.18, 0.065 - 0.14 * Math.abs(spread), -1), new THREE.Vector3(spread * 0.65, 1, 0));
    transform.scale.set(0.036, 0.19 - Math.abs(spread) * 0.012, 0.006);
    transform.updateMatrix(); tail.setMatrixAt(i, transform.matrix);
    color.set(i % 2 ? '#3f3526' : '#332b1f').multiplyScalar(0.92 + rand() * 0.1);
    tail.setColorAt(i, color);
  }
  tail.castShadow = tail.receiveShadow = true;
  bird.add(tail);

  const downMaterial = new THREE.MeshPhysicalMaterial({ ...texture, normalMap: vaneSurface.normalMap,
    vertexColors: true, roughness: 0.94,
    normalScale: new THREE.Vector2(0.14, 0.14), sheen: 0.4,
    sheenColor: new THREE.Color('#d8be94'), sheenRoughness: 0.9, side: THREE.DoubleSide });
  const down = model.mesh(contourPlumage(body, rand), downMaterial);
  down.name = 'surface-following-down';
  down.castShadow = false;

  // Scaled tarsi and four toes per foot curl around the perch.
  const scutes = createSurface({ size: 128, repeat: [2, 6], normalStrength: 0.9,
    height: (u, v) => 0.5 + Math.sin(v * Math.PI * 38 + Math.sin(u * Math.PI * 8) * 0.5) * 0.2
      + fbm2D(u, v, 30, 40, 611, 2) * 0.1,
    color: (_u, _v, h) => [0.78 + h * 0.14, 0.72 + h * 0.13, 0.66 + h * 0.12],
  });
  const leg = new THREE.MeshPhysicalMaterial({ ...scutes, color: '#8a6250', roughness: 0.74,
    normalScale: new THREE.Vector2(0.22, 0.22), clearcoat: 0.12 });
  const claw = new THREE.MeshPhysicalMaterial({ color: '#2f2822', roughness: 0.4, clearcoat: 0.3 });
  const toe = (points: [number, number, number][], radius: number, material: THREE.Material, sharp = false) =>
    model.mesh(organicGeometry(points, points.map((_, i) => {
      const r = radius * (1 - i / (points.length - 1) * (sharp ? 0.98 : 0.32));
      return [r, r];
    }), 18, 10), material);
  for (const side of [-1, 1]) {
    const x = side * 0.036;
    toe([[x, -0.096, 0.014], [x, -0.128, 0.022], [x, -0.148, 0.028]], 0.0042, leg);
    for (const digit of [-1, 0, 1]) {
      const tipX = x + digit * 0.020;
      toe([[x, -0.148, 0.032], [x + digit * 0.012, -0.153, 0.058],
        [tipX, -0.159, 0.076]], 0.0032, leg);
      toe([[tipX, -0.158, 0.076], [tipX + digit * 0.002, -0.165, 0.072],
        [tipX + digit * 0.003, -0.168, 0.063]], 0.0017, claw, true);
    }
    toe([[x, -0.146, 0.020], [x + side * 0.008, -0.156, -0.010], [x, -0.166, -0.014]], 0.0032, leg);
    toe([[x, -0.165, -0.014], [x, -0.173, -0.006], [x, -0.174, 0.004]], 0.0017, claw, true);
  }
  return bird;
}
