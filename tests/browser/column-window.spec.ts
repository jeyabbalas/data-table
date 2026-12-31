/**
 * The columns `ColumnWindowController` publishes to mount, and the body rows
 * that render only those, against real layout and real wheel scrolling.
 *
 * Whatever is in view is mounted, in every frame of a sweep, and every row
 * holds exactly the mounted columns. The set stays a few viewports wide. A
 * small scroll leaves it alone. The cursor's column is in it wherever the view
 * goes. And what a sweep leaves in view shows the right values, lined up
 * under the right headers.
 */

import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { restingScrollLeft, settle } from './helpers/demo';
import {
  HOST_ID,
  type TestWindow,
  mountTable,
  probe,
  wheelBy,
  wheelIntoView,
} from './helpers/table';

/** Whether `column` is mounted, and how many body rows with data have a cell for it. */
async function mountedWithCells(
  page: Page,
  column: string,
): Promise<{ mounted: boolean; rowsWithCell: number; rows: number }> {
  const mounted = (await probe(page, 'mounted')).includes(column);
  return page.evaluate(
    ({ hostId, column, mounted }) => {
      const rows = Array.from(
        document.querySelectorAll(`#${hostId} .dt-body .dt-row:not([data-placeholder])`),
      );
      const rowsWithCell = rows.filter((r) =>
        r.querySelector(`.dt-cell[data-column="${column}"]`),
      ).length;
      return { mounted, rowsWithCell, rows: rows.length };
    },
    { hostId: HOST_ID, column, mounted },
  );
}

/** Wheel the body with the pointer over its bottom-left corner, clear of any panel. */
async function wheelBodyCorner(page: Page, dx: number): Promise<void> {
  const box = (await page.locator(`#${HOST_ID} .dt-body-scroll`).boundingBox())!;
  await page.mouse.move(box.x + 40, box.y + box.height - 40);
  await wheelBy(page, dx, { over: 'pointer' });
}

test('every column in view is mounted, in every frame of a sweep across 400 columns', async ({
  page,
}) => {
  await mountTable(page, { columns: 400, rows: 40 });
  await probe(page, 'watchWindow');
  await wheelBy(page, 30_000);
  await wheelBy(page, -15_000);
  await wheelBy(page, 60_000);
  const report = await probe(page, 'windowReport');
  expect(report.frames).toBeGreaterThan(10);
  expect(report.breaches).toEqual([]);

  // At the far right of a 1,200px view of 150px columns: the eight in view,
  // and up to a viewport's worth either side of the view where the set was
  // last recomputed.
  const mounted = await probe(page, 'mounted');
  expect(mounted.at(-1)).toBe('c399');
  expect(mounted.length).toBeLessThanOrEqual(8 * 3 + 2);
});

test('a scroll back and forth across a column or two leaves the mounted columns alone', async ({
  page,
}) => {
  await mountTable(page, { columns: 300 });
  await wheelBy(page, 20_000);
  // Where a sweep stops, the set may have only the half viewport of slack
  // that a scroll keeps, and a jiggle could fairly move it. A layout change
  // recomputes it around the view, with a whole viewport either side.
  await page.evaluate(() =>
    (window as unknown as TestWindow).__dt.actions.setColumnWidth('c000', 160),
  );
  await probe(page, 'watchWindow');
  for (const dx of [150, -150, 300, -300, 150, -150]) {
    await page.mouse.wheel(dx, 0);
    await page.waitForTimeout(50);
    await restingScrollLeft(page, `#${HOST_ID} .dt-body-scroll`);
  }
  const report = await probe(page, 'windowReport');
  expect(report.breaches).toEqual([]);
  expect(report.changes).toEqual([]);
});

