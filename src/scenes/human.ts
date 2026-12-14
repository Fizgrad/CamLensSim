import { skinResponse } from './portraitMaterials';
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
      // Tension creases fan out from the tucked waist and relax above it.
      const waist = Math.exp(-(((p.x - 1.08) / 0.094) ** 2));
      const fold = folds ? 1 + Math.sin(a * folds + t * 1.5) * 0.012
        + waist * (0.022 * Math.sin(17 * a + 4 * t) + 0.018 * Math.sin(51 * t + 4 * Math.cos(a))) : 1;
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

/** A point on the almond-shaped lid opening, in eye-local coordinates. */
function lidPoint(upper: boolean, u: number, radius: number, side: number) {
  const limit = Math.pow(Math.max(0, 1 - (u / 0.94) ** 2), 0.62);
  const outward = side * u;
  const v = (upper ? 0.353 - outward * 0.052 : -0.248 - outward * 0.04) * limit
    + 0.071 * outward - 0.032;
  const z = Math.sqrt(Math.max(0, 1 - u * u - v * v)) * radius;
  return new THREE.Vector3(u * radius, v * radius, z);
}

/** A skin bridge from the eyeball rim to the socket rim. Unlike a sphere shell,
 * it sits in front of the deep socket and therefore actually covers the sclera. */
