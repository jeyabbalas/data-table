/**
 * @vitest-environment jsdom
 *
 * A download that does not end, against DuckDB. Loads run one at a time, so
 * it held back every later load and `clearSession()`, and after a `destroy()`
 * none of them settled. Whatever is asked for next aborts it now, when it is
 * asked for, and so does the app's own `signal`. The worker still finishes a
 * load that reached it: nothing else could name or drop the table it makes.
 */
import 'fake-indexeddb/auto';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDataTable, DestroyedError, SessionStore, type DataTable } from '@/index';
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
let bridge: WorkerBridge;
const tables: DataTable[] = [];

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

beforeEach(async () => {
  requests.length = 0;
  vi.stubGlobal('fetch', vi.fn(stalledFetch));
  // The real bridge, on a stand-in worker that runs the real dispatcher.
  const mock = createMockWorker({
    onMessage: (message) => {
      if (message.type === 'init') return null;
      setImmediate(() => {
        onWorkerMessage?.(message.type);
        void handleMessage(message, (id, type, payload) => {
          setImmediate(() => mock.sendFromWorker({ id, type, payload } as never));
        });
      });
      return null;
    },
  });
  bridge = new WorkerBridge({ workerFactory: () => mock.worker });
  await bridge.initialize();
});

afterEach(async () => {
  onWorkerMessage = undefined;
  for (const table of tables.splice(0)) await table.destroy();
  for (const name of await objects()) {
    await harness.conn.query(`DROP VIEW IF EXISTS "${name}"`).catch(() => {});
    await harness.conn.query(`DROP TABLE IF EXISTS "${name}"`).catch(() => {});
  }
  bridge.terminate();
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});

/** Called as the worker starts on a message. */
let onWorkerMessage: ((type: string) => void) | undefined;

interface Request {
  url: string;
  signal: AbortSignal | undefined;
  respond: (response: Response) => void;
}
const requests: Request[] = [];

/** A fetch that ends only when the test answers it, or its signal aborts. */
function stalledFetch(url: unknown, init?: RequestInit): Promise<Response> {
  const signal = init?.signal ?? undefined;
  return new Promise((respond, reject) => {
    const abort = () => reject(new DOMException('The user aborted a request.', 'AbortError'));
    if (signal?.aborted) abort();
    signal?.addEventListener('abort', abort);
    requests.push({ url: String(url), signal, respond });
  });
}

/** The tables and views in the database. */
async function objects(): Promise<string[]> {
  const result = await harness.conn.query(
    `SELECT table_name AS name FROM duckdb_tables() WHERE NOT internal
     UNION ALL SELECT view_name FROM duckdb_views() WHERE NOT internal ORDER BY 1`,
  );
  return result.toArray().map((row) => String(row.toJSON().name));
}

async function mount(options: Partial<Parameters<typeof createDataTable>[0]> = {}) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const table = await createDataTable({
    container,
    bridge,
    persistence: false,
    visualizations: false,
    ...options,
  });
  tables.push(table);
  const events: string[] = [];
  table.on('loadComplete', ({ tableName }) => events.push(`loadComplete ${tableName}`));
  table.on('loadError', ({ error }) => events.push(`loadError ${error.code}`));
  table.on('error', ({ error }) => events.push(`error ${error.code}`));
  return { table, events };
}

const settle = (ms = 10) => new Promise((resolve) => setTimeout(resolve, ms));
/** How a promise ended: `'resolved'`, its error's code, or `'pending'` after a while. */
const outcome = (promise: Promise<unknown>): Promise<string> =>
  Promise.race([
    promise.then(
      () => 'resolved',
      (error: { code?: string }) => error.code ?? String(error),
    ),
    settle(1000).then(() => 'pending'),
  ]);

const URL = 'https://example.com/stalled.csv';
const CSV = 'id\n1\n2\n';

