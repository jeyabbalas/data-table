/**
 * The filters on a derived column across an edit of its expression, on real
 * DuckDB: kept when the edit cannot change how DuckDB reads their values,
 * dropped when it can.
 *
 * Only a change of the library's type dropped them, or, between two nested
 * types, of the DuckDB type. Edited from VARCHAR to JSON, both `'string'`,
 * a column kept a set filter `['active']` from a value-count bar, which
 * DuckDB then cast to JSON: every grid, count and chart query failed with
 * `Conversion Error: Malformed JSON` until the filter was removed. A BIT,
 * BIGNUM or GEOMETRY column did the same.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { StateActions } from '@/core/Actions';
import { createTableState, initializeColumnsFromSchema } from '@/core/State';
import type { ColumnSchema, Filter } from '@/core/types';
import { UndoManager } from '@/core/UndoManager';
import { mapDuckDBType } from '@/data/SchemaDetector';
import { filtersToWhereClause } from '@/filters/FilterSQL';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../helpers/duckdbNode';
import { makeNodeBridge } from '../helpers/nodeBridge';

let harness: NodeDuckDBHarness;
let bridge: ReturnType<typeof makeNodeBridge>;
let tables = 0;

beforeAll(async () => {
  harness = await createNodeDuckDB();
  bridge = { ...makeNodeBridge(harness.conn), clearQueryCache: () => {} } as ReturnType<
    typeof makeNodeBridge
  >;
  await harness.conn.query(`
    CREATE TABLE source AS SELECT * FROM (VALUES
      (0::BIGINT, '{"status": "active"}', 3, 1.25::DECIMAL(10,2), 0.5::DOUBLE),
      (1::BIGINT, '{"status": "gone"}', 30, 2.50::DECIMAL(10,2), 1.5::DOUBLE)
    ) AS v(__rowid__, payload, n, d, f)`);
}, 30_000);

afterAll(async () => {
  await harness?.cleanup();
});

/** A table of its own, a copy of `source`, with a derived column `c` of `expression`. */
async function tableWith(expression: string) {
  const name = `t${++tables}`;
  await harness.conn.query(`CREATE TABLE ${name} AS SELECT * FROM source`);
  const described = await bridge.query<{ column_name: string; column_type: string }>(
    `DESCRIBE ${name}`,
  );
  const schema: ColumnSchema[] = described.map(({ column_name, column_type }) => ({
    name: column_name,
    type: mapDuckDBType(column_type),
    nullable: true,
    originalType: column_type,
  }));
  const state = createTableState();
  state.tableName.set(name);
  state.baseTableName.set(name);
  state.totalRows.set(2);
  state.filteredRows.set(2);
  initializeColumnsFromSchema(state, schema);
  const actions = new StateActions(state, bridge, new UndoManager());
  await expect(
    actions.addDerivedColumn({ kind: 'expression', name: 'c', expression }),
  ).resolves.toEqual({ success: true });
  return { state, actions };
}

type Table = Awaited<ReturnType<typeof tableWith>>;

const typeOf = (table: Table) =>
  table.state.schema.get().find((column) => column.name === 'c')?.originalType;

/** The rows the filters keep, counted as the filtered-row count is: it fails when they do. */
async function filteredCount(table: Table): Promise<number> {
  const where = filtersToWhereClause(table.state.filters.get());
  const [row] = await bridge.query<{ n: number }>(
    `SELECT count(*) AS n FROM "${table.state.tableName.get()}"${where ? ` WHERE ${where}` : ''}`,
  );
  return row!.n;
}

/** Edit `c` to `expression`, by an update or by a replacement. */
async function edit(table: Table, by: 'update' | 'replace', expression: string): Promise<void> {
  const def = { kind: 'expression', name: 'c', expression } as const;
  const result =
    by === 'update'
      ? await table.actions.updateDerivedColumn('c', def)
      : await table.actions.replaceDerivedColumn('c', def);
  expect(result.success).toBe(true);
}

const STATUS = `json_extract_string(payload, '$.status')`;

