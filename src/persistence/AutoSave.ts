/**
 * Auto-Save
 *
 * Subscribes to all persistent state signals and debounces writes
 * to a SessionStore, preventing rapid saves during drag operations.
 *
 * When an UndoManager is provided, its undo/redo stacks are serialized
 * and persisted alongside the table state so they survive browser refreshes.
 *
 * @example
 * import { SessionStore } from '@jeyabbalas/data-table';
 * import { AutoSave } from '@jeyabbalas/data-table/advanced';
 *
 * const store = new SessionStore();
 * await store.open();
 *
 * const save = new AutoSave(state, store, {
 *   debounceMs: 500,
 *   onError: (err) => console.warn('save failed', err.code, err.message),
 * });
 * // later:
 * save.destroy();
 */

import type { AnnotationStore } from '../annotations/AnnotationStore';
import { PersistenceError } from '../core/errors';
import type { TableState } from '../core/State';
import { isGeneratedTableName } from '../core/tableNames';
import type { UndoManager } from '../core/UndoManager';
import type { FilterPresetManager } from '../filters/FilterPresets';
import { AnnotationFileCache, settleSnapshotAnnotations } from './annotationPersistence';
import {
  classifyPersistenceFailure,
  isAnnotationsWriteFailure,
  isTooLargeToStore,
} from './persistenceErrors';
import { snapshotFromState } from './serialization';
import { sessionDataOf } from './sessionData';
import { SessionStore } from './SessionStore';
import type { SessionSnapshot } from './types';

const DEFAULT_DEBOUNCE_MS = 1000;

/**
 * Construction options for {@link AutoSave}. Most fields are optional and
 * default to sensible values matching the facade's wiring.
 */
export interface AutoSaveOptions {
  debounceMs?: number | undefined;
  undoManager?: UndoManager | undefined;
  presetManager?: FilterPresetManager | undefined;
  annotationStore?: AnnotationStore | undefined;
  /**
   * Invoked when a snapshot save fails (e.g., IndexedDB quota exceeded,
   * transaction aborted). If omitted, save failures are swallowed —
   * the facade wires this to emit an `error` event with `source: 'persistence'`.
   *
   * A quota error stops the saves until the next `enable()`. A session record
   * past the size the browser takes in one value (133,169,152 bytes in
   * Chromium), as a vector column of some ten million values makes it, is
   * reported once too, and tried again once the derived columns have changed
   * or the undo steps were cleared.
   *
   * A quota error on the table's annotations record alone
   * (`details.record: 'annotations'`), or a second failed write of that
   * record in a row, is reported once and stops only the annotations: the
   * session keeps saving without them.
   */
  onError?: ((error: PersistenceError) => void) | undefined;
}

/**
 * Whether `store` saves as this version of `SessionStore` does: neither `save` nor `saveSync` is another's.
 *
 * @internal
 */
export function savesAsWritten(store: SessionStore): boolean {
  return (
    store.save === SessionStore.prototype.save && store.saveSync === SessionStore.prototype.saveSync
  );
}

/**
 * Whether the session of the table in `state` is not saved, as its name is
 * one the loader made up: `SessionStore` keeps a session under the name of
 * its table, and no later visit has this one. A store that saves in another
 * way may keep it under a key of its own, and is given it. Nor is a session
 * that would take the place of values kept for other data (see
 * `SessionData.keepStored`).
 *
 * @internal
 */
export function isUnsavedTable(store: SessionStore, state: TableState): boolean {
  const tableName = state.baseTableName.get() ?? state.tableName.get();
  if (sessionDataOf(state).get().keepStored) return true;
  return tableName !== null && isGeneratedTableName(tableName) && savesAsWritten(store);
}

/**
 * Listens to `TableState` mutations and writes a snapshot to the
 * {@link SessionStore} on a debounced cadence so the table re-mounts in the
 * same state after a reload. Composed by the facade when `persistence: true`;
 * power users orchestrating their own state-store flow can construct one
 * directly.
 */
