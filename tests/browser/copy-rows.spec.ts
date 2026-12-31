/**
 * Copying rows: `Ctrl`/`Cmd`+`C` on the selected rows, and the export dialog's
 * Copy button.
 *
 * Safari up to 26.4 lets a page write to the clipboard only while the key
 * press or click that asked for it is being handled, and Firefox and newer
 * Safaris for about five seconds after it. The rows come from DuckDB's
 * worker, so a write that waits for them came too late. Chromium, which runs
 * this file, has no such rule: `strictClipboard` gives it Safari's.
 */

import { expect, test, type Page } from '@playwright/test';
import { HOST_ID, type TestWindow, mountTable } from './helpers/table';

const BEFORE = 'what was on the clipboard before';

test.beforeEach(async ({ context, page }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await mountTable(page, { columns: 4, rows: 20 });
  await page.evaluate((text) => navigator.clipboard.writeText(text), BEFORE);
});

/** Refuse each clipboard write outside the handling of a key press or a click, as Safari does. */
function strictClipboard(page: Page): Promise<void> {
  return page.evaluate(() => {
    const { clipboard } = navigator;
    const asked = () => ['keydown', 'click'].includes(window.event?.type ?? '');
    const refusal = () => new DOMException('The request is not allowed', 'NotAllowedError');
    for (const method of ['write', 'writeText'] as const) {
      const allowed = clipboard[method].bind(clipboard) as (data: unknown) => Promise<void>;
      Object.defineProperty(clipboard, method, {
        value: (data: unknown) => (asked() ? allowed(data) : Promise.reject(refusal())),
      });
    }
  });
}

function clickRow(page: Page, index: number): Promise<void> {
  return page
    .locator(`#${HOST_ID} .dt-row[data-row-index="${index}"] .dt-cell[data-column="c2"]`)
    .click();
}

/** What a paste gives, once the copy has landed. */
function expectPasted(page: Page, text: string): Promise<void> {
  return expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(text);
}

/** Rows of `mountTable`'s data as tab-separated values. */
function rowsAsTsv(...rows: number[]): string {
  const cell = (r: number, c: number) =>
    c % 3 === 1 ? `k${(r + c) % 7}` : String(((r * 31 + c * 17) % 1000) / 10);
  return [['c0', 'c1', 'c2', 'c3'], ...rows.map((r) => [0, 1, 2, 3].map((c) => cell(r, c)))]
    .map((line) => line.join('\t'))
    .join('\n');
}

test('the copy key copies the selected rows where a write has to start in the key press', async ({
  page,
}) => {
  await strictClipboard(page);
  await clickRow(page, 2);
  await page.keyboard.press('ControlOrMeta+c');
  await expectPasted(page, rowsAsTsv(2));

  await page
    .locator(`#${HOST_ID} .dt-row[data-row-index="4"]`)
    .click({ modifiers: ['ControlOrMeta'] });
  await page.keyboard.press('ControlOrMeta+c');
  await expectPasted(page, rowsAsTsv(2, 4));
});

test("the export dialog's Copy button copies where a write has to start in the click", async ({
  page,
}) => {
  await strictClipboard(page);
  await page.evaluate(() => (window as unknown as TestWindow).__dt.openExportDialog());
  const dialog = page.locator('.dt-export-backdrop--open');
  await dialog.locator('.dt-export-copy-btn').click();
  await expect(dialog.locator('.dt-export-copy-btn')).toHaveText('Copied!');
  await expect(dialog.locator('.dt-export-error')).toBeHidden();
  await expectPasted(
    page,
    rowsAsTsv(...Array.from({ length: 20 }, (_, r) => r)).replaceAll('\t', ','),
  );
});