describe('a stalled download', () => {
  it.each(['y', 'x'])('makes way for a newer load, started as table %s', async (tableName) => {
    const { table, events } = await mount();
    await table.loadData(CSV, { tableName: 'x' });
    events.length = 0;

    const stalled = table.loadData(URL, { tableName });
    await settle();
    const next = table.loadData(CSV, { tableName: 'z' });

    expect(requests[0]!.signal!.aborted).toBe(true); // at once, not in the next load's turn
    expect(await Promise.all([outcome(stalled), outcome(next)])).toEqual(['resolved', 'resolved']);
    expect(events).toEqual(['loadComplete z']);
    expect(table.state.totalRows.get()).toBe(2);
    await settle();
    expect(await objects()).toEqual(['z']);
  });

  it('makes way when it stalls in the middle of the file', async () => {
    const { table, events } = await mount();
    const stalled = table.loadData(URL);
    await settle();
    const { signal, respond } = requests[0]!;
    const response = new Response(CSV);
    vi.spyOn(response, 'blob').mockReturnValue(
      new Promise((_resolve, reject) => {
        signal!.addEventListener('abort', () => reject(new DOMException('', 'AbortError')));
      }),
    );
    respond(response);
    await settle();

    const next = table.loadData(CSV, { tableName: 'z' });

    expect(await Promise.all([outcome(stalled), outcome(next)])).toEqual(['resolved', 'resolved']);
    expect(events).toEqual(['loadComplete z']);
  });

  it('is never started for a load superseded while it waited', async () => {
    const { table, events } = await mount();
    const loads = [
      table.loadData(CSV, { tableName: 'x' }),
      table.loadData(URL, { tableName: 'y' }),
      table.loadData(CSV, { tableName: 'z', sourceOptions: { timezone: 'Mars/Olympus' } }),
    ];
    expect(await Promise.all(loads.map(outcome))).toEqual([
      'resolved',
      'resolved',
      'LOAD_INVALID_TIMEZONE',
    ]);
    expect(requests).toEqual([]);
    expect(events).toEqual(['loadError LOAD_INVALID_TIMEZONE', 'error LOAD_INVALID_TIMEZONE']);
    // A refused load keeps what the table held, and the one before it took nothing.
    expect(table.state.tableName.get()).toBe('x');
    expect(table.state.totalRows.get()).toBe(2);
  });

  it('makes way for clearSession(), which still deletes the session of its table', async () => {
    const store = new SessionStore();
    await store.open();
    const { table, events } = await mount({ persistence: { sessionStore: store } });
    await table.loadData(CSV, { tableName: 'orders' });
    table.actions.addFilter({ type: 'point', column: 'id', value: 1 });
    await vi.waitFor(async () => expect((await store.load('orders'))?.filters).toHaveLength(1), {
      timeout: 5000,
    });
    await table.loadData(CSV, { tableName: 'other' });
    events.length = 0;

    const stalled = table.loadData(URL, { tableName: 'orders' });
    await settle();
    const cleared = table.clearSession();

    expect(requests[0]!.signal!.aborted).toBe(true);
    expect(await Promise.all([outcome(stalled), outcome(cleared)])).toEqual([
      'resolved',
      'resolved',
    ]);
    expect(events).toEqual([]);
    expect(table.state.tableName.get()).toBeNull();
    expect(await store.load('orders')).toBeNull();

    await table.loadData(CSV, { tableName: 'orders' });
    expect(table.state.filters.get()).toEqual([]);
    expect(events).toEqual(['loadComplete orders']);
    store.close();
  });

  it('makes way for clearSession() while the session of the table shown is deleted', async () => {
    const store = new SessionStore();
    await store.open();
    const { table, events } = await mount({ persistence: { sessionStore: store } });
    await table.loadData(CSV, { tableName: 'shown' });
    events.length = 0;
    // Slow enough for the load to have ended before the clear gets its turn.
    const deleteSession = store.deleteSession.bind(store);
    vi.spyOn(store, 'deleteSession').mockImplementation(async (name) => {
      await settle(50);
      return deleteSession(name);
    });
    // A derived column holds the load's turn back, so the table still shows `shown`.
    const derived = table.actions.addDerivedColumn({
      kind: 'expression',
      name: 'd',
      expression: 'id',
    });
    const waiting = table.loadData(URL, { tableName: 'orders' });
    const cleared = table.clearSession();

    expect(await Promise.all([derived, waiting, cleared].map(outcome))).toEqual([
      'resolved',
      'resolved',
      'resolved',
    ]);
    expect(requests).toEqual([]);
    expect(events).toEqual([]);
    expect(table.state.tableName.get()).toBeNull();
    store.close();
  });

  it('leaves clearSession() and then destroy() to delete the session of its table', async () => {
    const store = new SessionStore();
    await store.open();
    const first = await mount({ persistence: { sessionStore: store } });
    await first.table.loadData(CSV, { tableName: 'orders' });
    first.table.actions.addFilter({ type: 'point', column: 'id', value: 1 });
    await vi.waitFor(async () => expect(await store.load('orders')).not.toBeNull(), {
      timeout: 5000,
    });
    await first.table.destroy();
    const { table } = await mount({ persistence: { sessionStore: store } });
    await table.loadData(CSV, { tableName: 'shown' });
    const stalled = outcome(table.loadData(URL, { tableName: 'orders' }));
    await settle();

    const cleared = outcome(table.clearSession());
    await table.destroy();

    expect([await cleared, await stalled]).toEqual(['resolved', 'DESTROYED']);
    expect(await store.load('orders')).toBeNull();
    store.close();
  });

  it('does not hold back a clearSession() that is still deleting the session', async () => {
    const store = new SessionStore();
    await store.open();
    const { table } = await mount({ persistence: { sessionStore: store } });
    await table.loadData(CSV, { tableName: 'shown' });
    const cleared = table.clearSession();
    const stalled = table.loadData(URL, { tableName: 'orders' });
    expect(await Promise.all([outcome(cleared), outcome(stalled)])).toEqual([
      'resolved',
      'resolved',
    ]);
    store.close();
  });

  it.each(['y', 'x'])(
    'ends with destroy(), and so does all that waited, as table %s',
    async (tableName) => {
      const { table, events } = await mount();
      await table.loadData(CSV, { tableName: 'x' });
      events.length = 0;
      const stalled = table.loadData(URL, { tableName }).catch((error: unknown) => error);
      await settle();

      await table.destroy();

      expect(requests[0]!.signal!.aborted).toBe(true);
      expect(await stalled).toBeInstanceOf(DestroyedError);
      expect(events).toEqual([]);
      await settle();
      // On a bridge that outlives the table, the data it showed goes too.
      expect(await objects()).toEqual([]);
    },
  );

  it('ends with destroy() for a load and a clear that waited behind a derived column', async () => {
    const { table } = await mount();
    await table.loadData(CSV, { tableName: 'x' });
    const waited = [
      table.actions.addDerivedColumn({ kind: 'expression', name: 'd', expression: 'id' }),
      table.clearSession(),
      table.loadData(URL, { tableName: 'y' }),
    ].map(outcome);
    await table.destroy();
    const [, cleared, load] = await Promise.all(waited);
    expect([cleared, load]).toEqual(['DESTROYED', 'DESTROYED']);
  });
});

