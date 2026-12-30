/**
 * @vitest-environment jsdom
 *
 * Chart queries nobody needs.
 *
 * Taking the last filter off draws the unfiltered data each header chart
 * holds, and asks DuckDB for none of it again: at 5 million rows and 10
 * charts that took 6.8 s. The charts read the table again when it may have
 * changed since, which the library cannot see: an app changes it with SQL of
 * its own.
 *
 * Data that goes, for a load or a clear, is not charted once more first: the
 * worker answers one query at a time, and a 3-row CSV over 4 million rows
 * waited 1.5 s behind four of them.
 *
 * Through `createDataTable` and a real `WorkerBridge`, whose worker is a mock
 * that runs what it is sent on real DuckDB.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  createDataTable,
  StatsPanelRegistry,
  type CreateDataTableOptions,
  type DataTable,
} from '@/index';
import type { Filter } from '@/core/types';
import { WorkerBridge } from '@/data/WorkerBridge';
import { BaseStatsPanel } from '@/visualizations/BaseStatsPanel';
import type { LoadPayload, QueryPayload } from '@/worker/types';

import { createNodeDuckDB, type NodeDuckDBHarness } from './helpers/duckdbNode';
import { createMockWorker } from './helpers/mockWorker';
import { makeNodeBridge } from './helpers/nodeBridge';

const originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
const originalGetContext = HTMLCanvasElement.prototype.getContext;

let harness: NodeDuckDBHarness;
let parquet: Uint8Array;
const tables: DataTable[] = [];
const bridges: WorkerBridge[] = [];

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
  const context = new Proxy({} as Record<string, unknown>, {
    get: (target, name: string) =>
      name === 'measureText'
        ? (text: string) => ({ width: text.length * 5 })
        : (target[name] ??= vi.fn()),
  });
  HTMLCanvasElement.prototype.getContext = vi.fn().mockReturnValue(context) as never;

  harness = await createNodeDuckDB();
  // A column for each kind of header chart, all growing with `id`.
  parquet = await makeNodeBridge(harness.conn, harness.db).exportToBuffer(
    `SELECT i::INTEGER AS id, i * 1.5::DOUBLE AS price, (i // 40)::INTEGER AS few,
            TIMESTAMP '2020-01-01' + INTERVAL 1 DAY * i AS seen,
            TIME '00:00:00' + INTERVAL 5 MINUTE * i AS at,
            INTERVAL 1 HOUR * i AS took,
            'c' || (i // 50) AS country,
            CASE WHEN i % 4 = 0 THEN NULL ELSE [i, i + 1] END AS tags
     FROM range(200) r(i)`,
    'parquet',
  );
}, 30_000);

afterAll(async () => {
  if (originalClientHeight) {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight);
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
  }
  HTMLCanvasElement.prototype.getContext = originalGetContext;
  await harness?.cleanup();
});

afterEach(async () => {
  for (const table of tables.splice(0)) await table.destroy();
  for (const bridge of bridges.splice(0)) bridge.terminate();
  document.body.innerHTML = '';
});

/** A bridge over the Node DuckDB, and the SQL its worker is sent, `LOAD` for a load. */
async function duckdbBridge(): Promise<{ bridge: WorkerBridge; sent: string[] }> {
  const duckdb = makeNodeBridge(harness.conn, harness.db);
  const sent: string[] = [];
  const mock = createMockWorker({
    onMessage: (msg) => {
      const answer = async (): Promise<unknown> => {
        if (msg.type === 'load') {
          const { data, ...options } = msg.payload as LoadPayload;
          return duckdb.loadData(data, options);
        }
        const { sql } = msg.payload as QueryPayload;
        return { rows: await duckdb.query(sql) };
      };
      if (msg.type !== 'query' && msg.type !== 'load') return undefined;
      sent.push(msg.type === 'load' ? 'LOAD' : (msg.payload as QueryPayload).sql);
      void answer().then(
        (payload) => mock.sendFromWorker({ id: msg.id, type: 'result', payload }),
        (error: Error) =>
          mock.sendFromWorker({ id: msg.id, type: 'error', payload: { message: error.message } }),
      );
      return undefined;
    },
  });
  const bridge = new WorkerBridge({ workerFactory: () => mock.worker });
  bridges.push(bridge);
  await bridge.initialize();
  return { bridge, sent };
}

