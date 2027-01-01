/**
 * A saved session over data that has changed since it was saved.
 *
 * A vector column holds one value for each row, and an annotation of a row
 * or a cell names its row, by number. Restored over other rows, they would
 * say of one row what was said of another. {@link fitSession} compares the
 * data with the fingerprint saved with the session before anything of it is
 * restored, and holds back what does not belong to it. The session as it was
 * stays in the store under a second name, and gives those back once the data
 * is again the data they belong to.
 */

import type { Annotation } from '../annotations/types';
import { columnNameKey } from '../core/columnNames';
import { mergeMissingColumns } from '../core/State';
import { heldBackCopyNames } from '../core/tableNames';
import type { WorkerBridge } from '../data/WorkerBridge';
import { columnReads } from '../derived/columnReads';
import { annotationsDropOf, noteAnnotationsDrop } from './annotationPersistence';
import { savesAsWritten } from './AutoSave';
import { fingerprintData, type LoadedData } from './dataFingerprint';
import type { SessionData } from './sessionData';
import type { SessionStore } from './SessionStore';
import {
  isPooledVectorRef,
  type HeldBackValues,
  type SerializedDerivedColumnDef,
  type SerializedStateSnapshot,
  type SessionSnapshot,
  type VectorValuePoolEntry,
} from './types';

/** A session made to fit the data loaded: see {@link fitSession}. */
export interface FittedSession {
  /** The session to restore. */
  snapshot: SessionSnapshot;
  /** What to save with it from now on. */
  data: SessionData;
  /** What was held back, for the app to be told. */
  heldBack?: Pick<HeldBackValues, 'columns' | 'annotations'>;
  /** Why the store could not keep a copy of it. */
  error?: unknown;
}

type Pool = SessionSnapshot['vectorValuePool'];
type Layout = Pick<
  SerializedStateSnapshot,
  'visibleColumns' | 'columnOrder' | 'columnWidths' | 'pinnedColumns' | 'hiddenColumnInfo'
>;

/** Why a save did not go: new data was asked for, or a clear, and the store is theirs. */
const SUPERSEDED = Symbol('superseded');

/** Whether `snapshot` holds something that belongs to the rows of its data. */
function holdsRowValues(snapshot: SessionSnapshot): boolean {
  const holdsVector = (step: { derivedColumns?: SerializedDerivedColumnDef[] }): boolean =>
    step.derivedColumns?.some((column) => column.kind === 'vector') === true;
  return (
    (snapshot.annotations?.annotations.length ?? 0) > 0 ||
    [snapshot, ...(snapshot.undoStack ?? []), ...(snapshot.redoStack ?? [])].some(holdsVector)
  );
}

/** How many values a vector column has, or `undefined` if it has none to count. */
function lengthOf(column: SerializedDerivedColumnDef, pool: Pool): number | undefined {
  if (column.kind === 'expression') return undefined;
  const values: ArrayLike<unknown> | undefined = isPooledVectorRef(column)
    ? pool?.[column._poolRef]?.values
    : column.values;
  return values?.length;
}

/**
 * The columns of `columns` that `picks` picks, and those whose expressions
 * read one, or read one that does, as {@link columnNameKey}s.
 */
function withReaders(
  columns: readonly SerializedDerivedColumnDef[],
  picks: (column: SerializedDerivedColumnDef) => boolean,
): Set<string> {
  const names = new Set(columns.filter(picks).map((column) => columnNameKey(column.name)));
  for (let before = 0; before < names.size;) {
    before = names.size;
    for (const column of columns) {
      if (column.kind === 'expression' && readsAny(column.expression, names)) {
        names.add(columnNameKey(column.name));
      }
    }
  }
  return names;
}

function readsAny(sql: string, names: ReadonlySet<string>): boolean {
  return [...columnReads(sql)].some((name) => names.has(name));
}

/**
 * `snapshot` without the vector columns that `fits` refuses, and without
 * what reads them, in its undo and redo steps too: undoing to one would bring
 * the values back. What else names them goes as the snapshot is restored, but
 * for a step's raw SQL filters, which are not looked into there.
 */
