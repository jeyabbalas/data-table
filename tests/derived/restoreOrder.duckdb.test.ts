/**
 * A session restore, an undo and a redo bring every derived column back, on
 * real DuckDB, whatever order the saved list has them in: an edit keeps a
 * column's place in the list, and can make it read one added after it.
 *
 * They were rebuilt in the list's order, so `total`, edited to read a `tax`
 * added later, was bound before `tax` was there. It was gone after a
 * reload, with its filter, its sort and its place, with no more than a
 * `console.warn`, and the next save made that permanent.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { StateActions } from '@/core/Actions';
import { DerivedColumnError } from '@/core/errors';
import { createTableState, type TableState } from '@/core/State';
import { UndoManager } from '@/core/UndoManager';
import { DerivedColumnManager } from '@/derived/DerivedColumnManager';
import type { DerivedColumnDef } from '@/derived/types';
import { snapshotFromState } from '@/persistence/serialization';
import type { SessionStore } from '@/persistence/SessionStore';
import type { SessionSnapshot } from '@/persistence/types';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../helpers/duckdbNode';
import { makeNodeBridge } from '../helpers/nodeBridge';

let harness: NodeDuckDBHarness;
let bridge: ReturnType<typeof makeNodeBridge>;
let queries: string[] = [];

beforeAll(async () => {
  harness = await createNodeDuckDB();
  const base = makeNodeBridge(harness.conn, harness.db);
  bridge = {
    ...base,
    query: (sql: string) => {
      queries.push(sql);
      return base.query(sql);
    },
    clearQueryCache: () => {},
  } as ReturnType<typeof makeNodeBridge>;
  await harness.conn.query(
    'CREATE TABLE t AS SELECT range::INTEGER AS id, range AS __rowid__ FROM range(3)',
  );
}, 30_000);

afterAll(async () => {
  await harness?.cleanup();
});

const expression = (name: string, sql: string): DerivedColumnDef => ({
  kind: 'expression',
  name,
  expression: sql,
});

/** Run `work`, returning what it returned and the names `console.warn` was given. */
async function warned<T>(work: () => Promise<T>): Promise<{ result: T; warnings: string[] }> {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    const result = await work();
    return { result, warnings: warn.mock.calls.map((call) => String(call[0])) };
  } finally {
    warn.mockRestore();
  }
}

describe('DerivedColumnManager.restoreColumns', () => {
  async function restore(defs: DerivedColumnDef[]) {
    const manager = new DerivedColumnManager(bridge, 't', () => 3);
    const failures: [string, DerivedColumnError][] = [];
    queries = [];
    const { result: schemas } = await warned(() =>
      manager.restoreColumns(defs, ['id'], (def, error) => failures.push([def.name, error])),
    );
    const views = queries.filter((sql) => sql.startsWith('CREATE OR REPLACE VIEW')).length;
    const names = manager.getColumns().map((column) => column.def.name);
    const values = async (name: string) =>
      (
        await bridge.query<{ v: number }>(
          `SELECT "${name}" AS v FROM "${manager.getEffectiveTableName()}" ORDER BY __rowid__`,
        )
      ).map((row) => Number(row.v));
    return { manager, schemas, names, values, failures, views };
  }

  it('brings back columns that read ones after them, in the order of the list', async () => {
    const defs = [
      expression('d', 'c + v'),
      expression('c', 'b * 2'),
      expression('b', 'a + 1'),
      expression('a', 'id + 1'),
      { kind: 'vector', name: 'v', vectorType: 'integer', values: [100, 200, 300] } as const,
    ];
    const { manager, schemas, names, values, failures } = await restore(defs);
    expect(failures).toEqual([]);
    expect(names).toEqual(['d', 'c', 'b', 'a', 'v']);
    expect(schemas.map((schema) => schema.name)).toEqual(['d', 'c', 'b', 'a', 'v']);
    expect(await values('d')).toEqual([104, 206, 308]);
    await manager.destroy();
  });

  it('changes nothing for a list whose columns read only ones before them', async () => {
    // Of two that take one name, the first in the list still gets it.
    const { manager, names, values, failures, views } = await restore([
      expression('first', 'id'),
      expression('Total', 'first + 1'),
      expression('total', 'id + 2'),
      expression('last', 'total * 10'),
    ]);
    expect(names).toEqual(['first', 'Total', 'last']);
    expect(failures).toEqual([['total', expect.objectContaining({ code: 'DUPLICATE_NAME' })]]);
    expect(await values('last')).toEqual([10, 20, 30]);
    expect(views).toBe(3);
    await manager.destroy();
  });

  it('says of each column that does not come back why, and restores the rest', async () => {
    const { manager, names, failures } = await restore([
      expression('reader', 'broken + 1'),
      expression('broken', 'missing * 2'),
      expression('fine', 'id + 1'),
      { kind: 'vector', name: 'short', vectorType: 'integer', values: [1] },
    ]);
    expect(names).toEqual(['fine']);
    expect(failures.map(([name, error]) => [name, error.code])).toEqual([
      ['broken', 'EXPRESSION_INVALID'],
      ['reader', 'EXPRESSION_INVALID'],
      ['short', 'VECTOR_LENGTH_MISMATCH'],
    ]);
    for (const [, error] of failures) expect(error).toBeInstanceOf(DerivedColumnError);
    expect(failures[0]![1].message).toContain('"missing" not found');
    await manager.destroy();
  });

  it('goes by the order of the list for columns that read each other', async () => {
    // Only a hand-made list has them: an add and an edit refuse a cycle.
    const { manager, names, failures } = await restore([
      expression('x', 'id + 1'),
      expression('a', 'len(list_transform([id], lambda b: b + 1))'),
      expression('b', 'a + x'),
    ]);
    expect(names).toEqual(['x', 'a']);
    expect(failures).toEqual([['b', expect.objectContaining({ code: 'CIRCULAR_DEPENDENCY' })]]);
    await manager.destroy();
  });
});

