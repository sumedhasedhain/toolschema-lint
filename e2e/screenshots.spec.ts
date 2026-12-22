import { test } from '@playwright/test';

const shot = (name: string) => ({ path: `docs/screenshots/${name}.png` });

test('screenshots', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');
  await page.getByText('findings').first().waitFor();
  await page.screenshot(shot('main'));

  await page.getByRole('button', { name: /^search_flights, Anthropic, strict, to 5\.5/ }).click();
  await page.getByRole('button', { name: 'Line 27' }).first().click();
  await page.screenshot(shot('finding'));

  await page.locator('#fix-target').selectOption('gemini');
  await page.getByRole('heading', { name: 'Rewrite' }).scrollIntoViewIfNeeded();
  await page.locator('.fix').screenshot(shot('rewrite'));

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await page.screenshot({ ...shot('mobile'), fullPage: false });
  await page.getByRole('region', { name: 'Result per tool' }).scrollIntoViewIfNeeded();
  await page.locator('#findings-title').scrollIntoViewIfNeeded();
  await page.screenshot(shot('mobile-results'));
});
