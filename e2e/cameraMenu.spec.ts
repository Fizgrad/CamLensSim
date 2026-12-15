import { expect, test } from './fixtures';

test.use({renderWidth:process.env.CI ? 240 : undefined});

test('系统全屏、取景辅助与模拟 RAW 记录', async ({page}) => {
  const button = (name:string) => page.getByRole('button',{name,exact:true});
  await page.goto('/');
  await expect(page.getByTestId('canvas-host')).toHaveAttribute('data-status','ready');
  if (await page.evaluate(()=>document.fullscreenEnabled)) {
    await button('系统全屏').click();
    await expect.poll(()=>page.evaluate(()=>!!document.fullscreenElement)).toBe(true);
    await button('退出系统全屏').click();
    await expect.poll(()=>page.evaluate(()=>!!document.fullscreenElement)).toBe(false);
  }
  await button('相机设置').click();
  await page.getByRole('slider',{name:/显示亮度/}).press('ArrowRight');
  await expect(page.getByTestId('canvas-host')).toHaveCSS('filter',/brightness\(1.09\)/);
  await button('取景辅助').click();
  await page.getByLabel('高光斑马纹').selectOption('90');
  await button('图像记录').click();
  await button('RAW + PNG').click();
  await button('完成').click();
  await expect(page.locator('.highlight-zebra')).toBeVisible();
  await button('拍照').click();
  await expect(page.locator('.film-feedback')).toContainText('RAW + PNG');
  await page.reload();
  await expect(page.locator('.highlight-zebra')).toBeVisible();
  await expect(button('打开相册')).toContainText('1');
  await button('打开相册').click();
  const file = page.waitForEvent('download');
  await page.getByText('导出 DNG').click();
  const download = await file;
  expect(download.suggestedFilename()).toMatch(/\.dng$/);
  const data = await (await import('node:fs/promises')).readFile(await download.path());
  expect(data.readUInt32LE(0)).toBe(0x002a4949);
  const tags = new Map<number,number>();
  for(let i=0;i<data.readUInt16LE(8);i++) tags.set(data.readUInt16LE(10+i*12),data.readUInt32LE(18+i*12));
  expect(tags.get(262)).toBe(34892);
  expect(data.length).toBe(tags.get(273)!+tags.get(256)!*tags.get(257)!*6);
  expect(data.subarray(tags.get(273)).some(value => value>0)).toBe(true);
});