describe('a derived column edited to read one added after it', () => {
  const CSV = 'price\n100\n200\n';

  async function load(tableName: string, snapshot: SessionSnapshot | null = null) {
    const state = createTableState();
    const undoManager = new UndoManager();
    const actions = new StateActions(state, bridge, undoManager);
    const issues: unknown[] = [];
    actions.setOnRestoreIssue((issue) => issues.push(issue));
    const sessionStore = { load: async () => snapshot } as unknown as SessionStore;
    const { warnings } = await warned(() =>
      actions.loadData(CSV, { tableName, format: 'csv', sessionStore }),
    );
    return { state, actions, undoManager, issues, warnings };
  }

  const derivedNames = (state: TableState) => state.derivedColumns.get().map((def) => def.name);

  /** `total`, first in the list, reading `tax`, with a filter and a sort on it. */
  async function edited(tableName: string, by: 'updateDerivedColumn' | 'replaceDerivedColumn') {
    const table = await load(tableName);
    await table.actions.addDerivedColumn(expression('total', 'price * 1.0'));
    await table.actions.addDerivedColumn(expression('tax', 'price * 0.5'));
    const edit = await table.actions[by]('total', expression('total', 'price + tax'));
    expect(edit.success).toBe(true);
    table.actions.addFilter({ type: 'range', column: 'total', min: 200, max: 400 });
    table.actions.toggleSort('total');
    table.actions.setColumnOrder(['total', 'price', 'tax']);
    return table;
  }

  function expectWhole(state: TableState) {
    expect(derivedNames(state)).toEqual(['total', 'tax']);
    expect(
      state.schema
        .get()
        .filter((column) => column.isDerived)
        .map((column) => column.name),
    ).toEqual(['total', 'tax']);
    expect(state.filters.get().map((filter) => filter.column)).toEqual(['total']);
    expect(state.sortColumns.get()).toEqual([{ column: 'total', direction: 'asc' }]);
    expect(state.visibleColumns.get()).toEqual(['total', 'price', 'tax']);
  }

  it.each(['updateDerivedColumn', 'replaceDerivedColumn'] as const)(
    'comes back after a reload (%s)',
    async (by) => {
      const { state, undoManager } = await edited(`reload_${by}`, by);
      const saved = snapshotFromState(state, undoManager);
      const { state: restored, actions, issues, warnings } = await load(`reload_${by}`, saved);
      expect(warnings).toEqual([]);
      expect(issues).toEqual([]);
      expectWhole(restored);
      expect(await actions.getColumnValues('total')).toEqual(new Float64Array([150, 300]));
    },
  );

  it('comes back after an undo and a redo of another change', async () => {
    const { state, actions, issues } = await edited('undone', 'updateDerivedColumn');
    await actions.addDerivedColumn(expression('other', 'price + 1'));
    const { warnings } = await warned(async () => {
      expect(await actions.undo()).toBe(true);
      expectWhole(state);
      expect(await actions.redo()).toBe(true);
    });
    expect(derivedNames(state)).toEqual(['total', 'tax', 'other']);
    expect(state.filters.get().map((filter) => filter.column)).toEqual(['total']);
    expect(await actions.getColumnValues('total')).toEqual(new Float64Array([150, 300]));
    expect(warnings).toEqual([]);
    expect(issues).toEqual([]);
  });

  it('is reported when it cannot come back, by a reload, an undo and a redo', async () => {
    const { state, undoManager } = await edited('lost', 'updateDerivedColumn');
    const saved = snapshotFromState(state, undoManager);
    saved.derivedColumns!.push({ kind: 'expression', name: 'gone', expression: 'no_such + 1' });
    const lost = {
      code: 'DERIVED_COLUMN_NOT_RESTORED',
      details: {
        column: 'gone',
        reason: expect.stringContaining('"no_such" not found'),
        code: 'EXPRESSION_INVALID',
      },
    };
    const {
      state: restored,
      actions,
      undoManager: undos,
      issues,
      warnings,
    } = await load('lost', saved);
    expect(issues).toEqual([lost]);
    expect(warnings).toEqual([expect.stringContaining('"gone"')]);
    expectWhole(restored);

    // An undo entry that holds the column too, as one saved with it would.
    const { undoStack } = undos.getStacks();
    const withGone = undoStack.map((entry) => ({
      ...entry,
      derivedColumns: [...entry.derivedColumns, expression('gone', 'no_such + 1')],
    }));
    undos.loadStacks(withGone, []);
    issues.length = 0;
    const seen: string[][] = [];
    actions.setOnRestoreIssue((issue) => {
      issues.push(issue);
      // Told once the step has landed.
      seen.push(restored.visibleColumns.get());
    });
    await warned(async () => {
      expect(await actions.undo()).toBe(true);
      expect(issues).toEqual([lost]);
      undos.loadStacks([], [withGone.at(-1)!]);
      expect(await actions.redo()).toBe(true);
    });
    expect(issues).toEqual([lost, lost]);
    expect(seen[0]).not.toContain('gone');
    expect(derivedNames(restored)).toEqual(['total', 'tax']);
  });
});
