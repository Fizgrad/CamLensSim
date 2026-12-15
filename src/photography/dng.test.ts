import { expect, it } from 'vitest';
import { DEFAULT_PARAMETERS } from '../data/equipment';
import { encodeDng } from './dng';

it('stores scene linear RGB top-down, reserving four stops above white', async () => {
  const pixels = new Float32Array([1,2,4,1, -1,8,17,1]);
  const data = new DataView(await encodeDng(pixels,1,2,DEFAULT_PARAMETERS).arrayBuffer());
  const tags = new Map<number,number>();
  for (let i=0;i<data.getUint16(8,true);i++) {
    tags.set(data.getUint16(10+i*12,true),data.getUint32(18+i*12,true));
  }
  expect(tags.get(262)).toBe(34892);
  expect(data.getUint16(tags.get(258)!,true)).toBe(16);
  const start = tags.get(273)!;
  expect(Array.from({length:6},(_,i)=>data.getUint16(start+i*2,true)))
    .toEqual([0,32768,65535,4096,8192,16384]);
  expect(start+tags.get(279)!).toBe(data.byteLength);
});

it('rejects an incomplete raw frame', () => {
  expect(()=>encodeDng(new Float32Array(3),1,1,DEFAULT_PARAMETERS)).toThrow();
});
