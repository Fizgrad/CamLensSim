import { originalColors, posedGeometry } from '../scenes/portraitOcclusion';
import * as THREE from 'three';
import { GradientEquirectTexture } from 'three-gpu-pathtracer';
import { createPhysicalSun } from './physicalSun';
import { bakeEnvironmentFill } from './pathTracingEnvironment';
import { createWaterNormalTexture } from '../scenes/textures';
import type { SceneInstance } from '../scenes/types';

/** The pinned tracer drops RGB colours when merging them with generated RGBA
 * attributes. Give every explicitly coloured mesh the same four-channel layout. */
function normalizeVertexColors(geometry: THREE.BufferGeometry) {
  const source = geometry.getAttribute('color');
  if (!source || source.itemSize === 4) return;
  const rgba = new Float32Array(source.count * 4);
  for (let i = 0; i < source.count; i++) {
    rgba[i*4] = source.getX(i);
    rgba[i*4+1] = source.getY(i);
    rgba[i*4+2] = source.getZ(i);
    rgba[i*4+3] = 1;
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(rgba, 4));
}

/** Bake every instance into BVH geometry, including per-instance tint and mirrored winding. */
export function bakeInstances(mesh: THREE.InstancedMesh) {
  const source = mesh.geometry;
  const count = source.attributes.position.count, vertices = count * mesh.count;
  const positions = new Float32Array(vertices * 3), normals = new Float32Array(vertices * 3);
  const uv = new Float32Array(vertices * 2), colors = new Float32Array(vertices * 4);
  const stride = source.index?.count ?? count;
  const indices = vertices <= 65535 ? new Uint16Array(stride * mesh.count) : new Uint32Array(stride * mesh.count);
  const matrix = new THREE.Matrix4(), normalMatrix = new THREE.Matrix3();
  const point = new THREE.Vector3(), normal = new THREE.Vector3();
  const { position, normal: n, uv: tex, color } = source.attributes;
  const tint = new THREE.Color();
  // Decode static attributes once, including normalized integer colours.
  // Reuse the first output block for all remaining copies.
  for (let j = 0; j < count && mesh.count; j++) {
    if (tex) {
      uv[2*j] = tex.getX(j);
      uv[2*j+1] = tex.getY(j);
    }
    if (color) tint.fromBufferAttribute(color,j);
    tint.toArray(colors,4*j);
    colors[4*j+3] = color?.itemSize === 4 ? color.getW(j) : 1;
  }
  const baseUV = uv.subarray(0,2*count);
  const baseColor = mesh.instanceColor ? colors.slice(0,4*count) : colors.subarray(0,4*count);
  const topology = source.index?.array;
  for (let i = 0; i < mesh.count; i++) {
    mesh.getMatrixAt(i, matrix);
    if (n) normalMatrix.getNormalMatrix(matrix);
    const start = i*count;
    if (i && tex) uv.set(baseUV,2*start);
    if (i && !mesh.instanceColor) colors.set(baseColor,4*start);
    if (mesh.instanceColor) mesh.getColorAt(i,tint);
    for (let j = 0; j < count; j++) {
      const v = start + j;
      point.fromBufferAttribute(position,j).applyMatrix4(matrix).toArray(positions,3*v);
      if (n) normal.fromBufferAttribute(n,j).applyNormalMatrix(normalMatrix).toArray(normals,3*v);
      if (mesh.instanceColor) {
        colors[4*v] = baseColor[4*j]*tint.r;
        colors[4*v+1] = baseColor[4*j+1]*tint.g;
        colors[4*v+2] = baseColor[4*j+2]*tint.b;
        colors[4*v+3] = baseColor[4*j+3];
      }
    }
    const mirrored = matrix.determinant() < 0;
    const second = mirrored ? 2 : 1, third = 3-second;
    for (let j = 0, dest=i*stride; j < stride; j+=3, dest+=3) {
      indices[dest] = start + (topology?.[j] ?? j);
      indices[dest+1] = start + (topology?.[j+second] ?? j+second);
      indices[dest+2] = start + (topology?.[j+third] ?? j+third);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 4));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  if (!source.attributes.normal) geometry.computeVertexNormals();
  for (let i = 0; i < mesh.count; i++) for (const group of source.groups) {
    geometry.addGroup(i * stride + group.start, group.count, group.materialIndex);
  }
  return geometry;
}

