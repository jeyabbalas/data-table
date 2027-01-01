/**
 * State Serialization / Deserialization
 *
 * Converts between the live reactive TableState (Signals, Maps, Dates)
 * and the JSON-serializable SessionSnapshot for persistence.
 */

import type { AnnotationStore } from '../annotations/AnnotationStore';
import { normalizeColumnHeaderTooltip } from '../core/columnHeaderTooltip';
import { DataTableError } from '../core/errors';
import { batch } from '../core/Signal';
import { readableSort } from '../core/sortDirection';
import {
  type TableState,
  type HiddenColumnInfo,
  consistentColumnOrder,
  pinnedColumnsFirst,
} from '../core/State';
import type { ColumnHeaderTooltipContent } from '../core/types';
import type { UndoManager, StateSnapshot } from '../core/UndoManager';
import type { VectorColumnDef } from '../derived/types';
import { mergePresets, type FilterPresetManager } from '../filters/FilterPresets';
import type { Filter } from '../filters/FilterTypes';
import { normalizeRestoredFilters } from '../filters/restoredFilters';
import {
  adoptAnnotationFile,
  annotationsDropOf,
  holdBackSnapshotAnnotations,
  noteAnnotationsRefused,
  setSnapshotAnnotations,
} from './annotationPersistence';
import type { AnnotationFileCache, AnnotationsDropReason } from './annotationPersistence';
import { sessionDataOf } from './sessionData';
import { serializeFilter, deserializeFilter } from './SessionStore';
import type { SessionSnapshot, SerializedStateSnapshot, VectorValuePoolEntry } from './types';
import { SNAPSHOT_VERSION, isPooledVectorRef } from './types';

// ── Vector values ─────────────────────────────────────────────────────

/**
 * A function that copies the values of vector columns into plain arrays,
 * once for each array it is handed: a column and its undo steps then share
 * one copy, which a structured clone stores once.
 *
 * With `byContent`, arrays with equal values share one copy too. A record
 * saved before the copies were shared holds the same values once for each
 * visit, and one a store of the app's own kept as JSON holds the column's
 * and its undo steps' apart; restored as they are, each would be saved again
 * beside those of the next visit.
 */
function vectorCopies(byContent = false): (values: ArrayLike<unknown>) => unknown[] {
  const copies = new Map<ArrayLike<unknown>, unknown[]>();
  return (values) => {
    let copy = copies.get(values);
    if (copy === undefined) {
      if (byContent) copy = [...copies.values()].find((made) => sameValues(made, values));
      copy ??= Array.from(values);
      copies.set(values, copy);
    }
    return copy;
  };
}

function sameValues(a: ArrayLike<unknown>, b: ArrayLike<unknown>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!Object.is(a[i], b[i])) return false;
  }
  return true;
}

/**
 * `order`, whose pinned columns come first, with each column of the data,
 * `dataColumns`, that it lacks at its place in the data's order rather than
 * at the end, after the pinned ones: a column the data gained since the order
 * was saved, which is listed, hidden. So `__rowid__`, the data's first, stays
 * leftmost in an order saved before tables had it.
 */
function withGainedColumns(
  order: readonly string[],
  dataColumns: readonly string[],
  pinned: readonly string[],
): string[] {
  const known = new Set(order);
  const withNew = [...order];
  dataColumns.forEach((column, i) => {
    if (!known.has(column)) withNew.splice(Math.min(i, withNew.length), 0, column);
  });
  return pinnedColumnsFirst(withNew, pinned);
}

// ── StateSnapshot serialization (undo/redo stacks) ────────────────────

/** Convert a runtime StateSnapshot to a JSON-safe SerializedStateSnapshot. */
export function serializeStateSnapshot(snap: StateSnapshot): SerializedStateSnapshot {
  return {
    filters: snap.filters.map(serializeFilter),
    sortColumns: snap.sortColumns.map((s) => ({ ...s })),
    visibleColumns: [...snap.visibleColumns],
    columnOrder: [...snap.columnOrder],
    columnWidths: Object.fromEntries(snap.columnWidths),
    pinnedColumns: [...snap.pinnedColumns],
    hiddenColumnInfo: Object.fromEntries(
      Array.from(snap.hiddenColumnInfo.entries()).map(([k, v]) => [k, { ...v }]),
    ),
    // Deep copy for IndexedDB independence (vector values need their own array).
    // Array.from works on both plain arrays and TypedArrays.
    derivedColumns: snap.derivedColumns.map((d) => {
      if (d.kind === 'expression') return { ...d };
      return {
        ...d,
        values: Array.from(d.values as ArrayLike<unknown>),
      } as typeof d;
    }),
  };
}

