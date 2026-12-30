/**
 * @vitest-environment jsdom
 *
 * Ctrl/Cmd-click on a category chart, against real DuckDB. It adds the
 * clicked category to the column's filter or takes it off, whatever made the
 * filter and whether or not the chart has a segment for each of its values:
 * a value too rare to draw is folded into "Other", and resizing the column
 * folds and unfolds.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ColumnSchema, Filter } from '@/core/types';
import { filtersToWhereClause } from '@/filters/FilterSQL';
import { ValueCounts } from '@/visualizations/valuecounts/ValueCounts';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../../helpers/duckdbNode';
import { makeNodeBridge } from '../../helpers/nodeBridge';

/** At this width v020 and v015 are folded into "Other"; at `WIDE` every value is drawn. */
const NARROW = 150;
const WIDE = 600;

let harness: NodeDuckDBHarness;
let bridge: ReturnType<typeof makeNodeBridge>;

beforeAll(async () => {
  HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue(
    new Proxy({} as Record<string, unknown>, {
      get: (target, name: string) =>
        (target[name] ??=
          name === 'measureText' ? (text: string) => ({ width: text.length * 5 }) : () => {}),
    }),
  ) as never;
  window.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
  harness = await createNodeDuckDB();
  bridge = makeNodeBridge(harness.conn);
  // Each value is named after how many of the 1,000 rows hold it.
  await harness.conn.query(`
    CREATE TABLE vc_multi AS
    SELECT i::INTEGER AS id,
      CASE WHEN i < 500 THEN 'v500' WHEN i < 700 THEN 'v200' WHEN i < 800 THEN 'v100'
           WHEN i < 885 THEN 'v085' WHEN i < 910 THEN 'V025' WHEN i < 930 THEN 'v020'
           WHEN i < 945 THEN 'v015' END AS category,
      CASE WHEN i < 900 THEN i < 300 END AS flag,
      CASE WHEN i < 990 THEN 'id_' || i END AS code
    FROM range(1000) r(i)`);
}, 30_000);

afterAll(async () => {
  await harness?.cleanup();
});

const charts: ValueCounts[] = [];

afterEach(() => {
  for (const chart of charts.splice(0)) chart.destroy();
});

interface Segment {
  value: string;
  isOther: boolean;
  isNull: boolean;
}

interface Internals {
  dataPromise: Promise<void>;
  segmentPositions: { x: number; width: number }[];
  renderSegments: Segment[];
  selectedSegments: Set<number>;
  handleResize(): void;
}

const nameOf = (seg: Segment): string => (seg.isNull ? 'NULL' : seg.isOther ? 'Other' : seg.value);

/** A chart whose filters come back to it as the table sends them, on {@link Host.settle}. */
class Host {
  private readonly container = document.createElement('div');
  private readonly chart: ValueCounts;
  private readonly column: ColumnSchema;
  filter: Filter | undefined;
  /** Whether Escape would clear this chart's selection. */
  onEscapeStack = false;
  detail: string | null = null;
  private sent: Filter | undefined;

  private constructor(filter: Filter | undefined, width: number, column: string) {
    this.filter = this.sent = filter;
    this.column = {
      name: column,
      type: column === 'flag' ? 'boolean' : 'string',
      nullable: true,
      originalType: column === 'flag' ? 'BOOLEAN' : 'VARCHAR',
    };
    this.setWidth(width);
    this.chart = new ValueCounts(this.container, this.column, {
      tableName: 'vc_multi',
      bridge,
      filters: filter ? [filter] : [],
      onFilterChange: (next) => (this.filter = next ?? undefined),
      onSelectionChange: (_, has) => (this.onEscapeStack = has),
      onStatsChange: (html) => (this.detail = html),
      onError: (error) => {
        throw error;
      },
    });
    charts.push(this.chart);
  }

  static async open(filter?: Filter, width = NARROW, column = 'category'): Promise<Host> {
    const host = new Host(filter, width, column);
    await host.internals.dataPromise;
    return host;
  }

  private get internals(): Internals {
    return this.chart as unknown as Internals;
  }

  private setWidth(width: number): void {
    this.container.getBoundingClientRect = () => ({ width, height: 60 }) as DOMRect;
  }

  /** The filter the chart emitted last reaches it, and its refetch lands. */
  async settle(): Promise<void> {
    if (this.sent === this.filter) return;
    this.sent = this.filter;
    await this.chart.updateFilters(this.filter ? [this.filter] : []);
  }

  resize(width: number): void {
    this.setWidth(width);
    this.internals.handleResize();
  }

  segments(): string[] {
    return this.internals.renderSegments.map(nameOf);
  }

  selected(): string[] {
    const { selectedSegments, renderSegments } = this.internals;
    return [...selectedSegments].sort((a, b) => a - b).map((i) => nameOf(renderSegments[i]!));
  }

