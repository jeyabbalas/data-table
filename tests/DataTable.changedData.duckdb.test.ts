/**
 * @vitest-environment jsdom
 *
 * A saved session over data that has changed since, through
 * `createDataTable` against real DuckDB and IndexedDB.
 *
 * A session is found by the table's name, and its vector columns and the
 * annotations of its rows and cells go by row number.
 */
import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { exportFromState } from '@/advanced';
import { createDataTable, quoteIdentifier, type DataTable } from '@/index';
import type { TableEvents } from '@/core/TableEvents';
import type { WorkerBridge } from '@/data/WorkerBridge';
import { createNodeDuckDB, type NodeDuckDBHarness } from './helpers/duckdbNode';
import { makeNodeBridge } from './helpers/nodeBridge';

const originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');

let harness: NodeDuckDBHarness;
let names = 0;
let tableName = '';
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
  // Without it, every table warns that the stylesheet is missing.
  document.documentElement.style.setProperty('--dt-stylesheet-loaded', '1');
  harness = await createNodeDuckDB();
}, 30_000);

afterAll(async () => {
  document.documentElement.style.removeProperty('--dt-stylesheet-loaded');
  if (originalClientHeight) {
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight);
  } else {
    Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
  }
  await harness.cleanup();
});

beforeEach(() => {
  tableName = `changed_${++names}`;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(async () => {
  for (const table of tables.splice(0)) await table.destroy();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

const csv = (...rows: string[]) => rows.join('\n');

interface Visit {
  table: DataTable;
  warnings: TableEvents['warning'][];
}

/** Open the page on `source`, under the test's table name. */
async function visit(source: string): Promise<Visit> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const bridge = {
    ...makeNodeBridge(harness.conn, harness.db),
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
    source: new Blob([source]),
    sourceFormat: 'csv',
    tableName,
  });
  tables.push(table);
  const warnings: TableEvents['warning'][] = [];
  table.on('warning', (warning) => warnings.push(warning));
  await Promise.resolve();
  return { table, warnings };
}

/** Leave the page, which saves the session. */
async function leave({ table }: Visit): Promise<void> {
  tables.splice(tables.indexOf(table), 1);
  await table.destroy();
}

describe('data that gained a column', () => {
  const before = csv('id,x', '1,10', '2,20', '3,30');
  const after = csv('id,x,city', '1,10,NY', '2,20,LA', '3,30,SF');

  it('keeps it within reach through the undo steps saved before', async () => {
    const first = await visit(before);
    first.table.actions.setSort([{ column: 'x', direction: 'desc' }]);
    await leave(first);

    const { table } = await visit(after);
    expect(table.state.columnOrder.get()).toEqual(['__rowid__', 'id', 'x', 'city']);
    expect(await table.actions.undo()).toBe(true);
    expect(table.state.sortColumns.get()).toEqual([]);

    expect(table.state.columnOrder.get()).toEqual(['__rowid__', 'id', 'x', 'city']);
    table.actions.showColumn('city');
    expect(table.state.visibleColumns.get()).toEqual(['id', 'x', 'city']);
    const exported = await exportFromState(table.state, table.bridge, { columns: 'all' });
    expect(exported.split(/\r?\n/)[0]).toBe('id,x,city');
  });
});
