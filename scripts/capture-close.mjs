import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';

const scene = process.argv[2] ?? 'animal';
const steps = Number(process.argv[3] ?? 4);
const riseMs = Number(process.argv[5] ?? 0);
const name = process.argv[4] ?? `${scene}-close`;
const out = '/tmp/camlens-shots';
mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 1 });
page.on('pageerror', (error) => console.log('[pageerror]', error.message));
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });
await page.waitForSelector('[data-testid="canvas-host"][data-status="ready"]', { timeout: 60000 });
await page.evaluate(() => {
  const select = document.querySelector('select[aria-label="渲染质量"]');
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(select, 'fine');
  select.dispatchEvent(new Event('change', { bubbles: true }));
});
const labels = { indoor: '室内静物', outdoor: '室外高山湖畔', portrait: '室外人像', animal: '林间知更鸟' };
await page.selectOption('.scene-picker select', { label: labels[scene] });
await page.waitForSelector('[data-testid="canvas-host"][data-status="ready"]');
await page.waitForTimeout(2500);
if (riseMs > 0) {
  await page.keyboard.down('r');
  await page.waitForTimeout(riseMs);
  await page.keyboard.up('r');
  await page.waitForTimeout(400);
}
const host = page.locator('[data-testid="canvas-host"]');
const box = await host.boundingBox();
await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
for (let i = 0; i < steps; i++) {
  await page.mouse.wheel(0, -500);
  await page.waitForTimeout(120);
}
await page.waitForTimeout(2500);
await page.locator('[data-testid="image-frame"]').screenshot({ path: `${out}/${name}.png` });
console.log('captured', name);
await browser.close();
