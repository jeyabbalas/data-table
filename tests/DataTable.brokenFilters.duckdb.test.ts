/**
 * @vitest-environment jsdom
 *
 * Filters that the table can no longer run, through `createDataTable`
 * against real DuckDB.
 *
 * A raw SQL filter outlived the derived column it names, and a saved session
 * or a preset could hold a filter on a column that is gone or of another
 * type. Every query failed then until the user found the filter and removed
 * it. Each is now tested where it can have gone stale, and dropped, with one
 * `warning` that names what was dropped and why.
 */
import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createDataTable,
  FilterPresetManager,
  quoteIdentifier,
  type DataTable,
  type Filter,
} from '@/index';
import type { TableEvents } from '@/core/TableEvents';
import type { WorkerBridge } from '@/data/WorkerBridge';
import { createNodeDuckDB, type NodeDuckDBHarness } from './helpers/duckdbNode';
import { makeNodeBridge } from './helpers/nodeBridge';

interface Dropped {
  filters: { filter: Filter; reason: string }[];
}

const originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');

const csv = (header: string, row: (i: number) => string, rows = 100) =>
  [header, ...Array.from({ length: rows }, (_, i) => row(i))].join('\n');

/** price 0…99, qty 0…6, day, city NY or LA. */
const TRIPS = csv(
  'price,qty,day,city',
  (i) => `${i},${i % 7},2024-01-${String((i % 28) + 1).padStart(2, '0')},${i % 2 ? 'NY' : 'LA'}`,
);

const TOTAL = { kind: 'expression', name: 'total', expression: 'price * qty' } as const;

let harness: NodeDuckDBHarness;
let names = 0;
let failWhen: (sql: string) => Error | null = () => null;
let queries: string[] = [];
const tables: DataTable[] = [];

beforeAll(async () => {
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get: () => 500,
  });
  harness = await createNodeDuckDB();
}, 30_000);

afterAll(async () => {
  if (originalClientHeight) {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight);
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
  }
  await harness.cleanup();
});

