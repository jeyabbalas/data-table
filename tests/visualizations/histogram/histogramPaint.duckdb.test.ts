/**
 * @vitest-environment jsdom
 *
 * What a histogram paints: how high each bar is, which of them stand out and
 * which fade, the line under a selection and the labels of the axis.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { FONTS } from '@/visualizations/histogram/SharedHistogramBase';
import { ChartInTable, ON_LABELS } from '../../helpers/chartInTable';
import { boxes, painted, paintCanvases, texts } from '../../helpers/paintedCanvas';

beforeAll(() => paintCanvases());

let table: ChartInTable;
afterEach(() => table.destroy());

/** 800 rows of 1, 400 of 2, one of 3 and 299 without a value. */
const RATINGS = 'CASE WHEN i < 800 THEN 1 WHEN i < 1200 THEN 2 WHEN i < 1201 THEN 3 END';

describe('the bars of a histogram', () => {
  it('are as high as their rows, and 2 px when those are few', async () => {
    table = await ChartInTable.draw(RATINGS);
    expect(boxes()).toEqual([
      'blue 4–68, 35 high',
      'blue 78–142, 18 high',
      'blue 152–216, 2 high',
      'amber 220–236, 13 high',
    ]);
    // Round at the top, except the one too low for it.
    expect(painted.boxes.map((box) => box.round)).toEqual([2, 2, 0, 2]);
    expect(new Set(painted.boxes.map((box) => box.y + box.height))).toEqual(new Set([38]));
    expect(texts()).toEqual(['dark gray 1 from 4', 'dark gray 3 to 216', 'amber ∅ at 228']);
    for (const text of painted.texts) expect(text).toMatchObject({ y: 57, font: FONTS.axis });
  });

  it('fade but for the one under the pointer', async () => {
    table = await ChartInTable.draw(RATINGS);
    table.move(table.x(1));
    expect(boxes().map((box) => box.split(' ')[0])).toEqual(['pale', 'dark', 'pale', 'pale']);
    table.move(table.x('nulls'));
    expect(boxes().map((box) => box.split(' ')[0])).toEqual(['pale', 'pale', 'pale', 'dark']);
    table.move(table.x(1), ON_LABELS);
    expect(boxes()).toContain('blue 78–142, 18 high');
    table.move(table.x(1));
    table.leave();
    expect(boxes()).toContain('blue 78–142, 18 high');
    expect(table.detail).toBeNull();
  });

  it('show by the cursor what a press on them does', async () => {
    table = await ChartInTable.draw(RATINGS);
    table.move(table.x(0));
    expect(table.cursor).toBe('pointer');
    table.move(table.x(0), ON_LABELS);
    expect(table.cursor).toBe('default');
    table.press(table.x(0));
    expect(table.cursor).toBe('crosshair');
    table.release(table.x(0));
    await table.settle();
    table.move(table.x(0));
    expect(table.cursor).toBe('grab');
    table.press(table.x(0));
    expect(table.cursor).toBe('grabbing');
    table.release(table.x(0));
    expect(table.cursor).toBe('grab');
    table.move(table.x(1));
    expect(table.cursor).toBe('pointer');
    table.leave();
    expect(table.cursor).toBe('default');
  });

  it('tell how many of their rows pass the filters, once there are any', async () => {
    table = await ChartInTable.draw(RATINGS);
    table.move(table.x(0));
    expect(table.detail).toBe('Bin: 1 | 800 rows (53.3%)');
    table.setOther(3);
    await table.settle();
    expect(table.detail).toBe('Bin: 1 | 800 rows (53.3%) · 344 match');
  });

  it('fade but for the selected ones, which have a line under them', async () => {
    table = await ChartInTable.draw(RATINGS);
    table.drag(0, 1);
    expect(boxes()).toEqual([
      'dark blue 4–68, 35 high',
      'dark blue 78–142, 18 high',
      'pale blue 152–216, 2 high',
      'pale amber 220–236, 13 high',
      'dark blue 4–68, 2 high',
      'dark blue 78–142, 2 high',
      'brush 4–142, 35 high',
    ]);
    expect(painted.frames).toHaveLength(1);

    table.click('nulls');
    table.move(-5);
    expect(boxes()).toEqual([
      'pale blue 4–68, 35 high',
      'pale blue 78–142, 18 high',
      'pale blue 152–216, 2 high',
      'dark amber 220–236, 13 high',
      'dark amber 220–236, 2 high',
    ]);
    expect(painted.frames).toEqual([]);
  });

  it('show the one day a filter is on', async () => {
    table = await ChartInTable.draw(`DATE '2024-01-01' + (i % 3)::INTEGER`);
    table.setOwn({ type: 'point', column: 'v', value: '2024-01-02' });
    await table.settle();
    expect(boxes()).toEqual([
      'faint blue 4–74, 35 high',
      'faint blue 85–155, 35 high',
      'dark blue 85–155, 35 high',
      'faint blue 166–236, 35 high',
      'dark blue 85–155, 2 high',
    ]);
  });

  it('keep their height under a filter, filled as far as their rows pass', async () => {
    table = await ChartInTable.draw(RATINGS);
    table.setOther(3);
    await table.settle();
    // Three sevenths of the rows; the only row of 3 is not among them.
    expect(boxes()).toEqual([
      'faint blue 4–68, 35 high',
      'blue 4–68, 15 high',
      'faint blue 78–142, 18 high',
      'blue 78–142, 8 high',
      'faint blue 152–216, 2 high',
      'faint amber 220–236, 13 high',
      'amber 220–236, 6 high',
    ]);
  });

  it('follow the pointer between two bars while a brush is drawn', async () => {
    table = await ChartInTable.draw(RATINGS);
    table.press(table.x(0));
    table.move(table.x(0) + 50);
    expect(boxes()).toContain('brush 36–86, 35 high');
    table.move(table.x(0) - 20);
    expect(boxes()).toContain('brush 16–36, 35 high');
    table.release(table.x(0) - 20);
    // Slid by less than a bar, and then held at the last.
    table.press(table.x(0));
    table.move(table.x(0) + 10);
    expect(boxes()).toContain('brush 14–78, 35 high');
    table.move(table.x(2) + 20);
    expect(boxes()).toContain('brush 152–216, 35 high');
    table.move(-30);
    expect(boxes()).toContain('brush 4–68, 35 high');
  });
});

