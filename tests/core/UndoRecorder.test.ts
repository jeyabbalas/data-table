/**
 * Which changes of the state get an undo entry, and when it is pushed: the
 * rules that `StateActions` leaves to its `UndoRecorder`, without a table.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { createTableState, initializeColumnsFromSchema, type TableState } from '@/core/State';
import type { ColumnSchema, Filter } from '@/core/types';
import { applySnapshot, UndoManager } from '@/core/UndoManager';
import { UndoRecorder } from '@/core/UndoRecorder';
import type { DerivedColumnDef } from '@/derived/types';

const column = (name: string, type: ColumnSchema['type'] = 'integer'): ColumnSchema => ({
  name,
  type,
  nullable: true,
  originalType: type === 'integer' ? 'INTEGER' : 'VARCHAR',
});
const SCHEMA = [column('a'), column('b')];
const DERIVED: DerivedColumnDef = { kind: 'expression', name: 'd', expression: 'a + 1' };

let state: TableState;
let stacks: UndoManager;
let loading: boolean;
let recorder: UndoRecorder;

beforeEach(() => {
  state = createTableState();
  initializeColumnsFromSchema(state, SCHEMA);
  stacks = new UndoManager();
  loading = false;
  recorder = new UndoRecorder(state, stacks, () => loading);
});

// What an action does: say so, then change the state.
const filter = (name: string): Filter => ({ type: 'not-null', column: name });
function addFilter(name: string): void {
  recorder.record();
  state.filters.set([...state.filters.get(), filter(name)]);
}
const setWidth = (name: string, width: number) =>
  state.columnWidths.set(new Map(state.columnWidths.get()).set(name, width));

/** The filters, by name, and the widths of each undo entry, the oldest first. */
const entries = () =>
  stacks.getStacks().undoStack.map(({ filters, columnWidths }) => shown(filters, columnWidths));
const now = () => shown(state.filters.get(), state.columnWidths.get());
function shown(filters: readonly Filter[], widths: ReadonlyMap<string, number>): string {
  return [
    ...filters.map((f) => f.column).sort(),
    ...[...widths].map(([name, width]) => `${name}=${width}`),
  ].join(' ');
}

describe('an edit', () => {
  it('is recorded as the state before it', () => {
    addFilter('a');
    addFilter('b');
    expect(entries()).toEqual(['', 'a']);
  });

  it('is not recorded in unrecorded work, until the outermost of it ends, by an error too', () => {
    const work = recorder.unrecorded(() => {
      recorder.unrecorded(() => addFilter('a'));
      addFilter('b');
      return 'done';
    });
    expect(work).toBe('done');
    expect(() =>
      recorder.unrecorded(() => {
        throw new Error('no');
      }),
    ).toThrow('no');
    expect(entries()).toEqual([]);
    addFilter('a');
    expect(entries()).toEqual(['a b']);
  });

  it('is not recorded while a load is under way', () => {
    loading = true;
    addFilter('a');
    loading = false;
    expect(entries()).toEqual([]);
  });

  it('needs no undo', () => {
    recorder = new UndoRecorder(state, undefined, () => loading);
    addFilter('a');
    recorder.recordDerivedChange();
    recorder.clear();
    expect(now()).toBe('a');
  });
});

describe('a column-layout gesture', () => {
  it('is one entry, the state it began on, whatever it changes', () => {
    setWidth('a', 90);
    recorder.beginGesture();
    setWidth('a', 120);
    addFilter('a');
    recorder.beginGesture(); // It is open: it goes on
    setWidth('b', 80);
    expect(entries()).toEqual([]);
    recorder.endGesture();
    expect(entries()).toEqual(['a=90']);
    addFilter('b');
    expect(entries()).toHaveLength(2);
  });

  it('has no entry when it changed nothing, or when none is open', () => {
    recorder.beginGesture();
    setWidth('a', 90);
    state.columnWidths.set(new Map());
    recorder.endGesture();
    setWidth('a', 90);
    recorder.endGesture();
    recorder.cancelGesture();
    expect(entries()).toEqual([]);
    expect(now()).toBe('a=90');
  });

  it('goes back to the state it began on when it is cancelled, without undo too', () => {
    for (const manager of [stacks, undefined]) {
      recorder = new UndoRecorder(state, manager, () => loading);
      setWidth('a', 90);
      recorder.beginGesture();
      setWidth('a', 120);
      recorder.cancelGesture();
      expect(now()).toBe('a=90');
      recorder.beginGesture();
      setWidth('a', 120);
      recorder.endGesture();
      expect(now()).toBe('a=120');
    }
    expect(entries()).toEqual(['a=90']);
  });

  it('has nothing to go back to, nor an entry, when it begins in a load', () => {
    loading = true;
    recorder.beginGesture();
    loading = false;
    setWidth('a', 90);
    addFilter('a');
    recorder.cancelGesture();
    expect(now()).toBe('a a=90');

    loading = true;
    recorder.beginGesture();
    loading = false;
    setWidth('a', 120);
    recorder.endGesture();
    expect(entries()).toEqual([]);
  });
});

