/**
 * State Actions
 *
 * Provides methods to manipulate TableState. This is the command/action layer
 * that encapsulates state mutations, making it easy for UI components and
 * external code to interact with the table state.
 */

import type { AnnotatedRowsSource } from '../annotations/annotatedRowsSource';
import type { AnnotationStore } from '../annotations/AnnotationStore';
import type {
  AnnotationNavigation,
  AnnotationNavigationOptions,
  AnnotationNavigationResult,
  RevealRowOptions,
  RevealRowResult,
} from '../annotations/navigationTypes';
import { ALL_SEVERITIES_MASK, severitiesOfMask } from '../annotations/severity';
import type { AnnotationSeverity } from '../annotations/types';
import { fetchCellJson, readJsonValue, rowIdLiteral } from '../data/cellValue';
import { DataLoader, type DataLoaderOptions } from '../data/DataLoader';
import { attachCacheInvalidation } from '../data/QueryCache';
import { rejectsSourceOptions } from '../data/sourceOptions';
import { jsonValueSQL } from '../data/valueSql';
import type { WorkerBridge } from '../data/WorkerBridge';
import { DerivedColumnManager, toDerivedColumnError } from '../derived/DerivedColumnManager';
import type { DerivedColumnDef, DerivedColumnInfo, CompletionContext } from '../derived/types';
import { buildSelectedRowsQuery } from '../export/ExportQuery';
import {
  ANNOTATED_FILTER_COLUMN,
  annotatedFilterMask,
  isAnnotationSeverity,
} from '../filters/annotatedFilters';
import {
  filtersOfMissingColumns,
  findBrokenFilters,
  withoutBroken,
  type BrokenFilters,
  type DroppedFilter,
} from '../filters/brokenFilters';
import type { FilterPresetManager } from '../filters/FilterPresets';
import { filtersToWhereClause, formatSQLValue, quoteIdentifier } from '../filters/FilterSQL';
import { normalizeRestoredFilters } from '../filters/restoredFilters';
import { numbersThatFit } from '../filters/typedNumbers';
import { isUnsavedTable } from '../persistence/AutoSave';
import { fingerprintData, type LoadedData } from '../persistence/dataFingerprint';
import { fitSession, type FittedSession } from '../persistence/heldBack';
import { restoreStateFromSnapshot } from '../persistence/serialization';
import type { RestoreIssue } from '../persistence/serialization';
import { sessionDataOf } from '../persistence/sessionData';
import { deserializeFilter, type SessionStore } from '../persistence/SessionStore';
import type { SessionSnapshot } from '../persistence/types';
import { normalizeColumnHeaderTooltip, tooltipContentEquals } from './columnHeaderTooltip';
import { collidingColumnName, columnNameKey } from './columnNames';
import { startDataChange } from './dataChanges';
import { dataTypeOf, parseDuckDBType, type DuckDBTypeNode } from './duckdbType';
import {
  ConfigurationError,
  DerivedColumnError,
  DestroyedError,
  LoadError,
  QueryError,
  SQLValidationError,
} from './errors';
import { randomId } from './randomId';
import { batch } from './Signal';
import type { TableState, HiddenColumnInfo } from './State';
import {
  captureTableState,
  effectiveRowCount,
  resetTableState,
  initializeColumnsFromSchema,
  mergeMissingColumns,
  pinnedColumnsFirst,
} from './State';
import { sameTableName } from './tableNames';
import type {
  AnnotatedFilter,
  Filter,
  FilterType,
  RawSQLFilter,
  SortColumn,
  ColumnSchema,
  DataType,
  ColumnHeaderTooltipContent,
} from './types';
import { ROWID_COLUMN } from './types';
import {
  captureSnapshot,
  applySnapshot,
  derivedColumnsEqual,
  rebaseSnapshot,
  snapshotsEqual,
} from './UndoManager';
import type { StateSnapshot, UndoManager } from './UndoManager';

/** Shared empty "after" list for clearFilters' removal notification. */
const EMPTY_FILTERS: readonly Filter[] = [];

/**
 * Why a newer load or a clear aborts a download. Thrown inside
 * {@link StateActions} only: the load it ends resolves.
 */
const DOWNLOAD_SUPERSEDED = new Error('The download was superseded by a newer load or a clear.');

/** The error a load rejects with when the app's own `signal` aborts it. */
function loadAbortedError(signal: AbortSignal): LoadError {
  return new LoadError('The load was aborted.', { code: 'LOAD_ABORTED', cause: signal.reason });
}

/** Whether the app's own signal aborted a load first, and not the table. */
function isAbortedByApp(signal: AbortSignal): boolean {
  return (signal.reason as { code?: unknown } | undefined)?.code === 'LOAD_ABORTED';
}

/** A derived-column change, undo, redo, reset or load in line; see `StateActions.inTurn`. */
interface Turn {
  /** It waited for the turn before it, and so counted for `isRelationChanging`. */
  waited: boolean;
  /** It ran a change through `changeRelation`, which reports its own settle. */
  changedRelation: boolean;
  ended: boolean;
}

/** Why a derived-column change asked for before a load or a clear did not apply. */
const SUPERSEDED = 'New data was loaded, or the table cleared, before the change was applied';

/**
 * The error of a replacement or removal asked for before a load or a clear:
 * the column it names is not among the derived columns that follow.
 */
function supersededError(column: string): DerivedColumnError {
  return new DerivedColumnError(SUPERSEDED, { code: 'NOT_FOUND', details: { column } });
}

/**
 * A derived column that a session restore, an undo or a redo could not bring
 * back; the rest was. See {@link StateActions.setOnRestoreIssue}.
 *
 * @internal
 */
export interface DerivedColumnRestoreIssue {
  code: 'DERIVED_COLUMN_NOT_RESTORED';
  details: {
    /** The column's name. */
    column: string;
    /** Why: the message of the `DerivedColumnError`. */
    reason: string;
    /** That error's `code`. */
    code: string;
  };
}

/**
 * Filters dropped because the table cannot run them: from a restored session,
 * from a preset, or after a change of the derived columns. See
 * {@link StateActions.setOnRestoreIssue}.
 *
 * @internal
 */
export interface FiltersDroppedIssue {
  code: 'FILTERS_DROPPED';
  details: { filters: DroppedFilter[] };
}

/**
 * Vector columns, the columns that read them, and annotations of a saved
 * session, held back as the data has changed since (see `fitSession`). See
 * {@link StateActions.setOnRestoreIssue}.
 *
 * @internal
 */
export interface DataChangedIssue {
  code: 'PERSISTENCE_DATA_CHANGED';
  tableName: string;
  details: {
    /** The names of the columns held back. */
    columns: string[];
    /** How many annotations were. */
    annotations: number;
  };
  /**
   * Why no copy of the session could be kept, if none could: the stored one
   * is then left as it is, and nothing is saved while this data is shown.
   */
  error?: unknown;
}

/** What {@link StateActions.setOnRestoreIssue}'s callback is told. */
type StateIssue = RestoreIssue | DerivedColumnRestoreIssue | FiltersDroppedIssue | DataChangedIssue;

/**
 * A condition that reads of the relation `state.tableName` names wait for,
 * besides derived-column changes: see {@link StateActions.addReadGate}.
 *
 * @internal
 */
export interface ReadGate {
  /**
   * Whether the relation can be read now. Asked each time readability is,
   * as each block the grid fetches asks, so it must be cheap.
   */
  isOpen(): boolean;
}

/**
 * Options for {@link StateActions.getColumnValues}.
 */
export interface GetColumnValuesOptions {
  /**
   * Which rows to include:
   * - `'all'` (default) — every row in the effective table.
   * - `'filtered'` — only rows matching the currently active filters.
   * - `'selected'` — only rows in the current selection (positional indices
   *   resolved against the current filter/sort view, same semantics as the
   *   export "selected rows" scope). A position past the end of the view,
   *   which a filter change can leave in the selection, selects nothing.
   */
  scope?: 'all' | 'filtered' | 'selected';
  /** Optional cap on the number of returned values. Non-negative integer. */
  limit?: number;
  /** Optional offset applied after WHERE and ORDER BY. Non-negative integer. */
  offset?: number;
  /** Optional AbortSignal forwarded to the DuckDB worker. */
  signal?: AbortSignal;
}

/**
 * Options for {@link StateActions.getCellValue}.
 *
 * @example
 * const controller = new AbortController();
 * const value = await table.actions.getCellValue(0, 'tags', { signal: controller.signal });
 */
export interface GetCellValueOptions {
  /**
   * Aborts the read: the query is cancelled in the DuckDB worker, and the
   * promise rejects with a `QueryError` coded `QUERY_ABORTED`.
   */
  signal?: AbortSignal | undefined;
}

/**
 * Options for {@link StateActions.addNestedFieldColumn}.
 *
 * @example
 * // tags: VARCHAR[]
 * await table.actions.addNestedFieldColumn('tags', [], { extract: 'length', name: 'tag_count' });
 */
export interface NestedFieldColumnOptions {
  /**
   * The new column's name. Left out, one made of the column's name and the
   * path's steps, which needs no quoting in SQL: `point_x`,
   * `people_1_name`, `tags_length`, `attrs_size`, `doc_a_b_0`; with
   * `_2`, `_3`, … after it when another column has that name, ignoring the
   * case of its letters. Given, it is checked as `addDerivedColumn` checks a
   * name: one another column has, in any letter case, is refused.
   *
   * @example
   * // point: STRUCT(x DOUBLE, y DOUBLE, tier VARCHAR)
   * await table.actions.addNestedFieldColumn('point', ['x'], { name: 'longitude' });
   */
  name?: string | undefined;
  /**
   * What the column reads at the end of the path:
   *
   * - `'value'` (the default): the value there.
   * - `'length'`: how many elements a list or array has (`len`), how many
   *   entries a map has (`cardinality`, named `…_size`), or how many
   *   elements a JSON array has (0 for any other JSON value).
   * - `'tag'`: the tag of the member a union holds (`union_tag`).
   *
   * @example
   * // attrs: MAP(VARCHAR, INTEGER)
   * await table.actions.addNestedFieldColumn('attrs', [], { extract: 'length' }); // attrs_size
   */
  extract?: 'value' | 'length' | 'tag' | undefined;
  /**
   * How the column reads a value inside a JSON or VARIANT value, whose type
   * differs from row to row. Ignored on a path that does not reach one.
   *
   * - `'string'` (the default): a VARCHAR. A JSON string without its
   *   quotes, a number, boolean, object or array as its JSON text, JSON
   *   `null` as NULL.
   * - `'number'`: a DOUBLE, NULL where the value is not a number. A string
   *   holding a number counts.
   * - `'boolean'`: a BOOLEAN, NULL where the value does not read as one.
   *   DuckDB's text-to-boolean cast decides: besides `true` and `false`,
   *   `1` and `0` count, as do the strings `"true"`, `"yes"` and `"t"`.
   * - `'json'`: a JSON value, so objects and arrays stay inspectable.
   *
   * @example
   * // doc: JSON such as {"score": 0.92}
   * await table.actions.addNestedFieldColumn('doc', ['score'], { jsonLeaf: 'number' });
   */
  jsonLeaf?: 'string' | 'number' | 'boolean' | 'json' | undefined;
}

/** The values {@link NestedFieldColumnOptions.extract} takes. */
const EXTRACT_KINDS: readonly unknown[] = ['value', 'length', 'tag'];

/** The values {@link NestedFieldColumnOptions.jsonLeaf} takes. */
const JSON_LEAF_KINDS: readonly unknown[] = ['string', 'number', 'boolean', 'json'];

/**
 * Where an added derived column goes, when not last: right after the column
 * `after` names; see {@link placeAfterSource}. Internal: the public
 * `DerivedColumnDef` has no say in it.
 */
interface DerivedColumnPlacement {
  after: string;
}

/**
 * Options for loading data
 */
export interface LoadDataOptions extends DataLoaderOptions {
  /** If provided, restores saved session state after loading */
  sessionStore?: SessionStore | undefined;
  /** If provided, restores saved filter presets after loading */
  presetManager?: FilterPresetManager | undefined;
  /**
   * Merge the saved filter presets into those of `presetManager`, which
   * other tables use too, rather than replace them.
   *
   * @internal
   */
  sharedPresets?: boolean | undefined;
  /** If provided, restores saved annotations after loading */
  annotationStore?: AnnotationStore | undefined;
}

/**
 * StateActions class provides methods to manipulate TableState.
 *
 * Exposed on `table.actions` from `createDataTable()`. This is the write-path
 * counterpart to `table.state` (read signals). Every mutation (filter change,
 * sort, column visibility, derived column, etc.) flows through here so undo,
 * events, and persistence stay in sync.
 *
 * @example
 * const table = await createDataTable({ container, source });
 *
 * // Apply a range filter programmatically
 * table.actions.addFilter({
 *   type: 'range',
 *   column: 'age',
 *   min: 18,
 *   max: 65,
 *   maxInclusive: true,
 * });
 *
 * // Toggle sort on a column (none → asc → desc → none)
 * table.actions.toggleSort('price');
 *
 * // Add a derived column
 * await table.actions.addDerivedColumn({
 *   kind: 'expression',
 *   name: 'age_group',
 *   expression: `CASE WHEN age < 18 THEN 'minor' ELSE 'adult' END`,
 * });
 */
export class StateActions {
  private bridge: WorkerBridge;
  private loader: DataLoader;
  private lastSelectedIndex: number | null = null;
  private undoManager: UndoManager | undefined;
  private suppressUndoCapture = false;
  /**
   * The undo entries of the edits made while an undo, a redo or a reset waits
   * for DuckDB, `null` while none does; see {@link landStep}.
   */
  private editsMeanwhile: StateSnapshot[] | null = null;
  /** An undo or redo is waiting for its turn or running; another is dropped. */
  private undoRedoInProgress = false;
  private layoutGestureSnapshot: StateSnapshot | null = null;
  private layoutGestureActive = false;
  private onFilterRemoveCallback?: ((column: string) => void) | undefined;
  private onDerivedChangeCallback?:
    | ((payload: {
        derivedColumns: DerivedColumnDef[];
        kind: 'added' | 'removed' | 'updated' | 'replaced';
        columnName?: string | undefined;
      }) => void)
    | undefined;
  private initialSnapshot: StateSnapshot | null = null;
  private derivedManager: DerivedColumnManager | null = null;
  /** Derived-column changes awaiting DuckDB; see {@link changeRelation}. */
  private relationChanges = 0;
  /** Those of them that can leave the relation unreadable meanwhile: all but adds. */
  private unreadableRelationChanges = 0;
  private onRelationSettledCallback?: (() => void) | undefined;
  private onBaseTableReplacedCallback?: ((tableName: string) => void) | undefined;
  private onRestoreIssueCallback?: ((issue: StateIssue) => void) | undefined;
  private onDataClearedCallback?: ((kind: 'load' | 'clear') => void) | undefined;
  /** Callers of {@link whenRelationReadable} waiting on the changes in flight. */
  private readableWaiters: (() => void)[] = [];
  /** Callers of {@link dropDerived} waiting for the DuckDB change in flight to end. */
  private idleWaiters: (() => void)[] = [];
  /** Turns requested and not yet ended, the running one included; see {@link inTurn}. */
  private openTurns = 0;
  /** Turns requested and not yet started. */
  private waitingTurns = 0;
  /** The last turn requested, settled either way: the next one starts after it. */
  private lastTurn: Promise<unknown> = Promise.resolve();
  /** The turn running now. Turns run one at a time. */
  private currentTurn: Turn | null = null;
  /** Counts loads and clears; a change asked for before the latest does not apply. */
  private loadEpoch = 0;
  /**
   * Loads asked for and not yet ended. An undo, redo or reset asked for
   * meanwhile is refused: it would act on the stacks and the initial state
   * the load is about to replace, or restore from a saved session.
   */
  private openLoads = 0;
  /**
   * The {@link dataVersion} the table shown was loaded at, while no one has
   * asked for the fingerprint its session is saved with; `null` once it is
   * asked for, and for a table whose session is not saved. See
   * {@link markSessionData}.
   */
  private unmarked: number | null = null;
  /** See {@link getReplacedTable}. */
  private replacedTable: string | null = null;
  /** The newest load, while it is under way; see {@link abortDownload}. */
  private newestLoad: { abort: AbortController; tableName: string | undefined } | null = null;
  /** See {@link isRestoringSession}. */
  private restoringSession = false;
  /** Conditions reads of the relation wait for besides changes; see {@link addReadGate}. */
  private readGates: ReadGate[] = [];
  /** A read gate was found closed since they were last all open; see {@link readGateOpened}. */
  private readGateFoundClosed = false;
  /** Brings the annotated filter's table of annotated rows up to date; see {@link ensureFiltersFresh}. */
  private annotatedRowsSource: AnnotatedRowsSource | null = null;
  private destroyed = false;
  /** Loads the table UI's annotation navigation; see {@link setAnnotationNavigation}. */
  private annotationNavigation:
    (() => AnnotationNavigation | Promise<AnnotationNavigation>) | null = null;

  constructor(
    private state: TableState,
    bridge: WorkerBridge,
    undoManager?: UndoManager,
  ) {
    this.bridge = bridge;
    this.loader = new DataLoader(bridge);
    this.undoManager = undoManager;
    attachCacheInvalidation(bridge, state);
  }

  // =========================================
  // Lifecycle
  // =========================================

  /**
   * Mark this action layer as destroyed. After this call every public mutator
   * throws `DestroyedError`; result-shaped async methods
   * (add/update/replaceDerivedColumn) return `{ success: false, error: ... }`
   * with a "destroyed" message; pure getters keep working so consumers can
   * still read the last-known state during teardown. Idempotent.
   *
   * Wired by the `DataTable` facade as the very first step of `destroy()` so
   * that any in-flight async action resolving after destroy sees the flag and
   * drops its post-await state mutation.
   *
   * @internal
   */
  markDestroyed(): void {
    this.destroyed = true;
    this.newestLoad?.abort.abort(new DestroyedError('DataTable is destroyed; load aborted.'));
  }

  /**
   * @internal
   * For tests only — observe destroyed state.
   */
  isDestroyed(): boolean {
    return this.destroyed;
  }

  private throwIfDestroyed(method: string): void {
    if (this.destroyed) {
      throw new DestroyedError(`DataTable is destroyed; cannot call actions.${method}().`);
    }
  }

  /**
   * Whether a derived-column change is waiting on DuckDB, an add included, or
   * waiting for its turn behind another (see {@link inTurn}), or a read gate
   * is closed (see {@link addReadGate}). Charts and stats panels are built
   * only when none is: one built meanwhile would be built again for the
   * relation the changes leave, or would query a table its filters read
   * before it exists. Whether reads of the relation `state.tableName` names
   * can fail meanwhile is {@link isRelationReadable}.
   *
   * @internal
   */
  isRelationChanging(): boolean {
    return this.relationChanges > 0 || this.waitingTurns > 0 || this.readGateClosed();
  }

  /**
   * Set a callback invoked when {@link isRelationChanging} stops holding,
   * whether the last change succeeded or failed. That is when the DuckDB work
   * of the last change in line settles, before the state update that follows
   * a successful change; or, for a last change that waited for its turn and
   * then touched nothing in DuckDB (an undo of a filter, an add refused for
   * its name), when it ends; or when a read gate found closed opens (see
   * {@link readGateOpened}). Not between two changes in line.
   *
   * @internal
   */
  setOnRelationSettled(callback: () => void): void {
    this.throwIfDestroyed('setOnRelationSettled');
    this.onRelationSettledCallback = callback;
  }

  /**
   * Set a callback told the name of each base table that a load or a clear
   * leaves behind: the one in state as a load's turn begins, unless the load
   * makes a table of that name again, and the one a clear empties. Nothing in
   * the table names it after that. The facade drops it once the next load
   * has landed, or on destroy.
   *
   * @internal
   */
  setOnBaseTableReplaced(callback: (tableName: string) => void): void {
    this.throwIfDestroyed('setOnBaseTableReplaced');
    this.onBaseTableReplacedCallback = callback;
  }

  /**
   * Set a callback told what a load's restore of a saved session left out,
   * having restored the rest: annotations the session store could not
   * attach to the session, or that `loadJSON` refused, and derived columns
   * that could not be rebuilt. An undo and a redo report such a column too.
   * And of the filters that the table cannot run, which a restore, a preset
   * and a change of the derived columns drop. It is told of columns and
   * filters once the state has settled without them. The facade reports each
   * issue as a `warning` event.
   *
   * @internal
   */
  setOnRestoreIssue(callback: (issue: StateIssue) => void): void {
    this.throwIfDestroyed('setOnRestoreIssue');
    this.onRestoreIssueCallback = callback;
  }

  /**
   * Set a callback run in the turn of a load (`'load'`), once the worker has
   * loaded the new data and before the restore of its saved session, or
   * after a failed load that keeps no data, and in the turn of
   * {@link clearData} (`'clear'`): the facade empties there what belongs to
   * the data the state no longer holds, its annotations and its own presets.
   * In the turn, a load that a newer one superseded leaves nothing it
   * restored to the table that replaces it.
   *
   * @internal
   */
  setOnDataCleared(callback: (kind: 'load' | 'clear') => void): void {
    this.throwIfDestroyed('setOnDataCleared');
    this.onDataClearedCallback = callback;
  }

  /**
   * Whether the relation `state.tableName` names can be read as `state.schema`
   * describes it. Not while a derived-column change that can drop or rebuild
   * what those reads select from is waiting on DuckDB: a removal, an edit or
   * a replacement, an undo or redo, a reset, a restore. An add can not, and
   * the relation stays readable while one runs. Nor does a change waiting for
   * its turn: the relation in force can be read until its DuckDB work starts.
   * Nor while a read gate is closed (see {@link addReadGate}).
   *
   * @internal
   */
  isRelationReadable(): boolean {
    return this.unreadableRelationChanges === 0 && !this.readGateClosed();
  }

  /**
   * Resolves once {@link isRelationReadable} holds, at once when it does. Like
   * the callback of {@link setOnRelationSettled}, it settles before the state
   * update that follows a successful change: a caller that reads the state
   * waits a task more.
   *
   * @internal
   */
  whenRelationReadable(): Promise<void> {
    if (this.isRelationReadable()) return Promise.resolve();
    return new Promise((resolve) => this.readableWaiters.push(resolve));
  }

  /**
   * Add a read gate. While it is closed, reads of the relation wait as they
   * wait for a derived-column change that can drop or rebuild it:
   * {@link isRelationReadable} does not hold and {@link isRelationChanging}
   * does, so the grid's fetches, the filtered-row count, the charts' and the
   * stats panels' updates wait, and no chart or panel is built. The gate is
   * asked whenever readability is, so it can close with the state it reads,
   * before the state's subscribers run. Its owner calls
   * {@link readGateOpened} whenever it may have opened. Returns a function
   * that removes the gate, which opens it.
   *
   * @internal
   */
  addReadGate(gate: ReadGate): () => void {
    this.readGates.push(gate);
    return () => {
      const index = this.readGates.indexOf(gate);
      if (index === -1) return;
      this.readGates.splice(index, 1);
      this.readGateOpened();
    };
  }