test("the cursor's column stays mounted wherever the view goes, and so does a focused cell's", async ({
  page,
}) => {
  await mountTable(page, { columns: 300 });
  await page.locator(`#${HOST_ID} .dt-grid`).focus();
  await page.evaluate(() =>
    (window as unknown as TestWindow).__dt.actions.setFocusedCell({ row: 2, column: 'c003' }),
  );
  await wheelBy(page, 25_000);
  expect((await probe(page, 'column', 'c003'))!.inView).toBe(false);
  expect(await probe(page, 'mounted')).toContain('c003');

  // A cell clicked on holds DOM focus, and keeps its column when the cursor
  // is moved elsewhere in code.
  const column = (await probe(page, 'inView'))[2]!;
  await page
    .locator(`#${HOST_ID} .dt-row[data-row-index="1"] .dt-cell[data-column="${column}"]`)
    .click();
  await page.evaluate(() =>
    (window as unknown as TestWindow).__dt.actions.setFocusedCell({ row: 1, column: 'c299' }),
  );
  await wheelBy(page, -20_000);
  expect((await probe(page, 'column', column))!.inView).toBe(false);
  expect(await page.evaluate(() => document.activeElement?.getAttribute('data-column'))).toBe(
    column,
  );
  expect(await probe(page, 'mounted')).toEqual(expect.arrayContaining(['c299', column]));
});

test('rows and header controls follow the mounted columns through a sweep of 1,000 columns, and cells show the right values', async ({
  page,
}) => {
  await mountTable(page, { columns: 1000, rows: 60 });
  await probe(page, 'watchWindow');
  for (const dx of [40_000, -25_000, 150_000, -60_000]) {
    await wheelBy(page, dx);
    // Rows fetched without the columns now in view get them a moment later.
    await expect
      .poll(() => probe(page, 'wrongCellsInView'), { message: `after a wheel of ${dx}px` })
      .toEqual([]);
    const misaligned = await probe(page, 'cellHeaderMisalignment');
    expect(misaligned.px, `cell of ${misaligned.column} under its header`).toBeLessThan(1);
  }
  const report = await probe(page, 'windowReport');
  expect(report.frames).toBeGreaterThan(10);
  expect(report.breaches).toEqual([]);

  // A row renders the eight columns in view, a viewport either side, and
  // nothing else: some two dozen cells, not a thousand.
  const mounted = await probe(page, 'mounted');
  expect(mounted.length).toBeLessThanOrEqual(8 * 3 + 2);
  const { rows, cells } = await probe(page, 'bodyCells');
  expect(rows).toBeGreaterThan(10);
  expect(cells).toBe(rows * mounted.length);

  // Every column keeps its header, and only the mounted ones their controls:
  // a shell is 9 elements, a header with its controls 35.
  const header = await page.evaluate(
    (hostId) => ({
      headers: document.querySelectorAll(`#${hostId} .dt-header-row > .dt-col-header`).length,
      elements: document.querySelector(`#${hostId} .dt-header-row`)!.querySelectorAll('*').length,
      withControls: document.querySelectorAll(`#${hostId} .dt-col-header .dt-col-sort-btn`).length,
    }),
    HOST_ID,
  );
  expect(header.headers).toBe(1000);
  expect(header.withControls).toBe(mounted.length);
  expect(header.elements).toBeLessThanOrEqual(1000 * 9 + mounted.length * 26 + 1);
});

test('a pinned column keeps its cells at the left edge however far the rows scroll', async ({
  page,
}) => {
  await mountTable(page, { columns: 400 });
  await page.evaluate(() => (window as unknown as TestWindow).__dt.actions.toggleColumnPin('c200'));
  await wheelBy(page, 30_000);
  expect((await probe(page, 'mounted'))[0]).toBe('c200');
  expect(await probe(page, 'wrongCellsInView')).toEqual([]);
  const misaligned = await probe(page, 'cellHeaderMisalignment');
  expect(misaligned.px, `cell of ${misaligned.column} under its header`).toBeLessThan(1);
  const pinned = await page
    .locator(`#${HOST_ID} .dt-row[data-row-index="0"] .dt-cell[data-column="c200"]`)
    .boundingBox();
  const body = await page.locator(`#${HOST_ID} .dt-body-scroll`).boundingBox();
  expect(pinned!.x).toBe(body!.x);
});