  click(segment: string, init: MouseEventInit = {}): void {
    const { segmentPositions, renderSegments } = this.internals;
    const position = segmentPositions[renderSegments.findIndex((s) => nameOf(s) === segment)]!;
    this.clickAt(position.x + position.width / 2, init);
  }

  clickAt(x: number, init: MouseEventInit = { metaKey: true }): void {
    // jsdom lays nothing out: `clientX` is the x on the canvas.
    this.container
      .querySelector('canvas')!
      .dispatchEvent(new MouseEvent('click', { clientX: x, clientY: 20, bubbles: true, ...init }));
  }

  async commandClick(segment: string): Promise<void> {
    // Not a double click on the segment clicked before.
    (this.chart as unknown as { lastClickTime: number }).lastClickTime = 0;
    this.click(segment, { metaKey: true });
    await this.settle();
  }

  async rows(): Promise<number> {
    const where = this.filter ? filtersToWhereClause([this.filter]) : 'TRUE';
    const [row] = await bridge.query<{ n: number }>(
      `SELECT COUNT(*) AS n FROM vc_multi WHERE ${where}`,
    );
    return Number(row!.n);
  }
}

const point = (value: string): Filter => ({ type: 'point', column: 'category', value });
const set = (...values: string[]): Filter => ({ type: 'set', column: 'category', values });

describe('Ctrl/Cmd-click after the column was resized', () => {
  it('starts from the selected NULLs, though widening moved their segment', async () => {
    const host = await Host.open();
    expect(host.segments()).toEqual(['v500', 'v200', 'v100', 'v085', 'V025', 'Other', 'NULL']);
    host.click('NULL');
    await host.settle();
    expect(host.filter).toEqual({ type: 'null', column: 'category' });

    host.resize(WIDE);
    expect(host.segments()).toEqual([
      ...['v500', 'v200', 'v100', 'v085', 'V025', 'v020', 'v015', 'NULL'],
    ]);
    expect(host.selected()).toEqual(['NULL']);
    await host.commandClick('v500');
    expect(host.filter).toEqual({ ...set('v500'), includeNull: true });
    expect(await host.rows()).toBe(555);
  });

  it('starts from the selected value, though narrowing folded it into "Other"', async () => {
    const host = await Host.open(point('v020'), WIDE);
    expect(host.selected()).toEqual(['v020']);
    host.resize(NARROW);
    expect(host.selected()).toEqual([]);
    await host.commandClick('v500');
    expect(host.filter).toEqual(set('v020', 'v500'));
    expect(await host.rows()).toBe(520);

    host.resize(WIDE);
    expect(host.selected()).toEqual(['v500', 'v020']);
  });

  it('follows a click whose filter has not come back yet', async () => {
    const host = await Host.open(undefined, WIDE);
    host.click('v020');
    host.resize(NARROW);
    expect(host.selected()).toEqual([]);
    host.resize(WIDE);
    expect(host.selected()).toEqual(['v020']);
  });
});

describe('Ctrl/Cmd-click on a filter the chart shows in part', () => {
  it('adds to and takes from a set that names a folded value', async () => {
    const given = Object.freeze(set('v500', 'v015'));
    const host = await Host.open(given);
    await host.commandClick('v200');
    expect(host.filter).toEqual(set('v500', 'v015', 'v200'));
    expect(await host.rows()).toBe(715);

    await host.commandClick('v500');
    expect(host.filter).toEqual(set('v015', 'v200'));
    await host.commandClick('v200');
    expect(host.filter).toEqual(point('v015'));
    expect(await host.rows()).toBe(15);
    // Nothing is underlined, so Escape has nothing here to clear, and the
    // line under the chart describes no selection.
    expect(host.selected()).toEqual([]);
    expect(host.onEscapeStack).toBe(false);
    expect(host.detail).toBeNull();
  });

  it('adds to a point on a folded value, and to the NULLs', async () => {
    const host = await Host.open(point('v015'));
    await host.commandClick('v200');
    expect(await host.rows()).toBe(215);
    await host.commandClick('NULL');
    expect(host.filter).toEqual({ ...set('v015', 'v200'), includeNull: true });
    expect(await host.rows()).toBe(270);
    await host.commandClick('NULL');
    expect(host.filter).toEqual(set('v015', 'v200'));

    const nulls = await Host.open({ type: 'point', column: 'category', value: null });
    await nulls.commandClick('v200');
    expect(nulls.filter).toEqual({ ...set('v200'), includeNull: true });
    await nulls.commandClick('v200');
    expect(nulls.filter).toEqual({ type: 'null', column: 'category' });
  });

  it('keeps an excluded value that is folded excluded', async () => {
    const without = (...values: string[]): Filter => ({
      type: 'not-set',
      column: 'category',
      values,
    });
    const host = await Host.open(without('v500', 'v020'));
    expect(await host.rows()).toBe(425);
    await host.commandClick('v500');
    expect(host.filter).toEqual(without('v020'));
    expect(await host.rows()).toBe(925);
    await host.commandClick('v200');
    expect(host.filter).toEqual(without('v020', 'v200'));
    await host.commandClick('NULL');
    expect(host.filter).toEqual({ ...without('v020', 'v200'), includeNull: true });
    expect(await host.rows()).toBe(780);
  });

  it('adds "Other" whole, and takes it off', async () => {
    const host = await Host.open(set('v500', 'v015'));
    await host.commandClick('Other');
    expect(await host.rows()).toBe(535);
    expect(host.selected()).toEqual(['v500', 'Other']);
    await host.commandClick('Other');
    expect(host.filter).toEqual(point('v500'));
  });

  it('keeps comparing as text when the filter does', async () => {
    const host = await Host.open({ ...set('v500', 'v015'), valueType: 'text' } as Filter);
    await host.commandClick('v200');
    expect(host.filter).toEqual({ ...set('v500', 'v015', 'v200'), valueType: 'text' });
    await host.commandClick('v500');
    await host.commandClick('v200');
    expect(host.filter).toEqual({ ...point('v015'), valueType: 'text' });
  });

  it('is a plain click on a pattern, which has no values to add to', async () => {
    const pattern: Filter = {
      type: 'pattern',
      column: 'category',
      pattern: 'V025',
      mode: 'contains',
    };
    const host = await Host.open(pattern);
    expect(host.selected()).toEqual(['V025']);
    await host.commandClick('v200');
    expect(host.filter).toEqual(point('v200'));

    const other = await Host.open(pattern);
    await other.commandClick('V025');
    expect(other.filter).toBeUndefined();
  });
});