  /**
   * Tell the readers a read gate may have opened: once the relation can be
   * read, the callers of {@link whenRelationReadable} resolve, and once
   * nothing else is changing it, it is reported settled (see
   * {@link setOnRelationSettled}). Does nothing unless a gate was found
   * closed since the gates were last all open, so a gate's owner can call it
   * whenever its gate may have opened. Works on a destroyed table too, so
   * that no reader is left waiting.
   *
   * @internal
   */
  readGateOpened(): void {
    if (!this.readGateFoundClosed || this.readGateClosed()) return;
    this.readGateFoundClosed = false;
    if (this.unreadableRelationChanges === 0) {
      for (const resolve of this.readableWaiters.splice(0)) resolve();
    }
    this.notifyIfRelationSettled();
  }

  /** Whether a read gate is closed, noted for {@link readGateOpened} when one is. */
  private readGateClosed(): boolean {
    for (const gate of this.readGates) {
      if (!gate.isOpen()) {
        this.readGateFoundClosed = true;
        return true;
      }
    }
    return false;
  }

  /**
   * Run a DuckDB change to the derived-column relation, counted for
   * {@link isRelationChanging} and, unless the relation `state.tableName`
   * names stays readable throughout, for {@link isRelationReadable}. Called
   * only in a turn (see {@link inTurn}), so one runs at a time.
   *
   * An export under way stops, as its next rows may be other ones, unless
   * the change `keepsValues`: every column there was reads as it did. An add
   * does, and a change that only tests filters.
   */
  private async changeRelation<T>(
    change: () => Promise<T>,
    {
      staysReadable = false,
      keepsValues = staysReadable,
    }: { staysReadable?: boolean; keepsValues?: boolean } = {},
  ): Promise<T> {
    if (this.currentTurn) this.currentTurn.changedRelation = true;
    this.relationChanges++;
    if (!staysReadable) this.unreadableRelationChanges++;
    const dataChangeEnded = keepsValues ? undefined : startDataChange(this.state);
    try {
      return await change();
    } finally {
      dataChangeEnded?.();
      this.relationChanges--;
      if (!staysReadable) this.unreadableRelationChanges--;
      try {
        this.notifyIfRelationSettled();
      } finally {
        // A closed read gate keeps them waiting: `readGateOpened` wakes them.
        if (this.isRelationReadable()) {
          for (const resolve of this.readableWaiters.splice(0)) resolve();
        }
        if (this.relationChanges === 0) {
          for (const resolve of this.idleWaiters.splice(0)) resolve();
        }
      }
    }
  }

  private notifyIfRelationSettled(): void {
    if (!this.isRelationChanging()) this.onRelationSettledCallback?.();
  }

  /**
   * Run `change` in its turn: once every derived-column change, undo, redo,
   * reset and load asked for before it has ended. They run one at a time, in
   * call order, and each reads and validates the state in its own turn, after
   * the one before has written its changes. With no turn open, `change`
   * starts at once, synchronously.
   *
   * Two changes running together would share the manager's list of columns
   * and the VIEW: a removal landing while an add was at its last `INSERT`
   * settled with `tableName` naming a VIEW the add had yet to create, and a
   * change wrote `schema` from a copy read before another landed.
   *
   * A turn asked for while another is open counts for
   * {@link isRelationChanging} while it waits, and not for
   * {@link isRelationReadable} until its own DuckDB work starts.
   *
   * `change` must never ask for a turn and wait for it: that turn would wait
   * for this one to end.
   */
  private inTurn<T>(change: (turn: Turn) => Promise<T>): Promise<T> {
    const waits = this.openTurns > 0;
    this.openTurns++;
    let run: Promise<T>;
    if (waits) {
      this.waitingTurns++;
      run = this.lastTurn.then(() => {
        this.waitingTurns--;
        return this.runTurn(change, true);
      });
    } else {
      run = this.runTurn(change, false);
    }
    this.lastTurn = run.catch(() => undefined);
    return run;
  }

  private async runTurn<T>(change: (turn: Turn) => Promise<T>, waited: boolean): Promise<T> {
    const turn: Turn = { waited, changedRelation: false, ended: false };
    this.currentTurn = turn;
    try {
      return await change(turn);
    } finally {
      this.endTurn(turn);
    }
  }

  /**
   * End a turn, once: the next may start. Awaiting a change ends its turn a
   * microtask after it returns, so a change that can finish without awaiting
   * (an undo of a filter) ends its own as it returns: a call made right after
   * it then starts at once, as it did before changes took turns.
   */
  private endTurn(turn: Turn): void {
    if (turn.ended) return;
    turn.ended = true;
    if (this.currentTurn === turn) this.currentTurn = null;
    this.openTurns--;
    // A turn counted for isRelationChanging while it waited. One that then
    // touched nothing in DuckDB has no settle of its own to report that.
    if (turn.waited && !turn.changedRelation) this.notifyIfRelationSettled();
  }

  // =========================================
  // Undo/Redo
  // =========================================

  /**
   * Capture state snapshot before a mutation, if undo is enabled. Not in a
   * column-layout gesture, which is one entry, pushed as it ends.
   */
  private captureForUndo(): void {
    if (!this.undoManager || this.suppressUndoCapture || this.layoutGestureActive) return;
    this.pushUndoEntry(captureSnapshot(this.state));
  }

  /**
   * Push the undo entry of an edit. Not while a load is under way: the entry
   * would hold the data it replaces, or the empty table before the new data,
   * and undoing it would blank the grid. While an undo, a redo or a reset
   * waits for DuckDB, the entry waits for the step to land.
   */
  private pushUndoEntry(snapshot: StateSnapshot): void {
    if (this.openLoads > 0) return;
    if (this.editsMeanwhile) this.editsMeanwhile.push(snapshot);
    else this.undoManager?.push(snapshot);
  }

  /** Run `work`, whose changes to the state push no undo entries. */
  private withoutUndoCapture<T>(work: () => T): T {
    const suppressed = this.suppressUndoCapture;
    this.suppressUndoCapture = true;
    try {
      return work();
    } finally {
      this.suppressUndoCapture = suppressed;
    }
  }

  /**
   * The state an undo, a redo or a reset starts from. With a column-layout
   * gesture open, that is the state the gesture opened on: what it has
   * changed so far is an edit with no undo entry yet, which the step keeps.
   */
  private stepStart(): StateSnapshot {
    const current = captureSnapshot(this.state);
    const gesture = this.layoutGestureSnapshot;
    return gesture && derivedColumnsEqual(gesture.derivedColumns, current.derivedColumns)
      ? gesture
      : current;
  }

  /**
   * Land an undo, a redo or a reset once DuckDB has rebuilt the derived
   * columns: write its state with `apply`, in one batch with the edits made
   * since `from`, its {@link stepStart}. Those are made to the new state
   * instead (see `rebaseSnapshot`), each with its undo entry, after the step:
   * the next undo takes the last of them back, and not the step. One that
   * changes nothing there, such as a filter on a derived column the step
   * removes, leaves no entry.
   *
   * @param typesBefore - The schema at `from`.
   * @param beforeEntries - Run before those entries are pushed.
   */
  private landStep(
    from: StateSnapshot,
    typesBefore: readonly ColumnSchema[],
    apply: () => void,
    beforeEntries?: () => void,
  ): void {
    const entries = this.editsMeanwhile ?? [];
    this.editsMeanwhile = null;
    // The step has set the derived columns already, and no edit does.
    const now = { ...captureSnapshot(this.state), derivedColumns: from.derivedColumns };
    this.withoutUndoCapture(() =>
      batch(() => {
        apply();
        const gesture = this.layoutGestureSnapshot;
        if (entries.length === 0 && !gesture && snapshotsEqual(now, from)) return;
        const onto = captureSnapshot(this.state);
        const types = new Map(this.state.schema.get().map((column) => [column.name, column]));
        const retyped = new Set<string>();
        for (const column of typesBefore) {
          const after = types.get(column.name);
          if (after && derivedTypeChanged(column, after)) retyped.add(column.name);
        }
        const rebase = (edited: StateSnapshot) => {
          const rebased = rebaseSnapshot(edited, from, onto, retyped);
          return { ...rebased, filters: numbersThatFit(rebased.filters, this.state.schema.get()) };
        };
        if (gesture) this.layoutGestureSnapshot = rebase(gesture);
        applySnapshot(this.state, rebase(now));
        entries.splice(0, entries.length, ...entries.map(rebase));
      }),
    );
    beforeEntries?.();
    if (entries.length === 0) return;
    const landed = captureSnapshot(this.state);
    entries.forEach((entry, i) => {
      if (!snapshotsEqual(entry, entries[i + 1] ?? landed)) this.undoManager?.push(entry);
    });
  }

  /**
   * Set a callback invoked once for each column that loses its filter.
   * Use this to clear state that tracks a filter but does not live in the
   * signals — a chart's brush or bar selection, most obviously.
   *
   * There is one slot, and a table made by `createDataTable` fills it to
   * clear its charts' brushes and selections. Calling this on
   * `table.actions` replaces that handler, so a brush can outlive its
   * filter. To react to removed filters from a host app, listen to the
   * `filterChange` event instead.
   *
   * Fires for every path that can drop a filter: {@link StateActions.removeFilter}
   * (and so the filter chips, the filter panel, and a chart clearing its own
   * selection), {@link StateActions.clearFilters},
   * {@link StateActions.loadFilterPreset} when the preset does not carry a
   * column forward, {@link StateActions.undo} / {@link StateActions.redo},
   * {@link StateActions.resetToInitial}, and the derived-column paths that
   * retype or delete a filtered column.
   *
   * It does *not* fire when a filter is merely replaced —
   * {@link StateActions.addFilter} over an existing column, or a preset that
   * gives that column a different filter. The column still has a filter, so
   * state keyed to it is still live.
   *
   * Called synchronously, after the signals have settled: reading
   * `state.filters` from inside the callback shows the post-removal list.
   * Removing a filter from inside the callback is safe — removals are
   * idempotent, so a callback that ends up asking for the same removal again
   * (a chart clearing its brush routes back through `removeFilter`) is a
   * no-op rather than a second undo entry and a second filter cycle.
   */
  setOnFilterRemove(callback: (column: string) => void): void {
    this.throwIfDestroyed('setOnFilterRemove');
    this.onFilterRemoveCallback = callback;
  }

  /**
   * Register a callback fired for each derived-column lifecycle event
   * (add / remove / update / replace). Used by the DataTable facade to
   * emit the `derivedChange` event with the right `kind` discriminator.
   */
  setOnDerivedChange(
    callback: (payload: {
      derivedColumns: DerivedColumnDef[];
      kind: 'added' | 'removed' | 'updated' | 'replaced';
      columnName?: string | undefined;
    }) => void,
  ): void {
    this.throwIfDestroyed('setOnDerivedChange');
    this.onDerivedChangeCallback = callback;
  }

  /**
   * Emit a derived-change event with the current column list.
   *
   * The `derivedColumns` array is a fresh shallow copy so handlers
   * destructuring the payload can't mutate the signal-backed list.
   */
  private emitDerivedChange(
    kind: 'added' | 'removed' | 'updated' | 'replaced',
    columnName?: string,
  ): void {
    if (!this.onDerivedChangeCallback) return;
    this.onDerivedChangeCallback({
      derivedColumns: [...this.state.derivedColumns.get()],
      kind,
      columnName,
    });
  }

  /**
   * Notify callback for each column that lost its filter between two states.
   *
   * Compares by column, not by filter identity: a column that swapped one
   * filter for another has not lost anything a consumer keys off. Both
   * arguments are snapshots taken by the caller, so a callback that mutates
   * `state.filters` cannot make this loop skip or repeat a column.
   */
  private notifyRemovedFilters(before: readonly Filter[], after: readonly Filter[]): void {
    if (!this.onFilterRemoveCallback) return;
    const afterColumns = new Set(after.map((f) => f.column));
    for (const f of before) {
      if (!afterColumns.has(f.column)) {
        this.onFilterRemoveCallback(f.column);
      }
    }
  }

  /**
   * Undo the last undoable action. Returns true if state was restored.
   * Async because derived column changes require DuckDB VIEW reconciliation.
   *
   * Runs in its turn, after every derived-column change asked for before it
   * has landed and pushed its undo entry: an undo pressed while an add runs
   * undoes the add. Resolves `false`, restoring nothing, while another undo
   * or redo waits or runs, while a load is under way (it would undo the
   * session the load restores), and when new data is loaded before its turn.
   *
   * An edit made while DuckDB rebuilds the derived columns, such as a filter
   * added meanwhile, is kept, unless it is of a column the undo takes away,
   * and has its own undo entry, after the undo: the next undo takes it back,
   * and, as after any edit, there is nothing to redo. An edit made while a
   * load runs has none.
   *
   * @throws `DestroyedError` if the table was destroyed before or during
   *   the call.
   */
  async undo(): Promise<boolean> {
    return this.undoOrRedo('undo');
  }

  /**
   * Redo the last undone action. Returns true if state was restored.
   * Async because derived column changes require DuckDB VIEW reconciliation.
   * Runs in its turn, as {@link undo} does.
   *
   * @throws `DestroyedError` if the table was destroyed before or during
   *   the call.
   */
  async redo(): Promise<boolean> {
    return this.undoOrRedo('redo');
  }

  private async undoOrRedo(step: 'undo' | 'redo'): Promise<boolean> {
    this.throwIfDestroyed(step);
    if (this.undoRedoInProgress || !this.undoManager || this.openLoads > 0) return false;
    this.undoRedoInProgress = true;
    const epoch = this.loadEpoch;
    return this.inTurn((turn) => this.applyUndoStep(step, epoch, turn));
  }

  /** The turn of an undo or redo. */
  private async applyUndoStep(step: 'undo' | 'redo', epoch: number, turn: Turn): Promise<boolean> {
    try {
      this.throwIfDestroyed(step);
      const undoManager = this.undoManager!;
      // New data cleared the stacks the step was asked of.
      if (epoch !== this.loadEpoch) return false;
      if (step === 'undo' ? !undoManager.canUndo : !undoManager.canRedo) return false;

      const prevDerived = this.state.derivedColumns.get();
      const prevSchema = this.state.schema.get();
      const current = this.stepStart();
      const snapshot = step === 'undo' ? undoManager.undo(current) : undoManager.redo(current);
      if (!snapshot) return false;

      const derivedChanged = !derivedColumnsEqual(prevDerived, snapshot.derivedColumns);
      this.editsMeanwhile = [];

      // Reconcile DuckDB state BEFORE applying snapshot signals.
      // This ensures VIEW exists before visibleColumns/columnOrder reference derived cols.
      let skipped: ReadonlyMap<string, DerivedColumnError> = new Map();
      let broken: BrokenFilters = new Map();
      if (derivedChanged) {
        await this.changeRelation(async () => {
          skipped = await this.reconcileDerivedColumns(snapshot, epoch);
          // Raw SQL on a column that did not come back, or added meanwhile.
          broken = await this.brokenRawSQL(epoch, () => [
            ...snapshot.filters,
            ...this.state.filters.get(),
          ]);
        });
      }
      this.throwIfDestroyed(step);
      if (epoch !== this.loadEpoch) return false;

      // Apply view-state signals + tableName atomically in a single batch
      const prevFilters = this.state.filters.get();
      let dropped: DroppedFilter[] = [];
      batch(() => {
        this.landStep(current, prevSchema, () => {
          applySnapshot(this.state, snapshot);
          if (derivedChanged) {
            const baseTable = this.state.baseTableName.get();
            this.state.tableName.set(
              snapshot.derivedColumns.length > 0
                ? this.derivedManager!.getEffectiveTableName()
                : baseTable!,
            );
            // What the snapshot gave a derived column that did not come back, as
            // a session restore drops it: a filter on a `LABEL` that is not
            // rebuilt beside `label` would filter `label`.
            this.stripDerivedColumnRefs(new Set(skipped.keys()));
          }
        });
        dropped = this.dropBroken(broken);
      });

      this.withoutUndoCapture(() =>
        this.notifyRemovedFilters(prevFilters, this.state.filters.get()),
      );
      this.reportSkippedColumns(skipped);
      this.reportDroppedFilters(dropped);
      return true;
    } finally {
      // Cleared as the step ends, not a microtask later: a second undo called
      // right after one that restored no derived column goes ahead at once.
      this.editsMeanwhile = null;
      this.undoRedoInProgress = false;
      this.endTurn(turn);
    }
  }

  /**
   * Open a column-layout gesture: the whole of it becomes one undo entry.
   *
   * A gesture is any run of width and order changes the user reads as a single
   * action — a resize drag, or a keyboard `Shift+F2` session that resizes and
   * moves a column before committing. Captures the pre-gesture state once and
   * suppresses nested capture, so the ten `setColumnWidth` calls a drag emits
   * (or the ten `setColumnOrder` calls a keyboard move emits) do not become ten
   * undo steps. Close it with {@link StateActions.endColumnLayoutChange} or
   * {@link StateActions.cancelColumnLayoutChange}.
   *
   * Captures even when undo is disabled — the snapshot is what
   * `cancelColumnLayoutChange()` restores from, which has to work regardless.
   * Calling it twice without closing keeps the first (outermost) snapshot.
   *
   * @example
   * ```typescript
   * actions.beginColumnLayoutChange();
   * actions.setColumnWidth('price', 220);
   * actions.setColumnOrder(['price', 'name', 'qty']);
   * actions.endColumnLayoutChange(); // one Ctrl+Z undoes both
   * ```
   *
   * @throws `DestroyedError` if the table was destroyed.
   */
  beginColumnLayoutChange(): void {
    this.throwIfDestroyed('beginColumnLayoutChange');
    if (this.layoutGestureActive) return;
    // In a load there is no state to go back to: see `loadDataInTurn`.
    this.layoutGestureSnapshot = this.openLoads > 0 ? null : captureSnapshot(this.state);
    this.layoutGestureActive = true;
  }

  /**
   * Commit an open column-layout gesture, pushing one undo entry.
   *
   * The entry is pushed **only if the state actually changed** — a mousedown
   * and mouseup on the resize handle with no movement in between, or a
   * `Shift+F2` the user immediately commits, leaves the undo stack alone
   * rather than adding a step that undoes to an identical state. No-op when
   * no gesture is open.
   *
   * @throws `DestroyedError` if the table was destroyed.
   */
  endColumnLayoutChange(): void {
    this.throwIfDestroyed('endColumnLayoutChange');
    const snapshot = this.layoutGestureSnapshot;
    this.layoutGestureSnapshot = null;
    this.layoutGestureActive = false;
    if (!this.undoManager || !snapshot) return;
    if (snapshotsEqual(snapshot, captureSnapshot(this.state))) return;
    this.pushUndoEntry(snapshot);
  }

  /**
   * Abandon an open column-layout gesture, restoring the state it opened on.
   *
   * The `Escape` half of the keyboard gesture: width **and** position go back
   * to what they were at entry, and nothing is pushed onto the undo stack —
   * a cancelled gesture never happened. No-op when no gesture is open.
   *
   * @throws `DestroyedError` if the table was destroyed.
   */
  cancelColumnLayoutChange(): void {
    this.throwIfDestroyed('cancelColumnLayoutChange');
    const snapshot = this.layoutGestureSnapshot;
    this.layoutGestureSnapshot = null;
    this.layoutGestureActive = false;
    if (!snapshot) return;
    applySnapshot(this.state, snapshot);
  }

  /**
   * Begin a column width drag sequence.
   * Captures state once at drag start for undo.
   *
   * A width drag is one flavour of column-layout gesture; this delegates so
   * the mouse path picks up the "push only if something changed" guard too.
   *
   * @throws `DestroyedError` if the table was destroyed.
   */
  beginColumnWidthChange(): void {
    this.beginColumnLayoutChange();
  }

  /**
   * End a column width drag sequence.
   * Pushes the pre-drag snapshot to the undo stack, unless the drag was a
   * no-op.
   *
   * @throws `DestroyedError` if the table was destroyed.
   */
  endColumnWidthChange(): void {
    this.endColumnLayoutChange();
  }

  /** Get the UndoManager instance, if one was provided */
  getUndoManager(): UndoManager | undefined {
    return this.undoManager;
  }

  /**
   * Reset to the state the table had once its data loaded. Without a saved
   * session that is no filters, no sort, and the columns as loaded; after a
   * session restore, it is the restored session's filters, sort and column
   * layout. Either way it removes every derived column, the restored ones
   * too, with the filters, sort and layout entries that name them, and
   * clears the undo/redo stacks. Returns true if state was restored.
   *
   * Runs in its turn, after the derived-column changes asked for before it
   * (see {@link undo}). Resolves `false`, restoring nothing, while a load is
   * under way, and when new data is loaded before it has run. An edit made
   * while DuckDB drops the derived columns is kept, as during an undo.
   *
   * @throws `DestroyedError` if the table was destroyed before or during
   *   the call.
   */
  async resetToInitial(): Promise<boolean> {
    this.throwIfDestroyed('resetToInitial');
    if (this.openLoads > 0) return false;
    const epoch = this.loadEpoch;
    return this.inTurn((turn) => this.resetInTurn(epoch, turn));
  }

