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
import { createDataTable, quoteIdentifier, SessionStore, type DataTable } from '@/index';
import type { TableEvents } from '@/core/TableEvents';
import type { WorkerBridge } from '@/data/WorkerBridge';
import { sessionDataOf } from '@/persistence/sessionData';
import { createNodeDuckDB, type NodeDuckDBHarness } from './helpers/duckdbNode';
import { makeNodeBridge } from './helpers/nodeBridge';
import { plant, rawAnnotations, rawSession } from './helpers/sessionDatabases';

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
async function visit(
  source: string,
  {
    sessionStore,
    edit,
    name = tableName,
    query = (sql, send) => send(sql),
  }: {
    name?: string;
    sessionStore?: object;
    /** Counts the app's own changes of rows, as a real bridge does. */
    edit?: { dataVersion: () => number };
    query?: (sql: string, send: (sql: string) => Promise<unknown>) => Promise<unknown>;
  } = {},
): Promise<Visit> {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const base = makeNodeBridge(harness.conn, harness.db);
  const bridge = {
    ...base,
    query: (sql: string) => query(sql, (text) => base.query(text)),
    get dataVersion() {
      return edit?.dataVersion();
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
    source: new Blob([source]),
    sourceFormat: 'csv',
    tableName: name,
    ...(sessionStore ? { persistence: { sessionStore: sessionStore as SessionStore } } : {}),
  });
  tables.push(table);
  const warnings: TableEvents['warning'][] = [];
  table.on('warning', (warning) => warnings.push(warning));
  await Promise.resolve();
  return { table, warnings };
}

/** Leave the page, which saves the session. */
async function leave({ table }: Visit): Promise<void> {
  // For the save that every change asks for to be pending, and hold the
  // fingerprint, which a change can ask DuckDB for.
  await vi.waitFor(() => expect(sessionDataOf(table.state).get().fingerprint).toBeDefined());
  tables.splice(tables.indexOf(table), 1);
  await table.destroy();
}

/** The values of `column`, each by the `id` of its row. */
async function byId({ table }: Visit, column: string): Promise<Record<string, unknown>> {
  const [ids, values] = await Promise.all([
    table.actions.getColumnValues('id'),
    table.actions.getColumnValues(column),
  ]);
  return Object.fromEntries(Array.from(ids, (id, i) => [String(id), values[i]]));
}

const columnsOf = ({ table }: Visit) =>
  table.state.schema
    .get()
    .map(({ name }) => name)
    .filter((name) => name !== '__rowid__');
const messagesOf = ({ table }: Visit) =>
  table.annotations
    .getAll()
    .map(({ message }) => message)
    .sort();
const changes = ({ warnings }: Visit) =>
  warnings.filter(({ code }) => code === 'PERSISTENCE_DATA_CHANGED').map(({ details }) => details);