async function mount(
  bridge: WorkerBridge,
  tableName: string,
  options: Partial<CreateDataTableOptions> = {},
): Promise<DataTable> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const table = await createDataTable({
    container,
    bridge,
    persistence: false,
    presets: false,
    source: new Blob([parquet as BlobPart]),
    sourceFormat: 'parquet',
    tableName,
    ...options,
  });
  tables.push(table);
  return table;
}

/** What each header says under its chart. */
const headers = (table: DataTable): Record<string, string> =>
  Object.fromEntries(
    [...table.container.getElement().querySelectorAll<HTMLElement>('.dt-col-header')].map(
      (header) => [
        header.dataset.column!,
        header.querySelector('.dt-col-stats')?.textContent ?? '',
      ],
    ),
  );

/** What was sent for a table's charts: its reads but the grid's, which name `__rowid__`. */
const chartQueries = (sent: string[], tableName: string): string[] =>
  sent.filter((sql) => sql.includes(`"${tableName}"`) && !sql.includes('"__rowid__"'));

const FEW: Filter = { type: 'range', column: 'id', min: 10, max: 29, maxInclusive: true };

/** Filter to 20 rows, and wait until every header says so. */
async function filter(table: DataTable): Promise<void> {
  table.actions.addFilter(FEW);
  await vi.waitFor(() => {
    for (const text of Object.values(headers(table))) expect(text).toContain('20 / 200 rows');
  });
}

/** Take the filters off, and wait until every header says so. */
async function clear(table: DataTable): Promise<void> {
  table.actions.clearFilters();
  await vi.waitFor(() => {
    for (const text of Object.values(headers(table))) expect(text).toMatch(/^200 rows/);
  });
  // Longer than a query takes here.
  await new Promise((resolve) => setTimeout(resolve, 50));
}

describe('taking the last filter off', () => {
  it('sends no chart query, and draws what each chart drew before the filter', async () => {
    const { bridge, sent } = await duckdbBridge();
    const table = await mount(bridge, 'clear_a');
    const before = headers(table);
    expect(Object.keys(before)).toHaveLength(8);

    await filter(table);
    expect(headers(table)).not.toEqual(before);
    // Neither a sort nor another filter changes the table.
    table.actions.toggleSort('price');
    table.actions.addFilter({ type: 'set', column: 'country', values: ['c0'] });
    await vi.waitFor(() => expect(headers(table).price).toMatch(/^20 \/ 200 rows/));

    sent.length = 0;
    await clear(table);
    expect(chartQueries(sent, 'clear_a')).toEqual([]);
    expect(headers(table)).toEqual(before);

    // And again: what was drawn is still held.
    await filter(table);
    sent.length = 0;
    await clear(table);
    expect(chartQueries(sent, 'clear_a')).toEqual([]);
    expect(headers(table)).toEqual(before);
  });

  it('keeps what the charts hold when another table on the bridge loads or is cleared', async () => {
    const { bridge, sent } = await duckdbBridge();
    const table = await mount(bridge, 'clear_b');
    const before = headers(table);
    await filter(table);
    const other = await mount(bridge, 'clear_c');
    await other.loadData(new Blob([parquet as BlobPart]), {
      sourceFormat: 'parquet',
      tableName: 'clear_d',
    });
    await other.clearSession();

    sent.length = 0;
    await clear(table);
    expect(chartQueries(sent, 'clear_b')).toEqual([]);
    expect(headers(table)).toEqual(before);
  });

  it.each([
    [
      'its own SQL and clearQueryCache()',
      async (bridge: WorkerBridge, name: string) => {
        // SQL the bridge cannot tell from a read.
        await bridge.query(`SELECT 1; UPDATE "${name}" SET price = price + 1000`);
        bridge.clearQueryCache();
      },
    ],
    [
      'its own SQL alone',
      async (bridge: WorkerBridge, name: string) => {
        await bridge.query(`UPDATE "${name}" SET price = price + 1000`);
      },
    ],
  ])('reads the table again after an app changed it with %s', async (_how, change) => {
    const { bridge, sent } = await duckdbBridge();
    const table = await mount(bridge, 'clear_e');
    expect(headers(table).price).toMatch(/min 0 .* max 298\.5$/);
    await filter(table);
    await change(bridge, 'clear_e');

    sent.length = 0;
    await clear(table);
    expect(chartQueries(sent, 'clear_e').some((sql) => sql.includes('"price"'))).toBe(true);
    expect(headers(table).price).toMatch(/min 1,000 .* max 1,298\.5$/);

    // From then on it holds the new data.
    const after = headers(table);
    await filter(table);
    sent.length = 0;
    await clear(table);
    expect(chartQueries(sent, 'clear_e')).toEqual([]);
    expect(headers(table)).toEqual(after);
  });

  it('draws an edited derived column as edited', async () => {
    const { bridge } = await duckdbBridge();
    const table = await mount(bridge, 'clear_f');
    const define = (expression: string) =>
      ({ kind: 'expression', name: 'twice', expression }) as const;
    expect(await table.actions.addDerivedColumn(define('id * 2'))).toMatchObject({
      success: true,
    });
    await vi.waitFor(() => expect(headers(table).twice).toMatch(/max 398$/));
    await filter(table);
    expect(await table.actions.updateDerivedColumn('twice', define('id * 2 + 1'))).toMatchObject({
      success: true,
    });
    await clear(table);
    await vi.waitFor(() => expect(headers(table).twice).toMatch(/min 1 .* max 399$/));
  });
});