  /** The turn of {@link resetToInitial}. It ends the turn itself, as an undo does. */
  private async resetInTurn(epoch: number, turn: Turn): Promise<boolean> {
    try {
      this.throwIfDestroyed('resetToInitial');
      const initialSnapshot = this.initialSnapshot;
      if (epoch !== this.loadEpoch || !initialSnapshot) return false;
      const prevSchema = this.state.schema.get();
      const current = this.stepStart();
      const hadDerived = current.derivedColumns.length > 0;
      this.editsMeanwhile = [];

      // Destroy derived columns BEFORE batch (async DuckDB operation)
      const manager = this.derivedManager;
      let broken: BrokenFilters = new Map();
      if (manager || initialSnapshot.derivedColumns.length > 0) {
        await this.changeRelation(async () => {
          try {
            await manager?.destroy();
          } catch {
            /* best-effort cleanup */
          }
          this.derivedManager = null;
          // Raw SQL on a derived column, in the restored session or in force.
          broken = await this.brokenRawSQL(epoch, () => [
            ...initialSnapshot.filters,
            ...this.state.filters.get(),
          ]);
        });
      }
      this.throwIfDestroyed('resetToInitial');
      if (epoch !== this.loadEpoch) return false;

      // Collect derived column names from snapshot to strip after restore.
      // The initial snapshot may include derived columns from session restore.
      const derivedNames = new Set(initialSnapshot.derivedColumns.map((d) => d.name));

      // Apply snapshot + clean up derived refs + reset tableName atomically
      const prevFilters = this.state.filters.get();
      const apply = (): void => {
        applySnapshot(this.state, initialSnapshot);

        this.state.derivedColumns.set([]);
        this.state.schema.set(this.state.schema.get().filter((c) => !c.isDerived));

        const baseTableName = this.state.baseTableName.get();
        if (baseTableName) {
          this.state.tableName.set(baseTableName);
        }

        // Strip derived column names from all column arrays restored by applySnapshot
        this.stripDerivedColumnRefs(derivedNames);
      };
      let dropped: DroppedFilter[] = [];
      batch(() => {
        this.landStep(current, prevSchema, apply, () => this.undoManager?.clear());
        dropped = this.dropBroken(broken);

        // Reset filteredRows when the state has no filters
        if (initialSnapshot.filters.length === 0 && this.state.filters.get().length === 0) {
          this.state.filteredRows.set(this.state.totalRows.get());
        }
      });

      this.withoutUndoCapture(() => {
        this.notifyRemovedFilters(prevFilters, this.state.filters.get());
        if (hadDerived) this.emitDerivedChange('updated');
      });
      this.reportDroppedFilters(dropped);

      return true;
    } finally {
      this.editsMeanwhile = null;
      this.endTurn(turn);
    }
  }

  // =========================================
  // Data Loading
  // =========================================

  /**
   * Load data from a file or URL
   *
   * All metadata (row count, schema) is retrieved in the worker to avoid
   * blocking the main thread with sequential queries.
   *
   * Starts once the derived-column change running now, if any, has ended. A
   * change, undo, redo or reset asked for before the call does not apply:
   * it is for the data this replaces. An undo, redo or reset asked for while
   * the load is under way resolves `false`.
   *
   * The download of an earlier load still running stops at once: that load
   * resolves, with no data of its own, and this one need not wait for it.
   *
   * @param source - File, Blob, URL string, or raw data (ArrayBuffer for Parquet; string for CSV/JSON)
   * @param options - Loading options (tableName, format)
   * @throws `LoadError` coded `LOAD_ABORTED` if `options.signal` aborted the
   *   load: one aborted before the call leaves the table as it is, and one
   *   aborted later leaves it empty.
   */
  async loadData(
    source: File | Blob | string | ArrayBuffer,
    options: LoadDataOptions = {},
  ): Promise<void> {
    this.throwIfDestroyed('loadData');
    const appSignal = options.signal;
    if (appSignal?.aborted) throw loadAbortedError(appSignal);
    const epoch = ++this.loadEpoch;
    this.openLoads++;
    this.abortDownload();
    const load = { abort: new AbortController(), tableName: options.tableName };
    this.newestLoad = load;
    const onAppAbort = (): void => load.abort.abort(loadAbortedError(appSignal!));
    appSignal?.addEventListener('abort', onAppAbort, { once: true });
    try {
      await this.inTurn(() => this.loadDataInTurn(source, options, epoch, load.abort.signal));
    } catch (err) {
      if (err !== DOWNLOAD_SUPERSEDED) throw err;
      // A clear counts itself only once it has deleted the saved session,
      // after it aborted this load: until then, this load would pass for one
      // that had landed.
      if (epoch === this.loadEpoch) this.loadEpoch++;
    } finally {
      appSignal?.removeEventListener('abort', onAppAbort);
      if (this.newestLoad === load) this.newestLoad = null;
      this.openLoads--;
    }
  }

  /**
   * Stop the download of the newest load under way, for a newer load or a
   * clear: as that is asked for, since its turn comes only once the download
   * has ended. The load then ends without data, and its promise resolves. A
   * load the worker is at runs on, as nothing else could drop the table it
   * makes.
   *
   * Returns the table name given to that load, whether it was downloading or
   * not, or `null` when there is none.
   *
   * @internal
   */
  abortDownload(): string | null {
    this.newestLoad?.abort.abort(DOWNLOAD_SUPERSEDED);
    return this.newestLoad?.tableName ?? null;
  }

  /**
   * Empty the table, as `DataTable.clearSession` does, in its turn: once the
   * derived-column change running now, if any, has ended, and, as for a load,
   * without applying the changes asked for before the call. Resets the state
   * and the undo stacks, forgets the initial state, and drops the derived
   * columns' VIEW and helper tables, emitting `derivedChange` when there
   * were any. Resolves with the name of the base table it emptied, which a
   * load in flight at the call may have made after it: `null` when none.
   *
   * @internal
   */
  async clearData(): Promise<string | null> {
    this.throwIfDestroyed('clearData');
    this.loadEpoch++;
    this.abortDownload();
    return this.inTurn(async () => {
      this.throwIfDestroyed('clearData');
      const baseTableName = this.state.baseTableName.get() ?? this.state.tableName.get();
      if (baseTableName) this.onBaseTableReplacedCallback?.(baseTableName);
      const hadDerived = this.state.derivedColumns.get().length > 0;
      resetTableState(this.state);
      this.lastSelectedIndex = null;
      this.undoManager?.clear();
      this.layoutGestureSnapshot = null;
      this.initialSnapshot = null;
      this.onDataClearedCallback?.('clear');
      const manager = this.derivedManager;
      if (manager) {
        this.derivedManager = null;
        try {
          await manager.destroy();
        } catch {
          // Swallow — nothing reads its tables any more.
        }
      }
      if (hadDerived) this.emitDerivedChange('updated');
      return baseTableName;
    });
  }

  /**
   * Drop the derived columns' VIEW and helper tables, once a change at work
   * on them in DuckDB has ended, so that it cannot build one again after the
   * DROP. For a table destroyed on a bridge that outlives it; called after
   * {@link markDestroyed}, which turns away every change still in line and
   * stops a load in flight before it touches them. It does not wait for that
   * load, which may take seconds more.
   *
   * @internal
   */
  async dropDerived(): Promise<void> {
    while (this.relationChanges > 0) {
      await new Promise<void>((resolve) => this.idleWaiters.push(resolve));
    }
    const manager = this.derivedManager;
    this.derivedManager = null;
    try {
      await manager?.destroy();
    } catch {
      // Best-effort: the table is going.
    }
  }

  /**
   * The count of loads and clears asked for so far. A load that finds it
   * changed once it has ended was superseded by a newer load or a clear.
   *
   * @internal
   */
  getLoadEpoch(): number {
    return this.loadEpoch;
  }

  /**
   * The base table the load running now replaces, until its data is in: a
   * load the worker rejects for its source options puts it back, so it must
   * not be dropped before, though nothing names it meanwhile. `null` when
   * there is none.
   *
   * @internal
   */
  getReplacedTable(): string | null {
    return this.replacedTable;
  }

  /**
   * Whether the state is being written from a saved session, by the load
   * that found one. A subscriber to a signal asks it to tell the filters that
   * come back with the data from a filter change.
   *
   * @internal
   */
  isRestoringSession(): boolean {
    return this.restoringSession;
  }

  /**
   * Throw `DestroyedError` if the table was destroyed while a load ran, or
   * `LOAD_ABORTED` if the app's signal aborted it, dropping first the base
   * table the load made: nothing names it, and on a shared bridge it would
   * outlive the table.
   */
  private async abandonIfAborted(tableName: string, signal: AbortSignal): Promise<void> {
    if (!this.destroyed && !isAbortedByApp(signal)) return;
    try {
      await this.bridge.dropTable(tableName);
    } catch {
      // Best-effort: a terminated worker took it with it.
    }
    this.throwIfDestroyed('loadData');
    // As for a load that failed. The table is reported though it is gone: what
    // else bears its name, if it replaced one in place, is still to be dropped.
    this.onBaseTableReplacedCallback?.(tableName);
    this.onDataClearedCallback?.('load');
    throw signal.reason;
  }

  /**
   * The turn of {@link loadData}, which `epoch` counted. A load rejected for
   * its source options keeps the data it had, unless a newer load or a clear
   * has been asked for since `epoch`, which empties the table anyway.
   *
   * `signal` stops its download, for one of the reasons {@link loadData},
   * {@link abortDownload} and {@link markDestroyed} give. The load rejects
   * with the reason, once it has cleaned up as any load that failed.
   */
  private async loadDataInTurn(
    source: File | Blob | string | ArrayBuffer,
    options: LoadDataOptions,
    epoch: number,
    signal: AbortSignal,
  ): Promise<void> {
    this.throwIfDestroyed('loadData');
    // Superseded as it waited, with nothing downloaded: the table keeps its
    // data for the next load to replace, or to put back.
    if (
      signal.reason === DOWNLOAD_SUPERSEDED &&
      typeof source === 'string' &&
      this.loader.classifyStringSource(source) === 'url'
    ) {
      throw DOWNLOAD_SUPERSEDED;
    }
    // The table this load replaces is left behind, for the facade to drop
    // once a load has landed, or on destroy even if none does: unless the
    // load makes a table of the same name, which replaces it in place, and
    // is left behind only if the load fails.
    const replaced = this.state.baseTableName.get() ?? this.state.tableName.get();
    const replacedInPlace = sameTableName(replaced, options.tableName);
    this.replacedTable = replaced;
    if (replaced && !replacedInPlace) this.onBaseTableReplacedCallback?.(replaced);
    // What the reset below clears, for a load rejected for its source
    // options, which the worker turns away before it creates or replaces a
    // table: the table it replaces is still there, with the derived
    // columns' VIEW and helper tables, which are dropped only once a load
    // has landed.
    const restoreState = captureTableState(this.state);
    const undoStacks = this.undoManager?.getStacks();
    // Where a Shift-click range starts: a row of the data this replaces. It
    // goes with the selection, and comes back with it below.
    const anchor = this.lastSelectedIndex;
    // The state a column-layout gesture opened on is of that data too: the
    // rest of the gesture has no undo entry, nor anything to go back to.
    const gesture = this.layoutGestureSnapshot;
    // Reset state for new data
    resetTableState(this.state);
    this.lastSelectedIndex = null;
    this.layoutGestureSnapshot = null;
    this.undoManager?.clear();

    // Load data - schema is included in the result (no more blocking queries!)
    let result: Awaited<ReturnType<DataLoader['load']>>;
    try {
      // Aborted as it waited: the worker need not start.
      if (isAbortedByApp(signal)) throw signal.reason;
      result = await this.loader.load(source, { ...options, signal });
    } catch (err) {
      if (rejectsSourceOptions(err) && !this.destroyed && epoch === this.loadEpoch) {
        // A replaced table of another name stays among the facade's
        // stranded ones: the next load that lands replaces it again, and a
        // destroy() drops it either way.
        restoreState();
        this.lastSelectedIndex = anchor;
        if (this.layoutGestureActive) this.layoutGestureSnapshot = gesture;
        if (undoStacks) this.undoManager?.loadStacks(undoStacks.undoStack, undoStacks.redoStack);
      } else {
        if (replaced && replacedInPlace) this.onBaseTableReplacedCallback?.(replaced);
        if (!this.destroyed) this.onDataClearedCallback?.('load');
      }
      throw isAbortedByApp(signal) ? signal.reason : err;
    } finally {
      this.replacedTable = null;
    }
    await this.abandonIfAborted(result.tableName, signal);

    // Clean up any previous derived column manager. Awaited, so that its
    // DROPs land before a restore below creates the new manager's tables:
    // a helper table is named by its column and a count that starts again at
    // 0, and the VIEW by the table name, which a load can keep.
    const previousManager = this.derivedManager;
    if (previousManager) {
      this.derivedManager = null;
      try {
        await previousManager.destroy();
      } catch {
        // Swallow — the previous manager is being replaced.
      }
      await this.abandonIfAborted(result.tableName, signal);
    }

    // What belongs to the data replaced goes, before the new table is named.
    this.onDataClearedCallback?.('load');

    // Update state with schema from loader result
    this.state.tableName.set(result.tableName);
    this.state.totalRows.set(result.rowCount);
    this.state.filteredRows.set(result.rowCount);
    initializeColumnsFromSchema(this.state, result.schema);

    // Store the base table name for derived column support
    this.state.baseTableName.set(result.tableName);
    this.state.derivedColumns.set([]);

    // Restore session if a store is provided and a snapshot exists. A load
    // superseded by a newer load or a clear restores none: the data it
    // loaded is already going.
    const store = options.sessionStore;
    const sessionData = sessionDataOf(this.state);
    sessionData.set({});
    this.unmarked = store && !isUnsavedTable(store, this.state) ? this.dataVersion() : null;
    if (store && epoch === this.loadEpoch) {
      const stored = await store.load(result.tableName);
      this.throwIfDestroyed('loadData');
      const fitted =
        stored && epoch === this.loadEpoch ? await this.fitToData(stored, store, epoch) : undefined;
      this.throwIfDestroyed('loadData');
      if (fitted && epoch === this.loadEpoch) {
        const { snapshot } = fitted;
        sessionData.set(fitted.data);
        if (fitted.data.fingerprint) this.unmarked = null;
        // What the load set up, to go back to if the snapshot cannot be read.
        const loaded = captureSnapshot(this.state);
        const loadedTooltips = this.state.columnHeaderTooltips.get();
        // Restore the snapshot's state. One that cannot be read (a store
        // handing back a malformed snapshot) is warned about and dropped,
        // with whatever part of it was written: it must not keep the data
        // from loading. Returns whether the snapshot was restored.
        const restoreState = (): boolean => {
          this.restoringSession = true;
          try {
            restoreStateFromSnapshot(
              this.state,
              snapshot,
              this.undoManager,
              options.presetManager,
              options.annotationStore,
              this.onRestoreIssueCallback,
              options.sharedPresets,
            );
            return true;
          } catch (err) {
            console.warn(
              '[data-table] Could not restore the saved session; loading without it:',
              err,
            );
            batch(() => {
              applySnapshot(this.state, loaded);
              this.state.derivedColumns.set([]);
              this.state.columnHeaderTooltips.set(loadedTooltips);
            });
            this.undoManager?.clear();
            return false;
          } finally {
            this.restoringSession = false;
          }
        };

        // The filters that do not come back, for one warning: those on a
        // column the data lacks, which the restore drops, and those it
        // brings back that cannot run on this data.
        const dropped: DroppedFilter[] = [];
        const noteMissing = (): void => {
          const saved = snapshot.filters.map(deserializeFilter).filter((f) => f !== null);
          dropped.push(
            ...filtersOfMissingColumns(saved, [
              ...this.state.schema.get(),
              ...(snapshot.derivedColumns ?? []),
            ]),
          );
        };

        // Recreate derived columns (VIEW + helper tables) if snapshot has them
        if (!snapshot.derivedColumns || snapshot.derivedColumns.length === 0) {
          if (snapshot.filters.length === 0) {
            restoreState();
          } else {
            // The reads the filters start wait until those that cannot run
            // are out.
            await this.changeRelation(
              async () => {
                if (!restoreState()) return;
                noteMissing();
                dropped.push(
                  ...this.dropBroken(
                    await this.brokenFilters(epoch, () => this.state.filters.get()),
                  ),
                );
              },
              { keepsValues: true },
            );
            this.throwIfDestroyed('loadData');
          }
        } else {
          const skipped = new Map<string, DerivedColumnError>();
          try {
            const manager = this.ensureDerivedManager();
            const baseNames = this.state.schema
              .get()
              .filter((c) => !c.isDerived)
              .map((c) => c.name);
            // One change with the rebuild: the filters, sort and columns the
            // snapshot restores can name its derived columns, and the reads
            // and the filtered count they start wait for the VIEW that brings
            // those back, as for any change that rebuilds it.
            let broken: BrokenFilters = new Map();
            const restoredSchemas = await this.changeRelation(async () => {
              if (!restoreState()) return null;
              noteMissing();
              const schemas = await manager.restoreColumns(
                this.state.derivedColumns.get(),
                baseNames,
                (def, error) => skipped.set(def.name, error),
              );
              // Not those of the columns left out, which go with them.
              broken = await this.brokenFilters(epoch, () =>
                this.state.filters.get().filter((filter) => !skipped.has(filter.column)),
              );
              return schemas;
            });
            this.throwIfDestroyed('loadData');

            // With the snapshot unread, no column was rebuilt, and the
            // state is the load's already.
            if (restoredSchemas) {
              // Compute values needed for the batch
              const baseSchema = this.state.schema.get().filter((c) => !c.isDerived);
              const restoredNames = new Set(restoredSchemas.map((s) => s.name));
              const allSnapshotDerived = new Set(snapshot.derivedColumns.map((d) => d.name));
              const failedNames = new Set(
                [...allSnapshotDerived].filter((n) => !restoredNames.has(n)),
              );

              // Batch all state mutations so render() sees fully settled state.
              // Without this, schema.set triggers render() before tableName
              // points to the VIEW, causing the initial fetch to fail. Also
              // when no column came back: the filters, sort and columns
              // restored above name them all.
              batch(() => {
                this.state.schema.set([...baseSchema, ...restoredSchemas]);
                this.state.tableName.set(manager.getEffectiveTableName());
                this.state.derivedColumns.set(
                  this.state.derivedColumns.get().filter((d) => restoredNames.has(d.name)),
                );
                this.stripDerivedColumnRefs(failedNames);
                dropped.push(...this.dropBroken(broken));
              });
            }
          } catch (err) {
            // Destroyed during the rebuild: nothing to restore any more.
            if (err instanceof DestroyedError) throw err;
            console.warn('Failed to restore derived columns:', err);
            // All derived columns failed — clean up all references from state
            const derivedNames = new Set(snapshot.derivedColumns.map((d) => d.name));
            this.state.derivedColumns.set([]);
            this.stripDerivedColumnRefs(derivedNames);
            for (const name of derivedNames) skipped.set(name, toDerivedColumnError(err));
          }
          this.reportSkippedColumns(skipped);
        }
        if (fitted.heldBack) {
          this.onRestoreIssueCallback?.({
            code: 'PERSISTENCE_DATA_CHANGED',
            tableName: result.tableName,
            details: fitted.heldBack,
            ...(fitted.error !== undefined ? { error: fitted.error } : {}),
          });
        }
        this.reportDroppedFilters(dropped);
      }
    }

    // Capture initial state AFTER session restore (including derived columns)
    // so that resetToInitial restores to the fully loaded state
    this.initialSnapshot = captureSnapshot(this.state);
  }

  /**
   * `stored`, the session saved for the table just loaded, made to fit its
   * data (see {@link fitSession}), or as it is where that cannot be told, as
   * for a snapshot that cannot be read.
   */
  private async fitToData(
    stored: SessionSnapshot,
    store: SessionStore,
    epoch: number,
  ): Promise<FittedSession> {
    const isCurrent = (): boolean => !this.destroyed && epoch === this.loadEpoch;
    try {
      return await fitSession(stored, this.loadedData(), this.bridge, store, isCurrent);
    } catch {
      return { snapshot: stored, data: { heldBack: stored.heldBack } };
    }
  }

  /** The base table, as it was loaded. */
  private loadedData(): LoadedData {
    return {
      tableName: this.state.baseTableName.get()!,
      rows: this.state.totalRows.get(),
      schema: this.state.schema.get().filter((column) => !column.isDerived),
    };
  }

  /** A count that goes up as the app changes rows with SQL of its own. */
  private dataVersion(): number {
    // A bridge of the app's own, or a mock, has none.
    return this.bridge.dataVersion ?? 0;
  }

  /**
   * Have the table's session saved with the fingerprint of its data, before
   * it holds something that belongs to the data's rows: a vector column or an
   * annotation. Asked for with each of them, and made once for each load; a
   * load that restores some makes it itself.
   *
   * Not once the app has changed rows with SQL of its own: the data as it is
   * loaded next time has not that change, and would be taken for other data.
   *
   * @internal
   */
  async markSessionData(): Promise<void> {
    const version = this.unmarked;
    if (version === null || this.openLoads > 0 || this.destroyed) return;
    this.unmarked = null;
    if (version !== this.dataVersion()) return;
    const epoch = this.loadEpoch;
    try {
      const { fingerprint } = await fingerprintData(this.bridge, this.loadedData());
      if (this.destroyed || epoch !== this.loadEpoch) return;
      const sessionData = sessionDataOf(this.state);
      sessionData.set({ ...sessionData.get(), fingerprint });
    } catch {
      // The session is saved without one, and restored whatever the data is.
    }
  }

  // =========================================
  // Filter Actions
  // =========================================

  /**
   * Add or update a filter
   *
   * If a filter for the same column exists, it will be replaced. An
   * annotated filter is made to keep the annotated rows of this table (its
   * `table` is set to the base table's name), and replaces the annotated
   * filter in force: see {@link StateActions.showAnnotatedRows}.
   */
  addFilter(filter: Filter): void {
    this.throwIfDestroyed('addFilter');
    if (filter.type === 'annotated') filter = this.ownAnnotatedFilter(filter);
    this.captureForUndo();
    const current = this.state.filters.get();
    const existingIndex = current.findIndex((f) => f.column === filter.column);

    if (existingIndex >= 0) {
      // Replace existing filter
      const updated = [...current];
      updated[existingIndex] = filter;
      this.state.filters.set(updated);
    } else {
      this.state.filters.set([...current, filter]);
    }
  }

  /**
   * Remove filter(s) for a column
   *
   * Idempotent: asking to remove a filter that is not there changes nothing,
   * pushes no undo entry, and notifies no subscriber. That matters beyond
   * tidiness — a chart clearing its brush routes back through here while the
   * removal that cleared it is still unwinding, and without the guard every
   * chip click would cost a second filter cycle and leave a dead undo step.
   *
   * @param column - Column name
   * @param type - Optional filter type to remove (if not specified, removes all filters for column)
   */
  removeFilter(column: string, type?: FilterType): void {
    this.throwIfDestroyed('removeFilter');
    const before = this.state.filters.get();
    const after = before.filter((f) =>
      type ? !(f.column === column && f.type === type) : f.column !== column,
    );
    if (after.length === before.length) return;
    this.captureForUndo();
    this.state.filters.set(after);
    this.notifyRemovedFilters(before, after);
  }

  /**
   * Clear all filters
   *
   * The `filteredRows` reset is unconditional — it repairs the count whether
   * or not there was anything to clear — but the filter list is only written
   * when it actually changes, so this is idempotent in the same way
   * {@link StateActions.removeFilter} is.
   */
  clearFilters(): void {
    this.throwIfDestroyed('clearFilters');
    const before = this.state.filters.get();
    if (before.length > 0) {
      this.captureForUndo();
      this.state.filters.set([]);
    }
    this.state.filteredRows.set(this.state.totalRows.get());
    this.notifyRemovedFilters(before, EMPTY_FILTERS);
  }

