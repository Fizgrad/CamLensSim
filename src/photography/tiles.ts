export interface RenderTile {
  fullWidth:number; fullHeight:number;
  left:number; bottom:number; width:number; height:number;
  x:number; y:number; w:number; h:number;
}

// x,y are destination coordinates from the top left. left,bottom locate the
// larger render buffer in the full sensor. Keep the mip pyramid aligned.
export function photoTiles(fullWidth:number, fullHeight:number, core:number, border:number) {
  const tiles: RenderTile[] = [];
  function axis(size:number) {
    const count = Math.ceil(size / core);
    const step = Math.ceil(size / count / 32)*32;
    const buffer = count === 1 ? size : Math.min(size,step+border*2+size%32);
    const parts = [];
    for (let pos=0;pos<size;pos+=step) {
      const offset = Math.max(0,Math.min(pos-border,Math.floor((size-buffer)/32)*32));
      parts.push({pos,offset,buffer,length:Math.min(step,size-pos)});
    }
    return parts;
  }
  for (const row of axis(fullHeight)) for (const col of axis(fullWidth)) {
    tiles.push({fullWidth,fullHeight,left:col.offset,bottom:row.offset,width:col.buffer,height:row.buffer,
      x:col.pos,y:fullHeight-row.pos-row.length,w:col.length,h:row.length});
  }
  return tiles;
}

export type PrintOptions = {width:number; samples:number; raw:boolean};
