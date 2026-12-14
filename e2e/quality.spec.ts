import { expect, test } from '@playwright/test';

test('renders all four quality levels at the advertised native-resolution scale', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto('/');
  const host = page.getByTestId('canvas-host');
  await expect(host).toHaveAttribute('data-status', 'ready');
  const select = page.getByLabel('渲染质量');
  await expect(select.locator('option')).toHaveText(['精细（100%）', '均衡（85%）', '性能（70%）', '流畅（50%）']);
  await expect(select).toHaveValue('balanced');
  const expectedScale: Record<string, number> = { fine: 1, balanced: 0.85, performance: 0.7, smooth: 0.5 };
  for (const quality of ['fine', 'balanced', 'performance', 'smooth', 'fine']) {
    await select.selectOption(quality);
    await expect(host).toHaveAttribute('data-resolution-scale', String(expectedScale[quality]));
    await expect.poll(() => host.evaluate((element, scale) => {
      const canvas = element.querySelector('canvas')!;
      return canvas.width === Math.floor(element.clientWidth * (window.devicePixelRatio * scale))
        && canvas.height === Math.floor(element.clientHeight * (window.devicePixelRatio * scale));
    }, expectedScale[quality])).toBe(true);
  }
  await page.locator('canvas').screenshot();
  expect(errors).toEqual([]);
});

test('fine output smooths a diagonal without bleeding into flat pixels', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByTestId('canvas-host')).toHaveAttribute('data-status', 'ready');
  await page.getByLabel('渲染质量').selectOption('fine');
  await expect(page.getByTestId('canvas-host')).toHaveAttribute('data-resolution-scale', '1');
  const result = await page.evaluate(() => {
    const sim = (window as unknown as { __engine: {
      renderer: import('three').WebGLRenderer;
      compositeMaterial: import('three').ShaderMaterial;
      present(material: import('three').ShaderMaterial): void;
    } }).__engine;
    const material = sim.compositeMaterial.clone();
    material.fragmentShader = `void main() {
      float white = step(0.375 * gl_FragCoord.x + 12.0, gl_FragCoord.y);
      gl_FragColor = vec4(vec3(white), 1.0);
    }`;
    sim.present(material);
    const pixels = new Uint8Array(64 * 64 * 4);
    const gl = sim.renderer.getContext();
    gl.readPixels(0, 0, 64, 64, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    material.dispose();
    let blended = 0, wrong = 0;
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      const distance = y + 0.5 - 0.375 * (x + 0.5) - 12;
      const value = pixels[(y * 64 + x) * 4];
      if (Math.abs(distance) > 2) {
        if (value !== (distance > 0 ? 255 : 0)) wrong++;
      } else if (value > 3 && value < 252) blended++;
    }
    return { blended, wrong };
  });
  expect(result.blended).toBeGreaterThan(24);
  expect(result.wrong).toBe(0);
});