  /**
   * Load a filter preset: replace all filters (and optionally sort) in one
   * undo step, in one batch, so Ctrl+Z restores the entire pre-load state
   * atomically.
   *
   * The filters get the `valueType` they need on this table, as a session
   * restore gives them (`normalizeRestoredFilters`). A point, set or not-set
   * filter on a JSON column without one is given `valueType: 'text'`:
   * compared as JSON, text that is not JSON would fail every query, and a
   * preset saved before 0.9, or imported, may hold such a filter. A range
   * filter on a TIME WITH TIME ZONE column whose bounds have no offset is
   * given `valueType: 'time'`, so that it compares the time of day its
   * column's chart shows rather than the instant; and a range filter's
   * `valueType: 'time'` on a column that is not TIME or TIME WITH TIME ZONE,
   * where the cast would fail every query, goes. A number given as text
   * that is out of its column's range is a `number`, for the same reason. An
   * annotated filter keeps the annotated rows of this table, whichever table
   * it was saved on.
   *
   * A filter or a sort whose column the table does not have is left out at
   * once. DuckDB then tests the rest, which takes a few milliseconds, before
   * any query uses them, and a filter it cannot run, such as text for a
   * column of numbers, is taken out again, as part of the same undo entry. A
   * `warning` event coded `FILTERS_DROPPED` names all of these filters, once.
   *
   * Columns the preset does not carry forward have lost their filter, so they
   * are notified — outside the suppression window, since the callback may
   * legitimately want to record an undo entry of its own.
   */
  loadFilterPreset(filters: Filter[], sortColumns?: SortColumn[]): void {
    this.throwIfDestroyed('loadFilterPreset');
    const before = this.state.filters.get();
    const schema = this.state.schema.get();
    let loaded = normalizeRestoredFilters(filters, schema, this.baseTable());
    let sorts = sortColumns;
    let missing: DroppedFilter[] = [];
    // Without data, there is no telling.
    if (schema.length > 0) {
      missing = filtersOfMissingColumns(loaded, schema);
      const gone = new Set(missing.map(({ filter }) => filter));
      loaded = loaded.filter((filter) => !gone.has(filter));
      const names = new Set(schema.map((column) => columnNameKey(column.name)));
      sorts = sortColumns?.filter((sort) => names.has(columnNameKey(sort.column)));
    }
    this.captureForUndo();
    // Asked for before the filters are set, so that the reads they start wait.
    const testable = loaded.some((filter) => filter.type !== 'annotated');
    if (testable && schema.length > 0 && this.openLoads === 0) {
      void this.dropBrokenOfPreset(loaded, missing);
    } else {
      this.reportDroppedFilters(missing);
    }
    this.withoutUndoCapture(() =>
      batch(() => {
        this.state.filters.set(loaded);
        if (sorts) {
          this.state.sortColumns.set(sorts);
        }
      }),
    );
    this.notifyRemovedFilters(before, this.state.filters.get());
  }

  /**
   * Test the filters a preset has `loaded`, in a turn, so that an undo asked
   * for right after the preset finds them settled, and take out those that
   * cannot run: of the state, and of the undo entries of edits made since,
   * which hold them too. Reports them with those `missing` a column.
   */
  private async dropBrokenOfPreset(
    loaded: readonly Filter[],
    missing: readonly DroppedFilter[],
  ): Promise<void> {
    const epoch = this.loadEpoch;
    const entries = new Set(Object.values(this.undoManager?.getStacks() ?? {}).flat());
    let dropped: DroppedFilter[] = [];
    try {
      await this.inTurn(() =>
        this.changeRelation(
          async () => {
            const broken = await this.brokenFilters(epoch, () => loaded);
            if (broken.size === 0 || this.destroyed || epoch !== this.loadEpoch) return;
            dropped = this.dropBroken(broken);
            const { undoStack, redoStack } = this.undoManager?.getStacks() ?? {};
            if (!undoStack || !redoStack) return;
            const mend = (entry: StateSnapshot): StateSnapshot => {
              if (entries.has(entry)) return entry;
              return { ...entry, filters: [...withoutBroken(entry.filters, broken).kept] };
            };
            this.undoManager?.loadStacks(undoStack.map(mend), redoStack.map(mend));
          },
          { keepsValues: true },
        ),
      );
    } finally {
      if (!this.destroyed) this.tellDroppedFilters([...missing, ...dropped]);
    }
  }

  // =========================================
  // Annotated Rows
  // =========================================

  /**
   * Show only the rows that have annotations: the rows with a row-scope or a
   * cell-scope annotation in `table.annotations`, of the severities given,
   * or of any severity. Adds an annotated filter ({@link AnnotatedFilter}),
   * which replaces the one in force, as one undo entry; asked for again with
   * the same severities, it changes nothing. Its chip reads "Annotated rows"
   * and "any severity", or the severities' names.
   *
   * The view follows the annotations: adding or removing one while the
   * filter is on updates the view in place, keeping its scroll position and
   * the cursor on its row, and fires `filterChange` with the same filters
   * and the new count. When the cursor's row leaves the view, the cursor
   * stays where it was, on the row that slid into its place, which
   * {@link StateActions.nextAnnotation} (`F8`) goes to next. A column-scope
   * annotation singles out no row. The severity filter
   * (`annotations.setSeverityFilter`) changes which tints show, not which
   * rows this shows.
   *
   * Synchronous, like `addFilter`. The rows, the count and the charts follow
   * as they do for any filter change, once DuckDB holds the table's annotated
   * rows, which takes a fraction of a second at a million of them.
   *
   * @param options.severities - Show the rows with annotations of these
   *   severities. Left out or empty, the rows with annotations of any
   *   severity.
   *
   * @example
   * table.actions.showAnnotatedRows();
   *
   * @example
   * // Only the rows with an error or a warning, and how many there are
   * table.on('filterChange', ({ filteredRowCount }) => console.log(filteredRowCount));
   * table.actions.showAnnotatedRows({ severities: ['error', 'warning'] });
   *
   * @throws `ConfigurationError` with `code: 'OPTIONS_INVALID'` when
   *   `severities` is not a list of `'error'`, `'warning'` and `'info'`.
   * @throws `DestroyedError` if the table was destroyed.
   */
  showAnnotatedRows(options: { severities?: AnnotationSeverity[] | undefined } = {}): void {
    this.throwIfDestroyed('showAnnotatedRows');
    const severities: unknown = options?.severities;
    if (
      severities !== undefined &&
      !(Array.isArray(severities) && severities.every(isAnnotationSeverity))
    ) {
      throw new ConfigurationError(
        "showAnnotatedRows: severities must be a list of 'error', 'warning' and 'info'.",
        { code: 'OPTIONS_INVALID', details: { severities } },
      );
    }
    // Each severity once, most severe first, and none for all three: the
    // filter then reads as any other that shows the same rows.
    const mask = annotatedFilterMask({
      type: 'annotated',
      column: ANNOTATED_FILTER_COLUMN,
      severities: severities as AnnotationSeverity[] | undefined,
    });
    const filter = this.ownAnnotatedFilter({
      type: 'annotated',
      column: ANNOTATED_FILTER_COLUMN,
      ...(mask === ALL_SEVERITIES_MASK ? {} : { severities: severitiesOfMask(mask) }),
    });
    const current = this.state.filters
      .get()
      .find((f): f is AnnotatedFilter => f.type === 'annotated');
    if (current && current.table === filter.table && annotatedFilterMask(current) === mask) return;
    this.addFilter(filter);
  }

  /**
   * Stop showing only the annotated rows: remove the annotated filter that
   * {@link StateActions.showAnnotatedRows} added, as one undo entry. With
   * none in force, it changes nothing.
   *
   * @example
   * table.actions.showAnnotatedRows();
   * // …
   * table.actions.hideAnnotatedRows();
   *
   * @throws `DestroyedError` if the table was destroyed.
   */
  hideAnnotatedRows(): void {
    this.throwIfDestroyed('hideAnnotatedRows');
    this.removeFilter(ANNOTATED_FILTER_COLUMN, 'annotated');
  }

  /**
   * Set what keeps the annotated filter's table of annotated rows current
   * (see {@link ensureFiltersFresh}). The table container sets it.
   *
   * @internal
   */
  setAnnotatedRowsSource(source: AnnotatedRowsSource | null): void {
    this.annotatedRowsSource = source;
  }

  /**
   * Resolves once the DuckDB tables the filters in force read are current:
   * with an annotated filter in force, once its table of annotated rows
   * holds the annotations the store holds now, which it can trail while the
   * view waits to update in place. At once otherwise. For a read of the
   * filtered rows that someone is waiting on, such as
   * {@link getColumnValues} or an export.
   *
   * Rejects with a `QueryError` coded `QUERY_ABORTED` when `signal` aborts
   * first or the table is replaced first, or with the error the update
   * failed with.
   *
   * @internal
   */
  async ensureFiltersFresh(signal?: AbortSignal): Promise<void> {
    const source = this.annotatedRowsSource;
    if (!source || !this.state.filters.get().some((f) => f.type === 'annotated')) return;
    await source.ensureFresh(signal);
  }

  /**
   * `filter`, made to keep the annotated rows of this table's base table,
   * under the key every annotated filter has.
   */
  private ownAnnotatedFilter(filter: AnnotatedFilter): AnnotatedFilter {
    const table = this.baseTable() ?? filter.table;
    return { ...filter, column: ANNOTATED_FILTER_COLUMN, ...(table ? { table } : {}) };
  }

  /** The table the data loaded into, under its derived-column view if it has one. */
  private baseTable(): string | null {
    return this.state.baseTableName.get() ?? this.state.tableName.get();
  }

  // =========================================
  // Raw SQL Filter Actions
  // =========================================

  /**
   * Add a raw SQL filter. Does NOT re-validate — caller is responsible
   * for validation (see {@link validateSQLFilter}). Creates a RawSQLFilter
   * with a unique id and synthetic column key, appends to `state.filters`.
   * Captures an undo snapshot before mutation.
   *
   * **Trust boundary.** The `sql` string is spliced verbatim into a WHERE
   * clause when filters are evaluated (see `filterToSQL` in
   * `src/filters/FilterSQL.ts`). The library calls DuckDB to validate
   * parseability via {@link validateSQLFilter}, but does not constrain
   * semantics — any SELECT/UNION/EXISTS expression DuckDB accepts will
   * run. Treat `sql` as trusted developer input. If your end users author
   * raw SQL (e.g. through the SQL filter modal), validate at the host
   * application layer or document the data-exposure surface to them.
   *
   * @returns The filter's unique id
   */
  addRawSQLFilter(sql: string, label?: string): string {
    this.throwIfDestroyed('addRawSQLFilter');
    if (!sql.trim()) {
      throw new SQLValidationError('SQL expression must not be empty', {
        code: 'SQL_SYNTAX',
      });
    }
    const id = randomId();
    const filter: RawSQLFilter = {
      type: 'raw-sql',
      column: `__raw_sql_${id}__`,
      sql,
      label,
      id,
    };
    this.captureForUndo();
    const current = this.state.filters.get();
    this.state.filters.set([...current, filter]);
    return id;
  }

  /**
   * Update an existing raw SQL filter's SQL and/or label.
   * Does NOT re-validate. Finds by id, replaces in state.filters.
   * Captures undo snapshot before mutation. No-op if filter not found.
   */
  updateRawSQLFilter(id: string, sql: string, label?: string): void {
    this.throwIfDestroyed('updateRawSQLFilter');
    if (!sql.trim()) {
      throw new SQLValidationError('SQL expression must not be empty', {
        code: 'SQL_SYNTAX',
      });
    }
    const syntheticKey = `__raw_sql_${id}__`;
    const current = this.state.filters.get();
    const index = current.findIndex((f) => f.column === syntheticKey);
    if (index < 0) return;
    this.captureForUndo();
    const updated = [...current];
    updated[index] = {
      type: 'raw-sql',
      column: syntheticKey,
      sql,
      label,
      id,
    };
    this.state.filters.set(updated);
  }

  /**
   * Remove a raw SQL filter by id.
   * Captures undo snapshot before mutation.
   */
  removeRawSQLFilter(id: string): void {
    this.throwIfDestroyed('removeRawSQLFilter');
    const syntheticKey = `__raw_sql_${id}__`;
    this.removeFilter(syntheticKey);
  }

  /**
   * Get all active raw SQL filters. Convenience getter.
   */
  getRawSQLFilters(): RawSQLFilter[] {
    return this.state.filters.get().filter((f): f is RawSQLFilter => f.type === 'raw-sql');
  }

  /**
   * What DuckDB says is wrong with `pattern` as a regular expression, or
   * `null` when it takes it. DuckDB reads one by RE2's rules, which are not
   * JavaScript's. It only compiles the pattern here, and reads no table.
   *
   * @internal
   */
  async regexError(pattern: string): Promise<string | null> {
    this.throwIfDestroyed('regexError');
    try {
      await this.bridge.query(`SELECT regexp_matches('', ${formatSQLValue(pattern)})`);
      return null;
    } catch (e) {
      return e instanceof Error ? e.message : String(e);
    }
  }

  /**
   * Validate a SQL WHERE clause fragment. Runs the SQL against DuckDB
   * and returns validity, match count, and any error message.
   * Used by the SQL filter modal's Validate button (Task 8.9).
   */
  async validateSQLFilter(
    sql: string,
    signal?: AbortSignal,
  ): Promise<{
    valid: boolean;
    matchCount?: number;
    error?: string;
  }> {
    this.throwIfDestroyed('validateSQLFilter');
    const tableName = this.state.tableName.get();
    if (!tableName) return { valid: false, error: 'No table loaded' };
    try {
      const result = await this.bridge.query<{ cnt: number }>(
        `SELECT COUNT(*) AS cnt FROM ${quoteIdentifier(tableName)} WHERE (${sql})`,
        signal,
      );
      this.throwIfDestroyed('validateSQLFilter');
      return { valid: true, matchCount: Number(result[0]?.cnt ?? 0) };
    } catch (e) {
      // Silently return for aborted requests — the caller has moved on
      if (signal?.aborted) return { valid: false, error: 'Validation cancelled' };
      // Re-throw destroy errors so callers see the lifecycle signal.
      if (e instanceof DestroyedError) throw e;
      return { valid: false, error: e instanceof Error ? e.message : String(e) };
    }
  }

  /**
   * Get the complete WHERE clause SQL for all active filters.
   * Convenience method for downstream apps that need the raw SQL string.
   *
   * An annotated filter's SQL ({@link StateActions.showAnnotatedRows})
   * reads an internal temporary table of the annotated rows, which the
   * table keeps current lazily: it can trail the annotations in the store
   * by a moment, does not exist until the table first needs it, and lives
   * only on the table's own DuckDB connection. Run elsewhere, or before
   * then, the clause fails or keeps the rows of annotations since changed.
   */
  getFiltersSQL(): string {
    return filtersToWhereClause(this.state.filters.get());
  }

  // =========================================
  // Sort Actions
  // =========================================

  /**
   * Set sort columns directly
   */
  setSort(columns: SortColumn[]): void {
    this.throwIfDestroyed('setSort');
    this.captureForUndo();
    this.state.sortColumns.set(columns);
  }

  /**
   * Toggle sort for a single column (cycles: none → asc → desc → none)
   *
   * Replaces any existing sort with the new column.
   */
  toggleSort(column: string): void {
    this.throwIfDestroyed('toggleSort');
    this.captureForUndo();
    const current = this.state.sortColumns.get();
    const existing = current.find((s) => s.column === column);

    if (!existing) {
      // Not sorted → ascending
      this.state.sortColumns.set([{ column, direction: 'asc' }]);
    } else if (existing.direction === 'asc') {
      // Ascending → descending
      this.state.sortColumns.set([{ column, direction: 'desc' }]);
    } else {
      // Descending → no sort
      this.state.sortColumns.set([]);
    }
  }

  /**
   * Add column to multi-sort (Cmd/Ctrl+click on a sort button, Shift+Enter on a header)
   *
   * If column is already in sort, toggles its direction or removes it.
   */
  addToSort(column: string): void {
    this.throwIfDestroyed('addToSort');
    this.captureForUndo();
    const current = this.state.sortColumns.get();
    const existingIndex = current.findIndex((s) => s.column === column);

    if (existingIndex === -1) {
      // Add new sort column
      this.state.sortColumns.set([...current, { column, direction: 'asc' }]);
    } else {
      const updated = [...current];
      // existingIndex >= 0 from findIndex, so updated[existingIndex] is defined.
      const existing = updated[existingIndex]!;
      if (existing.direction === 'asc') {
        // Toggle to descending
        updated[existingIndex] = { column, direction: 'desc' };
      } else {
        // Remove from sort
        updated.splice(existingIndex, 1);
      }
      this.state.sortColumns.set(updated);
    }
  }

  /**
   * Clear all sorting
   */
  clearSort(): void {
    this.throwIfDestroyed('clearSort');
    this.captureForUndo();
    this.state.sortColumns.set([]);
  }

  // =========================================
  // Column Visibility Actions
  // =========================================

  /**
   * Hide a column, recording its neighbors for intelligent restore
   */
  hideColumn(column: string): void {
    this.throwIfDestroyed('hideColumn');
    this.hideAll([column]);
  }

  /**
   * Hide several columns at once: one update of the table and one undo entry,
   * where a loop over {@link hideColumn} draws the table for each. They are
   * hidden in the order given, and one column stays visible: when `columns`
   * names all of those shown, the last of them. A name that is not a visible
   * column's is skipped.
   *
   * @example
   * ```ts
   * const keep = new Set(['id', 'name', 'price']);
   * const rest = table.state.visibleColumns.get().filter((name) => !keep.has(name));
   * table.actions.hideColumns(rest);
   * ```
   */
  hideColumns(columns: readonly string[]): void {
    this.throwIfDestroyed('hideColumns');
    this.hideAll(columns);
  }

  private hideAll(columns: readonly string[]): void {
    const visible = [...this.state.visibleColumns.get()];
    const hidden = new Map(this.state.hiddenColumnInfo.get());
    const shown = new Set(visible);
    for (const column of columns) {
      // Don't allow hiding the last visible column
      if (visible.length <= 1) break;
      if (!shown.delete(column)) continue;
      const at = visible.indexOf(column);
      // Record neighbor info before hiding
      hidden.set(column, {
        column,
        leftNeighbor: visible[at - 1] ?? null,
        rightNeighbor: visible[at + 1] ?? null,
      });
      visible.splice(at, 1);
    }
    if (visible.length === this.state.visibleColumns.get().length) return;

    this.captureForUndo();
    this.state.hiddenColumnInfo.set(hidden);
    this.state.visibleColumns.set(visible);
  }

  /**
   * Show a hidden column using neighbor-aware restore logic
   */
  showColumn(column: string): void {
    this.throwIfDestroyed('showColumn');
    this.showAll([column]);
  }

  /**
   * Show several hidden columns at once: one update of the table and one undo
   * entry. Each goes back where it was, as with {@link showColumn}, whatever
   * the order of `columns`. A name that is not a hidden column's is skipped.
   */
  showColumns(columns: readonly string[]): void {
    this.throwIfDestroyed('showColumns');
    this.showAll(columns);
  }

  private showAll(columns: readonly string[]): void {
    let visible = this.state.visibleColumns.get();
    let order = this.state.columnOrder.get();
    const hidden = new Map(this.state.hiddenColumnInfo.get());
    const pinned = this.state.pinnedColumns.get();

    const asked = new Set(columns);
    for (const column of visible) asked.delete(column);
    const known = new Set(order);
    // The last hidden first: its neighbors are those it was hidden between.
    const places = new Map([...hidden.keys()].map((column, i) => [column, i]));
    const toShow = [...asked]
      .filter((column) => known.has(column))
      .sort((a, b) => (places.get(b) ?? -1) - (places.get(a) ?? -1));
    if (toShow.length === 0) return;

    this.captureForUndo();

    for (const column of toShow) {
      const at = this.restoreIndex(visible, order, column, hidden.get(column), pinned);
      visible = [...visible.slice(0, at), column, ...visible.slice(at)];
      order = alignOrderWithVisible(order, visible, column, pinned);
      hidden.delete(column);
    }

    batch(() => {
      this.state.visibleColumns.set(visible);
      this.state.columnOrder.set(order);
      if (hidden.size !== this.state.hiddenColumnInfo.get().size) {
        this.state.hiddenColumnInfo.set(hidden);
      }
    });
  }

  /** Where in `visible` to put the hidden `column`, `info` being what was recorded as it was hidden. */
  private restoreIndex(
    visible: string[],
    order: string[],
    column: string,
    info: HiddenColumnInfo | undefined,
    pinned: readonly string[],
  ): number {
    // Pinned columns lead the row, in pin order, and their sticky offsets are
    // summed on that assumption. The neighbours recorded at hide time know
    // nothing of a pin made since, so an unpinned column is kept after the
    // pinned block, and a pinned column goes back to its place in pin order
    // within it, whatever its neighbours were.
    const pinnedLead = leadingPinnedCount(visible, pinned);
    const rank = pinned.indexOf(column);
    if (rank >= 0) {
      let index = 0;
      while (index < pinnedLead && pinned.indexOf(visible[index]!) < rank) index++;
      return index;
    }
    const index = info
      ? this.computeRestoreIndex(visible, order, info)
      : this.computeOrderBasedIndex(visible, order, column);
    return Math.max(index, pinnedLead);
  }

  /**
   * Show all hidden columns, restoring them in columnOrder
   */
  showAllColumns(): void {
    this.throwIfDestroyed('showAllColumns');
    this.captureForUndo();
    const order = this.state.columnOrder.get();
    this.state.visibleColumns.set([...order]);
    this.state.hiddenColumnInfo.set(new Map());
  }

  /**
   * Compute restore index using columnOrder-based positioning (fallback)
   */
  private computeOrderBasedIndex(visible: string[], order: string[], column: string): number {
    const orderIndex = order.indexOf(column);
    let insertIndex = 0;
    for (let i = 0; i < orderIndex; i++) {
      // i < orderIndex < order.length, so order[i] is defined.
      if (visible.includes(order[i]!)) {
        insertIndex++;
      }
    }
    return insertIndex;
  }

