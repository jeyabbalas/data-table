/**
 * @vitest-environment jsdom
 *
 * A table loaded without a `tableName` gets one the loader makes up, new at
 * each visit: a session saved under it is one no later visit asks for. None
 * is saved, and those that earlier versions stored are deleted, once for
 * each page load.
 */
import 'fake-indexeddb/auto';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WorkerBridge } from '@/data/WorkerBridge';
import { generateTableName, isGeneratedTableName } from '@/core/tableNames';
import {
  annotationFile,
  deleteDatabase,
  plant,
  plantRecord,
  rawAnnotations,
  rawChunks,
  rawSession,
  schema,
  sessionSnapshot,
} from '../helpers/sessionDatabases';

const GENERATED = [
  'table_1_1767052800000',
  'json_table_2_1767052800000',
  'parquet_table_13_1767052800000',
];
const APPS = ['t', 'table_1', 'table_1_2', 'table_2025_20251230', 'my_table_1_1767052800000'];

beforeAll(() => {
  if (!window.ResizeObserver) {
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  }
});

function makeBridge(tableName: string): WorkerBridge {
  return {
    initialize: vi.fn().mockResolvedValue(undefined),
    query: vi.fn().mockResolvedValue([]),
    loadData: vi.fn().mockResolvedValue({ tableName, rowCount: 0, schema }),
    exportToBuffer: vi.fn().mockResolvedValue(new Uint8Array()),
    clearQueryCache: vi.fn(),
    terminate: vi.fn(),
    isInitialized: vi.fn().mockReturnValue(true),
  } as unknown as WorkerBridge;
}

/** The library as a page load has it: its modules run anew. */
async function newPage(): Promise<typeof import('@/index')> {
  vi.resetModules();
  return import('@/index');
}

/** Mount a table the worker loads as `tableName`. */
function mount(
  lib: typeof import('@/index'),
  tableName: string,
  options: Partial<Parameters<typeof lib.createDataTable>[0]> = {},
) {
  return lib.createDataTable({
    container: document.body.appendChild(document.createElement('div')),
    source: 'id,name\n',
    bridge: makeBridge(tableName),
    visualizations: false,
    ...options,
  });
}

beforeEach(async () => {
  await deleteDatabase('dt-sessions');
  await deleteDatabase('dt-annotations');
});

afterEach(() => {
  document.body.replaceChildren();
});

describe('generated table names', () => {
  it('are told from names an app gives', () => {
    for (const kind of ['table', 'json_table', 'parquet_table'] as const) {
      const names = [generateTableName(kind), generateTableName(kind)];
      expect(new Set(names).size).toBe(2);
      for (const name of names) {
        expect(name.startsWith(`${kind}_`)).toBe(true);
        expect(isGeneratedTableName(name)).toBe(true);
      }
    }
    expect(GENERATED.filter(isGeneratedTableName)).toEqual(GENERATED);
    expect(APPS.filter(isGeneratedTableName)).toEqual([]);
  });
});

describe('a table without a tableName', () => {
  it('saves no session, and says that persistence is not active', async () => {
    const lib = await newPage();
    const table = await mount(lib, GENERATED[0]!);
    expect(table.isPersistenceActive()).toBe(false);
    table.actions.setSort([{ column: 'id', direction: 'desc' }]);
    table.annotations.add({ scope: 'row', rowId: 1, severity: 'error', message: 'm' });
    await table.destroy(); // Saves what is pending.
    expect(await rawSession(GENERATED[0]!)).toBeUndefined();
    expect(await rawAnnotations(GENERATED[0]!)).toBeUndefined();
  });

  it('saves one once data is loaded under a name', async () => {
    const lib = await newPage();
    const table = await mount(lib, GENERATED[0]!);
    vi.mocked(table.bridge.loadData).mockResolvedValue({
      tableName: 'named',
      rowCount: 0,
      schema,
    } as never);
    await table.loadData('id,name\n', { tableName: 'named' });
    expect(table.isPersistenceActive()).toBe(true);
    table.actions.setSort([{ column: 'id', direction: 'desc' }]);
    await table.destroy();
    expect((await rawSession('named'))?.['sortColumns']).toEqual([
      { column: 'id', direction: 'desc' },
    ]);
  });

  it('is still given to a store of the app’s own, which may keep it under a key of its own', async () => {
    const lib = await newPage();
    const saveSync = vi.fn();
    class OneSession extends lib.SessionStore {
      override saveSync = saveSync;
    }
    const store = new OneSession();
    await store.open();
    const table = await mount(lib, GENERATED[0]!, { persistence: { sessionStore: store } });
    expect(table.isPersistenceActive()).toBe(true);
    table.actions.setSort([{ column: 'id', direction: 'desc' }]);
    await table.destroy();
    expect(saveSync).toHaveBeenCalledTimes(1);
    store.close();
  });
});

describe('sessions stored under generated names', () => {
  async function plantAll(): Promise<void> {
    for (const tableName of [...GENERATED, ...APPS]) {
      await plant('dt-sessions', sessionSnapshot({ tableName }));
      await plantRecord(tableName, `owner of ${tableName}`, annotationFile(3));
    }
    // Annotations whose session went before them.
    await plantRecord('table_9_1767052800000', 'owner', annotationFile(3));
  }

  it('are deleted with their annotations when a page opens the store, and no others', async () => {
    await plantAll();
    const { SessionStore } = await newPage();
    const store = new SessionStore();
    await store.open();
    await vi.waitFor(async () =>
      expect(await rawAnnotations('table_9_1767052800000')).toBeUndefined(),
    );
    for (const tableName of GENERATED) {
      expect(await rawSession(tableName)).toBeUndefined();
      expect(await rawAnnotations(tableName)).toBeUndefined();
      expect(await rawChunks(tableName)).toEqual([]);
    }
    expect((await store.list()).sort()).toEqual([...APPS].sort());
    for (const tableName of APPS) {
      expect(await rawAnnotations(tableName)).toMatchObject({ count: 3 });
      expect(await rawChunks(tableName)).toHaveLength(1);
    }
    store.close();
  });

  it('are looked for once for each page load', async () => {
    const { SessionStore } = await newPage();
    const getAllKeys = vi.spyOn(IDBObjectStore.prototype, 'getAllKeys');
    const first = new SessionStore();
    await first.open();
    await vi.waitFor(() => expect(getAllKeys).toHaveBeenCalledTimes(2));
    const second = new SessionStore();
    await second.open();
    first.close();
    await first.open();
    await first.load('t');
    expect(getAllKeys).toHaveBeenCalledTimes(2);
    getAllKeys.mockRestore();
    first.close();
    second.close();
  });

  it('are left for the next page when the store closes meanwhile, without an error', async () => {
    await plantAll();
    let { SessionStore } = await newPage();
    const store = new SessionStore();
    await store.open();
    store.close();
    ({ SessionStore } = await newPage());
    const next = new SessionStore();
    await next.open();
    await vi.waitFor(async () => expect((await next.list()).sort()).toEqual([...APPS].sort()));
    next.close();
  });
});