/**
 * Convert a SerializedStateSnapshot back to a runtime StateSnapshot.
 *
 * Validates all fields against validColumns — stale column references
 * are silently dropped, as is a sort whose direction is not one, matching
 * restoreStateFromSnapshot behavior.
 * Derived column names from the entry itself are added to the valid set
 * so that references to derived columns aren't stripped as stale.
 *
 * `dataColumns` are the columns of the data now, in its order: one the entry
 * lacks, which the data gained since, goes into its column order, hidden, as
 * it does into the restored table's. Undoing to an entry without it left the
 * column out of the column chooser and of the exports. Derived columns are
 * not among them: one the entry lacks came after it.
 */
export function deserializeStateSnapshot(
  s: SerializedStateSnapshot,
  validColumns: Set<string>,
  hydratedPool?: Map<string, unknown[]>,
  dataColumns: readonly string[] = [],
): StateSnapshot {
  // Expand valid set with derived column names from this snapshot entry
  const effectiveValid = new Set(validColumns);
  if (s.derivedColumns) {
    for (const d of s.derivedColumns) effectiveValid.add(d.name);
  }

  const filters = s.filters
    .map(deserializeFilter)
    .filter(
      (f): f is Filter =>
        f !== null &&
        (f.type === 'raw-sql' || f.type === 'annotated' || effectiveValid.has(f.column)),
    );

  const sortColumns = readableSort(s.sortColumns).filter((sc) => effectiveValid.has(sc.column));

  let savedVisible = s.visibleColumns.filter((c) => effectiveValid.has(c));
  if (savedVisible.length === 0) {
    savedVisible = [...effectiveValid];
  }

  // Undoing to an entry saved before the column actions kept pinned columns
  // first, and visible columns in `columnOrder`, would bring that back.
  const consistent = consistentColumnOrder(
    savedVisible,
    s.columnOrder.filter((c) => effectiveValid.has(c)),
    s.pinnedColumns.filter((c) => effectiveValid.has(c)),
  );
  const { visibleColumns, pinnedColumns } = consistent;
  const columnOrder = withGainedColumns(consistent.columnOrder, dataColumns, pinnedColumns);

  const columnWidths = new Map<string, number>();
  for (const [col, width] of Object.entries(s.columnWidths)) {
    if (effectiveValid.has(col)) columnWidths.set(col, width);
  }

  const hiddenColumnInfo = new Map<string, HiddenColumnInfo>();
  for (const [col, info] of Object.entries(s.hiddenColumnInfo)) {
    if (effectiveValid.has(col)) {
      hiddenColumnInfo.set(col, {
        column: info.column,
        leftNeighbor:
          info.leftNeighbor && effectiveValid.has(info.leftNeighbor) ? info.leftNeighbor : null,
        rightNeighbor:
          info.rightNeighbor && effectiveValid.has(info.rightNeighbor) ? info.rightNeighbor : null,
      });
    }
  }

  // Restore derived columns — resolve pool references (v4+) or deep-copy inline values (pre-v4)
  const derivedColumns = s.derivedColumns
    ? s.derivedColumns.map((d) => {
        if (d.kind === 'expression') return { ...d };
        if (isPooledVectorRef(d)) {
          // Pool reference: share the hydrated array (safe — vector values are never mutated in place)
          const values = hydratedPool?.get(d._poolRef);
          if (!values)
            return {
              kind: 'vector' as const,
              name: d.name,
              vectorType: d.vectorType,
              values: [] as unknown[],
            } as VectorColumnDef;
          return {
            kind: 'vector' as const,
            name: d.name,
            vectorType: d.vectorType,
            values,
          } as VectorColumnDef;
        }
        // Inline values (pre-v4 backward compat): deep copy for IndexedDB independence
        return {
          ...d,
          values: Array.from(d.values as ArrayLike<unknown>),
        } as typeof d;
      })
    : [];

  return {
    filters,
    sortColumns,
    visibleColumns,
    columnOrder,
    columnWidths,
    pinnedColumns,
    hiddenColumnInfo,
    derivedColumns,
  };
}

// ── Session snapshot (full table state + optional undo stacks) ────────