  /**
   * Compute restore index using neighbor-aware logic
   */
  private computeRestoreIndex(visible: string[], order: string[], info: HiddenColumnInfo): number {
    const { leftNeighbor, rightNeighbor } = info;
    const leftIdx = leftNeighbor !== null ? visible.indexOf(leftNeighbor) : -1;
    const rightIdx = rightNeighbor !== null ? visible.indexOf(rightNeighbor) : -1;
    const leftVisible = leftIdx !== -1;
    const rightVisible = rightIdx !== -1;

    if (leftVisible && rightVisible) {
      // Both neighbors visible
      if (rightIdx === leftIdx + 1) {
        // Still adjacent — insert between them
        return rightIdx;
      }
      // Not adjacent — pick neighbor closest in columnOrder
      const colOrderIdx = order.indexOf(info.column);
      const leftOrderIdx = order.indexOf(leftNeighbor!);
      const rightOrderIdx = order.indexOf(rightNeighbor!);
      const leftDist = Math.abs(colOrderIdx - leftOrderIdx);
      const rightDist = Math.abs(colOrderIdx - rightOrderIdx);
      if (leftDist <= rightDist) {
        return leftIdx + 1; // Insert after left neighbor
      } else {
        return rightIdx; // Insert before right neighbor
      }
    }

    if (leftVisible) {
      return leftIdx + 1; // Insert after left neighbor
    }

    if (rightVisible) {
      return rightIdx; // Insert before right neighbor
    }

    // Both neighbors hidden — walk outward from columnOrder position
    const colOrderIdx = order.indexOf(info.column);
    for (let dist = 1; dist < order.length; dist++) {
      // Check right
      if (colOrderIdx + dist < order.length) {
        const candidate = order[colOrderIdx + dist]!;
        const candidateIdx = visible.indexOf(candidate);
        if (candidateIdx !== -1) {
          return candidateIdx; // Insert before this visible column
        }
      }
      // Check left
      if (colOrderIdx - dist >= 0) {
        const candidate = order[colOrderIdx - dist]!;
        const candidateIdx = visible.indexOf(candidate);
        if (candidateIdx !== -1) {
          return candidateIdx + 1; // Insert after this visible column
        }
      }
    }

    // Ultimate fallback: append at end
    return visible.length;
  }

  /**
   * Set the column order
   *
   * Also reorders visible columns to match the new order, in the same
   * update. Preserves hidden columns in columnOrder at their relative
   * positions. Pinned columns stay first, in the order given: an order that
   * puts one after an unpinned column has it moved to the pinned block, and
   * `pinnedColumns` takes the block's new order, so a pinned column hidden
   * and shown again goes back to its place in it. A name given twice counts
   * once, at its first place: the table has one header and one place for
   * it. A name the table does not have is ignored: an order saved earlier may
   * name a column the data has since lost.
   */
  setColumnOrder(columns: string[]): void {
    this.throwIfDestroyed('setColumnOrder');
    this.captureForUndo();
    const pinned = this.state.pinnedColumns.get();
    const order = this.state.columnOrder.get();
    // The header row leaves out a name the table does not have, and the rows
    // do not: once shown, it would move the cells after it off their headers.
    const known = new Set(order);
    const given = [...new Set(columns)].filter((c) => known.has(c));
    // Hidden columns go back at their relative positions.
    const newOrder = pinnedColumnsFirst(mergeMissingColumns(given, order), pinned);
    const pinnedSet = new Set(pinned);
    const newPinned = [
      ...newOrder.filter((c) => pinnedSet.has(c)),
      ...pinned.filter((c) => !newOrder.includes(c)),
    ];

    // Reorder visible columns to match
    const visible = new Set(this.state.visibleColumns.get());
    batch(() => {
      // Pinned first, as toggleColumnPin does: its subscribers read the
      // header positions before the new order re-renders them.
      if (newPinned.some((c, i) => c !== pinned[i])) this.state.pinnedColumns.set(newPinned);
      this.state.columnOrder.set(newOrder);
      this.state.visibleColumns.set(newOrder.filter((c) => visible.has(c)));
    });
  }

  /**
   * Toggle column pin status
   *
   * When pinning, moves the column to the end of the pinned group (leftmost columns).
   * When unpinning, moves the column to the first unpinned position.
   * Also updates columnOrder and visibleColumns to reflect the new position.
   */
  toggleColumnPin(column: string): void {
    this.throwIfDestroyed('toggleColumnPin');
    const pinned = this.state.pinnedColumns.get();
    const order = this.state.columnOrder.get();
    const isPinned = pinned.includes(column);

    // A name the table does not have would otherwise be pinned and spliced
    // into `columnOrder` as a phantom column, shifting the `aria-colindex` of
    // every column after it. One that is pinned all the same (a stale entry)
    // is only unpinned.
    if (!order.includes(column)) {
      if (!isPinned) return;
      this.captureForUndo();
      this.state.pinnedColumns.set(pinned.filter((c) => c !== column));
      return;
    }

    this.captureForUndo();

    // Suppress undo capture for the internal setColumnOrder call. Batched so
    // subscribers see the pinned set and the order that goes with it
    // together: notified one write at a time, the `pinnedColumns`
    // subscribers ran while the newly pinned column still sat outside the
    // pinned block.
    this.withoutUndoCapture(() =>
      batch(() => {
        if (isPinned) {
          // Unpinning: remove from pinned, move to first unpinned position
          const newPinned = pinned.filter((c) => c !== column);
          this.state.pinnedColumns.set(newPinned);

          // Reorder: place column immediately after the remaining pinned columns
          const newOrder = order.filter((c) => c !== column);
          const insertIndex = newPinned.length; // right after the last pinned column
          newOrder.splice(insertIndex, 0, column);
          this.setColumnOrder(newOrder);
        } else {
          // Pinning: add to pinned, move to end of pinned group
          const newPinned = [...pinned, column];
          this.state.pinnedColumns.set(newPinned);

          // Reorder: place column after the previously-pinned columns (at end of pinned group)
          const newOrder = order.filter((c) => c !== column);
          const insertIndex = pinned.length; // after existing pinned columns
          newOrder.splice(insertIndex, 0, column);
          this.setColumnOrder(newOrder);
        }
      }),
    );
  }

  /**
   * Set column width
   */
  setColumnWidth(column: string, width: number): void {
    this.throwIfDestroyed('setColumnWidth');
    const widths = new Map(this.state.columnWidths.get());
    widths.set(column, width);
    this.state.columnWidths.set(widths);
  }

  /**
   * Reset column width to default
   */
  resetColumnWidth(column: string): void {
    this.throwIfDestroyed('resetColumnWidth');
    this.captureForUndo();
    const widths = new Map(this.state.columnWidths.get());
    widths.delete(column);
    this.state.columnWidths.set(widths);
  }

  /**
   * Set or clear an app-controlled tooltip rendered as a styled popover on
   * the column-header name span.
   *
   * `content` may be:
   * - A `ColumnHeaderTooltipContent` object with optional `title`,
   *   `description`, and `items[]` (label/value rows; value can be a string
   *   or a string array for chip-style enums).
   * - A plain string, treated as a description-only shorthand
   *   (`{ description: string }`).
   * - `null` (or any input that normalizes to empty) to clear the override.
   *
   * Every text field is rendered via `.textContent` — HTML is NOT supported
   * by design, eliminating the XSS surface. Malformed items (missing label,
   * non-string non-array value) are silently dropped.
   *
   * Does not participate in undo/redo (app-authored metadata, same as
   * `setColumnWidth`). Persists in the session snapshot alongside
   * `columnWidths`. Setting an unknown column name is silently accepted;
   * the override takes visible effect once a header for that column renders.
   *
   * @example
   * ```ts
   * // Plain string shorthand — renders as description-only.
   * table.actions.setColumnHeaderTooltip('age', 'Age in completed years');
   *
   * // Structured content with title, description, and items.
   * table.actions.setColumnHeaderTooltip('payment_type', {
   *   title: 'Payment method',
   *   description: 'How the rider paid for the trip.',
   *   items: [
   *     { label: 'Allowed values', value: ['Credit card', 'Cash', 'No charge'] },
   *     { label: 'Source', value: 'TLC schema v1.0' },
   *   ],
   * });
   *
   * // Clear.
   * table.actions.setColumnHeaderTooltip('age', null);
   * ```
   */
  setColumnHeaderTooltip(
    column: string,
    content: string | ColumnHeaderTooltipContent | null,
  ): void {
    this.throwIfDestroyed('setColumnHeaderTooltip');
    const next = normalizeColumnHeaderTooltip(content);
    const map = this.state.columnHeaderTooltips.get();
    const current = map.get(column) ?? null;
    if (tooltipContentEquals(current, next)) return;
    const newMap = new Map(map);
    if (next === null) newMap.delete(column);
    else newMap.set(column, next);
    this.state.columnHeaderTooltips.set(newMap);
  }

  /**
   * Get the app-controlled tooltip content for a column header, or `null`
   * if unset. Always returns the normalized object form, even when the
   * setter was called with the string shorthand.
   */
  getColumnHeaderTooltip(column: string): ColumnHeaderTooltipContent | null {
    return this.state.columnHeaderTooltips.get().get(column) ?? null;
  }

  // =========================================
  // Derived Column Helpers
  // =========================================

  /**
   * Remove all state references to the given column names, their header
   * tooltips included: a later column of the same name would show them.
   * Used when derived columns fail to restore or are reset.
   * Caller must handle derivedColumns signal and schema separately, and
   * update the schema first: a name a column of the schema has keeps its
   * references, which are that column's. A derived `total` restored beside
   * a base `total` is dropped, and the base column keeps its place.
   */
  private stripDerivedColumnRefs(gone: Set<string>): void {
    const columns = new Set(this.state.schema.get().map((c) => c.name));
    const names = new Set([...gone].filter((name) => !columns.has(name)));
    if (names.size === 0) return;
    batch(() => {
      this.state.filters.set(this.state.filters.get().filter((f) => !names.has(f.column)));
      this.state.sortColumns.set(this.state.sortColumns.get().filter((s) => !names.has(s.column)));
      this.state.visibleColumns.set(this.state.visibleColumns.get().filter((c) => !names.has(c)));
      this.state.columnOrder.set(this.state.columnOrder.get().filter((c) => !names.has(c)));
      this.state.pinnedColumns.set(this.state.pinnedColumns.get().filter((c) => !names.has(c)));
      const widths = new Map(this.state.columnWidths.get());
      const hidden = new Map(this.state.hiddenColumnInfo.get());
      for (const name of names) {
        widths.delete(name);
        hidden.delete(name);
      }
      // Nullify neighbor refs pointing to removed columns
      for (const [key, info] of hidden) {
        if (names.has(info.leftNeighbor ?? '') || names.has(info.rightNeighbor ?? '')) {
          hidden.set(key, {
            ...info,
            leftNeighbor: names.has(info.leftNeighbor ?? '') ? null : info.leftNeighbor,
            rightNeighbor: names.has(info.rightNeighbor ?? '') ? null : info.rightNeighbor,
          });
        }
      }
      this.state.columnWidths.set(widths);
      this.state.hiddenColumnInfo.set(hidden);
      const tooltips = new Map(this.state.columnHeaderTooltips.get());
      let tooltipRemoved = false;
      for (const name of names) tooltipRemoved = tooltips.delete(name) || tooltipRemoved;
      if (tooltipRemoved) this.state.columnHeaderTooltips.set(tooltips);
    });
  }

  // =========================================
  // Derived Column Actions
  // =========================================

  /** Lazily create the DerivedColumnManager */
  private ensureDerivedManager(): DerivedColumnManager {
    if (!this.derivedManager) {
      const baseTableName = this.state.baseTableName.get();
      if (!baseTableName) {
        throw new ConfigurationError('Cannot create derived columns before data is loaded', {
          code: 'BRIDGE_NOT_READY',
        });
      }
      this.derivedManager = new DerivedColumnManager(this.bridge, baseTableName, () =>
        this.state.totalRows.get(),
      );
    }
    return this.derivedManager;
  }

  /**
   * The relation to read a range of `__rowid__` from, `state.tableName`'s
   * rows and columns (see `DerivedColumnManager.getRowRangeTableName`).
   *
   * @internal
   */
  rowRangeTable(): string | null {
    const tableName = this.state.tableName.get();
    const manager = this.derivedManager;
    return manager?.getEffectiveTableName() === tableName
      ? manager!.getRowRangeTableName()
      : tableName;
  }

  /**
   * Reconcile DuckDB VIEW state after undo/redo changes derived columns:
   * rebuild it for the snapshot's, over the stored values of the vector
   * columns that stay, or leave the table in base-table mode. Resolves with
   * the names of the snapshot's derived columns that could not be rebuilt,
   * each with why (see `DerivedColumnManager.restoreColumns`): the caller
   * drops their filters, sort and layout, and reports them.
   */
  private async reconcileDerivedColumns(
    snapshot: StateSnapshot,
    epoch: number,
  ): Promise<Map<string, DerivedColumnError>> {
    const skipped = new Map<string, DerivedColumnError>();
    let restoredSchemas: ColumnSchema[] = [];
    if (snapshot.derivedColumns.length > 0) {
      // Beside the base table's columns
      const baseSchema = this.state.schema.get().filter((c) => !c.isDerived);
      restoredSchemas = await this.ensureDerivedManager().rebuildColumns(
        snapshot.derivedColumns,
        baseSchema.map((c) => c.name),
        (def, error) => skipped.set(def.name, error),
      );
    } else if (this.derivedManager) {
      await this.derivedManager.destroy();
      this.derivedManager = null;
    }
    const restoredNames = new Set(restoredSchemas.map((s) => s.name));
    // New data asked for meanwhile: the load sets the state.
    if (epoch !== this.loadEpoch) return skipped;

    // What a listener changes in reaction is part of the step, with no undo
    // entry of its own, which would leave nothing to redo.
    this.withoutUndoCapture(() => {
      // Update schema: old derived entries out, restored ones in
      this.state.schema.set([
        ...this.state.schema.get().filter((c) => !c.isDerived),
        ...restoredSchemas,
      ]);

      // Update derivedColumns signal (filtered to only successfully restored)
      this.state.derivedColumns.set(
        snapshot.derivedColumns.filter((d) => restoredNames.has(d.name)),
      );

      // Bulk reconciliation (undo/redo/session restore): emit a single event
      // with no columnName since multiple columns may have changed at once.
      this.emitDerivedChange('updated');
    });
    return skipped;
  }

  /**
   * Which of the filters `candidates` returns fail every query of the table
   * as its derived columns are now (see `findBrokenFilters`). Called inside
   * {@link changeRelation}, before the change is written to the state, while
   * the reads wait. None where new data was asked for since `epoch`.
   */
  private async brokenFilters(
    epoch: number,
    candidates: () => readonly Filter[],
  ): Promise<BrokenFilters> {
    const baseTable = this.state.baseTableName.get();
    if (!baseTable || this.destroyed || epoch !== this.loadEpoch) return new Map();
    const relation = this.derivedManager?.getEffectiveTableName() ?? baseTable;
    return findBrokenFilters(this.bridge, relation, candidates);
  }

  /**
   * {@link brokenFilters} of the raw SQL filters alone, which name what
   * columns they like: after a change of the derived columns, the other
   * filters are kept, renamed or dropped by their column.
   */
  private brokenRawSQL(epoch: number, filters: () => readonly Filter[]): Promise<BrokenFilters> {
    return this.brokenFilters(epoch, () => filters().filter(({ type }) => type === 'raw-sql'));
  }

  /**
   * Run `change`, a change of one derived column, then find the raw SQL
   * filters that cannot run after it.
   */
  private changeColumn<T>(
    change: () => Promise<T>,
    epoch: number,
  ): Promise<{ result: T; broken: BrokenFilters }> {
    return this.changeRelation(async () => ({
      result: await change(),
      broken: await this.brokenRawSQL(epoch, () => this.state.filters.get()),
    }));
  }

  /** Take the `broken` filters out of the state, with no undo entry, and return them. */
  private dropBroken(broken: BrokenFilters): DroppedFilter[] {
    const { kept, dropped } = withoutBroken(this.state.filters.get(), broken);
    if (dropped.length > 0) this.state.filters.set([...kept]);
    return dropped;
  }

  /** Report the filters dropped, in one warning, once the state is without them. */
  private reportDroppedFilters(dropped: DroppedFilter[]): void {
    if (dropped.length === 0) return;
    this.onRestoreIssueCallback?.({ code: 'FILTERS_DROPPED', details: { filters: dropped } });
  }

  /**
   * {@link reportDroppedFilters}, and {@link setOnFilterRemove}'s callback for
   * their columns, where nothing else calls it.
   */
  private tellDroppedFilters(dropped: DroppedFilter[]): void {
    this.withoutUndoCapture(() =>
      this.notifyRemovedFilters(
        dropped.map(({ filter }) => filter),
        this.state.filters.get(),
      ),
    );
    this.reportDroppedFilters(dropped);
  }

  /** Report the derived columns a restore, an undo or a redo did not bring back, by name. */
  private reportSkippedColumns(skipped: ReadonlyMap<string, DerivedColumnError>): void {
    for (const [column, { message, code }] of skipped) {
      this.onRestoreIssueCallback?.({
        code: 'DERIVED_COLUMN_NOT_RESTORED',
        details: { column, reason: message, code },
      });
    }
  }

  /**
   * Push the state a derived-column change is about to update, once its
   * DuckDB work has succeeded. Captured then rather than when the change was
   * asked for: an edit made meanwhile, such as a filter added while a vector
   * add ran, has an undo entry of its own, and undoing the change keeps it.
   */
  private pushDerivedUndo(): void {
    if (this.undoManager && !this.suppressUndoCapture) {
      this.undoManager.push(captureSnapshot(this.state));
    }
  }

  /**
   * Add a derived column (expression or vector), last in the column order.
   * Validates name uniqueness, creates VIEW, updates state.
   *
   * Names are compared as DuckDB compares them, ignoring the case of ASCII
   * letters: `LABEL` beside a column `label` gets `already exists`, since
   * DuckDB would read `label`'s values for it. `__rowid__` is reserved, in
   * any case.
   *
   * An expression must give one value for each row. One that returns
   * several rows for a row, or none, such as `unnest(tags)`, is refused, and
   * so is an aggregate without a window, such as `sum(price)` (write
   * `sum(price) OVER ()`): each with a message that says what to write
   * instead. A failed add changes nothing.
   *
   * Runs in its turn: derived-column changes, undo, redo, reset and loads run
   * one at a time, in call order, and an add is validated against the columns
   * the changes ahead of it leave. A second add of one name gets `already
   * exists` once the first lands. Resolves `{ success: false }` when new
   * data is loaded before the add has landed.
   */
  async addDerivedColumn(def: DerivedColumnDef): Promise<{ success: boolean; error?: string }> {
    if (this.destroyed) return { success: false, error: 'DataTable is destroyed' };
    const epoch = this.loadEpoch;
    return this.inTurn(() => this.addDerivedColumnInTurn(def, epoch));
  }