test('a column set narrower than its padding keeps its cells under its header', async ({
  page,
}) => {
  await mountTable(page, { columns: 300 });
  // Only code can set such a width; it is drawn at the 50px minimum.
  await page.evaluate(() =>
    (window as unknown as TestWindow).__dt.actions.setColumnWidth('c005', 0),
  );
  await wheelBy(page, 20_000);
  const misaligned = await probe(page, 'cellHeaderMisalignment');
  expect(misaligned.px, `cell of ${misaligned.column} under its header`).toBeLessThan(1);
});

test('undoing a column move keeps focus in the grid when a clicked cell had it', async ({
  page,
}) => {
  await mountTable(page, { columns: 40 });
  await page.evaluate(() => {
    const { actions, state } = (window as unknown as TestWindow).__dt;
    const order = [...state.visibleColumns.get()];
    order.splice(1, 0, order.splice(8, 1)[0]!);
    actions.setColumnOrder(order);
  });
  await page.locator(`#${HOST_ID} .dt-row[data-row-index="1"] .dt-cell[data-column="c05"]`).click();
  await page.keyboard.press('ControlOrMeta+z');
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.closest('.dt-grid') !== null))
    .toBe(true);
  // And the keyboard still drives the table.
  await page.keyboard.press('ArrowDown');
  await expect
    .poll(async () => (await probe(page, 'cursor')).focused)
    .toEqual({ row: 2, column: 'c05' });
});

test('row fetches select the columns near the view, not all 1,000', async ({ page }) => {
  await mountTable(page, { columns: 1000, rows: 400 });
  const atLoad = await probe(page, 'rowFetchWidths');
  expect(atLoad.length).toBeGreaterThan(0);
  // The eight columns in view and a viewport to their right, widened by as
  // many again and rounded out to 16: 32.
  expect(Math.max(...atLoad)).toBe(32);

  // Far along, down some rows, and back: every fetch stays near the view.
  await wheelBy(page, 60_000);
  await page.mouse.wheel(0, 6_000);
  await wheelBy(page, -30_000);
  await expect.poll(() => probe(page, 'wrongCellsInView')).toEqual([]);
  const later = await probe(page, 'rowFetchWidths');
  expect(later.length).toBeGreaterThan(0);
  expect(Math.max(...later)).toBeLessThanOrEqual(96);
});

test('on a right-to-left page the grid scrolls left to right, and cells keep their own text direction', async ({
  page,
}) => {
  await mountTable(page, { columns: 300 });
  await page.evaluate(() => document.documentElement.setAttribute('dir', 'rtl'));
  const styles = await page.evaluate((hostId) => {
    const host = document.getElementById(hostId)!;
    const style = (selector: string) => getComputedStyle(host.querySelector(selector)!);
    return {
      grid: style('.dt-grid').direction,
      cell: style('.dt-body .dt-cell').unicodeBidi,
      name: style('.dt-col-name').unicodeBidi,
    };
  }, HOST_ID);
  expect(styles).toEqual({ grid: 'ltr', cell: 'plaintext', name: 'plaintext' });

  await wheelBy(page, 20_000);
  await expect.poll(() => probe(page, 'wrongCellsInView')).toEqual([]);
  // What is on screen, found by position rather than from state: under the
  // middle of each header in view, a cell of the same column.
  const mismatches = await page.evaluate((hostId) => {
    const host = document.getElementById(hostId)!;
    const body = host.querySelector('.dt-body-scroll')!.getBoundingClientRect();
    const header = host.querySelector('.dt-header-scroll')!.getBoundingClientRect();
    const out: string[] = [];
    for (let x = body.left + 40; x < body.right - 40; x += 75) {
      const h = document.elementFromPoint(x, header.top + 10)?.closest('.dt-col-header');
      const c = document.elementFromPoint(x, body.top + 50)?.closest('.dt-cell');
      const hc = h?.getAttribute('data-column') ?? null;
      const cc = c?.getAttribute('data-column') ?? null;
      if (hc === null || hc !== cc) out.push(`${Math.round(x)}: header ${hc}, cell ${cc}`);
    }
    return out;
  }, HOST_ID);
  expect(mismatches).toEqual([]);
});

