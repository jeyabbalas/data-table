/**
 * @vitest-environment jsdom
 *
 * What the numeric, date, time and interval charts have in common when they
 * fetch their bars: which fetches are made, which result counts when several
 * overlap, and what is drawn and reported of it. Every rule is run on each of
 * the four, over real DuckDB-WASM.
 */
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type { ColumnSchema, Filter } from '@/core/types';
import { mapDuckDBType } from '@/data/SchemaDetector';
import type { ColumnStatsData } from '@/statistics/ColumnStatsTypes';
import type { VisualizationOptions } from '@/visualizations/BaseVisualization';
import { DateHistogram } from '@/visualizations/histogram/DateHistogram';
import { Histogram } from '@/visualizations/histogram/Histogram';
import { IntervalHistogram } from '@/visualizations/histogram/IntervalHistogram';
import { TimeHistogram } from '@/visualizations/histogram/TimeHistogram';

import { bridge, harness } from '../../helpers/everyBar';

/** A chart of each kind, and the value of its column in row `i`. */
const CHARTS = {
  number: { Chart: Histogram, value: 'i::INTEGER' },
  date: { Chart: DateHistogram, value: `DATE '2024-01-01' + (i // 20)::INTEGER` },
  time: { Chart: TimeHistogram, value: `TIME '08:00:00' + to_minutes(i * 3)` },
  interval: { Chart: IntervalHistogram, value: 'to_hours(i)' },
} as const;
const KINDS = Object.keys(CHARTS) as (keyof typeof CHARTS)[];

/** Filters on another column. A tenth of the 200 rows, and of those kept, has no value. */
const FIRST_50: Filter = { type: 'range', column: 'id', min: 0, max: 50 };
const FIRST_120: Filter = { type: 'range', column: 'id', min: 0, max: 120 };

/** The bridge to DuckDB, which notes its queries, and holds or fails them when told to. */
class NotedBridge {
  readonly sent: string[] = [];
  /** Another one says that the app changed a table. */
  dataVersion = 1;
  /** Fail the queries sent from now on. */
  fails = false;
  private held: Promise<void> | undefined;

  async query(...args: Parameters<typeof bridge.query>): Promise<unknown> {
    const { held, fails } = this;
    this.sent.push(args[0]);
    await held;
    if (fails) throw new Error('out of memory');
    return bridge.query(...args);
  }

  /** Hold the queries sent until `goOn()`, for as long as the function returned is not called. */
  hold(): () => void {
    let release!: () => void;
    this.held = new Promise((resolve) => {
      release = resolve;
    });
    return release;
  }

  /** Hold none of the queries sent from now on. */
  goOn(): void {
    this.held = undefined;
  }

  /** How often the whole column's range was asked for: once in each unfiltered fetch. */
  get unfiltered(): number {
    return this.sent.filter((sql) => sql.includes('null_count') && !sql.includes('"id"')).length;
  }
}

/** What a chart keeps to itself, and the tests read. */
interface Inside {
  data: { bins: { count: number }[]; nullCount: number; total: number } | null;
  backgroundData: { bins: { count: number }[]; total: number } | null;
  brushState: { committed: boolean; startBinIndex: number; endBinIndex: number };
  selectedBin: number | null;
  selectedNull: boolean;
}

/** A chart, and what it reported. */
class Charted {
  readonly bridge = new NotedBridge();
  readonly errors: unknown[] = [];
  stats: ColumnStatsData | null = null;
  readonly chart: Histogram & Inside;

  constructor(
    kind: keyof typeof CHARTS,
    column: ColumnSchema,
    filters: Filter[],
    setUp?: (bridge: NotedBridge) => void,
    maxBins?: number,
  ) {
    setUp?.(this.bridge);
    this.chart = new CHARTS[kind].Chart(document.createElement('div'), column, {
      tableName: 't',
      bridge: this.bridge as unknown as VisualizationOptions['bridge'],
      filters,
      ...(maxBins !== undefined && { maxBins }),
      onDefaultStatsChange: (stats) => {
        this.stats = stats;
      },
      onError: ({ code, message }, context) => this.errors.push([code, message, context]),
    }) as unknown as Histogram & Inside;
  }

