import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const out = process.argv[2] ?? '/tmp/camlens-shots';
const only = process.argv[3];
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--use-angle=metal', '--enable-unsafe-swiftshader'],
});
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 1 });
page.on('console', (message) => { if (message.type() === 'error') console.log('[console]', message.text()); });
page.on('pageerror', (error) => console.log('[pageerror]', error.message));
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });
await page.waitForSelector('[data-testid="canvas-host"][data-status="ready"]', { timeout: 60000 });
await page.evaluate(() => {
  const select = document.querySelector('select[aria-label="渲染质量"]');
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(select, 'fine');
  select.dispatchEvent(new Event('change', { bubbles: true }));
});
const scenes = [
  ['indoor', '室内静物'],
  ['outdoor', '室外高山湖畔'],
  ['portrait', '室外人像'],
  ['animal', '林间知更鸟'],
];
for (const [id, name] of scenes) {
  if (only && !only.split(',').includes(id)) continue;
  await page.selectOption('.scene-picker select', { label: name });
  await page.waitForSelector('[data-testid="canvas-host"][data-status="ready"]', { timeout: 60000 });
  await page.waitForTimeout(3500);
  const frame = page.locator('[data-testid="image-frame"]');
  await frame.screenshot({ path: `${out}/${id}.png` });
  console.log('captured', id);
}
await browser.close();