describe('a derived-column change', () => {
  it('is recorded at once whatever gesture is open, and not in unrecorded work', () => {
    recorder.beginGesture();
    setWidth('a', 90);
    recorder.recordDerivedChange();
    expect(entries()).toEqual(['a=90']);
    recorder.unrecorded(() => recorder.recordDerivedChange());
    expect(entries()).toHaveLength(1);
  });
});

describe('an undo, a redo or a reset', () => {
  /** A step to `filters` on the columns `schema`, with `edits` made while DuckDB works. */
  function step(edits: () => void, filters: string[], schema = SCHEMA, before?: () => void): void {
    const from = recorder.stepStart();
    const typesBefore = state.schema.get();
    recorder.holdEntries();
    edits();
    expect(entries()).toEqual([]);
    recorder.landStep(
      from,
      typesBefore,
      () => {
        state.schema.set(schema);
        applySnapshot(state, { ...from, filters: filters.map(filter) });
        recorder.record(); // As a listener would
      },
      before,
    );
    recorder.releaseEntries();
  }

  it('lands as it is when nothing was edited meanwhile', () => {
    addFilter('a');
    stacks.clear();
    step(() => {}, ['b']);
    expect(now()).toBe('b');
    expect(entries()).toEqual([]);
  });

  it('keeps the edits made meanwhile, each with its entry, made to the state it leaves', () => {
    step(() => {
      addFilter('b');
      recorder.record();
      setWidth('b', 80);
    }, ['a']);
    expect(now()).toBe('a b b=80');
    expect(entries()).toEqual(['a', 'a b']);
  });

  it('keeps an edit that has no entry, such as a width set by code', () => {
    step(() => setWidth('b', 80), ['a']);
    expect(now()).toBe('a b=80');
    expect(entries()).toEqual([]);
  });

  it('leaves no entry for an edit that changes nothing in the state it leaves', () => {
    step(() => recorder.record(), ['a']);
    expect(entries()).toEqual([]);

    // A filter on a column the step gives another type goes, as it would fail
    const retyped = [column('a'), column('b', 'string')];
    step(() => addFilter('b'), ['a'], retyped);
    expect(now()).toBe('a');
    expect(entries()).toEqual([]);

    state.schema.set(SCHEMA);
    step(
      () => {
        addFilter('b');
        recorder.record();
        setWidth('a', 90);
        recorder.record();
      },
      ['a'],
      retyped,
    );
    expect(now()).toBe('a a=90');
    expect(entries()).toEqual(['a']);
  });

  it('does what comes before those entries before it pushes them, and then holds none', () => {
    let waiting: string[] | undefined;
    step(
      () => addFilter('b'),
      ['a'],
      SCHEMA,
      () => {
        waiting = entries();
        recorder.record();
      },
    );
    expect(waiting).toEqual([]);
    expect(entries()).toEqual(['a b', 'a']);
  });

  it('holds the entries no longer once it is over, landed or not', () => {
    recorder.holdEntries();
    addFilter('a');
    recorder.releaseEntries();
    addFilter('b');
    expect(entries()).toEqual(['a']);
  });

  it('starts from the state an open gesture began on, and the gesture goes on from the one it leaves', () => {
    recorder.beginGesture();
    setWidth('a', 120);
    expect(recorder.stepStart().columnWidths.size).toBe(0);
    step(() => {}, ['b']);
    expect(now()).toBe('b a=120');
    recorder.cancelGesture();
    expect(now()).toBe('b');
  });

  it('starts from the state as it is when a derived column has changed since the gesture began', () => {
    recorder.beginGesture();
    setWidth('a', 120);
    state.derivedColumns.set([DERIVED]);
    expect(recorder.stepStart().columnWidths.get('a')).toBe(120);
  });
});

describe('new data', () => {
  it('forgets the entries and the state an open gesture began on', () => {
    addFilter('a');
    recorder.beginGesture();
    recorder.clear();
    setWidth('a', 90);
    addFilter('b'); // Still part of the gesture
    recorder.endGesture();
    expect(entries()).toEqual([]);
    expect(now()).toBe('a b a=90');
  });

  it('gives both back when the load is refused, the gesture only if it is open yet', () => {
    addFilter('a');
    recorder.beginGesture();
    let giveBack = recorder.capture();
    recorder.clear();
    giveBack();
    expect(entries()).toEqual(['']);
    setWidth('a', 90);
    recorder.cancelGesture();
    expect(now()).toBe('a');

    recorder.beginGesture();
    giveBack = recorder.capture();
    recorder.clear();
    recorder.endGesture();
    giveBack();
    setWidth('a', 90);
    recorder.cancelGesture();
    expect(now()).toBe('a a=90');
  });
});
