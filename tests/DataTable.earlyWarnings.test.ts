/**
 * @vitest-environment jsdom
 *
 * A browser that gives no IndexedDB, with the library's own `SessionStore`,
 * and the warnings raised before `createDataTable()` resolves.
 *
 * `SessionStore.open()` resolves `false` then, and only a rejection was
 * handled: nothing was saved, `isPersistenceActive()` said `true`, and no
 * warning came. Nor could an app have heard one: nothing can listen before
 * `createDataTable()` resolves. Those warnings now wait for the first
 * listener, and go to the console meanwhile.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';

import { createDataTable, type CreateDataTableOptions, type DataTable } from '@/index';
import type { TableEvents } from '@/core/TableEvents';
import type { WorkerBridge } from '@/data/WorkerBridge';
import { SessionStore } from '@/persistence/SessionStore';

const tables: DataTable[] = [];
let warn: ReturnType<typeof vi.spyOn>;

beforeAll(() => {
  window.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  // The stylesheet's own warning is not what these tests are about.
  document.documentElement.style.setProperty('--dt-stylesheet-loaded', '1');
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(async () => {
  for (const table of tables.splice(0)) await table.destroy();
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function makeBridge(loadWarnings: object[] = []): WorkerBridge {
  return {
    initialize: vi.fn().mockResolvedValue(undefined),
    query: vi.fn().mockResolvedValue([]),
    loadData: vi.fn().mockResolvedValue({
      tableName: 'people',
      rowCount: 0,
      columns: ['id'],
      schema: [{ name: 'id', type: 'integer', nullable: true, originalType: 'INTEGER' }],
      warnings: loadWarnings,
    }),
    dropTable: vi.fn().mockResolvedValue(undefined),
    clearQueryCache: vi.fn(),
    terminate: vi.fn(),
    isInitialized: vi.fn().mockReturnValue(true),
  } as unknown as WorkerBridge;
}

async function create(options: Partial<CreateDataTableOptions> = {}): Promise<DataTable> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const table = await createDataTable({
    container,
    bridge: makeBridge(),
    visualizations: false,
    ...options,
  });
  tables.push(table);
  return table;
}

/** Collects the `warning` events of `table` from now on. */
function listen(table: DataTable): TableEvents['warning'][] {
  const heard: TableEvents['warning'][] = [];
  table.on('warning', (event) => heard.push(event));
  return heard;
}
const codes = (heard: TableEvents['warning'][]) => heard.map(({ code }) => code);
/** What the console was told, but for what the container says of its height. */
const logged = () =>
  warn.mock.calls.map(([text]) => String(text)).filter((text) => !/height/.test(text));

/** An `indexedDB` whose `open` is `open`. */
function stubOpen(open: (name: string) => IDBOpenDBRequest): void {
  const factory = new IDBFactory();
  factory.open = open as typeof factory.open;
  vi.stubGlobal('indexedDB', factory);
}

describe('without IndexedDB', () => {
  it.each<[string, () => void]>([
    ['there is none', () => vi.stubGlobal('indexedDB', undefined)],
    [
      'an open throws',
      () =>
        stubOpen(() => {
          throw new DOMException('The operation is insecure.', 'SecurityError');
        }),
    ],
    [
      'an open fails',
      () =>
        stubOpen(() => {
          const request = {} as IDBOpenDBRequest;
          queueMicrotask(() => request.onerror?.(new Event('error')));
          return request;
        }),
    ],
  ])('says so, and that nothing is saved, when %s', async (_name, block) => {
    block();
    const table = await create();
    expect(table.isPersistenceActive()).toBe(false);
    expect(logged()).toEqual([
      '[data-table] IndexedDB is unavailable; session persistence is disabled.',
    ]);

    const heard = listen(table);
    await Promise.resolve();
    expect(codes(heard)).toEqual(['PERSISTENCE_UNAVAILABLE']);
    expect(heard[0]!.details).toEqual({ reason: expect.any(String) });
  });

  it('is told of a store the app passed in, too', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const table = await create({ persistence: { sessionStore: new SessionStore() } });
    expect(table.isPersistenceActive()).toBe(false);
    const heard = listen(table);
    await Promise.resolve();
    expect(codes(heard)).toEqual(['PERSISTENCE_UNAVAILABLE']);
  });

  it('says nothing when persistence is off', async () => {
    vi.stubGlobal('indexedDB', undefined);
    const table = await create({ persistence: false });
    const heard = listen(table);
    await Promise.resolve();
    expect(heard).toEqual([]);
    expect(logged()).toEqual([]);
  });
});

