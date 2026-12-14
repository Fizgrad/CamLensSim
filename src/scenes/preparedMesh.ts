import * as T from 'three';
import { asset } from './portraitOptions';
import reviewed from './portraitSurfaces.json';
import type { Surface } from './portraitMaterials';

interface Part { kind: Surface; map: string; start: number; count: number }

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

// Layout written by prepare-fbx.mjs. Attribute blocks share the downloaded buffer.
export async function preparedMesh(id: string, url: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error('无法读取模型 ' + id);
  const data = await response.arrayBuffer();
  const offset = new DataView(data).getUint32(0, true);
  const { vertices, groups }: { vertices: number; groups: Part[] } =
    JSON.parse(new TextDecoder().decode(new Uint8Array(data, 4, offset - 4)));
  const geo = new T.BufferGeometry();
  for (const [key, start, size] of [['position', 0, 3], ['normal', 3, 3], ['uv', 6, 2]] as const) {
    geo.setAttribute(key, new T.BufferAttribute(new Float32Array(data, offset + vertices * start * 4, vertices * size), size));
  }
  const head = new Float32Array(data, offset + vertices * 32, vertices);
  geo.setIndex(new T.BufferAttribute(new Uint32Array(data, offset + vertices * 36), 1));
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
  const parts = splitSurfaces(id, groups, geo.index!.array as Uint32Array).map(({ start, count, kind, map }, index) => {
    geo.addGroup(start, count, index);
    return { kind, map: maps.get(map)! };
  });
  return { geo, parts, head };
}
