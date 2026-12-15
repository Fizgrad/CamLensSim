// Build indexed portrait meshes offline. The browser never parses archives,
// FBX morph targets, embedded images or duplicate expression passes.
import { featherAtlas } from './robin-feathers.mjs';
import { rigInputs, skinPortrait } from './portrait-skin.mjs';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, readdirSync, statSync } from 'node:fs';
import { StaticGeometryGenerator } from 'three-mesh-bvh';
import * as T from 'three';
import { FBXLoader } from 'three/examples/jsm/loaders/FBXLoader.js';
import { mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

const folders = {
  jahoda: 'genshin-impact-jahoda',
  cartethyia: 'cartethyia-wuthering-waves',
  phoebe: 'phoebe-hair-silky-version-wuthering-waves',
  phrolova: 'phrolova-wuthering-waves',
  elysia: 'elysia-honkai-impact',
  maid: 'elysia-maid-honkai-impact',
  lynae: 'lynae-from-wuthering-waves',
  chisa: 'chisa-wuthering-waves',
  summer: 'chisa-swimming-suit-wuthering-waves',
  denia: 'denia-wuthering-waves',
  robin: 'eurasian-robin-free-download',
};

// FBXLoader expects a DOM even when only reading the original texture names.
globalThis.window = { URL };
T.TextureLoader.prototype.load = function (path) {
  return Object.assign(new T.Texture(), { path });
};

function prepare(id, folder) {
  const base = 'models/' + folder;
  const out = 'models/prepared/' + id;
  const output = out + '/actor.bin';
  const source = base + '/source';
  const file = existsSync(source) && readdirSync(source).find(f => /\.(zip|rar|fbx)$/i.test(f));
  if (!file || (id !== 'chisa' && !existsSync(base + '/textures'))) {
    // A Pages checkout includes the prepared portraits without their source archives.
    return;
  }
  const path = source + '/' + file;
  const inputs = id === 'robin' ? [path, import.meta.filename, 'scripts/robin-feathers.mjs'] : [path, import.meta.filename, ...rigInputs];
  if (id !== 'chisa') inputs.push(...readdirSync(base + '/textures').map(f => base + '/textures/' + f));
  if (existsSync(output) && inputs.every(f => statSync(f).mtimeMs < statSync(output).mtimeMs)) {
    const data = readFileSync(output);
    const { groups, bones } = JSON.parse(data.toString('utf8', 4, data.readUInt32LE()));
    if ((id === 'robin' ? groups.some(g => g.feathers) : bones) && groups.every(g => existsSync(out + '/' + g.map))) return;
  }
  console.log('Preparing', id);
  mkdirSync(out, { recursive: true });
  const extract = entry => execFileSync('tar', ['-xOf', path, entry], { maxBuffer: 256 << 20 });
  const data = /\.fbx$/i.test(file) ? readFileSync(path) :
    extract(execFileSync('tar', ['tf', path]).toString().split('\n').find(f => /\.fbx$/i.test(f)));
  const model = new FBXLoader().parse(data.buffer.slice(data.byteOffset, data.byteOffset + data.length), '');
  if (id === 'chisa') model.rotateX(-Math.PI / 2);
  // Freeze the supplied perched pose so the raster and path-tracing scenes agree.
  if (id === 'robin') {
    const mixer = new T.AnimationMixer(model);
    mixer.clipAction(T.AnimationClip.findByName(model.animations, 'Bird|land_idle_A1')).play();
    mixer.setTime(0.35);
  }
  model.updateMatrixWorld(true);
  const tint = id === 'robin' ? featherAtlas(base, out) : null;
  const parts = new Map();
  const p = new T.Vector3();
  const eyes = new T.Box3(), bounds = new T.Box3();
  model.traverse(mesh => {
    if (!mesh.isMesh) return;
    let geo = mesh.geometry;
    if (id === 'robin') {
      if (!mesh.isSkinnedMesh) return;
      mesh.skeleton.update();
      const generator = new StaticGeometryGenerator(mesh);
      generator.attributes = ['position', 'normal', 'uv', 'uv1'];
      geo = generator.generate();
      geo.groups = mesh.geometry.groups;
    } else geo.applyMatrix4(mesh.matrixWorld);
    const { position, normal, uv } = geo.attributes;
    const groups = geo.groups.length ? geo.groups : [{ start: 0, count: position.count, materialIndex: 0 }];
    for (const { start, count, materialIndex: i } of groups) {
      const mat = [mesh.material].flat()[i];
      if ((id === 'denia' && [1,2,10,12,13,14,15].includes(i)) ||
          (id === 'summer' && [1,3,11].includes(i))) continue;
      let map = mat.map?.path;
      if (map?.startsWith('blob:')) map = mat.map.name + '.png';
      if (id === 'chisa' || id === 'lynae') map = mat.name.replace(/^MI_/, 'T_') + '_D.png';

      if (!map && id !== 'jahoda') continue;
      let kind = /^(eyes|眼睛|hi2|Eye_Hi)$/i.test(mesh.name) || /^(eyes|Eye1-bai|Eye_\+|MI_.*Eye)$/i.test(mat.name)
        ? 'eye' : /hair|bangs|头发/i.test(map) ? 'hair' : /face|脸/i.test(map) ? 'skin'
        : /metal|金属/.test(mesh.name.toLowerCase()) ? 'metal' : 'cloth';
      if (id === 'jahoda') {
        // Keep the original expression exclusions and distinct atlas surfaces.
        if ((i >= 8 && i < 15) || i >= 24) continue;
        kind = i === 7 ? 'eye' : i === 23 ? 'glass' : i === 17 ? 'leather'
          : i < 8 || i === 21 || i === 22 ? 'skin' : i < 18 ? 'hair' : 'cloth';
        map = i < 7 ? '颜.png' : i >= 15 && i < 18 ? '髮.png' : '体.png';
      }
      const feathers = id === 'robin' && ['robin_feather', 'robin_wings'].includes(mesh.name);
      if (feathers) map = 'barbs.png';
      const key = kind + map;
      if (!parts.has(key)) parts.set(key, { kind, map, feathers, values: [] });
      const { values } = parts.get(key);
      const attached = /帽子|发卡|头饰|头带|头花|头巾|earrings|bandage|Hairpin|Down_Ear/.test(mesh.name);
      for (let j = start; j < start + count; j++) {
        p.fromBufferAttribute(position, j);
        bounds.expandByPoint(p);
        if (kind === 'eye') eyes.expandByPoint(p);
        const coords = feathers ? geo.attributes.uv1 : uv;
        const tag = feathers ? tint(uv.getX(j),uv.getY(j)) : +attached;
        values.push(...p, normal.getX(j), normal.getY(j), normal.getZ(j), coords.getX(j), coords.getY(j), tag);
      }
    }
  });
  if (eyes.isEmpty()) throw new Error('Missing eyes for ' + id);
  const center = eyes.getCenter(new T.Vector3());
  if (id === 'robin') console.log('Robin', center, bounds);
  const scale = (id === 'robin' ? 0.13 : 1.57552) / (center.y - bounds.min.y);
  const groups = [], positions = [], normals = [], uvs = [], head = [];
  const copied = new Map();
  for (const { kind, map, values, feathers } of parts.values()) {
    if (!feathers && !copied.has(map)) {
      const name = copied.size + '.png';
      writeFileSync(out + '/' + name, id === 'chisa' ? extract('Textures/' + map) : readFileSync(base + '/textures/' + map));
      copied.set(map, name);
    }
    groups.push({ kind, ...(feathers ? { feathers: true, map } : { map: copied.get(map) }), start: head.length, count: values.length / 9 });
    for (let j = 0; j < values.length; j += 9) {
      p.fromArray(values, j).sub(center).multiplyScalar(scale);
      positions.push(...p);
      normals.push(values[j+3], values[j+4], values[j+5]);
      uvs.push(values[j+6], values[j+7]);
      // A static bird needs no head weights. Float32 stores RGB24 exactly.
      if (id === 'robin') {
        head.push(feathers ? values[j+8] : 0xffffff);
        continue;
      }
      const rigid = values[j+8] || kind === 'eye' || kind === 'skin';
      const weight = kind === 'hair' ? T.MathUtils.smoothstep(p.y, -0.6, -0.12)
        : T.MathUtils.smoothstep(p.y, -0.13, -0.052) * (1 - T.MathUtils.smoothstep(Math.abs(p.x), 0.09, 0.14));
      head.push(rigid ? 1 : weight);
    }
  }
  const geo = new T.BufferGeometry();
  for (const [name, values, size] of [['position',positions,3], ['normal',normals,3], ['uv',uvs,2], ['head',head,1]]) {
    geo.setAttribute(name, new T.Float32BufferAttribute(values, size));
  }
  const indexed = mergeVertices(geo, 1e-6);
  const vertices = indexed.attributes.position.count;
  const header = Buffer.from(JSON.stringify({ groups, vertices }));
  const prefix = Buffer.alloc(4 + Math.ceil(header.length / 4) * 4, 32);
  prefix.writeUInt32LE(prefix.length);
  header.copy(prefix, 4);
  const packed = Buffer.concat([prefix, ...Object.values(indexed.attributes).map(a => Buffer.from(a.array.buffer)),
    Buffer.from(Uint32Array.from(indexed.index.array).buffer)]);
  writeFileSync(output, id === 'robin' ? packed : skinPortrait(id, packed));
}

for (const [id, folder] of Object.entries(folders)) prepare(id, folder);