beforeEach(() => {
  failWhen = () => null;
  queries = [];
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(async () => {
  for (const table of tables.splice(0)) await table.destroy();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

interface Mounted {
  table: DataTable;
  root: HTMLElement;
  errors: TableEvents['error'][];
  dropped: Dropped[];
  messages: string[];
}

async function mount(
  source: string,
  { tableName = `broken_${++names}`, presets }: { tableName?: string; presets?: object } = {},
): Promise<Mounted> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const base = makeNodeBridge(harness.conn, harness.db);
  const bridge = {
    ...base,
    query: async (sql: string, ...rest: unknown[]) => {
      queries.push(sql);
      const failure = failWhen(sql);
      if (failure) throw failure;
      return (base.query as (...args: unknown[]) => Promise<unknown>)(sql, ...rest);
    },
    initialize: async () => {},
    isInitialized: () => true,
    terminate: () => {},
    dropTable: async (name: string) => {
      await harness.conn.query(`DROP TABLE IF EXISTS ${quoteIdentifier(name)}`);
    },
  } as unknown as WorkerBridge;
  const table = await createDataTable({
    container,
    bridge,
    visualizations: false,
    ...(presets ? { presets } : {}),
  });
  tables.push(table);
  const errors: TableEvents['error'][] = [];
  const dropped: Dropped[] = [];
  const messages: string[] = [];
  table.on('error', (event) => errors.push(event));
  table.on('warning', ({ code, message, details }) => {
    if (code !== 'FILTERS_DROPPED') return;
    dropped.push(details as unknown as Dropped);
    messages.push(message);
  });
  await table.loadData(new Blob([source]), { sourceFormat: 'csv', tableName });
  return {
    table,
    root: container.querySelector<HTMLElement>('.dt-root')!,
    errors,
    dropped,
    messages,
  };
}

/** Saves the session of a table over `source`, and restores it over `next`. */
async function visit(
  source: string,
  edit: (table: DataTable) => Promise<unknown> | void,
  next: string,
): Promise<Mounted> {
  const tableName = `broken_${++names}`;
  const first = await mount(source, { tableName });
  await edit(first.table);
  await first.table.destroy();
  tables.splice(0);
  return mount(next, { tableName });
}

/** Waits until the grid shows rows of data, and no message over them. */
const showsRows = ({ root }: Mounted) =>
  vi.waitFor(() => {
    expect(root.querySelector('.dt-body .dt-row:not([data-placeholder])')).not.toBeNull();
    expect(root.querySelector('.dt-row[data-placeholder]')).toBeNull();
    expect(root.querySelector('.dt-rows-failure')).toBeNull();
  });
const sqlOf = (table: DataTable) => table.actions.getFiltersSQL();
/** What a drop named: a raw SQL filter by its SQL, any other by its column. */
const named = (dropped: Dropped[]) =>
  dropped.map(({ filters }) =>
    filters.map(({ filter }) => (filter.type === 'raw-sql' ? filter.sql : filter.column)),
  );

describe('a raw SQL filter that names a derived column', () => {
  async function withTotal(): Promise<Mounted> {
    const mounted = await mount(TRIPS);
    await mounted.table.actions.addDerivedColumn(TOTAL);
    mounted.table.actions.addRawSQLFilter('price < 50', 'Cheap');
    mounted.table.actions.addRawSQLFilter('total > 100', 'Large totals');
    return mounted;
  }

  it('goes with a rename of the column, and comes back with its undo', async () => {
    const mounted = await withTotal();
    const { table, dropped, errors, messages } = mounted;
    await table.actions.updateDerivedColumn('total', { ...TOTAL, name: 'amount' });
    expect(sqlOf(table)).toBe('(price < 50)');
    expect(named(dropped)).toEqual([['total > 100']]);
    expect(dropped[0]!.filters[0]!.reason).toMatch(/^Binder Error: .*total/);
    expect(messages[0]).toContain('Large totals');
    await showsRows(mounted);
    // Counted by a query of its own, which may end after the one for the rows.
    await vi.waitFor(() => expect(table.state.filteredRows.get()).toBe(50));

    expect(await table.actions.undo()).toBe(true);
    expect(table.state.derivedColumns.get().map((d) => d.name)).toEqual(['total']);
    expect(sqlOf(table)).toBe('(price < 50) AND (total > 100)');
    await showsRows(mounted);
    expect(dropped).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  it('goes with a change of its type that it cannot take, by update or replace', async () => {
    const text = { ...TOTAL, expression: "'t' || price" };
    const first = await withTotal();
    await first.table.actions.updateDerivedColumn('total', text);
    expect(sqlOf(first.table)).toBe('(price < 50)');
    expect(named(first.dropped)).toEqual([['total > 100']]);
    await showsRows(first);

    const second = await withTotal();
    const result = await second.table.actions.replaceDerivedColumn('total', text);
    expect(result.success).toBe(true);
    expect(sqlOf(second.table)).toBe('(price < 50)');
    expect(named(second.dropped)).toEqual([['total > 100']]);
    await showsRows(second);
    expect([...first.errors, ...second.errors]).toEqual([]);
  });

  it('stays through a change it still runs on', async () => {
    const mounted = await withTotal();
    await mounted.table.actions.updateDerivedColumn('total', {
      ...TOTAL,
      expression: 'price * qty + 1',
    });
    expect(sqlOf(mounted.table)).toBe('(price < 50) AND (total > 100)');
    await showsRows(mounted);
    expect(mounted.dropped).toEqual([]);
  });

  it('goes with the column, one added while DuckDB removes it included', async () => {
    const mounted = await withTotal();
    const { table, dropped, errors } = mounted;
    const removal = table.actions.removeDerivedColumn('total');
    table.actions.addRawSQLFilter('total < 400');
    await removal;
    expect(sqlOf(table)).toBe('(price < 50)');
    expect(named(dropped)).toEqual([['total > 100', 'total < 400']]);
    await showsRows(mounted);
    expect(errors).toEqual([]);
  });

  it('goes with the undo that takes the column away', async () => {
    const mounted = await mount(TRIPS);
    const { table, dropped, errors } = mounted;
    await table.actions.addDerivedColumn(TOTAL);
    const undo = table.actions.undo();
    table.actions.addRawSQLFilter('total > 100');
    expect(await undo).toBe(true);
    expect(sqlOf(table)).toBe('');
    expect(named(dropped)).toEqual([['total > 100']]);
    await showsRows(mounted);
    expect(errors).toEqual([]);
  });

  it('goes with a reset, which removes every derived column', async () => {
    const mounted = await visit(
      TRIPS,
      async (table) => {
        await table.actions.addDerivedColumn(TOTAL);
        table.actions.addRawSQLFilter('price < 50');
        table.actions.addRawSQLFilter('total > 100');
      },
      TRIPS,
    );
    const { table, dropped, errors } = mounted;
    expect(sqlOf(table)).toBe('(price < 50) AND (total > 100)');
    expect(dropped).toEqual([]);
    for (let times = 1; times <= 2; times++) {
      expect(await table.actions.resetToInitial()).toBe(true);
      expect(sqlOf(table)).toBe('(price < 50)');
      expect(named(dropped)).toEqual(Array(times).fill(['total > 100']));
      await showsRows(mounted);
    }
    expect(errors).toEqual([]);
  });
});

describe('a restored session', () => {
  const restore = async (filters: Filter[], next: string): Promise<Mounted> =>
    visit(TRIPS, (table) => filters.forEach((filter) => table.actions.addFilter(filter)), next);
  const raw = (sql: string): Filter => ({
    type: 'raw-sql',
    id: 'r1',
    column: '__raw_sql_r1__',
    sql,
  });

  it.each<[string, Filter, string]>([
    ['raw SQL on a column that is gone', raw('qty > 2'), csv('price,city', (i) => `${i},NY`)],
    [
      'a range on a number column that is text now',
      { type: 'range', column: 'price', min: 15, max: 40 },
      csv('price,city', (i) => `$${i},NY`),
    ],
    [
      'a set on a text column that is a number now',
      { type: 'set', column: 'city', values: ['NY', 'LA'] },
      csv('price,city', (i) => `${i},${i}`),
    ],
    [
      'a range of dates on a column of numbers',
      { type: 'range', column: 'day', min: new Date('2024-01-05'), max: new Date('2024-01-09') },
      csv('price,day', (i) => `${i},${i}`),
    ],
    [
      'a filter on a column that is gone',
      { type: 'point', column: 'qty', value: 3 },
      csv('price,city', (i) => `${i},NY`),
    ],
  ])('drops %s, and keeps the rest', async (_name, filter, next) => {
    const kept: Filter = { type: 'not-null', column: 'price' };
    const filters = filter.column === 'price' ? [filter] : [kept, filter];
    const mounted = await restore(filters, next);
    expect(mounted.table.state.filters.get()).toEqual(filters.slice(0, -1));
    expect(named(mounted.dropped)).toEqual([
      [filter.type === 'raw-sql' ? filter.sql : filter.column],
    ]);
    expect(mounted.dropped[0]!.filters[0]!.filter).toEqual(filter);
    await showsRows(mounted);
    expect(mounted.table.state.filteredRows.get()).toBe(100);
    expect(mounted.errors).toEqual([]);
  });

  it('keeps every filter that runs, and sends no failing query', async () => {
    const mounted = await restore(
      [
        raw('qty > 2'),
        { type: 'range', column: 'price', min: 15, max: 40 },
        { type: 'range', column: 'day', min: new Date('2024-01-02'), max: null },
        { type: 'pattern', column: 'city', pattern: '^N', mode: 'regex' },
      ],
      TRIPS,
    );
    expect(mounted.table.state.filters.get()).toHaveLength(4);
    await showsRows(mounted);
    expect(mounted.dropped).toEqual([]);
    expect(mounted.errors).toEqual([]);
  });

  it('drops raw SQL on a derived column that could not be rebuilt', async () => {
    const mounted = await visit(
      TRIPS,
      async (table) => {
        await table.actions.addDerivedColumn(TOTAL);
        table.actions.addRawSQLFilter('total > 100');
        table.actions.addFilter({ type: 'range', column: 'total', min: 1, max: null });
      },
      csv('price,city', (i) => `${i},NY`),
    );
    expect(mounted.table.state.filters.get()).toEqual([]);
    // The column's own filter went with it, as the other warning says.
    expect(named(mounted.dropped)).toEqual([['total > 100']]);
    await showsRows(mounted);
    expect(mounted.errors).toEqual([]);
  });
});

describe('a filter preset', () => {
  const missing: Filter = { type: 'range', column: 'fare', min: 0, max: 15 };
  const misfit: Filter = { type: 'set', column: 'price', values: ['NY'] };
  const fits: Filter = { type: 'range', column: 'price', min: 10, max: 20, maxInclusive: true };

  it('leaves out the filters and sorts of missing columns at once', async () => {
    const mounted = await mount(TRIPS);
    const { table, dropped, errors } = mounted;
    table.actions.loadFilterPreset(
      [missing, fits],
      [
        { column: 'fare', direction: 'asc' },
        { column: 'qty', direction: 'desc' },
      ],
    );
    expect(table.state.filters.get()).toEqual([fits]);
    expect(table.state.sortColumns.get()).toEqual([{ column: 'qty', direction: 'desc' }]);
    await vi.waitFor(() => expect(named(dropped)).toEqual([['fare']]));
    expect(dropped[0]!.filters[0]!.reason).toMatch(/fare/);
    await vi.waitFor(() => expect(table.state.filteredRows.get()).toBe(11));
    await showsRows(mounted);
    expect(errors).toEqual([]);
  });

  it('takes out what fails, with one warning and one undo entry', async () => {
    const presets = new FilterPresetManager();
    const mounted = await mount(TRIPS, { presets: { manager: presets } });
    const { table, dropped, errors } = mounted;
    table.actions.addFilter({ type: 'point', column: 'city', value: 'NY' });
    const preset = presets.save('mixed', [
      missing,
      misfit,
      { type: 'pattern', column: 'city', pattern: '[', mode: 'regex' },
      { ...fits, column: 'qty' },
    ]);
    presets.load(preset.id, table.actions);
    await vi.waitFor(() => expect(named(dropped)).toEqual([['fare', 'price', 'city']]));
    expect(table.state.filters.get().map((f) => f.column)).toEqual(['qty']);

    expect(await table.actions.undo()).toBe(true);
    expect(table.state.filters.get().map((f) => f.column)).toEqual(['city']);
    expect(await table.actions.redo()).toBe(true);
    expect(table.state.filters.get().map((f) => f.column)).toEqual(['qty']);
    await vi.waitFor(() => expect(table.state.filteredRows.get()).toBe(0));
    expect(dropped).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  it('leaves no undo entry with a filter it took out', async () => {
    const mounted = await mount(TRIPS);
    const { table, dropped } = mounted;
    table.actions.loadFilterPreset([misfit, { ...fits, column: 'qty', min: 2, max: 4 }]);
    table.actions.addFilter({ type: 'point', column: 'city', value: 'NY' });
    await table.actions.undo();
    expect(named(dropped)).toEqual([['price']]);
    expect(table.state.filters.get().map((f) => f.column)).toEqual(['qty']);
    await table.actions.undo();
    expect(table.state.filters.get()).toEqual([]);
    await showsRows(mounted);
  });

  it('keeps a column named in another letter case, which DuckDB reads', async () => {
    const mounted = await mount(TRIPS);
    mounted.table.actions.loadFilterPreset([{ ...fits, column: 'PRICE' }]);
    await vi.waitFor(() => expect(mounted.table.state.filteredRows.get()).toBe(11));
    expect(mounted.dropped).toEqual([]);
  });

  it('keeps its filters when the test itself cannot run', async () => {
    const mounted = await mount(TRIPS);
    failWhen = () => new Error('out of memory');
    mounted.table.actions.loadFilterPreset([fits]);
    await vi.waitFor(() => expect(mounted.errors.length).toBeGreaterThan(0));
    expect(mounted.table.state.filters.get()).toEqual([fits]);
    expect(mounted.dropped).toEqual([]);
  });

  it('runs no test for a preset without filters, or before data is loaded', async () => {
    const mounted = await mount(TRIPS);
    queries = [];
    mounted.table.actions.loadFilterPreset([], [{ column: 'qty', direction: 'asc' }]);
    await showsRows(mounted);
    expect(queries.filter((sql) => sql.startsWith('SELECT 1 '))).toEqual([]);

    await mounted.table.clearSession();
    mounted.table.actions.loadFilterPreset([fits]);
    expect(mounted.table.state.filters.get()).toEqual([fits]);
  });

  it('drops no filter that runs, whatever the type of its column', async () => {
    const mounted = await mount(csv('i', (i) => String(i), 20));
    const { table, dropped } = mounted;
    const exact = (expression: string, value: unknown, text = false): [string, Filter] => [
      expression,
      { type: 'point', column: '', value, ...(text ? { valueType: 'text' } : {}) } as Filter,
    ];
    const columns: [string, Filter][] = [
      exact('i::HUGEINT', '3'),
      exact('i::DECIMAL(18, 3)', 3.5),
      exact('i::DOUBLE', 3),
      exact('i % 2 = 0', true),
      exact("'0195d1d8-0000-7000-8000-00000000000' || (i % 10)::VARCHAR", 'x'),
      exact("'0195d1d8-0000-7000-8000-000000000001'::UUID", '0195d1d8-0000-7000-8000-000000000001'),
      exact("(CASE WHEN i > 3 THEN 'a' ELSE 'b' END)::ENUM('a', 'b')", 'a'),
      exact('[i, i]', '[1, 1]', true),
      exact("{'x': i}", "{'x': 1}", true),
      exact("MAP {'a': i}", '{a=1}', true),
      exact('union_value(n := i)', '1', true),
      exact('i::VARIANT', '1', true),
      exact("'2024-01-01 10:00:00+00'::TIMESTAMPTZ", new Date('2024-01-01T10:00:00Z')),
      exact('INTERVAL 1 DAY * i', '1 day'),
      exact('i::VARCHAR::BLOB', '1', true),
      [
        "'10:00:00+02'::TIMETZ",
        {
          type: 'range',
          column: '',
          min: '09:00:00',
          max: '11:00:00',
          valueType: 'time',
        } as Filter,
      ],
      [
        "DATE '2024-01-01' + i::INTEGER",
        { type: 'range', column: '', min: new Date('2024-01-02'), max: null },
      ],
      ['i::UTINYINT', { type: 'set', column: '', values: [1, null] } as Filter],
      ['i::BIGINT', { type: 'not-set', column: '', values: ['1790000000000000350'] } as Filter],
    ];
    const filters: Filter[] = [];
    for (const [index, [expression, filter]] of columns.entries()) {
      const name = `c ${index}`;
      const added = await table.actions.addDerivedColumn({ kind: 'expression', name, expression });
      expect([expression, added]).toEqual([expression, { success: true }]);
      filters.push({ ...filter, column: name } as Filter);
    }
    table.actions.loadFilterPreset(filters);
    await table.actions.whenRelationReadable();
    expect(named(dropped)).toEqual([]);
    expect(table.state.filters.get()).toHaveLength(columns.length);
    expect(queries.filter((sql) => sql.startsWith('SELECT 1 '))).toHaveLength(columns.length);
  });
});
