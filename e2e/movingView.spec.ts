import { expect, test } from './fixtures';

test.use({ renderWidth: 360 });

test('interactive sampling restores the full projection and never enters a saved exposure', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto('/');
  const host = page.getByTestId('canvas-host');
  await expect(host).toHaveAttribute('data-status', 'ready');
  const shot = await page.evaluate(async () => {
    type Engine = {
      camera: import('three').PerspectiveCamera;
      renderer: import('three').WebGLRenderer;
      noteMotion(): void;
      renderMovingView(): void;
      snapshot(raw: true): { width: number; height: number; linear: Float32Array; image: Promise<Blob> };
    };
    const engine = (window as unknown as { __engine: Engine }).__engine;
    const canvas = engine.renderer.domElement;
    const matrix = engine.camera.projectionMatrix.clone();
    engine.noteMotion();
    engine.renderMovingView();
    engine.renderMovingView();
    const preview = Number(canvas.parentElement!.dataset.previewWidth);
    const stable = matrix.equals(engine.camera.projectionMatrix);
    const capture = engine.snapshot(true);
    const full = canvas.parentElement!.dataset.previewWidth === undefined;
    const blob = await capture.image;
    return { preview, stable, full, size: [capture.width,capture.height], canvas: [canvas.width,canvas.height],
      pixels: capture.linear.length / 4, bytes: blob.size, error: engine.renderer.getContext().getError() };
  });
  expect(shot.preview).toBeGreaterThan(0);
  expect(shot.preview).toBeLessThan(shot.canvas[0]);
  expect(shot.stable && shot.full).toBe(true);
  expect(shot.size).toEqual(shot.canvas);
  expect(shot.pixels).toBe(shot.canvas[0] * shot.canvas[1]);
  expect(shot.bytes).toBeGreaterThan(100);
  expect(shot.error).toBe(0);
  const rect = (await host.boundingBox())!;
  await page.mouse.move(rect.x + 20, rect.y + 30);
  await page.mouse.down();
  await page.mouse.move(rect.x + 75, rect.y + 40, { steps: 4 });
  await page.mouse.up();
  await expect(host).not.toHaveAttribute('data-preview-width', /.+/);
  await expect(host).toHaveAttribute('data-status', 'ready');
  expect(errors).toEqual([]);
});
