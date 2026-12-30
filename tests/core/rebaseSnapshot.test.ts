/**
 * `rebaseSnapshot`: a snapshot of a state edited since `from`, as it would be
 * had the edits been made to `onto`. How an undo, a redo or a reset keeps the
 * edits made while DuckDB rebuilds the derived columns.
 */
import { describe, expect, it } from 'vitest';

import { rebaseSnapshot, type StateSnapshot } from '@/core/UndoManager';
import type { Filter } from '@/core/types';

/** A snapshot of a table that shows `columns`, those of `derived` derived. */
function snapshot(columns: string[], derived: string[], rest: Partial<StateSnapshot> = {}) {
  return {
    filters: [],
    sortColumns: [],
    visibleColumns: columns,
    columnOrder: columns,
    columnWidths: new Map(),
    pinnedColumns: [],
    hiddenColumnInfo: new Map(),
    derivedColumns: derived.map((name) => ({ kind: 'expression', name, expression: '1' })),
    ...rest,
  } as StateSnapshot;
}

const range = (column: string, min: number): Filter => ({ type: 'range', column, min });

describe('rebaseSnapshot', () => {
  const from = snapshot(['a', 'b', 'c'], []);
  const onto = snapshot(['a', 'x', 'b', 'c'], ['x']);

  it('is `onto` for a state no edit changed, and `edited` for a step that changed nothing', () => {
    expect(rebaseSnapshot(from, from, onto)).toEqual(onto);
    const edited = snapshot(['c', 'a'], [], {
      columnOrder: ['c', 'a', 'b'],
      pinnedColumns: ['c'],
      filters: [range('a', 1)],
      columnWidths: new Map([['a', 90]]),
    });
    expect(rebaseSnapshot(edited, from, from)).toEqual(edited);
  });

  it('puts a column the step brings back beside its neighbour, in an order the edit gave', () => {
    const edited = snapshot(['c', 'b', 'a'], []);
    const { visibleColumns, columnOrder } = rebaseSnapshot(edited, from, onto);
    expect(visibleColumns).toEqual(['c', 'x', 'b', 'a']);
    expect(columnOrder).toEqual(['c', 'x', 'b', 'a']);
  });

  it('does not bring back a column hidden meanwhile, beside which the step puts one', () => {
    const edited = snapshot(['a', 'c'], [], {
      columnOrder: ['a', 'b', 'c'],
      hiddenColumnInfo: new Map([['b', { column: 'b', leftNeighbor: 'a', rightNeighbor: 'c' }]]),
    });
    const rebased = rebaseSnapshot(edited, from, onto);
    expect(rebased.visibleColumns).toEqual(['a', 'x', 'c']);
    expect(rebased.columnOrder).toEqual(['a', 'x', 'b', 'c']);
    expect([...rebased.hiddenColumnInfo.keys()]).toEqual(['b']);
  });

  it('shows a column shown meanwhile, and hides again one the step hides', () => {
    const hidden = (names: string[]) =>
      new Map(
        names.map((name) => [name, { column: name, leftNeighbor: null, rightNeighbor: 'x' }]),
      );
    const start = snapshot(['a', 'x', 'c'], ['x'], {
      columnOrder: ['a', 'x', 'b', 'c'],
      hiddenColumnInfo: hidden(['b']),
    });
    const target = snapshot(['a'], [], {
      columnOrder: ['a', 'b', 'c'],
      hiddenColumnInfo: hidden(['b', 'c']),
    });
    const edited = snapshot(['a', 'x', 'b', 'c'], ['x']);
    const rebased = rebaseSnapshot(edited, start, target);
    expect(rebased.visibleColumns).toEqual(['a', 'b']);
    // Beside no column the step removed, which `showColumn` would look for.
    expect([...rebased.hiddenColumnInfo]).toEqual([
      ['c', { column: 'c', leftNeighbor: null, rightNeighbor: null }],
    ]);
  });

  it('keeps the pinned columns first, the ones pinned meanwhile and the ones put back', () => {
    const edited = snapshot(['c', 'a', 'b'], [], { pinnedColumns: ['c'] });
    const target = snapshot(['x', 'a', 'b', 'c'], ['x'], { pinnedColumns: ['x'] });
    const rebased = rebaseSnapshot(edited, from, target);
    expect(rebased.columnOrder).toEqual(['c', 'x', 'a', 'b']);
    expect(rebased.pinnedColumns).toEqual(['c', 'x']);
  });

  it('takes the filters, sort and widths of the columns the step changes, and the edits’ for the rest', () => {
    const start = snapshot(['a', 'b', 'x'], ['x'], {
      filters: [range('x', 1), range('b', 1)],
      sortColumns: [{ column: 'x', direction: 'asc' }],
      columnWidths: new Map([['x', 90]]),
    });
    const target = snapshot(['a', 'b', 'y'], ['y'], {
      filters: [range('y', 1), range('b', 1)],
      sortColumns: [{ column: 'y', direction: 'asc' }],
      columnWidths: new Map([['y', 90]]),
    });
    const edited: StateSnapshot = {
      ...start,
      filters: [range('x', 5), range('a', 1), range('a', 2)],
      sortColumns: [{ column: 'a', direction: 'desc' }, ...start.sortColumns],
      columnWidths: new Map([
        ['x', 200],
        ['a', 120],
      ]),
    };
    const rebased = rebaseSnapshot(edited, start, target);
    // A preset may hold two filters on a column; the one on `b` was removed.
    expect(rebased.filters).toEqual([range('a', 1), range('a', 2), range('y', 1)]);
    expect(rebased.sortColumns).toEqual([
      { column: 'a', direction: 'desc' },
      { column: 'y', direction: 'asc' },
    ]);
    expect(rebased.columnWidths).toEqual(
      new Map([
        ['a', 120],
        ['y', 90],
      ]),
    );
    expect(rebased.derivedColumns).toBe(target.derivedColumns);
  });

  it('takes the filters of a column the step retypes', () => {
    const start = snapshot(['a', 'x'], ['x']);
    const edited = { ...start, filters: [range('x', 5), range('a', 5)] };
    const target = { ...start, filters: [range('x', 1)] };
    expect(rebaseSnapshot({ ...edited }, start, start, new Set(['x'])).filters).toEqual([
      range('a', 5),
    ]);
    expect(rebaseSnapshot(edited, start, target, new Set(['x'])).filters).toEqual([
      range('a', 5),
      range('x', 1),
    ]);
  });
});
