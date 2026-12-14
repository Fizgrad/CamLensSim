// Retain the rest skeleton and skin weights, omitting the PMX physics and source archive.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';

const base = 'models/miku/source/Miku';
const output = 'models/prepared/miku.bin';
if (existsSync(base + '.pmx') || existsSync(base + '.rar')) {
  const data = existsSync(base + '.pmx') ? readFileSync(base + '.pmx')
    : execFileSync('tar', ['-xOf', base + '.rar', 'Miku.pmx'], { maxBuffer: 64 << 20 });
  // This reader targets the supplied PMX 2.0 dress rig and its index widths.
  if (!data.subarray(0, 17).equals(Buffer.from('504d582000000040080000020101020102', 'hex'))) {
    throw new Error('Unexpected Miku.pmx header');
  }
  let offset = 17;
  function count() { offset += 4; return data.readUInt32LE(offset - 4); }
  function string() {
    const size = count();
    offset += size;
    return data.toString('utf16le', offset - size, offset);
  }
  for (let i = 0; i < 4; i++) string();
  const vertices = count();
  const attributes = Buffer.alloc(vertices * 32);
  const joints = Buffer.alloc(vertices * 8);
  const weights = Buffer.alloc(vertices * 16);
  for (let i = 0; i < vertices; i++) {
    data.copy(attributes, i * 32, offset, offset + 32);
    const mode = data[offset + 32];
    const bytes = [2, 8, 24, 44][mode];
    if (!bytes) throw new Error('Unknown PMX skinning mode');
    // SDEF uses the same two weights as BDEF2. Three uses linear blending.
    const influences = [1, 2, 4, 2][mode];
    const start = offset + 33;
    for (let k = 0; k < influences; k++) {
      const joint = data.readInt16LE(start + 2 * k);
      const w = influences === 1 ? 1 : influences === 4 ? data.readFloatLE(start + 8 + 4 * k)
        : k ? 1 - data.readFloatLE(start + 4) : data.readFloatLE(start + 4);
      joints.writeUInt16LE(Math.max(0, joint), i * 8 + 2 * k);
      weights.writeFloatLE(joint < 0 ? 0 : w, i * 16 + 4 * k);
    }
    offset += 33 + bytes + 4;
  }
  const size = count() * 2;
  const indices = data.subarray(offset, offset + size);
  offset += size;
  const textures = Array.from({ length: count() }, () => string().split('\\').pop().replace(/\.(bmp|tga)$/i, '.png'));
  const materials = Array.from({ length: count() }, () => {
    const name = string();
    string();
    const color = Array.from({ length: 4 }, (_, i) => data.readFloatLE(offset + i * 4));
    offset += 65;
    const map = textures[data.readInt8(offset)] ?? null;
    offset += 5;
    string();
    return { name, color, map, count: count() };
  });
  if (materials.reduce((n, m) => n + m.count, 0) * 2 !== size) throw new Error('Invalid PMX groups');
  const bones = Array.from({ length: count() }, () => {
    const name = string();
    string();
    const position = [0, 4, 8].map(delta => data.readFloatLE(offset + delta));
    const parent = data.readInt16LE(offset + 12);
    const flags = data.readUInt16LE(offset + 18);
    offset += 20 + (flags & 1 ? 2 : 12);
    if (flags & 0x300) offset += 6;
    if (flags & 0x400) offset += 12;
    if (flags & 0x800) offset += 24;
    if (flags & 0x2000) offset += 4;
    if (flags & 0x20) {
      offset += 10;
      for (let links = count(); links > 0; links--) offset += data[offset + 2] ? 27 : 3;
    }
    return { name, parent, position };
  });
  const header = Buffer.from(JSON.stringify({ vertices, materials, bones }));
  const prefix = Buffer.alloc(4 + Math.ceil(header.length / 4) * 4, 32);
  prefix.writeUInt32LE(prefix.length);
  header.copy(prefix, 4);
  const packed = Buffer.concat([prefix, attributes, joints, weights, indices]);
  if (!existsSync(output) || !readFileSync(output).equals(packed)) {
    mkdirSync('models/prepared', { recursive: true });
    writeFileSync(output, packed);
  }
} else if (existsSync(output)) {
  rmSync(output);
}
await import('./prepare-fbx.mjs');
