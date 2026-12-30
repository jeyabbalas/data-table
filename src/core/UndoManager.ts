/**
 * Undo/Redo State History Stack
 *
 * Manages a history of StateSnapshot objects for undo/redo support.
 * The UndoManager is a pure data structure — it does not read or write
 * TableState signals. Callers capture snapshots and apply them externally.
 *
 * Two helper functions bridge between TableState and StateSnapshot:
 * - captureSnapshot(state) — reads signals into a snapshot
 * - applySnapshot(state, snapshot) — writes a snapshot back to signals
 */

import type { DerivedColumnDef, ExpressionColumnDef, VectorColumnDef } from '../derived/types';
import { annotatedFilterMask } from '../filters/annotatedFilters';
import { createSignal, batch, type Signal } from './Signal';
import {
  consistentColumnOrder,
  mergeMissingColumns,
  type TableState,
  type HiddenColumnInfo,
} from './State';
import type { Filter, SortColumn } from './types';

/**
 * A lightweight snapshot of user-manipulable table view state.
 *
 * Unlike SessionSnapshot (used for persistence), StateSnapshot stores
 * values in their native signal formats (Filter[] not SerializedFilter[],
 * Map not Record) and omits metadata (version, timestamp, tableName,
 * derivedColumns). Snapshots are cheap — just reading and copying
 * signal values.
 */
export interface StateSnapshot {
  filters: Filter[];
  sortColumns: SortColumn[];
  visibleColumns: string[];
  columnOrder: string[];
  columnWidths: Map<string, number>;
  pinnedColumns: string[];
  hiddenColumnInfo: Map<string, HiddenColumnInfo>;
  derivedColumns: DerivedColumnDef[];
}

const DEFAULT_MAX_DEPTH = 50;

// ── Structural equality helpers (module-private) ─────────────────────

function valueEqual(a: unknown, b: unknown): boolean {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  return a === b;
}

function stringArraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function sortColumnsEqual(a: SortColumn[], b: SortColumn[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ai = a[i]!;
    const bi = b[i]!;
    if (ai.column !== bi.column || ai.direction !== bi.direction) return false;
  }
  return true;
}

// `valueType` changes what a filter compares — `CAST(col AS VARCHAR) = 'x'`
// is not `col = 'x'` — so two filters that differ only in it are different.
function filterEqual(a: Filter, b: Filter): boolean {
  if (a.type !== b.type || a.column !== b.column) return false;
  switch (a.type) {
    case 'range': {
      const br = b as typeof a;
      return (
        valueEqual(a.min, br.min) &&
        valueEqual(a.max, br.max) &&
        (a.maxInclusive ?? false) === (br.maxInclusive ?? false) &&
        (a.minExclusive ?? false) === (br.minExclusive ?? false) &&
        a.valueType === br.valueType
      );
    }
    case 'point': {
      const bp = b as typeof a;
      return valueEqual(a.value, bp.value) && a.valueType === bp.valueType;
    }
    case 'set':
    case 'not-set': {
      const bs = b as typeof a;
      if ((a.includeNull ?? false) !== (bs.includeNull ?? false)) return false;
      if (a.valueType !== bs.valueType) return false;
      if (a.values.length !== bs.values.length) return false;
      for (let i = 0; i < a.values.length; i++) {
        if (!valueEqual(a.values[i], bs.values[i])) return false;
      }
      return true;
    }
    case 'null':
    case 'not-null':
      return true;
    case 'pattern': {
      const bp = b as typeof a;
      return a.pattern === bp.pattern && a.mode === bp.mode;
    }
    case 'raw-sql': {
      const br = b as typeof a;
      return a.sql === br.sql && a.id === br.id && (a.label ?? '') === (br.label ?? '');
    }
    case 'annotated': {
      // The same rows: the same table's, by the same severities, however
      // they are listed (none and all three are the same).
      const ba = b as typeof a;
      return a.table === ba.table && annotatedFilterMask(a) === annotatedFilterMask(ba);
    }
    default:
      return false;
  }
}

function filtersEqual(a: Filter[], b: Filter[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (!filterEqual(a[i]!, b[i]!)) return false;
  }
  return true;
}

function numberMapsEqual(a: Map<string, number>, b: Map<string, number>): boolean {
  if (a.size !== b.size) return false;
  for (const [key, val] of a) {
    if (b.get(key) !== val) return false;
  }
  return true;
}

function hiddenInfoMapsEqual(
  a: Map<string, HiddenColumnInfo>,
  b: Map<string, HiddenColumnInfo>,
): boolean {
  if (a.size !== b.size) return false;
  for (const [key, infoA] of a) {
    const infoB = b.get(key);
    if (!infoB) return false;
    if (
      infoA.column !== infoB.column ||
      infoA.leftNeighbor !== infoB.leftNeighbor ||
      infoA.rightNeighbor !== infoB.rightNeighbor
    )
      return false;
  }
  return true;
}

