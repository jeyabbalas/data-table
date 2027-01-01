/**
 * What a saved session keeps, holds back and gets back as the data under its
 * table's name changes: `fitSession`, over a store in memory and a bridge
 * that says what the data is.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Annotation } from '@/annotations/types';
import type { ColumnSchema } from '@/core/types';
import type { WorkerBridge } from '@/data/WorkerBridge';
import { annotationsDropOf, noteAnnotationsDrop } from '@/persistence/annotationPersistence';
import { fitSession } from '@/persistence/heldBack';
import { deserializeStateSnapshot } from '@/persistence/serialization';
import { SessionStore } from '@/persistence/SessionStore';
import type { SerializedStateSnapshot, SessionSnapshot } from '@/persistence/types';
import { sessionSnapshot } from '../helpers/sessionDatabases';

const schema = ['__rowid__', 'id', 'name'].map(
  (name) => ({ name, type: 'integer', originalType: 'BIGINT' }) as ColumnSchema,
);

/** Data by the hash of its rows: `'abc'` is three rows, and starts as `'ab'` does. */
function dataOf(content: string, columns = schema) {
  const bridge = {
    query: async (sql: string) => {
      const row: Record<string, unknown> = { version: 'v1' };
      for (const [, first, key] of sql.matchAll(
        /bit_xor\(.*?\)\)\)(?: FILTER \(WHERE "__rowid__" < (\d+)\))? AS VARCHAR\), ''\) AS (h\d+)/g,
      )) {
        row[key!] = content.slice(0, first === undefined ? undefined : Number(first));
      }
      return [row];
    },
  } as unknown as WorkerBridge;
  return { data: { tableName: 't', rows: content.length, schema: columns }, bridge };
}

const fingerprintOf = (content: string, columns = schema) => ({
  duckdb: 'v1',
  rows: content.length,
  columns: columns.map(({ name, originalType }) => ({ name, type: originalType })),
  hash: content,
});

/** A `SessionStore` whose records are in `records`. */
class MemoryStore extends SessionStore {}
let records: Map<string, SessionSnapshot>;
let writes: string[];
let store: SessionStore;

beforeEach(() => {
  records = new Map();
  writes = [];
  store = new MemoryStore();
  store.load = async (name) => structuredClone(records.get(name) ?? null);
  store.delete = async (name) => {
    writes.push(`delete ${name}`);
    records.delete(name);
  };
  vi.spyOn(SessionStore.prototype, 'save').mockImplementation(async (snapshot) => {
    writes.push(`save ${snapshot.tableName}`);
    records.set(snapshot.tableName!, structuredClone(snapshot));
  });
});

const COPY = '__dt_held_back_1_t';
const vector = (name: string, content: string) => ({
  kind: 'vector' as const,
  name,
  vectorType: 'string' as const,
  values: [...content],
});
const expression = (name: string, sql: string) => ({
  kind: 'expression' as const,
  name,
  expression: sql,
});
const annotation = (id: string, of: Partial<Annotation>): Annotation =>
  ({ id, severity: 'info', message: id, createdAt: '', updatedAt: '', ...of }) as Annotation;
const step = (overrides: Partial<SerializedStateSnapshot> = {}): SerializedStateSnapshot => ({
  filters: [],
  sortColumns: [],
  visibleColumns: ['id', 'name'],
  columnOrder: ['__rowid__', 'id', 'name'],
  columnWidths: {},
  pinnedColumns: [],
  hiddenColumnInfo: {},
  derivedColumns: [],
  ...overrides,
});

/** A session on `content` with a vector column of it, and one annotation of a row. */
const session = (content: string, overrides: Partial<SessionSnapshot> = {}): SessionSnapshot =>
  sessionSnapshot({
    derivedColumns: [vector('score', content)],
    visibleColumns: ['id', 'score', 'name'],
    columnOrder: ['__rowid__', 'id', 'score', 'name'],
    annotations: { version: 1, annotations: [annotation(content, { scope: 'row', rowId: 0 })] },
    dataFingerprint: fingerprintOf(content),
    ...overrides,
  });

/** What a visit restores of `stored`, or of the session in the store, over `content`. */
async function visit(content: string, stored = records.get('t')!) {
  const { data, bridge } = dataOf(content);
  return fitSession(structuredClone(stored), data, bridge, store);
}
const namesOf = ({ derivedColumns = [] }: { derivedColumns?: { name: string }[] }) =>
  derivedColumns.map(({ name }) => name);
const idsOf = ({ annotations }: SessionSnapshot) => annotations?.annotations.map(({ id }) => id);

