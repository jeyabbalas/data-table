/**
 * Copying rows: `Ctrl`/`Cmd`+`C` on the selected rows, and the export dialog's
 * Copy button.
 *
 * Safari up to 26.4 lets a page write to the clipboard only while the key
 * press or click that asked for it is being handled, and Firefox and newer
 * Safaris for about five seconds after it. The rows come from DuckDB's
 * worker, so a write that waits for them came too late. Chromium, which runs
 * this file, has no such rule: `strictClipboard` gives it Safari's.
 *
 * The browser's own copy goes first when text is selected in the table. The
 * rows take no text selection, so a click on one leaves the page's selection
 * as it was, and text selected before the click was copied in its place.
 */

import { expect, test, type Page } from '@playwright/test';
import { HOST_ID, type TestWindow, mountTable } from './helpers/table';

const BEFORE = 'what was on the clipboard before';

test.skip(
  ({ browserName }) => browserName !== 'chromium',
  'only Chromium has the permission that lets a test read the clipboard',
);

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

/** Put a paragraph and a search box on the page, before the table's host. */
function addPageText(page: Page): Promise<void> {
  return page.evaluate((hostId) => {
    const host = document.getElementById(hostId)!;
    host.style.top = '80px';
    const bar = document.createElement('div');
    bar.style.cssText =
      'position: fixed; inset: 0 0 auto; height: 80px; z-index: 1; background: #fff';
    bar.innerHTML = '<p id="text">Quarterly results</p><input id="search" value="acme" />';
    host.before(bar);
  }, HOST_ID);
}

const selectedText = (page: Page) => page.evaluate(() => getSelection()!.toString());

test.describe('text selected before a click on a row', () => {
  test('in a paragraph of the page', async ({ page }) => {
    await addPageText(page);
    await page.locator('#text').dblclick({ position: { x: 5, y: 5 } });
    expect(await selectedText(page)).toBe('Quarterly');
    await clickRow(page, 2);
    await page.keyboard.press('ControlOrMeta+c');
    await expectPasted(page, rowsAsTsv(2));
    // As a click on ordinary text does.
    expect(await selectedText(page)).toBe('');
  });

  test('in an input that took focus with Tab', async ({ page }) => {
    await addPageText(page);
    await page.locator('#search').evaluate((el: HTMLInputElement) => {
      el.focus();
      el.select();
    });
    await clickRow(page, 2);
    // It stays the input's selection, which no click elsewhere clears.
    expect(await selectedText(page)).toBe('acme');
    await page.keyboard.press('ControlOrMeta+c');
    await expectPasted(page, rowsAsTsv(2));
  });

  test("in a column's header", async ({ page }) => {
    await page.locator(`#${HOST_ID} .dt-col-header[data-column="c2"] .dt-col-name`).dblclick();
    await clickRow(page, 2);
    await page.keyboard.press('ControlOrMeta+c');
    await expectPasted(page, rowsAsTsv(2));
  });
});

test.describe('text selected after a click on a row', () => {
  test("in the table is the browser's to copy", async ({ page }) => {
    await clickRow(page, 2);
    await page
      .locator(`#${HOST_ID} .dt-col-header[data-column="c2"] .dt-col-name`)
      .evaluate((el) => {
        getSelection()!.selectAllChildren(el);
      });
    await page.keyboard.press('ControlOrMeta+c');
    await expectPasted(page, 'c2');
  });

  test("in an input an app has put in a header is the browser's to copy", async ({ page }) => {
    await clickRow(page, 2);
    await page.locator(`#${HOST_ID} .dt-col-header[data-column="c2"]`).evaluate((el) => {
      const input = document.createElement('input');
      input.value = 'from the input';
      el.append(input);
      input.focus();
      input.select();
    });
    await page.keyboard.press('ControlOrMeta+c');
    await expectPasted(page, 'from the input');
  });

  test("with the whole page is the browser's to copy", async ({ page }) => {
    await clickRow(page, 2);
    await page.keyboard.press('ControlOrMeta+a');
    const selected = await selectedText(page);
    expect(selected).toContain('c2');
    await page.keyboard.press('ControlOrMeta+c');
    await expect
      .poll(() => page.evaluate(() => navigator.clipboard.readText()))
      .toContain(selected.trim().split('\n')[0]);
  });
});

test('text an app lets its users select in the cells is still theirs to copy', async ({ page }) => {
  await page.addStyleTag({ content: '.dt-row { -webkit-user-select: text; user-select: text; }' });
  const cell = page.locator(`#${HOST_ID} .dt-row[data-row-index="2"] .dt-cell[data-column="c2"]`);
  const { x, y, width, height } = (await cell.boundingBox())!;
  await page.mouse.move(x + 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width - 2, y + height / 2, { steps: 5 });
  await page.mouse.up();
  const text = await selectedText(page);
  expect(text).toBe('9.6');
  await page.keyboard.press('ControlOrMeta+c');
  await expectPasted(page, text);
});