describe('data that gained a column', () => {
  const before = csv('id,x', '1,10', '2,20', '3,30');
  const after = csv('id,x,city', '1,10,NY', '2,20,LA', '3,30,SF');

  it('keeps it within reach through the undo steps saved before', async () => {
    const first = await visit(before);
    first.table.actions.setSort([{ column: 'x', direction: 'desc' }]);
    tables.splice(0);
    await first.table.destroy();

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

// Three orders, and the same number of rows with a new one on top.
const ORDERS = csv('id,name,amount', '1,ann,10', '2,bob,20', '3,cy,30');
const NEXT_DAY = csv('id,name,amount', '0,zoe,5', '1,ann,10', '2,bob,20');

const SCORE = {
  kind: 'vector',
  name: 'score',
  vectorType: 'float',
  values: [0.1, 0.2, 0.3],
} as const;

/** A session with something of every kind, on `ORDERS`. */
async function annotateOrders({ table }: Visit): Promise<void> {
  await table.actions.addDerivedColumn({ ...SCORE, values: [...SCORE.values] });
  await table.actions.addDerivedColumn({
    kind: 'expression',
    name: 'percent',
    expression: 'score * 100',
  });
  await table.actions.addDerivedColumn({
    kind: 'expression',
    name: 'taxed',
    expression: 'amount * 2',
  });
  table.annotations.addMany([
    { scope: 'cell', rowId: 1, column: 'amount', severity: 'error', message: 'disputed' },
    { scope: 'row', rowId: 2, severity: 'info', message: 'new customer' },
    { scope: 'column', column: 'amount', severity: 'info', message: 'in euros' },
    { scope: 'column', column: 'score', severity: 'info', message: 'by the model' },
  ]);
}

describe('other rows under the same table name', () => {
  it('holds back what belongs to the rows the session was saved with, and says so', async () => {
    const first = await visit(ORDERS);
    await annotateOrders(first);
    first.table.actions.setSort([{ column: 'amount', direction: 'desc' }]);
    await leave(first);

    const next = await visit(NEXT_DAY);
    expect(columnsOf(next)).toEqual(['id', 'name', 'amount', 'taxed']);
    expect(await byId(next, 'taxed')).toEqual({ 0: 10n, 1: 20n, 2: 40n });
    expect(messagesOf(next)).toEqual(['in euros']);
    expect(next.table.state.sortColumns.get()).toEqual([{ column: 'amount', direction: 'desc' }]);
    expect(next.warnings).toEqual([
      {
        code: 'PERSISTENCE_DATA_CHANGED',
        message: expect.stringContaining('the columns "score", "percent" and 3 annotations'),
        details: { tableName, columns: ['score', 'percent'], annotations: 3 },
      },
    ]);
  });

  it('brings nothing back of them through undo and redo', async () => {
    const first = await visit(ORDERS);
    await annotateOrders(first);
    first.table.actions.addRawSQLFilter('score > 0', 'scored');
    await first.table.actions.removeDerivedColumn('score').catch(() => {});
    await first.table.actions.undo();
    await leave(first);

    const next = await visit(NEXT_DAY);
    for (const step of ['undo', 'redo'] as const) {
      let steps = 0;
      while (await next.table.actions[step]()) {
        steps++;
        expect(columnsOf(next)).not.toContain('score');
        expect(columnsOf(next)).not.toContain('percent');
        expect(next.table.state.columnOrder.get()).not.toContain('score');
        expect(next.table.state.filters.get()).toEqual([]);
        expect(await next.table.actions.getColumnValues('id')).toHaveLength(3);
      }
      expect(steps).toBeGreaterThan(0);
    }
  });

  it('drops the filters of the columns held back, as for any column that is gone', async () => {
    const first = await visit(ORDERS);
    await annotateOrders(first);
    first.table.actions.addFilter({ type: 'range', column: 'score', min: 0.2, max: 1 });
    first.table.actions.addRawSQLFilter('percent > 5', 'high');
    first.table.actions.addFilter({ type: 'range', column: 'taxed', min: 0, max: 30 });
    await leave(first);

    const next = await visit(NEXT_DAY);
    expect(next.warnings.map(({ code }) => code)).toEqual([
      'PERSISTENCE_DATA_CHANGED',
      'FILTERS_DROPPED',
    ]);
    expect(next.table.state.filters.get()).toMatchObject([{ column: 'taxed' }]);
    expect(next.table.state.filteredRows.get()).toBe(2);
  });

  it('warns once, and gives them back when the data is that data again', async () => {
    const first = await visit(ORDERS);
    await annotateOrders(first);
    first.table.actions.setColumnWidth('score', 222);
    first.table.actions.setColumnOrder(['score', 'id', 'name', 'amount', 'percent', 'taxed']);
    await leave(first);

    const second = await visit(NEXT_DAY);
    expect(changes(second)).toHaveLength(1);
    second.table.annotations.add({
      scope: 'row',
      rowId: 0,
      severity: 'warning',
      message: 'who is zoe?',
    });
    second.table.actions.setSort([{ column: 'name', direction: 'desc' }]);
    await leave(second);

    const third = await visit(NEXT_DAY);
    expect(third.warnings).toEqual([]);
    expect(columnsOf(third)).toEqual(['id', 'name', 'amount', 'taxed']);
    expect(messagesOf(third)).toEqual(['in euros', 'who is zoe?']);
    await leave(third);

    const back = await visit(ORDERS);
    expect(await byId(back, 'score')).toEqual({ 1: 0.1, 2: 0.2, 3: 0.3 });
    expect(await byId(back, 'percent')).toEqual({ 1: 10, 2: 20, 3: 30 });
    expect(messagesOf(back)).toEqual(['by the model', 'disputed', 'in euros', 'new customer']);
    expect(back.table.state.columnWidths.get().get('score')).toBe(222);
    expect(back.table.state.visibleColumns.get()[0]).toBe('score');
    // The rest is the session's of the last visit, whose own row is held back now.
    expect(back.table.state.sortColumns.get()).toEqual([{ column: 'name', direction: 'desc' }]);
    expect(changes(back)).toEqual([{ tableName, columns: [], annotations: 1 }]);

    // Undoing the sort of the second visit does not take them away.
    expect(await back.table.actions.undo()).toBe(true);
    expect(await byId(back, 'score')).toEqual({ 1: 0.1, 2: 0.2, 3: 0.3 });
    await leave(back);

    const fifth = await visit(NEXT_DAY);
    expect(messagesOf(fifth)).toEqual(['in euros', 'who is zoe?']);
  });

  it('sees two values of the last column change places', async () => {
    const first = await visit(csv('id', '1', '2', '3'));
    await first.table.actions.addDerivedColumn({ ...SCORE, values: [...SCORE.values] });
    await leave(first);

    const next = await visit(csv('id', '2', '1', '3'));
    expect(columnsOf(next)).toEqual(['id']);
    expect(changes(next)).toHaveLength(1);
  });

  it('lets an app add its column at every start', async () => {
    const first = await visit(ORDERS);
    await first.table.actions.addDerivedColumn({ ...SCORE, values: [1, 2, 3] });
    await leave(first);

    const next = await visit(NEXT_DAY);
    const added = await next.table.actions.addDerivedColumn({ ...SCORE, values: [0, 1, 2] });
    expect(added).toEqual({ success: true });
    await leave(next);

    // Each data has its own again.
    const back = await visit(ORDERS);
    expect(await byId(back, 'score')).toEqual({ 1: 1, 2: 2, 3: 3 });
    await leave(back);
    const again = await visit(NEXT_DAY);
    expect(await byId(again, 'score')).toEqual({ 0: 0, 1: 1, 2: 2 });
  });

  it('holds back values that only an undo step has, without a warning', async () => {
    const first = await visit(ORDERS);
    await first.table.actions.addDerivedColumn({ ...SCORE, values: [1, 2, 3] });
    await first.table.actions.removeDerivedColumn('score');
    await leave(first);

    const next = await visit(NEXT_DAY);
    expect(next.warnings).toEqual([]);
    while (await next.table.actions.undo()) expect(columnsOf(next)).not.toContain('score');
  });
});

describe('the same rows, and more', () => {
  const GROWN = csv('id,name,amount', '1,ann,10', '2,bob,20', '3,cy,30', '4,dee,40');

  it('keeps the annotations, and holds back the vector column, which is too short', async () => {
    const first = await visit(ORDERS);
    await annotateOrders(first);
    await leave(first);

    const next = await visit(GROWN);
    expect(columnsOf(next)).toEqual(['id', 'name', 'amount', 'taxed']);
    expect(messagesOf(next)).toEqual(['by the model', 'disputed', 'in euros', 'new customer']);
    expect(next.warnings.map(({ code, details }) => [code, details])).toEqual([
      ['PERSISTENCE_DATA_CHANGED', { tableName, columns: ['score', 'percent'], annotations: 0 }],
    ]);
    next.table.annotations.remove(
      next.table.annotations.getAll().find(({ message }) => message === 'disputed')!.id,
    );
    await leave(next);

    // The annotations never left: the one removed does not come back.
    const again = await visit(GROWN);
    expect(again.warnings).toEqual([]);
    expect(messagesOf(again)).toEqual(['by the model', 'in euros', 'new customer']);
    await leave(again);

    const back = await visit(ORDERS);
    expect(await byId(back, 'score')).toEqual({ 1: 0.1, 2: 0.2, 3: 0.3 });
  });

  it('keeps everything when the data gains a column', async () => {
    const first = await visit(ORDERS);
    await annotateOrders(first);
    await leave(first);

    const next = await visit(
      csv('id,city,name,amount', '1,NY,ann,10', '2,LA,bob,20', '3,SF,cy,30'),
    );
    expect(next.warnings).toEqual([]);
    expect(await byId(next, 'score')).toEqual({ 1: 0.1, 2: 0.2, 3: 0.3 });
    expect(messagesOf(next)).toEqual(['by the model', 'disputed', 'in euros', 'new customer']);
  });

  it('takes a column that is gone, or of another type, for a change', async () => {
    const first = await visit(ORDERS);
    await annotateOrders(first);
    await leave(first);

    const next = await visit(csv('id,name', '1,ann', '2,bob', '3,cy'));
    expect(changes(next)).toEqual([{ tableName, columns: ['score', 'percent'], annotations: 4 }]);
    await leave(next);

    const back = await visit(ORDERS);
    expect(messagesOf(back)).toEqual(['by the model', 'disputed', 'in euros', 'new customer']);
    await leave(back);

    const retyped = await visit(csv('id,name,amount', '1,ann,10', '2,bob,20', '3,cy,n/a'));
    expect(changes(retyped)).toHaveLength(1);
    expect(columnsOf(retyped)).not.toContain('score');
  });
});

describe('the fingerprint', () => {
  const saved = async () => (await rawSession(tableName))?.['dataFingerprint'];

  it('is not asked for before the session holds something of the rows', async () => {
    const queries: string[] = [];
    const { table } = await visit(ORDERS, {
      query: (sql, send) => {
        queries.push(sql);
        return send(sql);
      },
    });
    table.actions.setSort([{ column: 'amount', direction: 'desc' }]);
    await table.actions.addDerivedColumn({ kind: 'expression', name: 'twice', expression: 'id' });
    const asked = () => queries.filter((sql) => sql.includes('bit_xor('));
    expect(asked()).toEqual([]);

    table.annotations.add({ scope: 'row', rowId: 1, severity: 'info', message: 'one' });
    table.annotations.add({ scope: 'row', rowId: 2, severity: 'info', message: 'two' });
    expect(asked()).toHaveLength(1);
  });

  it('is saved once it lands, after the save that the annotation asked for', async () => {
    let land = (): void => {};
    const landing = new Promise<void>((resolve) => (land = resolve));
    const first = await visit(ORDERS, {
      query: async (sql, send) => {
        if (sql.includes('bit_xor(')) await landing;
        return send(sql);
      },
    });
    first.table.annotations.add({ scope: 'row', rowId: 0, severity: 'info', message: 'a note' });
    await vi.waitFor(async () => expect(await rawSession(tableName)).toBeDefined(), 3000);
    expect(await saved()).toBeUndefined();
    land();
    await vi.waitFor(async () => expect(await saved()).toBeDefined(), 3000);
    await leave(first);

    const next = await visit(NEXT_DAY);
    expect(messagesOf(next)).toEqual([]);
    expect(changes(next)).toEqual([{ tableName, columns: [], annotations: 1 }]);
  });

  it('is left out once the app has changed the rows itself', async () => {
    let version = 0;
    const edit = { dataVersion: () => version };
    const first = await visit(ORDERS, { edit });
    await first.table.bridge.query(`UPDATE ${quoteIdentifier(tableName)} SET amount = amount + 1`);
    version++;
    first.table.annotations.add({ scope: 'row', rowId: 0, severity: 'info', message: 'a note' });
    tables.splice(0);
    await first.table.destroy();
    expect(await saved()).toBeUndefined();

    // The file holds none of that: its rows are the ones annotated.
    const next = await visit(ORDERS, { edit });
    expect(next.warnings).toEqual([]);
    expect(messagesOf(next)).toEqual(['a note']);
  });

  it('goes without an answer from DuckDB, and the session is restored as before', async () => {
    const first = await visit(ORDERS);
    await annotateOrders(first);
    await leave(first);

    const next = await visit(NEXT_DAY, {
      query: (sql, send) =>
        sql.includes('bit_xor(') ? Promise.reject(new Error('no such function')) : send(sql),
    });
    expect(next.warnings).toEqual([]);
    expect(columnsOf(next)).toContain('score');
  });

  it('can fail without losing what was held back', async () => {
    const first = await visit(ORDERS);
    await annotateOrders(first);
    await leave(first);
    await leave(await visit(NEXT_DAY));

    const failing = await visit(NEXT_DAY, {
      query: (sql, send) =>
        sql.includes('bit_xor(') ? Promise.reject(new Error('out of memory')) : send(sql),
    });
    failing.table.actions.setSort([{ column: 'name', direction: 'asc' }]);
    tables.splice(0);
    await failing.table.destroy();

    const back = await visit(ORDERS);
    expect(await byId(back, 'score')).toEqual({ 1: 0.1, 2: 0.2, 3: 0.3 });
    expect(messagesOf(back)).toHaveLength(4);
  });
});

describe('a table that polls its source', () => {
  const load = ({ table }: Visit, source: string) =>
    table.loadData(new Blob([source]), { sourceFormat: 'csv', tableName });

  it('holds the values back as the rows change under it, and gives them back', async () => {
    const page = await visit(ORDERS);
    await annotateOrders(page);
    await vi.waitFor(() => expect(sessionDataOf(page.table.state).get().fingerprint).toBeDefined());

    await load(page, ORDERS);
    expect(page.warnings).toEqual([]);
    expect(messagesOf(page)).toHaveLength(4);

    await load(page, NEXT_DAY);
    expect(changes(page)).toEqual([{ tableName, columns: ['score', 'percent'], annotations: 3 }]);
    expect(columnsOf(page)).toEqual(['id', 'name', 'amount', 'taxed']);
    await load(page, NEXT_DAY);
    expect(changes(page)).toHaveLength(1);

    await load(page, ORDERS);
    expect(await byId(page, 'score')).toEqual({ 1: 0.1, 2: 0.2, 3: 0.3 });
    expect(messagesOf(page)).toHaveLength(4);
  });

  it('warns in the load that lands, when a newer one overtakes the one that held back', async () => {
    const page = await visit(ORDERS);
    await annotateOrders(page);
    await vi.waitFor(() => expect(sessionDataOf(page.table.state).get().fingerprint).toBeDefined());

    await Promise.all([load(page, NEXT_DAY), load(page, NEXT_DAY)]);
    expect(changes(page)).toEqual([{ tableName, columns: ['score', 'percent'], annotations: 3 }]);
  });
});

describe('what the store keeps', () => {
  const copies = [`__dt_held_back_1_`, `__dt_held_back_2_`];
  const storedCopies = async () =>
    (await Promise.all(copies.map((prefix) => rawSession(prefix + tableName)))).filter(Boolean);

  it('keeps one copy, whole, which list() leaves out', async () => {
    const first = await visit(ORDERS);
    await annotateOrders(first);
    await leave(first);
    const stored = (await rawSession(tableName))!;
    expect(stored['dataFingerprint']).toMatchObject({ duckdb: 'v1.5.4', rows: 3 });

    await leave(await visit(NEXT_DAY));
    const kept = await storedCopies();
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({
      derivedColumns: stored['derivedColumns'],
      undoStack: stored['undoStack'],
      __annotations: { count: 4 },
    });
    const store = new SessionStore();
    await store.open();
    const listed = await store.list();
    expect(listed).toContain(tableName);
    expect(listed.filter((name) => name.startsWith('__dt_'))).toEqual([]);
    store.close();

    await leave(await visit(ORDERS));
    expect(await storedCopies()).toEqual([]);
    for (const prefix of copies) expect(await rawAnnotations(prefix + tableName)).toBeUndefined();
  });

  it('deletes the copy with the session', async () => {
    const first = await visit(ORDERS);
    await annotateOrders(first);
    await leave(first);

    const next = await visit(NEXT_DAY);
    expect(await storedCopies()).toHaveLength(1);
    await next.table.clearSession();
    expect(await rawSession(tableName)).toBeUndefined();
    expect(await storedCopies()).toEqual([]);
    for (const prefix of copies) expect(await rawAnnotations(prefix + tableName)).toBeUndefined();
  });

  it('is not brought back by a load that a clear overtakes', async () => {
    const first = await visit(ORDERS);
    await annotateOrders(first);
    await leave(first);

    // The load saves the session after the clear has deleted it, and before
    // the clear's turn.
    const deleteSession = SessionStore.prototype.deleteSession;
    vi.spyOn(SessionStore.prototype, 'deleteSession').mockImplementationOnce(async function (
      this: SessionStore,
      name,
    ) {
      const deleted = await deleteSession.call(this, name);
      answer();
      await vi.waitFor(async () => expect(await rawSession(name)).toBeDefined(), 2000);
      return deleted;
    });
    let asked = (): void => {};
    let answer = (): void => {};
    const isAsked = new Promise<void>((resolve) => (asked = resolve));
    const isAnswered = new Promise<void>((resolve) => (answer = resolve));
    const page = await visit(ORDERS, {
      name: `${tableName}_other`,
      query: async (sql, send) => {
        if (sql.includes('bit_xor(')) {
          asked();
          await isAnswered;
        }
        return send(sql);
      },
    });
    const loading = page.table.loadData(new Blob([NEXT_DAY]), { sourceFormat: 'csv', tableName });
    await isAsked;
    await Promise.all([loading, page.table.clearSession()]);
    expect(await rawSession(tableName)).toBeUndefined();
    expect(await storedCopies()).toEqual([]);
  });

  it('restores a session without a fingerprint, or of another DuckDB, as before', async () => {
    const first = await visit(ORDERS);
    await annotateOrders(first);
    await leave(first);
    for (const change of [
      (record: Record<string, unknown>) => delete record['dataFingerprint'],
      (record: Record<string, unknown>) => {
        record['dataFingerprint'] = {
          ...(record['dataFingerprint'] as object),
          duckdb: 'v1.4.0',
        };
      },
    ]) {
      const record = (await rawSession(tableName))!;
      change(record);
      await plant('dt-sessions', record);
      const next = await visit(NEXT_DAY);
      expect(next.warnings).toEqual([]);
      expect(columnsOf(next)).toContain('score');
      expect(messagesOf(next)).toHaveLength(4);
      // From now on, it has the one of this data, which the next visit tells by.
      await leave(next);
      expect((await rawSession(tableName))!['dataFingerprint']).toMatchObject({
        duckdb: 'v1.5.4',
      });
    }
    expect(changes(await visit(ORDERS))).toHaveLength(1);
  });
});

describe("a store of the app's own", () => {
  /** A store that keeps JSON, under the key `keyOf` makes of a table's name. */
  function jsonStore(keyOf: (name: string) => string) {
    const records = new Map<string, string>();
    return {
      records,
      open: async () => true,
      save: async (snapshot: { tableName: string }) => {
        records.set(keyOf(snapshot.tableName), JSON.stringify(snapshot));
      },
      saveSync(snapshot: { tableName: string }) {
        records.set(keyOf(snapshot.tableName), JSON.stringify(snapshot));
      },
      load: async (name: string) => JSON.parse(records.get(keyOf(name)) ?? 'null') as unknown,
      delete: async (name: string) => void records.delete(keyOf(name)),
      list: async () => [...records.keys()],
      close() {},
    };
  }

  it.each([
    ['a record for each name', (name: string) => name, 2],
    ['one record, whatever the name', () => 'the session', 1],
  ])('that keeps %s loses nothing', async (_, keyOf, records) => {
    const sessionStore = jsonStore(keyOf);
    const first = await visit(ORDERS, { sessionStore });
    await annotateOrders(first);
    await leave(first);

    const second = await visit(NEXT_DAY, { sessionStore });
    expect(changes(second)).toEqual([{ tableName, columns: ['score', 'percent'], annotations: 3 }]);
    second.table.actions.setSort([{ column: 'name', direction: 'asc' }]);
    await leave(second);
    expect(sessionStore.records.size).toBe(records);

    const third = await visit(NEXT_DAY, { sessionStore });
    expect(third.warnings).toEqual([]);
    await leave(third);

    const back = await visit(ORDERS, { sessionStore });
    expect(await byId(back, 'score')).toEqual({ 1: 0.1, 2: 0.2, 3: 0.3 });
    expect(messagesOf(back)).toHaveLength(4);
    await leave(back);
    expect(sessionStore.records.size).toBe(1);

    const fifth = await visit(NEXT_DAY, { sessionStore });
    expect(changes(fifth)).toHaveLength(1);
    await fifth.table.clearSession();
    expect(sessionStore.records.size).toBe(0);
  });
});

describe('when no copy can be kept', () => {
  it('leaves the stored session as it is, and saves nothing of this data', async () => {
    const first = await visit(ORDERS);
    await annotateOrders(first);
    await leave(first);
    const stored = await rawSession(tableName);

    const save = SessionStore.prototype.save;
    const full = new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    SessionStore.prototype.save = function (snapshot) {
      return snapshot.tableName === tableName ? save.call(this, snapshot) : Promise.reject(full);
    };
    try {
      const next = await visit(NEXT_DAY);
      expect(columnsOf(next)).toEqual(['id', 'name', 'amount', 'taxed']);
      expect(changes(next)).toEqual([
        {
          tableName,
          columns: ['score', 'percent'],
          annotations: 3,
          copyError: expect.stringContaining('The quota has been exceeded.'),
        },
      ]);
      expect(next.table.isPersistenceActive()).toBe(false);
      next.table.actions.setSort([{ column: 'name', direction: 'asc' }]);
      await leave(next);
    } finally {
      SessionStore.prototype.save = save;
    }
    expect(await rawSession(tableName)).toEqual(stored);

    const back = await visit(ORDERS);
    expect(await byId(back, 'score')).toEqual({ 1: 0.1, 2: 0.2, 3: 0.3 });
    expect(messagesOf(back)).toHaveLength(4);
    expect(back.table.isPersistenceActive()).toBe(true);
  });
});