test('the cursor names its cell only once the cell has its value', async ({ page }) => {
  await mountTable(page, { columns: 1000 });
  await page.locator(`#${HOST_ID} .dt-grid`).focus();
  await page.evaluate(() =>
    (window as unknown as TestWindow).__dt.actions.setFocusedCell({ row: 2, column: 'c000' }),
  );
  // Every value `aria-activedescendant` takes, with what it names then.
  await page.evaluate((hostId) => {
    const grid = document.querySelector(`#${hostId} .dt-grid`)!;
    const seen: string[] = [];
    (window as unknown as { __named: string[] }).__named = seen;
    new MutationObserver(() => {
      const id = grid.getAttribute('aria-activedescendant');
      const el = id ? document.getElementById(id) : null;
      seen.push(
        el
          ? `${el.getAttribute('data-column')} "${el.textContent}"${
              el.classList.contains('dt-cell--pending') ? ' pending' : ''
            }`
          : 'none',
      );
    }).observe(grid, { attributeFilter: ['aria-activedescendant'] });
  }, HOST_ID);

  // The far end: rows were fetched with the columns near the start only.
  await page.keyboard.press('End');
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __named: string[] }).__named.at(-1)))
    .toMatch(/^c999 "\S+"$/);
  const named = await page.evaluate(() => (window as unknown as { __named: string[] }).__named);
  expect(named.filter((entry) => entry.includes('pending') || entry.endsWith('""'))).toEqual([]);
});

test('on a sorted table, a fast sideways fling ends with every cell in view right', async ({
  page,
}) => {
  await mountTable(page, { columns: 400, rows: 3000 });
  await page.evaluate(() => (window as unknown as TestWindow).__dt.actions.toggleSort('c000'));
  // Wait for the sorted rows. `c000` is 0 in rows 0, 1000 and 2000 only, so
  // those three come first, in whatever order the sort leaves the ties. Row
  // 0 alone cannot tell: the row query breaks ties by `__rowid__`, which
  // puts row 0 first again, and a wait for it to change passed only while
  // it was a placeholder, before the sorted rows landed.
  await expect
    .poll(() =>
      page.evaluate((hostId) => {
        const idAt = (index: number) =>
          document
            .querySelector(`#${hostId} .dt-row[data-row-index="${index}"]`)
            ?.getAttribute('data-row-id') ?? null;
        return [idAt(0), idAt(1), idAt(2)].sort();
      }, HOST_ID),
    )
    .toEqual(['0', '1000', '2000']);
  // Far past what the rows were fetched with, faster than a fetch: the
  // columns come by row id, without sorting the table again.
  const box = (await page.locator(`#${HOST_ID} .dt-body-scroll`).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + 100);
  for (let i = 0; i < 30; i++) {
    await page.mouse.wheel(1200, 0);
    await page.waitForTimeout(50);
  }
  await expect.poll(() => probe(page, 'wrongCellsInView'), { timeout: 10_000 }).toEqual([]);
});

