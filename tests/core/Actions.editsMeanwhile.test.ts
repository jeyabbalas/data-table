/**
 * Edits made while an undo, a redo or a reset rebuilds the derived columns,
 * and while a load runs.
 *
 * The steps took the state, waited for DuckDB, then wrote their snapshot
 * over whatever the state was by then: a filter added meanwhile was shown,
 * then lost, with no undo entry to bring it back. And an edit made while a
 * load ran pushed the emptied state as an undo entry, which blanked the grid.
 */
import { describe, expect, it } from 'vitest';

import { StateActions } from '@/core/Actions';
import { createTableState, initializeColumnsFromSchema } from '@/core/State';
import { captureSnapshot, UndoManager, type StateSnapshot } from '@/core/UndoManager';

import { makeRowFetchBridge, type CapturedQuery } from '../helpers/rowFetchBridge';

/** Inline data, which the mock bridge does not read. */
const SOURCE = 'a\n1\n';
const NAMES = ['a', 'b', 'c', 'd'];

function setup() {
  const state = createTableState();
  const { bridge, queries } = makeRowFetchBridge();
  const undoManager = new UndoManager();
  const actions = new StateActions(
    state,
    bridge as unknown as ConstructorParameters<typeof StateActions>[1],
    undoManager,
  );
  bridge.loadData.mockImplementation(async () => loaded('t', NAMES));
  return { state, actions, undoManager, queries, bridge, answered: new Set<CapturedQuery>() };
}

type Harness = ReturnType<typeof setup>;

const loaded = (tableName: string, names: string[]) => ({
  tableName,
  rowCount: 3,
  columns: names,
  schema: names.map((name) => ({
    name,
    type: 'integer' as const,
    nullable: false,
    originalType: 'INTEGER',
  })),
});

async function drain(): Promise<void> {
  for (let i = 0; i < 12; i++) await Promise.resolve();
}

