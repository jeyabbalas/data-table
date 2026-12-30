/**
 * @vitest-environment jsdom
 *
 * Loads of one table that overlap, against DuckDB. A load drops the tables
 * left behind before it, and must leave alone the one the table shows, one
 * another load is making, and one a load turned away for its source options
 * puts back. It dropped the table it had just loaded, or the next one:
 * `loadComplete` fired with the right row count, and every query after it
 * failed with "Table with name … does not exist".
 *
 * The bridge is the real one, on a stand-in worker that runs the real
 * dispatcher: whether a table is lost depends on the order in which the loads
 * and the drops reach the worker.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDataTable, type DataTable } from '@/index';
import { WorkerBridge } from '@/data/WorkerBridge';
import { handleMessage } from '@/worker/dispatcher';
import { __setConnForTests } from '@/worker/duckdb';

import { createNodeDuckDB, type NodeDuckDBHarness } from './helpers/duckdbNode';
import { createMockWorker } from './helpers/mockWorker';

const duck = vi.hoisted(() => ({ harness: null as unknown }));
vi.mock('@/worker/duckdb', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/worker/duckdb')>()),
  isInitialized: () => duck.harness !== null,
  getConnection: () => (duck.harness as NodeDuckDBHarness).conn,
  getDatabase: () => (duck.harness as NodeDuckDBHarness).db,
}));

let harness: NodeDuckDBHarness;

beforeAll(async () => {
  if (!window.ResizeObserver) {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  harness = await createNodeDuckDB();
  duck.harness = harness;
  __setConnForTests(harness.conn);
}, 30_000);

afterAll(async () => {
  await harness?.cleanup();
});

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = '';
});

/** The tables and views in the database. */
async function objects(): Promise<string[]> {
  const result = await harness.conn.query(
    `SELECT table_name AS name FROM duckdb_tables() WHERE NOT internal
     UNION ALL SELECT view_name FROM duckdb_views() WHERE NOT internal ORDER BY 1`,
  );
  return result.toArray().map((row) => String(row.toJSON().name));
}

const settle = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A bridge whose messages cross as tasks in both directions, as `postMessage`'s do. */
async function realBridge(): Promise<WorkerBridge> {
  const mock = createMockWorker({
    onMessage: (message) => {
      if (message.type === 'init') return null;
      setImmediate(() => {
        void handleMessage(message, (id, type, payload) => {
          setImmediate(() => mock.sendFromWorker({ id, type, payload } as never));
        });
      });
      return null;
    },
  });
  const bridge = new WorkerBridge({ workerFactory: () => mock.worker });
  await bridge.initialize();
  return bridge;
}

async function mount(bridge: WorkerBridge): Promise<DataTable> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  return createDataTable({
    container,
    bridge,
    persistence: false,
    presets: false,
    expressionFilter: false,
    visualizations: false,
    exportDialog: false,
  });
}

/** Load `rows` rows as `tableName`. */
function load(table: DataTable, tableName: string, rows: number, timezone?: string) {
  const csv = ['id', ...Array.from({ length: rows }, (_, i) => i)].join('\n');
  return table.loadData(csv, {
    sourceFormat: 'csv',
    tableName,
    ...(timezone ? { sourceOptions: { timezone } } : {}),
  });
}

const OPERATIONS: Record<string, (table: DataTable, rows: number) => Promise<unknown>> = {
  x: (table, rows) => load(table, 'x', rows),
  y: (table, rows) => load(table, 'y', rows),
  // In other letter case, the same table to DuckDB.
  X: (table, rows) => load(table, 'X', rows),
  // Fails as it reads the source: the table is left empty.
  'bad x': (table) => table.loadData('[{"a": 1}, {"a": ', { sourceFormat: 'json', tableName: 'x' }),
  // Turned away by the worker for its time zone: the table is put back.
  'refused y': (table, rows) => load(table, 'y', rows, 'Mars/Olympus'),
  clear: (table) => table.clearSession(),
};

/** What the table says it holds, against what DuckDB does. */
async function check(table: DataTable): Promise<string> {
  const name = table.state.tableName.get();
  const rows = table.state.totalRows.get();
  if (name === null) return rows === 0 ? 'ok' : `no table, ${rows} rows`;
  if (!(await objects()).includes(name)) return `lost ${name}`;
  const result = await harness.conn.query(`SELECT count(*)::INTEGER AS n FROM "${name}"`);
  const stored = Number(result.toArray()[0]!.toJSON().n);
  return stored === rows ? 'ok' : `${rows} rows, ${stored} in DuckDB`;
}

const names = Object.keys(OPERATIONS);
/** Every operation, and every two of them. */
const PAIRS = names.flatMap((first) => [[first], ...names.map((second) => [first, second])]);

/** Run `sequence` on a new table, no operation waiting for the one before. */
async function run(start: string | null, sequence: readonly string[]) {
  const bridge = await realBridge();
  const table = await mount(bridge);
  if (start !== null) await load(table, start, 1);
  await Promise.allSettled(sequence.map((name, i) => OPERATIONS[name]!(table, 2 + i)));
  await settle(4);
  const outcome = await check(table);
  await table.destroy();
  await settle(0);
  const left = await objects();
  bridge.terminate();
  document.body.innerHTML = '';
  for (const name of left) await harness.conn.query(`DROP TABLE IF EXISTS "${name}"`);
  return { outcome, left };
}

describe('loads that overlap leave the table with its data', () => {
  // The longer sequences each lost the table.
  it.each<[string, string | null, string[][]]>([
    ['an empty table', null, [['x', 'bad x', 'x', 'x']]],
    [
      'a table named x',
      'x',
      [
        ['y', 'x', 'x'],
        ['y', 'clear', 'y'],
        ['bad x', 'x', 'x'],
        ['clear', 'x', 'x'],
        ['clear', 'X', 'x'],
      ],
    ],
    [
      'a table of another name',
      'w',
      [
        ['x', 'y', 'x'],
        ['x', 'y', 'X'],
        ['x', 'clear', 'x'],
        ['y', 'bad x', 'y'],
        ['y', 'x', 'refused y'],
      ],
    ],
  ])(
    'starting from %s',
    async (_label, start, longer) => {
      const wrong: string[] = [];
      for (const sequence of [...PAIRS, ...longer]) {
        const { outcome, left } = await run(start, sequence);
        if (outcome !== 'ok') wrong.push(`${sequence.join(', ')}: ${outcome}`);
        // The bridge is the app's own: destroy() drops what the table made.
        if (left.length > 0) wrong.push(`${sequence.join(', ')}: left ${left.join()}`);
      }
      expect(wrong).toEqual([]);
    },
    30_000,
  );
});

describe('a table loaded again under its name in other letter case', () => {
  it('shows the new rows, and drops the table once', async () => {
    const bridge = await realBridge();
    const table = await mount(bridge);
    await load(table, 'Orders', 2);
    await load(table, 'orders', 3);
    expect(table.state.tableName.get()).toBe('orders');
    await expect(table.actions.getColumnValues('id')).resolves.toHaveLength(3);
    // DuckDB holds one table, under the name that made it.
    expect((await objects()).map((name) => name.toLowerCase())).toEqual(['orders']);
    await table.destroy();
    expect(await objects()).toEqual([]);
    bridge.terminate();
  });

  it('but not one that differs in a letter DuckDB tells apart', async () => {
    const bridge = await realBridge();
    const table = await mount(bridge);
    await load(table, 'É', 2);
    await load(table, 'é', 3);
    expect(await objects()).toEqual(['é']);
    await table.destroy();
    bridge.terminate();
  });
});