describe.each(['update', 'replace'] as const)('a derived column edited by an %s', (by) => {
  it.each<[string, string, string, Filter]>([
    [
      'JSON',
      `json_extract(payload, '$.status')`,
      'JSON',
      { type: 'set', column: 'c', values: ['active'] },
    ],
    ['JSON', 'to_json(n)', 'JSON', { type: 'point', column: 'c', value: 'active' }],
    ['BIT', `CAST('101' AS BIT)`, 'BIT', { type: 'not-set', column: 'c', values: ['active'] }],
    ['BIGNUM', 'CAST(n AS BIGNUM)', 'BIGNUM', { type: 'point', column: 'c', value: 'active' }],
    [
      'GEOMETRY',
      `CAST('POINT (1 2)' AS GEOMETRY)`,
      'GEOMETRY',
      { type: 'point', column: 'c', value: 'active' },
    ],
  ])('drops the filters on it when VARCHAR becomes %s: %s', async (_to, after, type, filter) => {
    const table = await tableWith(STATUS);
    table.actions.addFilter(filter);
    expect(await filteredCount(table)).toBe(1);

    await edit(table, by, after);
    expect(typeOf(table)).toBe(type);
    expect(table.state.filters.get()).toEqual([]);
    expect(await filteredCount(table)).toBe(2);
  });

  it('drops the filters on it when DOUBLE becomes FLOAT, which compares a value otherwise', async () => {
    const table = await tableWith('f * 2');
    table.actions.addFilter({ type: 'point', column: 'c', value: 1 });
    expect(await filteredCount(table)).toBe(1);

    await edit(table, by, 'CAST(f * 2 AS FLOAT)');
    expect(typeOf(table)).toBe('FLOAT');
    expect(table.state.filters.get()).toEqual([]);
  });

  it.each<[string, string, string, string, Filter, number]>([
    [
      'n * 2',
      'INTEGER',
      'n * 2::BIGINT',
      'BIGINT',
      { type: 'range', column: 'c', min: 10, max: 100 },
      1,
    ],
    [
      'n::BIGINT',
      'BIGINT',
      'n::SMALLINT',
      'SMALLINT',
      { type: 'point', column: 'c', value: 30 },
      1,
    ],
    [
      'd * 1.0',
      'DECIMAL(12,3)',
      'd * 1.00',
      'DECIMAL(13,4)',
      { type: 'range', column: 'c', min: 2, max: 3 },
      1,
    ],
    [
      STATUS,
      'VARCHAR',
      `upper(${STATUS})`,
      'VARCHAR',
      { type: 'set', column: 'c', values: ['ACTIVE'] },
      1,
    ],
  ])(
    'keeps the filters on it across %s (%s) made %s (%s)',
    async (before, typeBefore, after, typeAfter, filter, kept) => {
      const table = await tableWith(before);
      expect(typeOf(table)).toBe(typeBefore);
      table.actions.addFilter(filter);

      await edit(table, by, after);
      expect(typeOf(table)).toBe(typeAfter);
      expect(table.state.filters.get()).toEqual([filter]);
      expect(await filteredCount(table)).toBe(kept);
    },
  );
});

/**
 * The filter panel holds an id longer than a JavaScript number as text. A
 * narrower type cannot hold it, and its cast failed every query.
 */
describe.each(['update', 'replace'] as const)('a long id across an %s', (by) => {
  const ID = '1790000000000000350';

  it('stays a filter that runs when the column gets narrower', async () => {
    const table = await tableWith(`n::BIGINT + ${ID} - 3`);
    await table.actions.addDerivedColumn({ kind: 'expression', name: 'reader', expression: 'c' });
    const filters: Filter[] = [
      { type: 'point', column: 'c', value: ID },
      { type: 'range', column: 'reader', min: ID, max: Infinity },
    ];
    for (const filter of filters) table.actions.addFilter(filter);
    expect(await filteredCount(table)).toBe(1);

    await edit(table, by, `(n + 1)::HUGEINT + ${ID} - 4`);
    expect(typeOf(table)).toBe('HUGEINT');
    expect(table.state.filters.get()).toEqual(filters);
    expect(await filteredCount(table)).toBe(1);

    await edit(table, by, 'n::INTEGER');
    expect(typeOf(table)).toBe('INTEGER');
    expect(table.state.filters.get()).toEqual([
      { type: 'point', column: 'c', value: Number(ID) },
      { type: 'range', column: 'reader', min: Number(ID), max: Infinity },
    ]);
    expect(await filteredCount(table)).toBe(0);

    await table.actions.undo();
    expect(table.state.filters.get()).toEqual(filters);
    expect(await filteredCount(table)).toBe(1);
  });
});

/**
 * The columns that read an edited one: DuckDB gives them their new type at
 * once, and the schema kept the old one. `due_copy`, reading a `due` made a
 * date, was drawn as `1.70e+12` and exported as milliseconds, and a range
 * filter on it, comparing text or dates with numbers, failed every query.
 */
