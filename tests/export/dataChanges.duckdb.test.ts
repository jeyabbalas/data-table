/**
 * Exports of a table whose data changes while they run, on real DuckDB.
 *
 * A CSV or JSON export, and a copy, read 10,000 rows at a time, and find the
 * table by its name each time. A load under the same name, or a derived
 * column replaced, between two reads put rows of both in one file.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { StateActions } from '@/core/Actions';
import { ExportError } from '@/core/errors';
import { createTableState, type TableState } from '@/core/State';
import { UndoManager } from '@/core/UndoManager';
import type { WorkerBridge } from '@/data/WorkerBridge';
import { copyRowsToClipboard } from '@/export/Clipboard';
import { exportFromState, exportToCSV } from '@/export/CSVExport';
import { BATCH_SIZE } from '@/export/ExportQuery';
import { exportJSONFromState } from '@/export/JSONExport';
import { exportParquetFromState } from '@/export/ParquetExport';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../helpers/duckdbNode';
import { makeNodeBridge } from '../helpers/nodeBridge';

/** Three reads of an export: two full ones and the rest. */
const ROWS = 2 * BATCH_SIZE + 500;

let harness: NodeDuckDBHarness;
let bridge: WorkerBridge;
let state: TableState;
let actions: StateActions;
/** Run once, right after the export's read of this number (1 for the first) has its rows. */
let afterRead: { read: number; change: () => unknown } | null;
/** The reads exports have sent so far. */
let reads: number;

const csvOf = (src: string, rows = ROWS): string =>
  ['id,src', ...Array.from({ length: rows }, (_, i) => `${i},${src}`)].join('\n');

const load = (src: string, tableName = 'orders', rows = ROWS): Promise<void> =>
  actions.loadData(csvOf(src, rows), { format: 'csv', tableName });

/** How many rows of a CSV hold each value of the column `name`. */
function countBy(csv: string, name = 'src', delimiter = ','): Record<string, number> {
  const [header, ...lines] = csv.split('\n').map((line) => line.split(delimiter));
  const at = header!.indexOf(name);
  const counts: Record<string, number> = {};
  for (const line of lines) counts[line[at]!] = (counts[line[at]!] ?? 0) + 1;
  return counts;
}

beforeAll(async () => {
  harness = await createNodeDuckDB();
}, 60_000);

afterAll(async () => {
  await harness?.cleanup();
});

