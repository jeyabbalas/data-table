/**
 * Undo recorder
 *
 * The one owner of the question whether a change of the state gets an undo
 * entry. `StateActions` says what it is about to do, and the rules are here:
 *
 * - An edit is recorded as the state before it. Not so one made inside
 *   {@link UndoRecorder.unrecorded}: what listeners change in reaction to a
 *   pin, a preset or an undo is part of that.
 * - A column-layout gesture is one entry, pushed as it ends, if it changed
 *   anything.
 * - Nothing is recorded while a load is under way.
 * - An edit made while an undo, a redo or a reset waits for DuckDB is recorded
 *   after that step, once it has landed.
 * - A derived-column change is recorded once DuckDB has made it, whatever
 *   gesture is open.
 */

import { derivedTypeChanged } from '../filters/brokenFilters';
import { numbersThatFit } from '../filters/typedNumbers';
import { batch } from './Signal';
import type { TableState } from './State';
import type { ColumnSchema } from './types';
import {
  applySnapshot,
  captureSnapshot,
  derivedColumnsEqual,
  rebaseSnapshot,
  snapshotsEqual,
} from './UndoManager';
import type { StateSnapshot, UndoManager } from './UndoManager';

export class UndoRecorder {
  /** Work that {@link unrecorded} was given is running. */
  private suppressed = false;
  private gestureOpen = false;
  /**
   * The state the open gesture began on. `null` when none is open, and for
   * one that began on data a load or a clear has replaced since.
   */
  private gestureStart: StateSnapshot | null = null;
  /**
   * The undo entries of the edits made while an undo, a redo or a reset waits
   * for DuckDB, `null` while none does; see {@link landStep}.
   */
  private held: StateSnapshot[] | null = null;

  /**
   * @param stacks - Where the entries go. Without it there is no undo, and a
   *   gesture can still be cancelled.
   * @param loading - Whether a load is under way.
   */
  constructor(
    private readonly state: TableState,
    private readonly stacks: UndoManager | undefined,
    private readonly loading: () => boolean,
  ) {}

  // =========================================
  // Edits
  // =========================================

  /** Record the state as it is, before an edit changes it. */
  record(): void {
    if (!this.stacks || this.suppressed || this.gestureOpen) return;
    this.push(captureSnapshot(this.state));
  }

  /**
   * Push the undo entry of an edit. Not while a load is under way: the entry
   * would hold the data it replaces, or the empty table before the new data,
   * and undoing it would blank the grid. While an undo, a redo or a reset
   * waits for DuckDB, the entry waits for the step to land.
   */
  private push(entry: StateSnapshot): void {
    if (this.loading()) return;
    if (this.held) this.held.push(entry);
    else this.stacks?.push(entry);
  }

  /**
   * Record the state a derived-column change is about to update, once its
   * DuckDB work has succeeded. Captured then rather than when the change was
   * asked for: an edit made meanwhile, such as a filter added while a vector
   * add ran, has an undo entry of its own, and undoing the change keeps it.
   * No load is under way then: a change that one overtook has ended before.
   */
  recordDerivedChange(): void {
    if (this.stacks && !this.suppressed) this.stacks.push(captureSnapshot(this.state));
  }

  /** Run `work`, whose changes to the state push no undo entries. */
  unrecorded<T>(work: () => T): T {
    const { suppressed } = this;
    this.suppressed = true;
    try {
      return work();
    } finally {
      this.suppressed = suppressed;
    }
  }

  // =========================================
  // Column-layout gestures
  // =========================================

  /** Open a gesture. One that is open goes on, from the state it began on. */
  beginGesture(): void {
    if (this.gestureOpen) return;
    // In a load there is no state to go back to: see {@link clear}.
    this.gestureStart = this.loading() ? null : captureSnapshot(this.state);
    this.gestureOpen = true;
  }

  /** Close the gesture, with one entry for all of it, if it changed anything. */
  endGesture(): void {
    const start = this.closeGesture();
    if (!this.stacks || !start) return;
    if (snapshotsEqual(start, captureSnapshot(this.state))) return;
    this.push(start);
  }

  /** Close the gesture, and go back to the state it began on. */
  cancelGesture(): void {
    const start = this.closeGesture();
    if (start) applySnapshot(this.state, start);
  }

  private closeGesture(): StateSnapshot | null {
    const start = this.gestureStart;
    this.gestureStart = null;
    this.gestureOpen = false;
    return start;
  }

  // =========================================
  // Undo, redo and reset
  // =========================================

  /**
   * The state an undo, a redo or a reset starts from. With a column-layout
   * gesture open, that is the state the gesture opened on: what it has
   * changed so far is an edit with no undo entry yet, which the step keeps.
   */
  stepStart(): StateSnapshot {
    const current = captureSnapshot(this.state);
    const gesture = this.gestureStart;
    return gesture && derivedColumnsEqual(gesture.derivedColumns, current.derivedColumns)
      ? gesture
      : current;
  }

  /** From here on, entries wait for the step to land. */
  holdEntries(): void {
    this.held = [];
  }

  /** The step is over, landed or not: entries wait no more. */
  releaseEntries(): void {
    this.held = null;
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
  landStep(
    from: StateSnapshot,
    typesBefore: readonly ColumnSchema[],
    apply: () => void,
    beforeEntries?: () => void,
  ): void {
    const entries = this.held ?? [];
    this.held = null;
    // The step has set the derived columns already, and no edit does.
    const now = { ...captureSnapshot(this.state), derivedColumns: from.derivedColumns };
    this.unrecorded(() =>
      batch(() => {
        apply();
        const gesture = this.gestureStart;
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
        if (gesture) this.gestureStart = rebase(gesture);
        applySnapshot(this.state, rebase(now));
        entries.splice(0, entries.length, ...entries.map(rebase));
      }),
    );
    beforeEntries?.();
    if (entries.length === 0) return;
    const landed = captureSnapshot(this.state);
    entries.forEach((entry, i) => {
      if (!snapshotsEqual(entry, entries[i + 1] ?? landed)) this.stacks?.push(entry);
    });
  }

  // =========================================
  // New data
  // =========================================

  /**
   * Forget the entries, which hold the data that goes. The state an open
   * gesture began on is of that data too: the rest of the gesture has no undo
   * entry, nor anything to go back to.
   */
  clear(): void {
    this.gestureStart = null;
    this.stacks?.clear();
  }

  /** What {@link clear} forgets, to be given back by the function returned. */
  capture(): () => void {
    const start = this.gestureStart;
    const stacks = this.stacks?.getStacks();
    return () => {
      if (this.gestureOpen) this.gestureStart = start;
      if (stacks) this.stacks?.loadStacks(stacks.undoStack, stacks.redoStack);
    };
  }
}
