import { expect,it } from 'vitest';
import { DEFAULT_PARAMETERS } from '../data/equipment';
import { photoTiles } from './tiles';
import { dngWriter } from './dng';
import { exposureSamples } from './sampling';

it('covers every sensor without holes or duplicate crops',()=>{
  for (const w of [768,1440,2048,3840,5760,7680]) for (const h of [Math.round(w*15.6/23.5),Math.round(w*13/17.3)]) {
    for (const [core,margin] of [[768,32],[1152,448]]) {
      const tiles = photoTiles(w,h,core,margin);
      expect(tiles.reduce((n,t)=>n+t.w*t.h,0)).toBe(w*h);
      for (const [i,t] of tiles.entries()) {
        expect(t.width).toBe(tiles[0].width);
        expect(t.height).toBe(tiles[0].height);
        expect(t.x >= t.left && t.x+t.w <= t.left+t.width).toBe(true);
        expect(h-t.y-t.h >= t.bottom && h-t.y <= t.bottom+t.height).toBe(true);
        expect(t.left+t.width<=w && t.bottom+t.height<=h).toBe(true);
        expect(tiles.slice(0,i).some(b=>t.x<b.x+b.w && b.x<t.x+t.w && t.y<b.y+b.h && b.y<t.y+t.h)).toBe(false);
      }
    }
  }
});

it('assembles overlapping bottom-up floating-point buffers into top-down DNG pixels',async()=>{
  const width=225,height=201;
  const writer=dngWriter(width,height,DEFAULT_PARAMETERS);
  for (const t of photoTiles(width,height,96,32)) {
    const data=new Float32Array(4*t.width*t.height);
    for (let y=0;y<t.height;y++) for(let x=0;x<t.width;x++) {
      data[(y*t.width+x)*4]=(t.left+x+(height-1-y-t.bottom)*width)*16/65535;
    }
    writer.write(data,t);
  }
  const file=new DataView(await writer.finish().arrayBuffer());
  const start=file.byteLength-width*height*6;
  for(let pixel=0;pixel<width*height;pixel++) {
    if(file.getUint16(start+pixel*6,true)!==pixel) throw new Error('Wrong crop at '+pixel);
  }
});

it('spreads all fine samples over the pixel and the shutter interval',()=>{
  for (const n of [4,8,16,32,64]) {
    const samples=exposureSamples(2,1/30,n);
    for(const k of ['dx','dy','time'] as const) expect(new Set(samples.map(s=>s[k])).size).toBe(n);
  }
});