describe.each(['update', 'replace'] as const)('the readers of a column edited by an %s', (by) => {
  /** `c` = `expression`, read by `b`, which `a` reads: `a` comes first in the list. */
  async function tableWithReaders(expression: string) {
    const table = await tableWith(expression);
    const add = (name: string, sql: string) =>
      table.actions.addDerivedColumn({ kind: 'expression', name, expression: sql });
    await add('other', 'n + 1');
    await add('b', 'c');
    await add('a', 'b');
    return table;
  }

  const types = (table: Table) =>
    Object.fromEntries(
      table.state.schema
        .get()
        .filter((column) => column.isDerived)
        .map((column) => [column.name, `${column.type} ${column.originalType}`]),
    );

  /** What DuckDB says of the VIEW, in the library's terms. */
  async function viewTypes(table: Table) {
    const rows = await bridge.query<{ column_name: string; column_type: string }>(
      `DESCRIBE "${table.state.tableName.get()}"`,
    );
    const derived = new Set(table.state.derivedColumns.get().map((def) => def.name));
    return Object.fromEntries(
      rows
        .filter((row) => derived.has(row.column_name))
        .map((row) => [row.column_name, `${mapDuckDBType(row.column_type)} ${row.column_type}`]),
    );
  }

  it('takes on their new types, and drops the filters that no longer fit', async () => {
    const table = await tableWithReaders('n * 2');
    const removed: string[] = [];
    table.actions.setOnFilterRemove((column) => removed.push(column));
    const kept: Filter = { type: 'range', column: 'other', min: 0, max: 10 };
    table.actions.addFilter({ type: 'range', column: 'b', min: 0, max: 10 });
    table.actions.addFilter({ type: 'point', column: 'a', value: 6 });
    table.actions.addFilter(kept);

    await edit(table, by, `DATE '2024-01-01' + n`);
    expect(types(table)).toEqual({
      c: 'date DATE',
      b: 'date DATE',
      a: 'date DATE',
      other: 'integer INTEGER',
    });
    expect(types(table)).toEqual(await viewTypes(table));
    expect(table.state.filters.get()).toEqual([kept]);
    expect(removed.sort()).toEqual(['a', 'b']);
    expect(await filteredCount(table)).toBe(1);

    await table.actions.undo();
    expect(types(table).a).toBe('integer INTEGER');
    expect(table.state.filters.get().map((filter) => filter.column)).toEqual(['b', 'a', 'other']);
    expect(await filteredCount(table)).toBe(1);
  });

  it('keeps the filters on a reader whose numbers only changed width', async () => {
    const table = await tableWithReaders('n * 2');
    const filter: Filter = { type: 'range', column: 'a', min: 0, max: 10 };
    table.actions.addFilter(filter);
    await edit(table, by, '(n * 2)::BIGINT');
    expect(types(table)).toEqual(await viewTypes(table));
    expect(types(table).a).toBe('integer BIGINT');
    expect(table.state.filters.get()).toEqual([filter]);
  });

  it('leaves the entries of columns whose type stays alone', async () => {
    const table = await tableWithReaders('n * 2');
    const before = table.state.schema.get();
    await edit(table, by, 'n * 3');
    for (const name of ['a', 'b', 'other', 'n']) {
      const entry = (schema: ColumnSchema[]) => schema.find((column) => column.name === name);
      expect(entry(table.state.schema.get())).toBe(entry(before));
    }
  });

  it('adds nothing to the edit of the only derived column', async () => {
    const table = await tableWith('n * 2');
    const query = vi.spyOn(bridge, 'query');
    try {
      await edit(table, by, 'n * 3');
      const described = query.mock.calls.filter(([sql]) => /^DESCRIBE "/.test(sql));
      expect(described).toEqual([]);
    } finally {
      query.mockRestore();
    }
  });
});

it('gives the readers of a vector column its new type', async () => {
  const table = await tableWith('n * 2');
  const vector = (vectorType: 'integer' | 'string', values: unknown[]) =>
    ({ kind: 'vector', name: 'v', vectorType, values }) as const;
  await table.actions.addDerivedColumn(vector('integer', [1, 2]));
  await table.actions.addDerivedColumn({ kind: 'expression', name: 'reader', expression: 'v' });
  const reader = () => table.state.schema.get().find((column) => column.name === 'reader');
  expect(reader()).toMatchObject({ type: 'integer', originalType: 'BIGINT' });

  const result = await table.actions.replaceDerivedColumn('v', vector('string', ['x', 'y']));
  expect(result.success).toBe(true);
  expect(reader()).toMatchObject({ type: 'string', originalType: 'VARCHAR' });
  expect(await table.actions.getColumnValues('reader')).toEqual(['x', 'y']);
});