describe('Ctrl/Cmd-click on segments the chart selected', () => {
  it('on the only one selected takes its filter off', async () => {
    const host = await Host.open();
    await host.commandClick('v200');
    expect(host.filter).toEqual(point('v200'));
    expect(host.onEscapeStack).toBe(true);
    await host.commandClick('v200');
    expect(host.filter).toBeUndefined();
    expect(host.onEscapeStack).toBe(false);
    expect(host.selected()).toEqual([]);
    expect(await host.rows()).toBe(1000);
  });

  it('takes the NULLs of a column of distinct values off again', async () => {
    // Such a chart shows no selection: the filter alone says what is on.
    const host = await Host.open(undefined, NARROW, 'code');
    host.clickAt(NARROW - 6);
    await host.settle();
    expect(host.filter).toEqual({ type: 'null', column: 'code' });
    expect(host.selected()).toEqual([]);
    host.clickAt(NARROW - 6);
    await host.settle();
    expect(host.filter).toBeUndefined();
  });

  it('counts each click made before the filters come back', async () => {
    const host = await Host.open();
    for (const segment of ['v500', 'v200', 'NULL', 'v200']) host.click(segment, { ctrlKey: true });
    expect(host.filter).toEqual({ ...set('v500'), includeNull: true });
    expect(host.selected()).toEqual(['v500', 'NULL']);
    expect(host.detail).toContain('555');
    await host.settle();
    expect(host.selected()).toEqual(['v500', 'NULL']);
    expect(await host.rows()).toBe(555);
  });

  it('after the filter was changed elsewhere, starts from the new one', async () => {
    const host = await Host.open();
    await host.commandClick('v500');
    host.filter = point('v015');
    await host.settle();
    await host.commandClick('v200');
    expect(host.filter).toEqual(set('v015', 'v200'));
    host.filter = undefined;
    await host.settle();
    await host.commandClick('v100');
    expect(host.filter).toEqual(point('v100'));
  });

  it('builds up a boolean filter given as a boolean', async () => {
    const host = await Host.open(
      { type: 'point', column: 'flag', value: true } as Filter,
      NARROW,
      'flag',
    );
    expect(await host.rows()).toBe(300);
    await host.commandClick('false');
    expect(await host.rows()).toBe(900);
    await host.commandClick('true');
    expect(await host.rows()).toBe(600);
  });
});

describe('folding', () => {
  it('goes on when the smallest category is an empty string', async () => {
    await harness.conn.query(`
      CREATE OR REPLACE TABLE vc_multi_empty AS
      SELECT i AS id, CASE WHEN i < 900 THEN 'main' WHEN i < 901 THEN ''
                           ELSE 'rare_' || (i % 8) END AS category
      FROM range(1000) r(i)`);
    const container = document.createElement('div');
    container.getBoundingClientRect = () => ({ width: NARROW, height: 60 }) as DOMRect;
    const chart = new ValueCounts(
      container,
      { name: 'category', type: 'string', nullable: true, originalType: 'VARCHAR' },
      { tableName: 'vc_multi_empty', bridge, filters: [] },
    );
    charts.push(chart);
    const internals = chart as unknown as Internals;
    await internals.dataPromise;
    expect(internals.renderSegments.map(nameOf)).toEqual(['main', 'Other']);
  });
});
