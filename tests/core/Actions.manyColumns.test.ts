/**
 * `hideColumns` and `showColumns` hide and show many columns in one update.
 * A loop over `hideColumn` was the only way to: on a table of 1,000 columns it
 * drew the header row and the row of hidden columns 980 times, which blocked
 * the page for 7 s, and as undo keeps 50 steps, it could bring back only 50.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { StateActions } from '@/core/Actions';
import { createTableState, initializeColumnsFromSchema, type TableState } from '@/core/State';
import { UndoManager } from '@/core/UndoManager';
import type { ColumnSchema } from '@/core/types';

const schemaOf = (names: readonly string[]): ColumnSchema[] =>
  names.map((name) => ({ name, type: 'integer', nullable: false, originalType: 'INTEGER' }));

const bridge = {
  query: vi.fn().mockResolvedValue([]),
  clearQueryCache: vi.fn(),
} as unknown as ConstructorParameters<typeof StateActions>[1];

function table(names: readonly string[] = ['a', 'b', 'c', 'd', 'e']) {
  const state = createTableState();
  initializeColumnsFromSchema(state, schemaOf(names));
  const undo = new UndoManager();
  return { state, undo, actions: new StateActions(state, bridge, undo) };
}

/** What a hide or a show writes. */
const layout = ({ visibleColumns, columnOrder, hiddenColumnInfo }: TableState) => ({
  visible: visibleColumns.get(),
  order: columnOrder.get(),
  hidden: [...hiddenColumnInfo.get()],
});

let t: ReturnType<typeof table>;
beforeEach(() => {
  t = table();
});

describe('hideColumns', () => {
  it('hides the columns as hideColumn does, one after the other', () => {
    const loop = table();
    for (const name of ['b', 'c', 'e']) loop.actions.hideColumn(name);
    t.actions.hideColumns(['b', 'c', 'e']);
    expect(t.state.visibleColumns.get()).toEqual(['a', 'd']);
    expect(layout(t.state)).toEqual(layout(loop.state));
  });

  it('writes the visible columns once, and is one undo entry', async () => {
    const written = vi.fn();
    t.state.visibleColumns.subscribe(written);
    written.mockClear();
    t.actions.hideColumns(['b', 'c', 'd', 'e']);
    expect(written).toHaveBeenCalledTimes(1);

    expect(await t.actions.undo()).toBe(true);
    expect(t.state.visibleColumns.get()).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(t.state.hiddenColumnInfo.get().size).toBe(0);
    expect(t.undo.canUndo).toBe(false);
  });

  it('keeps one column visible: the last named, when all of them are', () => {
    t.actions.hideColumns(['e', 'd', 'c', 'b', 'a']);
    expect(t.state.visibleColumns.get()).toEqual(['a']);
    t.actions.hideColumns(['a']);
    expect(t.state.visibleColumns.get()).toEqual(['a']);
  });

  it('skips a name given twice, of a hidden column or of none', () => {
    t.actions.hideColumn('b');
    const info = t.state.hiddenColumnInfo.get().get('b');
    t.actions.hideColumns(['b', 'c', 'c', 'nowhere']);
    expect(t.state.visibleColumns.get()).toEqual(['a', 'd', 'e']);
    expect(t.state.hiddenColumnInfo.get().get('b')).toBe(info);
    expect([...t.state.hiddenColumnInfo.get().keys()]).toEqual(['b', 'c']);
  });
});

describe('showColumns', () => {
  it('puts each back where it was, in whatever order they are named', () => {
    t.actions.hideColumns(['b', 'c', 'd']);
    t.actions.showColumns(['d', 'b', 'c']);
    expect(layout(t.state)).toEqual(layout(table().state));
    t.actions.hideColumns(['b', 'c', 'd']);
    t.actions.showColumns(['b', 'd']);
    expect(t.state.visibleColumns.get()).toEqual(['a', 'b', 'd', 'e']);
    expect([...t.state.hiddenColumnInfo.get().keys()]).toEqual(['c']);
  });

  it('writes the visible columns once, and is one undo entry', async () => {
    t.actions.hideColumns(['b', 'c', 'd']);
    const hidden = layout(t.state);
    const written = vi.fn();
    t.state.visibleColumns.subscribe(written);
    written.mockClear();
    t.actions.showColumns(['b', 'c', 'd']);
    expect(written).toHaveBeenCalledTimes(1);

    expect(await t.actions.undo()).toBe(true);
    expect(layout(t.state)).toEqual(hidden);
  });

  it('keeps pinned columns first', () => {
    t.actions.hideColumns(['a', 'c']);
    t.actions.toggleColumnPin('d');
    t.actions.toggleColumnPin('c');
    t.actions.showColumns(['a', 'c']);
    expect(t.state.visibleColumns.get()).toEqual(['d', 'c', 'a', 'b', 'e']);
    expect(t.state.columnOrder.get()).toEqual(['d', 'c', 'a', 'b', 'e']);
  });

  it('skips a name given twice, of a visible column or of none', () => {
    t.actions.hideColumn('b');
    t.actions.showColumns(['b', 'a', 'b', 'nowhere']);
    expect(layout(t.state)).toEqual(layout(table().state));
  });
});

it('adds no undo entry where there is nothing to hide or show', () => {
  t.actions.hideColumns([]);
  t.actions.hideColumns(['nowhere']);
  t.actions.showColumns([]);
  t.actions.showColumns(['a', 'nowhere']);
  expect(t.undo.canUndo).toBe(false);
});

it('brings back any layout, hidden in any order', () => {
  // A small generator of its own, so that a failure can be run again.
  let seed = 7;
  const random = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below;
  const shuffled = (names: readonly string[]) =>
    names
      .map((name) => [random(1e6), name] as const)
      .sort(([a], [b]) => a - b)
      .map(([, name]) => name);
  const names = Array.from({ length: 12 }, (_, i) => `c${i}`);
  for (let round = 0; round < 300; round++) {
    const made = table(names);
    made.actions.setColumnOrder(shuffled(names));
    for (const name of names.slice(0, random(3))) made.actions.toggleColumnPin(name);
    const before = layout(made.state);
    const hidden = shuffled(names).slice(0, 1 + random(11));
    for (let at = 0; at < hidden.length;) {
      const count = 1 + random(4);
      made.actions.hideColumns(hidden.slice(at, at + count));
      at += count;
    }
    expect(made.state.visibleColumns.get()).toHaveLength(names.length - hidden.length);
    made.actions.showColumns(shuffled(hidden));
    expect(layout(made.state), `round ${round}`).toEqual(before);
  }
});
