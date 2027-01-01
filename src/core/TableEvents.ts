/**
 * Typed event map emitted by a {@link DataTable} instance.
 *
 * These events wrap the underlying signal-driven state so that consumers
 * of the facade don't need to import `Signal` types or know which signal
 * on `TableState` holds which piece of state.
 *
 * Use `dataTable.on(event, handler)` to subscribe; the returned function
 * unsubscribes. `dataTable.off(event, handler)` also works.
 */

import type { DerivedColumnDef } from '../derived/types';
import type { DataTableError } from './errors';
import type { ProgressInfo } from './Progress';
import type { Filter, SortColumn, ColumnSchema } from './types';

/** Origin of an `error` event — which subsystem surfaced the failure. */
export type TableErrorSource =
  | 'load'
  | 'query'
  | 'export'
  | 'persistence'
  | 'visualization'
  | 'stats-panel'
  | 'sql-validation'
  | 'derived-column'
  | 'listener'
  | 'unknown';

/**
 * Discriminated event map for the {@link DataTable} facade. Subscribe via
 * `table.on(event, handler)` (returns an unsubscribe function) or
 * `table.off(event, handler)`. Each key below documents the payload shape
 * the handler receives.
 *
 * @remarks Defined as a `type` (not `interface`) so it satisfies
 * `Record<string, unknown>` for `EventEmitter`. Interfaces with named
 * keys in TypeScript don't auto-satisfy that constraint.
 *
 * **Payload immutability.** Every payload field carrying a mutable
 * collection (`Filter[]`, `Set<number>`, `string[]`, `DerivedColumnDef[]`,
 * `ColumnSchema[]`, …) is a fresh shallow copy at emit time AND is typed
 * `readonly` (Phase 9 type-tightening) so handler-side mutation fails to
 * compile under `--strict`. The runtime clone is the load-bearing safety
 * net (Phase 8); the `readonly` markers surface intent at the type
 * level. Item identity inside the collection is not deep-cloned — treat
 * the items themselves as read-only too. If you need a mutable copy,
 * call `.slice()` / `new Set(...)` / `new Map(...)` at the consumer.
 */
export type TableEvents = {
  /** Fired after `initialize()` completes and the worker is ready. */
  ready: { bridgeReady: true };

  /** Fired when a load operation begins. */
  loadStart: { source: string };

  /** Per-chunk progress while loading (bytes, percent, stage). */
  loadProgress: ProgressInfo;

  /** Fired after data is loaded and schema is known. */
  loadComplete: {
    tableName: string;
    rowCount: number;
    schema: readonly ColumnSchema[];
  };

  /** Fired if a load fails. The `error` is always a typed DataTableError (subclass of Error). */
  loadError: { error: Error };

  /**
   * General error event. Fired for the typed errors of the running table:
   * load failures (also `loadError`), a worker that failed, persistence
   * writes, visualizations, stats panels, downloads and copies of the export
   * dialog, listeners that threw.
   * `source` discriminates which subsystem produced the error. Nothing emits
   * the sources `'sql-validation'` and `'derived-column'`:
   * `actions.validateSQLFilter` resolves `{ valid: false, error }`, and
   * adding, updating or replacing a derived column resolves
   * `{ success: false, error }`. An export helper your app calls rejects, and
   * emits nothing.
   *
   * @example
   * table.on('error', ({ error, source }) => {
   *   if (error instanceof LoadError && error.code === 'LOAD_PARSE_FAILED') {
   *     toast('Could not read that file.');
   *   } else if (source === 'persistence') {
   *     // IDB failures are non-fatal; degrade quietly.
   *     console.warn(error);
   *   } else {
   *     reportToSentry(error);
   *   }
   * });
   */
  error: {
    error: DataTableError;
    source: TableErrorSource;
  };

  /**
   * Non-fatal warning event. Emitted when the library continues operating
   * in a degraded mode (e.g., stylesheet missing, IndexedDB unavailable).
   * Those raised before `createDataTable()` resolved are replayed to the
   * first listener, once. With no listener, a warning goes to the console.
   *
   * @example
   * table.on('warning', ({ code, message }) => {
   *   if (code === 'STYLESHEET_MISSING') {
   *     console.warn('Forgot to import @jeyabbalas/data-table/styles?');
   *   } else if (code === 'PERSISTENCE_UNAVAILABLE') {
   *     // Running in a private window — inform the user.
   *   }
   * });
   */
  warning: {
    code: string;
    message: string;
    details?: Record<string, unknown>;
  };

  /**
   * Fired on any change to the active filter list, once `filteredRowCount`
   * is known, without waiting for the column charts to refetch. Also fired,
   * with the same filters, when the rows an annotated filter keeps change
   * with the annotations (`actions.showAnnotatedRows`), once their count is
   * known. Not fired when the count fails: an `error` with `source: 'query'`
   * is, and `state.filteredRows` is 0.
   */
  filterChange: {
    filters: readonly Filter[];
    filteredRowCount: number;
    totalRowCount: number;
  };

  /** Fired on sort changes. */
  sortChange: { sortColumns: readonly SortColumn[] };

  /**
   * Fired when the selection is set: by a click, `Enter`, `selectRow`,
   * `selectAll` or `clearSelection`, and by a load or `clearSession()`,
   * which empty it. Not fired by filter or sort changes, which keep its
   * positions as they are.
   */
  selectionChange: { selectedRows: ReadonlySet<number> };

  /** Fired when visibility, order or pin state changes. A width change fires nothing. */
  columnChange: {
    visibleColumns: readonly string[];
    pinnedColumns: readonly string[];
    columnOrder: readonly string[];
  };

  /**
   * Fired when derived columns are added, updated, removed, or replaced.
   *
   * @property derivedColumns - The full list after the change.
   * @property kind - Which operation triggered the event.
   * @property columnName - The column that changed (omitted only when the
   *   whole list changes in one step: an undo, a redo, `resetToInitial()` or
   *   `clearSession()`). A session restore fires no `derivedChange`: read
   *   `state.derivedColumns` on `loadComplete`.
   */
  derivedChange: {
    derivedColumns: readonly DerivedColumnDef[];
    kind: 'added' | 'removed' | 'updated' | 'replaced';
    columnName?: string | undefined;
  };

  /** Fired whenever canUndo/canRedo changes (e.g., after any action or an undo/redo). */
  undoChange: { canUndo: boolean; canRedo: boolean };

  /** Fired on the library's own teardown, before signals are disposed. */
  destroy: Record<string, never>;
};

/** Keys of the event map. */
export type TableEventName = keyof TableEvents;