  /** The values in the bars of the rows that pass, or null without bars. */
  get values(): number | null {
    return total(this.chart.data);
  }

  /** The values in the bars behind them, or null without bars. */
  get behind(): number | null {
    return total(this.chart.backgroundData);
  }

  /** What shows the column's own filter: one of these, or nothing. */
  get shown(): { brush?: [first: number, last: number]; bar?: number; nulls?: true } {
    const { brushState, selectedBin, selectedNull } = this.chart;
    return {
      ...(brushState.committed && { brush: [brushState.startBinIndex, brushState.endBinIndex] }),
      ...(selectedBin !== null && { bar: selectedBin }),
      ...(selectedNull && { nulls: true }),
    };
  }
}

function total(data: { bins: { count: number }[] } | null): number | null {
  return data && data.bins.reduce((sum, { count }) => sum + count, 0);
}

describe.each(KINDS)('the %s chart', (kind) => {
  let column: ColumnSchema;
  const made: Charted[] = [];

  const build = (
    ...args: [filters: Filter[], setUp?: (bridge: NotedBridge) => void, maxBins?: number]
  ): Charted => {
    const charted = new Charted(kind, column, ...args);
    made.push(charted);
    return charted;
  };
  /** A chart that has drawn the whole column. */
  const draw = async (): Promise<Charted> => {
    const charted = build([]);
    await charted.chart.waitForData();
    return charted;
  };

  beforeAll(async () => {
    const { value } = CHARTS[kind];
    await harness.conn.query(`
      CREATE OR REPLACE TABLE t AS
      SELECT CASE WHEN i % 10 < 9 THEN ${value} END AS v, CASE WHEN FALSE THEN ${value} END AS none,
             i AS id
      FROM range(200) r(i)`);
    const [described] = await bridge.query<{ column_type: string }>('DESCRIBE t');
    const originalType = described!.column_type;
    column = { name: 'v', type: mapDuckDBType(originalType), nullable: true, originalType };
  });

  afterEach(() => {
    for (const { chart } of made.splice(0)) chart.destroy();
  });

  it('draws the rows that pass in the bars of all rows, and reports both', async () => {
    const charted = await draw();
    const whole = charted.chart.data!;
    expect(whole.bins.length).toBeGreaterThan(5);
    expect(charted.values).toBe(180);
    expect(charted.behind).toBeNull();
    expect(charted.stats).toMatchObject({
      totalRows: 200,
      nonNullCount: 180,
      nullCount: 20,
      filteredTotalRows: null,
    });

    await charted.chart.updateFilters([FIRST_50]);
    expect(charted.chart.backgroundData).toBe(whole);
    expect(charted.chart.data!.bins).toHaveLength(whole.bins.length);
    expect(charted.values).toBe(45);
    expect(charted.chart.data).toMatchObject({ nullCount: 5, total: 50 });
    expect(charted.stats).toMatchObject({
      totalRows: 200,
      nonNullCount: 45,
      nullCount: 5,
      filteredTotalRows: 50,
    });
  });

  it('lays out as many bars as it is told, and 15 at most when it is not', async () => {
    const sent = async (maxBins?: number): Promise<string[]> => {
      const charted = build([FIRST_50], undefined, maxBins);
      await charted.chart.waitForData();
      return charted.bridge.sent;
    };
    const fifteen = await sent(15);
    expect(await sent()).toEqual(fifteen);
    expect(await sent(5)).not.toEqual(fifteen);
  });

  it('reads the whole column once, and draws it again without a query', async () => {
    const charted = await draw();
    const whole = charted.chart.data;
    await charted.chart.updateFilters([FIRST_50]);
    await charted.chart.updateFilters([FIRST_120]);
    expect(charted.bridge.unfiltered).toBe(1);

    const sent = charted.bridge.sent.length;
    await charted.chart.updateFilters([]);
    expect(charted.bridge.sent).toHaveLength(sent);
    expect(charted.chart.data).toBe(whole);
    expect(charted.behind).toBeNull();
    expect(charted.stats).toMatchObject({ totalRows: 200, filteredTotalRows: null });
  });

  it('reads it again once the app changed a table, and when asked to', async () => {
    const charted = await draw();
    await charted.chart.updateFilters([FIRST_50]);
    charted.bridge.dataVersion++;
    await charted.chart.updateFilters([]);
    expect(charted.bridge.unfiltered).toBe(2);
    await charted.chart.fetchData();
    expect(charted.bridge.unfiltered).toBe(3);

    // What was read last is what it draws without a query.
    await charted.chart.updateFilters([FIRST_50]);
    await charted.chart.updateFilters([]);
    expect(charted.bridge.unfiltered).toBe(3);
  });

  it('reads it once for updates that overlap', async () => {
    let release!: () => void;
    const charted = build([], (held) => (release = held.hold()));
    const updates = [FIRST_50, FIRST_120].map((filter) => charted.chart.updateFilters([filter]));
    release();
    await Promise.all(updates);
    // Once as the chart was built, and once for the two updates, of which
    // only the newer goes on to the rows that pass.
    expect(charted.bridge.unfiltered).toBe(2);
    const filtered = charted.bridge.sent.filter((sql) => sql.includes('"id"'));
    expect(filtered.filter((sql) => !sql.includes('120'))).toEqual([]);
    expect([charted.values, charted.behind]).toEqual([108, 180]);

    const sent = charted.bridge.sent.length;
    await charted.chart.updateFilters([]);
    expect(charted.bridge.sent).toHaveLength(sent);
  });

  it('reads it once when a filter changes before the first bars are there', async () => {
    let release!: () => void;
    const charted = build([FIRST_50], (held) => (release = held.hold()));
    const update = charted.chart.updateFilters([FIRST_120]);
    release();
    await update;
    expect(charted.bridge.unfiltered).toBe(1);
    expect([charted.values, charted.behind]).toEqual([108, 180]);
  });

  it('starts anew when asked to fetch: no brush, and no bar selected', async () => {
    const charted = await draw();
    charted.chart.setSelectionState({ selectedBin: 1, selectedNull: false });
    await charted.chart.fetchData();
    expect(charted.shown).toEqual({});
    charted.chart.setSelectionState({ selectedBin: null, selectedNull: true });
    await charted.chart.fetchData();
    expect(charted.shown).toEqual({});
    charted.chart.setBrushState({ startBinIndex: 1, endBinIndex: 2 });
    await charted.chart.fetchData();
    expect(charted.shown).toEqual({});
  });

  describe('when a newer fetch overtakes one', () => {
    it.each<[string, Filter[], number, number | null]>([
      ['under another filter', [FIRST_120], 108, 180],
      ['without a filter', [], 180, null],
    ])('draws and reports the newer, %s', async (_, newer, values, behind) => {
      const charted = await draw();
      const release = charted.bridge.hold();
      const overtaken = charted.chart.updateFilters([FIRST_50]);
      charted.bridge.goOn();
      await charted.chart.updateFilters(newer);
      const { stats } = charted;
      expect([charted.values, charted.behind]).toEqual([values, behind]);

      release();
      await overtaken;
      expect([charted.values, charted.behind]).toEqual([values, behind]);
      expect(charted.stats).toBe(stats);
    });

    it('draws and reports the newer, when the older was to draw the whole column', async () => {
      let release!: () => void;
      const charted = build([], (held) => (release = held.hold()));
      const overtaken = charted.chart.waitForData();
      charted.bridge.goOn();
      await charted.chart.updateFilters([FIRST_120]);
      const { stats } = charted;

      release();
      await overtaken;
      expect([charted.values, charted.behind]).toEqual([108, 180]);
      expect(charted.stats).toBe(stats);
    });

    it('says nothing of its failure', async () => {
      const charted = await draw();
      const release = charted.bridge.hold();
      charted.bridge.fails = true;
      const overtaken = charted.chart.updateFilters([FIRST_50]);
      charted.bridge.fails = false;
      charted.bridge.goOn();
      await charted.chart.updateFilters([FIRST_120]);

      release();
      await overtaken;
      expect(charted.errors).toEqual([]);
      expect([charted.values, charted.behind]).toEqual([108, 180]);
    });
  });

  it.each([false, true])(
    'reports nothing once destroyed (a fetch that fails: %s)',
    async (fails) => {
      for (const filters of [[], [FIRST_50]]) {
        const charted = build(filters, (bridge) => (bridge.fails = fails));
        charted.chart.destroy();
        await charted.chart.waitForData();
        expect([charted.stats, charted.errors]).toEqual([null, []]);

        const sent = charted.bridge.sent.length;
        await charted.chart.fetchData();
        expect(charted.bridge.sent).toHaveLength(sent);
      }
    },
  );

  it('reports a failure, draws no bars, and draws them again with the next result', async () => {
    const charted = await draw();
    charted.bridge.fails = true;
    await charted.chart.updateFilters([FIRST_50]);
    const context = { columnName: 'v', stage: 'fetch' };
    expect(charted.errors).toEqual([['QUERY_RUNTIME', 'out of memory', context]]);
    expect([charted.values, charted.behind]).toEqual([null, null]);

    charted.bridge.fails = false;
    await charted.chart.updateFilters([FIRST_50]);
    expect([charted.values, charted.behind]).toEqual([45, 180]);
    expect(charted.errors).toHaveLength(1);
  });

  it('reads the whole column again after that failed', async () => {
    const charted = build([FIRST_50], (failing) => (failing.fails = true));
    await charted.chart.waitForData();
    expect([charted.values, charted.behind]).toEqual([null, null]);

    charted.bridge.fails = false;
    await charted.chart.updateFilters([FIRST_50]);
    expect([charted.values, charted.behind]).toEqual([45, 180]);
  });

  it('counts the rows that pass in a column without values', async () => {
    column = { ...column, name: 'none' };
    const charted = await draw();
    column = { ...column, name: 'v' };
    expect(charted.stats).toMatchObject({ totalRows: 200, nonNullCount: 0, nullCount: 200 });
    expect(Object.values(charted.stats!).some(Number.isNaN)).toBe(false);

    await charted.chart.updateFilters([FIRST_50]);
    expect(charted.chart.backgroundData).toMatchObject({ bins: [], nullCount: 200 });
    expect(charted.chart.data).toMatchObject({ bins: [], nullCount: 50 });
    expect(charted.stats).toMatchObject({
      totalRows: 200,
      nonNullCount: 0,
      nullCount: 50,
      filteredTotalRows: 50,
    });
  });

  it('shows the column’s own filter as a brush, a bar or the null bar, whatever it showed before', async () => {
    const charted = await draw();
    const values = await bridge.query<{ text: string }>(
      'SELECT CAST(v AS VARCHAR) AS text FROM t WHERE id IN (0, 198) ORDER BY id',
    );
    const [min, max] = values.map(({ text }) => text);
    const all = { brush: [0, charted.chart.data!.bins.length - 1] };
    const valueType = kind === 'interval' ? { valueType: 'interval' } : {};
    // One value is where the four differ.
    const one = { number: { brush: [0, 0] }, date: { bar: 0 }, time: {}, interval: {} };

    const cases: [filter: object | null, shown: object][] = [
      [{ type: 'range', min, max, maxInclusive: true, ...valueType }, all],
      [{ type: 'point', value: min }, one[kind]],
      [{ type: 'null' }, { nulls: true }],
      [{ type: 'not-null' }, all],
      [{ type: 'not-set', values: [min] }, {}],
      [{ type: 'pattern', pattern: '1', mode: 'contains' }, {}],
      [null, {}],
    ];
    const show = async (filter: object | null): Promise<Charted['shown']> => {
      const own = filter ? [{ column: 'v', ...filter } as Filter] : [];
      await charted.chart.updateFilters([FIRST_50, ...own]);
      return charted.shown;
    };
    for (const [before, shownBefore] of cases) {
      for (const [filter, shown] of cases) {
        expect(await show(before)).toEqual(shownBefore);
        expect(await show(filter), JSON.stringify([before, filter])).toEqual(shown);
      }
    }

    await show(cases[0]![0]);
    await charted.chart.updateFilters([]);
    expect(charted.shown).toEqual({});
  });
});
