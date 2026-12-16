import { BoxGeometry, DoubleSide, Ray, Vector3 } from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { traceBvhBuilder } from './traceBvh';

afterEach(() => vi.restoreAllMocks());
afterEach(() => vi.unstubAllGlobals());

it.each([false, true])('keeps the original index and ray hits on local fallback (print %s)', async print => {
  vi.stubGlobal('Worker', class { constructor() { throw new Error('disabled'); } });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  const geometry = new BoxGeometry();
  const index = geometry.index!.array.slice();
  const bvh = await traceBvhBuilder(new AbortController().signal, print).generate(geometry);
  expect(bvh.raycastFirst(new Ray(new Vector3(0, 0, 1), new Vector3(0, 0, -1)), DoubleSide)?.distance).toBeCloseTo(0.5);
  expect(geometry.index!.array).toEqual(index);
});

it('terminates a build on scene change without starting a local build', async () => {
  const terminate = vi.fn();
  vi.stubGlobal('Worker', class { terminate = terminate; postMessage() {} });
  const controller = new AbortController();
  const pending = traceBvhBuilder(controller.signal).generate(new BoxGeometry());
  controller.abort();
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  expect(terminate).toHaveBeenCalledOnce();
});