beforeEach(async () => {
  bridge = makeNodeBridge(harness.conn, harness.db);
  afterRead = null;
  reads = 0;
  const query = bridge.query.bind(bridge);
  bridge.query = (async <T>(sql: string) => {
    const isRead = /"__rowid__" IN \(SELECT/.test(sql);
    const read = isRead ? ++reads : 0;
    const rows = await query<T>(sql);
    if (isRead && afterRead?.read === read) {
      const { change } = afterRead;
      afterRead = null;
      await change();
    }
    return rows;
  }) as WorkerBridge['query'];
  state = createTableState();
  actions = new StateActions(state, bridge, new UndoManager());
  await load('old');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const expectStopped = (run: Promise<unknown>) =>
  expect(run).rejects.toSatisfy(
    (error) => error instanceof ExportError && error.code === 'EXPORT_DATA_CHANGED',
  );

describe('an export stops when', () => {
  it('a load replaces the table under its name', async () => {
    afterRead = { read: 1, change: () => load('new') };
    await expectStopped(exportFromState(state, bridge));

    afterRead = { read: reads + 1, change: () => load('newer') };
    await expectStopped(exportJSONFromState(state, bridge));
    afterRead = { read: reads + 1, change: () => load('newest') };
    await expectStopped(exportJSONFromState(state, bridge, { format: 'ndjson' }));
  });

  it('a load replaces the table during a copy or an export of selected rows', async () => {
    const writeText = vi.fn();
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    const positions = Array.from({ length: ROWS }, (_, i) => i);
    afterRead = { read: 1, change: () => load('new') };
    await expectStopped(copyRowsToClipboard(positions, state, bridge));
    expect(writeText).not.toHaveBeenCalled();

    state.selectedRows.set(new Set(positions));
    afterRead = { read: reads + 1, change: () => load('newer') };
    await expectStopped(exportFromState(state, bridge, { scope: 'selected' }));
  });

  it('a shorter table takes its place, which looked like the end of the file', async () => {
    afterRead = { read: 1, change: () => load('new', 'orders', 10) };
    await expectStopped(exportFromState(state, bridge));
  });

  it('a load replaces the table under another name, and the old one is dropped', async () => {
    afterRead = {
      read: 1,
      change: async () => {
        await load('new', 'orders_2');
        await harness.conn.query('DROP TABLE "orders"');
      },
    };
    const run = exportFromState(state, bridge);
    await expectStopped(run);
    // DuckDB's own reason is kept.
    await expect(run).rejects.toHaveProperty(
      'cause.message',
      expect.stringMatching(/orders does not exist/),
    );
  });

  it('the table is emptied', async () => {
    afterRead = { read: 1, change: () => actions.clearData() };
    await expectStopped(exportFromState(state, bridge));
  });

  it.each([
    [
      'replaced',
      () =>
        actions.replaceDerivedColumn('v', { kind: 'expression', name: 'v', expression: `'two'` }),
    ],
    [
      'renamed',
      () =>
        actions.updateDerivedColumn('v', { kind: 'expression', name: 'w', expression: `'two'` }),
    ],
    ['removed', () => actions.removeDerivedColumn('v')],
    ['taken back by an undo', () => actions.undo()],
    ['taken back by a reset', () => actions.resetToInitial()],
  ])('a derived column is %s', async (_, change) => {
    await actions.addDerivedColumn({ kind: 'expression', name: 'v', expression: `'one'` });
    afterRead = { read: reads + 1, change };
    await expectStopped(exportFromState(state, bridge));
  });

  it('it began while a derived column was being replaced', async () => {
    await actions.addDerivedColumn({ kind: 'expression', name: 'v', expression: `'one'` });
    // The view is changed, and the change still has DuckDB's answer to wait for.
    let replaced: Promise<unknown> | undefined;
    afterRead = {
      read: 1,
      change: () => {
        replaced = actions.replaceDerivedColumn('v', {
          kind: 'expression',
          name: 'v',
          expression: `'two'`,
        });
      },
    };
    const before = exportFromState(state, bridge, { columns: ['v'] });
    await expectStopped(before);
    await expectStopped(exportFromState(state, bridge, { columns: ['v'] }));
    await replaced;
    expect(countBy(await exportFromState(state, bridge, { columns: ['v'] }), 'v')).toEqual({
      two: ROWS,
    });
  });
});

describe('an export goes on when', () => {
  it('a derived column is added, which changes no value it reads', async () => {
    afterRead = {
      read: 1,
      change: () =>
        actions.addDerivedColumn({ kind: 'expression', name: 'v', expression: `'one'` }),
    };
    expect(countBy(await exportFromState(state, bridge))).toEqual({ old: ROWS });

    afterRead = {
      read: reads + 1,
      change: () =>
        actions.addDerivedColumn({ kind: 'expression', name: 'w', expression: `'one'` }),
    };
    expect(countBy(await exportFromState(state, bridge), 'v')).toEqual({ one: ROWS });
    expect(state.derivedColumns.get().map((c) => c.name)).toEqual(['v', 'w']);
  });

  it('the filters, the sort, the selection or the columns shown change', async () => {
    afterRead = {
      read: 1,
      change: async () => {
        actions.loadFilterPreset([
          { type: 'raw-sql', column: '__raw_sql_x__', id: 'x', sql: '"id" < 3' },
        ]);
        actions.toggleSort('id');
        actions.selectRow(2);
        actions.hideColumn('src');
        await new Promise((resolve) => setTimeout(resolve, 50));
      },
    };
    expect(countBy(await exportFromState(state, bridge))).toEqual({ old: ROWS });
    expect(state.filters.get()).toHaveLength(1);
  });

  it('its one read has the rows already', async () => {
    await load('old', 'orders', 500);
    afterRead = { read: reads + 1, change: () => load('new') };
    expect(countBy(await exportFromState(state, bridge))).toEqual({ old: 500 });
    expect(state.totalRows.get()).toBe(ROWS);
  });

  it('it is a Parquet file, which one statement writes', async () => {
    const file = exportParquetFromState(state, bridge);
    await load('new');
    const { rowCount } = await bridge.loadData((await file).slice().buffer, {
      format: 'parquet',
      tableName: 'back',
    });
    expect(rowCount).toBe(ROWS);
    const src = await harness.conn.query('SELECT DISTINCT src FROM back');
    expect(src.toArray().map((row) => row.toJSON())).toEqual([{ src: 'old' }]);
  });

  it('it was given the table as plain values, which say nothing of a change', async () => {
    afterRead = { read: 1, change: () => load('new') };
    const csv = await exportToCSV(
      'orders',
      {},
      {
        bridge,
        filters: [],
        sortColumns: [],
        selectedRows: new Set(),
        columnOrder: state.columnOrder.get(),
        schema: state.schema.get(),
      },
    );
    expect(countBy(csv)).toEqual({ old: BATCH_SIZE, new: ROWS - BATCH_SIZE });
  });
});

it('an export after the change holds the new data alone', async () => {
  await load('new');
  expect(countBy(await exportFromState(state, bridge))).toEqual({ new: ROWS });
});
