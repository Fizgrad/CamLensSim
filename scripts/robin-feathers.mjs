// Bake the source atlas tint at feather vertices so both the rasterizer and
// the single-UV path tracer can use the second atlas for individual barbs.
import { PNG } from 'pngjs';
import { readFileSync, writeFileSync } from 'node:fs';

export function featherAtlas(folder, out) {
  const read = (channel) => PNG.sync.read(readFileSync(folder + '/textures/' + channel + '.png'));
  const pigment = read('UV1_eurasianrobin_color');
  const relief = read('UV2_eurasianrobin_normal');
  const mask = new PNG({width:relief.width, height:relief.height});
  for (let i = 0; i < relief.data.length; i += 4) {
    // White texels carry the per-vertex tint without adding an atlas colour.
    mask.data[i] = mask.data[i+1] = mask.data[i+2] = 255;
    mask.data[i+3] = relief.data[i+3];
  }
  writeFileSync(out + '/barbs.png', PNG.sync.write(mask));
  return (u, v) => {
    const x = Math.floor((u - Math.floor(u)) * pigment.width);
    const y = Math.floor((Math.ceil(v) - v) * pigment.height);
    const offset = 4 * (y * pigment.width + x);
    return pigment.data.readUIntBE(offset, 3);
  };
}