function withoutColumns(
  snapshot: SessionSnapshot,
  fits: (length: number | undefined) => boolean,
): { snapshot: SessionSnapshot; columns: string[] } {
  const pool = snapshot.vectorValuePool;
  const unfit = (column: SerializedDerivedColumnDef): boolean =>
    column.kind === 'vector' && !fits(lengthOf(column, pool));
  const strip = (step: SerializedStateSnapshot): SerializedStateSnapshot => {
    const gone = withReaders(step.derivedColumns ?? [], unfit);
    if (gone.size === 0) return step;
    return {
      ...step,
      derivedColumns: step.derivedColumns!.filter(({ name }) => !gone.has(columnNameKey(name))),
      filters: step.filters.filter(
        (filter) => filter.type !== 'raw-sql' || !readsAny(filter.sql, gone),
      ),
    };
  };

  const gone = withReaders(snapshot.derivedColumns, unfit);
  const stays = ({ name }: { name: string }): boolean => !gone.has(columnNameKey(name));
  const stripped: SessionSnapshot = {
    ...snapshot,
    derivedColumns: snapshot.derivedColumns.filter(stays),
  };
  if (snapshot.undoStack) stripped.undoStack = snapshot.undoStack.map(strip);
  if (snapshot.redoStack) stripped.redoStack = snapshot.redoStack.map(strip);
  if (pool) stripped.vectorValuePool = usedOf(pool, stripped);
  return {
    snapshot: stripped,
    columns: snapshot.derivedColumns.filter((column) => !stays(column)).map(({ name }) => name),
  };
}

/** The values of `pool` that a step of `snapshot` still names. */
function usedOf(
  pool: Record<string, VectorValuePoolEntry>,
  { undoStack = [], redoStack = [] }: SessionSnapshot,
): Record<string, VectorValuePoolEntry> {
  const used = new Set<string>();
  for (const { derivedColumns = [] } of [...undoStack, ...redoStack]) {
    for (const column of derivedColumns) if (isPooledVectorRef(column)) used.add(column._poolRef);
  }
  return Object.fromEntries(Object.entries(pool).filter(([key]) => used.has(key)));
}

/** Whether `annotation` is of a column that `columns` names. */
function isOfColumn(annotation: Annotation, columns: ReadonlySet<string>): boolean {
  return annotation.scope === 'column' && columns.has(columnNameKey(annotation.column));
}

/** The names of the columns of `data` and those `derived` from them, as {@link columnNameKey}s. */
function keysOf(
  data: readonly { name: string }[],
  derived: readonly { name: string }[],
): Set<string> {
  return new Set([...data, ...derived].map(({ name }) => columnNameKey(name)));
}

/**
 * `snapshot` with the columns and annotations of `copy` that `held` says were
 * held back from it; what of `held` is left, a column whose name another one
 * has, or whose length is not the data's; and whether anything came back.
 * With `everyAnnotation`, those that were not held back come back too: the
 * session's own are of other data.
 *
 * The columns come back in every undo and redo step: undoing what the user
 * did meanwhile should not take them away. So does their place in the
 * layout.
 */
function withHeldBack(
  snapshot: SessionSnapshot,
  copy: SessionSnapshot,
  held: HeldBackValues,
  data: LoadedData,
  everyAnnotation: boolean,
): { snapshot: SessionSnapshot; left: HeldBackValues | undefined; gaveBack: boolean } {
  const wanted = new Set(held.columns.map(columnNameKey));
  const columns = copy.derivedColumns.filter(({ name }) => wanted.has(columnNameKey(name)));
  /** The columns that can come back beside those `taken`. */
  const fitting = (taken: ReadonlySet<string>) => {
    const kept = withReaders(columns, (column) => {
      const fits = column.kind === 'expression' || lengthOf(column, undefined) === data.rows;
      return !fits || taken.has(columnNameKey(column.name));
    });
    return columns.filter(({ name }) => !kept.has(columnNameKey(name)));
  };

  const back = fitting(keysOf(data.schema, snapshot.derivedColumns));
  const names = new Set(back.map(({ name }) => name));
  const merged: SessionSnapshot = {
    ...withLayoutOf(snapshot, copy, names),
    derivedColumns: [...snapshot.derivedColumns, ...back],
  };
  if (copy.columnHeaderTooltips) {
    const tooltips = Object.entries(copy.columnHeaderTooltips).filter(([name]) => names.has(name));
    merged.columnHeaderTooltips = {
      ...Object.fromEntries(tooltips),
      ...snapshot.columnHeaderTooltips,
    };
  }

  // The steps name the values by a key, as a save writes them.
  const pool: Record<string, VectorValuePoolEntry> = { ...snapshot.vectorValuePool };
  const pooled = back.map((column): SerializedDerivedColumnDef => {
    if (column.kind === 'expression') return column;
    const { kind, name, vectorType } = column;
    let _poolRef = `held_${name}`;
    while (_poolRef in pool) _poolRef += '_';
    pool[_poolRef] = { vectorType, values: column.values as unknown[] };
    return { kind, name, vectorType, _poolRef };
  });
  const give = (step: SerializedStateSnapshot): SerializedStateSnapshot => {
    const own = step.derivedColumns ?? [];
    const free = new Set(fitting(keysOf(data.schema, own)).map(({ name }) => name));
    return {
      ...withLayoutOf(step, copy, free),
      derivedColumns: [...own, ...pooled.filter(({ name }) => free.has(name))],
    };
  };
  if (snapshot.undoStack) merged.undoStack = snapshot.undoStack.map(give);
  if (snapshot.redoStack) merged.redoStack = snapshot.redoStack.map(give);
  if (Object.keys(pool).length > 0) merged.vectorValuePool = pool;

  // Those of columns this session had all along stayed with it, and the user
  // may have removed one since.
  const unread = annotationsDropOf(copy) !== undefined;
  let returned = 0;
  if (copy.annotations && (everyAnnotation || held.annotations > 0)) {
    const had = keysOf(snapshot.dataFingerprint?.columns ?? data.schema, snapshot.derivedColumns);
    const own = snapshot.annotations?.annotations ?? [];
    const ids = new Set(own.map(({ id }) => id));
    const returning = copy.annotations.annotations.filter(
      (annotation) => !ids.has(annotation.id) && !isOfColumn(annotation, had),
    );
    const file = { ...copy.annotations, ...snapshot.annotations };
    returned = returning.length;
    if (returned > 0) merged.annotations = { ...file, annotations: [...own, ...returning] };
  }

  const leftColumns = held.columns.filter((name) => !names.has(name));
  const leftAnnotations = unread ? held.annotations : 0;
  const left =
    leftColumns.length > 0 || leftAnnotations > 0
      ? { ...held, columns: leftColumns, annotations: leftAnnotations, told: true }
      : undefined;
  return {
    snapshot: merged,
    left,
    gaveBack: left === undefined || names.size > 0 || returned > 0,
  };
}

