/**
 * The order of `actions.getColumnValues` over derived columns, on real
 * DuckDB: `__rowid__` order, whatever order DuckDB scans the rows in.
 *
 * The read leaves ORDER BY out where the scan is in row order already, as it
 * is of the table a load makes. With derived columns it reads a view, which
 * gives its rows in the order an ordered window left them, or, joined to a
 * vector's helper table of some 300,000 rows or more, in the order the join
 * did. A score computed from such a read and added back landed on other rows.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { StateActions } from '@/core/Actions';
import { createTableState } from '@/core/State';
import type { WorkerBridge } from '@/data/WorkerBridge';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../helpers/duckdbNode';
import { makeNodeBridge } from '../helpers/nodeBridge';

const PRICES = [30, 10, 50, 20, 40, 5];
const CSV = ['id,price', ...PRICES.map((price, id) => `${id},${price}`)].join('\n');

let harness: NodeDuckDBHarness;
let tables = 0;

beforeAll(async () => {
  harness = await createNodeDuckDB();
}, 30_000);

afterAll(async () => {
  await harness?.cleanup();
});

/** The prices above, loaded as a table of their own, and the SQL each read sends. */
async function loadPrices() {
  const base = makeNodeBridge(harness.conn, harness.db);
  const queries: string[] = [];
  const bridge = {
    ...base,
    query: <T>(sql: string) => {
      queries.push(sql);
      return base.query<T>(sql);
    },
    clearQueryCache: () => {},
  } as unknown as WorkerBridge;
  const state = createTableState();
  const actions = new StateActions(state, bridge);
  await actions.loadData(CSV, { format: 'csv', tableName: `prices_${++tables}` });
  return { state, actions, queries };
}

const numbers = (values: ArrayLike<unknown>): number[] => Array.from(values, Number);

describe('getColumnValues with a derived column', () => {
  it.each([
    ['NTILE(3) OVER (ORDER BY price)', [2, 1, 3, 2, 3, 1]],
    ['rank() OVER (ORDER BY price DESC)', [3, 5, 1, 4, 2, 6]],
  ])('reads every column in row order beside %s', async (expression, expected) => {
    const { actions } = await loadPrices();
    await expect(
      actions.addDerivedColumn({ kind: 'expression', name: 'w', expression }),
    ).resolves.toEqual({ success: true });

    expect(numbers(await actions.getColumnValues('w'))).toEqual(expected);
    expect(numbers(await actions.getColumnValues('price', { scope: 'all' }))).toEqual(PRICES);
    expect(numbers(await actions.getColumnValues('__rowid__'))).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('pages in row order beside an ordered window', async () => {
    const { actions } = await loadPrices();
    await actions.addDerivedColumn({
      kind: 'expression',
      name: 'w',
      expression: 'NTILE(3) OVER (ORDER BY price)',
    });

    expect(numbers(await actions.getColumnValues('price', { limit: 2 }))).toEqual([30, 10]);
    expect(numbers(await actions.getColumnValues('w', { limit: 2 }))).toEqual([2, 1]);
    expect(numbers(await actions.getColumnValues('price', { limit: 2, offset: 3 }))).toEqual([
      20, 40,
    ]);
    expect(numbers(await actions.getColumnValues('price', { offset: 4 }))).toEqual([40, 5]);
  });

  it('gives each row the value computed from it, added back as a vector', async () => {
    const { actions } = await loadPrices();
    await actions.addDerivedColumn({
      kind: 'expression',
      name: 'w',
      expression: 'NTILE(3) OVER (ORDER BY price)',
    });
    const doubled = numbers(await actions.getColumnValues('price')).map((price) => price * 2);
    await actions.addDerivedColumn({
      kind: 'vector',
      name: 'doubled',
      vectorType: 'integer',
      values: doubled,
    });

    for (const [rowId, price] of PRICES.entries()) {
      expect(Number(await actions.getCellValue(rowId, 'doubled'))).toBe(price * 2);
    }
  });

  it('asks for row order beside a vector column, and not once it is gone', async () => {
    // DuckDB's join leaves the order only from some 300,000 rows on, so this
    // is the SQL and not the values.
    const { actions, queries } = await loadPrices();
    await actions.addDerivedColumn({
      kind: 'vector',
      name: 'v',
      vectorType: 'integer',
      values: [1, 2, 3, 4, 5, 6],
    });
    queries.length = 0;
    expect(numbers(await actions.getColumnValues('price'))).toEqual(PRICES);
    expect(queries).toHaveLength(1);
    expect(queries[0]).toMatch(/ORDER BY "__rowid__"$/);

    await actions.removeDerivedColumn('v');
    queries.length = 0;
    expect(numbers(await actions.getColumnValues('price'))).toEqual(PRICES);
    expect(queries).toHaveLength(1);
    expect(queries[0]).not.toMatch(/ORDER BY/);
  });
});