/** Options for {@link snapshotFromState}. */
export interface SnapshotOptions {
  /**
   * Whether the snapshot carries the annotations themselves (default `true`);
   * the severity filter is captured either way. `AutoSave` turns it off once
   * the annotations no longer fit in the IndexedDB quota, and a
   * `SessionStore` then leaves the stored ones as they are.
   */
  annotations?: boolean;
  /**
   * Whether the annotations' file is taken only when the snapshot's
   * `annotations` is first read (default `false`), which a `SessionStore`
   * that finds them unchanged never does. Read once the annotation store's
   * content has changed, it is `undefined`, and a `SessionStore` saves the
   * snapshot as if they were held back. `AutoSave` asks for it when it saves
   * to a `SessionStore`.
   */
  lazyAnnotations?: boolean;
  /**
   * Without `lazyAnnotations`, the file to hand out: the same object while
   * the annotations do not change.
   *
   * @internal
   */
  annotationFiles?: AnnotationFileCache | undefined;
}

/**
 * Part of a saved session that its restore left out, having restored the
 * rest: today, annotations the session store could not attach to the
 * snapshot (noted on it by `SessionStore.load`), or that
 * `AnnotationStore.loadJSON` refused. The facade reports it as a `warning`
 * event.
 */
export interface RestoreIssue {
  code: 'PERSISTENCE_ANNOTATIONS_DROPPED';
  tableName: string | null;
  details: {
    reason: AnnotationsDropReason;
    /** How many annotations the session was saved with, when known. */
    count?: number;
    /** The refusal's `DataTableError.code`, for one that has a code. */
    errorCode?: string;
    errorMessage?: string;
  };
}

/**
 * Capture the current TableState as a serializable SessionSnapshot.
 *
 * Reads all relevant signals, converts Maps to Records, and serializes
 * filters (wrapping Date objects as DateWrapper markers).
 *
 * If an UndoManager is provided, its undo/redo stacks are serialized
 * and included in the snapshot for persistence across refreshes.
 *
 * The annotations' file carries the token of the annotation store's
 * content, the same until it changes, which a `SessionStore` compares to
 * tell whether to write them; a custom store must not change the file.
 */
export function snapshotFromState(
  state: TableState,
  undoManager?: UndoManager,
  presetManager?: FilterPresetManager,
  annotationStore?: AnnotationStore,
  options: SnapshotOptions = {},
): SessionSnapshot {
  // Shared by the columns and the pool: IndexedDB stores an array that a
  // record holds twice once.
  const copyOf = vectorCopies();
  const snapshot: SessionSnapshot = {
    version: SNAPSHOT_VERSION,
    timestamp: Date.now(),
    tableName: state.baseTableName.get() ?? state.tableName.get(),
    filters: state.filters.get().map(serializeFilter),
    sortColumns: [...state.sortColumns.get()],
    visibleColumns: [...state.visibleColumns.get()],
    columnOrder: [...state.columnOrder.get()],
    columnWidths: Object.fromEntries(state.columnWidths.get()),
    pinnedColumns: [...state.pinnedColumns.get()],
    hiddenColumnInfo: Object.fromEntries(state.hiddenColumnInfo.get()),
    derivedColumns: state.derivedColumns.get().map((d) => {
      if (d.kind === 'expression') return { ...d };
      return { ...d, values: copyOf(d.values as ArrayLike<unknown>) } as typeof d;
    }),
  };

  if (undoManager) {
    const { undoStack, redoStack } = undoManager.getStacks();

    // Build a vector value pool to deduplicate vector column values across
    // stack entries. captureSnapshot() shares array references for unchanged
    // vector columns, so reference identity detects duplicates efficiently.
    const seenArrays = new Map<ArrayLike<unknown>, string>();
    const pool: Record<string, VectorValuePoolEntry> = {};

    const serializeWithPool = (snap: StateSnapshot): SerializedStateSnapshot => ({
      filters: snap.filters.map(serializeFilter),
      sortColumns: snap.sortColumns.map((s) => ({ ...s })),
      visibleColumns: [...snap.visibleColumns],
      columnOrder: [...snap.columnOrder],
      columnWidths: Object.fromEntries(snap.columnWidths),
      pinnedColumns: [...snap.pinnedColumns],
      hiddenColumnInfo: Object.fromEntries(
        Array.from(snap.hiddenColumnInfo.entries()).map(([k, v]) => [k, { ...v }]),
      ),
      derivedColumns: snap.derivedColumns.map((d) => {
        if (d.kind === 'expression') return { ...d };
        const vec = d;
        const valuesRef = vec.values as ArrayLike<unknown>;
        const existingKey = seenArrays.get(valuesRef);
        if (existingKey) {
          return {
            kind: 'vector' as const,
            name: vec.name,
            vectorType: vec.vectorType,
            _poolRef: existingKey,
          };
        }
        const key = `vp_${Object.keys(pool).length}`;
        pool[key] = { vectorType: vec.vectorType, values: copyOf(valuesRef) };
        seenArrays.set(valuesRef, key);
        return {
          kind: 'vector' as const,
          name: vec.name,
          vectorType: vec.vectorType,
          _poolRef: key,
        };
      }),
    });

    snapshot.undoStack = undoStack.map(serializeWithPool);
    snapshot.redoStack = redoStack.map(serializeWithPool);
    if (Object.keys(pool).length > 0) {
      snapshot.vectorValuePool = pool;
    }
  }

  if (presetManager) {
    const presets = presetManager.getPresets();
    if (presets.length > 0) {
      snapshot.filterPresets = presets;
    }
  }

  if (annotationStore) {
    if (options.annotations !== false) {
      setSnapshotAnnotations(
        snapshot,
        annotationStore,
        options.lazyAnnotations === true,
        options.annotationFiles,
      );
    } else if (annotationStore.count() > 0) {
      holdBackSnapshotAnnotations(snapshot);
    }
  }

  // Capture the severity filter only when the user has toggled at least one
  // severity off — the all-true default stays implicit so untouched snapshots
  // remain identical to pre-fix saves.
  if (annotationStore) {
    const filter = annotationStore.getSeverityFilter();
    if (!filter.error || !filter.warning || !filter.info) {
      snapshot.annotationSeverityFilter = filter;
    }
  }

  const tooltips = state.columnHeaderTooltips.get();
  if (tooltips.size > 0) {
    snapshot.columnHeaderTooltips = Object.fromEntries(tooltips);
  }

  const { fingerprint, heldBack } = sessionDataOf(state).get();
  if (fingerprint) snapshot.dataFingerprint = fingerprint;
  if (heldBack) snapshot.heldBack = heldBack;

  return snapshot;
}

