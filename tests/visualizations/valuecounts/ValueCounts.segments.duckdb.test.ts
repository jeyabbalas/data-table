/**
 * @vitest-environment jsdom
 *
 * What the category chart paints, against real DuckDB: each segment as wide
 * as its share of the rows, and, under a filter, filled as far as the share
 * of its own rows that pass. "Other" holds the values past the ten most
 * common ones and those too rare to be 3 px wide, and is a group whatever
 * the column's values are called.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Filter } from '@/core/types';
import { ValueCounts } from '@/visualizations/valuecounts/ValueCounts';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../../helpers/duckdbNode';
import { makeNodeBridge } from '../../helpers/nodeBridge';

const WIDTH = 150;
const BAR_WIDTH = WIDTH - 8; // 4 px of padding at each end

let harness: NodeDuckDBHarness;
let bridge: ReturnType<typeof makeNodeBridge>;

/** The rectangles painted since the last clear: where each starts, and how wide it is. */
let painted: { x: number; width: number }[] = [];
let path: number[] = [];
const context: Record<string, unknown> = {
  measureText: (text: string) => ({ width: text.length * 5 }),
  clearRect: () => (painted = []),
  beginPath: () => (path = []),
  moveTo: (x: number) => path.push(x),
  lineTo: (x: number) => path.push(x),
  quadraticCurveTo: (_cx: number, _cy: number, x: number) => path.push(x),
  rect: (x: number, _y: number, width: number) => path.push(x, x + width),
  fill: () => {
    const x = Math.min(...path);
    painted.push({ x, width: Math.max(...path) - x });
  },
};

beforeAll(async () => {
  HTMLCanvasElement.prototype.getContext = vi
    .fn()
    .mockReturnValue(
      new Proxy(context, { get: (target, name: string) => (target[name] ??= () => {}) }),
    ) as never;
  window.ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
  harness = await createNodeDuckDB();
  bridge = makeNodeBridge(harness.conn);
}, 30_000);

afterAll(async () => {
  await harness?.cleanup();
});

interface Drawn {
  /** `value v`, `other` or `null`. */
  segment: string;
  rows: number;
  /** The segment's width, of the bar's. */
  width: number;
  /** How far it is filled, 0 to 1. */
  filled: number;
}

interface Internals {
  segmentPositions: { x: number; width: number; index: number }[];
  renderSegments: { value: string; count: number; isOther: boolean; isNull: boolean }[];
  backgroundSegments: Internals['renderSegments'];
}

let charts: ValueCounts[] = [];
let container: HTMLElement;

beforeEach(() => {
  container = document.createElement('div');
  container.getBoundingClientRect = () => ({ width: WIDTH, height: 60 }) as DOMRect;
});

afterEach(() => {
  for (const viz of charts) viz.destroy();
  charts = [];
});

async function mount(table: string, filters: Filter[] = []): Promise<ValueCounts> {
  const viz = new ValueCounts(
    container,
    { name: 'category', type: 'string', nullable: true, originalType: 'VARCHAR' },
    {
      tableName: table,
      bridge,
      filters,
      onError: (error) => {
        throw error;
      },
    },
  );
  charts.push(viz);
  await (viz as unknown as { dataPromise: Promise<void> }).dataPromise;
  return viz;
}

/** The segments as painted by the chart's last render, left to right. */
function drawn(viz: ValueCounts): Drawn[] {
  const { segmentPositions, renderSegments, backgroundSegments } = viz as unknown as Internals;
  const layout = backgroundSegments.length > 0 ? backgroundSegments : renderSegments;
  const total = layout.reduce((sum, seg) => sum + seg.count, 0);
  expect(total).toBeGreaterThan(0);
  return segmentPositions.map((pos, i) => {
    const seg = layout[i]!;
    // Under a filter the faded segment is painted first, and the filled part
    // over it. Without one, the segment is painted once.
    const fills = painted.filter((rect) => Math.abs(rect.x - pos.x) < 1e-6);
    const filled = backgroundSegments.length > 0 ? fills[1] : fills[0];
    expect(fills[0]!.width).toBeCloseTo(pos.width, 6);
    return {
      segment: seg.isNull ? 'null' : seg.isOther ? 'other' : `value ${seg.value}`,
      rows: seg.count,
      width: fills[0]!.width / BAR_WIDTH,
      filled: (filled?.width ?? 0) / fills[0]!.width,
    };
  });
}

