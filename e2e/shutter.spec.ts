import { test, expect } from './fixtures';

test('Enter and the shutter button each capture once, respect mute and leave controls alone', async ({ page }) => {
  await page.addInitScript(() => {
    const start = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function (...args) {
      start.apply(this, args);
      if (this.buffer?.getChannelData(0).some(sample => Math.abs(sample) > .01)) {
        const data = document.documentElement.dataset;
        data.clicks = String(Number(data.clicks || 0) + 1);
      }
    };
  });
  await page.goto('/');
  const button = (name: string) => page.getByRole('button', {name, exact: true});
  const album = button('打开相册'), shutter = button('拍照');
  const sounds = () => page.locator('html').getAttribute('data-clicks');
  await expect(shutter).toBeEnabled();
  await page.keyboard.down('Enter');
  await expect(album).toContainText('1');
  await expect.poll(sounds).toBe('1');
  await expect(shutter).toBeEnabled();
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await page.keyboard.press('Control+Enter');
  await page.getByLabel('对焦距离', {exact: true}).press('Enter');
  await button('相机设置').click();
  await button('取景辅助').click();
  await page.locator('.cam-menu').dispatchEvent('keydown', {key:'Enter', bubbles:true});
  await button('关闭设置').click();
  await shutter.click();
  await expect(album).toContainText('2');
  await expect.poll(sounds).toBe('2');
  await shutter.press('Enter');
  await expect(album).toContainText('3');
  await expect.poll(sounds).toBe('3');
  await button('相机设置').click();
  await page.getByRole('button', {name:/快门音效/}).click();
  await button('关闭设置').click();
  await page.reload();
  await expect(shutter).toBeEnabled();
  await page.keyboard.press('NumpadEnter');
  await expect(album).toContainText('4');
  await album.click();
  await page.locator('.film-dialog').dispatchEvent('keydown', {key:'Enter', bubbles:true});
  await button('关闭相册').click();
  await expect(album).toContainText('4');
  expect(await sounds()).toBeNull();
});
