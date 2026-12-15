import type { RenderTile } from './tiles';
import type { CameraParameters } from '../domain/types';

// Little-endian TIFF, one uncompressed LinearRaw strip and a separate EXIF IFD.
// The virtual sensor measures all three linear sRGB channels at each pixel.
export function encodeDng(rgba: Float32Array, width: number, height: number, p: CameraParameters) {
  if (rgba.length !== width * height * 4 || !width || !height) throw new Error('RAW 尺寸不匹配');
  const writer = dngWriter(width,height,p);
  writer.write(rgba,{left:0,bottom:0,x:0,y:0,w:width,h:height,width,height,fullWidth:width,fullHeight:height});
  return writer.finish();
}

export function dngWriter(width:number,height:number,p:CameraParameters) {
  const header = new ArrayBuffer(2048);
  const v = new DataView(header);
  const u16 = (pos:number, n:number) => v.setUint16(pos,n,true);
  const u32 = (pos:number, n:number) => v.setUint32(pos,n,true);
  const ascii = (s:string) => Array.from(new TextEncoder().encode(s + '\0'));
  const rational = (x:number) => [Math.round(x * 1e6), 1e6];
  const exposure = p.shutterSeconds;
  const inverse = Math.round(1 / exposure);
  const exifOffset = 512;
  type Tag = [number, number, number[]];
  let extra = 640;
  function directory(offset:number, tags:Tag[]) {
    u16(offset,tags.length);
    tags.forEach(([tag,type,data],i) => {
      const pos = offset + 2 + 12*i;
      const bytes = type === 3 ? 2 : type <= 2 ? 1 : 4;
      u16(pos,tag); u16(pos+2,type);
      u32(pos+4, data.length / (type === 5 || type === 10 ? 2 : 1));
      let start = pos+8;
      if (bytes*data.length > 4) {
        start = extra;
        u32(pos+8,start);
        extra += (bytes*data.length+3) & ~3;
      }
      data.forEach((n,j) => {
        const at = start + j*bytes;
        if (bytes === 1) v.setUint8(at,n);
        else if (bytes === 2) u16(at,n);
        else u32(at,n);
      });
    });
  }
  u16(0,0x4949); u16(2,42); u32(4,8);
  directory(8,[
    [254,4,[0]], [256,4,[width]], [257,4,[height]], [258,3,[16,16,16]],
    [259,3,[1]], [262,3,[34892]], [271,2,ascii('CamLensSim')], [272,2,ascii('Virtual RGB')],
    [273,4,[header.byteLength]], [274,3,[1]], [277,3,[3]], [278,4,[height]],
    [279,4,[width*height*6]], [284,3,[1]], [305,2,ascii('CamLensSim')], [34665,4,[exifOffset]],
    [50706,1,[1,4,0,0]], [50707,1,[1,1,0,0]], [50708,2,ascii('CamLensSim Virtual RGB')],
    [50714,3,[0,0,0]], [50717,4,[65535,65535,65535]],
    // XYZ D65 to linear sRGB. Four stops of headroom above scene white.
    [50721,10,[3.2404542,-1.5371385,-.4985314,-.969266,1.8760108,.041556,.0556434,-.2040259,1.0572252].flatMap(rational)],
    [50728,5,[1,1,1,1,1,1]], [50730,10,[4,1]], [50778,3,[21]],
  ]);
  directory(exifOffset,[
    [33434,5,inverse && exposure === 1/inverse ? [1,inverse] : rational(exposure)],
    [33437,5,rational(p.aperture)], [34855,3,[p.iso]], [37386,5,rational(p.focalLengthMm)],
  ]);
  const pixels = new DataView(new ArrayBuffer(width*height*6));
  return {
    write(rgba:Float32Array,t:RenderTile) {
      if (rgba.length !== t.width*t.height*4) throw new Error('RAW 分块尺寸不匹配');
      for (let y=t.y; y<t.y+t.h; y++) {
        let dst = 6*(y*width+t.x);
        let src = 4*((height-1-y-t.bottom)*t.width+t.x-t.left);
        for (let x=0; x<t.w; x++,src+=4) {
          for (let c=0;c<3;c++) {
            pixels.setUint16(dst, Math.round(Math.min(1,Math.max(0,rgba[src+c]/16))*65535),true);
            dst += 2;
          }
        }
      }
    },
    finish: () => new Blob([header,pixels.buffer], {type:'image/x-adobe-dng'}),
  };
}
