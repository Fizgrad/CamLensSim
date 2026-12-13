import { expect, test } from './fixtures';

test('studio keeps the image in view and exposes focus, meters and immersive controls', async ({ page }) => {
  const mobile = test.info().project.name === 'mobile';
  await page.setViewportSize(mobile ? { width: 390, height: 844 } : { width: 1366, height: 768 });
  await page.goto('/');
  await expect(page.getByTestId('canvas-host')).toHaveAttribute('data-status', 'ready');
  const image = page.getByTestId('image-frame');
  await expect(image).toBeInViewport({ ratio: 0.99 });
  if (mobile) {
    await page.getByRole('button', { name: '调整参数面板高度' }).click();
    await expect(page.locator('.panel-scroll')).toBeHidden();
  }
  await page.getByRole('button', { name: '对焦', exact: true }).click();
  await expect(page.getByLabel('对焦距离', { exact: true })).toBeInViewport();
  await page.getByRole('button', { name: '测光辅助' }).click();
  await expect(page.locator('.meters path')).toHaveAttribute('d', /M63 24V/);
  await page.getByRole('button', { name: '沉浸取景' }).click();
  await expect(image).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press('Escape');
  await expect(page.locator('.immersive')).toHaveCount(0);
  await page.getByRole('button', { name: '切换到林间知更鸟' }).click();
  await expect(page.getByLabel('选择场景')).toHaveValue('animal');
  await expect(page.getByTestId('canvas-host')).toHaveAttribute('data-status', 'ready');
  if (mobile) {
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(image).toBeInViewport({ ratio: 0.99 });
    await page.setViewportSize({ width: 320, height: 700 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  }
});