async function create(name: string, select: string): Promise<string> {
  await harness.conn.query(`CREATE OR REPLACE TABLE ${name} AS ${select}`);
  return name;
}

async function count(sql: string): Promise<number> {
  const [row] = await bridge.query<{ n: number }>(`SELECT COUNT(*) AS n FROM ${sql}`);
  return Number(row!.n);
}

const rows = (min: number, max: number): Filter[] => [
  { type: 'range', column: 'id', min, max, maxInclusive: false },
];

describe('the filled part of "Other"', () => {
  it.each([10, 25, 40, 50, 75, 100])(
    'is the share of its rows that pass, of 100: %i',
    async (percent) => {
      // 600 rows of "main", and 400 over 20 values of 20 rows each, too rare
      // to be drawn: ten of them come from the ten most common, and are folded
      // into "Other" as the chart is laid out.
      const table = await create(
        'vc_fold',
        `SELECT i::INTEGER AS id, (i % 100)::INTEGER AS pct,
        CASE WHEN i < 600 THEN 'main' ELSE 'rare_' || (i % 20) END AS category
       FROM range(1000) r(i)`,
      );
      const filter: Filter = { type: 'range', column: 'pct', min: 0, max: percent };
      const viz = await mount(table, [filter]);

      const segments = drawn(viz);
      expect(segments.map((s) => s.segment)).toEqual(['value main', 'other']);
      const other = segments[1]!;
      expect(other.rows).toBe(400);
      const passing = await count(`vc_fold WHERE category <> 'main' AND pct < ${percent}`);
      expect(passing).toBe(percent * 4);
      expect(other.filled).toBeCloseTo(passing / 400, 6);
      expect(segments[0]!.filled).toBeCloseTo(percent / 100, 6);
    },
  );
});

describe('a value named as a group', () => {
  it('"Other" has its own width and fill, beside the group', async () => {
    // "Other" in 50 rows, among the ten most common; the group holds 190.
    const table = await create(
      'vc_other',
      `SELECT i::INTEGER AS id,
        CASE WHEN i < 400 THEN 'A' WHEN i < 450 THEN 'Other'
             WHEN i < 810 THEN 'cat_' || ((i - 450) // 45) ELSE 'rare_' || (i % 10) END AS category
       FROM range(1000) r(i)`,
    );
    const viz = await mount(table);
    const named = (): Drawn => drawn(viz).find((s) => s.segment === 'value Other')!;
    const group = (): Drawn => drawn(viz).find((s) => s.segment === 'other')!;
    // Its share of the bar, less the 1 px borders between the 11 segments.
    const drawable = (BAR_WIDTH - 10) / BAR_WIDTH;
    expect(named().rows).toBe(50);
    expect(named().width).toBeCloseTo(0.05 * drawable, 6);
    expect(group().rows).toBe(190);
    expect(group().width).toBeCloseTo(0.19 * drawable, 6);

    // The rows named "Other", all of them and no others.
    await viz.updateFilters(rows(400, 450));
    expect([named().filled, group().filled]).toEqual([1, 0]);
    // Only rows of the group.
    await viz.updateFilters(rows(905, 1000));
    expect(named().filled).toBe(0);
    expect(group().filled).toBeCloseTo(95 / 190, 6);
  });

  it('"∅" has its own width and fill, beside the NULLs', async () => {
    const table = await create(
      'vc_null',
      `SELECT i::INTEGER AS id,
        CASE WHEN i < 100 THEN '∅' WHEN i < 700 THEN 'x' END AS category
       FROM range(1000) r(i)`,
    );
    const viz = await mount(table);
    const drawable = (BAR_WIDTH - 2) / BAR_WIDTH;
    const byName = (): Record<string, Drawn> =>
      Object.fromEntries(drawn(viz).map((s) => [s.segment, s]));
    expect(byName()['value ∅']!.width).toBeCloseTo(0.1 * drawable, 6);
    expect(byName()['null']!.width).toBeCloseTo(0.3 * drawable, 6);

    await viz.updateFilters(rows(0, 100));
    expect([byName()['value ∅']!.filled, byName()['null']!.filled]).toEqual([1, 0]);
    await viz.updateFilters(rows(700, 850));
    expect([byName()['value ∅']!.filled, byName()['null']!.filled]).toEqual([0, 0.5]);
  });
});
