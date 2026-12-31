/**
 * The filter panel over a filter in force, in real Chromium: the words the
 * browser has for a box left empty or filled in half, which jsdom does not
 * give, and the text its own date and number inputs take.
 */

import { expect, test, type Page } from '@playwright/test';

import type { Filter } from '../../src/index';
import { mountSqlTable, NESTED_HOST_ID, type NestedWindow } from './helpers/nested';

const ROWS = 400;
const SELECT = `
  CAST(i AS INTEGER) AS n,
  CAST(1790000000000000000 + i * 7 AS BIGINT) AS big,
  ['Paris', 'Lima', 'Oslo', 'Rome'][i % 4 + 1] AS city,
  CAST(DATE '2024-01-01' + CAST(i AS INTEGER) AS DATE) AS day,
  TIMESTAMP '2024-01-01 00:00:00' + to_hours(CAST(i AS BIGINT)) AS ts`;

const panel = (page: Page) => page.locator(`#${NESTED_HOST_ID} .dt-filter-panel`);
const boxes = (page: Page) => panel(page).locator('.dt-filter-field-controls input:visible');
const apply = (page: Page) => panel(page).locator('.dt-filter-field-apply').click();
const message = (page: Page, box: number) =>
  boxes(page)
    .nth(box)
    .evaluate((input: HTMLInputElement) => input.validationMessage);

const openPanel = (page: Page, column: string) =>
  page
    .locator(`#${NESTED_HOST_ID} .dt-col-header[data-column="${column}"] .dt-col-filter-btn`)
    .click();

const filters = (page: Page) =>
  page.evaluate(() => (window as unknown as NestedWindow).__dt.state.filters.get());

/** Set the only filter from code, as a chart, a preset or an undo does. */
const setFilter = (page: Page, filter: Filter) =>
  page.evaluate((f) => {
    const { actions } = (window as unknown as NestedWindow).__dt;
    actions.clearFilters();
    actions.addFilter(f);
  }, filter);

/** The rows the grid counts once the filters have run. */
const expectRows = (page: Page, count: number) =>
  expect
    .poll(() =>
      page.evaluate(() => (window as unknown as NestedWindow).__dt.state.filteredRows.get()),
    )
    .toBe(count);

test('an incomplete box keeps the filter in force, and the browser says what is wrong', async ({
  page,
}) => {
  await mountSqlTable(page, { select: SELECT, rows: ROWS });
  const range: Filter = { type: 'range', column: 'n', min: 10, max: 20, maxInclusive: true };
  await setFilter(page, range);
  await expectRows(page, 11);

  // "Between" with its second box empty.
  await openPanel(page, 'n');
  await boxes(page).nth(1).fill('');
  await apply(page);
  // Firefox asks for a number here, as it does for half of one.
  expect(await message(page, 1)).toMatch(/fill out|enter a number/i);
  await expect(boxes(page).nth(1)).toBeFocused();
  expect(await filters(page)).toEqual([range]);

  // Half a number: the box has no value, but it is not empty.
  await page.keyboard.type('1e');
  expect(await message(page, 1)).not.toMatch(/fill out/i);
  await page.keyboard.press('Enter');
  expect(await message(page, 1)).toMatch(/enter a number/i);
  expect(await filters(page)).toEqual([range]);

  // Finished, it applies.
  await page.keyboard.type('2');
  expect(await message(page, 1)).toBe('');
  await page.keyboard.press('Enter');
  expect(await filters(page)).toEqual([{ ...range, max: 100 }]);
  await expectRows(page, 91);

  // Both boxes empty: no filter is asked for.
  await boxes(page).nth(0).fill('');
  await boxes(page).nth(1).fill('');
  await apply(page);
  expect(await filters(page)).toEqual([]);
  await expectRows(page, ROWS);
  await page.keyboard.press('Escape');

  // Half a date.
  const days: Filter = { type: 'range', column: 'day', min: '2024-02-01', max: Infinity };
  await setFilter(page, days);
  await openPanel(page, 'day');
  await expect(boxes(page)).toHaveCount(1);
  await boxes(page).first().focus();
  await page.keyboard.press('Backspace');
  await page.keyboard.press('Enter');
  expect(await message(page, 0)).toMatch(/valid (value|date)/i);
  expect(await filters(page)).toEqual([days]);
  await page.keyboard.press('Escape');

  // A regular expression that does not read as one: DuckDB says so.
  const paris: Filter = { type: 'pattern', column: 'city', pattern: 'Par', mode: 'contains' };
  await setFilter(page, paris);
  await openPanel(page, 'city');
  await panel(page).locator('select').selectOption('regex');
  await boxes(page).first().fill('Par(');
  await apply(page);
  await expect.poll(() => message(page, 0)).toBe('Invalid regular expression: missing ): Par(');
  await expect(boxes(page).first()).toBeFocused();
  expect(await filters(page)).toEqual([paris]);
  // Inline flags are DuckDB's, not JavaScript's.
  await boxes(page).first().fill('(?i)par|os');
  expect(await message(page, 0)).toBe('');
  await apply(page);
  await expectRows(page, ROWS / 2);
});