describe('a histogram of one value, of none, and of nulls alone', () => {
  it('one: a bar in the middle, named under it', async () => {
    table = await ChartInTable.draw('7');
    expect(boxes()).toEqual(['blue 90–150, 35 high']);
    expect(texts()).toEqual(['dark gray 7 at 120']);
    await table.destroy();
    // At most two fifths of a narrow column.
    table = await ChartInTable.draw('7', { width: 108 });
    expect(boxes()).toEqual(['blue 34–74, 35 high']);
  });

  it('none: says so', async () => {
    table = await ChartInTable.draw('7', { where: 'FALSE' });
    expect(boxes()).toEqual([]);
    expect(texts()).toEqual(['dark gray No data at 120']);
    expect(painted.texts[0]).toMatchObject({ y: 30, font: FONTS.axis });
  });

  it('nulls alone: one bar over the whole width, that makes a filter on them', async () => {
    table = await ChartInTable.draw('NULL::INTEGER');
    expect(boxes()).toEqual(['amber 4–236, 35 high']);
    table.move(50);
    expect(boxes()).toEqual(['dark amber 4–236, 35 high']);
    expect(table.detail).toMatch(/^Bin: null \| 1,500 rows \(100\.0%\)/i);
    table.move(50, ON_LABELS);
    expect(boxes()).toEqual(['amber 4–236, 35 high']);
    expect(table.detail).toBeNull();
    table.press(50, ON_LABELS);
    table.release(50, ON_LABELS);
    expect(table.own).toBeNull();
    table.press(50);
    table.release(50);
    expect(table.own).toEqual({ type: 'null', column: 'v' });
  });
});

describe('the labels of the axis', () => {
  const ends = (least: number, greatest: number): string =>
    `CASE WHEN i % 2 = 0 THEN ${least} ELSE ${greatest} END::DOUBLE`;

  it('stand at either end, whole where they fit', async () => {
    table = await ChartInTable.draw(ends(-5.25, 123456.75), { width: 90 });
    expect(texts()).toEqual(['dark gray -5.25 from 4', 'dark gray 123,456.75 to 86']);
  });

  it('are cut where they do not, a short one last', async () => {
    table = await ChartInTable.draw(ends(5, 123456.75), { width: 60 });
    expect(texts()).toEqual(['dark gray 5 from 4', 'dark gray 123,456… to 56']);
    await table.destroy();
    table = await ChartInTable.draw(ends(-123456.75, 5), { width: 60 });
    expect(texts()).toEqual(['dark gray -123,45… from 4', 'dark gray 5 to 56']);
    await table.destroy();
    table = await ChartInTable.draw(ends(-123456.75, 123456.75), { width: 90 });
    expect(texts()).toEqual(['dark gray -123,4… from 4', 'dark gray 123,45… to 86']);
  });
});
