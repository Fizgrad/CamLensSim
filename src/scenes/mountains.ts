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
  { x: 34, z: -320, height: 51, radius: 100, sharpness: 1.5 },
  { x: -34, z: -304, height: 36, radius: 74, sharpness: 1.45 },
  { x: 112, z: -334, height: 44, radius: 82, sharpness: 1.4 },
  { x: -148, z: -302, height: 42, radius: 92, sharpness: 1.4 },
  { x: 224, z: -352, height: 30, radius: 104, sharpness: 1.35 },
  { x: -292, z: -360, height: 28, radius: 116, sharpness: 1.3 },
  // Mid ridge, darker and partly forested.
  { x: -66, z: -232, height: 22, radius: 86, sharpness: 1.45 },
  { x: 96, z: -242, height: 27, radius: 80, sharpness: 1.4 },
  { x: -222, z: -222, height: 23, radius: 92, sharpness: 1.35 },
  // Forested foothills close to the far bank.
  { x: -128, z: -186, height: 17, radius: 84, sharpness: 1.3 },
  { x: 24, z: -190, height: 10, radius: 92, sharpness: 1.3 },
  { x: 186, z: -196, height: 15, radius: 88, sharpness: 1.3 },
];

const WIDTH = 900;
const DEPTH = 300;
const CENTER_Z = -270;
const SEGMENTS_X = 600;
const SEGMENTS_Z = 194;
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
  const channels = new Float32Array(position.count);
  const heights = new Float32Array(position.count);

  for (let i = 0; i < position.count; i++) {
    // Concentrate samples along the central skyline without shrinking the range.
    const horizontal = position.getX(i) / (WIDTH / 2);
    const x = WIDTH / 2 * horizontal * (0.57 + 0.43 * horizontal ** 2), localZ = position.getZ(i), worldZ = localZ + CENTER_Z;
    const u = (x + WIDTH / 2) / WIDTH, v = (localZ + DEPTH / 2) / DEPTH;

    // Domain warp bends the fractal ridges, avoiding a symmetrical cone.
    const warp = (fbm2D(u, v, 12, 5, seed, 4) - 0.5) * 54;
    const base = massifBase(x + warp * 0.55, worldZ);
    // Ridged multifractal: broad spurs first, then crags and fine rock detail.
    let ridgeSum = 0, amplitude = 1, norm = 0;
    for (let octave = 0; octave < 5; octave++) {
      const frequency = 14 * 2 ** octave;
      const sample = ridged(fbm2D(u + warp * 0.001, v,
        frequency, Math.round(frequency * 0.44), seed + octave * 17, 2));
      ridgeSum += sample * amplitude;
      norm += amplitude;
      amplitude *= 0.52;
    }
    ridgeSum /= norm;
    const gully = Math.pow(ridged(fbm2D(u + warp * 0.0008, v, 82, 13, seed + 17, 3)), 4);
    channels[i] = gully;
    // Deep striations descend obliquely from exposed upper ridges.
    const fracture = ridged(fbm2D(u + 0.034 * v + 0.00027 * warp, v, 148, 24, 732, 3));
    const carve = base * gully * 0.14 + smoothstep(base, 17, 43) * fracture ** 3 * 3.5;
    const emergence = smoothstep(localZ, -DEPTH / 2, -DEPTH / 2 + 26) * (1 - smoothstep(localZ, DEPTH / 2 - 30, DEPTH / 2));
    const height = Math.max(-1.4, base * (0.68 + ridgeSum * 0.66) - carve) * emergence - 1.4;
    position.setXYZ(i, x, height, localZ);
    heights[i] = height;
  }
  geometry.computeVertexNormals();
  const normal = geometry.attributes.normal;

  const colors: number[] = [];
  const rockDark = new THREE.Color('#101211');
  const rockMid = new THREE.Color('#394558');
  const rockLight = new THREE.Color('#2b251d');
  const forest = new THREE.Color('#21372d');
  const meadow = new THREE.Color('#34321f');
  const snowLit = new THREE.Color('#e6eef2');
  const snowShade = new THREE.Color('#7795b4');
  const haze = new THREE.Color('#a9c7de');
  const color = new THREE.Color(), snow = new THREE.Color(), rock = new THREE.Color();

  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), z = position.getZ(i) + CENTER_Z, y = heights[i];
    const u = (x + WIDTH / 2) / WIDTH, v = (position.getZ(i) + DEPTH / 2) / DEPTH;
    const nx = normal.getX(i), ny = normal.getY(i), nz = normal.getZ(i);

    // Sedimentary bands and bleached ribs.
    const strata = 0.5 + 0.5 * Math.sin(y * 0.55 + fbm2D(u, v, 9, 6, seed + 23, 3) * 5.5);
    const band = fbm2D(u, v, 13, 8, seed + 29, 2);
    rock.copy(rockDark).lerp(rockMid, strata * 0.75);
    rock.lerp(rockLight, clamp01(band * 1.3 - 0.3) * 0.5);
    const sunFacing = nx * SUN_DIRECTION.x + ny * SUN_DIRECTION.y + nz * SUN_DIRECTION.z;
    rock.offsetHSL(0, 0, sunFacing * 0.035);

    // Meadow at the toe, dark conifer belt, then bare rock.
    const meadowTint = 1 - smoothstep(y, 0.5, 4);
    const forestTint = smoothstep(y, 1.5, 6) * (1 - smoothstep(y, 20, 29));
    const forestNoise = fbm2D(u, v, 220, 44, seed + 37, 3);
    color.copy(rock)
      .lerp(forest, forestTint * (0.45 + forestNoise * 0.55))
      .lerp(meadow, meadowTint * 0.9);

    // Snow accumulates above the snow line on ledges, and fills the couloirs.
    const gully = channels[i];
    const snowLine = 34 + (fbm2D(u, v, 17, 10, seed + 31, 4) - 0.5) * 10 - gully * 7;
    // Deep channels retain snow below the main line. High, steep ribs
    // still expose rock between the snowfields.
    const altitude = smoothstep(y, snowLine - 4, snowLine + 12);
    const retention = ny + 0.20 * gully + 0.085 * altitude - 0.09 * sunFacing;
    const coverage = altitude * smoothstep(retention, 0.54, 0.89);

    snow.copy(snowShade).lerp(snowLit, clamp01(0.26 + ny * 0.62 + sunFacing * 0.2));
    snow.lerp(snowShade, clamp01(-sunFacing) * 0.3 + gully * 0.15);
    color.lerp(snow, coverage);

    // Baked relief shading and drifting cloud shadows give the distant range depth
    // that a single frontal sun cannot provide at this scale.
    const shade = clamp01(sunFacing * 0.5 + 0.5);
    color.multiplyScalar(0.62 + shade * 0.38);
    const cloudShadow = fbm2D(u, v, 3, 2, seed + 53, 3);
    color.multiplyScalar(0.88 + cloudShadow * 0.14);

    // Aerial perspective with distance from the camera's side of the lake.
    const distance = Math.hypot(x - 1.8, z - 18);
    color.lerp(haze, clamp01(smoothstep(distance, 220, 520) * 0.3));

    const mist = Math.exp(-(((y - 18 - cloudShadow * 6) / 6) ** 2));
    color.lerp(haze, mist * 0.135 * smoothstep(distance, 215, 310));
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