test('a column in use stays mounted, cells and all, while the wheel takes it away', async ({
  page,
}) => {
  await mountTable(page);
  const header = (column: string) =>
    page.locator(`#${HOST_ID} .dt-col-header[data-column="${column}"]`);
  const expectHeld = async (column: string) => {
    expect((await probe(page, 'column', column))!.inView).toBe(false);
    const now = await mountedWithCells(page, column);
    expect(now.mounted).toBe(true);
    expect(now.rows).toBeGreaterThan(0);
    expect(now.rowsWithCell).toBe(now.rows);
  };

  // A resize drag, with the button held while the wheel scrolls. The column
  // is one in the middle of the view: the pointer has to stay over the grid.
  await wheelBy(page, 20_000);
  const resized = (await probe(page, 'inView'))[3]!;
  let box = (await header(resized).locator('.dt-col-resize-handle').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2, { steps: 2 });
  await wheelBy(page, 8_000, { over: 'pointer' });
  await expectHeld(resized);
  await page.mouse.up();
  await settle(page);
  expect((await mountedWithCells(page, resized)).mounted).toBe(false);

  // A drag-reorder, likewise.
  const dragged = (await probe(page, 'inView'))[3]!;
  box = (await header(dragged).locator('.dt-col-drag-handle').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 12, box.y + box.height / 2, { steps: 3 });
  await wheelBy(page, -8_000, { over: 'pointer' });
  await expectHeld(dragged);
  await page.mouse.up();
  await settle(page);
  // Dropped under the pointer, in view; held no longer once it scrolls away.
  await wheelBy(page, 10_000);
  expect((await mountedWithCells(page, dragged)).mounted).toBe(false);

  // An open filter panel, and a derived-column editor: held until they
  // close, and focus has left the button they give it back to.
  const added = await page.evaluate(() =>
    (window as unknown as TestWindow).__dt.actions.addDerivedColumn({
      kind: 'expression',
      name: 'd_sum',
      expression: 'c000 + c002',
    }),
  );
  expect(added.success).toBe(true);
  await settle(page);
  for (const [column, button, dx] of [
    ['c200', '.dt-col-filter-btn', 8_000],
    ['d_sum', '.dt-derived-icon-btn', -8_000],
  ] as const) {
    await wheelIntoView(page, column);
    await header(column).locator(button).click();
    await expect
      .poll(() =>
        page.evaluate(
          () => !!document.activeElement?.closest('.dt-filter-panel, .dt-derived-edit-panel'),
        ),
      )
      .toBe(true);
    await wheelBodyCorner(page, dx);
    await expectHeld(column);
    // Closing gives focus back to the button, and the column comes into view.
    await page.keyboard.press('Escape');
    await settle(page);
    expect(
      await page.evaluate(() =>
        document.activeElement?.closest('[data-column]')?.getAttribute('data-column'),
      ),
    ).toBe(column);
    // Out of controls mode: nothing is holding the column any more.
    await page.keyboard.press('Escape');
    await wheelBodyCorner(page, dx);
    expect((await mountedWithCells(page, column)).mounted, column).toBe(false);
  }

  // A panel switched to another column holds that one instead, and gives
  // focus back to the button that switched it.
  await wheelIntoView(page, 'c202');
  await header('c201').locator('.dt-col-filter-btn').click();
  await header('c202').locator('.dt-col-filter-btn').click();
  // The click leaves focus on c202's button, whose focus would hold the
  // column by itself; into the panel, so only the panel holds it.
  await page.locator(`#${HOST_ID} .dt-filter-panel-close`).focus();
  await wheelBodyCorner(page, 8_000);
  await expectHeld('c202');
  expect((await mountedWithCells(page, 'c201')).mounted).toBe(false);
  await page.keyboard.press('Escape');
  await settle(page);
  expect(
    await page.evaluate(() =>
      document.activeElement?.closest('[data-column]')?.getAttribute('data-column'),
    ),
  ).toBe('c202');
});

