import { expect, it, vi } from 'vitest';
import { createSurface } from './textures';

it('samples albedo, normal and roughness in the same orientation and scale', () => {
  const ctx = {
    createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w*h*4) }),
    putImageData: vi.fn(),
  };
  vi.stubGlobal('OffscreenCanvas', class { getContext() { return ctx; } });
  try {
    const maps = createSurface({
      size: 8, repeat: [3, 5],
      height: (u,v) => u*v, color: (u,v,h) => [u,v,h], roughness: (_,v) => v,
    });
    for (const texture of [maps.normalMap,maps.roughnessMap!]) {
      expect(texture.flipY).toBe(maps.map.flipY);
      expect(texture.repeat.toArray()).toEqual([3,5]);
      expect(texture.generateMipmaps).toBe(true);
      texture.dispose();
    }
    maps.map.dispose();
  } finally { vi.unstubAllGlobals(); }
});