describe('data that goes', () => {
  /** A stats panel that counts the filter changes it is told of. */
  class CountingPanel extends BaseStatsPanel {
    static updates = 0;
    update(): void {}
    override async updateFilters(filters: Filter[]): Promise<void> {
      await super.updateFilters(filters);
      CountingPanel.updates++;
    }
  }

  const withPanels = (): Partial<CreateDataTableOptions> => {
    const statsPanelRegistry = new StatsPanelRegistry();
    statsPanelRegistry.register({
      name: 'counting',
      isApplicable: (type) => type === 'float',
      constructor: CountingPanel,
    });
    CountingPanel.updates = 0;
    return { statsPanelRegistry };
  };

  it.each([
    ['without a filter', []],
    ['with one', [FEW]],
  ])('is not charted once more before a load replaces it, %s', async (_how, filters) => {
    const { bridge, sent } = await duckdbBridge();
    const table = await mount(bridge, 'goes_a', withPanels());
    for (const filter of filters) table.actions.addFilter(filter);
    await vi.waitFor(() =>
      expect(headers(table).id).toMatch(filters.length ? /^20 \/ 200 rows/ : /^200 rows/),
    );
    await new Promise((resolve) => setTimeout(resolve, 50));
    CountingPanel.updates = 0;

    sent.length = 0;
    await table.loadData('a,b\n1,x\n2,y\n3,z\n', { sourceFormat: 'csv', tableName: 'goes_b' });
    expect(sent).toContain('LOAD');
    expect(chartQueries(sent, 'goes_a').filter((sql) => !sql.startsWith('DROP'))).toEqual([]);
    expect(CountingPanel.updates).toBe(0);
    await vi.waitFor(() => expect(headers(table).a).toMatch(/^3 rows/));
  });

  it('is not charted once more as it is cleared, which failed', async () => {
    const { bridge, sent } = await duckdbBridge();
    const table = await mount(bridge, 'goes_c', withPanels());
    await table.actions.addDerivedColumn({
      kind: 'expression',
      name: 'twice',
      expression: 'id * 2',
    });
    await vi.waitFor(() => expect(headers(table).twice).toMatch(/max 398$/));
    const errors: string[] = [];
    table.on('error', ({ error }) => errors.push(error.message));
    CountingPanel.updates = 0;

    sent.length = 0;
    await table.clearSession();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(sent.filter((sql) => sql.trimStart().startsWith('SELECT'))).toEqual([]);
    expect(errors).toEqual([]);
    expect(CountingPanel.updates).toBe(0);
  });

  it('raises no error for the charts a filter change had fetching as it is cleared', async () => {
    const { bridge } = await duckdbBridge();
    const table = await mount(bridge, 'goes_d');
    // Its view goes with the clear, before the second query of each chart.
    await table.actions.addDerivedColumn({
      kind: 'expression',
      name: 'twice',
      expression: 'id * 2',
    });
    await vi.waitFor(() => expect(headers(table).twice).toMatch(/max 398$/));
    const errors: string[] = [];
    table.on('error', ({ error }) => errors.push(error.message));

    table.actions.addFilter(FEW);
    await table.clearSession();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(errors).toEqual([]);
  });
});
