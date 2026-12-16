/// <reference types="@webgpu/types" />
import * as T from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { PathTracingSceneGenerator } from 'three-gpu-pathtracer';
import { traceBvhBuilder } from './traceBvh';
import { createPathTracingScene } from './pathTracingScene';
import type { SceneInstance } from '../scenes/types';

function upload(device: GPUDevice, source: ArrayBufferView | ArrayBuffer) {
  const size = source.byteLength;
  if (size > device.limits.maxStorageBufferBindingSize || !size) throw new Error('场景超出 WebGPU 缓冲区容量');
  const buffer = device.createBuffer({ size, usage: GPUBufferUsage.STORAGE, mappedAtCreation: true });
  const bytes =
    source instanceof ArrayBuffer ? new Uint8Array(source) : new Uint8Array(source.buffer, source.byteOffset, size);
  new Uint8Array(buffer.getMappedRange()).set(bytes);
  buffer.unmap();
  return buffer;
}

function textureAtlas(device: GPUDevice, maps: T.Texture[], linear = false) {
  const edge = linear
    ? Math.min(512, Math.max(1, ...maps.map((m) => Math.max(m.image.width, m.image.height))))
    : maps.length > 24
      ? 512
      : 1024;
  const mipLevelCount = linear ? Math.floor(Math.log2(edge)) + 1 : 1;
  const atlas = device.createTexture({
    mipLevelCount,
    size: [edge, edge, Math.max(1, maps.length)],
    format: linear ? 'rgba8unorm' : 'rgba8unorm-srgb',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  const canvas = Object.assign(document.createElement('canvas'), { width: edge, height: edge });
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  maps.forEach((map, z) => {
    let image = map.image;
    if (map instanceof T.DataTexture) {
      const data = map.image.data;
      if (!(data instanceof Uint8Array) || data.length !== image.width * image.height * 4) {
        throw new Error('不支持的颜色贴图格式');
      }
      const source = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height });
      source
        .getContext('2d')!
        .putImageData(new ImageData(new Uint8ClampedArray(data), image.width, image.height), 0, 0);
      image = source;
    }
    // Linear detail maps can be averaged directly, unlike sRGB albedo.
    for (let mipLevel = 0; mipLevel < mipLevelCount; mipLevel++) {
      const size = edge >> mipLevel;
      ctx.setTransform(1, 0, 0, map.flipY ? -1 : 1, 0, map.flipY ? size : 0);
      ctx.clearRect(0, 0, size, size);
      ctx.drawImage(image, 0, 0, size, size);
      device.queue.writeTexture(
        { texture: atlas, mipLevel, origin: [0, 0, z] },
        ctx.getImageData(0, 0, size, size).data,
        { bytesPerRow: size * 4 },
        [size, size, 1],
      );
    }
  });
  return atlas.createView({ dimension: '2d-array' });
}

// Each texture can have its own UV scale, rotation, and offset.
function detailRows(map: T.Texture | null, details: T.Texture[], scale: number) {
  if (!map) return [1, 0, 0, -1, 0, 1, 0, scale];
  if (map.matrixAutoUpdate) map.updateMatrix();
  const a = map.matrix.elements;
  return [a[0], a[3], a[6], details.indexOf(map), a[1], a[4], a[7], scale];
}

function packMaterials(materials: T.Material[], maps: T.Texture[], details: T.Texture[]) {
  const data = new Float32Array(materials.length * 40);
  materials.forEach((source, i) => {
    const m = source as T.MeshPhysicalMaterial & { castShadow?: boolean };
    const map = m.map;
    if (map?.matrixAutoUpdate) map.updateMatrix();
    const a = map?.matrix.elements ?? new T.Matrix3().elements;
    const transmission = Math.max(m.transmission ?? 0, m.transparent ? 1 - m.opacity : 0);
    data.set(
      [
        ...m.color.toArray(),
        map ? maps.indexOf(map) : -1,
        ...m.emissive.clone().multiplyScalar(m.emissiveIntensity).toArray(),
        m.ior || 1.5,
        m.roughness,
        m.metalness,
        transmission,
        m.alphaTest,
        a[0],
        a[3],
        a[6],
        m.castShadow === false ? 0 : 1,
        a[1],
        a[4],
        a[7],
        m.side === T.DoubleSide ? 0 : m.side === T.FrontSide ? 1 : -1,
        ...detailRows(m.normalMap, details, m.normalScale.x),
        ...detailRows(m.roughnessMap, details, m.normalScale.y),
        m.specularIntensity ?? 1,
        m.clearcoat ?? 0,
        m.clearcoatRoughness ?? 0,
        m.emissiveMap && m.emissiveMap === map ? 1 : 0,
      ],
      i * 40,
    );
  });
  return data;
}

