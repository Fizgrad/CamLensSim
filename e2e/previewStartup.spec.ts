import { expect, test } from './fixtures';

test('distinguishes a missing renderer module and reloads once it is available', async ({ page }) => {
  const modulePath = /\/src\/renderer\/SimulatorRenderer\.ts(?:\?.*)?$/;
  await page.route(modulePath, route => route.abort());
  await page.goto('/');
  await expect(page.getByRole('status')).toContainText('三维预览组件加载失败');
  await page.unroute(modulePath);
  await page.getByRole('button', { name: '重新加载页面' }).click();
  await expect(page.getByTestId('canvas-host')).toHaveAttribute('data-status', 'ready');
});

for (const failure of ['webgl2', '2d']) {
  test('retries after a temporary ' + failure + ' failure without resetting the camera', async ({ page }) => {
    await page.addInitScript(type => {
      const canvas = HTMLCanvasElement.prototype;
      const original = canvas.getContext;
      canvas.getContext = new Proxy(original, {
        apply(fn, target, args) {
          if (args[0] === type && !document.documentElement.hasAttribute('data-recovered')) {
            if (type === '2d') throw new Error('Texture creation failed');
            return null;
          }
          return Reflect.apply(fn, target, args);
        },
      });
    }, failure);
    await page.goto('/');
    const host = page.getByTestId('canvas-host');
    await expect(host).toHaveAttribute('data-status', 'unavailable');
    await expect(page.getByRole('status')).toContainText(failure === 'webgl2'
      ? '无法创建 WebGL 2 图形上下文' : '三维场景初始化失败');
    await page.getByRole('button', { name: 'M4/3', exact: true }).click();
    await page.evaluate(() => document.documentElement.setAttribute('data-recovered', ''));
    await page.getByRole('button', { name: '重试三维预览' }).click();
    await expect(host).toHaveAttribute('data-status', 'ready');
    await expect(host.locator('canvas')).toHaveCount(1);
    await expect(page.getByTestId('equivalent-focal')).toHaveText('100.0mm');
  });
}