// ── Derived column equality (exported for Actions.ts) ───────────────

/**
 * Shallow equality check for derived column lists.
 * Compares by name, kind, expression (for expression cols), and
 * values.length (for vector cols). Does not deep-compare vector values
 * since the full reconciliation handles that.
 */
export function derivedColumnsEqual(a: DerivedColumnDef[], b: DerivedColumnDef[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ai = a[i]!;
    const bi = b[i]!;
    if (ai.name !== bi.name || ai.kind !== bi.kind) return false;
    if (ai.kind === 'expression' && bi.kind === 'expression') {
      if ((ai as ExpressionColumnDef).expression !== (bi as ExpressionColumnDef).expression)
        return false;
    }
    if (ai.kind === 'vector' && bi.kind === 'vector') {
      const av = ai as VectorColumnDef;
      const bv = bi as VectorColumnDef;
      if (av.vectorType !== bv.vectorType) return false;
      if (av.values === bv.values) continue; // reference fast-path (common after captureSnapshot)
      if (av.values.length !== bv.values.length) return false;
      for (let j = 0; j < av.values.length; j++) {
        if (av.values[j] !== bv.values[j]) return false;
      }
    }
  }
  return true;
}

/**
 * Structural equality for two snapshots.
 *
 * Every field comparator this needs already exists above as a module-private
 * helper, so this is assembly rather than new logic. `StateActions` uses it to
 * decide whether a bracketed gesture — a resize drag, a keyboard column-layout
 * gesture — actually changed anything before it pushes an undo entry. Without
 * it a mousedown/mouseup on the resize handle with no movement in between
 * pushes a step that undoes to an identical state.
 *
 * Deliberately not re-exported from `advanced.ts`: it is an implementation
 * detail of the undo bracket, not part of the snapshot API consumers build on.
 */
export function snapshotsEqual(a: StateSnapshot, b: StateSnapshot): boolean {
  return (
    filtersEqual(a.filters, b.filters) &&
    sortColumnsEqual(a.sortColumns, b.sortColumns) &&
    stringArraysEqual(a.visibleColumns, b.visibleColumns) &&
    stringArraysEqual(a.columnOrder, b.columnOrder) &&
    numberMapsEqual(a.columnWidths, b.columnWidths) &&
    stringArraysEqual(a.pinnedColumns, b.pinnedColumns) &&
    hiddenInfoMapsEqual(a.hiddenColumnInfo, b.hiddenColumnInfo) &&
    derivedColumnsEqual(a.derivedColumns, b.derivedColumns)
  );
}

// ─────────────────────────────────────────────────────────────────────

/**
 * Capture the current TableState as a StateSnapshot.
 *
 * Creates independent copies of all mutable values so the snapshot
 * is not affected by future state mutations.
 */
export function captureSnapshot(state: TableState): StateSnapshot {
  return {
    filters: state.filters.get().map((f) => ({ ...f })),
    sortColumns: state.sortColumns.get().map((s) => ({ ...s })),
    visibleColumns: [...state.visibleColumns.get()],
    columnOrder: [...state.columnOrder.get()],
    columnWidths: new Map(state.columnWidths.get()),
    pinnedColumns: [...state.pinnedColumns.get()],
    hiddenColumnInfo: new Map(
      Array.from(state.hiddenColumnInfo.get().entries()).map(
        ([k, v]) => [k, { ...v }] as [string, HiddenColumnInfo],
      ),
    ),
    // Shallow-copy defs. Vector values arrays are never mutated in place
    // (signal is always set to a new array), so reference sharing is safe.
    derivedColumns: state.derivedColumns.get().map((d) => {
      if (d.kind === 'expression') return { ...d };
      return { ...d };
    }),
  };
}

/**
 * Apply a StateSnapshot to a TableState.
 *
 * Sets all undoable signals from the snapshot values. Does not perform
 * schema validation (undo/redo operates within a single session where
 * the schema is stable). Uses batch() to minimize notification churn.
 */