// The tracer stores one material per vertex. Duplicate vertices only across
// material boundaries. Keep UV seams and hard edges distinct by source index.
function splitTraceGroups(geometry: THREE.BufferGeometry, add: (part: THREE.BufferGeometry, slot: number) => void) {
  const remap = new Int32Array(geometry.attributes.position.count).fill(-1);
  const used = new Uint32Array(remap.length);
  for (const { start, count, materialIndex = 0 } of geometry.groups) {
    if (!count) continue;
    const part = new THREE.BufferGeometry();
    const indices = new Uint32Array(count);
    let vertices = 0;
    for (let j = 0; j < count; j++) {
      const source = geometry.index?.getX(start + j) ?? start + j;
      if (remap[source] === -1) {
        used[vertices] = source;
        remap[source] = vertices++;
      }
      indices[j] = remap[source];
    }
    part.setIndex(new THREE.BufferAttribute(indices, 1));
    for (const key of ['position', 'normal', 'uv', 'color', 'tangent']) {
      const attr = geometry.getAttribute(key);
      if (!attr) continue;
      const size = attr.itemSize;
      const data = new Float32Array(vertices * size);
      for (let j = 0; j < vertices; j++) {
        for (let c = 0; c < size; c++) data[j*size+c] = attr.getComponent(used[j], c);
      }
      part.setAttribute(key, new THREE.BufferAttribute(data, size));
    }
    for (let j = 0; j < vertices; j++) remap[used[j]] = -1;
    add(part, materialIndex);
  }
}

