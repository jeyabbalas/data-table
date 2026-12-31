/**
 * Typing Japanese or Chinese: the Enter that accepts a converted word belongs
 * to the input method, and must not submit the field, while the next Enter
 * does. Only the Chrome DevTools Protocol can open a composition, so this
 * runs in Chromium; the unit tests cover the Enter that Safari sends.
 */

import { expect, test, type Page } from '@playwright/test';
import { mountIn, type HostWindow } from './helpers/hostPage';

test.skip(({ browserName }) => browserName !== 'chromium', 'Only Chromium has a way to compose');

/** Compose `text` in the field with focus, accept it with Enter, and press Enter once more. */
async function composeAndSubmit(
  page: Page,
  text: string,
  afterAccepting: () => Promise<void>,
): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const end = text.length;
  await cdp.send('Input.imeSetComposition', { text, selectionStart: end, selectionEnd: end });
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'rawKeyDown',
    key: 'Enter',
    code: 'Enter',
    windowsVirtualKeyCode: 229,
  });
  await cdp.send('Input.insertText', { text });
  await afterAccepting();
  await page.keyboard.press('Enter');
}

test('Enter saves a preset, and applies a filter, only once the word is composed', async ({
  page,
}) => {
  await mountIn(page, 'page');
  const filters = () =>
    page.evaluate(() => (window as unknown as HostWindow).__dt.state.filters.get());

  await page.locator('.dt-col-filter-btn').nth(1).click();
  const text = page.locator('.dt-filter-panel input[type="text"]');
  await text.click();
  await composeAndSubmit(page, '東京', async () => {
    await expect(text).toHaveValue('東京');
    expect(await filters()).toEqual([]);
  });
  await expect.poll(async () => (await filters()).length).toBe(1);
  await page.keyboard.press('Escape');

  await page.locator('.dt-filter-presets-btn').click();
  const name = page.locator('.dt-filter-preset-save-section input');
  const saved = page.locator('.dt-filter-preset-item-name');
  await name.click();
  await composeAndSubmit(page, '売上', async () => {
    await expect(name).toHaveValue('売上');
    await expect(saved).toHaveCount(0);
  });
  await expect(saved).toHaveText(['売上']);

  // The same name again: the panel says so.
  await name.fill('売上');
  await page.keyboard.press('Enter');
  await expect(page.locator('.dt-filter-preset-panel').getByRole('status')).toHaveText(
    'A preset named "売上" already exists',
  );
  await expect(name).toHaveValue('売上');
});