describe('fitSession', () => {
  it('asks nothing for a session that holds nothing of the rows', async () => {
    const stored = session('abc', { derivedColumns: [expression('x', 'id')] });
    delete stored.annotations;
    const bridge = { query: vi.fn() } as unknown as WorkerBridge;
    const fitted = await fitSession(stored, dataOf('xyz').data, bridge, store);
    expect(fitted).toEqual({ snapshot: stored, data: {} });
    expect(bridge.query).not.toHaveBeenCalled();
  });

  it('leaves a session on its own data as it is, and writes nothing', async () => {
    const stored = session('abc');
    const { snapshot, data, heldBack } = await visit('abc', stored);
    expect(snapshot).toEqual({ ...stored, timestamp: expect.any(Number) });
    expect(data.unsaved).toBe(false);
    expect(heldBack).toBeUndefined();
    expect(writes).toEqual([]);
  });

  it('saves the copy, then the session without it, then drops the copy before', async () => {
    await visit('xyz', session('abc'));
    expect(writes).toEqual([`save ${COPY}`, 'save t']);
    expect(records.get(COPY)).toEqual({ ...session('abc'), tableName: COPY });
    expect(records.get('t')).toMatchObject({
      derivedColumns: [],
      dataFingerprint: { hash: 'xyz' },
      heldBack: { columns: ['score'], annotations: 1, rows: 3, copyName: COPY },
    });

    // The app adds a column of its own to the new data, which changes again.
    writes.length = 0;
    const own = { derivedColumns: [vector('score', 'xyz')] };
    await visit('mno', { ...records.get('t')!, ...own });
    expect(writes).toEqual(['save __dt_held_back_2_t', 'save t', `delete ${COPY}`]);
    expect(records.get('__dt_held_back_2_t')).toMatchObject(own);
  });

  it('tells in the next load when the load that held back did not get to', async () => {
    const first = await visit('xyz', session('abc'));
    expect(first.heldBack).toEqual({ columns: ['score'], annotations: 1 });
    // The record is as that load saved it. AutoSave saves it told.
    const second = await visit('xyz');
    expect(second.heldBack).toEqual({ columns: ['score'], annotations: 1 });
    expect(second.data).toMatchObject({ unsaved: true, heldBack: { told: true } });
    const third = await visit('xyz', { ...second.snapshot, heldBack: second.data.heldBack! });
    expect(third.heldBack).toBeUndefined();
    expect(third.data.heldBack).toMatchObject({ copyName: COPY });
  });

  it("stops at once when the load is no longer the table's", async () => {
    const { data, bridge } = dataOf('xyz');
    let current = true;
    const save = vi.mocked(SessionStore.prototype.save);
    await expect(
      fitSession(session('abc'), data, bridge, store, () => false),
    ).rejects.toBeDefined();
    expect(writes).toEqual([]);

    const put = save.getMockImplementation()!;
    save.mockImplementation(async (snapshot) => {
      await put(snapshot);
      current = false;
    });
    const overtaken = fitSession(session('abc'), data, bridge, store, () => current);
    await expect(overtaken).rejects.toBeDefined();
    expect(writes).toEqual([`save ${COPY}`]);
  });

  it('holds back what a step has of the values, and prunes the values none has', async () => {
    const stored = session('abc', {
      undoStack: [
        step(),
        step({
          derivedColumns: [
            { kind: 'vector', name: 'score', vectorType: 'string', _poolRef: 'vp_0' },
            expression('twice', '"SCORE" || score'),
            expression('thrice', 'twice || id'),
            expression('other', "'score' || id"),
          ],
          filters: [
            { type: 'raw-sql', column: '__raw__1', sql: "thrice = 'x'" },
            { type: 'raw-sql', column: '__raw__2', sql: 'id > 1' },
          ] as never,
        }),
      ],
      redoStack: [
        step({
          derivedColumns: [
            { kind: 'vector', name: 'short', vectorType: 'string', _poolRef: 'vp_1' },
          ],
        }),
      ],
      vectorValuePool: {
        vp_0: { vectorType: 'string', values: [...'abc'] },
        vp_1: { vectorType: 'string', values: [...'abcd'] },
      },
    });

    const changed = (await visit('xyz', stored)).snapshot;
    expect(changed.undoStack!.map(namesOf)).toEqual([[], ['other']]);
    expect(changed.undoStack![1]!.filters).toMatchObject([{ sql: 'id > 1' }]);
    expect(changed.redoStack!.map(namesOf)).toEqual([[]]);
    expect(changed.vectorValuePool).toEqual({});

    // On more rows, those with as many values as there are rows stay.
    const grown = (await visit('abcd', stored)).snapshot;
    expect(grown.undoStack!.map(namesOf)).toEqual([[], ['other']]);
    expect(grown.redoStack!.map(namesOf)).toEqual([['short']]);
    expect(Object.keys(grown.vectorValuePool!)).toEqual(['vp_1']);
  });

  it('keeps the annotations of columns that are there', async () => {
    const annotations = [
      annotation('cell', { scope: 'cell', rowId: 1, column: 'id' }),
      annotation('id', { scope: 'column', column: 'id' }),
      annotation('gone', { scope: 'column', column: 'gone' }),
      annotation('score', { scope: 'column', column: 'score' }),
      annotation('twice', { scope: 'column', column: 'twice' }),
    ];
    const stored = session('abc', {
      derivedColumns: [vector('score', 'abc'), expression('twice', 'id * 2')],
      annotations: { version: 1, annotations, reviewer: 'ann' } as never,
    });
    const { snapshot, heldBack } = await visit('xyz', stored);
    expect(idsOf(snapshot)).toEqual(['id', 'twice']);
    expect(snapshot.annotations).toMatchObject({ reviewer: 'ann' });
    expect(heldBack).toEqual({ columns: ['score'], annotations: 3 });
  });

  it('puts a column back where it was, as it was, in every step too', async () => {
    const shape = {
      pinnedColumns: ['id'],
      columnWidths: { score: 300 },
      columnHeaderTooltips: { score: { title: "The model's" } },
    };
    await visit('xyz', session('abc', shape));
    const meanwhile: SessionSnapshot = {
      ...records.get('t')!,
      visibleColumns: ['id', 'name'],
      columnOrder: ['id', '__rowid__', 'name'],
      pinnedColumns: ['id'],
      columnWidths: { name: 90 },
      columnHeaderTooltips: { id: { title: 'Key' } },
      undoStack: [step(), step({ visibleColumns: ['id'] })],
      redoStack: [],
    };
    const { snapshot, data, heldBack } = await visit('abc', meanwhile);
    expect(heldBack).toBeUndefined();
    expect(data.heldBack).toBeUndefined();
    expect(snapshot).toMatchObject({
      derivedColumns: [vector('score', 'abc')],
      visibleColumns: ['id', 'score', 'name'],
      columnOrder: ['id', '__rowid__', 'score', 'name'],
      pinnedColumns: ['id'],
      columnWidths: { name: 90, score: 300 },
      columnHeaderTooltips: { id: { title: 'Key' }, score: { title: "The model's" } },
    });
    expect(idsOf(snapshot)).toEqual(['abc']);
    expect(records.has(COPY)).toBe(false);

    const pool = new Map(
      Object.entries(snapshot.vectorValuePool!).map(([key, { values }]) => [key, values]),
    );
    const [first, second] = snapshot.undoStack!.map((saved) =>
      deserializeStateSnapshot(saved, new Set(['__rowid__', 'id', 'name', 'score']), pool),
    );
    expect(first!.derivedColumns).toEqual([vector('score', 'abc')]);
    expect(first!.visibleColumns).toEqual(['id', 'score', 'name']);
    expect(second!.visibleColumns).toEqual(['id', 'score']);
  });

  it('brings back the pin and the hidden state of a column', async () => {
    const hidden = {
      score: { column: 'score', leftNeighbor: 'id', rightNeighbor: 'name' },
    };
    await visit(
      'xyz',
      session('abc', {
        derivedColumns: [vector('score', 'abc'), vector('rank', 'abc')],
        visibleColumns: ['rank', 'id', 'name'],
        columnOrder: ['rank', '__rowid__', 'id', 'score', 'name'],
        pinnedColumns: ['rank'],
        hiddenColumnInfo: hidden,
      }),
    );
    const { snapshot } = await visit('abc', {
      ...records.get('t')!,
      visibleColumns: ['id', 'name'],
      columnOrder: ['__rowid__', 'id', 'name'],
      pinnedColumns: [],
      hiddenColumnInfo: {},
    });
    expect(snapshot).toMatchObject({
      visibleColumns: ['rank', 'id', 'name'],
      columnOrder: ['rank', '__rowid__', 'id', 'score', 'name'],
      pinnedColumns: ['rank'],
      hiddenColumnInfo: hidden,
    });
  });

  it('keeps back a column whose name is taken by then, and what reads it', async () => {
    const columns = [
      vector('score', 'abc'),
      expression('twice', 'score || score'),
      vector('rank', 'abc'),
    ];
    await visit('xyz', session('abc', { derivedColumns: columns }));
    const { snapshot, data } = await visit('abc', {
      ...records.get('t')!,
      derivedColumns: [expression('Score', 'id')],
    });
    expect(namesOf(snapshot)).toEqual(['Score', 'rank']);
    expect(idsOf(snapshot)).toEqual(['abc']);
    expect(data.heldBack).toMatchObject({ columns: ['score', 'twice'], annotations: 0 });

    // They come once it is free, and the annotations not again.
    writes.length = 0;
    const freed = { ...records.get('t')!, derivedColumns: [vector('rank', 'abc')] };
    delete freed.annotations;
    const later = await visit('abc', freed);
    expect(namesOf(later.snapshot)).toEqual(['rank', 'score', 'twice']);
    expect(idsOf(later.snapshot)).toBeUndefined();
    expect(writes).toEqual(['save t', `delete ${COPY}`]);
  });

  it('gives the annotations back on more rows, and the columns once they fit', async () => {
    await visit('xyz', session('abc'));
    const grown = await visit('abcd');
    expect(namesOf(grown.snapshot)).toEqual([]);
    expect(idsOf(grown.snapshot)).toEqual(['abc']);
    expect(grown.data.heldBack).toMatchObject({ columns: ['score'], annotations: 0 });

    const load = vi.spyOn(store, 'load');
    await visit('abcd');
    expect(load).not.toHaveBeenCalled();
    expect(namesOf((await visit('abc')).snapshot)).toEqual(['score']);
  });

  it('keeps on naming annotations of the copy that could not be read', async () => {
    await visit('xyz', session('abc'));
    const { load } = store;
    store.load = async (name) => {
      const copy = await load(name);
      delete copy!.annotations;
      noteAnnotationsDrop(copy!, { reason: 'unavailable', count: 1 });
      return copy;
    };
    const { snapshot, data } = await visit('abc');
    expect(namesOf(snapshot)).toEqual(['score']);
    expect(data.heldBack).toMatchObject({ columns: [], annotations: 1 });
    expect(records.has(COPY)).toBe(true);
    store.load = load;
    expect(idsOf((await visit('abc')).snapshot)).toEqual(['abc']);
  });

  it('says on that the stored annotations were not attached', async () => {
    const stored = session('abc');
    delete stored.annotations;
    noteAnnotationsDrop(stored, { reason: 'missing', count: 4 });
    const { data, bridge } = dataOf('xyz');
    const { snapshot } = await fitSession(stored, data, bridge, store);
    expect(annotationsDropOf(snapshot)).toEqual({ reason: 'missing', count: 4 });
  });

  it('forgets a copy that is gone', async () => {
    await visit('xyz', session('abc'));
    records.delete(COPY);
    const { snapshot, data } = await visit('abc');
    expect(namesOf(snapshot)).toEqual([]);
    expect(data.heldBack).toBeUndefined();
  });

  it('tells by its length whether a column of a session without a fingerprint fits', async () => {
    const stored = session('abc');
    delete stored.dataFingerprint;
    const grown = await visit('wxyz', stored);
    expect(grown.heldBack).toEqual({ columns: ['score'], annotations: 0 });
    expect(idsOf(grown.snapshot)).toEqual(['abc']);

    const back = await visit('abc');
    expect(namesOf(back.snapshot)).toEqual(['score']);
  });

  it('gives no copy of another DuckDB version back', async () => {
    await visit('xyz', session('abc'));
    const stored = structuredClone(records.get('t')!);
    stored.heldBack!.data!.duckdb = 'v0';
    stored.dataFingerprint!.duckdb = 'v0';
    const { snapshot, data } = await visit('xyz', stored);
    expect(namesOf(snapshot)).toEqual([]);
    expect(idsOf(snapshot)).toBeUndefined();
    expect(data.heldBack).toMatchObject({ copyName: COPY });
  });

  it('deletes what landed of a copy that could not be saved, and the session stays', async () => {
    vi.mocked(SessionStore.prototype.save).mockRejectedValue(new Error('disk full'));
    const { snapshot, data, heldBack, error } = await visit('xyz', session('abc'));
    expect(error).toEqual(new Error('disk full'));
    expect(data.keepStored).toBe(true);
    expect(namesOf(snapshot)).toEqual([]);
    expect(heldBack).toEqual({ columns: ['score'], annotations: 1 });
    expect(writes).toEqual([`delete ${COPY}`]);
  });
});
