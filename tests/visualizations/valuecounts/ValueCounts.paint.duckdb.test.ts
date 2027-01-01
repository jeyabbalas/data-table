/**
 * @vitest-environment jsdom
 *
 * What the category chart paints and what a click on it does: the width of
 * each segment, which of them stand out and which fade, their labels, and
 * the line under a selection.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { ChartInTable, ON_LABELS } from '../../helpers/chartInTable';
import { boxes, painted, paintCanvases, texts } from '../../helpers/paintedCanvas';

beforeAll(() => paintCanvases());

let table: ChartInTable;
afterEach(() => table.destroy());

/** 750 rows of Paris, 450 of Oslo, 150 over 30 rare towns and 150 without one. */
const TOWNS = `CASE WHEN i < 750 THEN 'Paris' WHEN i < 1200 THEN 'Oslo'
  WHEN i < 1350 THEN 'rare ' || (i % 30) END`;
const [PARIS, OSLO, OTHER, NULLS] = [0, 1, 2, 3];
const colors = (): string[] => boxes().map((box) => box.split(/ \d/)[0]!);

describe('the segments of a category chart', () => {
  it('are as wide as their rows, each with its name where it fits', async () => {
    table = await ChartInTable.draw(TOWNS);
    // 232 px less the three lines between the four of them.
    expect(boxes()).toEqual([
      'blue 4–119, 35 high',
      'blue 120–188, 35 high',
      'gray 189–212, 35 high',
      'amber 213–236, 35 high',
    ]);
    // Only the outer corners are round.
    expect(painted.boxes.map((box) => box.round)).toEqual([2, 0, 0, 2]);
    expect(painted.lines.map(Math.round)).toEqual([119, 189, 213]);
    expect(texts()).toEqual([
      'white Paris at 61',
      'white Oslo at 154',
      'white O… at 201',
      'black ∅ at 225',
    ]);
  });

  it('fade but for the one under the pointer, and tell its rows', async () => {
    table = await ChartInTable.draw(TOWNS);
    table.move(table.x(OSLO));
    expect(colors()).toEqual(['pale blue', 'dark blue', 'pale gray', 'pale amber']);
    expect(table.detail).toBe('Category: Oslo | 450 rows (30.0%)');
    table.move(table.x(OTHER));
    expect(colors()).toEqual(['pale blue', 'pale blue', 'dark gray', 'pale amber']);
    expect(table.detail).toBe('Category: Other (30 values) | 150 rows (10.0%)');
    table.move(table.x(NULLS));
    expect(colors()).toEqual(['pale blue', 'pale blue', 'pale gray', 'dark amber']);
    expect(table.cursor).toBe('pointer');
    table.move(table.x(NULLS), ON_LABELS);
    expect(colors()).toEqual(['blue', 'blue', 'gray', 'amber']);
    expect(table.detail).toBeNull();
    expect(table.cursor).toBe('default');
    table.move(table.x(NULLS));
    table.leave();
    expect(colors()).toEqual(['blue', 'blue', 'gray', 'amber']);
    expect(table.cursor).toBe('default');
  });

  it('have a line under them while they are selected', async () => {
    table = await ChartInTable.draw(TOWNS);
    table.click(OSLO);
    expect(boxes()).toEqual([
      'pale blue 4–119, 35 high',
      'dark blue 120–188, 35 high',
      'pale gray 189–212, 35 high',
      'pale amber 213–236, 35 high',
      'dark blue 120–188, 2 high',
    ]);
    await table.settle();
    table.click(NULLS, 1000, true);
    await table.settle();
    // Filled as far as their rows pass: all, or none.
    expect(boxes()).toEqual([
      'faint blue 4–119, 35 high',
      'faint blue 120–188, 35 high',
      'dark blue 120–188, 35 high',
      'faint gray 189–212, 35 high',
      'faint amber 213–236, 35 high',
      'dark amber 213–236, 35 high',
      'dark blue 120–188, 2 high',
      'dark amber 213–236, 2 high',
    ]);
    table.click(OTHER);
    await table.settle();
    expect(boxes().slice(2)).toEqual([
      'faint gray 189–212, 35 high',
      'dark gray 189–212, 35 high',
      'faint amber 213–236, 35 high',
      'dark blue 189–212, 2 high',
    ]);
  });

  it('keep 3 px when they are rarer than that, which the others make room for', async () => {
    table = await ChartInTable.draw(
      `CASE WHEN i < 1000 THEN 'Paris' WHEN i < 1495 THEN 'Oslo' END`,
    );
    expect(boxes()).toEqual([
      'blue 4–156, 35 high',
      'blue 157–232, 35 high',
      'amber 233–236, 35 high',
    ]);
  });

  it('keep those 3 px between the others too', async () => {
    table = await ChartInTable.draw(
      `CASE WHEN i < 900 THEN 'Paris' WHEN i < 1400 THEN 'Oslo' WHEN i < 1402 THEN 'rare ' || i END`,
    );
    expect(boxes()).toEqual([
      'blue 4–140, 35 high',
      'blue 141–216, 35 high',
      'gray 217–220, 35 high',
      'amber 221–236, 35 high',
    ]);
  });

  it('of a column of booleans are its two values, and the nulls', async () => {
    table = await ChartInTable.draw('CASE WHEN i < 900 THEN TRUE WHEN i < 1400 THEN FALSE END');
    expect(table.stats).toMatchObject({ trueCount: 900, nonNullCount: 1400 });
    expect(texts().map((text) => text.split(' ')[1])).toEqual(['true', 'false', '∅']);
    await table.destroy();
    table = await ChartInTable.draw('FALSE');
    expect(table.stats).toMatchObject({ trueCount: 0 });
  });

  it('are one gray bar when no two values are alike', async () => {
    table = await ChartInTable.draw(`'id ' || i`, { nulls: true });
    expect(boxes()).toEqual(['gray 4–212, 35 high', 'amber 213–236, 35 high']);
    expect(texts()[0]).toBe('white All unique (1,350) at 108');
    // No value to filter on.
    table.click(0);
    expect(table.own).toBeNull();
    table.setOther(3);
    await table.settle();
    expect(boxes().map((box) => box.replace(/,.*/, ''))).toEqual([
      'faint gray 4–212',
      expect.stringMatching(/^gray 4–9\d$/),
      'faint amber 213–236',
      expect.stringMatching(/^amber 213–22\d$/),
    ]);
  });

  it('are none when there are no rows, which it says', async () => {
    table = await ChartInTable.draw(TOWNS, { where: 'FALSE' });
    expect(boxes()).toEqual([]);
    expect(texts()).toEqual(['dark gray No data at 120']);
  });
});