export function applySnapshot(state: TableState, snapshot: StateSnapshot): void {
  batch(() => {
    if (!filtersEqual(state.filters.get(), snapshot.filters)) {
      state.filters.set(snapshot.filters.map((f) => ({ ...f })));
    }
    if (!sortColumnsEqual(state.sortColumns.get(), snapshot.sortColumns)) {
      state.sortColumns.set(snapshot.sortColumns.map((s) => ({ ...s })));
    }
    if (!stringArraysEqual(state.visibleColumns.get(), snapshot.visibleColumns)) {
      state.visibleColumns.set([...snapshot.visibleColumns]);
    }
    if (!stringArraysEqual(state.columnOrder.get(), snapshot.columnOrder)) {
      state.columnOrder.set([...snapshot.columnOrder]);
    }
    if (!numberMapsEqual(state.columnWidths.get(), snapshot.columnWidths)) {
      state.columnWidths.set(new Map(snapshot.columnWidths));
    }
    if (!stringArraysEqual(state.pinnedColumns.get(), snapshot.pinnedColumns)) {
      state.pinnedColumns.set([...snapshot.pinnedColumns]);
    }
    if (!hiddenInfoMapsEqual(state.hiddenColumnInfo.get(), snapshot.hiddenColumnInfo)) {
      state.hiddenColumnInfo.set(
        new Map(
          Array.from(snapshot.hiddenColumnInfo.entries()).map(
            ([k, v]) => [k, { ...v }] as [string, HiddenColumnInfo],
          ),
        ),
      );
    }
  });
}

/** `items` in groups by `key`, the groups and their items in the order given. */
function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

/**
 * `edited`, a snapshot of a state that was `from` before some edits, as it
 * would be had they been made to `onto` instead.
 *
 * For an undo, a redo or a reset, which takes a table from `from` to `onto`
 * while DuckDB rebuilds the derived columns: an edit made meanwhile is kept,
 * and so is all the step did. Each field goes by itself. One no edit changed
 * is `onto`'s, one the step did not change is `edited`'s, and one that both
 * changed is merged: `onto`'s for the columns the step changes, `edited`'s
 * for the rest. The step changes the columns whose part of the field it
 * changes, and the derived columns it adds or removes. In a list, a column
 * the step puts back goes beside its neighbour in `onto`. The derived columns
 * are `onto`'s: a change of them waits for the step to end.
 *
 * @param retyped - The columns the step gives another type, on which a filter
 *   made for the old one would fail: their filters are `onto`'s.
 */
export function rebaseSnapshot(
  edited: StateSnapshot,
  from: StateSnapshot,
  onto: StateSnapshot,
  retyped: ReadonlySet<string> = new Set(),
): StateSnapshot {
  const names = (snapshot: StateSnapshot) =>
    new Set(snapshot.derivedColumns.map((def) => def.name));
  const [before, after] = [names(from), names(onto)];
  const removed = new Set([...before].filter((name) => !after.has(name)));
  const addedOrRemoved = new Set([...removed, ...[...after].filter((name) => !before.has(name))]);

  const mergeList = <T>(
    lists: [edited: T[], from: T[], onto: T[]],
    key: (item: T) => string,
    equal: (a: T[], b: T[]) => boolean,
    steps: ReadonlySet<string>,
  ): T[] => {
    if (equal(lists[0], lists[1])) return lists[2];
    const [e, f, o] = lists.map((list) => groupBy(list, key)) as [
      Map<string, T[]>,
      Map<string, T[]>,
      Map<string, T[]>,
    ];
    const byStep = (name: string) =>
      steps.has(name) || !equal(f.get(name) ?? [], o.get(name) ?? []);
    const kept = [...e.keys()].filter((name) => !byStep(name));
    // `onto` still has the columns the edits took out, such as one hidden.
    // They stay out.
    const placed = [...o.keys()].filter((name) => byStep(name) || e.has(name));
    return mergeMissingColumns(kept, placed).flatMap(
      (name) => (byStep(name) ? o : e).get(name) ?? [],
    );
  };
  const mergeNames = (field: 'visibleColumns' | 'columnOrder' | 'pinnedColumns') =>
    mergeList(
      [edited[field], from[field], onto[field]],
      (name) => name,
      stringArraysEqual,
      addedOrRemoved,
    );
  const mergeMap = <V>(
    [e, f, o]: [edited: Map<string, V>, from: Map<string, V>, onto: Map<string, V>],
    equal: (a: Map<string, V>, b: Map<string, V>) => boolean,
  ): Map<string, V> => {
    if (equal(e, f)) return o;
    const only = (map: Map<string, V>, name: string) =>
      new Map(map.has(name) ? [[name, map.get(name)!]] : []);
    const byStep = (name: string) =>
      addedOrRemoved.has(name) || !equal(only(f, name), only(o, name));
    return new Map([
      ...[...e].filter(([name]) => !byStep(name)),
      ...[...o].filter(([name]) => byStep(name)),
    ]);
  };

  const hiddenColumnInfo = new Map<string, HiddenColumnInfo>();
  const neighbor = (name: string | null) => (name !== null && removed.has(name) ? null : name);
  for (const [name, info] of mergeMap(
    [edited.hiddenColumnInfo, from.hiddenColumnInfo, onto.hiddenColumnInfo],
    hiddenInfoMapsEqual,
  )) {
    hiddenColumnInfo.set(name, {
      ...info,
      leftNeighbor: neighbor(info.leftNeighbor),
      rightNeighbor: neighbor(info.rightNeighbor),
    });
  }

  return {
    filters: mergeList(
      [edited.filters, from.filters, onto.filters],
      (filter) => filter.column,
      filtersEqual,
      new Set([...addedOrRemoved, ...retyped]),
    ),
    sortColumns: mergeList(
      [edited.sortColumns, from.sortColumns, onto.sortColumns],
      (sort) => sort.column,
      sortColumnsEqual,
      addedOrRemoved,
    ),
    ...consistentColumnOrder(
      mergeNames('visibleColumns'),
      mergeNames('columnOrder'),
      mergeNames('pinnedColumns'),
    ),
    columnWidths: mergeMap(
      [edited.columnWidths, from.columnWidths, onto.columnWidths],
      numberMapsEqual,
    ),
    hiddenColumnInfo,
    derivedColumns: onto.derivedColumns,
  };
}

