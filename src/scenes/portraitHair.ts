import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { organicGeometry } from './organicGeometry';
import { createSurface, fbm2D } from './textures';
import type { Point } from './modeling';
import { seededRandom } from './helpers';

/** Layered, side-parted hair with solid locks and fine directional fibre detail. */
export function addPortraitHair(head: THREE.Group, headGeometry: THREE.BufferGeometry) {
  const surface = createSurface({ size: 512, normalStrength: 0.6,
    height: (u, v) => 0.5 + Math.sin(u * Math.PI * 2 * 120 + Math.sin(v * 14) * 0.9) * 0.17
      + fbm2D(u, v, 220, 14, 23, 2) * 0.15,
    color: (u, v, h) => {
      const tone = 0.62 + h * 0.26 + fbm2D(u, v, 60, 6, 73, 2) * 0.1;
      return [tone, tone * 0.88, tone * 0.76];
    },
    roughness: (_u, _v, h) => 0.74 + h * 0.12,
  });
  const material = new THREE.MeshPhysicalMaterial({ ...surface, color: '#ffffff', vertexColors: true, roughness: 0.6,
    normalScale: new THREE.Vector2(0.14, 0.14), metalness: 0, anisotropy: 0.4, specularIntensity: 0.55,
    anisotropyRotation: Math.PI / 2, sheen: 0.28, sheenColor: new THREE.Color('#8d7464'), sheenRoughness: 0.72 });
  const cap = headGeometry.clone(), p = cap.attributes.position, n = cap.attributes.normal;
  cap.deleteAttribute('color');
  const indices: number[] = [];
  for (let i = 0; i < cap.index!.count; i += 3) {
    const ids = [cap.index!.getX(i), cap.index!.getX(i + 1), cap.index!.getX(i + 2)];
    if (ids.every(id => p.getY(id) > -0.046 + 0.142 * THREE.MathUtils.clamp(p.getZ(id) / 0.075, 0, 1))) indices.push(...ids);
  }
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + n.getX(i) * 0.0025,
    p.getY(i) + n.getY(i) * 0.0025, p.getZ(i) + n.getZ(i) * 0.0025);
  cap.setIndex(indices); cap.computeVertexNormals();
  const capMaterial = material.clone();
  capMaterial.vertexColors = false;
  capMaterial.color.set('#3f2f24');
  const scalp = new THREE.Mesh(cap, capMaterial); scalp.name = 'natural-hairline-cap';
  scalp.castShadow = scalp.receiveShadow = true; head.add(scalp);

  const random = seededRandom(5127);
  const locks: THREE.BufferGeometry[] = [];
  const lock = (points: Point[], width: number, thickness: number, rows = 36, tone = 1) => {
    const radii = points.map((_, i): [number, number] => {
      const t = i / (points.length - 1);
      const taper = i === points.length - 1 ? 0.02 : i === 0 ? 0.05 : 0.8 + Math.sin(t * Math.PI) * 0.22;
      return [width * taper, thickness * taper];
    });
    const geometry = organicGeometry(points, radii, rows, 8);
    // Per-lock colour variation and a soft cylindrical sheen keep the mass from
    // reading as a single black shell.
    const uv = geometry.attributes.uv, colors = new Float32Array(geometry.attributes.position.count * 3);
    for (let i = 0; i < geometry.attributes.position.count; i++) {
      const u = uv.getX(i), v = uv.getY(i);
      const shade = tone * (0.86 + 0.14 * Math.cos((u - 0.5) * Math.PI * 2)) * (0.93 + 0.07 * v);
      colors[i * 3] = 0.052 * shade;
      colors[i * 3 + 1] = 0.032 * shade;
      colors[i * 3 + 2] = 0.022 * shade;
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
      const sway = Math.sin(i * 1.71 + offset) * 0.009;
      const bend = 0.004 + random() * 0.008;
      lock([
        [c * 0.041, 0.109 - s * 0.009, -0.009 - s * 0.039],
        [c * 0.076, 0.064, -0.012 - s * 0.071],
        [c * (0.087 + offset * 0.01), -0.017, -0.012 - s * 0.080],
        [c * (0.100 + edge * 0.014 + offset), -0.121, -0.020 - s * 0.091 + edge * 0.048],
        [c * (radius + edge * 0.014 + offset + (random() - 0.5) * 0.012) + sway, -0.245, -0.040 - s * 0.063 + edge * 0.065],
        [c * (radius - 0.006 + (random() - 0.5) * 0.010) - sway, -length * 0.78, -0.037 - s * 0.056 + edge * 0.068 + bend],
        [c * (radius - 0.014) + sway * 0.5, -length, -0.028 - s * 0.059 + edge * 0.066 + bend * 1.5],
      ], width, thickness, 48, 0.9 + random() * 0.35);
    }
  };
  shell(30, 0.0130, 0.0054, 0.40, 0.09, 0.004, 0.128);
  shell(34, 0.0115, 0.0044, 0.46, 0.12, -0.004, 0.134);
  shell(20, 0.0080, 0.0030, 0.36, 0.16, 0.010, 0.138);

  // Soft face-framing layers keep the cheeks and the eye focus target clear.
  for (const side of [-1, 1]) for (let i = 0; i < 9; i++) {
    const offset = i * 0.0028, end = 0.22 + i * 0.032 + random() * 0.02;
    lock([
      [side * (0.059 + offset * 0.4), 0.087, 0.025],
      [side * (0.079 + offset * 0.3), 0.038, 0.048],
      [side * (0.082 + offset * 0.6), -0.024, 0.049],
      [side * (0.092 + offset), -0.102, 0.062],
      [side * (0.116 + offset), -end * 0.74, 0.090],
      [side * (0.106 + offset + random() * 0.006), -end, 0.101],
    ], 0.0072, 0.0034, 40);
  }
  // Fine swept fringe from an off-centre part, with uneven tips.
  for (const side of [-1, 1]) for (let i = 0; i < 14; i++) {
    const t = i / 13;
    const rootX = -0.017 + side * t * 0.007;
    const endX = side * (0.020 + t * 0.062);
    const drop = 0.070 - t * 0.020 + (random() - 0.5) * 0.046;
    lock([
      [rootX, 0.112 - t * 0.004, 0.006 + t * 0.020],
      [rootX + side * 0.019, 0.097 - t * 0.005, 0.049 + t * 0.009],
      [endX * 0.75, 0.074 - t * 0.006, 0.073 - t * 0.011],
      [endX, drop, 0.077 - t * 0.035],
    ], 0.0060 + random() * 0.0016, 0.0026, 30, 0.95 + random() * 0.3);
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
      [side * (0.098 + t * 0.008), 0.030, -0.012],
      [side * (0.120 + t * 0.010), -0.060, -0.008],
      [side * (0.126 + t * 0.014), -0.170, 0.006 + t * 0.008],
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
  // Crown strands radiate from the part and break up the smooth cap.
  for (const side of [-1, 1]) for (let i = 0; i < 7; i++) {
    const t = i / 6;
    lock([
      [-0.016, 0.111, 0.012],
      [side * (0.010 + t * 0.030), 0.108 - t * 0.004, 0.030 + t * 0.012],
      [side * (0.030 + t * 0.045), 0.090 - t * 0.008, 0.048 + t * 0.010],
      [side * (0.048 + t * 0.040), 0.068 - t * 0.010, 0.058 + t * 0.006],
    ], 0.0045, 0.0022, 28, 0.95 + random() * 0.3);
  }
  // Short baby hairs soften the hairline at the temples.
  for (const side of [-1, 1]) for (let i = 0; i < 14; i++) {
    const t = i / 13;
    const x = side * (0.066 + t * 0.012);
    const y = 0.058 - t * 0.006;
    const z = 0.052 - t * 0.004;
    lock([
      [x, y, z],
      [x + side * 0.004, y - 0.004, z + 0.004],
      [x + side * 0.007, y - 0.010 - random() * 0.004, z + 0.003],
    ], 0.0014, 0.0009, 12);
  }
  // A subtle part line along the crown.
  lock([
    [-0.017, 0.112, 0.010], [-0.016, 0.105, 0.030], [-0.015, 0.092, 0.050], [-0.014, 0.078, 0.062],
  ], 0.0022, 0.0014, 20);

  const geometry = mergeGeometries(locks)!; locks.forEach(g => g.dispose());
  const hair = new THREE.Mesh(geometry, material); hair.name = 'layered-swept-hair';
  hair.castShadow = hair.receiveShadow = true; head.add(hair);

  // A few fine flyaways soften the silhouette; closed tubes also survive BVH baking.
  const fibres: THREE.BufferGeometry[] = [];
  for (const side of [-1, 1]) for (let i = 0; i < 16; i++) {
    const t = i / 15, x = side * (0.076 + t * 0.014);
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(x, 0.060 - t * 0.03, 0.021),
      new THREE.Vector3(x + side * 0.010, -0.004 - t * 0.05, 0.044),
      new THREE.Vector3(x + side * 0.014, -0.078 - t * 0.08, 0.055),
      new THREE.Vector3(x + side * 0.006, -0.118 - t * 0.08, 0.064),
    ]);
    fibres.push(new THREE.TubeGeometry(curve, 24, 0.00016, 4, false));
  }
  const flyaways = new THREE.Mesh(mergeGeometries(fibres)!, material);
  fibres.forEach(g => g.dispose()); flyaways.name = 'fine-temple-flyaways'; head.add(flyaways);
}