function eyelidSheet(center: THREE.Vector3, radius: number, upper: boolean,
  surfaceZ: (x: number, y: number, normal?: THREE.Vector3, tint?: THREE.Color) => number) {
  const rows = 10, cols = 48;
  const positions: number[] = [], uvs: number[] = [], indices: number[] = [];
  const outerX = 0.0210, outerY = upper ? 0.0105 : 0.0115;
  const colors: number[] = [];
  const tone = new THREE.Color(), skinTone = new THREE.Color('#e4ae9c');
  const rimTone = new THREE.Color(upper ? '#ad685e' : '#cf897f');
  const side = Math.sign(center.x);
  // Each column shares one socket sample. Carry the facial normal into the
  // eyelid so there is no flat patch of light around the eye.
  const columns = Array.from({ length: cols + 1 }, (_, c) => {
    const u = -0.94 + (c / cols) * 1.88;
    const inner = lidPoint(upper, u, radius + 0.0002, side);
    const ox = u * outerX;
    const oy = (upper ? 1 : -1) * outerY * Math.sqrt(1 - (u * 0.98) ** 2)
      + (upper ? 0.0012 : -0.0012) + side * u * 0.001;
    const normal = new THREE.Vector3();
    const tint = skinTone.clone();
    const oz = surfaceZ(center.x + ox, center.y + oy, normal, tint) - center.z - 0.00055;
    if (upper) normal.negate();
    return { inner, ox, oy, oz, normal, tint };
  });
  for (let r = 0; r <= rows; r++) for (let c = 0; c <= cols; c++) {
    const t = r / rows;
    const { inner, ox, oy, oz, tint } = columns[c];
    const bulge = (upper ? 0.0004 : 0.0002) * Math.sin(Math.PI * t);
    const x = THREE.MathUtils.lerp(inner.x, ox, t);
    const y = THREE.MathUtils.lerp(inner.y, oy, t) + (upper ? 0.0002 : -0.0001) * Math.sin(Math.PI * t);
    const z = THREE.MathUtils.lerp(inner.z, oz, t) + bulge;
    positions.push(x, y, z);
    uvs.push(c / cols, t);
    const fold = upper ? 0.24 * Math.exp(-(((t - 0.39) / 0.11) ** 2)) : 0;
    tone.copy(skinTone).lerp(rimTone, 0.64 * (1 - t) ** 2 + fold);
    tone.lerp(tint, THREE.MathUtils.smoothstep(t, 0.2, 0.86));
    colors.push(tone.r, tone.g, tone.b);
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
  // Blend the lid shading into the socket along the outer edge.
  const normals = geometry.attributes.normal;
  const normal = new THREE.Vector3();
  const forward = new THREE.Vector3(0, 0, upper ? -1 : 1);
  for (let i = 0; i < normals.count; i++) {
    const t = uvs[i * 2 + 1];
    normal.fromBufferAttribute(normals, i).lerp(forward, 0.51).normalize();
    const socket = columns[i % (cols + 1)].normal;
    normal.lerp(socket, THREE.MathUtils.smoothstep(t, 0.1, 0.78)).normalize();
    normals.setXYZ(i, normal.x, normal.y, normal.z);
  }
  return geometry;
}

/** Closed rim curve following the lid opening. */
function lidRimCurve(radius: number, side: number) {
  const points: THREE.Vector3[] = [];
  for (let i = 0; i <= 40; i++) points.push(lidPoint(true, -0.94 + i / 40 * 1.88, radius, side));
  for (let i = 40; i >= 0; i--) points.push(lidPoint(false, -0.94 + i / 40 * 1.88, radius, side));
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

export const headRotation = new THREE.Euler(-0.045, 0.24, 0.145);

export function createPortraitModel() {
  const actor = new THREE.Group();
  actor.name = 'academy-model';

  // ---------------------------------------------------------------- skin ---
  const pores = createSurface({ size: 256, normalStrength: 0.3,
    height: (u, v) => fbm2D(u, v, 110, 110, 82) * 0.6 + fbm2D(u, v, 24, 24, 91) * 0.1,
    color: (_u, _v, h) => [0.96 + h * 0.025, 0.96 + h * 0.022, 0.96 + h * 0.02],
  });
  const skin = new THREE.MeshPhysicalMaterial({ ...pores, color: '#e3ae98', roughness: 0.61,
    normalScale: new THREE.Vector2(0.18, 0.18), sheen: 0.09, sheenColor: new THREE.Color('#e9ac98'), sheenRoughness: 0.85 });
  const faceSkin = skin.clone();
  faceSkin.color.set('#ffffff');
  faceSkin.vertexColors = true;
  skinResponse(skin);
  skinResponse(faceSkin);
  const browMaterial = new THREE.MeshStandardMaterial({ color: '#492f29', roughness: 0.6 });
  const sclera = new THREE.MeshPhysicalMaterial({ color: '#c8b8ad', roughness: 0.32, clearcoat: 0.25 });
  const limbalRing = new THREE.MeshPhysicalMaterial({ color: '#1e1410', roughness: 0.25, clearcoat: 0.8 });
  const irisFibers = createSurface({
    size: 128, normalStrength: 0.18,
    height: (u, v) => fbm2D(u, v, 74, 5, 125, 2),
    color: (_u, v, h) => {
      const light = (0.64 + h * 0.62) * (1 - 0.45 * THREE.MathUtils.smoothstep(1 - v, 0.78, 1));
      return [0.32 * light, 0.19 * light, 0.11 * light];
    },
  });
  const iris = new THREE.MeshPhysicalMaterial({ ...irisFibers, roughness: 0.22, clearcoat: 0.85 });
  const pupil = new THREE.MeshPhysicalMaterial({ color: '#070605', roughness: 0.04, clearcoat: 1 });
  const eyeSpark = new THREE.MeshBasicMaterial({ color: '#fffdf8' });
  const eyeSparkSoft = new THREE.MeshBasicMaterial({ color: '#d2e4f0', transparent: true, opacity: 0.65 });
  const caruncle = new THREE.MeshStandardMaterial({ color: '#dc9089', roughness: 0.45 });
  const nails = new THREE.MeshPhysicalMaterial({ color: '#e5b8aa', roughness: 0.38, clearcoat: 0.3 });

  // -------------------------------------------------------------- fabrics ---
  const cotton = createSurface({ size: 192, repeat: [8, 12], normalStrength: 0.55,
    height: (u, v) => 0.5 + Math.sin(u * Math.PI * 48) * 0.2 + Math.sin(v * Math.PI * 48) * 0.2,
    color: (_u, _v, h) => [0.95 + h * 0.04, 0.945 + h * 0.04, 0.925 + h * 0.04],
  });
  const blouse = new THREE.MeshPhysicalMaterial({ ...cotton, color: '#fbfaf4', roughness: 0.86,
    normalScale: new THREE.Vector2(0.12, 0.12), sheen: 0.35, sheenRoughness: 0.92, side: THREE.DoubleSide });
  const knit = createSurface({ size: 256, repeat: [9, 5], normalStrength: 1.4,
    height: (u, v) => {
      const rib = Math.cos(u * 32 * Math.PI);
      return 0.5 + rib * 0.14 + 0.17 * Math.cos(v * 40 * Math.PI + 2 * rib);
    },
    color: (_u, _v, h) => [0.87 + h * 0.13, 0.85 + h * 0.15, 0.83 + h * 0.17],
  });
  const vest = new THREE.MeshPhysicalMaterial({ ...knit, color: '#e8afbb', roughness: 0.91,
    normalScale: new THREE.Vector2(0.38, 0.38), sheen: 0.65, sheenColor: new THREE.Color('#ffe1da'),
    sheenRoughness: 0.86, side: THREE.DoubleSide });
  const twill = createSurface({ size: 192, repeat: [16, 8], normalStrength: 1.4,
    height: (u, v) => 0.5 + Math.sin((u * 26 + v * 8) * Math.PI) * 0.35,
    color: (_u, _v, h) => [0.085 + h * 0.03, 0.10 + h * 0.035, 0.17 + h * 0.05],
  });
  const navy = new THREE.MeshPhysicalMaterial({ ...twill, color: '#f2f4ff', roughness: 0.86,
    normalScale: new THREE.Vector2(0.22, 0.22), sheen: 0.35, sheenRoughness: 0.9, side: THREE.DoubleSide });
  const navyDark = new THREE.MeshPhysicalMaterial({ ...twill, color: '#d9dbea', roughness: 0.9,
    normalScale: new THREE.Vector2(0.22, 0.22), side: THREE.DoubleSide });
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
  for (const material of [iris, pupil, eyeSpark, eyeSparkSoft]) material.userData.surface = 'eye';
  const torso = new THREE.Group();
  torso.rotation.y = -0.06;
  actor.add(torso);
  const upper = createModeling(torso);
  upper.mesh(garment([[0.985, 0.122, 0.080], [1.045, 0.112, 0.076], [1.10, 0.104, 0.072],
    [1.16, 0.108, 0.076], [1.23, 0.126, 0.090], [1.29, 0.142, 0.100],
    [1.34, 0.146, 0.092], [1.391, 0.116, 0.058], [1.425, 0.046, 0.040]], 10, 0, 0.016),
    vest).name = 'tailored-continuous-torso';
  // Ribbed neck binding and a cream shirt collar under the sleeveless knit.
  upper.mesh(garment([[1.397, 0.095, 0.056], [1.418, 0.069, 0.049],
    [1.428, 0.050, 0.044]], 24), vest).name = 'ribbed-neckline';
  upper.mesh(garment([[1.422, 0.049, 0.043], [1.444, 0.047, 0.046],
    [1.451, 0.047, 0.046]], 12), blouse);
  for (const side of [-1, 1]) {
    upper.ellipsoid(vest, [side * 0.116, 1.359, 0.002], [0.052, 0.047, 0.064], 32);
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
  for (const side of [-1, 1]) {
    const shoulder = V(side * 0.15, 1.36, 0);
    const elbow = V(side * 0.194, 1.113, -0.035);
    const wrist = V(side * 0.17, 0.906, 0.096);
    const along = (t: number) => elbow.clone().lerp(wrist, t);
    // Loose sleeves gather at the elbow and taper into a fitted cuff.
    const sleeve = anatomy(actor, [shoulder.clone().add(V(0, 0.034, 0)), shoulder,
      shoulder.clone().lerp(elbow, 0.32), shoulder.clone().lerp(elbow, 0.87),
      elbow, along(0.12), along(0.66), along(0.82), along(0.89), wrist],
      [[0.016, 0.02], [0.053, 0.058], [0.055, 0.060], [0.043, 0.046],
       [0.048, 0.048], [0.042, 0.043], [0.043, 0.045], [0.046, 0.046],
       [0.027, 0.029], [0.023, 0.024]], blouse, 'soft-tailored-sleeve');
    // Pinched fabric at the sleeve head, relaxing towards the elbow.
    const { position, normal, uv } = sleeve.geometry.attributes;
    const v = new THREE.Vector3(), n = new THREE.Vector3();
    for (let i = 0; i < position.count; i++) {
      const angle = uv.getX(i) * 2 * Math.PI, t = uv.getY(i);
      const pleat = Math.sin(angle * 9 + 3 * t) + 0.36 * Math.sin(angle * 15 - 7 * t);
      const depth = (0.0026 * Math.sin(t * Math.PI) + 0.0011 * Math.sin(17 * t)) * pleat;
      v.fromBufferAttribute(position, i).addScaledVector(n.fromBufferAttribute(normal, i), depth);
      position.setXYZ(i, v.x, v.y, v.z);
    }
    sleeve.geometry.computeVertexNormals();
    anatomy(actor, [along(0.87), along(0.93), wrist], [[0.029, 0.031], [0.027, 0.028],
      [0.026, 0.027]], blouse, 'shirt-cuff');
    articulatedHand(actor, wrist, wrist.clone().sub(elbow).normalize(), skin, nails, false);
  }

  // Turn the body independently to preserve the world-space eye landmark.
  const body = new THREE.Group();
  body.add(...actor.children.slice());
  body.rotation.y = 1.33;
  actor.add(body);

  // ---------------------------------------------------------------- neck ---
  anatomy(actor, [V(0, 1.421, 0), V(0, 1.455, -0.002), V(0, 1.491, -0.005),
    V(0, 1.526, -0.009)], [[0.041, 0.04], [0.035, 0.036], [0.034, 0.037],
    [0.04, 0.043]], skin, 'portrait-neck');

  // ---------------------------------------------------------------- head ---
  const head = new THREE.Group();
  head.name = 'portrait-head';
  head.position.set(0, 1.556, 0.014);
  head.rotation.copy(headRotation);
  actor.add(head);
  const face = createModeling(head);
  const headGeometry = anatomicalHead();
  face.mesh(headGeometry, faceSkin).name = 'anatomical-face';

  // Sample the skin beneath each brow and around each eyelid.
  const probe = new THREE.Mesh(headGeometry, faceSkin);
  probe.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster();
  const surfaceZ = (x: number, y: number, normal?: THREE.Vector3, tint?: THREE.Color) => {
    raycaster.set(V(x, y, 0.25), V(0, 0, -1));
    const hit = raycaster.intersectObject(probe, false)[0];
    if (normal) normal.copy(hit?.normal ?? V(0, 0, 1)).normalize();
    if (tint && hit?.face && hit.barycoord) {
      const { a, b, c } = hit.face;
      const rgb = THREE.Triangle.getInterpolatedAttribute(headGeometry.attributes.color,
        a, b, c, hit.barycoord, new THREE.Vector3());
      tint.setRGB(rgb.x, rgb.y, rgb.z);
    }
    return hit ? hit.point.z : 0.06;
  };
  const lidSkin = skin.clone();
  lidSkin.color.set('#ffffff');
  lidSkin.vertexColors = true;
  lidSkin.side = THREE.DoubleSide;
  const lashMaterial = new THREE.MeshStandardMaterial({ color: '#1b1310', roughness: 0.5 });
  const lidEdge = skin.clone();
  lidEdge.color.set('#b57869');
  lidEdge.vertexColors = false;
  const browHair = browMaterial.clone();
  browHair.roughness = 0.62;
  const browRandom = seededRandom(90210);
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
    const limbal = new THREE.Mesh(new THREE.SphereGeometry(R + 0.0001, 40, 12, 0, Math.PI * 2, 0, 0.505).rotateX(Math.PI / 2), limbalRing);
    limbal.rotation.set(0.014, -0.235 - side * 0.022, 0);
    eyeGroup.add(limbal);
    const irisCap = new THREE.Mesh(new THREE.SphereGeometry(R + 0.0002, 96, 16, 0, Math.PI * 2, 0, 0.475).rotateX(Math.PI / 2), iris);
    irisCap.rotation.copy(limbal.rotation);
    eyeGroup.add(irisCap);
    const pupilCap = new THREE.Mesh(new THREE.SphereGeometry(R + 0.0003, 28, 8, 0, Math.PI * 2, 0, 0.263).rotateX(Math.PI / 2), pupil);
    pupilCap.rotation.copy(limbal.rotation);
    eyeGroup.add(pupilCap);
    const spark = new THREE.Mesh(new THREE.SphereGeometry(0.0007, 12, 8), eyeSpark);
    spark.position.set(-0.0034, 0.00165, R - 0.00024);
    eyeGroup.add(spark);
    const spark2 = new THREE.Mesh(new THREE.SphereGeometry(0.00034, 8, 6), eyeSparkSoft);
    spark2.position.set(-0.0004, -0.0021, R + 0.00012);
    eyeGroup.add(spark2);

    // Skin lid shell with a real opening, a rounded rim and a lash line.
    const lidRadius = R + 0.00065;
    for (const upper of [true, false]) {
      const lid = new THREE.Mesh(eyelidSheet(center, lidRadius, upper, surfaceZ), lidSkin);
      lid.name = upper ? 'sculpted-upper-lid' : 'sculpted-lower-lid';
      eyeGroup.add(lid);
    }
    const rim = new THREE.Mesh(new THREE.TubeGeometry(lidRimCurve(lidRadius + 0.0002, side), 120, 0.00035, 8, true), lidEdge);
    eyeGroup.add(rim);
    const lashLine: Point[] = [];
    for (let i = 0; i <= 24; i++) {
      const p = lidPoint(true, -0.88 + i / 24 * 1.76, lidRadius + 0.0003, side);
      lashLine.push([p.x, p.y + 0.0005, p.z + 0.0003]);
    }
    const lashCurve = new THREE.CatmullRomCurve3(lashLine.map(([x, y, z]) => V(x, y, z)));
    eyeGroup.add(new THREE.Mesh(new THREE.TubeGeometry(lashCurve, 48, 0.00062, 6, false), lashMaterial));

    // Individual upper lashes, longest towards the outer corner.
    for (let i = 0; i < 15; i++) {
      const u = side * (-0.65 + (i / 14) * 1.51);
      const p = lidPoint(true, u, lidRadius + 0.0003, side);
      const outward = side * u;
      const length = 0.0014 + Math.max(0, outward) * 0.0019 + browRandom() * 0.0004;
      const lash = strand([
        [p.x, p.y + 0.0002, p.z],
        [p.x + side * 0.0012, p.y + length * 0.55, p.z + 0.0012],
        [p.x + side * 0.0022, p.y + length, p.z + 0.0010],
        [p.x + side * 0.0030, p.y + length * 1.25, p.z + 0.0002],
      ], 0.00014, lashMaterial, 5);
      eyeGroup.add(lash);
    }
    // Lower lashes are shorter and point down.
    for (let i = 0; i < 5; i++) {
      const u = -0.45 + (i / 4) * 0.9;
      const p = lidPoint(false, u, lidRadius + 0.0002, side);
      eyeGroup.add(strand([
        [p.x, p.y - 0.0001, p.z],
        [p.x + side * 0.0008, p.y - 0.001, p.z + 0.0008],
        [p.x + side * 0.0014, p.y - 0.0018, p.z + 0.0004],
      ], 0.000092, lashMaterial, 4));
    }

    // Pink caruncle at the inner corner.
    const caruncleMesh = new THREE.Mesh(new THREE.SphereGeometry(0.0017, 14, 10), caruncle);
    caruncleMesh.position.set(-side * 0.0112, -0.0002, 0.0058);
    caruncleMesh.scale.set(0.8, 1.1, 0.7);
    eyeGroup.add(caruncleMesh);

    // A softly tapered arch with short upright inner hairs and swept tails.
    const brow = (t: number) => {
      const x = side * (0.012 + 0.04 * t);
      const y = 0.033 + 0.0034 * Math.sin(t * Math.PI) - 0.0014 * t;
      return V(x, y, surfaceZ(x, y) + 0.00032);
    };
    const arch = Array.from({ length: 17 }, (_, i) => brow(i / 16));
    anatomy(head, arch, arch.map((_, i) => {
      const t = i / 16;
      const width = 0.0001 + (1 - t ** 2) * (0.00057 + 0.00075 * Math.sin(Math.PI * t));
      return [width, width * 0.55];
    }), browMaterial, 'tapered-eyebrow');
    for (let i = 0; i < 24; i++) {
      const t = i / 24;
      const root = brow(t);
      root.y += (browRandom() - 0.5) * 0.0017;
      const tip = brow(Math.min(1, t + 0.056 + 0.086 * t));
      tip.y += (0.0018 + 0.001 * browRandom()) * (1 - t);
      const mid = root.clone().lerp(tip, 0.5);
      mid.y += 0.00044;
      mid.z += 0.00046;
      head.add(strand([root.toArray(), mid.toArray(), tip.toArray()], 0.00017, browHair, 4));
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

  // Hair remains real, closed geometry in both raster and path-traced views.
  addPortraitHair(head, headGeometry);

  head.updateMatrixWorld(true);
  const eyePoint = head.localToWorld(V(-0.0305, 0.019, 0.0685));
  return { actor, eyePoint };
}