/**
 * Manages undo/redo history as two stacks of StateSnapshot objects.
 *
 * The UndoManager is decoupled from TableState — callers capture the
 * current state before mutations (via captureSnapshot) and pass it to
 * push(). On undo/redo, the returned snapshot is applied externally
 * (via applySnapshot).
 *
 * @example
 * import { UndoManager, captureSnapshot, applySnapshot } from '@jeyabbalas/data-table/advanced';
 *
 * const mgr = new UndoManager(50);
 * // Before mutating state (e.g., in custom UI):
 * mgr.push(captureSnapshot(table.state));
 * // ...mutate state...
 * // Later:
 * const previous = mgr.undo(captureSnapshot(table.state));
 * if (previous) applySnapshot(table.state, previous);
 */
export class UndoManager {
  private undoStack: StateSnapshot[] = [];
  private redoStack: StateSnapshot[] = [];
  private maxDepth: number;

  /** Reactive signal: true when undo is available */
  readonly canUndoSignal: Signal<boolean>;
  /** Reactive signal: true when redo is available */
  readonly canRedoSignal: Signal<boolean>;

  constructor(maxDepth: number = DEFAULT_MAX_DEPTH) {
    this.maxDepth = maxDepth;
    this.canUndoSignal = createSignal(false);
    this.canRedoSignal = createSignal(false);
  }

  /** Whether the undo stack has entries */
  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  /** Whether the redo stack has entries */
  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Current depth of the undo stack */
  get undoDepth(): number {
    return this.undoStack.length;
  }

  /** Current depth of the redo stack */
  get redoDepth(): number {
    return this.redoStack.length;
  }

  /**
   * Push a snapshot onto the undo stack (state BEFORE a mutation).
   * Clears the redo stack (new action invalidates redo history).
   * Enforces maxDepth by removing the oldest entry if needed.
   */
  push(snapshot: StateSnapshot): void {
    this.undoStack.push(snapshot);
    if (this.undoStack.length > this.maxDepth) {
      this.undoStack.shift();
    }
    this.redoStack = [];
    this.updateSignals();
  }

  /**
   * Undo: pops from undo stack, pushes currentSnapshot to redo stack.
   * Returns the snapshot to restore, or null if nothing to undo.
   */
  undo(currentSnapshot: StateSnapshot): StateSnapshot | null {
    if (this.undoStack.length === 0) return null;
    const snapshot = this.undoStack.pop()!;
    this.redoStack.push(currentSnapshot);
    this.updateSignals();
    return snapshot;
  }

  /**
   * Redo: pops from redo stack, pushes currentSnapshot to undo stack.
   * Returns the snapshot to restore, or null if nothing to redo.
   */
  redo(currentSnapshot: StateSnapshot): StateSnapshot | null {
    if (this.redoStack.length === 0) return null;
    const snapshot = this.redoStack.pop()!;
    this.undoStack.push(currentSnapshot);
    this.updateSignals();
    return snapshot;
  }

  /** Clear both stacks (e.g., when loading new data) */
  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.updateSignals();
  }

  /** Return shallow copies of both stacks (for serialization). */
  getStacks(): { undoStack: StateSnapshot[]; redoStack: StateSnapshot[] } {
    return {
      undoStack: [...this.undoStack],
      redoStack: [...this.redoStack],
    };
  }

  /** Replace both stacks with deserialized data. Enforces maxDepth. */
  loadStacks(undoStack: StateSnapshot[], redoStack: StateSnapshot[]): void {
    this.undoStack =
      undoStack.length > this.maxDepth
        ? undoStack.slice(undoStack.length - this.maxDepth)
        : [...undoStack];
    this.redoStack = [...redoStack];
    this.updateSignals();
  }

  private updateSignals(): void {
    this.canUndoSignal.set(this.undoStack.length > 0);
    this.canRedoSignal.set(this.redoStack.length > 0);
  }
}
