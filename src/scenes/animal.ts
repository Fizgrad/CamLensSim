import { applyAfternoonSky, positionAfternoonSun } from './afternoonSky';
import { addVisibleSun } from './sunlight';
import { addStreetLamp } from './fixtures';
import * as THREE from 'three';
import { DEFAULT_POSE_LIMITS } from '../domain/camera';
import type { SceneDefinition } from './types';
import { makeBroadleafTree, seededRandom } from './helpers';
import { createModeling, disposeScene, leafGeometry } from './modeling';
import { createRobin } from './robin';
import { barkMaterial, foliageMaterial, leafSpray, mossTuft } from './botanical';

export const animalScene: SceneDefinition = {
  id: 'animal', name: '林间知更鸟', subtitle: 'WOODLAND ROBIN · CLEAR AFTERNOON 16:00',
  defaultPose: { x: 0, y: 2.13, z: 1.76, yawDeg: 0, pitchDeg: -2.4 },
  cameraNear: 0.04, cameraFar: 35,
  poseLimits: { ...DEFAULT_POSE_LIMITS, minZ: -1.5, maxZ: 18 },
  defaultFocusPoint: { x: 0.0262, y: 2.1226, z: 0.0331 },
  landmarks: [
    { id: 'eye', label: '近侧眼睛', position: { x: 0.0262, y: 2.1226, z: 0.0331 } },
    { id: 'body', label: '胸部羽毛', position: { x: 0.018, y: 2.05, z: 0.055 } },
    { id: 'tail', label: '尾羽', position: { x: -0.073, y: 2.036, z: -0.070 } },
    { id: 'bokeh', label: '林间光隙', position: { x: -0.9, y: 2.4, z: -4.2 } },
  ],
  create({ robin }) {
    const scene = new THREE.Scene();
    scene.fog = new THREE.Fog('#bdd5d5', 22, 50);
    const sky = applyAfternoonSky(scene, 'animal');

    // Blue sky and a solar disc remain visible through openings in the canopy.

    const { mesh, tube, ellipsoid } = createModeling(scene);
    const rand = seededRandom(991827);
    const branchMaterial = barkMaterial(71);
    const green = foliageMaterial();

    // A tapered, knotty perch and offshoots, with a cut cross-section at one end.
    const branchCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-1.5, 1.77, -0.12), new THREE.Vector3(-0.5, 1.819, -0.05),
      new THREE.Vector3(0.3, 1.905, 0.03), new THREE.Vector3(1.2, 2.03, -0.08),
    ]);
    // The crown of the perch meets the toe pads at world Y ≈ 1.988 m.
    const perchLift = 0.102;
    const perchRadius = (t: number) => (robin ? 0.029 : 0.022) * (1.25 - t * 0.55);
    const barkRadius = (t: number, angle: number) => perchRadius(t) *
      (1 + .052 * Math.cos(angle * 7 + t * 35) + .033 * Math.sin(t * 215 + angle * 3)
        + .019 * Math.sin(angle * 13 + t * 63));
    const branch = new THREE.TubeGeometry(branchCurve, 160, .037, 36, false);
    const bp = branch.attributes.position;
    for (let i = 0; i < bp.count; i++) {
      const t = branch.attributes.uv.getX(i);
      const center = branchCurve.getPointAt(t);
      const angle = branch.attributes.uv.getY(i) * Math.PI * 2;
      const taper = barkRadius(t, angle) / branch.parameters.radius;
      // Align the long bark grooves to the branch and avoid stretched grain.
      branch.attributes.uv.setXY(i, angle / (2 * Math.PI), t * 9);
      bp.setXYZ(i, center.x + (bp.getX(i) - center.x) * taper,
        center.y + (bp.getY(i) - center.y) * taper, center.z + (bp.getZ(i) - center.z) * taper);
    }
    branch.computeVertexNormals();
    mesh(branch, branchMaterial, [0, perchLift, 0]);
    const transform = new THREE.Object3D();
    for (const side of [-1, 1]) {
      const base = branchCurve.getPointAt(side < 0 ? 0.425 : 0.67);
      base.y += perchLift;
      const shoot: [number, number, number][] = [base.toArray(),
        [side * 0.40, base.y + 0.090, -0.015], [side * 0.54, base.y + 0.135, -0.05]];
      tube(branchMaterial, shoot, 0.0035);
      scene.add(leafSpray(shoot, 700 + side, green, 21, 0.082));
    }
    // Small lichen rosettes break up the smooth branch silhouette.
    const lichen = new THREE.MeshStandardMaterial({ color: '#a0a272', roughness: 1 });
    for (let i = 0; i < 26; i++) {
      const t = rand();
      const p = branchCurve.getPointAt(t);
      ellipsoid(lichen, [p.x, p.y + perchLift + perchRadius(t) - 0.001, p.z], [0.004 + rand() * 0.006, 0.002, 0.006], 12);
    }

    scene.add(robin ?? createRobin());

    // Layer understory behind the perch so the gaps reveal more woodland.
    const understory = new THREE.InstancedMesh(leafGeometry(), green, 5600);
    const tint = new THREE.Color(), sunlit = new THREE.Color('#f6e693');
    for (let i = 0; i < understory.count; i++) {
      const z = -3.2 - rand() * 7;
      transform.position.set((rand() - 0.5) * (2 - z) * 0.92, rand() * 4.4, z);
      transform.rotation.set(rand() * 2, rand() * 3, rand() * 6.28);
      transform.scale.setScalar(0.14 + rand() * 0.29);
      transform.updateMatrix();
      understory.setMatrixAt(i, transform.matrix);
      understory.setColorAt(i, tint.set('#719168').lerp(sunlit, rand() ** 4));
    }
    understory.receiveShadow = true;
    scene.add(understory);
    for (const x of [-0.88, 0.96]) {
      tube(branchMaterial, [[x, -0.2, -2], [x * 1.08, 2, -2.25], [x * 1.24, 5, -2.1]], 0.135, 36);
    }
    // Leave a gap above the eye along the sun direction.
    scene.add(leafSpray([[-0.7, 2.27, 0.35], [-0.51, 2.32, 0.42], [-0.36, 2.40, 0.32]], 631, green, 52, 0.14));
    scene.add(leafSpray([[-0.05, 2.41, 0.33], [0.23, 2.36, 0.38], [0.65, 2.34, 0.3]], 632, green, 73, 0.14));
    scene.add(leafSpray([[-0.48, 1.96, 0.85], [-0.32, 1.94, 0.89], [-0.21, 1.93, 0.87]], 733, green, 28, 0.11));

    // Actual background branches and leaves replace spherical foliage blobs.
    for (let i = 0; i < 9; i++) {
      const tree = makeBroadleafTree(4 + rand() * 2.5, 4100 + i, branchMaterial, green);
      tree.position.set((rand() - 0.5) * 10, -0.5, -3 - rand() * 8);
      scene.add(tree);
    }
    scene.add(leafSpray([[-1.5, 1.5, 1.15], [-1.05, 1.8, 1.1], [-0.75, 1.9, 1.0]], 6821, green, 48, 0.20));
    scene.add(leafSpray([[0.9, 2.7, 0.6], [1.4, 2.8, 0.4], [1.9, 2.9, 0.1]], 6822, green, 65, 0.16));
    // Crusted lichen and moss tuft geometry sit on the actual perch surface.
    const moss = new THREE.InstancedMesh(mossTuft(), new THREE.MeshStandardMaterial({
      color: '#b3bf61', roughness: 1, side: THREE.DoubleSide, vertexColors: true,
    }), 1400);
    const up = new THREE.Vector3(0, 1, 0), radial = new THREE.Vector3();
    for (let i = 0; i < moss.count; i++) {
      const t = 0.27 + 0.57 * rand(), p = branchCurve.getPointAt(t), angle = rand() * Math.PI;
      const patch = (1 + Math.sin(177*t + 2*angle) * Math.cos(angle*3 + 45*t)) * .5;
      const frame = Math.round(t * branch.parameters.tubularSegments);
      const n = branch.normals[frame], b = branch.binormals[frame];
      const theta = Math.atan2(b.y, -n.y) + angle - Math.PI / 2;
      radial.copy(n).multiplyScalar(-Math.cos(theta)).addScaledVector(b, Math.sin(theta));
      transform.position.copy(p).addScaledVector(radial, barkRadius(t, theta) - .00015);
      transform.position.y += perchLift;
      transform.quaternion.setFromUnitVectors(up, radial);
      transform.rotateY(rand() * Math.PI);
      transform.scale.set(.001 + rand() * .005, .0007 + rand() ** 2 * .0025, .0008 + rand() * .002);
      transform.scale.multiplyScalar(.55 + .95 * patch);
      transform.updateMatrix();
      moss.setMatrixAt(i, transform.matrix);
      moss.setColorAt(i, tint.setScalar(0.19 + 0.64 * rand() * (0.65 + 0.35 * Math.sin(t * 147))));
    }
    moss.castShadow = moss.receiveShadow = true;
    scene.add(moss);
    mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: '#495a34', roughness: 1 }), [0, -0.2, 0]);
    // A walking trail behind the perch gives the park light a grounded purpose.
    mesh(new THREE.PlaneGeometry(1.2, 18).rotateX(-Math.PI / 2),
      new THREE.MeshStandardMaterial({ color: '#8a8067', roughness: 1 }), [1.1, -0.192, -7]).name = 'woodland-walking-trail';
    scene.add(new THREE.HemisphereLight('#e1eeff', '#917449', 0.92));
    const key = new THREE.DirectionalLight('#fff0d2', 4.1);
    key.name = 'woodland-sunlight';
    key.position.set(-3.5, 6, 2.5);
    key.target.position.set(0, 2, 0);
    positionAfternoonSun(key, 10, sky.sunDirection);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 0.5, far: 30 });
    key.shadow.normalBias = 0.0015;
    key.shadow.bias = -0.00015;
    key.shadow.radius = 1.0;
    scene.add(key, key.target);
    const solarModel = addVisibleSun(scene, key, 28);
    const beam = addStreetLamp(scene, [2.3, -0.2, -2.4], 3.0, [-0.65, 0, 0],
      [1.1, -0.18, -1.0], 200, 11);
    return { scene, sky, sunlight: { sun: key, model: solarModel, beam, density: 0.018, distance: 20, groundHeight: 1, heightFalloff: 0.22 }, dispose() { disposeScene(scene); sky.dispose(); } };
  },
};
