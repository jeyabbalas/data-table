import { expect, test, type Page } from '@playwright/test';
import {
  BOX_ID,
  focusGridAt,
  hostDialogIsOpen,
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

/** The layers a table opens, and how a user opens them. */
const LAYERS: { name: string; layer: string; open: (page: Page) => Promise<void> }[] = [
  {
    name: 'the filter panel',
    layer: '.dt-filter-panel',
    open: (page) => page.locator('.dt-col-header[data-column="grp"] .dt-col-filter-btn').click(),
  },
  {
    name: 'the preset panel',
    layer: '.dt-filter-preset-panel',
    open: (page) => page.getByRole('button', { name: 'Presets' }).click(),
  },
  {
    name: 'the value inspector',
    layer: '.dt-value-inspector',
    open: async (page) => {
      await focusGridAt(page, 1, 'point');
      await page.keyboard.press('F2');
    },
  },
  {
    name: 'the extract panel',
    layer: '.dt-extract-panel',
    open: (page) => page.locator('.dt-col-header[data-column="point"] .dt-col-extract-btn').click(),
  },
  {
    name: 'the SQL filter editor',
    layer: '.dt-sql-filter-modal-dialog',
    open: (page) => page.getByRole('button', { name: 'Expression' }).click(),
  },
  {
    name: 'the derived-column editor',
    layer: '.dt-derived-modal-dialog',
    open: (page) => page.getByRole('button', { name: 'Add derived column' }).click(),
  },
  {
    name: 'the export dialog',
    layer: '.dt-export-dialog',
    open: (page) => page.evaluate(() => (window as unknown as HostWindow).__dt.openExportDialog()),
  },
];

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

test.describe('inside a modal `<dialog>` of the page', () => {
  test('its panels open on top, and Escape closes them and not the dialog', async ({ page }) => {
    await mountIn(page, 'modal dialog');
    for (const { name, layer, open } of LAYERS) {
      await test.step(name, async () => {
        await open(page);
        const panel = page.locator(layer);
        await expect(panel).toBeVisible();
        // A click the browser would refuse if anything else got it.
        await panel.click({ trial: true, position: { x: 12, y: 12 } });
        await expect
          .poll(() => panel.evaluate((el) => el.contains(document.activeElement)))
          .toBe(true);
        await page.keyboard.press('Escape');
        await expect(panel).toBeHidden();
        expect(await hostDialogIsOpen(page)).toBe(true);
      });
    }

    // The next Escape is the page's again, once the grid has no cursor.
    await focusGridAt(page, 1, 'id');
    await page.keyboard.press('Escape');
    expect(await hostDialogIsOpen(page)).toBe(true);
    await page.keyboard.press('Escape');
    await expect.poll(() => hostDialogIsOpen(page)).toBe(false);
  });

  test('its popovers show on top', async ({ page }) => {
    await mountIn(page, 'modal dialog');
    await page.evaluate(() => {
      const { __dt: table } = window as unknown as HostWindow;
      table.actions.setColumnHeaderTooltip('val', 'Twice the id');
      table.annotations.add({
        scope: 'cell',
        rowId: 2,
        column: 'grp',
        severity: 'error',
        message: 'not a group',
      });
    });
    for (const [anchor, popover] of [
      ['.dt-col-header[data-column="val"] .dt-col-name', '.dt-col-tooltip'],
      ['.dt-row[data-row-index="2"] .dt-cell[data-column="grp"]', '.dt-annotation-popover'],
    ] as const) {
      await page.locator(anchor).hover();
      await expect(page.locator(popover)).toBeVisible();
      await page.locator(popover).click({ trial: true });
      await page.mouse.move(600, 480);
      await expect(page.locator(popover)).toBeHidden();
    }
  });

  test('its editor follows the table out of the dialog', async ({ page }) => {
    await mountIn(page, 'modal dialog');
    const button = page.getByRole('button', { name: 'Expression' });
    const editor = page.locator('.dt-sql-filter-modal-dialog');
    await button.click();
    await expect(editor).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(editor).toBeHidden();

    // The page closes its dialog and shows the table in the page instead.
    await page.evaluate((id) => {
      const dialog = document.getElementById(id) as HTMLDialogElement;
      const container = dialog.firstElementChild!;
      dialog.close();
      document.body.prepend(container);
      dialog.remove();
    }, BOX_ID);
    await button.click();
    await expect(editor).toBeVisible();
    await editor.click({ trial: true, position: { x: 12, y: 12 } });
  });
});

test.describe('Tab in the table’s dialogs', () => {
  test('goes through every control and stays inside, both ways', async ({ page }) => {
    await mountIn(page, 'page');
    // Something to walk out to.
    await page.evaluate(() => {
      const input = document.createElement('input');
      input.style.cssText = 'position: fixed; right: 0; bottom: 0;';
      document.body.appendChild(input);
    });
    for (const { name, layer, open } of LAYERS) {
      await test.step(name, async () => {
        await open(page);
        const panel = page.locator(layer);
        await expect(panel).toBeVisible();
        const at = () =>
          panel.evaluate((el) => {
            const active = document.activeElement!;
            if (!el.contains(active)) return `outside: ${active.tagName}`;
            return active.tagName === 'BUTTON' ? 'a button' : 'a field';
          });
        // Focus arrives a frame after the panel opens.
        await expect.poll(at).not.toMatch(/^outside/);
        const seen = new Set<string>();
        for (const key of ['Tab', 'Shift+Tab']) {
          for (let i = 1; i <= 12; i++) {
            await page.keyboard.press(key);
            const where = await at();
            expect(where, `after ${key} ${i}`).not.toMatch(/^outside/);
            seen.add(where);
          }
        }
        expect([...seen]).toContain('a button');

        // A click on the title gives focus to the dialog, before its first control.
        await panel.locator('h2, h3, [class$="title"]').first().click();
        await page.keyboard.press('Shift+Tab');
        expect(await at(), 'Shift+Tab after a click on the title').not.toMatch(/^outside/);
        await page.keyboard.press('Escape');
        await expect(panel).toBeHidden();
      });
    }
  });
});
