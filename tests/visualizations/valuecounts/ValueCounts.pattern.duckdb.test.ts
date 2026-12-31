/**
 * @vitest-environment jsdom
 *
 * What a category chart highlights for a pattern filter, against the rows
 * real DuckDB keeps for it. Contains, starts with and ends with ignore case
 * as DuckDB's `ILIKE` does, which is not always as JavaScript does. A regex
 * highlights nothing: only DuckDB runs it, in linear time, while JavaScript
 * reads some patterns differently and can take minutes over others.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Filter } from '@/core/types';
import { filtersToWhereClause } from '@/filters/FilterSQL';
import type { PatternFilter } from '@/filters/FilterTypes';
import { ValueCounts } from '@/visualizations/valuecounts/ValueCounts';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../../helpers/duckdbNode';
import { makeNodeBridge } from '../../helpers/nodeBridge';

/** Two columns of values: a chart draws ten at most, "Other" and the NULLs aside. */
const COLUMNS = {
  latin: ['Smith', 'smith', 'SMYTHE', 'a%b', 'A_B', 'axb', 'straße', 'STRASSE'],
  other: [
    // The long s, the Kelvin sign and the dotted capital I, whose lower cases
    // are other letters, and in JavaScript two code points for the last.
    'ſmith',
    '\u212Aelvin',
    'İzmir',
    // JavaScript lowers a sigma at the end of a word to another letter.
    'ΟΔΟΣ',
    'οδος',
    // Two spellings of é: no pattern of one finds the other.
    'caf\u00E9',
    'CAFE\u0301',
  ],
};
type Column = keyof typeof COLUMNS | 'slow';

/** Over any of these, `^(a+)+$` keeps a backtracking engine busy for minutes. */
const SLOW_VALUES = [1, 2].map((n) => 'a'.repeat(40) + '!'.repeat(n));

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
  const list = (values: string[]) => values.map((v) => `'${v}'`).join(', ');
  // Every value many times, and NULLs.
  await harness.conn.query(`
    CREATE TABLE vc_pattern AS
    SELECT i::INTEGER AS id,
      ([${list(COLUMNS.latin)}, NULL])[1 + i % ${COLUMNS.latin.length + 1}] AS latin,
      ([${list(COLUMNS.other)}, NULL])[1 + i % ${COLUMNS.other.length + 1}] AS other,
      ([${list(SLOW_VALUES)}])[1 + i % ${SLOW_VALUES.length}] AS slow
    FROM range(200) r(i)`);
}, 30_000);

afterAll(async () => {
  await harness?.cleanup();
});

const pattern = (column: Column, mode: PatternFilter['mode'], text: string): Filter => ({
  type: 'pattern',
  column,
  pattern: text,
  mode,
});

/** The values a chart wide enough to draw them all highlights for `filter`. */
async function highlighted(filter: Filter): Promise<string[]> {
  const container = document.createElement('div');
  container.getBoundingClientRect = () => ({ width: 2000, height: 60 }) as DOMRect;
  const chart = new ValueCounts(
    container,
    { name: filter.column, type: 'string', nullable: true, originalType: 'VARCHAR' },
    {
      tableName: 'vc_pattern',
      bridge,
      filters: [filter],
      onError: (error) => {
        throw error;
      },
    },
  );
  const internals = chart as unknown as {
    dataPromise: Promise<void>;
    renderSegments: { value: string; isOther: boolean; isNull: boolean }[];
    selectedSegments: Set<number>;
  };
  await internals.dataPromise;
  const { renderSegments, selectedSegments } = internals;
  expect(renderSegments.some((s) => s.isOther)).toBe(false);
  const names = [...selectedSegments].map((i) =>
    renderSegments[i]!.isNull ? 'NULL' : renderSegments[i]!.value,
  );
  chart.destroy();
  return names.sort();
}

async function kept(filter: Filter): Promise<string[]> {
  const rows = await bridge.query<{ name: string }>(
    `SELECT DISTINCT "${filter.column}" AS name FROM vc_pattern WHERE ${filtersToWhereClause([filter])}`,
  );
  return rows.map((row) => row.name).sort();
}

describe('a pattern filter on a category chart', () => {
  it.each(['contains', 'starts', 'ends'] as const)(
    '%s: highlights the values DuckDB keeps, whatever their case',
    async (mode) => {
      const texts = ['smith', 'S', 'TH', 'a%b', 'a_b', '%', 'B', '\\', 'k', 'i', 'İ', 'ı', 'ſ'];
      texts.push(
        'σ',
        'ς',
        'Σ',
        'οδοσ',
        'ΟΔΟΣ',
        'ß',
        'ẞ',
        'SS',
        'é',
        'É',
        'e\u0301',
        '\u0301',
        'zzz',
      );
      let found = 0;
      for (const column of ['latin', 'other'] as const) {
        for (const text of texts) {
          const filter = pattern(column, mode, text);
          const values = await kept(filter);
          expect(await highlighted(filter), `${column} ${mode} ${text}`).toEqual(values);
          found += values.length;
        }
      }
      expect(found).toBeGreaterThan(12);
    },
  );

  it.each(['smith', '(?i)smith', '^[[:upper:]]', 'a.b', '.*'])(
    'regex %s: highlights nothing, though rows match',
    async (text) => {
      const filter = pattern('latin', 'regex', text);
      expect(await kept(filter)).not.toEqual([]);
      expect(await highlighted(filter)).toEqual([]);
    },
  );

  it('does not run a regex in the page', async () => {
    // Before, this did not come back.
    expect(await highlighted(pattern('slow', 'regex', '^(a+)+$'))).toEqual([]);
  });
});
