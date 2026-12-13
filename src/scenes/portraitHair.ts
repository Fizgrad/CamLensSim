import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { organicGeometry } from './organicGeometry';
import { createSurface, fbm2D } from './textures';
import type { Point } from './modeling';
import { seededRandom } from './helpers';

/** Layered, side-parted hair with solid locks and fine directional fibre detail. */
export function addPortraitHair(head: THREE.Group, headGeometry: THREE.BufferGeometry) {
  // U runs across a lock, V from root to tip. Keep the fibre pattern broad
  // enough to survive mip filtering at portrait distance.
  const surface = createSurface({ size: 512, normalStrength: 1.1,
    height: (u, v) => {
      const flow = u + 0.009 * Math.sin(v * 2 * Math.PI + 0.8 * Math.cos(6 * Math.PI * u));
      return fbm2D(flow, v, 86, 3, 23, 3) * 0.72 + fbm2D(flow, v, 24, 2, 77, 2) * 0.28;
    },
    color: (_u, _v, h) => {
      const tone = 0.49 + h * 0.5;
      return [tone, tone * 0.965, tone * 0.93];
    },
    roughness: (_u, _v, h) => 0.94 - h * 0.24,
  });
  const material = new THREE.MeshPhysicalMaterial({ ...surface, vertexColors: true, roughness: 0.49,
    normalScale: new THREE.Vector2(0.32, 0.08), anisotropy: 0.76, specularIntensity: 0.62,
    anisotropyRotation: Math.PI / 2, sheen: 0.36, sheenColor: new THREE.Color('#a18b80'), sheenRoughness: 0.55 });
  const cap = headGeometry.clone(), p = cap.attributes.position, n = cap.attributes.normal;
  cap.deleteAttribute('color');
  const indices: number[] = [];
  for (let i = 0; i < cap.index!.count; i += 3) {
    const ids = [cap.index!.getX(i), cap.index!.getX(i + 1), cap.index!.getX(i + 2)];
    if (ids.every(id => p.getY(id) > -0.046 + 0.157 * THREE.MathUtils.clamp(p.getZ(id) / 0.075, 0, 1))) indices.push(...ids);
  }
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + n.getX(i) * 0.0025,
    p.getY(i) + n.getY(i) * 0.0025, p.getZ(i) + n.getZ(i) * 0.0025);
  cap.setIndex(indices); cap.computeVertexNormals();
  const capMaterial = material.clone();
  capMaterial.vertexColors = false;
  capMaterial.color.set('#302626');
  const scalp = new THREE.Mesh(cap, capMaterial); scalp.name = 'natural-hairline-cap';
  scalp.castShadow = scalp.receiveShadow = true; head.add(scalp);

  const random = seededRandom(5127);
  const detail = seededRandom(25381);
  const fibres: THREE.BufferGeometry[] = [];
  // Tapered wisps are batched separately, with their own melanin variation.
  const wisp = (points: Point[], radius: number, tone: number) => {
    const radii = points.map((_, i): [number, number] => {
      const r = radius * (1 - 0.95 * (i / (points.length - 1)) ** 2);
      return [r, r];
    });
    const geometry = organicGeometry(points, radii, 22, 4);
    const color = new THREE.Color('#483532').multiplyScalar(tone);
    const colors = new Float32Array(geometry.attributes.position.count * 3);
    for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    fibres.push(geometry);
  };
  const locks: THREE.BufferGeometry[] = [];
  const lock = (points: Point[], width: number, thickness: number, rows = 36, tone = 1) => {
    const radii = points.map((_, i): [number, number] => {
      const t = i / (points.length - 1);
      const taper = i === 0 ? 0.15 : (0.88 + Math.sin(t * Math.PI) * 0.15)
        * (1 - 0.986 * THREE.MathUtils.smoothstep(t, 0.55, 1));
      return [width * taper, thickness * taper];
    });
    const sides = 10;
    const geometry = organicGeometry(points, radii, rows, sides);
    // Follow the actual outer surface, including bends at the shoulders.
    // Add a small varying separation so individual fibres catch the rim light.
    if (width > 0.003) {
      for (let j = 0; j < 2; j++) {
        const col = Math.floor(detail() * sides);
        const strand: Point[] = [];
        const pos = geometry.attributes.position, normals = geometry.attributes.normal;
        const bow = 0.001 + detail() ** 3 * 0.011;
        for (let k = 0; k <= 8; k++) {
          const index = Math.round(k * rows / 8) * (sides + 1) + col;
          const point = new THREE.Vector3().fromBufferAttribute(pos, index);
          point.addScaledVector(new THREE.Vector3().fromBufferAttribute(normals, index),
            bow * Math.sin(Math.PI * k / 8) ** 2);
          strand.push(point.toArray());
        }
        wisp(strand, 0.000095 + detail() * 0.000125, 0.45 + detail() * 1.35);
      }
    }
    // Per-lock colour variation and a soft cylindrical sheen keep the mass from
    // reading as a single black shell.
    const uv = geometry.attributes.uv, colors = new Float32Array(geometry.attributes.position.count * 3);
    for (let i = 0; i < geometry.attributes.position.count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      const shade = tone * (0.86 + 0.14 * Math.cos((u - 0.5) * Math.PI * 2)) * (0.72 + 0.44 * v);
      colors[i * 3] = 0.031 * shade;
      colors[i * 3 + 1] = 0.022 * shade;
      colors[i * 3 + 2] = 0.020 * shade;
    }
    geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    locks.push(geometry);
  };

  // Three overlapping shells wrap the skull and fall past the shoulders. Lengths
  // and lateral sway vary, so the hem is a soft, broken line instead of a curtain.
  const shell = (count: number, width: number, thickness: number, lengthBase: number, lengthSpread: number,
    offset: number, radius: number) => {
    for (let i = 0; i < count; i++) {
      const t = i / (count - 1), a = -0.10 + t * (Math.PI + 0.20);
      const c = Math.cos(a), s = Math.sin(a), edge = Math.abs(c) ** 6;
      const length = lengthBase + (random() - 0.5) * lengthSpread + 0.035 * (1 - edge);
      const sway = Math.sin(i * 0.74 + offset) * 0.013;
      const bend = 0.004 + random() * 0.008;
      lock([
        [c * 0.041, 0.117 - s * 0.009, -0.009 - s * 0.039],
        [c * 0.076, 0.071, -0.012 - s * 0.071],
        [c * (0.087 + offset * 0.01), -0.017, -0.012 - s * 0.080],
        [c * (0.100 + edge * 0.014 + offset), -0.121, -0.020 - s * 0.091 + edge * 0.048],
        [c * (radius + edge * 0.014 + offset + (random() - 0.5) * 0.012) + sway, -length * 0.55, -0.040 - s * 0.063 + edge * 0.065],
        [c * (radius - 0.006 + (random() - 0.5) * 0.010) - sway, -length * 0.78, -0.037 - s * 0.056 + edge * 0.068 + bend],
        [c * (radius - 0.014) + sway * 0.5, -length, -0.028 - s * 0.059 + edge * 0.066 + bend * 1.5],
      ], width, thickness, 48, 0.9 + random() * 0.35);
    }
  };
  shell(30, 0.0130, 0.0054, 0.40, 0.09, 0.004, 0.128);
  shell(34, 0.0115, 0.0044, 0.46, 0.12, -0.004, 0.134);
  shell(20, 0.0080, 0.0030, 0.36, 0.16, 0.010, 0.138);

  // Sweep the near side behind the shoulder. On the far side the tips fall
  // forward in a loose S curve. Counter the head tilt as gravity takes over.
  for (const side of [-1, 1]) for (let i = 0; i < 14; i++) {
    const t = i / 13, near = side < 0;
    const end = 0.26 + t * 0.20 + random() * 0.04;
    const wave = 0.014 * Math.sin(t * 9);
    lock([
      [side * 0.034, 0.112, 0.007],
      [side * (0.066 + t * 0.009), 0.068, 0.035],
      [side * (0.070 + t * 0.014), 0.007, 0.046 - 0.031 * t],
      [side * (0.079 + 0.017 * t + wave * 0.35), -0.060 - t * 0.025, 0.038 - t * 0.048],
      [side * (0.089 + 0.023 * t + wave * 0.6), -0.132 - t * 0.04, near ? -0.025 : 0.068],
      [side * (0.115 + wave + 0.014 * t) - 0.035, -end * 0.68, near ? -0.070 : 0.099],
      [side * (0.098 + 0.019 * t) - 0.042, -end * 0.87, near ? -0.083 : 0.12],
      [side * (0.114 + wave + random() * 0.014) - 0.056, -end, near ? -0.082 : 0.117],
    ], 0.0058, 0.0026, 48, 0.82 + random() * 0.38);
  }

  // Continuous part-to-temple arcs. The smaller inner locks separate into
  // wisps above the brows, while longer outer layers frame the cheekbones.
  for (const side of [-1, 1]) for (let i = 0; i < 43; i++) {
    const t = (i + random() * 0.65) / 43;
    const part = -0.010 + side * (0.001 + random() * 0.002);
    const lift = random() * 0.0035;
    const sweep = 0.5 - 0.5 * Math.cos(Math.PI * t);
    const x = side * (0.015 + 0.069 * sweep) + 0.006 * (detail() - 0.5);
    const arc = 0.008 * Math.sin(t * 17) + 0.003 * random();
    const endY = 0.041 - 0.118 * t ** 2.4 + arc + 0.024 * (detail() - 0.5);
    const points: Point[] = [
      [part, 0.111 + t * 0.010, 0.029 - t * 0.058],
      [part + side * (0.004 + t * 0.030), 0.105 + lift + 0.007 * t, 0.049 - t * 0.044],
      [part * 0.66 + x * 0.76, 0.087 + lift + 0.002 * t, 0.068 - sweep * 0.043],
      [x * 0.81 - 0.005, 0.069 + lift - 0.009 * sweep, 0.075 - sweep * 0.040],
      [x + arc * 0.25, 0.059 - 0.057 * sweep + arc * 0.5, 0.078 - sweep * 0.042],
      [x + side * (0.011 * (1 - sweep)) + arc, endY, 0.081 - sweep * 0.049],
    ];
    lock(points, 0.00062 + 0.0035 * t, 0.00085 + 0.0018 * t, 32, 0.72 + random() * 0.68);
    for (let j = 0; j < 2; j++) {
      const drift = (detail() - 0.6) * 0.024;
      const loose = points.map(([x, y, z], k): Point => [
        x + drift * (k / 5) ** 2, y + Math.sin(k * 0.8) * 0.003,
        z + 0.004 * Math.sin(k * 0.55),
      ]);
      wisp(loose, 0.00014 + detail() * 0.00013, 0.38 + detail());
    }
  }
  // Overlap the cap with an asymmetric fan. Vary the arc length and
  // lateral drift independently so the tips do not trace a straight edge.
  for (let i = 0; i < 47; i++) {
    const t = i / 46;
    const end = 0.055 - detail() * 0.022 + 0.006 * Math.cos(t * 12);
    const x = -0.024 + 0.056 * t;
    const drift = 0.006 * Math.sin(t * 14) + 0.005 * detail();
    lock([
      [-0.009, 0.118, -0.002],
      [-0.015 + 0.018 * t, 0.112 + detail() * 0.003, 0.036],
      [x * 0.57 - 0.004, 0.095, 0.063],
      [x * 0.83 - 0.003, 0.077, 0.074 + detail() * 0.003],
      [x + drift * 0.5, 0.062, 0.078 + detail() * 0.003],
      [x * 1.38 + drift, end, 0.083 - 0.008 * t],
    ], 0.00036 + detail() * 0.00079, 0.00063, 26, 0.65 + detail() * 0.86);
  }
  // A side curtain closes the gap between the face-framing layers and the back mass.
  for (const side of [-1, 1]) for (let i = 0; i < 7; i++) {
    const t = i / 6;
    lock([
      [side * (0.070 + t * 0.006), 0.070 - t * 0.006, 0.018 - t * 0.010],
      [side * (0.092 + t * 0.006), 0.010, 0.012 - t * 0.010],
      [side * (0.104 + t * 0.008), -0.090, 0.002 - t * 0.008],
      [side * (0.112 + t * 0.010), -0.200, -0.006 - t * 0.006],
      [side * (0.108 + t * 0.012), -0.320 - t * 0.04, -0.010],
    ], 0.0105, 0.0042, 42, 0.9 + random() * 0.3);
  }
  // A few outer locks curl away from the mass to soften the silhouette.
  for (const side of [-1, 1]) for (let i = 0; i < 3; i++) {
    const t = i / 2;
    lock([
      [side * (0.060 + t * 0.010), 0.092, -0.008],
      [side * (0.087 + t * 0.008), 0.030, -0.012],
      [side * (0.104 + t * 0.010), -0.060, -0.008],
      [side * (0.118 + t * 0.014), -0.170, 0.006 + t * 0.008],
      [side * (0.112 + t * 0.018), -0.290, 0.012],
      [side * (0.118 + t * 0.012), -0.380 - t * 0.03, 0.002],
    ], 0.0068, 0.0026, 36, 1.05 + random() * 0.3);
  }
  // Shorter layers break the hem at the collarbone.
  for (let i = 0; i < 14; i++) {
    const t = i / 13, a = 0.15 + t * (Math.PI - 0.3);
    const c = Math.cos(a), s = Math.sin(a);
    lock([
      [c * 0.045, 0.105, -0.010 - s * 0.040],
      [c * 0.078, 0.060, -0.014 - s * 0.072],
      [c * 0.090, -0.020, -0.018 - s * 0.082],
      [c * (0.104 + t * 0.02), -0.120, -0.030 - s * 0.070 + 0.030],
      [c * (0.120 + t * 0.02), -0.185 - t * 0.04, -0.030 - s * 0.060 + 0.040],
    ], 0.0075, 0.0032, 34, 0.9 + random() * 0.35);
  }
  // On the near side a loose wave sweeps away from the cheek, then settles
  // behind the shoulder. The underlayer is visible between the finer locks.
  for (let i = 0; i < 21; i++) {
    const t = i / 20;
    const offset = 0.005 * Math.sin(9 * t) + detail() * 0.003;
    const arc: Point[] = [
      [-0.024, 0.111, 0.018],
      [-0.052 - t * 0.012, 0.079, 0.055 - t * 0.018],
      [-0.066 - t * 0.018, 0.026 + offset, 0.066 - t * 0.026],
      [-0.079 - t * 0.016, -0.015, 0.064 - t * 0.013],
      [-0.074 - t * 0.030 + offset, -0.063 - 0.023 * t, 0.055 - t * 0.020],
      [-0.098 - t * 0.024, -0.119 + offset, 0.040 - t * 0.024],
      [-0.124 - t * 0.019, -0.166 - 0.025 * t, -0.003],
      [-0.117 - t * 0.016 + offset, -0.229, -0.032],
      [-0.136 - t * 0.025, -0.278 - 0.069 * t, -0.043],
    ];
    lock(arc, 0.0016 + detail() * 0.0018, 0.0014, 54, 0.8 + detail() * 0.7);
    wisp(arc.map(([x, y, z], k): Point => [x + 0.008 * Math.sin(k + 7 * t), y, z + 0.005]),
      0.00018, 1.2);
  }
  // Fine loose strands escape across the temples and neck.
  for (const side of [-1, 1]) for (let i = 0; i < 10; i++) {
    const t = detail(), drift = detail() * 0.014;
    wisp([
      [side * 0.051, 0.084, 0.046],
      [side * (0.062 + drift), 0.039, 0.063 - 0.01 * t],
      [side * (0.065 + drift), -0.008, 0.058],
      [side * (0.061 + drift), -0.043 - t * 0.02, 0.063],
      [side * (0.059 + drift + t * 0.04), -0.052 - t * 0.10, 0.052 + drift],
    ], 0.000065 + detail() * 0.00007, 0.48 + detail());
  }

  const geometry = mergeGeometries(locks)!; locks.forEach(g => g.dispose());
  const hair = new THREE.Mesh(geometry, material); hair.name = 'layered-swept-hair';
  hair.castShadow = hair.receiveShadow = true; head.add(hair);

  const fibreMaterial = material.clone();
  fibreMaterial.sheen = 0.46;
  fibreMaterial.roughness = 0.56;
  const flyaways = new THREE.Mesh(mergeGeometries(fibres)!, fibreMaterial);
  fibres.forEach(g => g.dispose()); flyaways.name = 'fine-temple-flyaways'; head.add(flyaways);
}
