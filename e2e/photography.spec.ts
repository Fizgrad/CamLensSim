import { test, expect } from './fixtures';

test.use({renderWidth: process.env.CI ? 240 : undefined});

test('多帧照片能跨刷新保留、同步放大、恢复和导出', async ({page}) => {
  test.setTimeout(120000);
  const button = (name:string) => page.getByRole('button',{name,exact:true});
  const host = page.getByTestId('canvas-host');
  await page.goto('/');
  await expect(host).toHaveAttribute('data-status','ready');
  await button('拍照').click();
  await expect(button('打开相册')).toContainText('1');
  await page.getByLabel('渲染模式').selectOption('multiframe');
  await expect(host).toHaveAttribute('data-render-mode','multiframe',{timeout:60000});
  await button('拍照').click();
  await expect(page.locator('.film-feedback')).toContainText('已保存');
  await expect(button('打开相册')).toContainText('2');
  await page.reload();
  await expect(button('打开相册')).toContainText('2');
  await button('打开相册').click();
  await button('对比两张').click();
  await button('4×').click();
  await expect(page.locator('.film-pair img[style*="scale(4)"]')).toHaveCount(2);
  const download = page.waitForEvent('download');
  await page.getByText('导出 PNG').click();
  expect((await download).suggestedFilename()).toMatch(/\.png$/);
  await button('恢复机位与参数').click();
  await expect(page.getByLabel('渲染模式')).toHaveValue('multiframe');
});

test('关闭 WebGPU 后可用 CPU 合成并保留照片', async ({page}) => {
  test.setTimeout(120000);
  await page.addInitScript(() => Object.defineProperty(navigator,'gpu',{value:undefined}));
  await page.goto('/');
  const button = (name:string) => page.getByRole('button',{name,exact:true});
  await expect(page.getByTestId('canvas-host')).toHaveAttribute('data-status','ready');
  await button('快门练习').click();
  await button('加入摆锤').click();
  await button('跟拍').click();
  await button('1/30 s').click();
  await expect(page.locator('.trace-status')).toContainText('CPU · 16 帧 · 合成完成',{timeout:80000});
  await button('拍照').click();
  await expect(button('打开相册')).toContainText('1');
  await button('打开相册').click();
  await expect(page.locator('.film-info')).toContainText('CPU · 16 帧');
  await button('删除').click();
  await button('确认删除 A').click();
  await expect(page.locator('.film-empty')).toBeVisible();
});

test('600 mm 近摄警告可重新构图并撤销', async ({page}) => {
  await page.goto('/');
  await page.getByLabel('选择场景').selectOption('animal');
  await expect(page.getByTestId('canvas-host')).toHaveAttribute('data-status','ready',{timeout:30000});
  const pose = page.getByTestId('camera-pose');
  const initial = await pose.getAttribute('data-z');
  await page.getByLabel('镜头预设').selectOption('tele-600');
  await page.getByRole('button',{name:'退后并重新构图'}).click();
  await expect(page.getByRole('button',{name:'撤销构图'})).toBeVisible();
  expect(Number(await pose.getAttribute('data-z'))).toBeGreaterThan(4.5);
  await page.getByRole('button',{name:'鸟眼构图'}).click();
  await page.getByRole('button',{name:'鸟眼放大'}).click();
  await expect(page.getByAltText('鸟眼局部')).toBeVisible();
  await page.getByRole('button',{name:'关闭鸟眼放大'}).click();
  await page.getByRole('button',{name:'撤销构图'}).click();
  await expect(pose).toHaveAttribute('data-z',initial!);
});
