import { expect, it } from 'vitest';
import { packTraceNodes, packedTraceShader } from './traceNodes';

it('stores exact child offsets and leaf counts in padding without modifying the box', () => {
  const data = new Float32Array([1,2,3,0,4,5,6,0, -1,-2,-3,0,7,8,9,0]);
  const nodes = new Uint32Array([2,4,0xffff0006,0x1000000]);
  expect(packTraceNodes(data,nodes)).toBe(true);
  expect([...data]).toEqual([1,2,3,2,4,5,6,4, -1,-2,-3,65542,7,8,9,0x1000000]);
});

it('rejects lossy offsets or unknown node formats and leaves unfamiliar shaders alone', () => {
  const data = new Float32Array(8);
  expect(packTraceNodes(data,new Uint32Array([1,0x1000001]))).toBe(false);
  expect(packTraceNodes(data,new Uint32Array([3,0]))).toBe(false);
  expect(packedTraceShader('void main() {}')).toBe('void main() {}');
});
