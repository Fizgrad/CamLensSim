import type { DataTexture, ShaderMaterial } from 'three';

// Each AABB already occupies two RGBA32F texels. Use the spare channels
// for node metadata so a hit doesn't trigger another texture lookup.
// Encode numerically: NaN payloads and subnormals don't survive every GPU.
export function packTraceNodes(bounds: Float32Array, nodes: Uint32Array) {
  // The library pads the two square textures independently.
  const count = Math.min(bounds.length / 8, nodes.length / 2);
  for (let i = 0; i < count; i++) {
    const flags = nodes[2*i], offset = nodes[2*i+1];
    if (offset > 0x1000000 || (flags > 2 && (flags >>> 16) !== 0xffff)) return false;
    bounds[8*i+3] = flags > 2 ? 65536 + (flags & 65535) : flags;
    bounds[8*i+7] = offset;
  }
  return true;
}

const distance = 'float boundsHitDistance;';
const hit = 'intersectsBVHNodeBounds( rayOrigin, rayDirection, bvh_bvhBounds, currNodeIndex, boundsHitDistance )';
const info = 'uvec2 boundsInfo = uTexelFetch1D( bvh_bvhContents, currNodeIndex ).xy;';

export function packedTraceShader(source: string) {
  const interfaceParts = ['usampler2D bvhContents;', 'bvh.bvhContents,', 'usampler2D bvh_bvhContents,'];
  if (![distance, hit, info, ...interfaceParts].every(part => source.includes(part))) return source;
  // Width is even. Both texels always belong to the same row.
  return source.replace('usampler2D bvhContents;', '')
    .replace('bvh.bvhContents,', '')
    .replace('usampler2D bvh_bvhContents,', '')
    .replace(distance, `
    uint width = uint(textureSize(bvh_bvhBounds, 0).x);
    uint first = currNodeIndex * 2u;
    ivec2 pos = ivec2(first % width, first / width);
    vec4 lower = texelFetch(bvh_bvhBounds, pos, 0);
    vec4 upper = texelFetchOffset(bvh_bvhBounds, pos, 0, ivec2(1,0));
    float boundsHitDistance;`)
    .replace(hit, 'intersectsBounds( rayOrigin, rayDirection, lower.xyz, upper.xyz, boundsHitDistance )')
    .replace(info, 'uvec2 boundsInfo = uvec2(lower.w, upper.w);');
}

// Compile the final shader while the worker builds the tree. Validate its
// data when it arrives and revert to library traversal on incompatible input.
export function prepareTraceNodes(material: ShaderMaterial) {
  const original = material.fragmentShader;
  const packed = packedTraceShader(original);
  if (packed === original) return;
  material.fragmentShader = packed;
  return () => {
    const bvh = material.uniforms.bvh?.value;
    const bounds: DataTexture = bvh?.bvhBounds, contents: DataTexture = bvh?.bvhContents;
    if (bounds?.internalFormat === 'RGBA32F' && contents?.internalFormat === 'RG32UI' && bounds.image.width % 2 === 0) {
      const data = bounds.image.data, nodes = contents.image.data;
      if (data instanceof Float32Array && nodes instanceof Uint32Array && packTraceNodes(data, nodes)) {
        bounds.needsUpdate = true;
        return true;
      }
    }
    material.fragmentShader = original;
    material.needsUpdate = true;
    return false;
  };
}
