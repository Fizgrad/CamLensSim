import { readFileSync } from 'node:fs';
import { expect, test } from './fixtures';

test.use({ renderWidth: 240 });

for (const native of [true, false]) {
  test(native ? 'WebGPU traces a finite HDR image and resets after a lens change'
    : 'WebGPU mode continues sampling in WebGL without a GPU adapter', async ({ page }) => {
    test.setTimeout(120_000);
    if (!native) await page.addInitScript(() => Object.defineProperty(navigator, 'gpu', { value: undefined }));
    await page.goto('/');
    if (native) test.skip(!await page.evaluate(async () => !!await navigator.gpu?.requestAdapter()), 'No WebGPU adapter');
    const host = page.getByTestId('canvas-host');
    await expect(host).toHaveAttribute('data-status', 'ready');
    await page.getByLabel('渲染质量').selectOption('smooth');
    await page.getByLabel('渲染模式').selectOption('webgpu');
    const waitForImage = async () => {
      await expect.poll(async () => Number(await host.getAttribute('data-path-samples')),
        { timeout: 90_000 }).toBeGreaterThanOrEqual(3);
      await expect(host).toHaveAttribute('data-trace-backend', native ? 'webgpu' : 'webgl');
      await expect(host).toHaveAttribute('data-path-denoised', 'true');
    };
    await waitForImage();
    if (native) {
      const range = await page.evaluate(() => {
        type Engine = { pathPreview: { output: { pixels: Float32Array } } };
        const { pixels } = (window as unknown as { __engine: Engine }).__engine.pathPreview.output;
        let low = Infinity, high = -Infinity;
        for (let i = 0; i < pixels.length; i += 4) {
          if (pixels[i + 3] !== 1) throw new Error('Incomplete frame');
          const sum = pixels[i] + pixels[i + 1] + pixels[i + 2];
          low = Math.min(low, sum);
          high = Math.max(high, sum);
        }
        return high - low;
      });
      expect(Number.isFinite(range)).toBe(true);
      expect(range).toBeGreaterThan(0.1);
      const generation = Number(await host.getAttribute('data-path-generation'));
      await page.getByLabel('镜头预设').selectOption('prime-85-f12');
      await expect.poll(async () => Number(await host.getAttribute('data-path-generation'))).toBeGreaterThan(generation);
      await waitForImage();
    }
    await page.getByLabel('渲染模式').selectOption('realtime');
    await expect(host).toHaveAttribute('data-render-mode', 'realtime');
    await expect(host).toHaveAttribute('data-path-samples', '0');
  });
}

test('WebGPU highlights follow GGX roughness and grazing Fresnel reflectance', async ({ page }) => {
  await page.goto('/');
  const measured = await page.evaluate(async shader => {
    const adapter = await navigator.gpu?.requestAdapter();
    if (!adapter) return null;
    const device = await adapter.requestDevice();
    try {
      // Run the renderer's own functions with a controlled flat surface.
      const module = device.createShaderModule({ code: shader + `
        @compute @workgroup_size(1)
        fn measure() {
          let n = vec3f(0,0,1);
          let h = microfacet(n,n,.25,vec2f(.6,0.));
          film[0] = vec4f(ggx(.25,1.,1.,1.),ggx(.5,1.,1.,1.),
            schlick(vec3f(.04),.5).x,h.z);
        }` });
      const pipeline = await device.createComputePipelineAsync({
        layout: 'auto', compute: { module, entryPoint: 'measure' },
      });
      const buffer = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
      const read = device.createBuffer({ size: 16, usage: GPUBufferUsage.MAP_READ | GPUBufferUsage.COPY_DST });
      const group = device.createBindGroup({ layout: pipeline.getBindGroupLayout(0),
        entries: [{ binding: 8, resource: { buffer } }] });
      const encoder = device.createCommandEncoder();
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, group);
      pass.dispatchWorkgroups(1);
      pass.end();
      encoder.copyBufferToBuffer(buffer, 0, read, 0, 16);
      device.queue.submit([encoder.finish()]);
      await read.mapAsync(GPUMapMode.READ);
      const result = Array.from(new Float32Array(read.getMappedRange()));
      read.unmap();
      return result;
    } finally { device.destroy(); }
  }, readFileSync('src/renderer/computeTrace.wgsl', 'utf8'));
  test.skip(!measured, 'No WebGPU adapter');
  expect(measured![0]).toBeCloseTo(4 / Math.PI, 5);
  expect(measured![1]).toBeCloseTo(1 / Math.PI, 5);
  expect(measured![2]).toBeCloseTo(.07, 5);
  expect(measured![3]).toBeCloseTo(.8 / Math.hypot(.8, .6 * .25), 5);
});