describe("the app's own signal", () => {
  it('aborts a download, and the load rejects with LOAD_ABORTED', async () => {
    const { table, events } = await mount();
    await table.loadData(CSV, { tableName: 'x' });
    events.length = 0;
    const abort = new AbortController();
    const load = table.loadData(URL, { tableName: 'x', signal: abort.signal });
    await settle();

    abort.abort(new Error('changed my mind'));

    await expect(load).rejects.toMatchObject({
      name: 'LoadError',
      code: 'LOAD_ABORTED',
      cause: { message: 'changed my mind' },
    });
    expect(events).toEqual(['loadError LOAD_ABORTED', 'error LOAD_ABORTED']);
    expect(table.state.tableName.get()).toBeNull();

    await table.loadData(CSV, { tableName: 'y' });
    await settle();
    expect(await objects()).toEqual(['y']);
  });

  it.each(['y', 'x'])(
    'aborts a load the worker is at, and drops the table it makes, %s',
    async (tableName) => {
      const { table, events } = await mount();
      await table.loadData(CSV, { tableName: 'x' });
      table.annotations.add({ scope: 'row', rowId: 0, severity: 'info', message: 'm' });
      table.actions.showAnnotatedRows();
      await vi.waitFor(async () => expect(await objects()).toHaveLength(2));
      events.length = 0;
      const abort = new AbortController();
      onWorkerMessage = (type) => {
        if (type === 'load') abort.abort();
      };

      const load = table.loadData(new File([CSV], 'a.csv'), { tableName, signal: abort.signal });

      expect(await outcome(load)).toBe('LOAD_ABORTED');
      expect(events).toEqual(['loadError LOAD_ABORTED', 'error LOAD_ABORTED']);
      expect(table.state.tableName.get()).toBeNull();
      expect(table.annotations.getAll()).toEqual([]);
      // A table it replaced under another name goes with the next load, and so
      // does the table of the annotated rows.
      const left = await objects();
      expect(left).not.toContain('y');
      expect(left.includes('x')).toBe(tableName === 'y');
      onWorkerMessage = undefined;
      await table.loadData(CSV, { tableName: 'z' });
      await settle();
      expect(await objects()).toEqual(['z']);
    },
  );

  it('aborts a load that waits for its turn, before the worker sees it', async () => {
    const { table } = await mount();
    const loads: string[] = [];
    onWorkerMessage = (type) => loads.push(type);
    const first = table.loadData(CSV, { tableName: 'x' });
    const abort = new AbortController();
    const second = table.loadData(CSV, { tableName: 'y', signal: abort.signal });
    abort.abort();
    expect(await Promise.all([outcome(first), outcome(second)])).toEqual([
      'resolved',
      'LOAD_ABORTED',
    ]);
    expect(loads.filter((type) => type === 'load')).toHaveLength(1);
    expect(table.state.tableName.get()).toBeNull();
  });

  it('leaves the table as it is when it was aborted before the call', async () => {
    const { table, events } = await mount();
    await table.loadData(CSV, { tableName: 'x' });
    events.length = 0;

    const load = table.loadData(URL, { signal: AbortSignal.abort() });

    expect(await outcome(load)).toBe('LOAD_ABORTED');
    expect(events).toEqual(['loadError LOAD_ABORTED', 'error LOAD_ABORTED']);
    expect(requests).toEqual([]);
    expect(table.state.tableName.get()).toBe('x');
  });

  it('does nothing once the data is in the table', async () => {
    const { table, events } = await mount();
    const abort = new AbortController();
    const removed = vi.spyOn(abort.signal, 'removeEventListener');
    await table.loadData(CSV, { tableName: 'x', signal: abort.signal });
    abort.abort();
    await settle();
    expect(events).toEqual(['loadComplete x']);
    expect(table.state.totalRows.get()).toBe(2);
    expect(removed).toHaveBeenCalled();
  });

  it('does not reject a load that a newer one aborted first', async () => {
    const { table, events } = await mount();
    const abort = new AbortController();
    const stalled = table.loadData(URL, { signal: abort.signal });
    await settle();
    const next = table.loadData(CSV, { tableName: 'z' });
    abort.abort();
    expect(await Promise.all([outcome(stalled), outcome(next)])).toEqual(['resolved', 'resolved']);
    expect(events).toEqual(['loadComplete z']);
  });

  it('aborts the source of createDataTable(), which leaves the container as it was', async () => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const abort = new AbortController();
    const creating = createDataTable({
      container,
      bridge,
      persistence: false,
      visualizations: false,
      source: URL,
      signal: abort.signal,
    });
    await vi.waitFor(() => expect(requests).toHaveLength(1));
    abort.abort();
    expect(await outcome(creating)).toBe('LOAD_ABORTED');
    expect(container.childElementCount).toBe(0);
  });
});
