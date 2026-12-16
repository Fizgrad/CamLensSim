import { ShapedAreaLight } from 'three-gpu-pathtracer';
import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';

// Scene construction and geometry checks do not require a GPU or browser canvas.
vi.mock('./environment', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./environment')>();
  return { ...actual,
    createStudioEnvironment: () => new THREE.WebGLRenderTarget(1, 1),
    createGradientEnvironment: () => new THREE.WebGLRenderTarget(1, 1),
  };
});
vi.mock('./textures', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./textures')>();
  const surface = () => ({ map: new THREE.Texture(), normalMap: new THREE.Texture(), roughnessMap: new THREE.Texture() });
  return { ...actual, createSurface: surface, createPlasterSurface: surface,
    createWoodSurface: surface, createLinenSurface: surface, createStonewareSurface: surface,
    createPaperSurface: surface, createArtworkTexture: () => new THREE.Texture(),
    createContactShadowTexture: () => new THREE.Texture() };
});

import { PathTracingSceneGenerator } from 'three-gpu-pathtracer';
import { createPathTracingScene } from '../renderer/pathTracingScene';
import { SCENES } from './registry';
import { existsSync, readFileSync } from 'node:fs';
import { makeActor, setActorPose } from './portraitActors';
import { perchedRobin } from './perchedRobin';
import { characters, stances } from './portraitOptions';
import { terrainHeight, waterlineRadius } from './outdoor';
import { disposeScene } from './modeling';
import { Reflector } from 'three/examples/jsm/objects/Reflector.js';
import { SCENE_REFERENCES } from './references';

