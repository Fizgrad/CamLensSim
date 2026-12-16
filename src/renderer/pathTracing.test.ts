import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import { WebGLPathTracer } from 'three-gpu-pathtracer';
import { PathTracingPreview } from './pathTracing';

vi.mock('three-gpu-pathtracer', async importOriginal => {
  const original = await importOriginal<typeof import('three-gpu-pathtracer')>();
  return {
    ...original,
    WebGLPathTracer: vi.fn(class {
      textureSize = new THREE.Vector2();
      tiles = new THREE.Vector2();
      renderScale = 1;
      setScene = vi.fn();
      updateCamera = vi.fn();
      reset = vi.fn();
      dispose = vi.fn();
    }),
  };
});

// Solar shader compatibility has its own tests; this mock isolates resolution/reset behavior.
vi.mock('./physicalSun', async importOriginal => {
  const original = await importOriginal<typeof import('./physicalSun')>();
  return { ...original, installTracerSolarBackground: vi.fn() };
});

vi.mock('./pathTracingFocus', async importOriginal => {
  const original = await importOriginal<typeof import('./pathTracingFocus')>();
  return { ...original, installTracerPlanarFocus: vi.fn() };
});

vi.mock('./pathTracingShadowRays', async importOriginal => {
  const original = await importOriginal<typeof import('./pathTracingShadowRays')>();
  return { ...original, installTracerShadowRayCorrection: vi.fn() };
});

describe('path tracing quality', () => {
  it('keeps native tracer resolution after renderer scaling and resets accumulation', () => {
    const renderer = { extensions: { has: () => true } } as unknown as THREE.WebGLRenderer;
    const camera = new THREE.PerspectiveCamera(30, 1.5, 0.08, 80);
    const preview = new PathTracingPreview(renderer, {
      scene: new THREE.Scene(),
      sunlight: { sun: new THREE.DirectionalLight(), density: 0, distance: 20, groundHeight: 0, heightFalloff: 0 },
      dispose() {},
    }, camera);
    const tracer = vi.mocked(WebGLPathTracer).mock.instances[0];
    const lens = { focalMm: 50, aperture: 1.8, focusM: 2.4, blades: 9 };
    try {
      // Quality is now applied once to the renderer drawing buffer, not multiplied here.
      for (const previousScale of [0.45, 0.7, 0.85, 1]) {
        tracer.renderScale = previousScale;
        vi.mocked(tracer.reset).mockClear();
        vi.mocked(tracer.updateCamera).mockClear();
        preview.update(camera, lens, true, 24);
        expect(tracer.renderScale).toBe(1);
        expect(tracer.updateCamera).toHaveBeenCalledOnce();
        expect(tracer.reset).toHaveBeenCalledOnce();
      }
    } finally {
      preview.dispose();
    }
  });
});

it('bounds the GPU queue, stops on whole samples and releases pending syncs', () => {
  const gl = {
    TIMEOUT_EXPIRED: 1, WAIT_FAILED: 2, SYNC_GPU_COMMANDS_COMPLETE: 3,
    fenceSync: vi.fn(() => ({})), clientWaitSync: vi.fn(() => 1), deleteSync: vi.fn(), flush: vi.fn(),
  };
  const renderer = { extensions: { has: () => true }, getContext: () => gl,
    domElement: { width: 400, height: 300 } } as unknown as THREE.WebGLRenderer;
  const camera = new THREE.PerspectiveCamera();
  const preview = new PathTracingPreview(renderer, {
    scene: new THREE.Scene(),
    sunlight: { sun: new THREE.DirectionalLight(), density: 0, distance: 20, groundHeight: 0, heightFalloff: 0 },
    dispose() {},
  }, camera);
  const tracer = vi.mocked(WebGLPathTracer).mock.instances.at(-1)!;
  let samples = 0;
  Object.defineProperty(tracer, 'samples', { get: () => samples });
  tracer.renderSample = () => { samples += .25; };
  const texture = new THREE.Texture();
  const draw = () => preview.render(texture, texture, 4);
  try {
    preview.update(camera, { focalMm: 50, aperture: 1.8, focusM: 3, blades: 9 }, true, 24);
    expect(draw().samples).toBe(0);
    draw(); // First pair still pending.
    expect(samples).toBe(.5);
    gl.clientWaitSync.mockReturnValueOnce(0);
    draw(); // Reduce to single tiles.
    expect(samples).toBe(.75);
    expect(draw()).toMatchObject({ samples: 1, changed: false });
    draw(); // Both queue slots occupied.
    expect(samples).toBe(1);
    expect(gl.fenceSync).toHaveBeenCalledTimes(3);
  } finally {
    preview.dispose();
    texture.dispose();
  }
  expect(gl.deleteSync).toHaveBeenCalledTimes(3);
});