test('a hide, a show and a move at 1,000 columns keep every other header and the body, and fetch no rows', async ({
  page,
}) => {
  await mountTable(page, { columns: 1000, rows: 60 });
  await wheelBy(page, 30_000);
  /** Mark every header and the body now, and later name the headers left unmarked. */
  const mark = () =>
    page.evaluate((hostId) => {
      const w = window as unknown as TestWindow;
      for (const h of document.querySelectorAll(`#${hostId} .dt-col-header`)) {
        (h as unknown as { __kept?: boolean }).__kept = true;
      }
      (w.__dt.container.getTableBody() as unknown as { __kept?: boolean }).__kept = true;
    }, HOST_ID);
  const rebuilt = () =>
    page.evaluate((hostId) => {
      const w = window as unknown as TestWindow;
      return {
        headers: Array.from(document.querySelectorAll(`#${hostId} .dt-col-header`))
          .filter((h) => !(h as unknown as { __kept?: boolean }).__kept)
          .map((h) => h.getAttribute('data-column')),
        body: !(w.__dt.container.getTableBody() as unknown as { __kept?: boolean }).__kept,
      };
    }, HOST_ID);
  await mark();
  await probe(page, 'rowFetchWidths');
  const column = (await probe(page, 'inView'))[3]!;

  await page.evaluate((c) => (window as unknown as TestWindow).__dt.actions.hideColumn(c), column);
  await settle(page);
  expect(await rebuilt()).toEqual({ headers: [], body: false });
  expect(await probe(page, 'rowFetchWidths')).toEqual([]);
  expect(await probe(page, 'wrongCellsInView')).toEqual([]);

  await page.evaluate((c) => (window as unknown as TestWindow).__dt.actions.showColumn(c), column);
  await settle(page);
  expect(await rebuilt()).toEqual({ headers: [column], body: false });
  // The rows still hold its values from before the hide. (A column they lack
  // is read on its own, by row id: see `TableBody.fetchColumns.test.ts`.)
  expect(await probe(page, 'rowFetchWidths')).toEqual([]);
  expect(await probe(page, 'wrongCellsInView')).toEqual([]);

  await mark();
  await page.evaluate((c) => {
    const { actions, state } = (window as unknown as TestWindow).__dt;
    // Two places to the right.
    const at = state.visibleColumns.get().indexOf(c);
    const order = state.visibleColumns.get().filter((name) => name !== c);
    order.splice(at + 2, 0, c);
    actions.setColumnOrder(order);
  }, column);
  await settle(page);
  expect(await rebuilt()).toEqual({ headers: [], body: false });
  expect(await probe(page, 'rowFetchWidths')).toEqual([]);
  expect(await probe(page, 'wrongCellsInView')).toEqual([]);
  const misaligned = await probe(page, 'cellHeaderMisalignment');
  expect(misaligned.px, `cell of ${misaligned.column} under its header`).toBeLessThan(1);

  // Pinning slides the headers that move, but only those near the view: a
  // thousand transitions on headers nobody can see cost a layout read each.
  const slid = await page.evaluate(
    ({ hostId, c }) =>
      new Promise<number>((resolve) => {
        (window as unknown as TestWindow).__dt.actions.toggleColumnPin(c);
        requestAnimationFrame(() =>
          resolve(
            Array.from(document.querySelectorAll<HTMLElement>(`#${hostId} .dt-col-header`)).filter(
              (h) => h.style.transform !== '',
            ).length,
          ),
        );
      }),
    { hostId: HOST_ID, c: column },
  );
  expect(slid).toBeGreaterThan(0);
  expect(slid).toBeLessThanOrEqual((await probe(page, 'mounted')).length);
});

test('a column change after a scroll slides no header in from where it was at load', async ({
  page,
}) => {
  await mountTable(page, { columns: 300 });
  await wheelBy(page, 20_000);
  const column = (await probe(page, 'inView'))[3]!;
  const slid = await page.evaluate(
    ({ hostId, c }) =>
      new Promise<string[]>((resolve) => {
        (window as unknown as TestWindow).__dt.actions.hideColumn(c);
        requestAnimationFrame(() =>
          resolve(
            Array.from(document.querySelectorAll<HTMLElement>(`#${hostId} .dt-col-header`))
              .filter((h) => h.style.transform !== '')
              .map((h) => h.getAttribute('data-column')!),
          ),
        );
      }),
    { hostId: HOST_ID, c: column },
  );
  expect(slid).toEqual([]);
});

test('a column moved across the header holding focus leaves that header, and focus, in place', async ({
  page,
}) => {
  await mountTable(page, { columns: 40 });
  await page.locator(`#${HOST_ID} .dt-grid`).focus();
  await page.evaluate(() =>
    (window as unknown as TestWindow).__dt.actions.setFocusedCell({ row: -1, column: 'c05' }),
  );
  // F2: DOM focus on the header's first control.
  await page.keyboard.press('F2');
  const focused = await page.evaluate(() => {
    const active = document.activeElement!;
    (window as unknown as { __blurred?: boolean }).__blurred = false;
    active.addEventListener('blur', () => {
      (window as unknown as { __blurred?: boolean }).__blurred = true;
    });
    return {
      column: active.closest('[data-column]')?.getAttribute('data-column'),
      className: active.className,
    };
  });
  expect(focused.column).toBe('c05');

  // c02 moves from left of c05 to right of it.
  await page.evaluate(() => {
    const { actions, state } = (window as unknown as TestWindow).__dt;
    const order = state.visibleColumns.get().filter((c) => c !== 'c02');
    order.splice(order.indexOf('c05') + 1, 0, 'c02');
    actions.setColumnOrder(order);
  });
  await settle(page);
  expect((await probe(page, 'order')).slice(0, 7)).toEqual([
    'c00',
    'c01',
    'c03',
    'c04',
    'c05',
    'c02',
    'c06',
  ]);
  const after = await page.evaluate(() => ({
    column: document.activeElement?.closest('[data-column]')?.getAttribute('data-column'),
    className: document.activeElement?.className,
    blurred: (window as unknown as { __blurred?: boolean }).__blurred,
  }));
  expect(after).toEqual({ ...focused, blurred: false });
});