// Catch malformed procedural geometry and runaway foliage budgets in all four sets.
describe('photographic scene construction', () => {
  for (const definition of SCENES) {
    it(`${definition.id}: builds finite geometry within the scene budget and disposes it`, () => {
      const instance = definition.create({ renderer: {} as THREE.WebGLRenderer });
      instance.scene.updateMatrixWorld(true);
      let triangles = 0, draws = 0;
      const geometries = new Set<THREE.BufferGeometry>();
      const instances: THREE.InstancedMesh[] = [];
      instance.scene.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        draws++;
        const geometry = object.geometry;
        geometries.add(geometry);
        for (const name of ['position', 'normal', 'uv']) {
          const attribute = geometry.getAttribute(name);
          if (attribute) expect(Array.from(attribute.array).every(Number.isFinite), `${name} in ${definition.id}`).toBe(true);
        }
        geometry.computeBoundingBox();
        expect(geometry.boundingBox?.isEmpty()).toBe(false);
        const count = object instanceof THREE.InstancedMesh ? object.count : 1;
        if (object instanceof THREE.InstancedMesh) {
          instances.push(object);
          expect(Array.from(object.instanceMatrix.array).every(Number.isFinite)).toBe(true);
        }
        triangles += (geometry.index?.count ?? geometry.attributes.position.count) / 3 * count;
      });
      expect(draws).toBeGreaterThan(20);
      expect(draws).toBeLessThan(650);
      expect(triangles).toBeLessThan(1_800_000);
      const disposed = new Set<THREE.BufferGeometry>();
      geometries.forEach((geometry) => geometry.addEventListener('dispose', () => disposed.add(geometry)));
      const instanceDisposes = instances.map((object) => vi.spyOn(object, 'dispose'));
      instance.dispose();
      expect(disposed.size).toBe(geometries.size);
      instanceDisposes.forEach((spy) => expect(spy).toHaveBeenCalledOnce());
      expect(instance.scene.children).toHaveLength(0);
    }, 20_000);
  }

  it('offers both studio portraits and locally installed characters', () => {
    expect(characters.slice(0, 2).map(c => c.id)).toEqual(['spring', 'academy']);
    expect(characters.map(c => c.id)).toEqual(['spring', 'academy', 'miku', 'furina', 'jahoda', 'cartethyia', 'phoebe', 'phrolova', 'lynae', 'denia', 'chisa', 'summer', 'elysia', 'maid'].filter(id =>
      characters.some(c => c.id === id)));
    const world = SCENES.find(s => s.id === 'portrait')!.create({ renderer: {} as THREE.WebGLRenderer });
    expect(world.scene.getObjectByName('outdoor-portrait-model')).toBeUndefined();
    world.dispose();
  });

  for (const character of characters.slice(0, 2)) {
    it(`${character.id}: keeps a visible iris in focus for every studio pose`, async () => {
      const definition = SCENES.find(scene => scene.id === 'portrait')!;
      const origin = new THREE.Vector3().copy(definition.defaultPose);
      const focus = new THREE.Vector3().copy(definition.defaultFocusPoint);
      vi.stubGlobal('ProgressEvent', Event);
      const data = readFileSync('src/scenes/assets/spring.glb');
      const download = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new Uint8Array(data)));
      try {
        const actor = await makeActor({ ...character, url: 'https://example.invalid/spring.glb' }, stances[0]);
        for (const pose of [...stances.slice(0, 3), stances[0]]) {
          setActorPose(actor, pose);
          const eyes: THREE.Vector3[] = actor.userData.eyes;
          expect(eyes[0].distanceTo(focus)).toBeLessThan(1e-6);
          expect(eyes.some(eye => {
            const hit = new THREE.Raycaster(origin, eye.clone().sub(origin).normalize()).intersectObject(actor)[0];
            return hit?.object instanceof THREE.Mesh && hit.object.material.userData.surface === 'eye'
              && hit.point.distanceTo(eye) < 0.005;
          }), pose.id).toBe(true);
        }
        disposeScene(actor);
      } finally {
        download.mockRestore();
        vi.unstubAllGlobals();
      }
    });
  }

  for (const item of [...characters.slice(2), { id: 'robin' }]) {
    const path = 'models/prepared/' + item.id + '/actor.bin';
    it.skipIf(!existsSync(path))(`${item.id}: imported geometry meets the eye focus target`, async () => {
      const bird = item.id === 'robin';
      const scene = SCENES.find(s => s.id === (bird ? 'animal' : 'portrait'))!;
      const focus = new THREE.Vector3().copy(scene.defaultFocusPoint);
      const origin = new THREE.Vector3().copy(scene.defaultPose);
      const download = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new Uint8Array(readFileSync(path))));
      const textures = vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockResolvedValue(new THREE.Texture());
      try {
        const actor = bird ? await perchedRobin(path, focus)
          : await makeActor({ id: item.id, name: item.id, url: path }, stances[0]);
        if (item.id === 'chisa' || item.id === 'summer') {
          const mesh = actor.children[0] as THREE.SkinnedMesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial[]>;
          const hair = mesh.material.filter(m => m.userData.surface === 'hair');
          expect(hair.length).toBeGreaterThan(0);
          for (const material of hair) {
            expect(material.map).toBeTruthy();
            expect(material.color.r).toBeLessThan(.5);
            expect(material.specularIntensity).toBeLessThan(.5);
          }
        }
        actor.updateMatrixWorld(true);
        const ray = new THREE.Raycaster(origin, focus.clone().sub(origin).normalize());
        const hits = ray.intersectObject(actor);
        expect(hits[0].point.distanceTo(focus)).toBeLessThan(0.01);
        if (!bird) expect((hits[0].object as THREE.Mesh<THREE.BufferGeometry, THREE.Material[]>)
          .material[hits[0].face!.materialIndex].userData.surface).toBe('eye');
        disposeScene(actor);
      } finally {
        download.mockRestore();
        textures.mockRestore();
      }
    });
  }

  // Use the actual downloaded geometry when present. Node has no image decoder.
  const mikuPath = 'models/prepared/miku.bin';
  async function subject(id: string) {
    if (id !== 'portrait') return undefined;
    const data = readFileSync(mikuPath);
    const download = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new Uint8Array(data)));
    const textures = vi.spyOn(THREE.TextureLoader.prototype, 'loadAsync').mockResolvedValue(new THREE.Texture());
    try {
      return await makeActor({ id: 'miku', name: '初音未来', url: mikuPath }, stances[0]);
    } finally {
      download.mockRestore();
      textures.mockRestore();
    }
  }

  it.skipIf(!existsSync(mikuPath))('preserves skin weights, surface response and eye focus across pose changes', async () => {
    const actor = (await subject('portrait'))!;
    const mesh = actor.getObjectByName('miku-dress') as THREE.SkinnedMesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial[]>;
    expect(mesh.isSkinnedMesh).toBe(true);
    expect(mesh.skeleton.bones.length).toBe(287);
    const elbow = mesh.skeleton.getBoneByName('左ひじ')!;
    const neutral = elbow.quaternion.clone();
    const material = (kind: string) => mesh.material.find(m => m.userData.surface === kind)!;
    expect(material('skin').roughnessMap).toBeInstanceOf(THREE.Texture);
    expect(material('skin').normalMap).toBeInstanceOf(THREE.Texture);
    expect(material('hair').roughness).toBeLessThan(material('cloth').roughness);
    expect(material('metal').metalness).toBeGreaterThan(0.6);
    expect(material('eye').clearcoat).toBeCloseTo(0.2);
    expect(material('eye').clearcoatRoughness).toBeCloseTo(0.18);
    expect(mesh.material.some(m => m.name.startsWith('eye_hi'))).toBe(false);
    const ao = mesh.geometry.attributes.color;
    expect(ao.array.some(v => v < 0.9)).toBe(true);
    const scene = SCENES.find(s => s.id === 'portrait')!;
    const origin = new THREE.Vector3().copy(scene.defaultPose);
    const eye = new THREE.Vector3().copy(scene.defaultFocusPoint);
    const ray = new THREE.Raycaster(origin, eye.clone().sub(origin).normalize());
    for (const stance of [...stances.slice(1), stances[0]]) {
      setActorPose(actor, stance);
      expect(mesh.geometry.attributes.color).toBe(ao);
      const hit = ray.intersectObject(actor)[0];
      expect(mesh.material[hit.face!.materialIndex].userData.surface).toBe('eye');
      expect(hit.point.distanceTo(eye)).toBeLessThan(0.005);
      if (stance.id === 'tilt') expect(elbow.quaternion.angleTo(neutral)).toBeGreaterThan(0.2);
    }
    expect(elbow.quaternion.angleTo(neutral)).toBeLessThan(1e-6);
    disposeScene(actor);
  }, 20000);

  for (const id of ['portrait', 'animal']) {
    it.skipIf(id === 'portrait' && !existsSync(mikuPath))(`${id}: the initial focus ray reaches the model's actual eye`, async () => {
      const definition = SCENES.find((scene) => scene.id === id)!;
      const instance = definition.create({ renderer: {} as THREE.WebGLRenderer, portraitActor: await subject(id) });
      instance.scene.updateMatrixWorld(true);
      const origin = new THREE.Vector3(definition.defaultPose.x, definition.defaultPose.y, definition.defaultPose.z);
      const focus = new THREE.Vector3(definition.defaultFocusPoint.x, definition.defaultFocusPoint.y, definition.defaultFocusPoint.z);
      const ray = new THREE.Raycaster(origin, focus.clone().sub(origin).normalize());
      const hit = ray.intersectObjects(instance.scene.children, true)[0];
      expect(hit, 'focus target must be on visible geometry').toBeDefined();
      expect(hit.point.distanceTo(focus), 'focus marker must match the visible eye').toBeLessThan(id === 'animal' ? 0.006 : 0.01);
      instance.dispose();
    });
  }

  for (const id of ['portrait', 'animal']) {
    it.skipIf(id === 'portrait' && !existsSync(mikuPath))(`${id}: the path-tracing BVH includes the real subject and its eye`, async () => {
      const definition = SCENES.find(scene => scene.id === id)!;
      const instance = definition.create({ renderer: {} as THREE.WebGLRenderer, portraitActor: await subject(id) });
      const physical = createPathTracingScene(instance);
      physical.scene.updateMatrixWorld(true);
      if (id === 'portrait') {
        const panels = physical.scene.children.filter(child => child.name === 'miku-dress');
        expect(panels).toHaveLength(43);
        const skin = panels.find(p => p instanceof THREE.Mesh && p.material.userData.surface === 'skin') as THREE.Mesh;
        expect(skin.material).toMatchObject({ vertexColors: false });
        expect((skin.material as THREE.MeshStandardMaterial).normalMap).toBeInstanceOf(THREE.Texture);
        expect(panels.every(panel => panel instanceof THREE.Mesh && !Array.isArray(panel.material))).toBe(true);
      }
      const generator = new PathTracingSceneGenerator(physical.scene);
      const result = generator.generate();
      const pose = definition.defaultPose, focus = definition.defaultFocusPoint;
      const origin = new THREE.Vector3(pose.x, pose.y, pose.z), target = new THREE.Vector3(focus.x, focus.y, focus.z);
      const hit = result.bvh.raycastFirst(new THREE.Ray(origin, target.clone().sub(origin).normalize()), THREE.DoubleSide);
      expect(hit).not.toBeNull();
      expect(hit!.point.distanceTo(target)).toBeLessThan(0.01);
      expect(result.geometry.attributes.position.count).toBeGreaterThan(10000);
      result.geometry.dispose(); physical.dispose(); instance.dispose();
    }, 20_000);
  }

  it('gives all four scenes a clear afternoon skybox and aligned shadow-tested sunlight', () => {
    for (const definition of SCENES) {
      const instance = definition.create({ renderer: {} as THREE.WebGLRenderer });
      {
        expect(instance.sky?.weather).toBe('clear');
        expect(instance.sky?.time).toBe('16:00');
        expect(instance.scene.background).toBeInstanceOf(THREE.CubeTexture);
        expect(instance.sky!.skybox.images).toHaveLength(6);
        expect(instance.scene.environment).toBe(instance.sky!.lightingEnvironment);
        const skyDisposed = vi.spyOn(instance.sky!.skybox, 'dispose');
        const envDisposed = vi.spyOn(instance.sky!.environment, 'dispose');
        const volume = instance.sunlight!;
        expect(volume).toBeDefined();
        expect(volume.sun.castShadow).toBe(true);
        expect(instance.scene.children).toContain(volume.sun);
        expect(volume.model).toBe(instance.scene.getObjectByName('visible-sun'));
        expect(volume.model!.userData.lightSourceId).toBe(volume.sun.uuid);
        const solarDisc = volume.model!.getObjectByName('solar-disc') as THREE.Mesh;
        expect(solarDisc).toBeInstanceOf(THREE.Mesh);
        expect(solarDisc.userData.pathTracingExclude).toBe(true);
        expect(volume.density).toBeGreaterThan(0);
        expect(volume.distance).toBeLessThanOrEqual(definition.cameraFar);
        const beam = volume.beam!;
        expect(beam).toBeInstanceOf(THREE.SpotLight);
        expect(beam.parent).toBe(instance.scene);
        expect(beam.target.parent).toBe(instance.scene);
        expect(beam.castShadow).toBe(true);
        expect(beam.position.distanceTo(beam.target.position)).toBeLessThan(beam.distance);
        expect(beam.angle).toBeGreaterThan(0);
        const physical = createPathTracingScene(instance);
        expect(physical.scene.getObjectByName('solar-disc')).toBeUndefined();
        const physicalBeam = physical.scene.getObjectByName(beam.name) as THREE.SpotLight;
        expect(physicalBeam.position.equals(beam.position)).toBe(true);
        expect(physicalBeam.target.position.equals(beam.target.position)).toBe(true);
        const physicalSun = physical.scene.getObjectByName(volume.sun.name) as THREE.DirectionalLight;
        expect(physicalSun).toBeInstanceOf(ShapedAreaLight);
        expect(physical.solar.uniforms.physicalSolarDirection.value.distanceTo(volume.sun.position.clone().sub(volume.sun.target.position).normalize())).toBeLessThan(1e-10);
        const lights = physical.scene.children.filter(object => (object as THREE.Light).isLight);
        expect(lights).toHaveLength(definition.id === 'indoor' ? 3 : 2);
        if (definition.id === 'indoor') {
          const fill = physical.scene.getObjectByName('atelier-softbox') as THREE.RectAreaLight;
          expect(fill).toBeInstanceOf(THREE.RectAreaLight);
          expect(fill.position.equals(instance.studioFill!.position)).toBe(true);
          expect(fill.getWorldDirection(new THREE.Vector3()).negate()
            .dot(new THREE.Vector3(0, 0.95, 0).sub(fill.position).normalize())).toBeGreaterThan(0.999);
        }
        const fixture = instance.scene.getObjectByName(beam.userData.fixture)!;
        expect(fixture).toBeInstanceOf(THREE.Group);
        expect(fixture.userData.fixtureType).toBe(definition.id === 'indoor' ? 'pendant' : 'street');
        for (const part of ['shade', 'emitter', definition.id === 'indoor' ? 'cable' : 'pole']) {
          expect(physical.scene.getObjectByName(`${fixture.name}-${part}`)).toBeInstanceOf(THREE.Mesh);
        }
        if (definition.id === 'indoor') expect(fixture.position.y).toBe(3.6);
        else expect(fixture.position.y).toBeCloseTo(definition.id === 'outdoor'
          ? terrainHeight(fixture.position.x, fixture.position.z) : definition.id === 'animal' ? -0.2 : -0.01);
        physical.dispose();
        const visual = instance.scene.getObjectByName('visible-sun')!;
        const sunDirection = volume.sun.position.clone().sub(volume.sun.target.position).normalize();
        expect(sunDirection.distanceTo(instance.sky!.sunDirection)).toBeLessThan(1e-6);
        if (definition.id !== 'indoor') expect(sunDirection.z).toBeGreaterThan(0);
        const visualDirection = visual.position.clone().sub(volume.sun.target.position).normalize();
        expect(sunDirection.distanceTo(visualDirection)).toBeLessThan(1e-6);
        const ray = new THREE.Raycaster(volume.sun.target.position, visualDirection);
        expect(ray.intersectObject(visual, true)).toHaveLength(0);
        const elevation = Math.asin(sunDirection.y) * 180 / Math.PI;
        expect(elevation).toBeGreaterThan(20);
        expect(elevation).toBeLessThan(35);
        instance.dispose();
        expect(skyDisposed).toHaveBeenCalledOnce();
        expect(envDisposed).toHaveBeenCalledOnce();
      }
    }
  }, 20_000);

  it('indoor: traces the window and enclosure while sharing the fixed sunlight for scattering', () => {
    const instance = SCENES[0].create({ renderer: {} as THREE.WebGLRenderer });
    instance.scene.updateMatrixWorld(true);
    const window = instance.scene.getObjectByName('atelier-window')!;
    // A floor-directed sun ray must pass through the window, while its frame blocks a neighbour.
    const direction = instance.sky!.sunDirection;
    const openPoint = window.localToWorld(new THREE.Vector3(0.25, 0.48, 0.2));
    const openRay = new THREE.Raycaster(openPoint, direction, 0, 0.6);
    expect(openRay.intersectObject(window, true)).toHaveLength(0);
    const framePoint = window.localToWorld(new THREE.Vector3(0, 0.48, 0.2));
    const frameRay = new THREE.Raycaster(framePoint, new THREE.Vector3(0, 0, -1), 0, 0.6);
    expect(frameRay.intersectObject(window, true).length).toBeGreaterThan(0);
    const physical = createPathTracingScene(instance);
    const glass = physical.scene.getObjectByName('atelier-window-glass') as THREE.Mesh<THREE.BufferGeometry, THREE.MeshPhysicalMaterial>;
    expect(glass.material.transmission).toBe(1);
    expect((glass.material as THREE.MeshPhysicalMaterial & { castShadow: boolean }).castShadow).toBe(false);
    expect(physical.scene.getObjectByName('raster-contact-shadow')).toBeUndefined();
    expect(physical.scene.getObjectByName('path-traced-atmosphere')).toBeUndefined();
    const sun = physical.scene.getObjectByName(instance.sunlight.sun.name) as THREE.DirectionalLight;
    expect(sun).toBeInstanceOf(ShapedAreaLight);
    expect(physical.solar.uniforms.physicalSolarDirection.value.distanceTo(instance.sky!.sunDirection)).toBeLessThan(1e-10);
    // The physical scene keeps the sky's own cube texture as its background while the
    // lighting environment is the owned clone, so the interactive scene can be disposed safely.
    expect(physical.scene.background).toBe(instance.sky!.lightingEnvironment);
    expect(physical.scene.environment).not.toBe(instance.scene.environment);
    // Hemisphere fill owns its baked pixels instead of mutating the interactive sky.
    expect(physical.scene.environment!.image).not.toBe(instance.sky!.lightingEnvironment.image);
    physical.scene.updateMatrixWorld(true);
    const generated = new PathTracingSceneGenerator(physical.scene).generate();
    expect(generated.bvh).toBeDefined();
    generated.geometry.dispose(); physical.dispose(); instance.dispose();
  }, 20_000);

  it('keeps the lakebed below water and buries the water mesh edge under the bank', () => {
    for (let i = 0; i < 72; i++) {
      const angle = i / 72 * Math.PI * 2;
      for (const radius of [0, 0.4, 0.7]) {
        expect(terrainHeight(3 + Math.cos(angle) * 34 * radius, -46 + Math.sin(angle) * 38 * radius)).toBeLessThan(-0.8);
      }
      expect(terrainHeight(3 + Math.cos(angle) * 34, -46 + Math.sin(angle) * 38)).toBeGreaterThan(-0.8);
    }
  });

  it('keeps the linen above the tabletop and lets its hem fall over the edge', () => {
    const instance = SCENES[0].create({ renderer: {} as THREE.WebGLRenderer });
    const runner = instance.scene.getObjectByName('linen-runner') as THREE.Mesh;
    const position = runner.geometry.attributes.position;
    let drapedVertices = 0;
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
      if (Math.hypot(x, z) < 0.82) expect(y).toBeGreaterThan(0.784);
      if (y < 0.77) drapedVertices++;
    }
    expect(drapedVertices).toBeGreaterThan(0);
    instance.dispose();
  });

  it('uses the requested scene categories and supplies all four local reference images', () => {
    expect(SCENES.map((scene) => scene.name)).toEqual(['室内静物', '室外高山湖畔', '室外人像', '林间知更鸟']);
    for (const scene of SCENES) expect(SCENE_REFERENCES[scene.id].image).toMatch(/\.png(?:\?|$)/);
  });

  it('resizes and releases the lake reflection target with the scene lifecycle', () => {
    const instance = SCENES.find((scene) => scene.id === 'outdoor')!.create({ renderer: {} as THREE.WebGLRenderer });
    const water = instance.scene.getObjectByName('alpine-lake-reflection') as Reflector;
    const target = water.getRenderTarget();
    expect([target.width, target.height]).toEqual([1024, 512]);
    instance.setQuality!('smooth');
    expect([target.width, target.height]).toEqual([512, 256]);
    instance.setQuality!('balanced');
    expect([target.width, target.height]).toEqual([870, 435]);
    instance.setQuality!('performance');
    expect([target.width, target.height]).toEqual([717, 358]);
    instance.setQuality!('fine');
    expect([target.width, target.height]).toEqual([1024, 512]);
    const dispose = vi.spyOn(target, 'dispose');
    instance.dispose();
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('models the robin at its actual small scale instead of a half-metre subject', () => {
    const instance = SCENES.find((scene) => scene.id === 'animal')!.create({ renderer: {} as THREE.WebGLRenderer });
    instance.scene.updateMatrixWorld(true);
    const bird = instance.scene.getObjectByName('life-size-robin')!;
    const size = new THREE.Box3().setFromObject(bird).getSize(new THREE.Vector3());
    expect(size.y).toBeGreaterThan(0.14);
    expect(size.y).toBeLessThan(0.19);
    instance.dispose();
  });

  it('releases shared geometry, materials and textures only once', () => {
    const scene = new THREE.Scene();
    const geometry = new THREE.SphereGeometry();
    const texture = new THREE.Texture();
    const material = new THREE.MeshStandardMaterial({ map: texture, normalMap: texture });
    scene.add(new THREE.Mesh(geometry, material), new THREE.Mesh(geometry, material));
    const disposals = [geometry, texture, material].map((resource) => vi.spyOn(resource, 'dispose'));
    disposeScene(scene);
    disposals.forEach((spy) => expect(spy).toHaveBeenCalledOnce());
  });
});


