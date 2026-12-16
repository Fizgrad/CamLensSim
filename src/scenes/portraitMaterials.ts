import * as T from 'three';

const profiles = {
  // Base roughness, metalness, relief, clear coat. The maps modulate these values.
  skin: [0.56, 0, 0.075, 0.025],
  hair: [0.35, 0, 0, 0.1],
  cloth: [0.88, 0, 0.19, 0],
  leather: [0.43, 0, 0.11, 0.13],
  metal: [0.29, 0.82, 0.035, 0.09],
  gem: [0.19, 0.23, 0, 0.6],
  eye: [0.26, 0, 0, 0.2],
  glass: [0.17, 0, 0, 0.85],
} as const;
export type Surface = keyof typeof profiles;

function detail(kind: Surface) {
  const size = 128, n = size * size;
  const height = new Float32Array(n);
  const normal = new Uint8Array(4 * n), rough = new Uint8Array(4 * n);
  let seed = 5834;
  const random = () => ((seed = Math.imul(seed, 1664525) + 1013904223 | 0) >>> 0) / 4294967296;
  for (let i = 0; i < n; i++) {
    const x = i % size, y = i >> 7;
    const weave = Math.cos(x * Math.PI / 2) * Math.sin(y * Math.PI / 2);
    height[i] = kind === 'cloth' ? 0.6 * weave + random() * 0.4 : random() ** 3;
    const r = Math.round(255 * (0.86 + 0.08 * height[i] + random() * 0.06));
    rough.set([r, r, r, 255], 4 * i);
  }
  for (let i = 0; i < n; i++) {
    const dx = height[i] - height[(i & ~127) + ((i + 1) % size)];
    const dy = height[i] - height[(i + size) % n];
    const scale = 127 / Math.hypot(dx, dy, 1);
    normal.set([128 + dx * scale, 128 + dy * scale, 128 + scale, 255], i * 4);
  }
  function tile(bytes: Uint8Array) {
    const map = new T.DataTexture(bytes, size, size);
    map.wrapS = map.wrapT = T.RepeatWrapping;
    map.repeat.setScalar(kind === 'skin' ? 10 : 7);
    map.generateMipmaps = true;
    map.minFilter = T.LinearMipmapLinearFilter;
    map.magFilter = T.LinearFilter;
    map.needsUpdate = true;
    return map;
  }
  return { normalMap: tile(normal), roughnessMap: tile(rough) };
}

