import AxeBuilder from '@axe-core/playwright';
import { type Page, expect, test } from '@playwright/test';

const editor = (page: Page) => page.getByRole('textbox', { name: 'Tool definitions' });
const accessible = async (page: Page) => {
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
};
const tool = (extra: object, name = 'a') =>
  JSON.stringify([{ name, description: 'Does a.', input_schema: { type: 'object', ...extra } }]);

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => {
    throw e;
  });
  await page.goto('/');
});

test('opens on a linted sample, passes axe, and fits the window', async ({ page }) => {
  await expect(page.getByRole('status')).toContainText('MCP tool list, 2 tools');
  await expect(page.getByRole('table')).toContainText('rejected');
  await accessible(page);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 800 });
    const over = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(over).toBe(0);
    await accessible(page);
  }
});

test('filters by tool and provider with the keyboard, and jumps to the line', async ({ page }) => {
  const cell = page.getByRole('button', { name: /^pay\.booking, OpenAI, strict off: rejected/ });
  await cell.focus();
  await page.keyboard.press('Enter');
  await expect(cell).toHaveAttribute('aria-pressed', 'true');
  await expect(cell).toBeFocused();
  const items = page.locator('.findings li');
  await expect(items).toHaveCount(1);
  await expect(items).toContainText('"pay.booking" is not 1 to 64 letters');
  await expect(items.getByRole('link')).toHaveAttribute(
    'href',
    /^https:\/\/developers\.openai\.com\//,
  );

  await items.getByRole('button', { name: /^Line/ }).click();
  const selected = await editor(page).evaluate((t: HTMLTextAreaElement) =>
    t.value.slice(t.selectionStart, t.selectionEnd),
  );
  expect(selected).toContain('"name": "pay.booking"');

  await page.getByRole('button', { name: 'Show all', exact: true }).click();
  expect(await items.count()).toBeGreaterThan(10);
});

test('rewrites, holds back changes until asked, and loads the result', async ({ page }) => {
  await editor(page).fill(
    tool({ properties: { p: { type: 'string', const: 'x', description: 'P.' } } }),
  );
  const fix = page.getByRole('region', { name: 'Rewrite' });
  await fix.getByLabel('For').selectOption('openai-strict');
  await expect(fix).toContainText('No rewrites to apply. 2 held back');
  await fix.getByLabel(/Also apply/).check();
  await expect(fix).toContainText('Meaning changes.');
  await expect(fix).toContainText('Made "p" required and nullable');
  await fix.getByRole('button', { name: /Put the rewritten/ }).click();
  await expect(editor(page)).toHaveValue(/"additionalProperties": false/);
  await expect(page.getByRole('region', { name: 'Rewrite' })).toContainText(
    'No rewrites to apply.',
  );
});

test('shows every column at common laptop widths', async ({ page }) => {
  for (const width of [1280, 1366, 1440, 1024]) {
    await page.setViewportSize({ width, height: 800 });
    const hidden = await page
      .getByRole('region', { name: 'Result per tool' })
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(hidden, `${width} px`).toBeLessThanOrEqual(0);
  }
});

test('shows the quote without a mouse, and says what it did not rewrite', async ({ page }) => {
  await editor(page).fill(
    tool({
      properties: { p: { $ref: 'a.json', description: 'P.' } },
      $defs: { a: { $id: 'a.json', type: 'string' } },
    }),
  );
  await page.getByText('What the page says').first().click();
  await expect(page.locator('q').first()).toBeVisible();
  const fix = page.getByRole('region', { name: 'Rewrite' });
  await fix.getByLabel('For').selectOption('gemini');
  await expect(fix).toContainText('the schema uses $id');
  await accessible(page);

  const big = tool({ properties: { p: { const: 'x', maximum: 7 } } });
  await editor(page).fill(big.replace('7', '9223372036854775807'));
  await expect(fix).toContainText('the number 9223372036854775807');
  await expect(fix.getByRole('button')).toHaveCount(0);
});

test('explains empty, broken and hostile input', async ({ page }) => {
  await page.getByLabel('Sample').selectOption('Empty');
  await expect(page.getByRole('status')).toHaveText('Paste tool definitions, or choose a sample.');
  await accessible(page);
  await editor(page).fill('[{');
  await expect(page.getByRole('status')).toContainText('Not valid JSON');
  await accessible(page);
  await editor(page).fill('{}');
  await expect(page.getByRole('status')).toContainText('No tool definitions found');

  await editor(page).fill(tool({}, '<img src=x onerror=alert(1)>'));
  await expect(page.locator('tbody th')).toHaveText('<img src=x onerror=alert(1)>');
  await expect(page.locator('#results img')).toHaveCount(0);
});

test('reads the ambiguous shape as told', async ({ page }) => {
  await page.getByLabel('Sample').selectOption('Portable tool (OpenAI)');
  await expect(page.getByRole('status')).toContainText('Change "Read as"');
  await page.getByLabel('Read as').selectOption('gemini-interactions');
  await expect(page.getByRole('status')).toContainText('Gemini Interactions tools, 1 tool');
});

test('makes no request after loading, and the page policy forbids it', async ({ page }) => {
  await page.waitForLoadState('networkidle');
  const requests: string[] = [];
  page.on('request', (r) => requests.push(r.url()));
  await editor(page).fill(tool({ properties: { p: { $ref: 'http://localhost:4208/x.json' } } }));
  await expect(page.getByRole('status')).toContainText('Anthropic tools');
  await page.getByLabel(/Also apply/).check();
  expect(requests).toEqual([]);
  const blocked = await page.evaluate(() =>
    fetch('/icon.svg').then(
      () => false,
      () => true,
    ),
  );
  expect(blocked).toBe(true);
});
