import { expect, test } from '@playwright/test';
import {
  focusGridAt,
  hostTableState,
  mountIn,
  type HostWindow,
  type Place,
} from './helpers/hostPage';

/**
 * The table inside what a host app puts it in: a dialog of its own, or a
 * shadow root. The same keys and clicks have to do there what they do in the
 * page.
 */

const PLACES: readonly Place[] = ['page', 'role dialog', 'modal dialog', 'shadow root'];

test.describe('the grid’s keys', () => {
  for (const place of PLACES) {
    test(`move the cursor, select, sort, undo and enter a header’s buttons: ${place}`, async ({
      page,
    }) => {
      await mountIn(page, place);
      await page.locator('.dt-body .dt-row[data-row-index="0"] .dt-cell[data-column="id"]').click();
      await page.keyboard.press('ArrowDown');
      await page.keyboard.press('ArrowRight');
      expect(await hostTableState(page)).toMatchObject({ cursor: '1/grp', focus: 'dt-grid' });
      await page.keyboard.press('Enter');
      expect((await hostTableState(page)).selected).toEqual([0, 1]);

      await focusGridAt(page, -1, 'grp');
      await page.keyboard.press('Enter');
      await expect.poll(async () => (await hostTableState(page)).sort).toEqual(['grp asc']);
      await page.keyboard.press('Control+z');
      await expect.poll(async () => (await hostTableState(page)).sort).toEqual([]);

      await page.keyboard.press('F2');
      expect((await hostTableState(page)).focus).toBe('Pin grp');
      await page.keyboard.press('ArrowRight');
      expect(await hostTableState(page)).toMatchObject({ cursor: '-1/grp', focus: 'Hide grp' });
      await page.keyboard.press('ArrowLeft');
      await page.keyboard.press('Enter');
      await expect
        .poll(() => hostTableState(page))
        .toMatchObject({ pinned: ['grp'], sort: [], focus: 'Unpin grp' });
    });
  }

  for (const place of ['page', 'shadow root'] as const) {
    test(`press the chips’ buttons, and focus stays in the row: ${place}`, async ({ page }) => {
      await mountIn(page, place);
      await page.evaluate(() => {
        const { actions } = (window as unknown as HostWindow).__dt;
        actions.addFilter({ type: 'not-null', column: 'id' });
        actions.addFilter({ type: 'not-null', column: 'val' });
        actions.hideColumn('val');
        actions.hideColumn('grp');
      });
      await focusGridAt(page, 2, 'id');

      await page.locator('.dt-filter-chip-remove').first().focus();
      await page.keyboard.press('Enter');
      await expect
        .poll(() => hostTableState(page))
        .toMatchObject({ filters: 1, selected: [], focus: 'Remove filter for val' });

      await page.getByRole('button', { name: 'Show grp' }).focus();
      await page.keyboard.press('Enter');
      await expect
        .poll(() => hostTableState(page))
        .toMatchObject({ hidden: ['val'], selected: [], focus: 'Show val' });
    });
  }
});

test.describe('the mouse in the table’s panels', () => {
  for (const place of ['page', 'shadow root'] as const) {
    test(`presses their buttons, and a press beside them closes them: ${place}`, async ({
      page,
    }) => {
      await mountIn(page, place);
      const filterButton = page.locator('.dt-col-header[data-column="grp"] .dt-col-filter-btn');
      const filterPanel = page.locator('.dt-filter-panel');

      await filterButton.click();
      await expect(filterPanel).toBeVisible();
      await filterPanel.getByRole('textbox').first().click();
      await page.keyboard.type('g3');
      await filterPanel.getByRole('button', { name: 'Apply' }).click();
      await expect.poll(async () => (await hostTableState(page)).filters).toBe(1);

      // The button that opened the panel closes it, and does not open it again.
      await expect(filterPanel).toBeVisible();
      await filterButton.click();
      await expect(filterPanel).toBeHidden();

      await page.getByRole('button', { name: 'Presets' }).click();
      const presetPanel = page.locator('.dt-filter-preset-panel');
      await presetPanel.getByRole('textbox').first().click();
      await page.keyboard.type('threes');
      await presetPanel.getByRole('button', { name: 'Save Current Filters' }).click();
      await expect(presetPanel.getByText('threes')).toBeVisible();
      await page.locator('.dt-body .dt-row').first().click();
      await expect(presetPanel).toBeHidden();

      await page.locator('.dt-col-header[data-column="point"] .dt-col-extract-btn').click();
      const extract = page.getByRole('dialog', { name: 'Extract from point' });
      await extract.getByRole('button', { name: 'Add column' }).click();
      await expect(page.locator('.dt-col-header[data-column="point_x"]')).toBeVisible();
    });
  }

  test('scrolls a dialog in a shadow root with the wheel', async ({ page }) => {
    await mountIn(page, 'shadow root');
    await page.getByRole('button', { name: 'Add derived column' }).click();
    const dialog = page.getByRole('dialog', { name: 'New Derived Column' });
    await expect(dialog).toBeVisible();
    await page.evaluate(() => {
      const w = window as unknown as { __blocked: boolean[] };
      w.__blocked = [];
      // On the window, after the document's listeners.
      window.addEventListener('wheel', (e) => w.__blocked.push(e.defaultPrevented));
    });
    const box = (await dialog.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 40);
    await page.mouse.move(2, 2);
    await page.mouse.wheel(0, 40);
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __blocked: boolean[] }).__blocked))
      .toEqual([false, true]);
  });

  test('picks a completion in the derived-column editor', async ({ page }) => {
    await mountIn(page, 'page');
    await page.evaluate(() =>
      (window as unknown as HostWindow).__dt.actions.addDerivedColumn({
        kind: 'expression',
        name: 'twice',
        expression: 'id * 2',
      }),
    );
    await page.locator('.dt-col-header[data-column="twice"] .dt-derived-icon-btn').click();
    const panel = page.locator('.dt-derived-edit-panel');
    const editor = panel.locator('.cm-content');
    await editor.click();
    await page.keyboard.press('ControlOrMeta+a');
    await page.keyboard.type('va');
    const option = panel.locator('.cm-tooltip-autocomplete li', { hasText: /^val/ }).first();
    await option.click();
    await expect(panel).toBeVisible();
    await expect(editor).toHaveText('val');
  });
});