// Follow painted locks in UV space. Keep bright ridges smoother than their
// flanks, damping reflections where the luminance changes across strands.
function strandRoughness(atlas: T.Texture) {
  if (!atlas.image || typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  const image = atlas.image as CanvasImageSource & { width: number; height: number };
  const scale = Math.min(1, 1024 / Math.max(image.width, image.height));
  const w = canvas.width = Math.max(1, Math.round(image.width * scale));
  const h = canvas.height = Math.max(1, Math.round(image.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(image, 0, 0, w, h);
  const bitmap = ctx.getImageData(0, 0, w, h);
  const pixels = bitmap.data;
  // This atlas also paints yellow streaks directly into the turquoise locks.
  // Neutralise just that hue in the actor's runtime copy, preserving alpha.
  if (atlas.name === 'hair_miku.png') {
    for (let i = 0; i < pixels.length; i += 4) {
      const mix = T.MathUtils.smoothstep(pixels[i] - pixels[i + 2], 0, 20);
      pixels[i] = T.MathUtils.lerp(pixels[i], .75 * pixels[i + 1], mix);
      pixels[i + 2] = T.MathUtils.lerp(pixels[i + 2], .95 * pixels[i + 1], mix);
    }
    ctx.putImageData(bitmap, 0, 0);
    atlas.image = canvas;
    atlas.needsUpdate = true;
  }
  const luma = new Uint8Array(w * h);
  for (let i = 0; i < luma.length; i++) {
    const j = 4 * i;
    luma[i] = .213 * pixels[j] + .715 * pixels[j + 1] + .072 * pixels[j + 2];
  }
  const data = new Uint8Array(pixels.length);
  const directions = new Uint8Array(pixels.length);
  for (let i = 0; i < luma.length; i++) {
    const x = i % w;
    const dx = luma[x ? i - 1 : i] - luma[x < w - 1 ? i + 1 : i];
    const dy = luma[i >= w ? i - w : i] - luma[i < luma.length - w ? i + w : i];
    const gradient = Math.hypot(dx,dy);
    const edge = Math.min(32,gradient);
    // Painted strand boundaries define the direction of the specular lobe.
    // Keep flat atlas regions and transparent edges isotropic.
    directions[4*i] = 128+127*dx/Math.max(gradient,1);
    directions[4*i+1] = 128+127*dy/Math.max(gradient,1);
    directions[4*i+2] = pixels[4*i+3]*edge/32;
    directions[4*i+3] = 255;
    data[4 * i + 1] = Math.min(255, 247 - .15 * luma[i] + edge);
    data[4 * i + 3] = 255;
  }
  const map = new T.DataTexture(data, w, h);
  map.flipY = atlas.flipY;
  map.wrapS = atlas.wrapS;
  map.wrapT = atlas.wrapT;
  map.generateMipmaps = true;
  map.minFilter = T.LinearMipmapLinearFilter;
  map.magFilter = T.LinearFilter;
  map.needsUpdate = true;
  const direction = map.clone();
  direction.source = new T.Source({data:directions,width:w,height:h});
  direction.needsUpdate = true;
  return {roughness:map,direction};
}

// Share maps within an actor. disposeScene owns them for that actor's lifetime.
export function portraitMaterials() {
  const strands = new Map<T.Texture, ReturnType<typeof strandRoughness>>();
  const tiles = new Map<Surface, ReturnType<typeof detail>>();
  return (kind: Surface, map: T.Texture | null, opacity = 1) => {
    const [roughness, metalness, relief, clearcoat] = profiles[kind];
    if (relief && !tiles.has(kind)) tiles.set(kind, detail(kind));
    if (kind === 'hair' && map && !strands.has(map)) strands.set(map, strandRoughness(map));
    const strand = kind==='hair' && map ? strands.get(map) : undefined;
    const material = new T.MeshPhysicalMaterial({
      anisotropy: strand ? .42 : 0, anisotropyMap: strand?.direction ?? null,
      ...tiles.get(kind), map, roughness, metalness, clearcoat,
      normalScale: new T.Vector2(relief, relief), side: T.DoubleSide,
      clearcoatRoughness: kind === 'eye' ? 0.18 : 0.24,
      specularIntensity: kind === 'eye' ? 0.4 : 1,
      roughnessMap: strand?.roughness ?? tiles.get(kind)?.roughnessMap ?? null,
      sheen: kind === 'cloth' ? 0.19 : 0,
      sheenColor: 0xe2d9db, sheenRoughness: 0.82,
      opacity, transparent: opacity < 0.99, alphaTest: kind === 'hair' ? 0.4 : 0.12,
    });
    // Preserve painted seams and iris detail in oblique portrait poses.
    if (map && (kind === 'cloth' || kind === 'eye' || kind === 'skin')) {
      map.anisotropy = Math.max(map.anisotropy, 4);
    }
    if (kind === 'hair' && map) {
      // WebGLTextures clamps the requested filtering to the hardware limit.
      map.anisotropy = 8;
      material.onBeforeRender = renderer => {
        const coverage = (renderer.getRenderTarget()?.samples ?? 0) > 0;
        if (material.alphaToCoverage !== coverage) {
          material.alphaToCoverage = coverage;
          material.needsUpdate = true;
        }
      };
    }
    material.name = kind;
    material.userData.surface = kind;
    return material;
  };
}

// Gilded trim and fabric share UV islands on the two supplied costume atlases.
// Use a soft gold mask only on those costume maps, never on skin or hair.
export function costumeTrim(material: T.MeshPhysicalMaterial) {
  const atlas = material.map;
  if (!atlas?.image || typeof document === 'undefined') return;
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.drawImage(atlas.image as CanvasImageSource, 0, 0, size, size);
  const pixels = ctx.getImageData(0, 0, size, size).data;
  const packed = new Uint8Array(pixels.length);
  const noise = material.roughnessMap!.image.data as Uint8Array;
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i], g = pixels[i+1], b = pixels[i+2];
    const gold = T.MathUtils.smoothstep(r-b, 20, 69) * T.MathUtils.smoothstep(g-b, 6, 30)
      * T.MathUtils.smoothstep(r, 116, 210) * (1 - T.MathUtils.smoothstep(r-g, 48, 75));
    packed[i+1] = noise[i % noise.length] * (1 - 0.62 * gold);
    packed[i+2] = 210 * gold;
    packed[i+3] = 255;
  }
  const mask = new T.DataTexture(packed, size, size);
  mask.flipY = atlas.flipY;
  mask.wrapS = atlas.wrapS;
  mask.wrapT = atlas.wrapT;
  mask.generateMipmaps = true;
  mask.minFilter = T.LinearMipmapLinearFilter;
  mask.magFilter = T.LinearFilter;
  mask.needsUpdate = true;
  material.metalness = 1;
  material.metalnessMap = material.roughnessMap = mask;
}

// Thin, open FBX surfaces have no reliable optical thickness. Transmission
// would refract the background through them and incur a second render pass.
// Keep skin opaque and use broad, warm grazing scatter on both render paths.
export function skinResponse(material: T.MeshPhysicalMaterial) {
  material.userData.surface = 'skin';
  material.sheen = .22;
  material.sheenColor.setHex(0xe8846c);
  material.sheenRoughness = .81;
  material.specularIntensity = .68;
  material.color.multiplyScalar(.88);
}

// Bake a subtle blood-colour variation into the authored (pre-AO) diffuse
// colour. Coordinates follow the eye line and scale with interpupillary distance.
// The PMX and studio subjects already have painted complexion variation.
export function complexion(mesh: T.Mesh, world: T.BufferAttribute, eyes: T.Vector3[]) {
  if (eyes.length !== 2 || mesh.geometry.hasAttribute('color')) return;
  const across = eyes[1].clone().sub(eyes[0]);
  const width = across.length();
  if (width < .01) return;
  across.normalize();
  const forward = across.clone().cross(new T.Vector3(0, 1, 0)).normalize();
  const down = across.clone().cross(forward);
  const center = eyes[0].clone().lerp(eyes[1], .5);
  const p = new T.Vector3();
  const g = mesh.geometry, materials = [mesh.material].flat();
  const groups = g.groups.length ? g.groups : [{ start: 0, count: g.index?.count ?? world.count, materialIndex: 0 }];
  let tint: T.BufferAttribute | undefined;
  for (const group of groups) {
    if (materials[group.materialIndex ?? 0]?.userData.surface !== 'skin') continue;
    for (let j = group.start; j < group.start + group.count; j++) {
      const i = g.index?.getX(j) ?? j;
      p.fromBufferAttribute(world, i).sub(center).divideScalar(width);
      const y = p.dot(down), x = Math.abs(p.dot(across));
      if (y < -.65 || y > 1.55 || x > 1.4 || p.dot(forward) < -.7) continue;
      const cheek = Math.exp(-(((x-.57)/.34)**2 + ((y-.34)/.25)**2));
      const nose = Math.exp(-((x/.17)**2 + ((y-.33)/.28)**2));
      const jaw = Math.exp(-(((y-.98)/.29)**2 + (x/.88)**2));
      const flush = cheek + .58*nose;
      tint ??= new T.BufferAttribute(new Float32Array(world.count * 3).fill(1), 3);
      tint.setXYZ(i, 1 + .046*flush - .042*jaw, 1 - .16*flush - .08*jaw, 1 - .116*flush - .094*jaw);
    }
  }
  if (tint) g.setAttribute('color', tint);
}
