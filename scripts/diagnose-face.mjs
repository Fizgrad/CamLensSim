import { chromium } from 'playwright';
import { mkdirSync } from 'node:fs';
mkdirSync('/tmp/camlens-shots', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 1100 }, deviceScaleFactor: 1 });
page.on('pageerror', e => console.log('[pageerror]', e.message));
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle' });
await page.waitForSelector('[data-testid="canvas-host"][data-status="ready"]', { timeout: 60000 });
await page.evaluate(() => {
  const select = document.querySelector('select[aria-label="渲染质量"]');
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(select, 'fine'); select.dispatchEvent(new Event('change', { bubbles: true }));
});
await page.selectOption('.current-scene select', { label: '室外人像' });
await page.waitForSelector('[data-testid="canvas-host"][data-status="ready"]');
await page.waitForTimeout(2500);

const host = page.locator('[data-testid="canvas-host"]'); const box = await host.boundingBox();
await page.mouse.move(box.x + box.width/2, box.y + box.height/2);
for (let i = 0; i < 3; i++) { await page.mouse.wheel(0, -500); await page.waitForTimeout(120); }
await page.waitForTimeout(2500);
const names = await page.evaluate(() => {
  const scene = window.__engine.world.scene; const list = [];
  scene.traverse(o => { if (o.isMesh && /hair|flyaway|eyelid|lash|brow|lip|eyeball|iris|pupil|caruncle/.test(o.name || '')) list.push(o.name); });
  return [...new Set(list)];
});
console.log('parts', names);
await page.evaluate(() => {
  const scene = window.__engine.world.scene;
  scene.traverse(o => { if (o.isMesh && /layered-swept-hair|fine-temple-flyaways|natural-hairline-cap/.test(o.name || '')) o.visible = false; });
});
await page.evaluate(() => {
  const select = document.querySelector('select[aria-label="渲染质量"]');
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(select, 'balanced'); select.dispatchEvent(new Event('change', { bubbles: true }));
});
await page.waitForTimeout(1200);
await page.evaluate(() => {
  const select = document.querySelector('select[aria-label="渲染质量"]');
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(select, 'fine'); select.dispatchEvent(new Event('change', { bubbles: true }));
});
await page.waitForTimeout(2500);
await page.locator('[data-testid="image-frame"]').screenshot({ path: '/tmp/camlens-shots/portrait-nohair.png' });
console.log('captured nohair');
await browser.close();
