import * as THREE from 'three';
import { createSurface, fbm2D } from './textures';

/**
 * One eroded alpine massif rather than stacked billboards: a single height field
 * carries several peaks at different depths, so ridges overlap naturally and the
 * silhouette, snow line and aerial perspective all come from the same surface.
 */

interface Summit {
  x: number;
  z: number;
  height: number;
  radius: number;
  sharpness: number;
}

const SUMMITS: Summit[] = [
  // High massif: a main horn with shoulders, so the crest is not a single cone.
  { x: 34, z: -320, height: 58, radius: 96, sharpness: 1.5 },
  { x: -34, z: -304, height: 49, radius: 74, sharpness: 1.45 },
  { x: 112, z: -334, height: 44, radius: 82, sharpness: 1.4 },
  { x: -148, z: -302, height: 42, radius: 92, sharpness: 1.4 },
  { x: 224, z: -352, height: 30, radius: 104, sharpness: 1.35 },
  { x: -292, z: -360, height: 28, radius: 116, sharpness: 1.3 },
  // Mid ridge, darker and partly forested.
  { x: -66, z: -232, height: 30, radius: 86, sharpness: 1.45 },
  { x: 96, z: -242, height: 28, radius: 80, sharpness: 1.4 },
  { x: -222, z: -222, height: 23, radius: 92, sharpness: 1.35 },
  // Forested foothills close to the far bank.
  { x: -128, z: -186, height: 17, radius: 84, sharpness: 1.3 },
  { x: 24, z: -190, height: 19, radius: 92, sharpness: 1.3 },
  { x: 186, z: -196, height: 15, radius: 88, sharpness: 1.3 },
];

const WIDTH = 900;
const DEPTH = 300;
const CENTER_Z = -270;
const SEGMENTS_X = 420;
const SEGMENTS_Z = 140;
const SUN_DIRECTION = new THREE.Vector3(-0.40, 0.46, 0.79).normalize();
const smoothstep = THREE.MathUtils.smoothstep;
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const ridged = (value: number) => 1 - Math.abs(2 * value - 1);

/** Smooth cone envelope of every summit, with sharp saddles between them. */
function massifBase(x: number, z: number) {
  let height = 0;
  for (const summit of SUMMITS) {
    const distance = Math.hypot((x - summit.x) / summit.radius, (z - summit.z) / (summit.radius * 1.15));
    height = Math.max(height, summit.height * Math.pow(Math.max(0, 1 - distance), summit.sharpness));
  }
  // A broad shoulder ties the isolated cones into one range.
  return height + 8 * Math.exp(-(((z + 300) / 150) ** 2)) * (1 - smoothstep(Math.abs(x), 250, 430));
}