/** An independent physical scene: no mutation or disposal of the interactive scene. */
export function createPathTracingScene(world: SceneInstance) {
  const scene = new THREE.Scene();
  const ownedGeometry = new Set<THREE.BufferGeometry>(), ownedMaterials = new Set<THREE.Material>(), ownedTextures = new Set<THREE.Texture>();
  const environment = world.sky?.lightingEnvironment.clone() ?? new GradientEquirectTexture(128);
  if (environment instanceof GradientEquirectTexture) {
    environment.topColor.set('#9cbdd7'); environment.bottomColor.set('#6a7056'); environment.update();
  }
  world.scene.updateMatrixWorld(true);
  const hasFill = bakeEnvironmentFill(world.scene, environment);
  scene.environment = environment;
  scene.environmentIntensity = hasFill && world.scene.environmentIntensity === 0 ? 1 : world.scene.environmentIntensity;
  scene.background = world.sky ? world.sky.lightingEnvironment : world.scene.background instanceof THREE.Color ? world.scene.background.clone() : new THREE.Color('#b6c8d2');
  const solar = createPhysicalSun(world.sunlight.sun);
  scene.add(solar.light);
  const lights = new Set<THREE.Light>([world.sunlight.sun]);
  const addLight = (object: THREE.Light) => {
    if (lights.has(object)) return;
    lights.add(object);
    object.updateWorldMatrix(true, false);
    const light = object.clone(); light.position.setFromMatrixPosition(object.matrixWorld);
    if (light instanceof THREE.DirectionalLight || light instanceof THREE.SpotLight) {
      const source = object as THREE.DirectionalLight;
      // A light target can be detached or nested outside the source scene.
      source.target.updateWorldMatrix(true, false);
      light.target = new THREE.Object3D(); light.target.position.setFromMatrixPosition(source.target.matrixWorld);
      scene.add(light.target);
    }
    scene.add(light);
  };
  if (world.studioFill) addLight(world.studioFill);
  // The same authoritative sun drives surface lighting and the volume pass.
  // Do not depend on a scene traversal to discover this source.
  // The authoritative sun is represented once by the finite disk above.
  world.scene.traverseVisible(object => {
    if (object instanceof THREE.Light && !(object instanceof THREE.HemisphereLight) && !(object instanceof THREE.AmbientLight)) {
      addLight(object); return;
    }
    if (!(object instanceof THREE.Mesh) || object.userData.pathTracingExclude) return;
    // The sun is an infinitely distant light, never an opaque disc in the BVH.
    // castShadow=false is insufficient here: the tracer still intersects that
    // surface on specular paths. Its visible disc belongs to the HDR sky instead.
    if (object.parent?.name === 'visible-sun') return;
    const list = Array.isArray(object.material) ? object.material : [object.material];
    if (list.some(m => m instanceof THREE.MeshBasicMaterial && m.side === THREE.BackSide && !m.depthWrite)) return;
    const water = object.name === 'alpine-lake-reflection';
    // Shader sky domes are replaced by the environment; screen glow has no physical surface.
    if (!water && list.some(m => !(m instanceof THREE.MeshStandardMaterial) && !(m instanceof THREE.MeshBasicMaterial))) return;
    const materials = list.map(source => {
      let material: THREE.MeshStandardMaterial;
      if (water) {
        const waterNormal = createWaterNormalTexture(256);
        ownedTextures.add(waterNormal);
        material = new THREE.MeshPhysicalMaterial({
          color: '#8ec5c8',
          roughness: 0.08,
          metalness: 0.02,
          transmission: 0.75,
          thickness: 2.5,
          ior: 1.333,
          side: THREE.DoubleSide,
          normalMap: waterNormal,
          // The height texture already amplifies its slopes by eight. Keep
          // reflected rays within the small ripple angles of the lake preview.
          normalScale: new THREE.Vector2(0.005, 0.005),
          attenuationColor: new THREE.Color('#1a525a'),
          attenuationDistance: 1.8,
        });
      } else if (source instanceof THREE.MeshStandardMaterial) {
        material = source.clone();
      } else {
        const basic = source as THREE.MeshBasicMaterial;
        material = new THREE.MeshStandardMaterial({ color: basic.color, map: basic.map,
          emissive: basic.color, emissiveMap: basic.map, side: basic.side,
          transparent: basic.transparent, opacity: basic.opacity, roughness: 1 });
      }
      if (object.userData.pathTracingShadowTransparent) Object.assign(material, { castShadow: false });
      // The path tracer computes indirect occlusion. Exclude raster-only AO.
      if (object.userData.portraitAO) material.vertexColors = !!originalColors(object.geometry);
      material.vertexColors ||= object instanceof THREE.InstancedMesh;
      ownedMaterials.add(material); return material;
    });
    const geometry = object instanceof THREE.InstancedMesh ? bakeInstances(object)
      : object instanceof THREE.SkinnedMesh ? posedGeometry(object) : object.geometry.clone();
    const original = originalColors(object.geometry);
    if (original) geometry.setAttribute('color', original);
    else if (original === null) geometry.deleteAttribute('color');
    normalizeVertexColors(geometry);
    ownedGeometry.add(geometry);
    function add(part: THREE.BufferGeometry, material: THREE.Material) {
      const mesh = new THREE.Mesh(part, material);
      mesh.name = object.name;
      mesh.matrix.copy(object.matrixWorld);
      mesh.matrixWorld.copy(object.matrixWorld);
      mesh.matrixAutoUpdate = false;
      scene.add(mesh);
    }
    // The pinned tracer emits one group per mesh but flattens material arrays.
    // Split at each material boundary so a skin map cannot spill onto hair or
    // shift the material indices of every subsequent object in the scene.
    if (materials.length === 1) {
      add(geometry, materials[0]);
    } else {
      splitTraceGroups(geometry, (part, slot) => {
        ownedGeometry.add(part);
        add(part, materials[slot]);
      });
      ownedGeometry.delete(geometry);
      geometry.dispose();
    }
  });
  scene.updateMatrixWorld(true);
  // Single scattering is integrated by the shared shadow-tested sunlight pass.
  // A stochastic fog volume here would add low-sample noise and double the medium.
  return { scene, solar, syncSun: solar.sync, dispose() {
    ownedGeometry.forEach(g => g.dispose()); ownedMaterials.forEach(m => m.dispose());
    scene.children.forEach(child => { if (child instanceof THREE.RectAreaLight) child.dispose(); });
    ownedTextures.forEach(t => t.dispose()); environment.dispose(); scene.clear();
  } };
}