/** The DuckDB type the mock gives an expression: a date or a BIGINT for one that says so. */
function reply(sql: string): unknown[] {
  if (!/^DESCRIBE SELECT \(/.test(sql)) return [];
  const type = ['DATE', 'BIGINT'].find((name) => sql.includes(name)) ?? 'INTEGER';
  return [{ column_name: 'v', column_type: type }];
}

async function answerAll(h: Harness): Promise<void> {
  await drain();
  for (;;) {
    const query = h.queries.find((q) => !h.answered.has(q));
    if (!query) return;
    h.answered.add(query);
    query.deferred.resolve(reply(query.sql));
    await drain();
  }
}

const expression = (name: string, sql: string) =>
  ({ kind: 'expression', name, expression: sql }) as const;

async function run<T>(h: Harness, work: Promise<T>): Promise<T> {
  await answerAll(h);
  return work;
}

async function tableWithX2(): Promise<Harness> {
  const h = setup();
  await h.actions.loadData(SOURCE, { format: 'csv' });
  await run(h, h.actions.addDerivedColumn(expression('x2', 'a * 2')));
  return h;
}

/** Each step, ready to be asked for: what it does to `x2`, and how to start it. */
const STEPS = {
  undo: { before: tableWithX2, start: (h: Harness) => h.actions.undo(), derived: [] as string[] },
  redo: {
    before: async () => {
      const h = await tableWithX2();
      await run(h, h.actions.undo());
      return h;
    },
    start: (h: Harness) => h.actions.redo(),
    derived: ['x2'],
  },
  reset: { before: tableWithX2, start: (h: Harness) => h.actions.resetToInitial(), derived: [] },
};

const EDITS: Record<string, (h: Harness) => void> = {
  filter: (h) => h.actions.addFilter({ type: 'range', column: 'b', min: 1 }),
  sort: (h) => h.actions.toggleSort('c'),
  pin: (h) => h.actions.toggleColumnPin('c'),
  hide: (h) => h.actions.hideColumn('b'),
  reorder: (h) => h.actions.setColumnOrder(['c', 'a', 'b', 'd', 'x2']),
  resize: (h) => {
    h.actions.beginColumnWidthChange();
    h.actions.setColumnWidth('b', 300);
    h.actions.endColumnWidthChange();
  },
  preset: (h) =>
    h.actions.loadFilterPreset(
      [{ type: 'range', column: 'd', min: 2 }],
      [{ column: 'a', direction: 'desc' }],
    ),
  'pin, then a filter and a sort': (h) => {
    h.actions.toggleColumnPin('d');
    h.actions.addFilter({ type: 'range', column: 'a', min: 1 });
    h.actions.toggleSort('b');
  },
};

describe.each(Object.keys(STEPS) as (keyof typeof STEPS)[])('while a derived %s runs', (name) => {
  const { before, start, derived } = STEPS[name];

  /** The table after the step, and after each edit made once it had landed. */
  async function editedAfter(edit: (h: Harness) => void) {
    const h = await before();
    expect(await run(h, start(h))).toBe(true);
    const landed = captureSnapshot(h.state);
    edit(h);
    return { landed, edited: captureSnapshot(h.state), depth: h.undoManager.undoDepth };
  }

  it.each(Object.entries(EDITS))('a %s is kept, with its own undo entry', async (_what, edit) => {
    const expected = await editedAfter(edit);
    const h = await before();
    const step = start(h);
    await drain();
    edit(h);
    const shown = h.state.filters.get();
    expect(await run(h, step)).toBe(true);

    expect(h.state.derivedColumns.get().map((def) => def.name)).toEqual(derived);
    expect(captureSnapshot(h.state)).toEqual(expected.edited);
    // The charts and the grid read the filters again for a new list only.
    expect(h.state.filters.get()).toEqual(shown);
    expect(h.undoManager.undoDepth).toBe(expected.depth);
    expect(h.undoManager.canRedo).toBe(false);

    const entries = expected.depth - (name === 'redo' ? 1 : 0);
    for (let i = 0; i < entries; i++) expect(await run(h, h.actions.undo())).toBe(true);
    // The edits are undone, and the step is not.
    expect(captureSnapshot(h.state)).toEqual(expected.landed);
    for (let i = 0; i < entries; i++) expect(await run(h, h.actions.redo())).toBe(true);
    expect(captureSnapshot(h.state)).toEqual(expected.edited);
  });

  it('nothing else changes: no entry, and the redo stays', async () => {
    const h = await before();
    const { undoDepth, redoDepth } = h.undoManager;
    await run(h, start(h));
    const change = { undo: [-1, 1], redo: [1, -1], reset: [-undoDepth, -redoDepth] }[name]!;
    expect(h.undoManager.undoDepth).toBe(undoDepth + change[0]!);
    expect(h.undoManager.redoDepth).toBe(redoDepth + change[1]!);
  });

  it.each<[string, (h: Harness) => void, (h: Harness) => void]>([
    ['ends in it', () => {}, (h) => h.actions.endColumnWidthChange()],
    ['ends after it', (h) => h.actions.endColumnWidthChange(), () => {}],
  ])('a resize begun before it that %s is one entry that spares x2', async (_w, after, during) => {
    const h = await before();
    h.actions.beginColumnWidthChange();
    h.actions.setColumnWidth('b', 200);
    const step = start(h);
    await drain();
    h.actions.setColumnWidth('b', 300);
    during(h);
    expect(await run(h, step)).toBe(true);
    after(h);
    expect(h.state.columnWidths.get().get('b')).toBe(300);
    const names = [...h.state.visibleColumns.get()];

    expect(h.undoManager.undoDepth).toBe(name === 'redo' ? 2 : 1);
    expect(await run(h, h.actions.undo())).toBe(true);
    expect(h.state.columnWidths.get().has('b')).toBe(false);
    expect(h.state.visibleColumns.get()).toEqual(names);
    expect(h.state.derivedColumns.get().map((def) => def.name)).toEqual(derived);
  });

  it('a column moved with the keyboard goes back on Escape, after the step', async () => {
    const h = await before();
    h.actions.beginColumnLayoutChange();
    h.actions.setColumnOrder(['b', 'a', 'c', 'd', 'x2']);
    expect(await run(h, start(h))).toBe(true);
    h.actions.cancelColumnLayoutChange();
    expect(h.state.visibleColumns.get()).toEqual([...NAMES, ...derived]);
    expect(h.state.columnOrder.get()).toEqual([...NAMES, ...derived]);
  });
});

describe('an edit of a column the running step takes away or retypes', () => {
  it('goes with the column, and leaves no entry that does nothing', async () => {
    const h = await tableWithX2();
    const removed: string[] = [];
    h.actions.setOnFilterRemove((column) => removed.push(column));
    const undo = h.actions.undo();
    await drain();
    h.actions.addFilter({ type: 'range', column: 'x2', min: 1 });
    h.actions.toggleSort('x2');
    h.actions.toggleColumnPin('x2');
    expect(await run(h, undo)).toBe(true);
    const state = captureSnapshot(h.state);
    expect(state.filters).toEqual([]);
    expect(state.sortColumns).toEqual([]);
    expect(state.pinnedColumns).toEqual([]);
    expect(state.columnOrder).toEqual(NAMES);
    // The chart of x2 is told that its filter went.
    expect(removed).toEqual(['x2']);
    expect(h.undoManager.undoDepth).toBe(0);
    expect(h.undoManager.canRedo).toBe(true);
  });

  it('drops a filter made for a type the step changes, and keeps the sort', async () => {
    const h = await tableWithX2();
    await run(h, h.actions.updateDerivedColumn('x2', expression('x2', `DATE '2024-01-01' + a`)));
    const undo = h.actions.undo();
    await drain();
    h.actions.addFilter({ type: 'range', column: 'x2', min: new Date(0) });
    h.actions.toggleSort('x2');
    expect(await run(h, undo)).toBe(true);
    expect(h.state.schema.get().find((column) => column.name === 'x2')?.type).toBe('integer');
    expect(h.state.filters.get()).toEqual([]);
    expect(h.state.sortColumns.get()).toEqual([{ column: 'x2', direction: 'asc' }]);
    expect(h.undoManager.undoDepth).toBe(2);
  });

  // As text, an id the step's narrower type cannot hold would fail every query.
  it('makes a long id held as text a number the type it changes to can compare', async () => {
    const ID = '1790000000000000350';
    const h = await tableWithX2();
    await run(h, h.actions.updateDerivedColumn('x2', expression('x2', 'a::BIGINT')));
    const undo = h.actions.undo();
    await drain();
    h.actions.addFilter({ type: 'point', column: 'x2', value: ID });
    h.actions.toggleSort('x2');
    expect(await run(h, undo)).toBe(true);
    const fitted = [{ type: 'point', column: 'x2', value: Number(ID) }];
    expect(h.state.schema.get().find((column) => column.name === 'x2')?.originalType).toBe(
      'INTEGER',
    );
    expect(h.state.filters.get()).toEqual(fitted);
    await run(h, h.actions.undo());
    expect(h.state.filters.get()).toEqual(fitted);
  });
});

it('keeps what a derivedChange listener changes, without an undo entry of its own', async () => {
  const h = await tableWithX2();
  h.actions.setOnDerivedChange(() => h.actions.setColumnOrder(['d', 'c', 'b', 'a']));
  expect(await run(h, h.actions.undo())).toBe(true);
  expect(h.state.visibleColumns.get()).toEqual(['d', 'c', 'b', 'a']);
  expect(h.undoManager.undoDepth).toBe(0);
  expect(h.undoManager.canRedo).toBe(true);
});

it('counts every row after a reset only when no filter was added meanwhile', async () => {
  const h = await tableWithX2();
  h.state.filteredRows.set(1);
  const reset = h.actions.resetToInitial();
  await drain();
  h.actions.addFilter({ type: 'range', column: 'b', min: 1 });
  await run(h, reset);
  expect(h.state.filteredRows.get()).toBe(1);
  await run(h, h.actions.resetToInitial());
  expect(h.state.filters.get()).toEqual([]);
  expect(h.state.filteredRows.get()).toBe(3);
});

describe('while a load runs', () => {
  /** Start a load that waits at the worker; the function returned ends it. */
  function startLoad(h: Harness, tableName: string, names: string[]) {
    let finish!: () => void;
    h.bridge.loadData.mockImplementationOnce(
      () => new Promise((resolve) => (finish = () => resolve(loaded(tableName, names)))),
    );
    const load = h.actions.loadData(SOURCE, { format: 'csv' });
    return async () => {
      await drain();
      finish();
      await run(h, load);
    };
  }

  const gesture = (h: Harness, end: 'endColumnLayoutChange' | 'cancelColumnLayoutChange') => ({
    begin: () => h.actions.beginColumnLayoutChange(),
    end: () => h.actions[end](),
  });

  const shown = (snapshot: StateSnapshot) => [snapshot.visibleColumns, snapshot.columnOrder];

  it.each(['first', 'second'] as const)(
    'an edit made during the %s load is kept, without an entry that blanks the grid',
    async (which) => {
      const h = which === 'first' ? setup() : await tableWithX2();
      const finish = startLoad(h, 't2', ['m', 'n']);
      await drain();
      h.actions.addFilter({ type: 'range', column: 'n', min: 1 });
      h.actions.toggleSort('m');
      await finish();
      expect(h.state.filters.get()).toHaveLength(1);
      expect(h.state.sortColumns.get()).toEqual([{ column: 'm', direction: 'asc' }]);
      expect(h.undoManager.canUndo).toBe(false);
      expect(await h.actions.undo()).toBe(false);
      expect(h.state.visibleColumns.get()).toEqual(['m', 'n']);
    },
  );

  it.each(['endColumnLayoutChange', 'cancelColumnLayoutChange'] as const)(
    'a gesture open across it leaves the new columns alone (%s)',
    async (how) => {
      for (const beginsIn of ['the old data', 'the load']) {
        const h = await tableWithX2();
        const { begin, end } = gesture(h, how);
        if (beginsIn === 'the old data') begin();
        const finish = startLoad(h, 't2', ['m', 'n']);
        await drain();
        if (beginsIn === 'the load') begin();
        await finish();
        h.actions.setColumnWidth('m', 200);
        end();
        const expected = [
          ['m', 'n'],
          ['m', 'n'],
        ];
        expect(shown(captureSnapshot(h.state)), beginsIn).toEqual(expected);
        expect(h.undoManager.canUndo, beginsIn).toBe(false);

        // The next edit has its entry again.
        h.actions.hideColumn('n');
        expect(await h.actions.undo()).toBe(true);
        expect(shown(captureSnapshot(h.state)), beginsIn).toEqual(expected);
      }
    },
  );

  it('a gesture open across a load turned away for its options has its entry', async () => {
    const h = await tableWithX2();
    h.actions.beginColumnLayoutChange();
    h.actions.setColumnWidth('b', 200);
    const load = h.actions.loadData(SOURCE, {
      format: 'csv',
      sourceOptions: { timezone: 'Not a zone!' },
    });
    await expect(run(h, load)).rejects.toMatchObject({ code: 'LOAD_INVALID_TIMEZONE' });
    h.actions.endColumnLayoutChange();
    expect(h.undoManager.undoDepth).toBe(2);
    expect(await run(h, h.actions.undo())).toBe(true);
    expect(h.state.columnWidths.get().has('b')).toBe(false);
    expect(h.state.visibleColumns.get()).toEqual([...NAMES, 'x2']);
  });

  it('a gesture open as the table is cleared brings none of its columns back', async () => {
    const h = setup();
    initializeColumnsFromSchema(h.state, loaded('t', NAMES).schema);
    h.state.tableName.set('t');
    h.actions.beginColumnLayoutChange();
    h.actions.setColumnWidth('a', 200);
    await run(h, h.actions.clearData());
    h.actions.endColumnLayoutChange();
    expect(h.undoManager.canUndo).toBe(false);
  });
});