function buildMassif() {
  const geometry = new THREE.PlaneGeometry(WIDTH, DEPTH, SEGMENTS_X, SEGMENTS_Z).rotateX(-Math.PI / 2);
  const position = geometry.attributes.position;
  const seed = 913;
  const heights = new Float32Array(position.count);

  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), localZ = position.getZ(i), worldZ = localZ + CENTER_Z;
    const u = (x + WIDTH / 2) / WIDTH, v = (localZ + DEPTH / 2) / DEPTH;
    const base = massifBase(x, worldZ);
    // Domain warp bends the fractal ridges, avoiding a symmetrical cone.
    const warp = (fbm2D(u * 6, v * 4, 6, 4, seed, 4) - 0.5) * 54;
    // Ridged multifractal: broad spurs first, then crags and fine rock detail.
    let ridgeSum = 0, amplitude = 1, norm = 0;
    for (let octave = 0; octave < 5; octave++) {
      const frequency = 5 * 2 ** octave;
      const sample = ridged(fbm2D(u * frequency + warp * 0.004, v * frequency * 0.62,
        frequency, Math.round(frequency * 0.62), seed + octave * 17, 2));
      ridgeSum += sample * amplitude;
      norm += amplitude;
      amplitude *= 0.52;
    }
    ridgeSum /= norm;
    const gully = Math.pow(ridged(fbm2D(u * 36, v * 22, 36, 22, seed + 17, 3)), 4);
    const carve = base * gully * 0.14;
    const emergence = smoothstep(localZ, -DEPTH / 2, -DEPTH / 2 + 26) * (1 - smoothstep(localZ, DEPTH / 2 - 30, DEPTH / 2));
    const height = Math.max(-1.4, base * (0.48 + ridgeSum * 1.05) - carve) * emergence - 1.4;
    position.setXYZ(i, x, height, localZ);
    heights[i] = height;
  }
  geometry.computeVertexNormals();
  const normal = geometry.attributes.normal;

  const colors: number[] = [];
  const rockDark = new THREE.Color('#101211');
  const rockMid = new THREE.Color('#1b1915');
  const rockLight = new THREE.Color('#2b251d');
  const forest = new THREE.Color('#0a1207');
  const meadow = new THREE.Color('#34321f');
  const snowLit = new THREE.Color('#9fadb3');
  const snowShade = new THREE.Color('#596f82');
  const haze = new THREE.Color('#a9c7de');
  const color = new THREE.Color(), snow = new THREE.Color(), rock = new THREE.Color();

  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i) + CENTER_Z, y = heights[i];
    const u = (x + WIDTH / 2) / WIDTH, v = (position.getZ(i) + DEPTH / 2) / DEPTH;
    const nx = normal.getX(i), ny = normal.getY(i), nz = normal.getZ(i);

    // Sedimentary bands and bleached ribs.
    const strata = 0.5 + 0.5 * Math.sin(y * 0.55 + fbm2D(u * 9, v * 6, 9, 6, seed + 23, 3) * 5.5);
    const band = fbm2D(u * 13, v * 8, 13, 8, seed + 29, 2);
    rock.copy(rockDark).lerp(rockMid, strata * 0.75);
    rock.lerp(rockLight, clamp01(band * 1.3 - 0.3) * 0.5);
    const sunFacing = nx * SUN_DIRECTION.x + ny * SUN_DIRECTION.y + nz * SUN_DIRECTION.z;
    rock.offsetHSL(0, 0, sunFacing * 0.035);

    // Meadow at the toe, dark conifer belt, then bare rock.
    const meadowTint = 1 - smoothstep(y, 0.5, 4);
    const forestTint = smoothstep(y, 1.5, 6) * (1 - smoothstep(y, 20, 29));
    const forestNoise = fbm2D(u * 220, v * 44, 220, 44, seed + 37, 3);
    color.copy(rock)
      .lerp(forest, forestTint * (0.45 + forestNoise * 0.55))
      .lerp(meadow, meadowTint * 0.9);

    // Snow accumulates above the snow line on ledges, and fills the couloirs.
    const gully = Math.pow(ridged(fbm2D(u * 36, v * 22, 36, 22, seed + 17, 3)), 3);
    const snowLine = 54 + (fbm2D(u * 17, v * 10, 17, 10, seed + 31, 4) - 0.5) * 10 - gully * 7;
    const ridge1 = ridged(fbm2D(u * 15 + (fbm2D(u * 6, v * 4, 6, 4, seed, 4) - 0.5) * 0.216, v * 9, 15, 9, seed + 3, 4));
    let coverage = smoothstep(y, snowLine, snowLine + 5) * smoothstep(ny, 0.70, 0.88);
    coverage = Math.max(coverage, gully * smoothstep(y, snowLine - 10, snowLine) * smoothstep(ny, 0.52, 0.72) * 0.45);
    coverage = Math.max(coverage, smoothstep(y, snowLine + 8, snowLine + 16) * 0.10);
    // Wind strips snow from exposed ribs, so rock stays visible inside the snowfields.
    coverage *= 0.12 + 0.88 * (1 - ridge1);
    // South-facing walls shed snow first; shaded gullies keep their fill longer.
    coverage *= 0.40 + 0.60 * clamp01(0.5 - sunFacing * 0.5);

    snow.copy(snowShade).lerp(snowLit, clamp01(0.26 + ny * 0.62 + sunFacing * 0.2));
    snow.lerp(snowShade, clamp01(-sunFacing) * 0.3 + gully * 0.15);
    color.lerp(snow, coverage);

    // Baked relief shading and drifting cloud shadows give the distant range depth
    // that a single frontal sun cannot provide at this scale.
    const shade = clamp01(sunFacing * 0.5 + 0.5);
    color.multiplyScalar(0.62 + shade * 0.38);
    const cloudShadow = fbm2D(u * 3.1, v * 2.2, 3, 2, seed + 53, 3);
    color.multiplyScalar(0.88 + cloudShadow * 0.14);

    // Aerial perspective with distance from the camera's side of the lake.
    const distance = Math.hypot(x - 1.8, z - 18);
    color.lerp(haze, clamp01(smoothstep(distance, 220, 520) * 0.3));

    colors.push(color.r, color.g, color.b);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  return geometry;
}

/** Build the massif with a finely tiled rock normal map. */
export function addAlpineMassif(parent: THREE.Object3D) {
  const rockSurface = createSurface({
    size: 256, repeat: [120, 40], normalStrength: 2.6,
    height: (u, v) => fbm2D(u, v, 22, 10, 733, 4) * 0.55
      + ridged(fbm2D(u, v, 64, 26, 737, 3)) * 0.3
      + fbm2D(u, v, 150, 70, 739, 2) * 0.15,
    color: (_u, _v, h) => [0.36 + h * 0.22, 0.35 + h * 0.21, 0.32 + h * 0.19],
  });
  const material = new THREE.MeshStandardMaterial({
    vertexColors: true, roughness: 0.97, metalness: 0,
    normalMap: rockSurface.normalMap, normalScale: new THREE.Vector2(0.34, 0.34),
    envMapIntensity: 0.4,
  });
  const mesh = new THREE.Mesh(buildMassif(), material);
  mesh.name = 'eroded-alpine-massif';
  mesh.position.z = CENTER_Z;
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