describe('an open that another tab blocks', () => {
  it('is given up after 5 seconds, and closed if it opens later', async () => {
    vi.useFakeTimers();
    const requests: IDBOpenDBRequest[] = [];
    stubOpen(() => {
      const request = {} as IDBOpenDBRequest;
      requests.push(request);
      return request;
    });
    let table: DataTable | undefined;
    const creating = create().then((created) => (table = created));
    await vi.advanceTimersByTimeAsync(4900);
    expect(requests).toHaveLength(2);
    expect(table).toBeUndefined();
    await vi.advanceTimersByTimeAsync(200);
    await creating;
    expect(table!.isPersistenceActive()).toBe(false);
    const heard = listen(table!);
    await Promise.resolve();
    expect(codes(heard)).toEqual(['PERSISTENCE_UNAVAILABLE']);

    // The other tab lets go: a connection left open would block it in turn.
    const close = vi.fn();
    for (const request of requests) {
      Object.defineProperty(request, 'result', { value: { close } });
      request.onsuccess!(new Event('success'));
    }
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('leaves no timer behind once it has opened', async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    const clear = vi.spyOn(globalThis, 'clearTimeout');
    const store = new SessionStore();
    expect(await store.open()).toBe(true);
    expect(clear).toHaveBeenCalledTimes(2);
    store.close();
  });
});

describe('a warning raised before createDataTable() resolved', () => {
  const PADDED = { code: 'LOAD_ROWS_PADDED', message: '2 rows were short', details: { rows: 2 } };
  const load = () =>
    create({
      bridge: makeBridge([PADDED]),
      source: 'id\n1',
      sourceFormat: 'csv',
      tableName: 'people',
      persistence: false,
    });

  it('is replayed to the first listener, once, and logged meanwhile', async () => {
    const table = await load();
    expect(logged()).toEqual(['[data-table] 2 rows were short']);
    const first = listen(table);
    expect(first).toEqual([]);
    await Promise.resolve();
    expect(first).toEqual([{ ...PADDED, details: { tableName: 'people', rows: 2 } }]);

    const second = listen(table);
    await Promise.resolve();
    expect(second).toEqual([]);
    expect(first).toHaveLength(1);
  });

  it('waits for the next listener when the first is taken off at once', async () => {
    const table = await load();
    const spy = vi.fn();
    table.on('warning', spy)();
    await Promise.resolve();
    expect(spy).not.toHaveBeenCalled();
    const heard = listen(table);
    await Promise.resolve();
    expect(codes(heard)).toEqual(['LOAD_ROWS_PADDED']);
  });

  it('is not replayed to a table destroyed meanwhile, nor by another event', async () => {
    const table = await load();
    const spy = vi.fn();
    table.on('error', spy);
    await Promise.resolve();
    table.on('warning', spy);
    await table.destroy();
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('a warning raised after it', () => {
  it('goes to the listeners, or to the console when there is none', async () => {
    const table = await create({
      bridge: makeBridge([{ code: 'LOAD_ROWS_PADDED', message: 'short', details: {} }]),
      persistence: false,
    });
    await table.loadData('id\n1', { sourceFormat: 'csv' });
    expect(logged()).toEqual(['[data-table] short']);

    const heard = listen(table);
    await Promise.resolve();
    expect(heard).toEqual([]); // a warning of a later load is not replayed
    await table.loadData('id\n1', { sourceFormat: 'csv' });
    expect(codes(heard)).toEqual(['LOAD_ROWS_PADDED']);
    expect(logged()).toHaveLength(1);
  });
});