/** `layout` with the columns `names` where `from` has them, as wide, pinned and hidden as there. */
function withLayoutOf<T extends Layout>(layout: T, from: Layout, names: ReadonlySet<string>): T {
  if (names.size === 0) return layout;
  const picked = <V>(record: Record<string, V>): Record<string, V> =>
    Object.fromEntries(Object.entries(record).filter(([name]) => names.has(name)));
  const have = new Set(layout.columnOrder);
  const shown = new Set([
    ...layout.visibleColumns,
    ...from.visibleColumns.filter((name) => names.has(name)),
  ]);
  const order = mergeMissingColumns(
    layout.columnOrder,
    [...from.columnOrder, ...names].filter((name) => have.has(name) || names.has(name)),
  );
  return {
    ...layout,
    columnOrder: order,
    visibleColumns: mergeMissingColumns(
      layout.visibleColumns,
      order.filter((name) => shown.has(name)),
    ),
    pinnedColumns: [
      ...layout.pinnedColumns,
      ...from.pinnedColumns.filter((name) => names.has(name)),
    ],
    columnWidths: { ...picked(from.columnWidths), ...layout.columnWidths },
    hiddenColumnInfo: { ...picked(from.hiddenColumnInfo), ...layout.hiddenColumnInfo },
  };
}

/**
 * Keep `snapshot` in `store` under a second name of `tableName`, other than
 * `taken`, saving it with `save`; or hand it back, to keep in the session
 * itself.
 */
async function keepCopy(
  store: SessionStore,
  save: (snapshot: SessionSnapshot) => Promise<void>,
  snapshot: SessionSnapshot,
  tableName: string,
  taken: string | undefined,
): Promise<Pick<HeldBackValues, 'copyName' | 'copy'>> {
  const copy = { ...snapshot };
  delete copy.heldBack;
  const [first, second] = heldBackCopyNames(tableName);
  const copyName = taken === first ? second : first;
  // A store of the app's own may keep one session whatever its table's name
  // is, and would lose this one to the next save.
  if (!savesAsWritten(store)) {
    const other = await store.load(copyName);
    if (other && other.tableName !== copyName) return { copy };
  }
  try {
    await save({ ...copy, tableName: copyName });
  } catch (error) {
    // What landed of it.
    if (error !== SUPERSEDED) await deleteCopy(store, copyName);
    throw error;
  }
  return { copyName };
}

/** Delete a copy that nothing names. One that stays is replaced in its turn. */
async function deleteCopy(store: SessionStore, copyName: string): Promise<void> {
  try {
    await store.delete(copyName);
  } catch {
    // It takes space, and nothing reads it.
  }
}

/** The earlier session that `held` says where to find, if it is there. */
async function readCopy(
  store: SessionStore,
  held: HeldBackValues,
): Promise<SessionSnapshot | null> {
  if (held.copy) return held.copy;
  if (held.copyName === undefined) return null;
  const copy = await store.load(held.copyName);
  return copy?.tableName === held.copyName ? copy : null;
}

