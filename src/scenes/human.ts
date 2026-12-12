import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { createModeling, type Point } from './modeling';
import { createSurface, fbm2D } from './textures';
import { anatomicalHead } from './anatomicalHead';
import { organicGeometry } from './organicGeometry';
import { addPortraitHair } from './portraitHair';
import { seededRandom } from './helpers';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Elliptical garment with a continuous silhouette and small sewn folds. */
function garment(profile: Array<[number, number, number]>, folds: number, depthOffset = 0, bust = 0) {
  const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
  const ringSegments = 96, rows = 80;
  const width = new THREE.SplineCurve(profile.map(([y, w]) => new THREE.Vector2(y, w)));
  const depth = new THREE.SplineCurve(profile.map(([y, _w, d]) => new THREE.Vector2(y, d)));
  for (let row = 0; row <= rows; row++) {
    const t = row / rows, p = width.getPoint(t), d = depth.getPoint(t).y;
    for (let j = 0; j <= ringSegments; j++) {
      const a = j / ringSegments * Math.PI * 2;
      const fold = 1 + Math.sin(a * folds + t * 1.5) * 0.012;
      const swell = Math.max(0, Math.sin(a)) * bust * Math.exp(-(((p.x - 1.285) / 0.06) ** 2));
      positions.push(Math.cos(a) * p.y * fold, p.x, Math.sin(a) * d * fold + depthOffset + swell);
      uvs.push(j / ringSegments, t);
      if (row < rows && j < ringSegments) {
        const v = row * (ringSegments + 1) + j;
        indices.push(v, v + ringSegments + 1, v + 1, v + 1, v + ringSegments + 1, v + ringSegments + 2);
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

/** Cylindrical pleated skirt with a soft flare; the hem stays open under the camera. */
function pleatedSkirt(topY: number, bottomY: number, topR: number, bottomR: number, depth: number, pleats: number) {
  const rows = 12, segments = 144;
  const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
  for (let row = 0; row <= rows; row++) {
    const t = row / rows;
    const y = THREE.MathUtils.lerp(topY, bottomY, t);
    const radius = THREE.MathUtils.lerp(topR, bottomR, Math.pow(t, 0.92));
    for (let s = 0; s <= segments; s++) {
      const a = s / segments * Math.PI * 2;
      // Knife pleats open below the waistband and swing towards the forward knee.
      const phase = a * pleats + t * t * Math.sin(a - 0.5) * 1.15;
      const fold = Math.sin(phase) - 0.38 * Math.sin(2 * phase);
      const pleat = 1 + fold * (0.015 + t * 0.085);
      const hem = t * t * (0.006 * Math.cos(a - 0.7) + 0.003 * fold);
      positions.push(Math.cos(a) * radius * pleat, y + hem, Math.sin(a) * radius * depth * pleat);
      uvs.push(s / segments, t);
      if (row < rows && s < segments) {
        const v = row * (segments + 1) + s;
        indices.push(v, v + 1, v + segments + 1, v + 1, v + segments + 2, v + segments + 1);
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

/** Continuous upper/lower anatomy, including the elbow or kneecap transition. */
function anatomy(parent: THREE.Object3D, points: THREE.Vector3[], radii: Array<[number, number]>, material: THREE.Material, name: string) {
  const mesh = new THREE.Mesh(organicGeometry(points.map(p => p.toArray()), radii), material);
  mesh.name = name; mesh.castShadow = mesh.receiveShadow = true; parent.add(mesh);
  return mesh;
}

function articulatedHand(parent: THREE.Object3D, wrist: THREE.Vector3, direction: THREE.Vector3,
  skin: THREE.Material, nails: THREE.Material, raised: boolean) {
  const hand = new THREE.Group(); hand.name = raised ? 'raised-articulated-hand' : 'resting-articulated-hand';
  hand.position.copy(wrist); hand.quaternion.setFromUnitVectors(V(0, 1, 0), direction);
  hand.rotateY(raised ? -0.55 : 0.12);
  parent.add(hand);
  const model = createModeling(hand);
  // Palm broadens into the knuckles and narrows into the wrist, with a thenar pad.
  anatomy(hand, [V(0, -0.016, 0), V(0, 0.004, 0.001), V(0, 0.028, 0.002), V(0, 0.044, 0.002)],
    [[0.014, 0.012], [0.019, 0.010], [0.022, 0.009], [0.017, 0.007]], skin, 'sculpted-palm');
  model.ellipsoid(skin, [0.013, 0.010, 0.005], [0.010, 0.017, 0.009], 24);
  const lengths = [0.038, 0.043, 0.040, 0.031];
  for (let i = 0; i < 4; i++) {
    const x = (i - 1.5) * 0.0098, length = lengths[i];
    const y = 0.041 - Math.abs(i - 1.2) * 0.0025;
    const curl = raised ? 0.010 + i * 0.0012 : 0.020 + i * 0.0015;
    const spread = (i - 1.5) * 0.0012;
    anatomy(hand, [V(x, y, 0.001), V(x + spread, y + length * 0.42, -curl * 0.22),
      V(x + spread * 1.4, y + length * 0.78, -curl * 0.72), V(x + spread * 1.6, y + length, -curl * 1.1)],
    [[0.0046, 0.0042], [0.0041, 0.0037], [0.0034, 0.0031], [0.0010, 0.0012]], skin, `finger-${i}`);
    const nail = model.ellipsoid(nails, [x + spread * 1.6, y + length * 0.90, -curl * 0.88 + 0.0031],
      [0.0027, 0.0041, 0.0006], 12);
    nail.rotation.x = -0.35;
  }
  anatomy(hand, [V(-0.016, 0.004, 0.003), V(-0.028, 0.018, 0.004), V(-0.031, 0.034, 0.001), V(-0.025, 0.044, -0.004)],
    [[0.008, 0.008], [0.0065, 0.006], [0.0050, 0.0046], [0.0012, 0.0014]], skin, 'opposed-thumb');
  const thumbNail = model.ellipsoid(nails, [-0.028, 0.038, 0.0030], [0.0030, 0.0042, 0.0006], 12);
  thumbNail.rotation.x = -0.4;
}

/** Parametric sheet used for the long straight back hair and the fringe. */
function sheetGeometry(rows: number, cols: number, point: (u: number, v: number) => THREE.Vector3) {
  const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
  for (let row = 0; row <= rows; row++) {
    for (let col = 0; col <= cols; col++) {
      const u = col / cols, v = row / rows;
      const p = point(u, v);
      positions.push(p.x, p.y, p.z);
      uvs.push(u, v);
      if (row < rows && col < cols) {
        const a = row * (cols + 1) + col;
        indices.push(a, a + cols + 1, a + 1, a + 1, a + cols + 1, a + cols + 2);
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

/** A point on the almond-shaped lid opening, in eye-local coordinates. */
function lidPoint(upper: boolean, u: number, radius: number) {
  const limit = Math.pow(Math.max(0, 1 - (u / 0.94) ** 2), 0.62);
  const v = (upper ? 0.46 : -0.33) * limit - 0.045;
  const z = Math.sqrt(Math.max(0, 1 - u * u - v * v)) * radius;
  return new THREE.Vector3(u * radius, v * radius, z);
}

/** A skin bridge from the eyeball rim to the socket rim. Unlike a sphere shell,
 * it sits in front of the deep socket and therefore actually covers the sclera. */
function eyelidSheet(center: THREE.Vector3, radius: number, upper: boolean,
  surfaceZ: (x: number, y: number) => number) {
  const rows = 10, cols = 48;
  const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
  const outerX = 0.0210, outerY = upper ? 0.0095 : 0.0085;
  const colors: number[] = [];
  const skinTone = new THREE.Color('#f1cdb4');
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
    const u = -0.94 + (c / cols) * 1.88, t = r / rows;
    const inner = lidPoint(upper, u, radius + 0.0012);
    const ox = u * outerX;
    const oy = (upper ? 1 : -1) * outerY * Math.sqrt(Math.max(0, 1 - (u * 0.98) ** 2))
      + (upper ? 0.0012 : -0.0012);
    const oz = surfaceZ(center.x + ox, center.y + oy) - center.z + 0.0004;
    const bulge = (upper ? 0.0004 : 0.0002) * Math.sin(Math.PI * t);
    const x = THREE.MathUtils.lerp(inner.x, ox, t);
    const y = THREE.MathUtils.lerp(inner.y, oy, t) + (upper ? 0.0002 : -0.0001) * Math.sin(Math.PI * t);
    const z = THREE.MathUtils.lerp(inner.z, oz, t) + bulge;
    positions.push(x, y, z);
    uvs.push(c / cols, t);
    const shade = (upper ? 0.90 + t * 0.10 : 0.93 + t * 0.07) * (0.985 + 0.015 * Math.sin(u * 9));
    colors.push(skinTone.r * shade, skinTone.g * shade, skinTone.b * shade);
    if (r < rows && c < cols) {
      const a = r * (cols + 1) + c;
      indices.push(a, a + cols + 1, a + 1, a + 1, a + cols + 1, a + cols + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

/** Closed rim curve following the lid opening. */
function lidRimCurve(radius: number) {
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= 40; i++) points.push(lidPoint(true, -0.94 + i / 40 * 1.88, radius));
  for (let i = 40; i >= 0; i--) points.push(lidPoint(false, -0.94 + i / 40 * 1.88, radius));
  return new THREE.CatmullRomCurve3(points, true, 'centripetal');
}

/** Tapered lash or hair strand. */
function strand(points: Point[], radius: number, material: THREE.Material, sides = 6) {
  return new THREE.Mesh(organicGeometry(points, points.map((_, i) => {
    const t = i / (points.length - 1);
    const r = radius * Math.pow(1 - t, 0.7) + 0.00003;
    return [r, r];
  }), 10, sides), material);
}

/** Solid lip cushion with a cupid's bow on the upper lip and a full lower lip. */
function lipCushion(upper: boolean) {
  const geometry = new THREE.SphereGeometry(1, 48, 28);
  const position = geometry.attributes.position;
  const width = upper ? 0.0168 : 0.0172;
  const height = upper ? 0.0041 : 0.0056;
  const depth = upper ? 0.0052 : 0.0060;
  const colors: number[] = [];
  const color = new THREE.Color(), border = new THREE.Color('#c9867c'), seam = new THREE.Color('#9c5751');
  for (let i = 0; i < position.count; i++) {
    let x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const taper = 1 - 0.48 * x * x;
    x *= width; y *= height * taper; z *= depth * taper;
    const u = x / width;
    if (upper) {
      if (y > 0) y += (0.0012 * Math.exp(-(((Math.abs(u) - 0.32) / 0.26) ** 2))
        - 0.0008 * Math.exp(-((u / 0.11) ** 2))) * (1 - u * u);
    } else {
      y -= 0.0007 * (1 - u * u);
    }
    if (z < 0) z *= 0.28;
    position.setXYZ(i, x, y, z);
    const seamness = THREE.MathUtils.clamp((upper ? -y : y) / height, 0, 1);
    color.copy(border).lerp(seam, seamness * 0.85);
    colors.push(color.r, color.g, color.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  return geometry;
}

export function createPortraitModel() {
  const actor = new THREE.Group();
  actor.name = 'outdoor-portrait-model';
  const model = createModeling(actor);

  // ---------------------------------------------------------------- skin ---
  const pores = createSurface({ size: 256, normalStrength: 0.3,
    height: (u, v) => fbm2D(u, v, 110, 110, 82) * 0.6 + fbm2D(u, v, 24, 24, 91) * 0.1,
    color: (_u, _v, h) => [0.96 + h * 0.025, 0.96 + h * 0.022, 0.96 + h * 0.02],
  });
  const skin = new THREE.MeshPhysicalMaterial({ ...pores, color: '#f0cbb2', roughness: 0.53,
    normalScale: new THREE.Vector2(0.09, 0.09), sheen: 0.18, sheenColor: new THREE.Color('#e9ac98'), sheenRoughness: 0.85 });
  const faceSkin = skin.clone();
  faceSkin.color.set('#ffffff');
  faceSkin.vertexColors = true;
  const browMaterial = new THREE.MeshStandardMaterial({ color: '#292326', roughness: 0.6 });
  const sclera = new THREE.MeshPhysicalMaterial({ color: '#ded4c8', roughness: 0.32, clearcoat: 0.25 });
  const limbalRing = new THREE.MeshPhysicalMaterial({ color: '#1e1410', roughness: 0.25, clearcoat: 0.8 });
  const iris = new THREE.MeshPhysicalMaterial({ color: '#3c2517', roughness: 0.22, clearcoat: 0.85 });
  const pupil = new THREE.MeshPhysicalMaterial({ color: '#070605', roughness: 0.04, clearcoat: 1 });
  const eyeSpark = new THREE.MeshBasicMaterial({ color: '#fffdf8' });
  const eyeSparkSoft = new THREE.MeshBasicMaterial({ color: '#d2e4f0', transparent: true, opacity: 0.65 });
  const caruncle = new THREE.MeshStandardMaterial({ color: '#dc9089', roughness: 0.45 });
  const lipMaterial = new THREE.MeshPhysicalMaterial({ color: '#bb776f', roughness: 0.46, clearcoat: 0.16, clearcoatRoughness: 0.4 });
  const nails = new THREE.MeshPhysicalMaterial({ color: '#e5b8aa', roughness: 0.38, clearcoat: 0.3 });
  const mouthMaterial = new THREE.MeshStandardMaterial({ color: '#7d4542', roughness: 0.6 });
  const goldBrooch = new THREE.MeshPhysicalMaterial({ color: '#dcae44', metalness: 0.9, roughness: 0.22, clearcoat: 0.5 });

  // -------------------------------------------------------------- fabrics ---
  const cotton = createSurface({ size: 192, repeat: [8, 12], normalStrength: 0.55,
    height: (u, v) => 0.5 + Math.sin(u * Math.PI * 48) * 0.2 + Math.sin(v * Math.PI * 48) * 0.2,
    color: (_u, _v, h) => [0.95 + h * 0.04, 0.945 + h * 0.04, 0.925 + h * 0.04],
  });
  const blouse = new THREE.MeshPhysicalMaterial({ ...cotton, color: '#fbfaf4', roughness: 0.86,
    normalScale: new THREE.Vector2(0.12, 0.12), sheen: 0.35, sheenRoughness: 0.92, side: THREE.DoubleSide });
  const twill = createSurface({ size: 192, repeat: [16, 8], normalStrength: 1.4,
    height: (u, v) => 0.5 + Math.sin((u * 26 + v * 8) * Math.PI) * 0.35,
    color: (_u, _v, h) => [0.085 + h * 0.03, 0.10 + h * 0.035, 0.17 + h * 0.05],
  });
  const navy = new THREE.MeshPhysicalMaterial({ ...twill, color: '#f2f4ff', roughness: 0.86,
    normalScale: new THREE.Vector2(0.22, 0.22), sheen: 0.35, sheenRoughness: 0.9, side: THREE.DoubleSide });
  const navyDark = new THREE.MeshPhysicalMaterial({ ...twill, color: '#d9dbea', roughness: 0.9,
    normalScale: new THREE.Vector2(0.22, 0.22), side: THREE.DoubleSide });
  const stripe = new THREE.MeshStandardMaterial({ color: '#f7f6ee', roughness: 0.7 });
  const red = new THREE.MeshPhysicalMaterial({ color: '#ab2e39', roughness: 0.42, clearcoat: 0.3, side: THREE.DoubleSide });
  const sockSurface = createSurface({ size: 128, repeat: [5, 9], normalStrength: 0.6,
    height: (u, v) => 0.5 + Math.sin(u * Math.PI * 48) * 0.25 + Math.sin(v * Math.PI * 48) * 0.25,
    color: (_u, _v, h) => [0.94 + h * 0.04, 0.93 + h * 0.04, 0.90 + h * 0.04],
  });
  const sock = new THREE.MeshPhysicalMaterial({ ...sockSurface, color: '#f7f5ee', roughness: 0.9,
    normalScale: new THREE.Vector2(0.18, 0.18), side: THREE.DoubleSide });
  const leather = new THREE.MeshPhysicalMaterial({ color: '#2a1d17', roughness: 0.52, clearcoat: 0.18,
    clearcoatRoughness: 0.46 });
  const sole = new THREE.MeshStandardMaterial({ color: '#171210', roughness: 0.75 });

  // ---------------------------------------------------------------- torso ---
  const torso = new THREE.Group();
  torso.rotation.y = -0.06;
  actor.add(torso);
  const upper = createModeling(torso);
  upper.mesh(garment([[0.985, 0.122, 0.080], [1.045, 0.112, 0.076], [1.10, 0.104, 0.072],
    [1.16, 0.108, 0.076], [1.23, 0.126, 0.090], [1.29, 0.142, 0.100],
    [1.34, 0.146, 0.092], [1.391, 0.116, 0.058], [1.425, 0.046, 0.040]], 10, 0, 0.016),
    blouse).name = 'tailored-continuous-torso';
  upper.mesh(garment([[1.395, 0.100, 0.049], [1.425, 0.056, 0.040], [1.450, 0.035, 0.034]], 0), skin);
  // Tailored sailor collar: two continuous lapels lying against the blouse.
  for (const side of [-1, 1]) {
    const patch = sheetGeometry(18, 12, (u, v) => {
      const inner = V(side * 0.044 * (1 - v), 1.435 - v * 0.142, 0.055 + v * 0.051);
      const outer = V(side * (0.164 * (1 - v) + 0.012 * v), 1.379 - v * 0.086, 0.062 + v * 0.044);
      return inner.lerp(outer, u);
    });
    upper.mesh(patch, navy).name = 'sailor-lapel';
    for (const inset of [0.72, 0.88]) {
      const trim: Point[] = [];
      for (let i = 0; i <= 18; i++) {
        const v = i / 18;
        const inner = V(side * 0.044 * (1 - v), 1.435 - v * 0.142, 0.058 + v * 0.051);
        const outer = V(side * (0.164 * (1 - v) + 0.012 * v), 1.379 - v * 0.086, 0.065 + v * 0.044);
        trim.push(inner.lerp(outer, inset).toArray() as Point);
      }
      upper.tube(stripe, trim, 0.0015, 22);
    }
  }
  upper.box(navy, [0, 1.367, -0.083], [0.265, 0.115, 0.008], 0.004);
  // Shoulders of the blouse close the collar ring.
  for (const side of [-1, 1]) upper.ellipsoid(blouse, [side * 0.128, 1.359, 0.002], [0.061, 0.047, 0.060], 28);

  // Flat red neck ribbon with two loops, a knot and two tails.
  const bow = new THREE.Group();
  bow.position.set(0, 1.306, 0.094);
  bow.rotation.x = -0.12;
  torso.add(bow);
  for (const side of [-1, 1]) {
    // A strip folded back to the knot leaves the loop open at the sides.
    const loop = new THREE.Mesh(sheetGeometry(20, 6, (u, v) => {
      const angle = v * Math.PI * 2;
      const reach = (1 - Math.cos(angle)) / 2;
      return V(side * (0.004 + reach * 0.055), reach * 0.011 + (u - 0.5) * (0.010 + 0.028 * reach),
        Math.sin(angle) * 0.012 - (u - 0.5) ** 2 * 0.009);
    }), red);
    loop.castShadow = true;
    bow.add(loop);
  }
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.013, 20, 14), red);
  knot.scale.set(1, 0.9, 0.7);
  bow.add(knot);
  const brooch = new THREE.Mesh(new THREE.CylinderGeometry(0.005, 0.005, 0.006, 16), goldBrooch);
  brooch.position.set(0, 0, 0.008);
  brooch.rotation.x = Math.PI / 2;
  bow.add(brooch);
  for (const side of [-1, 1]) {
    const tail = new THREE.Mesh(new RoundedBoxGeometry(0.016, 0.072, 0.006, 2, 0.0025), red);
    tail.position.set(side * 0.015, -0.048, -0.002);
    tail.rotation.z = side * 0.14;
    tail.castShadow = true;
    bow.add(tail);
  }

  // ---------------------------------------------------------------- skirt ---
  const skirt = new THREE.Mesh(pleatedSkirt(1.015, 0.625, 0.127, 0.192, 0.83, 28), navy);
  skirt.castShadow = skirt.receiveShadow = true;
  actor.add(skirt);
  const waistband = new THREE.Mesh(new THREE.CylinderGeometry(0.124, 0.130, 0.05, 48), navyDark);
  waistband.position.y = 1.010;
  waistband.scale.z = 0.88;
  waistband.castShadow = waistband.receiveShadow = true;
  actor.add(waistband);

  // ----------------------------------------------------------------- legs ---
  const legJoints: Array<{ side: number; hip: THREE.Vector3; knee: THREE.Vector3; ankle: THREE.Vector3 }> = [
    { side: -1, hip: V(-0.074, 0.888, 0.0), knee: V(-0.084, 0.452, 0.012), ankle: V(-0.100, 0.082, 0.030) },
    { side: 1, hip: V(0.074, 0.888, 0.0), knee: V(0.025, 0.464, 0.100), ankle: V(0.046, 0.082, 0.207) },
  ];
  for (const leg of legJoints) {
    const thigh = leg.hip.clone().lerp(leg.knee, 0.36).add(V(leg.side * 0.005, 0, -0.004));
    const calf = leg.knee.clone().lerp(leg.ankle, 0.38).add(V(leg.side * 0.004, 0, -0.009));
    anatomy(actor, [leg.hip, thigh, leg.knee, calf, leg.ankle],
      [[0.070, 0.071], [0.066, 0.069], [0.048, 0.050], [0.050, 0.054], [0.023, 0.028]], skin, 'continuous-anatomical-leg');
    // Knee-high sock, with the cuff turned over just below the knee.
    const sockTop = leg.knee.clone().lerp(leg.ankle, 0.05);
    const sockAnkle = leg.ankle.clone().add(V(0, -0.039, 0.006));
    anatomy(actor, [sockTop, calf, leg.ankle, sockAnkle],
      [[0.041, 0.044], [0.047, 0.051], [0.025, 0.030], [0.026, 0.031]], sock, 'fitted-calf-sock');
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.043, 0.044, 0.018, 36), sock);
    cuff.position.copy(sockTop);
    const axis = sockTop.clone().sub(leg.ankle).normalize();
    cuff.quaternion.setFromUnitVectors(V(0, 1, 0), axis);
    cuff.castShadow = true;
    actor.add(cuff);
    for (const offset of [0.022, 0.038]) {
      const stripe = new THREE.Mesh(new THREE.CylinderGeometry(0.044, 0.0445, 0.003, 32), navyDark);
      stripe.position.copy(sockTop).addScaledVector(axis, -offset);
      stripe.quaternion.setFromUnitVectors(V(0, 1, 0), axis);
      actor.add(stripe);
    }
    // Loafer: rounded upper, dark sole and a small vamp strap.
    const footAngle = leg.side < 0 ? -0.15 : 0.2;
    const shoeGeometry = new THREE.SphereGeometry(1, 40, 24);
    const sp = shoeGeometry.attributes.position;
    for (let i = 0; i < sp.count; i++) {
      const y = sp.getY(i), z = sp.getZ(i);
      sp.setY(i, Math.max(-0.65, y * (z > 0 ? 1 - z * 0.35 : 1)));
    }
    shoeGeometry.computeVertexNormals();
    const shoe = new THREE.Mesh(shoeGeometry, leather);
    shoe.scale.set(0.043, 0.038, 0.098);
    shoe.position.set(leg.ankle.x + leg.side * -0.004, 0.035, leg.ankle.z + 0.043);
    shoe.rotation.y = footAngle;
    shoe.castShadow = shoe.receiveShadow = true;
    actor.add(shoe);
    const soleMesh = new THREE.Mesh(new RoundedBoxGeometry(0.086, 0.017, 0.190, 2, 0.007), sole);
    soleMesh.position.set(shoe.position.x, 0.008, shoe.position.z);
    soleMesh.rotation.y = footAngle;
    soleMesh.receiveShadow = true;
    actor.add(soleMesh);
    const vamp = new THREE.Mesh(new RoundedBoxGeometry(0.056, 0.014, 0.060, 2, 0.005), sole);
    vamp.position.set(shoe.position.x, 0.052, shoe.position.z - 0.014);
    vamp.rotation.y = footAngle;
    actor.add(vamp);
  }

  // ----------------------------------------------------------------- arms ---
  const armJoints = [
    // Near arm, raised so the fingers brush the hair beside the jaw.
    { shoulder: V(-0.151, 1.358, 0.004), elbow: V(-0.238, 1.190, 0.020), wrist: V(-0.118, 1.435, 0.068), hand: V(-0.078, 1.495, 0.048) },
    // Far arm, hand resting on the hip.
    { shoulder: V(0.151, 1.358, 0.004), elbow: V(0.245, 1.175, -0.010), wrist: V(0.132, 1.020, 0.070), hand: V(0.108, 0.995, 0.060) },
  ];
  for (const arm of armJoints) {
    const bicep = arm.shoulder.clone().lerp(arm.elbow, 0.48);
    const forearm = arm.elbow.clone().lerp(arm.wrist, 0.34);
    anatomy(actor, [arm.shoulder, bicep, arm.elbow, forearm, arm.wrist],
      [[0.035, 0.036], [0.033, 0.035], [0.025, 0.026], [0.027, 0.028], [0.016, 0.018]], skin, 'continuous-anatomical-arm');
    // Puffed short sleeve ending above the elbow, with a small cuff.
    const sleeveEnd = arm.shoulder.clone().lerp(arm.elbow, 0.46);
    const sleeveRoot = arm.shoulder.clone().lerp(arm.elbow, -0.10);
    anatomy(actor, [sleeveRoot, arm.shoulder.clone().lerp(sleeveEnd, 0.42), sleeveEnd],
      [[0.047, 0.055], [0.060, 0.060], [0.047, 0.049]], blouse, 'soft-tailored-sleeve');
    const cuff = new THREE.Mesh(new THREE.CylinderGeometry(0.048, 0.049, 0.010, 32), blouse);
    cuff.position.copy(sleeveEnd);
    const sleeveAxis = arm.elbow.clone().sub(arm.shoulder).normalize();
    cuff.quaternion.setFromUnitVectors(V(0, 1, 0), sleeveAxis);
    actor.add(cuff);
    articulatedHand(actor, arm.wrist, arm.hand.clone().sub(arm.wrist).normalize(), skin, nails, arm.wrist.y > 1.3);
  }

  // ---------------------------------------------------------------- neck ---
  model.ellipsoid(skin, [0, 1.468, 0.004], [0.037, 0.062, 0.040]);

  // ---------------------------------------------------------------- head ---
  const head = new THREE.Group();
  head.name = 'portrait-head';
  head.position.set(0, 1.556, 0.014);
  head.rotation.set(0.015, -0.12, -0.10);
  actor.add(head);
  const face = createModeling(head);
  const headGeometry = anatomicalHead();
  face.mesh(headGeometry, faceSkin).name = 'anatomical-face';

  // A surface probe gives brow roots and lip volumes their exact facial depth.
  const probe = new THREE.Mesh(headGeometry);
  probe.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster();
  const surfaceZ = (x: number, y: number) => {
    raycaster.set(V(x, y, 0.25), V(0, 0, -1));
    const hit = raycaster.intersectObject(probe, false)[0];
    return hit ? hit.point.z : 0.06;
  };
  const lidSkin = skin.clone();
  lidSkin.color.set('#ffffff');
  lidSkin.vertexColors = true;
  lidSkin.side = THREE.DoubleSide;
  const lashMaterial = new THREE.MeshStandardMaterial({ color: '#1b1310', roughness: 0.5 });
  const lidEdge = skin.clone();
  lidEdge.color.set('#d9ab94');
  lidEdge.vertexColors = false;
  const browHair = browMaterial.clone();
  browHair.roughness = 0.62;
  const browRandom = seededRandom(90210);
  const lipSurface = lipMaterial.clone();
  lipSurface.color.set('#ffffff');
  lipSurface.vertexColors = true;
  lipSurface.side = THREE.FrontSide;

  for (const side of [-1, 1]) {
    const center = V(side * 0.031, 0.019, 0.0555);
    const R = 0.0122;
    const eyeGroup = new THREE.Group();
    eyeGroup.position.copy(center);
    head.add(eyeGroup);

    const eyeball = new THREE.Mesh(new THREE.SphereGeometry(R, 44, 30), sclera);
    eyeball.scale.set(1, 0.95, 1);
    eyeball.name = 'sculpted-eyeball';
    eyeGroup.add(eyeball);
    const limbal = new THREE.Mesh(new THREE.SphereGeometry(R + 0.0001, 40, 12, 0, Math.PI * 2, 0, 0.44).rotateX(Math.PI / 2), limbalRing);
    eyeGroup.add(limbal);
    const irisCap = new THREE.Mesh(new THREE.SphereGeometry(R + 0.0002, 40, 12, 0, Math.PI * 2, 0, 0.43).rotateX(Math.PI / 2), iris);
    eyeGroup.add(irisCap);
    const pupilCap = new THREE.Mesh(new THREE.SphereGeometry(R + 0.0003, 28, 8, 0, Math.PI * 2, 0, 0.18).rotateX(Math.PI / 2), pupil);
    eyeGroup.add(pupilCap);
    const spark = new THREE.Mesh(new THREE.SphereGeometry(0.0009, 10, 8), eyeSpark);
    spark.position.set(side * -0.0018, 0.0024, R + 0.0012);
    eyeGroup.add(spark);
    const spark2 = new THREE.Mesh(new THREE.SphereGeometry(0.00055, 8, 6), eyeSparkSoft);
    spark2.position.set(side * 0.0022, -0.0018, R + 0.0010);
    eyeGroup.add(spark2);

    // Skin lid shell with a real opening, a rounded rim and a lash line.
    const lidRadius = R + 0.0014;
    for (const upper of [true, false]) {
      const lid = new THREE.Mesh(eyelidSheet(center, lidRadius, upper, surfaceZ), lidSkin);
      lid.name = upper ? 'sculpted-upper-lid' : 'sculpted-lower-lid';
      eyeGroup.add(lid);
    }
    const rim = new THREE.Mesh(new THREE.TubeGeometry(lidRimCurve(lidRadius + 0.0002), 120, 0.0008, 8, true), lidEdge);
    eyeGroup.add(rim);
    const lashLine: Point[] = [];
    for (let i = 0; i <= 24; i++) {
      const p = lidPoint(true, -0.88 + i / 24 * 1.76, lidRadius + 0.0003);
      lashLine.push([p.x, p.y + 0.0005, p.z + 0.0003]);
    }
    const lashCurve = new THREE.CatmullRomCurve3(lashLine.map(([x, y, z]) => V(x, y, z)));
    eyeGroup.add(new THREE.Mesh(new THREE.TubeGeometry(lashCurve, 48, 0.00028, 6, false), lashMaterial));

    // Individual upper lashes, longest towards the outer corner.
    for (let i = 0; i < 6; i++) {
      const u = -0.45 + (i / 5) * 1.35;
      const p = lidPoint(true, u, lidRadius + 0.0003);
      const outward = side * u;
      const length = 0.0025 + Math.max(0, outward) * 0.0032;
      const lash = strand([
        [p.x, p.y + 0.0002, p.z],
        [p.x + side * 0.0012, p.y + length * 0.55, p.z + 0.0012],
        [p.x + side * 0.0022, p.y + length, p.z + 0.0010],
        [p.x + side * 0.0030, p.y + length * 1.25, p.z + 0.0002],
      ], 0.0002, lashMaterial, 5);
      eyeGroup.add(lash);
    }
    // Lower lashes are shorter and point down.
    for (let i = 0; i < 5; i++) {
      const u = -0.45 + (i / 4) * 0.9;
      const p = lidPoint(false, u, lidRadius + 0.0002);
      eyeGroup.add(strand([
        [p.x, p.y - 0.0001, p.z],
        [p.x + side * 0.0008, p.y - 0.0022, p.z + 0.0008],
        [p.x + side * 0.0014, p.y - 0.0040, p.z + 0.0004],
      ], 0.00022, lashMaterial, 4));
    }

    // Pink caruncle at the inner corner.
    const caruncleMesh = new THREE.Mesh(new THREE.SphereGeometry(0.0017, 14, 10), caruncle);
    caruncleMesh.position.set(-side * 0.0112, -0.0002, 0.0058);
    caruncleMesh.scale.set(0.8, 1.1, 0.7);
    eyeGroup.add(caruncleMesh);

    // A soft brow body keeps the shape readable; fine hairs add the texture.
    const browLine: Point[] = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const x = side * (0.0130 + t * 0.0355);
      const arch = Math.sin(Math.min(1, t * 1.15) * Math.PI);
      const y = 0.0340 + arch * 0.0030 - t * 0.0018;
      browLine.push([x, y, surfaceZ(x, y) + 0.0006]);
    }
    head.add(new THREE.Mesh(new THREE.TubeGeometry(
      new THREE.CatmullRomCurve3(browLine.map(([x, y, z]) => V(x, y, z))), 40, 0.00034, 6, false), browMaterial));
    for (let i = 0; i < 18; i++) {
      const t = i / 17;
      const x = side * (0.0125 + t * 0.036);
      const arch = Math.sin(Math.min(1, t * 1.18) * Math.PI);
      const y = 0.0342 + arch * 0.0032 - t * 0.0018 + (browRandom() - 0.5) * 0.0013;
      const z = surfaceZ(x, y) + 0.0007;
      const length = 0.0055 + arch * 0.0042;
      const rise = 0.24 + (1 - t) * 0.3;
      head.add(strand([
        [x, y, z],
        [x + side * length * 0.55, y + length * rise * 0.55, z + 0.0002],
        [x + side * length, y + length * rise, z + 0.0001],
      ], 0.00019, browHair, 4));
    }

    // Soft ear contours beneath side locks
    const earHelix: Point[] = [
      [side * 0.070, 0.036, -0.016],
      [side * 0.079, 0.028, -0.010],
      [side * 0.081, 0.012, -0.005],
      [side * 0.077, -0.006, -0.004],
      [side * 0.071, -0.016, -0.005],
    ];
    face.tube(skin, earHelix, 0.0028, 16);
    face.ellipsoid(skin, [side * 0.073, -0.015, -0.005], [0.004, 0.0055, 0.0035], 14);
  }

  // Solid vermilion cushions with a cupid's bow and a dark seam.
  const mouthY = -0.0435;
  const mouthZ = surfaceZ(0, mouthY);
  const upperLip = new THREE.Mesh(lipCushion(true), lipSurface);
  upperLip.position.set(0, mouthY + 0.0020, mouthZ + 0.0010);
  upperLip.name = 'sculpted-upper-lip';
  head.add(upperLip);
  const lowerLip = new THREE.Mesh(lipCushion(false), lipSurface);
  lowerLip.position.set(0, mouthY - 0.0026, mouthZ + 0.0012);
  lowerLip.name = 'sculpted-lower-lip';
  head.add(lowerLip);
  face.tube(mouthMaterial, Array.from({ length: 25 }, (_, i): Point => {
    const t = i / 12 - 1;
    return [t * 0.0175, mouthY + t * t * 0.0012 + t * t * 0.0007, mouthZ + 0.0052 + (1 - t * t) * 0.0006];
  }), 0.00032, 24);
  for (const side of [-1, 1]) {
    const corner = new THREE.Mesh(new THREE.SphereGeometry(0.0012, 10, 8), mouthMaterial);
    corner.position.set(side * 0.0182, mouthY + 0.0004, mouthZ + 0.0038);
    corner.scale.set(1.1, 0.7, 0.8);
    head.add(corner);
    const nostril = new THREE.Mesh(new THREE.SphereGeometry(0.0015, 12, 8), caruncle);
    nostril.position.set(side * 0.0054, -0.0168, 0.0792);
    nostril.scale.set(1.1, 0.65, 0.7);
    nostril.rotation.z = side * 0.25;
    head.add(nostril);
  }

  // Hair remains real, closed geometry in both raster and path-traced views.
  addPortraitHair(head, headGeometry);

  head.updateMatrixWorld(true);
  const eyePoint = head.localToWorld(V(-0.0305, 0.019, 0.0685));
  return { actor, eyePoint };
}