  /**
   * The turn of {@link addDerivedColumn}, and the add of
   * {@link addNestedFieldColumn}, which places the column after its source.
   */
  private async addDerivedColumnInTurn(
    def: DerivedColumnDef,
    epoch: number,
    placement?: DerivedColumnPlacement,
  ): Promise<{ success: boolean; error?: string }> {
    if (this.destroyed) {
      return { success: false, error: 'DataTable is destroyed' };
    }
    if (epoch !== this.loadEpoch) return { success: false, error: SUPERSEDED };
    // Validate name uniqueness against all columns
    const nameError = newColumnNameError(
      def.name,
      this.state.schema.get().map((c) => c.name),
    );
    if (nameError) return { success: false, error: nameError };

    if (!def.name.trim()) {
      return { success: false, error: 'Column name cannot be empty' };
    }

    try {
      const manager = this.ensureDerivedManager();
      if (def.kind === 'vector') void this.markSessionData();
      // An add builds a vector column's helper table under a name of its
      // own, and leaves the relation in force alone until one CREATE OR
      // REPLACE VIEW puts one with every column it had in its place: reads
      // of it go on meanwhile.
      const info = await this.changeRelation(() => manager.addColumn(def), {
        staysReadable: true,
      });

      // Drop the result if the table was destroyed or given new data during
      // the await — do not touch state and do not push to the undo stack.
      if (this.destroyed) {
        return { success: false, error: 'DataTable is destroyed' };
      }
      if (epoch !== this.loadEpoch) return { success: false, error: SUPERSEDED };

      // Push to undo stack AFTER DuckDB success, BEFORE state mutation: the
      // one entry for the whole add, whose undo takes the column out of the
      // order and the visible columns too.
      this.pushDerivedUndo();

      // Placed by the order as it is now, after the await: a column hidden,
      // moved or pinned meanwhile counts.
      const order = this.state.columnOrder.get();
      const visible = this.state.visibleColumns.get();
      const placed = placement
        ? placeAfterSource(
            def.name,
            placement.after,
            order,
            visible,
            this.state.pinnedColumns.get(),
            this.derivedReaders(placement.after),
          )
        : { columnOrder: [...order, def.name], visibleColumns: [...visible, def.name] };

      batch(() => {
        // Switch tableName to the VIEW
        this.state.tableName.set(manager.getEffectiveTableName());

        // Add to derivedColumns list
        this.state.derivedColumns.set([...this.state.derivedColumns.get(), def]);

        // Add to schema
        const newSchemaEntry: ColumnSchema = {
          name: def.name,
          type: info.detectedType,
          nullable: true,
          originalType: info.detectedOriginalType,
          isDerived: true,
          expression: def.kind === 'expression' ? def.expression : undefined,
        };
        this.state.schema.set([...this.state.schema.get(), newSchemaEntry]);

        // Add to column visibility/order arrays
        this.state.visibleColumns.set(placed.visibleColumns);
        this.state.columnOrder.set(placed.columnOrder);
      });

      this.emitDerivedChange('added', def.name);

      return { success: true };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Whether a column is a derived expression column that reads `source`
   * (see {@link leadingColumnKey}): the run of such columns right after a
   * source is where {@link placeAfterSource} keeps its extracts together.
   */
  private derivedReaders(source: string): (column: string) => boolean {
    const key = columnNameKey(source);
    const expressions = new Map<string, string>();
    for (const d of this.state.derivedColumns.get()) {
      if (d.kind === 'expression') expressions.set(d.name, d.expression);
    }
    return (column) => {
      const expression = expressions.get(column);
      return expression !== undefined && leadingColumnKey(expression) === key;
    };
  }

  /**
   * Add a column that reads one part of a nested or JSON column: a struct's
   * field, a list's or array's element, a map's value, a union's member, a
   * key or index inside a JSON document; or how long a list is, how many
   * entries a map has, which member a union holds. It is a derived
   * expression column, with the histogram, stats and filters any column of
   * its type gets.
   *
   * `path` is read against the column's DuckDB type
   * (`ColumnSchema.originalType`), a step at a time:
   *
   * - STRUCT: a field's name, or its 1-based position (the only way to an
   *   unnamed field).
   * - LIST, ARRAY: an element's 1-based position, as in SQL (`tags[1]`).
   * - MAP: a key, as text or as a number.
   * - UNION: a member's tag.
   * - JSON, VARIANT: every step from there on, an object's key (a string) or
   *   an array's 0-based index (a number), as in JSONPath.
   *
   * The column goes right after its source, past the derived columns right
   * after the source that read it, so that extracts stay in the order they
   * were made: `point, point_x, point_y`. A pinned source's column goes
   * right after the pinned columns, unpinned. One undo entry: undo removes
   * the column, redo puts it back where it was.
   *
   * Runs in its turn, as {@link addDerivedColumn} does, and resolves as it
   * does, `{ success: false, error }`, for a column that is not in the
   * schema or neither nested nor JSON, a path that does not fit the type, an
   * option it does not know, a name that is taken (ignoring letter case),
   * an expression DuckDB refuses, a destroyed table, or new data loaded
   * before the column has landed.
   *
   * @param column - The nested or JSON column's name.
   * @param path - The steps from the column to the part to read. Empty for
   *   the column itself: its length or tag (`extract`), or a JSON column's
   *   value read as `jsonLeaf` says.
   * @returns `{ success: true, name }`, with the new column's name.
   *
   * @example
   * // point: STRUCT(x DOUBLE, y DOUBLE, tier VARCHAR)
   * await table.actions.addNestedFieldColumn('point', ['x']);
   * // { success: true, name: 'point_x' }, a DOUBLE column right after point
   *
   * @example
   * // people: STRUCT(name VARCHAR, langs VARCHAR[])[]: the first person's
   * // second language
   * await table.actions.addNestedFieldColumn('people', [1, 'langs', 2]);
   * // { success: true, name: 'people_1_langs_2' }
   *
   * @example
   * // doc: JSON. A key with a dot in it, then an array index.
   * const result = await table.actions.addNestedFieldColumn('doc', ['a.b', 0]);
   * if (!result.success) console.warn(result.error);
   */
  async addNestedFieldColumn(
    column: string,
    path: readonly (string | number)[],
    options: NestedFieldColumnOptions = {},
  ): Promise<{ success: boolean; name?: string; error?: string }> {
    if (this.destroyed) return { success: false, error: 'DataTable is destroyed' };
    const epoch = this.loadEpoch;
    return this.inTurn(() => this.addNestedFieldColumnInTurn(column, path, options, epoch));
  }

  /** The turn of {@link addNestedFieldColumn}. */
  private async addNestedFieldColumnInTurn(
    column: string,
    path: readonly (string | number)[],
    options: NestedFieldColumnOptions,
    epoch: number,
  ): Promise<{ success: boolean; name?: string; error?: string }> {
    if (this.destroyed) return { success: false, error: 'DataTable is destroyed' };
    if (epoch !== this.loadEpoch) return { success: false, error: SUPERSEDED };
    const { name, extract, jsonLeaf } = options;
    if (name !== undefined && typeof name !== 'string') {
      return { success: false, error: 'The column name must be a string' };
    }
    if (extract !== undefined && !EXTRACT_KINDS.includes(extract)) {
      return {
        success: false,
        error: `extract must be 'value', 'length' or 'tag', not "${String(extract)}"`,
      };
    }
    if (jsonLeaf !== undefined && !JSON_LEAF_KINDS.includes(jsonLeaf)) {
      return {
        success: false,
        error: `jsonLeaf must be 'string', 'number', 'boolean' or 'json', not "${String(jsonLeaf)}"`,
      };
    }
    const entry = this.state.schema.get().find((c) => c.name === column);
    if (!entry) return { success: false, error: `Column "${column}" not found` };
    const node = typeNodeOf(entry);
    if (node.kind !== 'json' && entry.type !== 'nested' && dataTypeOf(node) !== 'nested') {
      return {
        success: false,
        error: `Column "${column}" is neither nested nor JSON: it has no parts to extract`,
      };
    }

    // Loaded here, not with this module: it stays out of the chunk every
    // table loads.
    const extractExpression = await import('../nested/extractExpression').catch((err: unknown) =>
      err instanceof Error ? err : new Error(String(err)),
    );
    if (extractExpression instanceof Error) {
      return { success: false, error: extractExpression.message };
    }
    const built = extractExpression.nestedFieldExpression(
      { name: entry.name, originalType: entry.originalType ?? '' },
      path,
      { extract, jsonLeaf },
    );
    if (!built.ok) return { success: false, error: built.error.message };

    const columnName =
      name ??
      extractExpression.uniqueColumnName(
        built.name,
        this.state.schema.get().map((c) => c.name),
      );
    const added = await this.addDerivedColumnInTurn(
      { kind: 'expression', name: columnName, expression: built.expression },
      epoch,
      { after: entry.name },
    );
    return added.success ? { success: true, name: columnName } : added;
  }

  /**
   * Update a derived column's expression, name, or values.
   * Handles rename (updates all state references) and type change (removes stale filters).
   *
   * A new name is checked as {@link addDerivedColumn} checks one, against
   * the other columns: a rename that only changes the case of the column's
   * own name (`total` to `Total`) is allowed. A new expression is checked as
   * it checks one too. A failed update changes nothing.
   *
   * The filters on the column are dropped when its DuckDB type changes
   * (`ColumnSchema.originalType`), since DuckDB casts their values to it: a
   * VARCHAR made JSON would read a filter's `'active'` as malformed JSON.
   * An integer of another width, or a DECIMAL of another precision or scale,
   * keeps them: DuckDB compares numbers with those by value. The columns that
   * read the column get their new types too, and the filters on them are
   * dropped by the same rule.
   *
   * A raw SQL filter that no longer runs, such as one that names the column
   * by its old name, is dropped too, in the same undo entry, with a `warning`
   * event coded `FILTERS_DROPPED`.
   *
   * Runs in its turn, as {@link addDerivedColumn} does: a rename to a name an
   * add ahead of it takes gets `already exists`.
   */
  async updateDerivedColumn(
    oldName: string,
    def: DerivedColumnDef,
  ): Promise<{ success: boolean; error?: string }> {
    if (this.destroyed) return { success: false, error: 'DataTable is destroyed' };
    const epoch = this.loadEpoch;
    return this.inTurn(() => this.updateDerivedColumnInTurn(oldName, def, epoch));
  }

  /** The turn of {@link updateDerivedColumn}. */
  private async updateDerivedColumnInTurn(
    oldName: string,
    def: DerivedColumnDef,
    epoch: number,
  ): Promise<{ success: boolean; error?: string }> {
    if (this.destroyed) {
      return { success: false, error: 'DataTable is destroyed' };
    }
    if (epoch !== this.loadEpoch) return { success: false, error: SUPERSEDED };
    // Validate target is derived
    const currentSchema = this.state.schema.get();
    const oldEntry = currentSchema.find((c) => c.name === oldName);
    if (!oldEntry?.isDerived) {
      return { success: false, error: `Column "${oldName}" is not a derived column` };
    }

    // If renaming, validate new name uniqueness (excluding self)
    const isRename = oldName !== def.name;
    if (isRename) {
      const nameError = newColumnNameError(
        def.name,
        currentSchema.filter((c) => c.name !== oldName).map((c) => c.name),
      );
      if (nameError) return { success: false, error: nameError };
    }

    if (!def.name.trim()) {
      return { success: false, error: 'Column name cannot be empty' };
    }

    try {
      const manager = this.ensureDerivedManager();
      if (def.kind === 'vector') void this.markSessionData();
      const { result: info, broken } = await this.changeColumn(
        () => manager.updateColumn(oldName, def),
        epoch,
      );

      // Drop the result if the table was destroyed or given new data during
      // the await.
      if (this.destroyed) {
        return { success: false, error: 'DataTable is destroyed' };
      }
      if (epoch !== this.loadEpoch) return { success: false, error: SUPERSEDED };

      // Push to undo stack AFTER DuckDB success, BEFORE state mutation
      this.pushDerivedUndo();

      const newSchemaEntry: ColumnSchema = {
        name: def.name,
        type: info.detectedType,
        nullable: true,
        originalType: info.detectedOriginalType,
        isDerived: true,
        expression: def.kind === 'expression' ? def.expression : undefined,
      };
      const readers = retypedReaders(currentSchema, oldName, manager.getColumns());
      const typeChanged = derivedTypeChanged(oldEntry, newSchemaEntry);
      let dropped: DroppedFilter[] = [];

      batch(() => {
        // Update derivedColumns list
        this.state.derivedColumns.set(
          this.state.derivedColumns.get().map((d) => (d.name === oldName ? def : d)),
        );

        // Update schema entries
        this.state.schema.set(
          currentSchema.map((c) => (c.name === oldName ? newSchemaEntry : (readers.get(c) ?? c))),
        );
        this.dropMisfitFilters(readers);

        if (isRename) {
          // Update all state references
          this.state.visibleColumns.set(
            this.state.visibleColumns.get().map((c) => (c === oldName ? def.name : c)),
          );
          this.state.columnOrder.set(
            this.state.columnOrder.get().map((c) => (c === oldName ? def.name : c)),
          );

          // columnWidths
          const widths = new Map(this.state.columnWidths.get());
          if (widths.has(oldName)) {
            widths.set(def.name, widths.get(oldName)!);
            widths.delete(oldName);
          }
          this.state.columnWidths.set(widths);

          // columnHeaderTooltips
          const tooltips = new Map(this.state.columnHeaderTooltips.get());
          if (tooltips.has(oldName)) {
            tooltips.set(def.name, tooltips.get(oldName)!);
            tooltips.delete(oldName);
            this.state.columnHeaderTooltips.set(tooltips);
          }

          // pinnedColumns
          this.state.pinnedColumns.set(
            this.state.pinnedColumns.get().map((c) => (c === oldName ? def.name : c)),
          );

          // hiddenColumnInfo — update entry and neighbor references
          const hiddenInfo = new Map(this.state.hiddenColumnInfo.get());
          if (hiddenInfo.has(oldName)) {
            const hInfo = hiddenInfo.get(oldName)!;
            hiddenInfo.delete(oldName);
            hiddenInfo.set(def.name, { ...hInfo, column: def.name });
          }
          for (const [key, hInfo] of hiddenInfo) {
            if (hInfo.leftNeighbor === oldName || hInfo.rightNeighbor === oldName) {
              hiddenInfo.set(key, {
                ...hInfo,
                leftNeighbor: hInfo.leftNeighbor === oldName ? def.name : hInfo.leftNeighbor,
                rightNeighbor: hInfo.rightNeighbor === oldName ? def.name : hInfo.rightNeighbor,
              });
            }
          }
          this.state.hiddenColumnInfo.set(hiddenInfo);

          // sortColumns
          this.state.sortColumns.set(
            this.state.sortColumns
              .get()
              .map((s) => (s.column === oldName ? { ...s, column: def.name } : s)),
          );

          // filters: rename or remove if type changed
          const filters = this.state.filters.get();
          if (typeChanged) {
            if (filters.some((f) => f.column === oldName)) {
              this.state.filters.set(filters.filter((f) => f.column !== oldName));
              this.onFilterRemoveCallback?.(oldName);
            }
          } else {
            // An annotated filter's key is no column's, and stays.
            this.state.filters.set(
              filters.map((f) =>
                f.type !== 'annotated' && f.column === oldName ? { ...f, column: def.name } : f,
              ),
            );
          }
        } else if (typeChanged) {
          // Same name but type changed — remove stale filters
          const filters = this.state.filters.get();
          if (filters.some((f) => f.column === def.name)) {
            this.state.filters.set(filters.filter((f) => f.column !== def.name));
            this.onFilterRemoveCallback?.(def.name);
          }
        }
        this.fitNumberFilters();
        dropped = this.dropBroken(broken);
      });

      this.emitDerivedChange('updated', def.name);
      this.tellDroppedFilters(dropped);

      return { success: true };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  /**
   * Replace a derived column at the same name with a new definition.
   *
   * Same-name-only — does not support renaming (use {@link updateDerivedColumn}
   * for that). Pre-flights every dependent column against the proposed new def
   * before touching DuckDB. On dependent incompatibility returns a structured
   * `DerivedColumnError` with `code: 'DEPENDENTS_INCOMPATIBLE'` whose
   * `details.dependentsAffected` names each dependent that would break and
   * `details.reasons` maps each dependent name to the DuckDB error. The
   * replacement is atomic: if any pre-flight check or the final VIEW recreate
   * fails, the column reverts to its prior definition.
   *
   * The new expression is checked as {@link addDerivedColumn} checks one,
   * and the filters on the column, and on the columns that read it, are
   * dropped as {@link updateDerivedColumn} drops them, when their DuckDB
   * types change. So are raw SQL filters that no longer run.
   *
   * @example
   * const result = await table.actions.replaceDerivedColumn('tip_pct', {
   *   kind: 'expression',
   *   name: 'tip_pct',
   *   expression: 'CAST(tip_amount AS VARCHAR)', // breaks numeric dependents
   * });
   * if (!result.success && result.error.code === 'DEPENDENTS_INCOMPATIBLE') {
   *   const { dependentsAffected, reasons } = result.error.details!;
   *   console.log('affected:', dependentsAffected, 'reasons:', reasons);
   * }
   */
  async replaceDerivedColumn(
    name: string,
    newDef: DerivedColumnDef,
  ): Promise<
    { success: true; info: DerivedColumnInfo } | { success: false; error: DerivedColumnError }
  > {
    if (this.destroyed) {
      return {
        success: false,
        error: new DerivedColumnError('DataTable is destroyed', { code: 'DESTROYED' }),
      };
    }
    const epoch = this.loadEpoch;
    return this.inTurn(() => this.replaceDerivedColumnInTurn(name, newDef, epoch));
  }

  /** The turn of {@link replaceDerivedColumn}. */
  private async replaceDerivedColumnInTurn(
    name: string,
    newDef: DerivedColumnDef,
    epoch: number,
  ): Promise<
    { success: true; info: DerivedColumnInfo } | { success: false; error: DerivedColumnError }
  > {
    if (this.destroyed) {
      return {
        success: false,
        error: new DerivedColumnError('DataTable is destroyed', { code: 'DESTROYED' }),
      };
    }
    if (epoch !== this.loadEpoch) return { success: false, error: supersededError(name) };
    const currentSchema = this.state.schema.get();
    const oldEntry = currentSchema.find((c) => c.name === name);
    if (!oldEntry?.isDerived) {
      return {
        success: false,
        error: new DerivedColumnError(`Column "${name}" is not a derived column`, {
          code: 'NOT_FOUND',
          details: { column: name },
        }),
      };
    }

    if (newDef.name !== name) {
      return {
        success: false,
        error: new DerivedColumnError(
          `replaceDerivedColumn does not support renaming: target "${name}" vs new "${newDef.name}". Use updateDerivedColumn instead.`,
          { code: 'EXPRESSION_INVALID', details: { target: name, newName: newDef.name } },
        ),
      };
    }

    let info: DerivedColumnInfo;
    let columns: DerivedColumnInfo[];
    let broken: BrokenFilters;
    try {
      const manager = this.ensureDerivedManager();
      if (newDef.kind === 'vector') void this.markSessionData();
      ({ result: info, broken } = await this.changeColumn(
        () => manager.replaceColumn(name, newDef),
        epoch,
      ));
      columns = manager.getColumns();
    } catch (err) {
      return { success: false, error: toDerivedColumnError(err) };
    }

    // Drop the result if the table was destroyed or given new data during
    // the await.
    if (this.destroyed) {
      return {
        success: false,
        error: new DerivedColumnError('DataTable is destroyed', { code: 'DESTROYED' }),
      };
    }
    if (epoch !== this.loadEpoch) return { success: false, error: supersededError(name) };

    // Push to undo stack AFTER DuckDB success, BEFORE state mutation.
    this.pushDerivedUndo();

    const newSchemaEntry: ColumnSchema = {
      name: newDef.name,
      type: info.detectedType,
      nullable: true,
      originalType: info.detectedOriginalType,
      isDerived: true,
      expression: newDef.kind === 'expression' ? newDef.expression : undefined,
    };
    const readers = retypedReaders(currentSchema, name, columns);
    const typeChanged = derivedTypeChanged(oldEntry, newSchemaEntry);
    let dropped: DroppedFilter[] = [];

    batch(() => {
      this.state.derivedColumns.set(
        this.state.derivedColumns.get().map((d) => (d.name === name ? newDef : d)),
      );

      this.state.schema.set(
        currentSchema.map((c) => (c.name === name ? newSchemaEntry : (readers.get(c) ?? c))),
      );
      this.dropMisfitFilters(readers);

      if (typeChanged) {
        const filters = this.state.filters.get();
        if (filters.some((f) => f.column === name)) {
          this.state.filters.set(filters.filter((f) => f.column !== name));
          this.onFilterRemoveCallback?.(name);
        }
      }
      this.fitNumberFilters();
      dropped = this.dropBroken(broken);
    });

    this.emitDerivedChange('replaced', name);
    this.tellDroppedFilters(dropped);

    return { success: true, info };
  }

  /**
   * Drop the filters on the columns that read an edited one and no longer
   * fit their new types, as an edit drops those on the edited column.
   * `readers` is {@link retypedReaders}' answer.
   */
  private dropMisfitFilters(readers: ReadonlyMap<ColumnSchema, ColumnSchema>): void {
    for (const [before, after] of readers) {
      if (!derivedTypeChanged(before, after)) continue;
      const filters = this.state.filters.get();
      if (!filters.some((f) => f.column === before.name)) continue;
      this.state.filters.set(filters.filter((f) => f.column !== before.name));
      this.onFilterRemoveCallback?.(before.name);
    }
  }

  /**
   * Make the kept filters fit the schema an edit of a derived column left: a
   * long id held as text is a number on a column whose range it is out of
   * now, where the text would fail every query.
   */
  private fitNumberFilters(): void {
    const filters = this.state.filters.get();
    const fitted = numbersThatFit(filters, this.state.schema.get());
    if (fitted !== filters) this.state.filters.set(fitted);
  }

  /**
   * Remove a derived column.
   * Cleans up filters, sorts, pins, then delegates to manager. Raw SQL
   * filters that no longer run without the column are dropped, in the same
   * undo entry, with a `warning` event coded `FILTERS_DROPPED`.
   *
   * Runs in its turn, as {@link addDerivedColumn} does. Rejects with
   * `NOT_FOUND` when new data is loaded before the removal has landed.
   */
  async removeDerivedColumn(name: string): Promise<void> {
    this.throwIfDestroyed('removeDerivedColumn');
    const epoch = this.loadEpoch;
    return this.inTurn(() => this.removeDerivedColumnInTurn(name, epoch));
  }

  /** The turn of {@link removeDerivedColumn}. */
  private async removeDerivedColumnInTurn(name: string, epoch: number): Promise<void> {
    this.throwIfDestroyed('removeDerivedColumn');
    if (epoch !== this.loadEpoch) throw supersededError(name);
    const currentSchema = this.state.schema.get();
    const entry = currentSchema.find((c) => c.name === name);
    if (!entry?.isDerived) {
      throw new DerivedColumnError(`Column "${name}" is not a derived column`, {
        code: 'NOT_FOUND',
        details: { column: name },
      });
    }

    const manager = this.ensureDerivedManager();
    const { broken } = await this.changeColumn(() => manager.removeColumn(name), epoch);
    this.throwIfDestroyed('removeDerivedColumn');
    if (epoch !== this.loadEpoch) throw supersededError(name);

    // Push to undo stack AFTER DuckDB success, BEFORE state mutation
    this.pushDerivedUndo();
    let dropped: DroppedFilter[] = [];

    batch(() => {
      // Remove from derivedColumns
      this.state.derivedColumns.set(this.state.derivedColumns.get().filter((d) => d.name !== name));

      // Remove from schema
      this.state.schema.set(currentSchema.filter((c) => c.name !== name));

      // Remove from visibleColumns
      this.state.visibleColumns.set(this.state.visibleColumns.get().filter((c) => c !== name));

      // Remove from columnOrder
      this.state.columnOrder.set(this.state.columnOrder.get().filter((c) => c !== name));

      // Remove from columnWidths
      const widths = new Map(this.state.columnWidths.get());
      widths.delete(name);
      this.state.columnWidths.set(widths);

      // Remove from columnHeaderTooltips
      const tooltips = new Map(this.state.columnHeaderTooltips.get());
      if (tooltips.delete(name)) {
        this.state.columnHeaderTooltips.set(tooltips);
      }

      // Remove from pinnedColumns
      this.state.pinnedColumns.set(this.state.pinnedColumns.get().filter((c) => c !== name));

      // Remove from hiddenColumnInfo
      const hiddenInfo = new Map(this.state.hiddenColumnInfo.get());
      hiddenInfo.delete(name);
      this.state.hiddenColumnInfo.set(hiddenInfo);

      // Remove filters for this column
      const filters = this.state.filters.get();
      if (filters.some((f) => f.column === name)) {
        this.state.filters.set(filters.filter((f) => f.column !== name));
        this.onFilterRemoveCallback?.(name);
      }
      dropped = this.dropBroken(broken);

      // Remove from sortColumns
      this.state.sortColumns.set(this.state.sortColumns.get().filter((s) => s.column !== name));

      // Switch tableName: revert to base if no more derived columns
      this.state.tableName.set(manager.getEffectiveTableName());
    });

    this.emitDerivedChange('removed', name);
    this.tellDroppedFilters(dropped);
  }

  /**
   * Return the values of a single column as an in-memory array, honoring the
   * current effective table (base or derived-column VIEW), the requested
   * scope, and optional pagination.
   *
   * Values are returned in stable `__rowid__` order for `scope: 'all'` and
   * `scope: 'filtered'`. For `scope: 'selected'` the values are returned in
   * positional order within the current filter/sort view (same semantics as
   * the export "selected rows" scope) — not strict selection insertion order.
   * Every call reads from DuckDB: no result is kept in the query cache.
   *
   * With an annotated filter in force ({@link StateActions.showAnnotatedRows}),
   * a `'filtered'` read keeps the rows the annotations in the store single
   * out, even in the moment before the view catches up with a change to
   * them. A `'selected'` read takes the rows at the selected positions in
   * the view as it shows them, which that catching up could change.
   *
   * Numeric columns materialize into the narrowest sensible typed array:
   * - DuckDB `BIGINT` / `UBIGINT` / `HUGEINT` / `UHUGEINT` → `BigInt64Array`
   * - other integer types → `Int32Array`
   * - `FLOAT` / `DOUBLE` / `DECIMAL` → `Float64Array`
   * - all other types → `unknown[]`
   *
   * If any returned row carries a `NULL` value, the function falls back to
   * `unknown[]` regardless of declared type so that `null` is preserved (the
   * typed-array packed form would coerce `null` to `0`, which is ambiguous).
   * It falls back the same way when an integer does not fit the typed array:
   * a `UINTEGER` past 2^31−1, or a `UBIGINT`, `HUGEINT` or `UHUGEINT` beyond
   * the 64-bit range. In that `unknown[]`, an integer is a `number` when it
   * is exact (within ±(2^53−1)) and a `bigint` beyond, as inside nested
   * values.
   *
   * Every value is exact:
   * - Integers keep every digit. `BIGINT`, `UBIGINT`, `HUGEINT` and
   *   `UHUGEINT` columns are read as DuckDB's text and parsed as bigints
   *   (Arrow's numbers for them are rounded past 2^53, or wrong).
   * - A `DECIMAL` is the double nearest its value.
   * - A nested column (`type: 'nested'`: LIST, ARRAY, STRUCT, MAP, UNION,
   *   VARIANT) is read as exact JSON text and returned as
   *   {@link getCellValue} returns a value: lists and arrays as arrays,
   *   structs as objects (an unnamed struct as an array), a MAP as a `Map`
   *   with typed keys in order, a UNION as `{ [tag]: value }`; integers
   *   inside as numbers when exact and bigints beyond, DECIMAL, FLOAT and
   *   DOUBLE as numbers (`NaN`, `±Infinity` and `-0` kept), and dates,
   *   times, UUIDs, INTERVALs, BLOBs, ENUMs and BITs as DuckDB's text.
   * - `INTERVAL`, `ENUM`, `BIT`, `BIGNUM`, `GEOMETRY`, `TIME WITH TIME
   *   ZONE` and `TIME_NS` values are DuckDB's text: `'1 year 2 months 3
   *   days'`, `'POINT (1 2)'`, `'03:04:05+02'`, `'03:04:05.123456789'`.
   *   Arrow returns them as bytes, numbers or `null` that do not hold them.
   * - Other values come as the DuckDB worker returns them: text for
   *   `VARCHAR`, `UUID` and `JSON`, a `Uint8Array` for a `BLOB`, epoch
   *   milliseconds for `DATE` and `TIMESTAMP` (DuckDB's `infinity` and
   *   `-infinity` as `Infinity` and `-Infinity`; past ±2^53 ms, after year
   *   287396 or before 283458 BC, the nearest number), microseconds since
   *   midnight for `TIME`.
   *
   * The reserved `__rowid__` column is retrievable by name; the loaders
   * always cast its synthesized `row_number()` to `BIGINT` (the conditional
   * INTEGER/BIGINT cast described in the original spec was never wired up;
   * the always-BIGINT shape is kept for simplicity and consistency across
   * loaders). Values come back as `BigInt64Array`. For plain-number
   * consumption, coerce with `Number(bigint)` (lossless for rowids below
   * `Number.MAX_SAFE_INTEGER`).
   *
   * @example
   * const rowIds = await table.actions.getColumnValues('__rowid__');
   * // rowIds is BigInt64Array. Convert a single value: Number(rowIds[0]).
   *
   * @example
   * await table.actions.addFilter({ type: 'range', column: 'age', min: 18 });
   * const adultAges = await table.actions.getColumnValues('age', { scope: 'filtered' });
   *
   * @example
   * // A DECIMAL(10,2)[] column: exact numbers, NULL rows as null.
   * const prices = await table.actions.getColumnValues('prices', { limit: 3 });
   * // [[1.25, 2.5, 3.75], null, []]
   *
   * @throws `QueryError` with `code: 'COLUMN_NOT_FOUND'` when `name` is not
   *   in the current schema, which is empty until data is loaded.
   * @throws `QueryError` with `code: 'INVALID_PAGINATION'` when `limit` or
   *   `offset` is present but not a non-negative integer.
   * @throws `QueryError` with `code: 'INVALID_ROWID'` when `scope: 'selected'`
   *   and any rowId in `state.selectedRows` is not a non-negative integer.
   * @throws `QueryError` with `code: 'NO_TABLE'` when no table is loaded
   *   while the schema still names the column, which a table built by
   *   `createDataTable` never leaves.
   * @throws `QueryError` with `code: 'QUERY_RUNTIME'` when DuckDB returns an
   *   error, or the JSON text it wrote for a nested value cannot be read to
   *   its end: a part of a value is never returned as the whole.
   */
  async getColumnValues(
    name: string,
    opts: GetColumnValuesOptions = {},
  ): Promise<unknown[] | Int32Array | Float64Array | BigInt64Array> {
    this.throwIfDestroyed('getColumnValues');
    const schema = this.state.schema.get();
    const entry = schema.find((c) => c.name === name);
    if (!entry) {
      throw new QueryError(`Column "${name}" not found`, {
        code: 'COLUMN_NOT_FOUND',
        details: { column: name },
      });
    }

    const { limit, offset, scope = 'all', signal } = opts;
    if (limit !== undefined && (!Number.isInteger(limit) || limit < 0)) {
      throw new QueryError(`Invalid limit: ${limit} (must be a non-negative integer)`, {
        code: 'INVALID_PAGINATION',
        details: { limit },
      });
    }
    if (offset !== undefined && (!Number.isInteger(offset) || offset < 0)) {
      throw new QueryError(`Invalid offset: ${offset} (must be a non-negative integer)`, {
        code: 'INVALID_PAGINATION',
        details: { offset },
      });
    }

    // The rows an annotated filter keeps are read from the table of
    // annotated rows, which can trail the store by a moment. Not for the
    // selected rows: they are positions in the view as it shows them, and
    // bringing that table up to date would put other rows there.
    if (scope === 'filtered') {
      try {
        await this.ensureFiltersFresh(signal);
      } finally {
        this.throwIfDestroyed('getColumnValues');
      }
    }

    const tbl = this.state.tableName.get();
    if (!tbl) {
      throw new QueryError('No table loaded', { code: 'NO_TABLE' });
    }

    const pagination =
      (limit !== undefined ? ` LIMIT ${limit}` : '') +
      (offset !== undefined ? ` OFFSET ${offset}` : '');

    const read = valueReadOf(entry);
    const quotedCol = quoteIdentifier(name);
    let sql: string;
    let valKey: string;

    if (scope === 'selected') {
      const selected = this.state.selectedRows.get();
      if (selected.size === 0) {
        return emptyTypedResult(entry);
      }
      const indices = Array.from(selected);
      for (const idx of indices) {
        if (!Number.isInteger(idx) || idx < 0) {
          throw new QueryError(
            `Invalid rowId in selectedRows: ${idx} (must be a non-negative integer)`,
            { code: 'INVALID_ROWID', details: { rowId: idx } },
          );
        }
      }
      // The column is selected as it is, and read below; the schema says
      // only how to sort: a VARIANT sort column is numbered by its sort key,
      // as the export of a selection numbers it.
      const baseSql = buildSelectedRowsQuery(
        tbl,
        [name],
        this.state.filters.get(),
        this.state.sortColumns.get(),
        indices,
        undefined,
        schema,
      );
      if (read === 'raw') {
        sql = pagination ? `SELECT * FROM (${baseSql})${pagination}` : baseSql;
        valKey = name;
      } else {
        // The subquery numbers the rows by the values as they are and
        // returns the selected ones in view order; the outer SELECT reads
        // the value as text, keeping that order, as the pagination wrapper
        // above keeps it.
        sql = `SELECT ${valueReadSQL(read, entry, quotedCol)} AS val FROM (${baseSql})${pagination}`;
        valKey = 'val';
      }
    } else {
      const quotedTbl = quoteIdentifier(tbl);
      const filtersFragment =
        scope === 'filtered' ? filtersToWhereClause(this.state.filters.get()) : '';
      const where = filtersFragment ? ` WHERE ${filtersFragment}` : '';
      // Skip ORDER BY when scope='all' has no filter and no sort: the loaders
      // inject __rowid__ in scan order, so the natural scan order already
      // matches and an explicit ORDER BY would be a redundant N log N pass.
      // Not with derived columns: the view that holds them gives its rows in
      // the order of its last ordered window, or as its join with a vector's
      // helper table left them, out of order from some 300,000 rows on.
      const needsExplicitOrder =
        scope !== 'all' ||
        where !== '' ||
        this.state.sortColumns.get().length > 0 ||
        this.state.derivedColumns.get().length > 0;
      const value = valueReadSQL(read, entry, quotedCol);
      if (needsExplicitOrder && pagination) {
        // The page's rows are picked by rowid first, and the value read for
        // those rows only. In one SELECT, DuckDB reads the value of every
        // row, `to_json` of a nested one included, before ORDER BY … LIMIT
        // keeps the page: 2.3 s for a page of 1,000 FLOAT[768] values out of
        // 60,000, against 55 ms. Without ORDER BY, it reads only the rows
        // the LIMIT keeps.
        const rowid = `${quotedTbl}.${quoteIdentifier(ROWID_COLUMN)}`;
        const page = `SELECT ${rowid} FROM ${quotedTbl}${where} ORDER BY ${rowid}${pagination}`;
        sql = `SELECT ${value} AS val FROM ${quotedTbl} WHERE ${rowid} IN (${page}) ORDER BY ${rowid}`;
      } else {
        const orderBy = needsExplicitOrder ? ` ORDER BY ${quoteIdentifier(ROWID_COLUMN)}` : '';
        sql = `SELECT ${value} AS val FROM ${quotedTbl}${where}${orderBy}${pagination}`;
      }
      valKey = 'val';
    }

    // Past the query cache: a million numbers are some 44 MB of row objects
    // there, five times the array returned, held until the next filter, sort
    // or derived-column change, and a nested column's JSON text far more.
    const rows = await this.bridge.query<Record<string, unknown>>(sql, signal, { cache: false });
    this.throwIfDestroyed('getColumnValues');
    return materializeColumn(rows, valKey, entry);
  }

  /**
   * Read one cell's value, exactly: the value in column `column` of the row
   * whose `__rowid__` is `rowId`, from the current effective table (the
   * derived-column VIEW when there is one).
   *
   * A nested column's value (`type: 'nested'`: a LIST, ARRAY, STRUCT, MAP,
   * UNION or VARIANT) is read as exact JSON text and turned into JS values:
   *
   * - LIST and ARRAY → an array.
   * - STRUCT → an object keyed by field name; a struct whose fields have no
   *   names (`row(1, 'a')`) → an array of its values. Every key is an own
   *   property, `__proto__`, `constructor` and `toJSON` included, so the
   *   object survives `structuredClone` and `JSON.stringify`. Test keys with
   *   `Object.hasOwn`: a field named `hasOwnProperty` hides the method.
   * - MAP → a `Map`, entries in order, keys typed by the key type: an
   *   integer key is a number (a bigint beyond ±(2^53−1)), a FLOAT, DOUBLE or
   *   DECIMAL key a number, a BOOLEAN key a boolean, any other key its text
   *   (a DATE key `'2024-01-02'`, a STRUCT key `"{'k': 1}"`).
   * - UNION → `{ [tag]: value }`.
   * - Integers → a number when exact, a `bigint` beyond ±(2^53−1). DECIMAL,
   *   FLOAT and DOUBLE → a number (`NaN`, `±Infinity` and `-0` kept; a FLOAT
   *   is its float32 value, `0.10000000149011612` for `0.1`). BOOLEAN → a
   *   boolean. Dates, times, timestamps, UUIDs, INTERVALs, BLOBs, ENUMs and
   *   BITs → DuckDB's text: `'2024-01-02'`, `'1 year 2 months'`, `'\\xAA\\xBB'`.
   * - A VARIANT, or JSON inside a value → what its JSON holds.
   *
   * Any other column's value is the one {@link getColumnValues} returns for
   * the row: a `bigint` for `BIGINT`, `UBIGINT`, `HUGEINT` and `UHUGEINT`; a
   * number for the other integers and for `FLOAT`, `DOUBLE` and `DECIMAL`;
   * epoch milliseconds for `DATE` and `TIMESTAMP`, `Infinity` and
   * `-Infinity` for DuckDB's `infinity` and `-infinity`; DuckDB's text for `INTERVAL`, `ENUM`, `BIT`, `BIGNUM`, `GEOMETRY`,
   * `TIME WITH TIME ZONE` and `TIME_NS`; a `JSON` column's text; a
   * `Uint8Array` for a `BLOB`. SQL NULL, at the top or anywhere inside, is
   * `null`.
   *
   * One query by `__rowid__`. It skips the query cache and runs ahead of
   * queued chart and stats queries, though not of the grid's row fetches
   * (`priority: 'elevated'`): a loop of reads leaves scrolling alone.
   *
   * @param rowId - The row's `__rowid__`: a non-negative integer, as a
   *   number or as the bigint `getColumnValues('__rowid__')` gives.
   * @param column - The column's name.
   *
   * @example
   * // point: STRUCT(x DOUBLE, y DOUBLE, tier VARCHAR)
   * await table.actions.getCellValue(10, 'point'); // { x: 1.5, y: -0.5, tier: 'gold' }
   *
   * @example
   * // attrs: MAP(VARCHAR, INTEGER), keys in order, `size` a key like any other
   * const attrs = (await table.actions.getCellValue(11n, 'attrs')) as Map<string, number>;
   * attrs.get('size'); // 1
   *
   * @example
   * // big_ints: BIGINT[]: numbers when exact, bigints beyond 2^53
   * await table.actions.getCellValue(3, 'big_ints');
   * // [9007199254740991, 9007199254740993n, -9223372036854775808n, 9223372036854775807n]
   *
   * @throws `QueryError` with `code: 'COLUMN_NOT_FOUND'` when `column` is not
   *   in the current schema, which is empty until data is loaded.
   * @throws `QueryError` with `code: 'INVALID_ROWID'` and `details: { rowId }`
   *   when `rowId` is not a non-negative integer (a safe integer, or a bigint
   *   within the BIGINT range), or when no row has it.
   * @throws `QueryError` with `code: 'NO_TABLE'` when no table is loaded
   *   while the schema still names the column, which a table built by
   *   `createDataTable` never leaves.
   * @throws `QueryError` with `code: 'QUERY_ABORTED'` when `options.signal`
   *   aborts the read.
   * @throws `QueryError` with `code: 'QUERY_RUNTIME'` when DuckDB returns an
   *   error, or the JSON text it wrote for a nested value cannot be read to
   *   its end: a part of a value is never returned as the whole.
   * @throws `DestroyedError` if the table was destroyed before or during the
   *   call.
   */
  async getCellValue(
    rowId: number | bigint,
    column: string,
    options: GetCellValueOptions = {},
  ): Promise<unknown> {
    this.throwIfDestroyed('getCellValue');
    const entry = this.state.schema.get().find((c) => c.name === column);
    if (!entry) {
      throw new QueryError(`Column "${column}" not found`, {
        code: 'COLUMN_NOT_FOUND',
        details: { column },
      });
    }
    const id = rowIdLiteral(rowId);
    const tbl = this.state.tableName.get();
    if (!tbl) {
      throw new QueryError('No table loaded', { code: 'NO_TABLE' });
    }

    const { signal } = options;
    const read = valueReadOf(entry);
    if (read === 'json') {
      const cell = await fetchCellJson(this.bridge, tbl, entry, rowId, { signal });
      this.throwIfDestroyed('getCellValue');
      if (cell === undefined) throw rowNotFound(rowId);
      if (cell.text === null) return null;
      return readJsonValue(cell.text, typeNodeOf(entry), 'value');
    }

    const sql =
      `SELECT ${valueReadSQL(read, entry, quoteIdentifier(column))} AS val` +
      ` FROM ${quoteIdentifier(tbl)} WHERE ${quoteIdentifier(ROWID_COLUMN)} = ${id}`;
    const rows = await this.bridge.query<Record<string, unknown>>(sql, signal, {
      priority: 'elevated',
      cache: false,
    });
    this.throwIfDestroyed('getCellValue');
    const row = rows[0];
    if (row === undefined) throw rowNotFound(rowId);
    return materializeColumn([row], 'val', entry)[0];
  }

  /**
   * Validate an expression without adding it. For UI preview.
   *
   * @throws `DestroyedError` if the table was destroyed before or during
   *   the call.
   */
  async validateExpression(expression: string): Promise<{
    valid: boolean;
    type?: DataType;
    originalType?: string;
    error?: string;
  }> {
    this.throwIfDestroyed('validateExpression');
    const manager = this.ensureDerivedManager();
    const result = await manager.validateExpression(expression);
    this.throwIfDestroyed('validateExpression');
    return result;
  }

  /**
   * Get completion context for expression editor autocompletion.
   */
  getCompletionContext(): CompletionContext {
    const schema = this.state.schema.get();
    if (this.derivedManager) {
      return this.derivedManager.getCompletionContext(schema);
    }
    return {
      columns: schema.map((c) => ({
        name: c.name,
        type: c.originalType,
        isDerived: c.isDerived ?? false,
      })),
    };
  }

  // =========================================
  // Row Selection Actions
  // =========================================

  /**
   * Select a row
   *
   * @param index - 0-based position of the row in the filtered, sorted view
   * @param mode - Selection mode:
   *   - 'replace': Replace selection with this row (default, normal click)
   *   - 'toggle': Toggle this row in selection (Ctrl+click)
   *   - 'range': Select range from last selected to this row (Shift+click),
   *     or this row alone when there is none or it is past the end of the view
   */
  selectRow(index: number, mode: 'replace' | 'toggle' | 'range' = 'replace'): void {
    this.throwIfDestroyed('selectRow');
    const current = this.state.selectedRows.get();

    switch (mode) {
      case 'replace':
        if (current.size === 1 && current.has(index)) {
          // Clicking the only selected row deselects it
          this.state.selectedRows.set(new Set());
          this.lastSelectedIndex = null;
        } else {
          this.state.selectedRows.set(new Set([index]));
          this.lastSelectedIndex = index;
        }
        break;

      case 'toggle': {
        const updated = new Set(current);
        if (updated.has(index)) {
          updated.delete(index);
        } else {
          updated.add(index);
        }
        this.state.selectedRows.set(updated);
        this.lastSelectedIndex = index;
        break;
      }

      case 'range':
        // No previous selection, or one past the end of the view, where a
        // filter change can leave it: nothing to run from, so this row alone.
        if (
          this.lastSelectedIndex === null ||
          this.lastSelectedIndex >= effectiveRowCount(this.state)
        ) {
          this.state.selectedRows.set(new Set([index]));
          this.lastSelectedIndex = index;
        } else {
          // Select range from lastSelectedIndex to index
          const start = Math.min(this.lastSelectedIndex, index);
          const end = Math.max(this.lastSelectedIndex, index);
          const rangeSet = new Set<number>();
          for (let i = start; i <= end; i++) {
            rangeSet.add(i);
          }
          this.state.selectedRows.set(rangeSet);
        }
        break;
    }
  }

  /**
   * Clear all row selection, and forget the row a `'range'` selection runs
   * from.
   */
  clearSelection(): void {
    this.throwIfDestroyed('clearSelection');
    this.state.selectedRows.set(new Set());
    this.lastSelectedIndex = null;
  }

  /**
   * Select the rows of the current view: positions `0 … n−1`, where `n` is
   * `state.filteredRows` while a filter is active and `state.totalRows`
   * otherwise.
   *
   * `filteredRows` is a `COUNT(*)` that DuckDB runs after each filter
   * change, so call this once `filterChange` has fired for the latest one:
   * called in the same tick as `addFilter`, it selects as many rows as the
   * filters before matched. Outside `createDataTable()`, `filteredRows`
   * follows the filters only while a `CrossfilterCoordinator` watches the
   * state. The selection holds positions, which a later filter or sort
   * change does not adjust. The row a `'range'` selection runs from is kept.
   *
   * @example
   * const off = table.on('filterChange', () => {
   *   off();
   *   table.actions.selectAll();
   * });
   * table.actions.addFilter({ type: 'set', column: 'country', values: ['US', 'CA'] });
   */
  selectAll(): void {
    this.throwIfDestroyed('selectAll');
    const count = effectiveRowCount(this.state);
    const allRows = new Set<number>();
    for (let i = 0; i < count; i++) {
      allRows.add(i);
    }
    this.state.selectedRows.set(allRows);
  }

  // =========================================
  // UI State Actions
  // =========================================

  /**
   * Set hovered row
   */
  setHoveredRow(index: number | null): void {
    this.throwIfDestroyed('setHoveredRow');
    this.state.hoveredRow.set(index);
  }

  /**
   * Set hovered column
   */
  setHoveredColumn(column: string | null): void {
    this.throwIfDestroyed('setHoveredColumn');
    this.state.hoveredColumn.set(column);
  }

  // =========================================
  // Cell Focus Actions
  // =========================================

  /**
   * Set focused cell for keyboard navigation. Not undoable.
   */
  setFocusedCell(cell: { row: number; column: string } | null): void {
    this.throwIfDestroyed('setFocusedCell');
    this.state.focusedCell.set(cell);
  }

  /**
   * Clear focused cell.
   */
  clearFocusedCell(): void {
    this.throwIfDestroyed('clearFocusedCell');
    this.state.focusedCell.set(null);
  }

  // =========================================
  // Annotation navigation
  // =========================================

  /**
   * Hand {@link nextAnnotation}, {@link previousAnnotation} and
   * {@link revealRow} to the table's UI: `TableContainer` passes the loader
   * of its navigator, and `null` when it is destroyed. Without one they
   * reject with `NO_TABLE`.
   *
   * @internal
   */
  setAnnotationNavigation(
    load: (() => AnnotationNavigation | Promise<AnnotationNavigation>) | null,
  ): void {
    this.annotationNavigation = load;
  }

  /**
   * Move the cursor to the next annotation in the view, as filtered and
   * sorted, and scroll it into view: the next annotated cell of the
   * cursor's row, then the next row with row or cell annotations, on its
   * first annotated visible cell (pinned columns first). A row whose
   * annotations are its own, or in hidden columns, keeps the cursor's
   * column. Column annotations single out no rows, and are not visited.
   * Without a cursor, it goes to the first annotation. The live region
   * says where it landed and what is there, as `F8` does.
   *
   * One navigation runs at a time: a newer call, a move of the cursor, or a
   * change of the filters, the sort or the table aborts it. It waits for a
   * filter change still counting its rows, and, under an annotated filter
   * ({@link StateActions.showAnnotatedRows}), for the view to catch up with
   * the annotations: right after the issue under the cursor is resolved, it
   * goes to the row that slid into its place. Far from the cursor in a large
   * sorted view, finding the row is a DuckDB query, some hundreds of
   * milliseconds on ten million rows.
   *
   * @param options - Which severities to visit (default: those the severity
   *   filter shows), whether to go round the end (default: `true`), and an
   *   `AbortSignal`.
   * @returns where the cursor went, with the annotations there; `null` when
   *   no annotation of those severities is in the view (or, with
   *   `wrap: false`, past the cursor).
   *
   * @example
   * const landed = await table.actions.nextAnnotation();
   * if (landed) console.log(landed.row, landed.column, landed.annotations[0]?.message);
   *
   * @example
   * // Errors only, stopping at the last one.
   * await table.actions.nextAnnotation({ severities: ['error'], wrap: false });
   *
   * @throws `QueryError` with `code: 'QUERY_ABORTED'` when a newer
   *   navigation, a cursor move, a view change or `options.signal` aborts
   *   it; `code: 'NO_TABLE'` when no table is loaded, or the table has no UI.
   * @throws `ConfigurationError` with `code: 'OPTIONS_INVALID'` for a
   *   severity that is not `'error'`, `'warning'` or `'info'`, or a `wrap`
   *   that is not a boolean.
   * @throws `DestroyedError` if the table was destroyed before the call.
   */
  nextAnnotation(
    options?: AnnotationNavigationOptions,
  ): Promise<AnnotationNavigationResult | null> {
    return this.navigateAnnotations('nextAnnotation', (n) => n.next(options));
  }

  /**
   * Move the cursor to the previous annotation in the view: the previous
   * annotated cell of the cursor's row, then the previous row with row or
   * cell annotations, on its last annotated visible cell. Without a cursor,
   * it goes to the last annotation. Otherwise as {@link nextAnnotation},
   * which `Shift+F8` is to `F8`.
   *
   * @example
   * const landed = await table.actions.previousAnnotation({ severities: ['error', 'warning'] });
   *
   * @throws As {@link nextAnnotation}.
   */
  previousAnnotation(
    options?: AnnotationNavigationOptions,
  ): Promise<AnnotationNavigationResult | null> {
    return this.navigateAnnotations('previousAnnotation', (n) => n.previous(options));
  }

  /**
   * Scroll the row whose `__rowid__` is `rowId` into view in the view as
   * filtered and sorted, and, with `focus` (the default), put the cursor on
   * it: in `column`, else the cursor's column, else the first visible one,
   * which comes into view too. For a list of issues that takes the user to
   * each, where `rowId` is the annotation's or a value of `__rowid__`.
   *
   * It waits for a filter change still counting its rows, and runs as one
   * navigation (see {@link nextAnnotation}): a newer one, a cursor move or
   * a view change aborts it.
   *
   * @param rowId - A non-negative integer, as a number or a bigint.
   * @param column - A column of the table; a hidden one leaves the cursor's.
   * @param options - Where the row goes in the view (`align`, default
   *   `'center'`), whether the cursor moves (`focus`, default `true`), and
   *   an `AbortSignal`.
   * @returns the row's position and the column shown; `null` when the
   *   filters hide the row.
   *
   * @example
   * // From an issue list: the cell a cell annotation is on.
   * const shown = await table.actions.revealRow(issue.rowId, issue.column);
   * if (shown === null) console.log('The filters hide that row');
   *
   * @example
   * // Scroll a row to the top, leaving the cursor where it is.
   * await table.actions.revealRow(42n, undefined, { align: 'start', focus: false });
   *
   * @throws `QueryError` with `code: 'INVALID_ROWID'` when `rowId` is not a
   *   non-negative integer, or no row has it; `code: 'COLUMN_NOT_FOUND'`
   *   when `column` is not in the schema; `code: 'NO_TABLE'` when no table
   *   is loaded; `code: 'QUERY_ABORTED'` when it is aborted.
   * @throws `ConfigurationError` with `code: 'OPTIONS_INVALID'` for an
   *   `align` or `focus` it does not take.
   * @throws `DestroyedError` if the table was destroyed before the call.
   */
  revealRow(
    rowId: number | bigint,
    column?: string,
    options?: RevealRowOptions,
  ): Promise<RevealRowResult | null> {
    return this.navigateAnnotations('revealRow', (n) => n.reveal(rowId, column, options));
  }

  private navigateAnnotations<T>(
    method: string,
    run: (navigation: AnnotationNavigation) => Promise<T>,
  ): Promise<T> {
    try {
      this.throwIfDestroyed(method);
      const navigation = this.annotationNavigation?.();
      if (!navigation) throw new QueryError('No table to navigate', { code: 'NO_TABLE' });
      // Once loaded, it starts in this call, so that a cursor move right
      // after aborts it. The first call starts when the chunk has loaded.
      return navigation instanceof Promise ? navigation.then(run) : run(navigation);
    } catch (error) {
      return Promise.reject(error);
    }
  }
}

// ---------------------------------------------------------------------------
// Column-order helpers (supporting showColumn and addNestedFieldColumn).
// ---------------------------------------------------------------------------

/** How many of `visible`'s leading columns are pinned. */
function leadingPinnedCount(visible: readonly string[], pinned: readonly string[]): number {
  const pinnedSet = new Set(pinned);
  let count = 0;
  while (count < visible.length && pinnedSet.has(visible[count]!)) count++;
  return count;
}

/**
 * `order` (`columnOrder`) and `visible` (`visibleColumns`) with a new column
 * `name` placed after the column `source`: right after it, past the run of
 * columns right after it that `readsSource` (the derived columns that read
 * it), so that extracts of a column stay in the order they were made,
 * `point, point_x, point_y`. The run is taken in `order`, hidden columns
 * included; any other column, hidden or not, ends it.
 *
 * A pinned source's column goes after the pinned block instead, and past
 * the run there: `columnOrder` keeps every pinned column first, and the new
 * column is not pinned. So does an unpinned source found inside the block,
 * which only an out-of-step state has.
 *
 * In `visible`, the column goes right after the last column before it in the
 * new order that is shown (first when none is), which keeps `visible` in
 * `order`'s order and a hidden source's column where the source would show.
 * A source missing from `order` puts the column last in both, as
 * `addDerivedColumn` does.
 */
function placeAfterSource(
  name: string,
  source: string,
  order: readonly string[],
  visible: readonly string[],
  pinned: readonly string[],
  readsSource: (column: string) => boolean,
): { columnOrder: string[]; visibleColumns: string[] } {
  const at = order.indexOf(source);
  if (at < 0) return { columnOrder: [...order, name], visibleColumns: [...visible, name] };
  let insertAt = Math.max(at + 1, leadingPinnedCount(order, pinned));
  while (insertAt < order.length && readsSource(order[insertAt]!)) insertAt++;

  const shown = new Set(visible);
  let before = insertAt - 1;
  while (before >= 0 && !shown.has(order[before]!)) before--;
  const visibleAt = before < 0 ? 0 : visible.indexOf(order[before]!) + 1;
  return {
    columnOrder: [...order.slice(0, insertAt), name, ...order.slice(insertAt)],
    visibleColumns: [...visible.slice(0, visibleAt), name, ...visible.slice(visibleAt)],
  };
}

/**
 * The quoted name an expression opens with, past the function calls and
 * parentheses before it (`len(`, `TRY_CAST(json_extract_string(`, `(`), in
 * group 1, with `""` for each `"` in it.
 */
const LEADING_QUOTED_NAME = /^(?:\s*(?:[A-Za-z_][\w$]*\s*)?\()*\s*"((?:[^"]|"")*)"/;

/**
 * The column an expression column reads first: the quoted name it opens
 * with, past the function calls and parentheses before it, as a
 * {@link columnNameKey} (DuckDB binds `"POINT"` to `point`). `null` for an
 * expression that opens otherwise: with an unquoted name, a literal, `CASE`.
 *
 * It is how {@link placeAfterSource} tells a column's extracts: every
 * expression `addNestedFieldColumn` writes opens with its source's quoted
 * name, `"point"['x']`, `"tags"[3]`, or wraps it, `len("tags")`,
 * `cardinality("attrs")`, `union_tag("u")`, `struct_extract("pair", 2)`,
 * `TRY_CAST(json_extract_string("doc", '$.a') AS DOUBLE)`,
 * `json_array_length(NULLIF(CAST("v" AS JSON), 'null'))`. A column of the
 * user's own that opens the same way, `upper("label")`, counts too.
 */
function leadingColumnKey(expression: string): string | null {
  const match = LEADING_QUOTED_NAME.exec(expression);
  return match ? columnNameKey(match[1]!.replace(/""/g, '"')) : null;
}

/**
 * `order` with `column` moved, only if it has to be, so that `visible` stays
 * a subsequence of it.
 *
 * `aria-colindex` numbers columns by their place in `columnOrder` and has to
 * ascend along a row, so a column shown between two neighbours must sit
 * between them in `columnOrder` too. The restore position `showColumn` picks
 * is where the column was when it was hidden, which a later reorder or pin
 * may have moved in `columnOrder`. Returns `order` itself when nothing moves.
 *
 * A moved column goes straight before its new right neighbour. Only a column
 * shown last goes after its left neighbour, and then past any pinned columns
 * that follow it: `columnOrder` keeps every pinned column, hidden ones too,
 * ahead of the rest, which `toggleColumnPin` and `showAllColumns` rely on.
 */
function alignOrderWithVisible(
  order: string[],
  visible: readonly string[],
  column: string,
  pinned: readonly string[],
): string[] {
  const at = visible.indexOf(column);
  const prev = at > 0 ? visible[at - 1] : undefined;
  const next = at >= 0 && at < visible.length - 1 ? visible[at + 1] : undefined;
  const position = order.indexOf(column);
  const prevPosition = prev === undefined ? -1 : order.indexOf(prev);
  const nextPosition = next === undefined ? order.length : order.indexOf(next);
  // A neighbour missing from `order` means the state was already out of
  // step; moving `column` would not repair it.
  if (position < 0 || (prev !== undefined && prevPosition < 0) || nextPosition < 0) return order;
  if (prevPosition < position && position < nextPosition) return order;

  const moved = order.filter((c) => c !== column);
  let insertAt: number;
  if (next !== undefined) {
    insertAt = moved.indexOf(next);
  } else {
    insertAt = moved.indexOf(prev!) + 1;
    if (!pinned.includes(column)) {
      while (insertAt < moved.length && pinned.includes(moved[insertAt]!)) insertAt++;
    }
  }
  moved.splice(insertAt, 0, column);
  return moved;
}

/**
 * Why a derived column cannot take `name` beside the columns named `others`,
 * or `null` when it can. Names are compared as DuckDB compares them,
 * ignoring the case of ASCII letters (see `columnNames`): the VIEW of the
 * derived columns would rename a `LABEL` added beside `label` to `LABEL_1`,
 * and reads of `"LABEL"` would return `label`'s values. So `__ROWID__` is
 * the reserved `__rowid__`.
 */
function newColumnNameError(name: string, others: readonly string[]): string | null {
  if (columnNameKey(name) === ROWID_COLUMN) {
    return `Column name "${name}" is reserved for the synthetic row id`;
  }
  const taken = collidingColumnName(name, others);
  if (taken === undefined) return null;
  return taken === name
    ? `Column name "${name}" already exists`
    : `Column name "${name}" already exists as "${taken}" (column names ignore letter case)`;
}

/**
 * Whether a derived column's new definition changed its type, so that the
 * filters on it no longer fit, and are dropped.
 *
 * DuckDB casts a filter's values to the column's type, so a filter is kept
 * only when that type, the DuckDB type, is the same, and not merely the
 * library's: a VARCHAR made JSON casts a value-count filter's `'active'` to
 * JSON, and every query that filters fails (`Malformed JSON`); a cast to
 * BIT, BIGNUM or GEOMETRY fails as well. A FLOAT compares `0.30000001`
 * equal to `0.3`, where a DOUBLE does not; a STRUCT made a LIST, two
 * `'nested'` types, has another shape. Integers and DECIMALs are the
 * exception: DuckDB compares a number with an integer of any width, or a
 * DECIMAL of any precision and scale, by its value (`5::TINYINT = 5.4` is
 * false, as `5::BIGINT = 5.4` is), and the filters the filter panel and the
 * charts make on them hold numbers. So an INTEGER made BIGINT keeps its
 * filters. The panel holds a number with more digits than a JavaScript
 * number keeps as text, which `numbersThatFit` makes fit the new type.
 */
function derivedTypeChanged(
  before: ColumnSchema,
  after: Pick<ColumnSchema, 'type' | 'originalType'>,
): boolean {
  if (before.type !== after.type) return true;
  if (before.type === 'integer' || before.type === 'decimal') return false;
  return before.originalType !== after.originalType;
}

/**
 * The derived columns that an edit of `edited` gave another DuckDB type,
 * since they read it: the entry of each in `schema`, with the one it gets.
 * `columns` are the manager's after the edit.
 */
function retypedReaders(
  schema: readonly ColumnSchema[],
  edited: string,
  columns: readonly DerivedColumnInfo[],
): Map<ColumnSchema, ColumnSchema> {
  const infos = new Map(columns.map((info) => [info.def.name, info]));
  const readers = new Map<ColumnSchema, ColumnSchema>();
  for (const entry of schema) {
    const info = entry.isDerived && entry.name !== edited ? infos.get(entry.name) : undefined;
    if (!info || info.detectedOriginalType === entry.originalType) continue;
    const type = info.detectedType;
    readers.set(entry, { ...entry, type, originalType: info.detectedOriginalType });
  }
  return readers;
}

// ---------------------------------------------------------------------------
// Column-value reads (supporting getColumnValues and getCellValue).
// ---------------------------------------------------------------------------

/**
 * How getColumnValues and getCellValue select a column so that every value
 * arrives exact. Arrow, and the worker's conversion of what it returns, get
 * some types wrong; those are selected in a form that crosses intact.
 *
 * - `'raw'`: as the query returns it.
 * - `'json'`: a nested value, as exact JSON text (`jsonValueSQL`), which
 *   `readJsonValue` turns into JS values. Arrow's own nested values are
 *   wrong for DECIMAL, HUGEINT and INTERVAL inside them, and a VARIANT
 *   cannot cross Arrow at all.
 * - `'text'`: DuckDB's text, kept as text: see {@link TEXT_READ_NAMES}.
 * - `'integer-text'`: DuckDB's text, parsed as a bigint. The worker posts a
 *   BIGINT or UBIGINT as the nearest number, which past 2^53 is another
 *   integer, and a HUGEINT or UHUGEINT arrives as a double, with the wrong
 *   sign at the edges: a UHUGEINT past 2^127 negative (its maximum as -1),
 *   the HUGEINT minimum positive.
 * - `'decimal-text'`: DuckDB's text, parsed as the nearest double.
 * - `'double'`: `CAST(c AS DOUBLE)`: see {@link EXACT_DOUBLE_DIGITS}.
 */
type ValueRead = 'raw' | 'json' | 'text' | 'integer-text' | 'decimal-text' | 'double';

/**
 * Scalar types whose values Arrow returns in a form that does not hold them
 * (duckdb-wasm 1.33, apache-arrow 17), by the upper-case name
 * `parseDuckDBType` gives them: an INTERVAL as an `Int32Array` of two
 * meaningless numbers; a BIT and a BIGNUM as their storage bytes; a
 * GEOMETRY as WKB bytes, where the grid, the exports and a geometry inside
 * a nested value all give its text, `POINT (1 2)`; a TIME WITH TIME ZONE as
 * microseconds since midnight, its offset lost; a TIME_NS as nanoseconds,
 * where a `'time'` column's number is microseconds; and an ENUM as `null`
 * through the worker's cancellable query path (`conn.send`), which every
 * `bridge.query` takes. DuckDB's text for each is exact. A BLOB arrives
 * intact, as a `Uint8Array`, and stays one.
 */
const TEXT_READ_NAMES: ReadonlySet<string> = new Set([
  'INTERVAL',
  'BIT',
  'BITSTRING',
  'BIT VARYING',
  'BIGNUM',
  'VARINT',
  'GEOMETRY',
  'TIME WITH TIME ZONE',
  'TIMETZ',
  'TIME_NS',
  'ENUM',
]);

/** Integer types whose values can lie beyond ±(2^53−1): they materialize as bigints. */
const WIDE_INTEGER_NAMES: ReadonlySet<string> = new Set([
  'BIGINT',
  'INT8',
  'LONG',
  'UBIGINT',
  'HUGEINT',
  'UHUGEINT',
]);

/**
 * The most digits a DECIMAL may have for `CAST(c AS DOUBLE)` to be the
 * double nearest its value: DuckDB divides the unscaled integer by a power
 * of ten, which rounds once while that integer is below 2^53. A wider
 * DECIMAL is read as text, which `Number` rounds once. Arrow's own DECIMAL
 * numbers, with duckdb-wasm's `castDecimalToDouble`, miss the nearest double
 * for 13 to 31 % of values (scales 2 to 10 measured): 1.2345 reads as
 * 1.2345000000000002.
 */
const EXACT_DOUBLE_DIGITS = 15;

const INT32_MIN = -2147483648;
const INT32_MAX = 2147483647;
const INT64_MIN = -9223372036854775808n;
const INT64_MAX = 9223372036854775807n;
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

/** The parsed DuckDB type of `column`. */
function typeNodeOf(column: ColumnSchema): DuckDBTypeNode {
  // `originalType` is required by the type, but a schema built by hand in
  // JavaScript may leave it out.
  return parseDuckDBType(column.originalType ?? '');
}

/** How getColumnValues and getCellValue read `column`: see {@link ValueRead}. */
function valueReadOf(column: ColumnSchema): ValueRead {
  const node = typeNodeOf(column);
  if (column.type === 'nested' || dataTypeOf(node) === 'nested') return 'json';
  // The loaders number rows from 0, far below 2^53: as numbers, the rowids
  // are exact, and cheaper to read than text.
  if (column.name === ROWID_COLUMN) return 'raw';
  if (node.kind !== 'scalar') {
    // A JSON column is text already. A type the parser could not read
    // follows the library's type for it.
    return node.kind === 'unknown' && column.type === 'interval' ? 'text' : 'raw';
  }
  if (TEXT_READ_NAMES.has(node.name)) return 'text';
  if (WIDE_INTEGER_NAMES.has(node.name)) return 'integer-text';
  if (node.dataType === 'decimal') {
    // `DECIMAL` alone is DECIMAL(18,3).
    const precision = node.args.length === 0 ? 18 : Number(node.args[0]);
    return precision <= EXACT_DOUBLE_DIGITS ? 'double' : 'decimal-text';
  }
  return 'raw';
}

/** SQL for the value of `column` (`quotedCol`) as `read` says, without an alias. */
function valueReadSQL(read: ValueRead, column: ColumnSchema, quotedCol: string): string {
  switch (read) {
    case 'raw':
      return quotedCol;
    case 'json':
      return jsonValueSQL(column, quotedCol);
    case 'double':
      return `CAST(${quotedCol} AS DOUBLE)`;
    default:
      return `CAST(${quotedCol} AS VARCHAR)`;
  }
}

/** The typed array a column's values go into when every one fits: see getColumnValues. */
type TypedArrayKind = 'int32' | 'bigint64' | 'float64' | null;

function typedArrayKindOf(column: ColumnSchema, read: ValueRead): TypedArrayKind {
  if (read === 'json') return null;
  if (column.type === 'integer') {
    const node = typeNodeOf(column);
    return node.kind === 'scalar' && WIDE_INTEGER_NAMES.has(node.name) ? 'bigint64' : 'int32';
  }
  if (column.type === 'float' || column.type === 'decimal') return 'float64';
  return null;
}

function emptyTypedResult(
  column: ColumnSchema,
): unknown[] | Int32Array | Float64Array | BigInt64Array {
  switch (typedArrayKindOf(column, valueReadOf(column))) {
    case 'int32':
      return new Int32Array(0);
    case 'bigint64':
      return new BigInt64Array(0);
    case 'float64':
      return new Float64Array(0);
    default:
      return [];
  }
}

/** An integer value as a bigint: from DuckDB's text, a number or a bigint. */
function toBigInt(value: unknown): bigint | undefined {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number') return Number.isInteger(value) ? BigInt(value) : undefined;
  if (typeof value === 'string' && value !== '') {
    try {
      return BigInt(value);
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * The values of `key` in `rows` in the typed array `kind` names, or `null`
 * when a value is NULL or does not fit it.
 */
function typedValues(
  rows: Record<string, unknown>[],
  key: string,
  kind: Exclude<TypedArrayKind, null>,
): Int32Array | Float64Array | BigInt64Array | null {
  const len = rows.length;
  // i < len, so rows[i] is defined; assertions encode the invariant.
  switch (kind) {
    case 'int32': {
      const arr = new Int32Array(len);
      for (let i = 0; i < len; i++) {
        const value = rows[i]![key];
        if (value === null || value === undefined) return null;
        const n = Number(value);
        if (!Number.isInteger(n) || n < INT32_MIN || n > INT32_MAX) return null;
        arr[i] = n;
      }
      return arr;
    }
    case 'bigint64': {
      const arr = new BigInt64Array(len);
      for (let i = 0; i < len; i++) {
        const value = toBigInt(rows[i]![key]);
        if (value === undefined || value < INT64_MIN || value > INT64_MAX) return null;
        arr[i] = value;
      }
      return arr;
    }
    case 'float64': {
      const arr = new Float64Array(len);
      for (let i = 0; i < len; i++) {
        const value = rows[i]![key];
        if (value === null || value === undefined) return null;
        arr[i] = Number(value);
      }
      return arr;
    }
  }
}

/**
 * One value read as `read` says, for the `unknown[]` getColumnValues falls
 * back to: NULL as `null`; an integer read as text as a number when exact
 * and a bigint beyond ±(2^53−1); a nested value's JSON text as JS values
 * (`type` is its parsed type).
 */
function readValue(value: unknown, read: ValueRead, type: DuckDBTypeNode | undefined): unknown {
  if (value === null || value === undefined) return null;
  switch (read) {
    case 'json':
      return typeof value === 'string' ? readJsonValue(value, type, 'value') : value;
    case 'integer-text': {
      const n = toBigInt(value);
      if (n === undefined) return value;
      return n >= -MAX_SAFE_BIGINT && n <= MAX_SAFE_BIGINT ? Number(n) : n;
    }
    case 'decimal-text':
      return Number(value);
    default:
      return value;
  }
}

/**
 * The values of `key` in `rows`, read from the form {@link valueReadOf}
 * selected them in: in the typed array {@link typedArrayKindOf} names when
 * every value fits it, else in an `unknown[]` (see getColumnValues).
 */
function materializeColumn(
  rows: Record<string, unknown>[],
  key: string,
  column: ColumnSchema,
): unknown[] | Int32Array | Float64Array | BigInt64Array {
  const read = valueReadOf(column);
  const kind = typedArrayKindOf(column, read);
  if (kind !== null) {
    const typed = typedValues(rows, key, kind);
    if (typed !== null) return typed;
  }
  // Parsed once for the whole column.
  const type = read === 'json' ? typeNodeOf(column) : undefined;
  return rows.map((row) => readValue(row[key], read, type));
}

/** The error for a rowid no row of the table has. */
function rowNotFound(rowId: number | bigint): QueryError {
  return new QueryError(`No row has rowId ${String(rowId)}`, {
    code: 'INVALID_ROWID',
    details: { rowId },
  });
}