/**
 * Restore TableState from a SessionSnapshot.
 *
 * Validates all snapshot data against the current schema — columns that no
 * longer exist are silently dropped, and so is a sort, here, in the undo and
 * redo entries or in a preset, whose direction is neither `'asc'` nor
 * `'desc'`: any other text would go into the queries. The filters, and those
 * of the undo and redo entries, get the `valueType` they need on this table
 * ({@link normalizeRestoredFilters}): a point, set or not-set filter on a
 * JSON column without one compares text, since one saved before 0.9 would
 * otherwise fail every query on text that is not JSON; a range filter on a
 * TIME WITH TIME ZONE column whose bounds have no offset compares the time
 * of day its column's chart shows; and a range filter's `valueType: 'time'`
 * on a column that is not TIME or TIME WITH TIME ZONE goes; and a number
 * given as text that is out of its column's range is a `number`. An annotated
 * filter keeps the annotated rows of this table, the one it is restored to.
 * Only the schema's columns are known here, not the derived columns the
 * snapshot brings back. The snapshot's column order is made
 * consistent ({@link consistentColumnOrder}): the visible columns as the
 * table showed them, the hidden ones beside their old neighbours, the pinned
 * ones first. New schema columns not present in the snapshot then go into
 * columnOrder at their schema index, after any pinned columns, hidden. The
 * undo and redo entries saved with the session are made consistent, and get
 * the new columns, too.
 *
 * Does NOT restore tableName (it comes from data loading, not the snapshot).
 *
 * Annotations `loadJSON` refuses are left out and reported to `onIssue`;
 * the rest of the session is restored either way.
 *
 * The snapshot's presets replace those of `presetManager`, or, with
 * `sharedPresets`, are merged into them ({@link mergePresets}): other tables
 * use that manager too, and its list may be newer.
 */
