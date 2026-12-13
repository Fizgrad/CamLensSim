import { applyAfternoonSky, positionAfternoonSun } from './afternoonSky';
import { addVisibleSun } from './sunlight';
import { addStreetLamp } from './fixtures';
import * as THREE from 'three';
import { DEFAULT_POSE_LIMITS } from '../domain/camera';
import type { SceneDefinition } from './types';
import { createModeling, disposeScene, type Point } from './modeling';
import { createPortraitModel, headRotation } from './human';
import { barkMaterial, branchGeometry, cherryTree, blossomGeometry, foliageMaterial, leafSpray, meadow } from './botanical';
import { makeBroadleafTree, seededRandom } from './helpers';
import { createSurface, fbm2D } from './textures';

const eye = new THREE.Vector3(-0.0305, 0.019, 0.0685)
  .applyEuler(headRotation).add(new THREE.Vector3(0, 1.556, 0.014));
const eyePoint = { x: eye.x, y: eye.y, z: eye.z };

export const portraitScene: SceneDefinition = {
  id: 'portrait', name: '室外人像', subtitle: 'SPRING PORTRAIT · CLEAR AFTERNOON 16:00',
  defaultPose: { x: -0.08, y: 1.51, z: 1.46, yawDeg: -3.2, pitchDeg: -0.4 },
  cameraNear: 0.035, cameraFar: 65,
  poseLimits: { ...DEFAULT_POSE_LIMITS, minX: -6, maxX: 6, minZ: -3, maxZ: 9 },
  defaultFocusPoint: eyePoint,
  landmarks: [
    { id: 'eyes', label: '人物 · 眼睛', position: eyePoint },
    { id: 'shoulder', label: '近景 · 衣袖', position: { x: -0.036, y: 1.34, z: 0.146 } },
    { id: 'blossom', label: '樱花枝', position: { x: -0.6, y: 1.92, z: -0.7 } },
    { id: 'path', label: '远景 · 林荫步道', position: { x: 0.9, y: 0.06, z: -7.5 } },
  ],
  create() {
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog('#c5d9dc', 24, 60);
    const sky = applyAfternoonSky(scene, 'portrait');

    const { mesh } = createModeling(scene);
    const { actor } = createPortraitModel();
    scene.add(actor);
    const bark = barkMaterial(145);
    const green = foliageMaterial();
    // The canopy sits behind and above the subject, leaving the eye ray unobstructed.
    for (const [x, z, height, seed] of [[-1.28, -1.65, 3.2, 714], [0.90, -3.2, 3.1, 862], [-0.4, -5.8, 3.3, 937]] as const) {
      const tree = cherryTree(seed, height, bark);
      tree.position.set(x, -0.30, z);
      tree.rotation.y = seed * 0.04;
      scene.add(tree);
    }
    for (let i = 0; i < 4; i++) {
      const tree = makeBroadleafTree(4.5 + i * 0.5, 822 + i, bark, green);
      tree.position.set(i % 2 ? 3.5 : -3, 0, -5 - i * 3);
      scene.add(tree);
    }
    const bough: Point[] = [[-1.3, 1.14, -1.65], [-0.58, 1.62, -1.16], [0, 1.99, -1.0], [1.3, 2.16, -1.5]];
    mesh(branchGeometry(bough, 0.07, 0.012, 64), bark);
    scene.add(leafSpray(bough, 641, green, 42, 0.046));
    const bloom = new THREE.InstancedMesh(blossomGeometry(), new THREE.MeshPhysicalMaterial({
      vertexColors: true, side: THREE.DoubleSide, roughness: 0.84, sheen: 0.36,
      sheenColor: new THREE.Color('#ffd3df') }), 800);
    const bud = new THREE.Object3D(), spray = seededRandom(529);
    for (let i = 0; i < 20; i++) {
      const x = -0.67 + i * 0.079, y = 1.62 + Math.min(0.37, (x + 0.58) * 0.64);
      const twig: Point[] = [[x, y, -1.1], [x - 0.085, y + 0.08, -0.99],
        [x + spray() * 0.28 - 0.22, y + spray() * 0.32 - 0.10, -0.91]];
      mesh(branchGeometry(twig, 0.007, 0.001, 10), bark);
      for (let j = 0; j < 40; j++) {
        bud.position.fromArray(twig[1]).lerp(new THREE.Vector3(...twig[2]), spray());
        bud.position.add(new THREE.Vector3(spray() - 0.5, spray() - 0.5, spray() - 0.5).multiplyScalar(0.15));
        bud.rotation.set(spray() * 2, spray() * 3, spray() * 6);
        bud.scale.setScalar(0.017 + spray() * 0.024);
        bud.updateMatrix();
        bloom.setMatrixAt(i * 40 + j, bud.matrix);
      }
    }
    bloom.castShadow = bloom.receiveShadow = true;
    scene.add(bloom);
    // Dense hedge along the distant path breaks the flat horizon at eye level.
    for (let i = 0; i < 12; i++) {
      const x = -5 + i * 0.86;
      scene.add(leafSpray([[x, 0.72, -8], [x + 0.44, 1.34, -8.6],
        [x + 0.82, 1.8 + 0.19 * Math.sin(i), -8]], 861 + i, green, 175, 0.34));
    }
    const groundSurface = createSurface({ size: 256, repeat: [12, 12], normalStrength: 1.7,
      height: (u, v) => fbm2D(u, v, 35, 35, 193),
      color: (_u, _v, h) => [0.32 + h * 0.25, 0.35 + h * 0.22, 0.21 + h * 0.17],
    });
    mesh(new THREE.PlaneGeometry(40, 45).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ ...groundSurface, roughness: 1 }), [0, -0.01, -10]);
    const gravel = createSurface({ size: 256, repeat: [4, 24], normalStrength: 2.5,
      height: (u, v) => fbm2D(u, v, 90, 90, 51),
      color: (_u, _v, h) => [0.58 + h * 0.21, 0.53 + h * 0.21, 0.43 + h * 0.20],
    });
    const pathCenter = (z: number) => Math.sin(z * 0.09) * 0.65 + 0.65;
    const path = new THREE.PlaneGeometry(1.7, 30, 8, 100).rotateX(-Math.PI / 2);
    const p = path.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const z = p.getZ(i) - 9;
      p.setXYZ(i, p.getX(i) + pathCenter(z), 0.003, z);
    }
    path.computeVertexNormals();
    mesh(path, new THREE.MeshStandardMaterial({ ...gravel, roughness: 0.95 }));
    scene.add(meadow(() => 0, 682, [-7, 7, -14, 4], 5500, (x, z) => Math.abs(x - pathCenter(z)) - 0.85));
    // Fallen petals are flat geometry on the path, rather than floating pink spheres.
    const petalGeometry = new THREE.SphereGeometry(1, 8, 4);
    const petals = new THREE.InstancedMesh(petalGeometry,
      new THREE.MeshStandardMaterial({ color: '#edc7cd', roughness: 0.85 }), 650);
    const rand = seededRandom(771), transform = new THREE.Object3D();
    for (let i = 0; i < petals.count; i++) {
      transform.position.set((rand() - 0.5) * 5, 0.008 + rand() * 0.003, 2 - rand() * 14);
      transform.rotation.set(0, rand() * 6.28, 0);
      transform.scale.set(0.008 + rand() * 0.004, 0.001, 0.012);
      transform.updateMatrix();
      petals.setMatrixAt(i, transform.matrix);
    }
    petals.receiveShadow = true;
    scene.add(petals);
    scene.add(new THREE.HemisphereLight('#e5eef2', '#636c46', 0.9));
    const sun = new THREE.DirectionalLight('#fff0df', 2.7);
    sun.name = 'portrait-sunlight';
    sun.position.set(-3.2, 5.5, -2);
    sun.target.position.set(0, 1.3, 0);
    positionAfternoonSun(sun, 10, sky.sunDirection);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 0.5, far: 30 });
    sun.shadow.bias = -0.00015;
    sun.shadow.normalBias = 0.0025;
    sun.shadow.radius = 1.5;
    scene.add(sun, sun.target);
    const solarModel = addVisibleSun(scene, sun, 48);
    // A park lantern on the right verge, behind the subject and clear of her outline.
    const beam = addStreetLamp(scene, [3.4, -0.01, -3.2], 2.65, [-0.65, 0, 0.1],
      [2.2, 0.03, -1.5], 220, 11);
    return { scene, sky, sunlight: { sun, model: solarModel, beam, density: 0.016, distance: 18, groundHeight: 0, heightFalloff: 0.28 }, dispose() { disposeScene(scene); sky.dispose(); } };
  },
};
