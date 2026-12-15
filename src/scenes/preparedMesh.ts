import * as T from 'three';
import type { Joint } from './portraitRig';
import { deinterleaveGeometry } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { asset } from './portraitOptions';
import reviewed from './portraitSurfaces.json';
import type { Surface } from './portraitMaterials';

interface Part { kind: Surface; map: string; start: number; count: number; opaque?: boolean; feathers?: boolean }

interface Review { start: number; count: number; map: string; skin: number[] }
const surfaces: Record<string, Record<number, Review>> = reviewed;

// Split mixed atlases into two contiguous draw ranges. Keep the UVs, weights
// and triangle winding intact, including for the static path tracer.
function splitSurfaces(id: string, groups: Part[], indices: Uint32Array) {
  return groups.flatMap((part, index) => {
    const entry = surfaces[id]?.[index];
    if (!entry || !entry.skin.length) return [part];
    const { start, count, map } = part;
    if (entry.start * 3 !== start || entry.count * 3 !== count || entry.map !== map || part.kind !== 'cloth') {
      console.warn('Surface review is stale', id, index);
      return [part];
    }
    const source = indices.slice(start, start + count);
    let cursor = start;
    const ends = [0, ...entry.skin, count / 3];
    const result: Part[] = [];
    for (const kind of ['cloth', 'skin'] as const) {
      const begin = cursor;
      for (let i = kind === 'cloth' ? 0 : 1; i + 1 < ends.length; i += 2) {
        const run = source.subarray(ends[i] * 3, ends[i + 1] * 3);
        indices.set(run, cursor);
        cursor += run.length;
      }
      if (cursor > begin) result.push({ start: begin, count: cursor - begin, kind, map });
    }
    return result;
  });
}

// These two costume atlases mask the neck along with hidden skin underneath
// clothing. Keep the covered triangles masked and expose only the neck.
function separateNeck(id: string, geo: T.BufferGeometry, part: Part): Part[] {
  if (part.kind !== 'skin' || !['chisa', 'lynae'].includes(id) || part.map !== (id === 'chisa' ? '3.png' : '2.png')) {
    return [part];
  }
  const positions = geo.attributes.position;
  const indices = geo.index!.array as Uint32Array;
  const neck: number[] = [];
  let cursor = part.start;
  for (let j = part.start; j < part.start + part.count; j += 3) {
    const a = indices[j], b = indices[j + 1], c = indices[j + 2];
    if (Math.max(positions.getY(a), positions.getY(b), positions.getY(c)) > -.145) {
      neck.push(a, b, c);
    } else {
      indices[cursor++] = a;
      indices[cursor++] = b;
      indices[cursor++] = c;
    }
  }
  indices.set(neck, cursor);
  return [{ ...part, count: cursor - part.start },
    { ...part, start: cursor, count: neck.length, opaque: true }].filter(p => p.count > 0);
}

// Layout written by prepare-fbx.mjs. Attribute blocks share the downloaded buffer.
export async function preparedMesh(id: string, url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('无法读取模型 ' + id);
  const data = await response.arrayBuffer();
  const offset = new DataView(data).getUint32(0, true);
  const { vertices, groups, bones }: { vertices: number; groups: Part[]; bones?: Joint[] } =
    JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, offset - 4)));
  const geo = new T.BufferGeometry();
  const fields = [['position', 0, 3], ['normal', 3, 3], ['uv', 6, 2]] as const;
  if (bones) {
    const buffer = new T.InterleavedBuffer(new Float32Array(data, offset, vertices * 8), 8);
    for (const [key, start, size] of fields) {
      geo.setAttribute(key, new T.InterleavedBufferAttribute(buffer, size, start));
    }
    deinterleaveGeometry(geo);
    geo.setAttribute('skinIndex', new T.BufferAttribute(new Uint16Array(data, offset + vertices * 32, vertices * 4), 4));
    geo.setAttribute('skinWeight', new T.BufferAttribute(new Float32Array(data, offset + vertices * 40, vertices * 4), 4));
  } else {
    // The robin is a static posed mesh and still uses the planar layout.
    for (const [key, start, size] of fields) {
      geo.setAttribute(key, new T.BufferAttribute(new Float32Array(data, offset + vertices * start * 4, vertices * size), size));
    }
  }
  if (id === 'robin' && groups.some(group => group.feathers)) {
    const packed = new Float32Array(data, offset + vertices * 32, vertices);
    const colors = new Float32Array(vertices * 3);
    const tint = new T.Color();
    for (let i = 0; i < vertices; i++) tint.setHex(packed[i]).toArray(colors, i * 3);
    geo.setAttribute('color', new T.BufferAttribute(colors, 3));
  }
  geo.setIndex(new T.BufferAttribute(new Uint32Array(data, offset + vertices * (bones ? 56 : 36)), 1));
  const maps = new Map<string, T.Texture>();
  await Promise.all([...new Set(groups.map(g => g.map))].map(async name => {
    const path = asset('/' + id + '/' + name);
    if (!path) throw new Error('缺少贴图 ' + id + '/' + name);
    const map = await new T.TextureLoader().loadAsync(path);
    await map.image?.decode?.();
    map.colorSpace = T.SRGBColorSpace;
    map.wrapS = map.wrapT = T.RepeatWrapping;
    maps.set(name, map);
  }));
  const surfaces = splitSurfaces(id, groups, geo.index!.array as Uint32Array);
  const parts = surfaces.flatMap(part => separateNeck(id, geo, part)).map(({ start, count, kind, map, opaque, feathers }, index) => {
    geo.addGroup(start, count, index);
    return { kind, map: maps.get(map)!, opaque, feathers };
  });
  return { geo, parts, bones };
}
