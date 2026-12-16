import { expect, test } from '@playwright/test';

test('isolated highlights keep energy across the field and respect the iris and occluders', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('canvas-host')).toHaveAttribute('data-status', 'ready');
  const samples = await page.evaluate(async () => {
    const threePath = '/node_modules/.vite/deps/three.js';
    const passPath = '/src/renderer/highlights.ts';
    const T = await import(threePath);
    const { highlightPass } = await import(passPath);
    const { scene, geometry, material } = highlightPass();
    const renderer = new T.WebGLRenderer();
    const camera = new T.Camera();
    const w = 192, h = 128, y = h / 2;
    const target = new T.WebGLRenderTarget(w, h);
    const pixels = new Uint8Array(w * h * 4);
    const texture = () => new T.DataTexture(new Float32Array(w * h * 4), w, h, T.RGBAFormat, T.FloatType);
    const light = texture(), coc = texture();
    geometry.instanceCount = w * h;
    renderer.setRenderTarget(target);
    function render(x: number, opening = 1, annular = 0, blocked = false) {
      const center = 4 * (y * w + x);
      light.image.data.fill(0);
      light.image.data.set([1, .5, .25, 500], center);
      for (let i = 0; i < pixels.length; i += 4) coc.image.data.set([40, 5], i);
      if (blocked) coc.image.data.set([0, 1], center + 40);
      coc.needsUpdate = light.needsUpdate = true;
      const values = {
        tHalfColor: light, tCoc: coc, maxRadius: 80, layer: 1, blades: 7, annular,
        pupilOpening: opening, pupilAspect: w / h, pupilShift: new T.Vector2(),
        pupilRect: new T.Vector4(1, 1, 0, 0),
      };
      for (const [name, value] of Object.entries(values)) material.uniforms[name] = { value };
      renderer.render(scene, camera);
      renderer.readRenderTargetPixels(target, 0, 0, w, h, pixels);
      const red = (dx: number, dy = 0) => pixels[center + (dx + dy * w) * 4];
      let sum = 0;
      for (let i = 0; i < pixels.length; i += 4) sum += pixels[i];
      return { sum, center: red(0), mid: red(10), radial: red(17), tangent: red(0, 17),
        blade: red(19), outside: red(22) };
    }
    const result = [render(96), render(169), render(96, .25), render(96, 1, 1), render(96, 1, 0, true)];
    for (const resource of [geometry, material, light, coc, target, renderer]) resource.dispose();
    return result;
  });
  const [wide, edge, stopped, mirror, blocked] = samples;
  expect(wide.center).toBeGreaterThan(95);
  expect(wide.radial).toEqual(wide.center);
  expect(wide.outside).toEqual(0);
  expect(edge.radial).toEqual(0);
  expect(edge.tangent).toBeGreaterThan(95);
  expect(stopped.blade).toBeLessThan(wide.blade / 4);
  expect(mirror.center).toEqual(0);
  expect(mirror.mid).toBeGreaterThan(95);
  expect(blocked.mid).toEqual(0);
  for (const sample of [wide, edge, stopped, mirror]) {
    expect(Math.abs(sample.sum / (500 * 255) - 1)).toBeLessThan(.03);
  }
});

test('object defocus softens depth steps while preserving sharp samples and premultiplied coverage', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('canvas-host')).toHaveAttribute('data-status', 'ready');
  const result = await page.evaluate(async () => {
    const three = '/node_modules/.vite/deps/three.js';
    const shaders = '/src/renderer/depthOfField.ts';
    const T = await import(three);
    const { defocusResolveShader } = await import(shaders);
    const renderer = new T.WebGLRenderer();
    const scene = new T.Scene(), camera = new T.Camera();
    const w = 96;
    const texture = (sample: (x: number) => number[]) => {
      const data = new Float32Array(w * 4);
      for (let x = 0; x < w; x++) data.set(sample(x), x * 4);
      const t = new T.DataTexture(data, w, 1, T.RGBAFormat, T.FloatType);
      t.needsUpdate = true;
      return t;
    };
    const input = texture(x => x < 48 ? [1, 0, 0, 1] : x === 56 ? [0, 1, 0, 1] : [0, 0, 0, 0]);
    const coc = texture(x => [x < 48 ? 32 : x === 56 ? 0 : 48, x < 48 ? 4 : x === 56 ? 1 : 8, 0, 0]);
    const radius = texture(() => [16, 16, 0, 0]);
    const material = new T.ShaderMaterial({ ...defocusResolveShader, uniforms: {
      tInput: { value: input }, tCoc: { value: coc }, axis: { value: new T.Vector2(1 / w, 0) },
      tNearRadius: { value: radius }, tNearRadiusWide: { value: radius },
      maxRadius: { value: 80 }, foreground: { value: false },
    } });
    const geometry = new T.PlaneGeometry(2, 2);
    scene.add(new T.Mesh(geometry, material));
    const target = new T.WebGLRenderTarget(w, 1);
    renderer.setRenderTarget(target);
    function draw() {
      renderer.render(scene, camera);
      const bytes = new Uint8Array(w * 4);
      renderer.readRenderTargetPixels(target, 0, 0, w, 1, bytes);
      return Array.from(bytes);
    }
    const far = draw();
    material.uniforms.foreground.value = true;
    const near = draw();
    // Tail behind the eye against a much more defocused woodland.
    const tailCoc = texture(x => [x < 48 ? 12 : 80, x < 48 ? 5.6 : 20, 0, 0]);
    material.uniforms.foreground.value = false;
    material.uniforms.tCoc.value = tailCoc;
    const tail = draw();
    for (const r of [input, coc, tailCoc, radius, material, geometry, target, renderer]) r.dispose();
    return { far, near, tail };
  });
  const { far, near, tail } = result;
  expect(tail[48 * 4]).toBeGreaterThan(85);
  expect(tail[47 * 4] - tail[48 * 4]).toBeLessThan(60);
  expect(tail[50 * 4]).toBeGreaterThan(12);
  expect(tail[54 * 4]).toBe(0);
  expect(far[47 * 4] - far[48 * 4]).toBeLessThan(65);
  expect(far[48 * 4]).toBeGreaterThan(70);
  expect(far[56 * 4 + 1]).toBe(255);
  expect(far[56 * 4]).toBe(0);
  expect(far[48 * 4 + 1]).toBe(0);
  expect(near[48 * 4]).toBeGreaterThan(60);
  // Each opaque source has unit red + green. Both contribute to coverage.
  const radiance = near[48 * 4] + near[48 * 4 + 1];
  expect(Math.abs(radiance - near[48 * 4 + 3])).toBeLessThanOrEqual(1);
});