function packLights(lights: T.Light[]) {
  const values: number[] = [];
  for (const l of lights) {
    if (l.userData.physicalSun || !l.visible || l.intensity <= 0) continue;
    const area = l instanceof T.RectAreaLight,
      spot = l instanceof T.SpotLight;
    if (!area && !spot && !(l instanceof T.PointLight)) continue;
    const axis = spot
      ? l.target.position.clone().sub(l.position).normalize()
      : new T.Vector3(0, 0, -1).applyQuaternion(l.quaternion);
    const u = new T.Vector3(area ? l.width : 0, 0, 0).applyQuaternion(l.quaternion);
    const v = new T.Vector3(0, area ? l.height : 0, 0).applyQuaternion(l.quaternion);
    values.push(
      ...l.position.toArray(),
      area ? 1 : spot ? 2 : 0,
      ...l.color.clone().multiplyScalar(l.intensity).toArray(),
      area ? l.width * l.height : 1,
      ...axis.toArray(),
      spot ? Math.cos(l.angle) : 0,
      ...u.toArray(),
      spot ? Math.max(Math.cos(l.angle) + 1e-6, Math.cos(l.angle * (1 - l.penumbra))) : 0,
      ...v.toArray(),
      0,
    );
  }
  return new Float32Array(values);
}

export async function uploadScene(
  device: GPUDevice,
  world: SceneInstance,
  signal: AbortSignal,
  progress: (fraction: number) => void,
) {
  const physical = createPathTracingScene(world);
  const generator = new PathTracingSceneGenerator(physical.scene);
  generator.attributes = ['position', 'normal', 'color', 'uv'];
  generator.setBVHWorker(traceBvhBuilder(signal));
  try {
    const { geometry: g, bvh, materials, lights } = await generator.generateAsync(progress);
    signal.throwIfAborted();
    const { roots } = MeshBVH.serialize(bvh, { cloneBuffers: false });
    if (roots.length !== 1 || !g.index || roots[0].byteLength % 32) throw new Error('场景层级格式不兼容');
    const order = new Uint32Array(g.index.count);
    for (let i = 0; i < order.length; i += 3) {
      const j = bvh.resolveTriangleIndex(i / 3) * 3;
      order[i] = g.index.getX(j);
      order[i + 1] = g.index.getX(j + 1);
      order[i + 2] = g.index.getX(j + 2);
    }
    const { position, normal, color, uv, materialIndex } = g.attributes;
    const pos = new Float32Array(position.count * 4);
    const attrib = new Float32Array(position.count * 8),
      bits = new Uint32Array(attrib.buffer);
    const channel = (x: number) => Math.round(T.MathUtils.clamp(x, 0, 1) * 255);
    for (let i = 0; i < position.count; i++) {
      pos[4 * i] = position.getX(i);
      pos[4 * i + 1] = position.getY(i);
      pos[4 * i + 2] = position.getZ(i);
      attrib[8 * i] = normal.getX(i);
      attrib[8 * i + 1] = normal.getY(i);
      attrib[8 * i + 2] = normal.getZ(i);
      const slot = materialIndex.getX(i);
      bits[8 * i + 3] = materials[slot].vertexColors
        ? channel(color.getX(i)) | (channel(color.getY(i)) << 8) | (channel(color.getZ(i)) << 16) | 0xff000000
        : 0xffffffff;
      attrib[8 * i + 4] = uv.getX(i);
      attrib[8 * i + 5] = uv.getY(i);
      bits[8 * i + 6] = slot;
    }
    const maps = [...new Set(materials.flatMap((m) => (m as T.MeshStandardMaterial).map ?? []))];
    const details = [
      ...new Set(
        materials.flatMap((source) => {
          const m = source as T.MeshStandardMaterial;
          return [m.normalMap, m.roughnessMap].filter((map): map is T.Texture => !!map);
        }),
      ),
    ];
    const lightData = packLights(lights);
    const env = physical.scene.environment as T.DataTexture;
    // Keep the baked ambient fill off camera rays. Both maps share the
    // equirectangular grid, so they fit in a single storage binding.
    const lighting = env.image.data;
    if (!(lighting instanceof Float32Array)) throw new Error('不支持的环境贴图格式');
    const background = physical.scene.background;
    const sky = new Float32Array(lighting.length * 2);
    sky.set(lighting);
    if (background instanceof T.Color) {
      for (let i = lighting.length; i < sky.length; i += 4) background.toArray(sky, i);
    } else if (
      background instanceof T.DataTexture &&
      background.image.data instanceof Float32Array &&
      background.image.data.length === lighting.length
    ) {
      sky.set(background.image.data, lighting.length);
    } else {
      sky.set(lighting, lighting.length);
    }
    const buffers = [
      roots[0],
      order,
      pos,
      attrib,
      packMaterials(materials, maps, details),
      lightData.length ? lightData : new Float32Array(20),
      sky,
    ].map((data) => upload(device, data));
    const atlas = textureAtlas(device, maps);
    const sampler = device.createSampler({
      minFilter: 'linear',
      mipmapFilter: 'linear',
      magFilter: 'linear',
      addressModeU: 'repeat',
      addressModeV: 'repeat',
    });
    return {
      buffers,
      atlas,
      details: textureAtlas(device, details, true),
      sampler,
      env: [env.image.width, env.image.height, physical.scene.environmentIntensity, lightData.length / 20],
    };
  } finally {
    generator.geometry.dispose();
    physical.dispose();
  }
}
