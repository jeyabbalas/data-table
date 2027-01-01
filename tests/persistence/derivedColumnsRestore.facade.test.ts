/**
 * @vitest-environment jsdom
 *
 * A derived column of a saved session that does not come back is reported
 * with a `warning` event, `DERIVED_COLUMN_NOT_RESTORED`, that says which and
 * why. Only the console told, and the next save left the column out.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { createDataTable, type DataTable } from '@/index';
import { QueryError } from '@/core/errors';
import type { ColumnSchema } from '@/core/types';
import type { WorkerBridge } from '@/data/WorkerBridge';
import type { SessionStore } from '@/persistence/SessionStore';
import { SNAPSHOT_VERSION, type SessionSnapshot } from '@/persistence/types';

beforeAll(() => {
  // Or the first `warning` listener hears that it is missing.
  document.documentElement.style.setProperty('--dt-stylesheet-loaded', '1');
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

const schema: ColumnSchema[] = [
  { name: 'id', type: 'integer', nullable: false, originalType: 'INTEGER' },
];

/** A bridge whose DuckDB lacks a column `missing`. */
function makeBridge(): WorkerBridge {
  return {
    initialize: vi.fn().mockResolvedValue(undefined),
    query: vi.fn(async (sql: string) => {
      if (sql.includes('missing')) {
        throw new QueryError('Binder Error: Referenced column "missing" not found', {
          code: 'QUERY_RUNTIME',
        });
      }
      return sql.startsWith('DESCRIBE') ? [{ column_name: 'v', column_type: 'INTEGER' }] : [];
    }),
    loadData: vi.fn().mockResolvedValue({ tableName: 'A', rowCount: 0, schema }),
    exportToBuffer: vi.fn().mockResolvedValue(new Uint8Array()),
    clearQueryCache: vi.fn(),
    terminate: vi.fn(),
    isInitialized: vi.fn().mockReturnValue(true),
  } as unknown as WorkerBridge;
}

const snapshot: SessionSnapshot = {
  version: SNAPSHOT_VERSION,
  timestamp: 0,
  tableName: 'A',
  filters: [],
  sortColumns: [],
  visibleColumns: ['id', 'fine', 'lost'],
  columnOrder: ['id', 'fine', 'lost'],
  columnWidths: {},
  pinnedColumns: [],
  hiddenColumnInfo: {},
  derivedColumns: [
    { kind: 'expression', name: 'lost', expression: 'missing + 1' },
    { kind: 'expression', name: 'fine', expression: 'id + 1' },
  ],
};

let table: DataTable | undefined;

afterEach(async () => {
  await table?.destroy();
  table = undefined;
  document.body.innerHTML = '';
  vi.restoreAllMocks();
});

describe('a derived column a reload cannot bring back', () => {
  it('is reported with a warning event, and in the console', async () => {
    const consoleWarn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const container = document.createElement('div');
    document.body.appendChild(container);
    const store = {
      open: vi.fn().mockResolvedValue(true),
      save: vi.fn().mockResolvedValue(undefined),
      saveSync: vi.fn(),
      load: vi.fn().mockResolvedValue(snapshot),
      delete: vi.fn().mockResolvedValue(undefined),
      list: vi.fn().mockResolvedValue([]),
      close: vi.fn(),
    } as unknown as SessionStore;
    table = await createDataTable({
      container,
      bridge: makeBridge(),
      persistence: { sessionStore: store },
      visualizations: false,
    });
    const warnings: { payload: unknown; visible: string[] }[] = [];
    table.on('warning', (payload) =>
      warnings.push({ payload, visible: table!.state.visibleColumns.get() }),
    );
    consoleWarn.mockClear();

    await table.loadData(new File([''], 'a.csv'), { tableName: 'A' });

    expect(warnings).toEqual([
      {
        payload: {
          code: 'DERIVED_COLUMN_NOT_RESTORED',
          message:
            'The derived column "lost" was not restored: Binder Error: Referenced column "missing" not found',
          details: {
            column: 'lost',
            reason: 'Binder Error: Referenced column "missing" not found',
            code: 'EXPRESSION_INVALID',
          },
        },
        // Told once the rest of the session is back.
        visible: ['id', 'fine'],
      },
    ]);
    expect(consoleWarn).toHaveBeenCalledWith(
      expect.stringContaining('"lost"'),
      expect.any(QueryError),
    );
  });
});