test('stats panels follow the mounted columns, and a hide, a show and a move rebuild no other chart or panel', async ({
  page,
}) => {
  await mountTable(page, { columns: 300, statsPanel: true, visualizations: true });
  const livePanels = () =>
    page.evaluate(() => {
      const live = new Map<string, number>();
      for (const { event, column } of (window as unknown as TestWindow).__dtTest.panelLog) {
        live.set(column, (live.get(column) ?? 0) + (event === 'construct' ? 1 : -1));
      }
      return [...live].filter(([, n]) => n > 0).map(([column]) => column);
    });
  const expectPanelsOnMounted = async () => {
    const mounted = new Set(await probe(page, 'mounted'));
    const live = await livePanels();
    expect(live.length).toBeGreaterThan(0);
    expect(live.filter((column) => !mounted.has(column))).toEqual([]);
  };
  await settle(page);
  await expectPanelsOnMounted();
  await wheelBy(page, 20_000);
  await settle(page);
  await expectPanelsOnMounted();

  // Count every query from here, and mark every chart canvas.
  await page.evaluate((hostId) => {
    const w = window as unknown as TestWindow & { __queries: number };
    w.__queries = 0;
    const query = w.__dt.bridge.query.bind(w.__dt.bridge);
    w.__dt.bridge.query = ((...args: unknown[]) => {
      w.__queries++;
      return (query as (...a: unknown[]) => unknown)(...args);
    }) as typeof w.__dt.bridge.query;
    for (const canvas of document.querySelectorAll(`#${hostId} .dt-col-viz canvas`)) {
      (canvas as unknown as { __kept?: boolean }).__kept = true;
    }
  }, HOST_ID);
  /**
   * Since the last call: the queries run, the columns whose chart is new, and
   * the columns in view that had a chart before and have another now.
   */
  const since = async (inViewBefore: string[]) => {
    const result = await page.evaluate(
      ({ hostId, inViewBefore }) => {
        const w = window as unknown as TestWindow & { __queries: number };
        const canvases = Array.from(document.querySelectorAll(`#${hostId} .dt-col-viz canvas`));
        const columnOf = (c: Element) => c.closest('[data-column]')!.getAttribute('data-column')!;
        const kept = (c: Element) => !!(c as unknown as { __kept?: boolean }).__kept;
        const created = canvases.filter((c) => !kept(c)).map(columnOf);
        const keptColumns = new Set(canvases.filter(kept).map(columnOf));
        const rebuilt = inViewBefore.filter((c) => created.includes(c) && !keptColumns.has(c));
        for (const canvas of canvases) (canvas as unknown as { __kept?: boolean }).__kept = true;
        const queries = w.__queries;
        w.__queries = 0;
        return { queries, created, rebuilt };
      },
      { hostId: HOST_ID, inViewBefore },
    );
    return result;
  };
  const constructedSince = async (mark: number) =>
    (await page.evaluate(() => (window as unknown as TestWindow).__dtTest.panelLog.slice()))
      .slice(mark)
      .filter((e) => e.event === 'construct')
      .map((e) => e.column);
  const logLength = () =>
    page.evaluate(() => (window as unknown as TestWindow).__dtTest.panelLog.length);

  // A numeric column in view, with a chart and a panel.
  let inView = await probe(page, 'inView');
  const column = inView.find((c) => Number(c.slice(1)) % 3 !== 1)!;

  // Hidden: every column shifts left one place past it, which brings one more
  // into reach, and only that one gets a chart.
  let mark = await logLength();
  await page.evaluate((c) => (window as unknown as TestWindow).__dt.actions.hideColumn(c), column);
  await settle(page);
  let change = await since(inView.filter((c) => c !== column));
  expect(change.rebuilt).toEqual([]);
  expect(change.created.length).toBeLessThanOrEqual(1);
  expect(change.queries).toBeLessThanOrEqual(2 * change.created.length);
  expect((await constructedSince(mark)).every((c) => !inView.includes(c))).toBe(true);

  // Shown: it gets a chart and a panel of its own, and nothing else is rebuilt.
  inView = await probe(page, 'inView');
  mark = await logLength();
  await page.evaluate((c) => (window as unknown as TestWindow).__dt.actions.showColumn(c), column);
  await settle(page);
  change = await since(inView);
  expect(change.rebuilt).toEqual([]);
  expect(change.created).toContain(column);
  expect(change.queries).toBeLessThanOrEqual(2 * change.created.length);
  expect(await constructedSince(mark)).toContain(column);

  // Moved two places: nothing comes into reach or leaves it.
  inView = await probe(page, 'inView');
  mark = await logLength();
  await page.evaluate((c) => {
    const { actions, state } = (window as unknown as TestWindow).__dt;
    const at = state.visibleColumns.get().indexOf(c);
    const order = state.visibleColumns.get().filter((name) => name !== c);
    order.splice(at + 2, 0, c);
    actions.setColumnOrder(order);
  }, column);
  await settle(page);
  expect(await since(inView)).toEqual({ queries: 0, created: [], rebuilt: [] });
  expect(await constructedSince(mark)).toEqual([]);
});