export class AutoSave {
  private unsubscribes: (() => void)[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;
  private debounceMs: number;
  private undoManager: UndoManager | undefined;
  private presetManager: FilterPresetManager | undefined;
  private annotationStore: AnnotationStore | undefined;
  private boundOnVisibilityChange: (() => void) | null = null;
  private boundOnBeforeUnload: (() => void) | null = null;
  private onError: ((error: PersistenceError) => void) | undefined;
  // One-shot circuit-breaker. After a `QuotaExceededError`, all subsequent
  // save() / saveSync() calls become no-ops until enable() is re-entered
  // (clearSession's disable→enable cycle is the canonical reset path).
  // Without this, a constrained tab would emit one PersistenceError per
  // debounce tick for as long as the user kept mutating state.
  private quotaExceeded = false;
  // A session record past the size the browser takes in one value fails at
  // every try, after a copy of all its values, until it holds fewer of them.
  // What it holds many of are the values of vector columns, the table's and
  // the undo steps': `sizeRevision` counts the changes that can let some go,
  // and `tooLargeAt` is the count such a failed record was made at, whose
  // like is not tried again.
  private sizeRevision = 0;
  private tooLargeAt: number | null = null;
  // As for the quota, for the annotations record alone: a `QuotaExceededError` on
  // it, or a second failed write of it in a row, holds the annotations
  // back. It is reported once, and saves then go without annotations — the
  // session record keeps saving, and `SessionStore` keeps it naming the
  // annotations that landed before. A million annotations can outgrow a quota
  // the rest of the session fits in many times over, and a write that fails
  // for the annotations themselves (a value that cannot be cloned, or one
  // past a browser's limits) fails again: retrying would serialize them all
  // at every save to no end. A single failure is retried by the next save,
  // as a dropped connection's is no fault of the annotations.
  private annotationsHeldBack = false;
  /** Failed writes of the annotations record in a row, other than over the quota. */
  private annotationsFailures = 0;
  /** Asynchronous saves under way: a flush writes the state they were writing, and newer, at once. */
  private inFlight = 0;
  /**
   * The lazy snapshots of the asynchronous saves under way, which a
   * `SessionStore` takes the annotations of only when it writes them;
   * {@link settleAnnotations} makes them take them at once.
   */
  private readonly saving = new Set<SessionSnapshot>();
  /** The annotations' file a custom store is handed, the same while they do not change. */
  private readonly annotationFiles = new AnnotationFileCache();

  constructor(
    private state: TableState,
    private store: SessionStore,
    options: AutoSaveOptions = {},
  ) {
    this.debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
    this.undoManager = options.undoManager;
    this.presetManager = options.presetManager;
    this.annotationStore = options.annotationStore;
    this.onError = options.onError;
  }

  /** Subscribe to all persistent state signals and begin auto-saving. */
  enable(): void {
    if (this.destroyed) return;
    // Idempotent: repeated enable() calls without an intervening disable()
    // are a no-op. A prior disable() + re-enable() could race on in-flight
    // signal notifications; leaving existing subscriptions in place avoids
    // that window.
    if (this.unsubscribes.length > 0) return;

    // A fresh enable() (after disable() or first activation) resets the
    // quota circuit-breakers. clearSession() runs disable→delete→enable, so
    // this naturally re-arms saves after the consumer freed up space.
    this.quotaExceeded = false;
    this.tooLargeAt = null;
    this.annotationsHeldBack = false;
    this.annotationsFailures = 0;

    const signals = [
      this.state.filters,
      this.state.sortColumns,
      this.state.visibleColumns,
      this.state.columnOrder,
      this.state.columnWidths,
      this.state.pinnedColumns,
      this.state.hiddenColumnInfo,
      this.state.columnHeaderTooltips,
    ];

    for (const signal of signals) {
      this.unsubscribes.push(signal.subscribe(() => this.scheduleSave()));
    }
    this.unsubscribes.push(
      this.state.derivedColumns.subscribe(() => {
        this.sizeRevision++;
        this.scheduleSave();
      }),
    );

    // The fingerprint of the data, asked for with the session's first vector
    // column or annotation, can land after the save those scheduled.
    const sessionData = sessionDataOf(this.state);
    this.unsubscribes.push(sessionData.subscribe(() => this.scheduleSave()));

    // Subscribe to preset changes
    if (this.presetManager) {
      this.unsubscribes.push(this.presetManager.presets.subscribe(() => this.scheduleSave()));
    }

    // Subscribe to annotation-store changes. The store's `on('change', …)`
    // API returns a plain unsubscribe function matching our signal contract.
    // `filterChanged` toggles are visual-only but persisted in the snapshot
    // (annotationSeverityFilter), so they need to schedule a save too: one
    // that leaves the annotations record alone, their content unchanged.
    if (this.annotationStore) {
      this.unsubscribes.push(
        this.annotationStore.on('change', ({ kind }) => {
          if (kind !== 'filterChanged') this.annotationFiles.drop();
          this.scheduleSave();
        }),
      );
    }

    // Subscribe to undo/redo stack changes so stacks are saved even when
    // an undo/redo happens to produce the same state (equality guards skip
    // signal notifications, but the stacks themselves have changed).
    const undoManager = this.undoManager;
    if (undoManager) {
      const onStacksChange = (): void => {
        // Cleared. An undo of the only step leaves it to redo.
        if (!undoManager.canUndo && !undoManager.canRedo) this.sizeRevision++;
        this.scheduleSave();
      };
      this.unsubscribes.push(undoManager.canUndoSignal.subscribe(onStacksChange));
      this.unsubscribes.push(undoManager.canRedoSignal.subscribe(onStacksChange));
    }

    // If the undo/redo stacks already have entries (e.g., restored from a
    // previous session), schedule an immediate save so the stacks are
    // re-persisted even if the user refreshes without making any new changes.
    // So with what the restore found the stored session to lack.
    if (
      (this.undoManager && (this.undoManager.canUndo || this.undoManager.canRedo)) ||
      sessionData.get().unsaved
    ) {
      this.scheduleSave();
    }

    // Flush pending saves on page hide / unload so refreshes don't lose state.
    // A browser aborts the IDB transactions a page leaves uncommitted, so
    // saveSync() enqueues its writes and commits them in the same call.
    this.boundOnVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        this.flushPendingSave();
      }
    };
    this.boundOnBeforeUnload = () => this.flushPendingSave();

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', this.boundOnVisibilityChange);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('beforeunload', this.boundOnBeforeUnload);
    }
  }

  /** Unsubscribe from all signals and flush any pending save. */
  disable(): void {
    // Flush any pending debounced save before tearing down. Without this,
    // a beforeunload handler that triggers destroy() (and therefore
    // disable()) ahead of AutoSave's own flushPendingSave handler would
    // silently drop in-flight state. That happens whenever a consumer
    // registers `window.addEventListener('beforeunload', …)` synchronously
    // at module load — its handler runs before createDataTable's async
    // init reaches enable() and wires up AutoSave's own flush.
    this.disableWith('saveSync');
  }

  /**
   * {@link disable}, with the debounced save pending, if any, written
   * through the asynchronous save (`'save'`), whose writes of a million
   * annotations take many short tasks, through the synchronous one
   * (`'saveSync'`), as a page being hidden needs, or dropped (`'drop'`).
   * `'saveSync'` also writes, while enabled, the state of an asynchronous
   * save under way, which the page could take with it: not once disabled,
   * as `clearSession` leaves it, whose saves under way are for a session
   * going. `loadData` saves the data it replaces asynchronously, and
   * `clearSession`, which deletes the session, drops it.
   *
   * @internal
   */
  disableWith(pending: 'save' | 'saveSync' | 'drop'): void {
    const scheduled = this.timer !== null;
    const enabled = this.unsubscribes.length > 0;
    this.clearTimer();
    try {
      if (pending === 'save' && scheduled) this.save();
      if (pending === 'saveSync' && (scheduled || (enabled && this.inFlight > 0))) this.saveSync();
    } finally {
      for (const unsub of this.unsubscribes) {
        unsub();
      }
      this.unsubscribes = [];
      this.clearTimer();
      this.annotationFiles.drop();

      if (this.boundOnVisibilityChange && typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', this.boundOnVisibilityChange);
      }
      if (this.boundOnBeforeUnload && typeof window !== 'undefined') {
        window.removeEventListener('beforeunload', this.boundOnBeforeUnload);
      }
      this.boundOnVisibilityChange = null;
      this.boundOnBeforeUnload = null;
    }
  }

  /**
   * If a debounced save is pending, or an asynchronous one is under way,
   * save now, synchronously: the state they would write, and newer. Uses
   * SessionStore.saveSync() to enqueue the IDB write without yielding to the
   * microtask queue — critical during beforeunload/visibilitychange where an
   * async await may be skipped by the browser during page teardown, and a
   * save under way may not get to write its session record.
   */
  flushPendingSave(): void {
    if (this.timer !== null || this.inFlight > 0) {
      this.clearTimer();
      this.saveSync();
    }
  }

  /**
   * Have the asynchronous saves under way take their annotations now, if
   * they have not yet: before the annotation store is emptied for other
   * data, which would leave them none to write.
   *
   * @internal
   */
  settleAnnotations(): void {
    settleSnapshotAnnotations(this.saving);
  }

  /** Permanently disable auto-save and clean up. */
  destroy(): void {
    this.disable();
    this.destroyed = true;
  }

  private scheduleSave(): void {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      this.save();
    }, this.debounceMs);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  /** Whether a save can do something: there is a table to save, and nothing stopped its saves. */
  private canSave(): boolean {
    return (
      !this.destroyed &&
      !this.quotaExceeded &&
      this.tooLargeAt !== this.sizeRevision &&
      this.state.tableName.get() != null &&
      !isUnsavedTable(this.store, this.state)
    );
  }

  private save(): void {
    if (!this.canSave()) return;

    const sizeRevision = this.sizeRevision;
    const lazy = this.lazy();
    let snapshot: SessionSnapshot;
    try {
      snapshot = this.snapshot(lazy);
    } catch (cause) {
      this.reportError(cause);
      return;
    }
    this.inFlight++;
    if (lazy) this.saving.add(snapshot);
    const settle = (): void => {
      this.inFlight--;
      this.saving.delete(snapshot);
    };
    try {
      const result = this.store.save(snapshot) as unknown as Promise<void> | void;
      if (result && typeof result.then === 'function') {
        result.then(
          () => {
            settle();
            this.annotationsFailures = 0;
          },
          (cause: unknown) => {
            settle();
            this.reportError(cause, sizeRevision);
          },
        );
      } else {
        settle();
      }
    } catch (cause) {
      settle();
      this.reportError(cause, sizeRevision);
    }
  }

  /**
   * Synchronous save for page lifecycle handlers.
   * Uses SessionStore.saveSync() to avoid async yield during page teardown.
   */
  private saveSync(): void {
    if (!this.canSave()) return;

    try {
      this.store.saveSync(this.snapshot(this.lazy()));
    } catch (cause) {
      this.reportError(cause);
    }
  }

  /**
   * Whether to hand the store lazy snapshots, whose annotations' file it
   * takes only to write it: a `SessionStore` as this version wrote it. One
   * whose `save` or `saveSync` is another's (a subclass's, a wrapper) may
   * copy the snapshot after its annotations changed, which would lose them.
   */
  private lazy(): boolean {
    return savesAsWritten(this.store);
  }

  private snapshot(lazy: boolean): SessionSnapshot {
    return snapshotFromState(
      this.state,
      this.undoManager,
      this.presetManager,
      this.annotationStore,
      {
        annotations: !this.annotationsHeldBack,
        lazyAnnotations: lazy,
        // Another store gets the file as it is now, the same object from
        // save to save while the annotations do not change.
        ...(lazy ? {} : { annotationFiles: this.annotationFiles }),
      },
    );
  }

  /** Report a failed save, of a record made at `sizeRevision`, and stop what would fail again. */
  private reportError(cause: unknown, sizeRevision = this.sizeRevision): void {
    const code = cause instanceof PersistenceError ? cause.code : classifyPersistenceFailure(cause);
    // Trip the circuit-breaker BEFORE invoking onError so a synchronous
    // handler that re-enters AutoSave sees the latched flag.
    if (isAnnotationsWriteFailure(cause)) {
      // Reported already: a save that was in flight when it tripped.
      if (this.annotationsHeldBack) return;
      if (code === 'PERSISTENCE_QUOTA_EXCEEDED') {
        this.annotationsHeldBack = true;
      } else if (++this.annotationsFailures > 1) {
        // The first was reported; the same failure again is no accident.
        this.annotationsHeldBack = true;
        return;
      }
    } else if (code === 'PERSISTENCE_QUOTA_EXCEEDED') {
      this.quotaExceeded = true;
    } else if (isTooLargeToStore(cause)) {
      // Reported already: a save that was in flight when the first failed.
      if (this.tooLargeAt === sizeRevision) return;
      this.tooLargeAt = sizeRevision;
    }
    if (!this.onError) return;
    const err =
      cause instanceof PersistenceError
        ? cause
        : new PersistenceError(cause instanceof Error ? cause.message : String(cause), {
            code,
            cause,
          });
    this.onError(err);
  }
}
