import { expect, test } from './fixtures';

test.use({ renderWidth: 240 });

test('switches portrait subjects and poses without resetting the lens or camera', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto('/');
  const picker = page.getByLabel('选择人物');
  const pose = page.getByLabel('选择姿势');
  const host = page.getByTestId('canvas-host');
  await expect(picker).toHaveCount(0);
  await page.getByLabel('选择场景').selectOption('portrait');
  await expect(host).toHaveAttribute('data-status', 'ready', { timeout: 30000 });
  await page.getByLabel('镜头预设').selectOption('prime-85');
  const position = await page.getByTestId('camera-pose').textContent();
  const ids = await picker.locator('option').evaluateAll(options => options.map(o => (o as HTMLOptionElement).value));
  expect(ids.slice(0, 2)).toEqual(['spring', 'academy']);
  expect(ids).toEqual(['spring', 'academy', 'miku', 'furina', 'jahoda', 'cartethyia', 'phoebe', 'phrolova', 'lynae', 'denia', 'chisa', 'summer', 'elysia', 'maid'].filter(id => ids.includes(id)));
  await expect(host).toHaveAttribute('data-character', ids[0]);
  for (const id of ids) {
    await picker.selectOption(id);
    await pose.selectOption('tilt');
    await pose.selectOption('lookBack');
    await expect(host).toHaveAttribute('data-character', id);
    await expect(host).toHaveAttribute('data-stance', 'lookBack');
    await expect(page.getByLabel('镜头预设')).toHaveValue('prime-85');
    expect(await page.getByTestId('camera-pose').textContent()).toBe(position);
    await page.getByRole('button', { name: '眼部对焦', exact: true }).click();
    if (id === 'spring' || id === 'academy') await expect(page.locator('.focus-point')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(1);
  }
  const camera = page.getByTestId('camera-pose');
  const framing = page.getByRole('group', { name: '人像构图' });
  const positions: number[] = [];
  for (const label of ['全身', '半身', '特写']) {
    const previousZ = await camera.getAttribute('data-z');
    await framing.getByRole('button', { name: label, exact: true }).click();
    await expect(camera).not.toHaveAttribute('data-z', previousZ!);
    const cameraZ = Number(await camera.getAttribute('data-z'));
    positions.push(cameraZ);
    await page.getByRole('button', { name: '眼部对焦', exact: true }).click();
    await expect(page.locator('.focus-point')).toBeVisible();
    await expect(page.getByLabel('镜头预设')).toHaveValue('prime-85');
  }
  expect(positions[0]).toBeGreaterThan(positions[1]);
  expect(positions[1]).toBeGreaterThan(positions[2]);
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth))
    .toBeLessThanOrEqual(page.viewportSize()!.width);
  await page.getByLabel('选择场景').selectOption('indoor');
  await expect(pose).toHaveCount(0);
  await expect(host).toHaveAttribute('data-status', 'ready');
  expect(errors).toEqual([]);
});

test('uses the supplied robin on the woodland perch when installed', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('选择场景').selectOption('animal');
  await expect(page.getByTestId('canvas-host')).toHaveAttribute('data-status', 'ready', { timeout: 30000 });
  const bird = await page.evaluate(() => {
    const engine = (window as unknown as { __engine: { world: { scene: import('three').Scene } } }).__engine;
    return engine.world.scene.getObjectByName('life-size-robin')?.children[0]?.name;
  });
  const { existsSync } = await import('node:fs');
  if (existsSync('models/prepared/robin/actor.bin')) expect(bird).toBe('eurasian-robin');
  else expect(bird).toBeTruthy();
});