/** Show or hide the table's host, as a tab or an accordion does, and give it time to react. */
async function setHidden(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate(
    async ({ hostId, hidden }) => {
      document.getElementById(hostId)!.style.display = hidden ? 'none' : '';
      const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
      for (let i = 0; i < 3; i++) await frame();
    },
    { hostId: HOST_ID, hidden },
  );
}

test('hiding a table scrolled sideways and showing it again changes no column', async ({
  page,
}) => {
  await mountTable(page, { columns: 400, rows: 40, visualizations: true, statsPanel: true });
  await wheelIntoView(page, 'c200');
  await settle(page);
  const before = await probe(page, 'mounted');
  expect(before).toContain('c200');
  expect(before.length).toBeLessThan(40);
  await page.evaluate(() => {
    const w = window as unknown as TestWindow & { __windows: string[] };
    w.__windows = [];
    w.__dt.container
      .getColumnWindow()
      .mountedColumns.subscribe((columns) => w.__windows.push(columns.join(' ')));
    w.__dtTest.panelLog.length = 0;
  });

  await setHidden(page, true);
  expect(await probe(page, 'mounted')).toEqual(before);
  await setHidden(page, false);
  await settle(page);

  expect(await probe(page, 'mounted')).toEqual(before);
  const seen = await page.evaluate(() => {
    const w = window as unknown as TestWindow & { __windows: string[] };
    return { windows: w.__windows, panels: w.__dtTest.panelLog };
  });
  expect(seen).toEqual({ windows: [], panels: [] });
  const c200 = await mountedWithCells(page, 'c200');
  expect(c200.rows).toBeGreaterThan(0);
  expect(c200.rowsWithCell).toBe(c200.rows);
});

test('a table mounted hidden mounts a window of columns, and those in view once shown', async ({
  page,
}) => {
  await mountTable(page, { columns: 400, rows: 40, hidden: true });
  const hidden = await probe(page, 'mounted');
  expect(hidden[0]).toBe('c000');
  expect(hidden.length).toBeLessThan(40);

  await setHidden(page, false);
  await settle(page);
  // 1,200 px of 150 px columns are 8, and as many again past the edge.
  expect(await probe(page, 'mounted')).toHaveLength(16);
  const first = await mountedWithCells(page, 'c000');
  expect(first.rows).toBeGreaterThan(0);
  expect(first.rowsWithCell).toBe(first.rows);
});