export function restoreStateFromSnapshot(
  state: TableState,
  snapshot: SessionSnapshot,
  undoManager?: UndoManager,
  presetManager?: FilterPresetManager,
  annotationStore?: AnnotationStore,
  onIssue?: (issue: RestoreIssue) => void,
  sharedPresets = false,
): void {
  const schemaColumns = state.schema.get();
  if (schemaColumns.length === 0) return;

  const validColumns = new Set(schemaColumns.map((c) => c.name));

  // Expand valid set with derived column names from snapshot so their
  // references in filters, sorts, pins, etc. are not stripped as stale.
  // (Matches the logic in deserializeStateSnapshot for undo/redo entries.)
  if (snapshot.derivedColumns && snapshot.derivedColumns.length > 0) {
    for (const d of snapshot.derivedColumns) validColumns.add(d.name);
  }

  const allColumnNames = schemaColumns.map((c) => c.name);
  // The table an annotated filter reads the annotated rows of: this one.
  const baseTable = state.baseTableName.get() ?? state.tableName.get();

  // Filters: deserialize and drop stale column references.
  // Raw SQL and annotated filters use synthetic column keys that aren't in
  // the schema — they must bypass column validation to survive session restore.
  const filters = normalizeRestoredFilters(
    snapshot.filters
      .map(deserializeFilter)
      .filter(
        (f): f is Filter =>
          f !== null &&
          (f.type === 'raw-sql' || f.type === 'annotated' || validColumns.has(f.column)),
      ),
    schemaColumns,
    baseTable,
  );

  // Sort: drop stale column references, and directions that are not one
  const sortColumns = readableSort(snapshot.sortColumns).filter((s) => validColumns.has(s.column));

  // The snapshot's own columns first. A session saved before the column
  // actions kept pinned columns first, and visible columns in `columnOrder`,
  // or edited by hand, can break both, which `consistentColumnOrder` mends.
  // With no visible column left, every column is shown.
  const snapshotOrder = snapshot.columnOrder.filter((c) => validColumns.has(c));
  const savedVisible = snapshot.visibleColumns.filter((c) => validColumns.has(c));
  const showAll = savedVisible.length === 0;
  const consistent = consistentColumnOrder(
    showAll ? snapshotOrder : savedVisible,
    snapshotOrder,
    snapshot.pinnedColumns.filter((c) => validColumns.has(c)),
  );
  const pinnedColumns = consistent.pinnedColumns;

  // Then any schema column the snapshot does not have, hidden.
  const restoredOrder = withGainedColumns(consistent.columnOrder, allColumnNames, pinnedColumns);
  const visibleColumns = showAll ? restoredOrder : consistent.visibleColumns;

  // Column widths: Record → Map, skip stale columns
  const columnWidths = new Map<string, number>();
  for (const [col, width] of Object.entries(snapshot.columnWidths)) {
    if (validColumns.has(col)) {
      columnWidths.set(col, width);
    }
  }

  // Column header tooltips: Record → Map. Each entry is normalized via the
  // shared helper so legacy string entries (in-flight Phase 5 IDB state) and
  // structured object entries deserialize through one code path. Malformed
  // fields drop; entries that normalize to null are omitted.
  const columnHeaderTooltips = new Map<string, ColumnHeaderTooltipContent>();
  if (snapshot.columnHeaderTooltips) {
    for (const [col, raw] of Object.entries(snapshot.columnHeaderTooltips)) {
      if (!validColumns.has(col)) continue;
      const normalized = normalizeColumnHeaderTooltip(raw);
      if (normalized !== null) columnHeaderTooltips.set(col, normalized);
    }
  }

  // Hidden column info: Record → Map, skip stale columns, nullify dangling neighbors
  const hiddenColumnInfo = new Map<string, HiddenColumnInfo>();
  for (const [col, info] of Object.entries(snapshot.hiddenColumnInfo)) {
    if (validColumns.has(col)) {
      hiddenColumnInfo.set(col, {
        column: info.column,
        leftNeighbor:
          info.leftNeighbor && validColumns.has(info.leftNeighbor) ? info.leftNeighbor : null,
        rightNeighbor:
          info.rightNeighbor && validColumns.has(info.rightNeighbor) ? info.rightNeighbor : null,
      });
    }
  }

  // Apply all validated values in a batch
  batch(() => {
    state.filters.set(filters);
    state.sortColumns.set(sortColumns);
    state.visibleColumns.set(visibleColumns);
    state.columnOrder.set(restoredOrder);
    state.columnWidths.set(columnWidths);
    state.pinnedColumns.set(pinnedColumns);
    state.hiddenColumnInfo.set(hiddenColumnInfo);
    state.columnHeaderTooltips.set(columnHeaderTooltips);
  });

  // Restore derivedColumns signal if present in snapshot.
  // NOTE: This only sets the signal. The caller (loadData) must recreate
  // the DuckDB VIEW and helper tables via DerivedColumnManager.restoreColumns().
  // Vector values are copied for independence from the snapshot, one copy for
  // the column and its undo and redo entries (safe because they are never
  // mutated in place), so that the next save finds them to be the same.
  const copyOf = vectorCopies(true);
  if (snapshot.derivedColumns && snapshot.derivedColumns.length > 0) {
    state.derivedColumns.set(
      snapshot.derivedColumns.map((d) => {
        if (d.kind === 'expression') return { ...d };
        return { ...d, values: copyOf(d.values as ArrayLike<unknown>) } as typeof d;
      }),
    );
  }

  // Restore undo/redo stacks if present
  if (undoManager && snapshot.undoStack) {
    // Pre-hydrate the vector value pool, shared by all restored entries.
    let hydratedPool: Map<string, unknown[]> | undefined;
    if (snapshot.vectorValuePool) {
      hydratedPool = new Map();
      for (const [key, entry] of Object.entries(snapshot.vectorValuePool)) {
        hydratedPool.set(key, copyOf(entry.values));
      }
    }
    const restore = (s: SerializedStateSnapshot): StateSnapshot => {
      const entry = deserializeStateSnapshot(s, validColumns, hydratedPool, allColumnNames);
      return {
        ...entry,
        filters: normalizeRestoredFilters(entry.filters, schemaColumns, baseTable),
      };
    };
    const deserialized = {
      undoStack: snapshot.undoStack.map(restore),
      redoStack: (snapshot.redoStack ?? []).map(restore),
    };
    undoManager.loadStacks(deserialized.undoStack, deserialized.redoStack);
  }

  // Restore filter presets if present
  if (presetManager && snapshot.filterPresets && snapshot.filterPresets.length > 0) {
    const presets = snapshot.filterPresets.map((preset) =>
      Array.isArray(preset.sortColumns)
        ? { ...preset, sortColumns: readableSort(preset.sortColumns) }
        : preset,
    );
    if (sharedPresets) mergePresets(presetManager, presets);
    else presetManager.loadPresets(presets);
  }

  // Annotations the session store could not attach to the snapshot, which
  // it noted on it: reported, whoever owns the store.
  const drop = annotationsDropOf(snapshot);
  if (drop !== undefined) {
    onIssue?.({
      code: 'PERSISTENCE_ANNOTATIONS_DROPPED',
      tableName: snapshot.tableName,
      details: {
        reason: drop.reason,
        ...(drop.count !== undefined ? { count: drop.count } : {}),
      },
    });
  }

  // Restore annotations if present. A file `loadJSON` refuses (a manual edit
  // of IndexedDB, a newer file version) must not block session restore for
  // the rest of the state: it is reported, and the store stays empty, while
  // the stored record stays as it is until the table has annotations to
  // write. An id the file repeats keeps its first annotation, as sessions
  // saved before `loadJSON` refused repeats can hold some. The store then
  // adopts the file it came from, so the next save writes no annotations
  // until they change; with a repeat skipped, it writes them once, without
  // it.
  if (annotationStore && snapshot.annotations) {
    try {
      const { skipped } = annotationStore.loadJSON(snapshot.annotations, {
        mode: 'replace',
        duplicates: 'skip',
      });
      if (skipped === 0) adoptAnnotationFile(annotationStore, snapshot.annotations);
    } catch (error) {
      noteAnnotationsRefused(snapshot.annotations);
      onIssue?.(annotationsRefused(snapshot, error));
    }
  }

  // Restore severity filter after loadJSON so the renderer reapply triggered
  // by loadJSON sees the right filter on the first paint. Same silent-failure
  // posture: a malformed stored value must not block the rest of the restore.
  if (annotationStore && snapshot.annotationSeverityFilter) {
    try {
      annotationStore.setSeverityFilter(snapshot.annotationSeverityFilter);
    } catch {
      // Leave the filter at all-true on any failure.
    }
  }
}

/** The issue for `snapshot`'s annotations, which `loadJSON` refused with `error`. */
function annotationsRefused(snapshot: SessionSnapshot, error: unknown): RestoreIssue {
  const annotations: unknown = snapshot.annotations?.annotations;
  const details: RestoreIssue['details'] = {
    reason: 'invalid',
    errorMessage: error instanceof Error ? error.message : String(error),
  };
  if (Array.isArray(annotations)) details.count = annotations.length;
  if (error instanceof DataTableError) details.errorCode = error.code;
  return { code: 'PERSISTENCE_ANNOTATIONS_DROPPED', tableName: snapshot.tableName, details };
}