/**
 * Make `stored`, the session saved for the table, fit `data`, just loaded
 * under its name:
 *
 * - On changed data, hold back its vector columns, with the columns that read
 *   them, and its annotations of rows, of cells, and of columns that are gone.
 * - On data with more rows after the ones it had, or for a session without a
 *   fingerprint, hold back the vector columns that have another number of
 *   values than the data has rows. So do one that has fewer.
 * - Give back what an earlier change held back, if the data is that data.
 *
 * What is held back stays in `store`: the session is saved there whole,
 * under a second name, and then without it under its own. Both are saved
 * here, each once the one before has landed, so that at every point the store
 * has every value. When the copy cannot be saved, the stored session is left
 * as it is, and is not to be saved over.
 *
 * Rejects, `stored` being as it was, when DuckDB cannot tell the data apart,
 * and once `isCurrent` says that the load is no longer the table's: nothing is
 * saved from then on, as a clear may have deleted the session.
 */
export async function fitSession(
  stored: SessionSnapshot,
  data: LoadedData,
  bridge: WorkerBridge,
  store: SessionStore,
  isCurrent: () => boolean = () => true,
): Promise<FittedSession> {
  const before = stored.heldBack;
  if (!before && !holdsRowValues(stored)) return { snapshot: stored, data: {} };

  const { fingerprint, matches } = await fingerprintData(bridge, data, [
    stored.dataFingerprint,
    before?.data,
  ]);
  const [match, copyMatch] = matches;
  const changed = match === 'changed';
  const save = async (snapshot: SessionSnapshot): Promise<void> => {
    if (!isCurrent()) throw SUPERSEDED;
    await store.save(snapshot);
  };

  // What does not belong to this data goes.
  const { snapshot: fitting, columns } = withoutColumns(
    stored,
    (length) => !changed && (length === undefined || length === data.rows),
  );
  let snapshot = fitting;
  const file = stored.annotations;
  let annotations = 0;
  if (changed && file) {
    const have = keysOf(data.schema, snapshot.derivedColumns);
    const staying = file.annotations.filter((annotation) => isOfColumn(annotation, have));
    annotations = file.annotations.length - staying.length;
    if (annotations > 0) {
      snapshot = { ...snapshot, annotations: { ...file, annotations: staying } };
      if (staying.length === 0) delete snapshot.annotations;
    }
  }
  const holds = columns.length > 0 || annotations > 0;

  // What an earlier change held back comes, if it belongs to this data. A
  // copy without a fingerprint has vector columns alone, told by their length.
  let held = before;
  let gaveBack = false;
  const fits = before?.data ? copyMatch === 'same' : true;
  const every = changed && before?.data !== undefined;
  if (before && fits && (before.rows === data.rows || before.annotations > 0 || every)) {
    const copy = await readCopy(store, before);
    if (copy === null) held = undefined;
    else ({ snapshot, left: held, gaveBack } = withHeldBack(snapshot, copy, before, data, every));
  }

  let error: unknown;
  if (holds) {
    try {
      held = {
        columns,
        annotations,
        rows: stored.dataFingerprint?.rows ?? vectorRows(stored, columns),
        ...(stored.dataFingerprint ? { data: stored.dataFingerprint } : {}),
        ...(await keepCopy(store, save, stored, data.tableName, before?.copyName)),
      };
    } catch (cause) {
      if (cause === SUPERSEDED) throw cause;
      error = cause ?? new Error('The store kept no copy of the session');
    }
  }

  snapshot = { ...snapshot, timestamp: Date.now() };
  snapshot.dataFingerprint = fingerprint;
  if (held) snapshot.heldBack = held;
  else delete snapshot.heldBack;
  // Annotations the store could not attach, which it noted on the session.
  const drop = annotationsDropOf(stored);
  if (drop) noteAnnotationsDrop(snapshot, drop);

  if (error === undefined && (holds || gaveBack)) {
    let saved = true;
    try {
      await save(snapshot);
    } catch (cause) {
      if (cause === SUPERSEDED) throw cause;
      // The next save meets with the same, and reports it.
      saved = false;
    }
    if (saved && before?.copyName !== undefined && before.copyName !== held?.copyName) {
      await deleteCopy(store, before.copyName);
    }
  }

  // Told once: a load that another one overtook, or a table destroyed as it
  // loaded, told nobody, and its session says so.
  const tell = holds ? { columns, annotations } : held?.told ? undefined : held;
  return {
    snapshot,
    data: {
      fingerprint,
      heldBack: held && { ...held, told: true },
      unsaved: tell !== undefined || stored.dataFingerprint?.hash !== fingerprint.hash,
      keepStored: error !== undefined,
    },
    ...(tell ? { heldBack: { columns: tell.columns, annotations: tell.annotations } } : {}),
    ...(error !== undefined ? { error } : {}),
  };
}

/** How many rows the data of `snapshot` had, by the vector columns among `columns`. */
function vectorRows(snapshot: SessionSnapshot, columns: readonly string[]): number {
  const lengths = snapshot.derivedColumns
    .filter(({ name }) => columns.includes(name))
    .map((column) => lengthOf(column, undefined));
  return lengths.find((length) => length !== undefined) ?? 0;
}
