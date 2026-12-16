import { expect, it } from 'vitest';
import { PreviewBudget, traceBatch } from './previewBudget';

it('adjusts after sustained movement, ignores idle gaps and caps high-DPI rendering', () => {
  const budget = new PreviewBudget();
  let now = 1000;
  expect(budget.scale(now, 1e6)).toBe(.76);
  for (let i = 0; i < 7; i++) expect(budget.scale(now += 40, 1e6)).toBe(.76);
  expect(budget.scale(now += 40, 1e6)).toBe(.58);
  expect(budget.scale(now += 900, 1e6)).toBe(.58);
  for (let i = 0; i < 16; i++) budget.scale(now += 16, 1e6);
  expect(budget.scale(now += 16, 1e6)).toBe(1);
  expect(budget.scale(now += 16, 5.4e6)).toBe(.5);
});

it('limits in-flight trace work to the available tiles and backs off on a missed fence', () => {
  expect(traceBatch(4, false, 1)).toBe(1);
  expect(traceBatch(2, false, 16)).toBe(3);
  expect(traceBatch(8, false, 64)).toBe(8);
  expect(traceBatch(8, true, 64)).toBe(4);
  expect(traceBatch(1, true, 64)).toBe(1);
});
