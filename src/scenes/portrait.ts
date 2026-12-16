import { applyAfternoonSky, positionAfternoonSun } from './afternoonSky';
import { addVisibleSun } from './sunlight';
import { addStreetLamp } from './fixtures';
import * as THREE from 'three';
import { DEFAULT_POSE_LIMITS } from '../domain/camera';
import type { SceneDefinition } from './types';
import { createModeling, disposeScene, type Point } from './modeling';
import { barkMaterial, branchGeometry, cherryTree, blossomGeometry, petalGeometry, foliageMaterial, leafSpray, meadow } from './botanical';
import { makeBroadleafTree, seededRandom } from './helpers';
import { woodland } from './woodland';

// Shared world-space focus target for all imported characters, in metres.
const eyePoint = { x: -0.00689, y: 1.57552, z: 0.08424 };

export const portraitScene: SceneDefinition = {
  id: 'portrait', name: '室外人像', subtitle: 'SPRING PORTRAIT · CLEAR AFTERNOON 16:00',
  defaultPose: { x: -0.08, y: 1.51, z: 1.46, yawDeg: -3.2, pitchDeg: -0.4 },
  cameraNear: 0.035, cameraFar: 65,
  poseLimits: { ...DEFAULT_POSE_LIMITS, minX: -6, maxX: 6, minZ: -3, maxZ: 9 },
  defaultFocusPoint: eyePoint,
  landmarks: [
    { id: 'eyes', label: '人物 · 眼睛', position: eyePoint },
    { id: 'blossom', label: '樱花枝', position: { x: -0.6, y: 1.92, z: -0.7 } },
    { id: 'path', label: '远景 · 林荫步道', position: { x: 0.9, y: 0.06, z: -7.5 } },
  ],
  create({ portraitActor }) {
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog('#c5d9dc', 24, 60);
    const sky = applyAfternoonSky(scene, 'portrait');

    const { mesh } = createModeling(scene);
    if (portraitActor) scene.add(portraitActor);
    const bark = barkMaterial(145);
    const green = foliageMaterial();
    const floor = woodland(scene,true,bark,green);
    // The canopy sits behind and above the subject, leaving the eye ray unobstructed.
    for (const [x, z, height, seed] of [[-1.28, -1.65, 3.2, 714], [0.90, -3.2, 3.1, 862], [-0.4, -5.8, 3.3, 937]] as const) {
      const tree = cherryTree(seed, height, bark);
      tree.position.set(x, -0.30, z);
      tree.rotation.y = seed * 0.04;
      scene.add(tree);
    }
    for (let i = 0; i < 4; i++) {
      const tree = makeBroadleafTree(4.5 + i * 0.5, 822 + i, bark, green);
      const x = i % 2 ? 3.5 : -3, z = -5-i*3;
      tree.position.set(x, floor.height(x,z)-.08, z);
      scene.add(tree);
    }
    const bough: Point[] = [[-1.3, 1.14, -1.65], [-0.58, 1.62, -1.16], [0, 1.99, -1.0], [1.3, 2.16, -1.5]];
    mesh(branchGeometry(bough, 0.07, 0.012, 64), bark);
    scene.add(leafSpray(bough, 641, green, 42, 0.046));
    const bloom = new THREE.InstancedMesh(blossomGeometry(5, true), new THREE.MeshPhysicalMaterial({
      vertexColors: true, side: THREE.DoubleSide, roughness: 0.84, sheen: 0.36,
      sheenColor: new THREE.Color('#ffd3df') }), 800);
    const bud = new THREE.Object3D(), spray = seededRandom(529);
    const arch = new THREE.CatmullRomCurve3(bough.map(p=>new THREE.Vector3(...p)));
    const petalTint = new THREE.Color();
    for (let i = 0; i < 20; i++) {
      const origin = arch.getPointAt(.27+i*.031);
      const {x,y}=origin;
      const twig: Point[] = [origin.toArray(), [x - 0.085, y + 0.08, -0.99],
        [x + spray() * 0.28 - 0.22, y + spray() * 0.32 - 0.10, -0.91]];
      mesh(branchGeometry(twig, 0.007, 0.001, 10), bark);
      const floweringTip = new THREE.CatmullRomCurve3(twig.map(p=>new THREE.Vector3(...p)));
      const shade = .5+.5*Math.sin(i*2.4);
      for (let j = 0; j < 40; j++) {
        floweringTip.getPoint(.38+.62*spray(),bud.position);
        bud.position.add(new THREE.Vector3(spray() - 0.5, spray() - 0.5, spray() - 0.5).multiplyScalar(0.065));
        bud.rotation.set(spray() * 2, spray() * 3, spray() * 6);
        bud.scale.setScalar(0.017 + spray() * 0.024);
        bud.updateMatrix();
        bloom.setMatrixAt(i * 40 + j, bud.matrix);
        bloom.setColorAt(i*40+j,petalTint.setRGB(1,.63+.36*shade,.74+.23*shade));
      }
    }
    bloom.castShadow = bloom.receiveShadow = true;
    scene.add(bloom);
    scene.add(meadow(floor.height, 682, [-7, 7, -14, 4], 9500, floor.edge));
    const fallenPetal = petalGeometry().translate(0, -.5, 0).rotateX(-Math.PI/2);
    const petals = new THREE.InstancedMesh(fallenPetal,
      new THREE.MeshStandardMaterial({ color: '#edc7cd', roughness: 0.85, side: THREE.DoubleSide, vertexColors: true }), 650);
    const rand = seededRandom(771), transform = new THREE.Object3D();
    for (let i = 0; i < petals.count; i++) {
      const x = (rand()-.5)*5, z = 2-rand()*14;
      transform.position.set(x,floor.pathHeight(x,z)-.00065,z);
      transform.rotation.set(0, rand() * 6.28, 0);
      transform.scale.set(0.019 + rand() * 0.008, 0.012, 0.024);
      transform.updateMatrix();
      petals.setMatrixAt(i, transform.matrix);
    }
    petals.receiveShadow = true;
    scene.add(petals);
    scene.add(new THREE.HemisphereLight('#e5eef2', '#636c46', 1.02));
    const sun = new THREE.DirectionalLight('#fff0df', 1.98);
    sun.name = 'portrait-sunlight';
    sun.position.set(-3.2, 5.5, -2);
    // Every stance aligns to eyePoint. Centre the shadow volume between feet and crown.
    sun.target.position.set(eyePoint.x, .95, eyePoint.z);
    positionAfternoonSun(sun, 10, sky.sunDirection);
    sun.castShadow = true;
    sun.shadow.mapSize.set(4096, 4096);
    Object.assign(sun.shadow.camera, { left: -1.4, right: 1.4, top: 1.4, bottom: -1.4, near: 0.5, far: 30 });
    sun.shadow.camera.updateProjectionMatrix();
    sun.shadow.bias = -0.000065;
    sun.shadow.normalBias = 0.0016;
    sun.shadow.radius = 1.5;
    scene.add(sun, sun.target);
    const solarModel = addVisibleSun(scene, sun, 48);
    // A park lantern on the right verge, behind the subject and clear of her outline.
    const beam = addStreetLamp(scene, [3.4, -0.01, -3.2], 2.65, [-0.65, 0, 0.1],
      [2.2, 0.03, -1.5], 64, 11);
    return { scene, sky, sunlight: { sun, model: solarModel, beam, density: 0.016, distance: 18, groundHeight: 0, heightFalloff: 0.28 }, dispose() { disposeScene(scene); sky.dispose(); } };
  },
};