it('tracks the lake elevation along steep and shallow banks', () => {
  for (let i=0;i<128;i++) {
    const a = i*Math.PI/64, r = waterlineRadius(a);
    const y = terrainHeight(3+34*r*Math.cos(a),-46+38*r*Math.sin(a));
    expect(Math.abs(y+.8)).toBeLessThan(.01);
  }
});

it('keeps every wildflower attached to its tilted stem above the soil', () => {
  const world = SCENES.find(s=>s.id==='outdoor')!.create({renderer:{} as THREE.WebGLRenderer});
  try {
    const flowers=world.scene.getObjectByName('meadow-flowers') as THREE.InstancedMesh;
    const stems=world.scene.getObjectByName('meadow-stems') as THREE.InstancedMesh;
    expect(flowers.count).toBe(stems.count);
    expect(flowers.count).toBeGreaterThan(500);
    const matrix = new THREE.Matrix4(), head = new THREE.Vector3(), point = new THREE.Vector3();
    for (let i=0;i<stems.count;i++) {
      flowers.getMatrixAt(i,matrix);
      head.setFromMatrixPosition(matrix);
      stems.getMatrixAt(i,matrix);
      point.set(0,.5,0).applyMatrix4(matrix);
      expect(point.distanceTo(head)).toBeLessThan(.003);
      point.set(0,-.5,0).applyMatrix4(matrix);
      expect(point.y).toBeLessThan(terrainHeight(point.x,point.z));
    }
  } finally { world.dispose(); }
});
