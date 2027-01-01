/**
 * @vitest-environment jsdom
 *
 * What the worker has to say about a load that succeeded reaches the app as
 * a `warning` event, before the load's `loadComplete`.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';

import { createDataTable, type DataTable } from '@/index';
import type { WorkerBridge } from '@/data/WorkerBridge';

import { createNodeDuckDB, type NodeDuckDBHarness } from './helpers/duckdbNode';
import { makeNodeBridge } from './helpers/nodeBridge';

let harness: NodeDuckDBHarness;
let table: DataTable | undefined;

beforeAll(async () => {
  // Or the first `warning` listener hears that it is missing.
  document.documentElement.style.setProperty('--dt-stylesheet-loaded', '1');
  if (!window.ResizeObserver) {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
  harness = await createNodeDuckDB();
}, 30_000);

afterEach(async () => {
  await table?.destroy();
  document.body.innerHTML = '';
});

afterAll(async () => {
  await harness?.cleanup();
});

const bridge = (): WorkerBridge =>
  ({
    ...makeNodeBridge(harness.conn, harness.db),
    initialize: async () => {},
    isInitialized: () => true,
    clearQueryCache: () => {},
    terminate: () => {},
    dropTable: async (name: string) => {
      await harness.conn.query(`DROP TABLE IF EXISTS "${name}"`);
    },
  }) as unknown as WorkerBridge;

describe('load warnings', () => {
  it('reports a guessed encoding, with the rows it gave already in the table', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    table = await createDataTable({
      container,
      bridge: bridge(),
      persistence: false,
      visualizations: false,
    });
    const { state } = table;
    const events: unknown[] = [];
    table.on('loadComplete', ({ tableName }) => events.push(`loadComplete ${tableName}`));
    table.on('warning', ({ code, details }) =>
      events.push({ code, details, rows: state.totalRows.get() }),
    );
    // "name\nAndré\n" as Excel for Windows saves it: 0xE9 is "é".
    const file = new File([new Uint8Array([...Buffer.from('name\nAndr'), 0xe9, 0x0a])], 'a.csv');

    await table.loadData(file, { tableName: 'people' });

    expect(events).toEqual([
      {
        code: 'LOAD_ENCODING_GUESSED',
        details: { tableName: 'people', encoding: 'windows-1252' },
        rows: 1,
      },
      'loadComplete people',
    ]);
    expect(await table.actions.getColumnValues('name')).toEqual(['André']);

    events.length = 0;
    await table.loadData(file, {
      tableName: 'people',
      sourceOptions: { csv: { encoding: 'windows-1252' } },
    });
    expect(events).toEqual(['loadComplete people']);
  });

  it('reports title lines left out and short rows filled, one event each', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    table = await createDataTable({
      container,
      bridge: bridge(),
      persistence: false,
      visualizations: false,
    });
    const warnings: unknown[] = [];
    table.on('warning', ({ code, message, details }) => warnings.push({ code, message, details }));

    const text = ['Report 2024', 'id,n,v', '1,2,3', '4,5', '6,7,8', '9,10'].join('\n');
    await table.loadData(new File([text], 'report.csv'), { tableName: 'report' });

    expect(table.state.totalRows.get()).toBe(4);
    expect(await table.actions.getColumnValues('v')).toEqual([3, null, 8, null]);
    expect(warnings).toEqual([
      {
        code: 'LOAD_LINES_SKIPPED',
        message:
          'Left out the first line of the CSV, which does not fit the rows below. ' +
          'Say how many lines to skip with sourceOptions.csv.skip, 0 for none.',
        details: { tableName: 'report', lines: 1 },
      },
      {
        code: 'LOAD_ROWS_PADDED',
        message:
          '2 rows of the CSV have fewer fields than others. The fields missing at the end are null.',
        details: { tableName: 'report', rows: 2 },
      },
    ]);
  });
});
