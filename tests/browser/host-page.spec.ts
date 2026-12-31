import { expect, test } from '@playwright/test';
import { focusGridAt, hostTableState, mountIn, type Place } from './helpers/hostPage';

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
        const { actions } = (window as unknown as import('./helpers/hostPage').HostWindow).__dt;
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