describe('a click on a category chart', () => {
  it('selects, moves the selection in one change, and takes it off', async () => {
    table = await ChartInTable.draw(TOWNS);
    table.click(PARIS);
    await table.settle();
    table.click(OSLO);
    await table.settle();
    expect(table.changes).toEqual([
      { type: 'point', column: 'v', value: 'Paris' },
      { type: 'point', column: 'v', value: 'Oslo' },
    ]);
    table.click(OSLO);
    expect(table.own).toBeNull();
    expect(table.told).toEqual(['selection', 'selection', 'no selection']);
    await table.settle();
    table.move(-5);
    expect(colors()).toEqual(['blue', 'blue', 'gray', 'amber']);
  });

  it('beside the segments takes the selection off, and does nothing without one', async () => {
    table = await ChartInTable.draw(TOWNS);
    for (const [x, y] of [
      [1, 20],
      [table.x(OSLO), ON_LABELS],
    ] as const) {
      table.press(x, y);
      table.release(x, y);
      expect(table.changes).toEqual([]);
    }
    table.click(PARIS);
    await table.settle();
    table.press(1);
    table.release(1);
    expect(table.own).toBeNull();
  });

  it('with Ctrl adds a segment, and a quick second one clears them all', async () => {
    table = await ChartInTable.draw(TOWNS);
    table.click(PARIS);
    await table.settle();
    table.click(OSLO, 1000, true);
    await table.settle();
    expect(table.own).toEqual({ type: 'set', column: 'v', values: ['Paris', 'Oslo'] });
    expect(table.detail).toContain('1,200 rows (80.0%)');
    // As long after the first as two clicks are apart, it takes one off.
    table.click(OSLO, 300, true);
    await table.settle();
    expect(table.own).toEqual({ type: 'point', column: 'v', value: 'Paris' });
    table.click(OSLO, 1000, true);
    await table.settle();
    table.click(OSLO, 299, true);
    expect(table.own).toBeNull();
  });
});