test('the panel shows filters made elsewhere, and applies the digits of a long id', async ({
  page,
  browserName,
}) => {
  await mountSqlTable(page, { select: SELECT, rows: ROWS });

  // As a brush on the chart of a date and of a timestamp column makes them.
  const brush = { type: 'range', min: '2024-01-05T00:00:00.000Z', max: '2024-01-10T00:00:00.000Z' };
  for (const [column, shown] of [
    ['day', ['2024-01-05', '2024-01-10']],
    ['ts', ['2024-01-05T00:00', '2024-01-10T00:00']],
  ] as const) {
    const filter = { ...brush, column } as Filter;
    await setFilter(page, filter);
    await openPanel(page, column);
    expect(
      await boxes(page).evaluateAll((all: HTMLInputElement[]) => all.map((i) => i.value)),
    ).toEqual(shown);
    await apply(page);
    expect(await filters(page)).toEqual([filter]);
    await page.keyboard.press('Escape');
  }

  // Half a date typed, then the filter replaced from elsewhere: it is gone.
  await openPanel(page, 'day');
  await boxes(page).first().focus();
  await page.keyboard.type('02');
  await setFilter(page, { type: 'set', column: 'day', values: ['2024-01-05', '2024-01-06'] });
  await expect(panel(page).locator('.dt-filter-field-note')).toHaveText(
    'in {2024-01-05, 2024-01-06}',
  );
  await expect(panel(page).locator('select')).toHaveAccessibleDescription(
    'in {2024-01-05, 2024-01-06}',
  );
  expect(
    await boxes(page)
      .first()
      .evaluate((input: HTMLInputElement) => [input.value, input.validity.badInput]),
    // WebKit keeps half a date when the box is emptied from code.
  ).toEqual(['', browserName === 'webkit']);
  await expectRows(page, 2);
  await page.keyboard.press('Escape');

  // An id no JavaScript number holds: its own row, and no other.
  await setFilter(page, { type: 'null', column: 'city' });
  await openPanel(page, 'big');
  await panel(page).locator('select').selectOption('eq');
  await boxes(page).first().fill('1790000000000000357');
  await page.keyboard.press('Enter');
  expect((await filters(page)).at(-1)).toEqual({
    type: 'point',
    column: 'big',
    value: '1790000000000000357',
  });
  await page.keyboard.press('Escape');
  await page.evaluate(() => (window as unknown as NestedWindow).__dt.actions.removeFilter('city'));
  await expectRows(page, 1);
  await expect(page.locator(`#${NESTED_HOST_ID} .dt-body .dt-row[data-row-id="51"]`)).toBeVisible();
});
