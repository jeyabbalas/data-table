/**
 * Rows that could not be loaded, in a browser: what the grid shows over its
 * body, where, and how a keyboard gets to Retry.
 */
import { expect, test } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

import { HOST_ID, type TestWindow, mountTable } from './helpers/table';

test('a filter that cannot run says why over the body, and the next one shows its rows', async ({
  page,
}) => {
  await mountTable(page, { columns: 40, rows: 500 });
  const host = page.locator(`#${HOST_ID}`);
  const notice = host.locator('.dt-rows-failure__card');
  const rows = host.locator('.dt-row');
  await expect(rows.first()).toBeVisible();
  await expect(notice).toHaveCount(0);

  const id = await page.evaluate(() =>
    (window as unknown as TestWindow).__dt.actions.addRawSQLFilter(`c00 = 'Cancelled'`),
  );
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(
    `Could not load the rows: Conversion Error: Could not convert string 'Cancelled' to`,
  );
  await expect(rows).toHaveCount(0);

  // Over the body, under the header, whatever the table's width or the bar above.
  const card = (await notice.boundingBox())!;
  const header = (await host.locator('.dt-header-area').boundingBox())!;
  const body = (await host.locator('.dt-body-scroll').boundingBox())!;
  expect(card.y).toBeGreaterThanOrEqual(header.y + header.height);
  expect(card.y + card.height).toBeLessThan(body.y + body.height / 2);
  expect(Math.abs(card.x + card.width / 2 - (body.x + body.width / 2))).toBeLessThan(12);

  const axe = await new AxeBuilder({ page }).include(`#${HOST_ID}`).analyze();
  expect(axe.violations.map((violation) => violation.id)).toEqual([]);

  // Retry comes before the grid in the tab order, and its keys are its own:
  // Enter does not select a row, and focus goes to the grid once it is gone.
  await host.locator('.dt-grid').focus();
  await page.keyboard.press('Shift+Tab');
  await expect(notice.getByRole('button', { name: 'Retry' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(notice).toBeVisible();

  await page.evaluate((filter) => {
    (window as unknown as TestWindow).__dt.actions.updateRawSQLFilter(filter, 'c02 >= 0', '');
  }, id);
  await expect(rows.first()).toBeVisible();
  await expect(notice).toHaveCount(0);
});

test('a long reason is cut, and leaves Retry in a narrow table', async ({ page }) => {
  await mountTable(page, { columns: 6, rows: 50, width: 360 });
  await page.evaluate(() =>
    (window as unknown as TestWindow).__dt.actions.addRawSQLFilter(
      `c0 = '${'a long value '.repeat(60)}'`,
    ),
  );
  const notice = page.locator(`#${HOST_ID} .dt-rows-failure__card`);
  await expect(notice).toBeVisible();
  const card = (await notice.boundingBox())!;
  expect(card.width).toBeLessThanOrEqual(360);
  expect(card.height).toBeLessThan(150);
  await expect(notice.getByRole('button', { name: 'Retry' })).toBeVisible();
});
