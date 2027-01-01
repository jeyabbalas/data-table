/**
 * An undo or a redo of a derived column keeps the stored values of every
 * vector column it does not change, and rebuilds only the VIEW. It dropped
 * them all and stored them again, a thousand values a statement: 14 s on 5
 * million rows with one vector column, to take back a column that was added
 * in 0.01 s.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { StateActions } from '@/core/Actions';
import { createTableState, initializeColumnsFromSchema } from '@/core/State';
import { derivedColumnsEqual, UndoManager } from '@/core/UndoManager';
import { DerivedColumnManager } from '@/derived/DerivedColumnManager';
import type { DerivedColumnDef, VectorColumnDef } from '@/derived/types';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../helpers/duckdbNode';
import { makeNodeBridge } from '../helpers/nodeBridge';

const ROWS = 2500;

let harness: NodeDuckDBHarness;
let bridge: ReturnType<typeof makeNodeBridge>;
let sent: string[];

beforeAll(async () => {
  harness = await createNodeDuckDB();
  await harness.conn.query(
    `CREATE TABLE t AS SELECT range AS __rowid__, range::INTEGER AS id FROM range(${ROWS})`,
  );
}, 30_000);

beforeEach(() => {
  bridge = makeNodeBridge(harness.conn);
  sent = [];
  const query = bridge.query.bind(bridge);
  bridge.query = ((sql: string) => {
    sent.push(sql);
    return query(sql);
  }) as typeof bridge.query;
});

afterEach(() => vi.restoreAllMocks());

afterAll(async () => {
  await harness?.cleanup();
});

function table() {
  const state = createTableState();
  state.tableName.set('t');
  state.baseTableName.set('t');
  state.totalRows.set(ROWS);
  initializeColumnsFromSchema(state, [
    { name: 'id', type: 'integer', nullable: false, originalType: 'INTEGER' },
  ]);
  return { state, actions: new StateActions(state, bridge, new UndoManager()) };
}

const vector = (name: string, value: (i: number) => number): VectorColumnDef => ({
  kind: 'vector',
  name,
  vectorType: 'float',
  values: Array.from({ length: ROWS }, (_, i) => value(i)),
});
const expression = (name: string, sql: string): DerivedColumnDef => ({
  kind: 'expression',
  name,
  expression: sql,
});

/** The columns whose values were stored since the last call, by the values' table. */
function stored(): string[] {
  const names = sent.flatMap(
    (sql) => /^INSERT INTO "__dt_vec_\d+_(\w+?)_\d+__"/.exec(sql)?.[1] ?? [],
  );
  sent.length = 0;
  return [...new Set(names)];
}

async function row(of: ReturnType<typeof table>, id: number): Promise<Record<string, unknown>> {
  const [found] = await bridge.query(
    `SELECT * EXCLUDE (__rowid__) FROM "${of.state.tableName.get()}" WHERE id = ${id}`,
  );
  return found!;
}

async function helperTables(): Promise<number> {
  const rows = await bridge.query(
    `SELECT 1 FROM duckdb_tables() WHERE table_name LIKE '\\_\\_dt\\_vec\\_%' ESCAPE '\\'`,
  );
  return rows.length;
}

describe('an undo and a redo beside vector columns', () => {
  it('store no values for a column that is added and taken back', async () => {
    const t = table();
    await t.actions.addDerivedColumn(vector('score', (i) => i / 2));
    await t.actions.addDerivedColumn(vector('rank', (i) => ROWS - i));
    await t.actions.addDerivedColumn(expression('both', 'score + rank'));
    expect(stored()).toEqual(['score', 'rank']);

    expect(await t.actions.undo()).toBe(true);
    expect(await row(t, 2001)).toEqual({ id: 2001, score: 1000.5, rank: 499 });
    expect(await t.actions.redo()).toBe(true);
    expect(await row(t, 2001)).toEqual({ id: 2001, score: 1000.5, rank: 499, both: 1499.5 });
    expect(stored()).toEqual([]);

    await t.actions.dropDerived();
    expect(await helperTables()).toBe(0);
  });

  it('store again only the vector column they bring back', async () => {
    const t = table();
    await t.actions.addDerivedColumn(vector('kept', (i) => i));
    await t.actions.addDerivedColumn(vector('gone', (i) => i * 2));
    await t.actions.removeDerivedColumn('gone');
    stored();

    expect(await t.actions.undo()).toBe(true);
    expect(stored()).toEqual(['gone']);
    expect(await row(t, 7)).toEqual({ id: 7, kept: 7, gone: 14 });
    expect(await helperTables()).toBe(2);

    expect(await t.actions.undo()).toBe(true);
    expect(stored()).toEqual([]);
    expect(await row(t, 7)).toEqual({ id: 7, kept: 7 });
    expect(await helperTables()).toBe(1);

    expect(await t.actions.undo()).toBe(true);
    expect(await row(t, 7)).toEqual({ id: 7 });
    expect(t.state.tableName.get()).toBe('t');
    expect(await helperTables()).toBe(0);
  });

  it('bring back the values, and the type, an edit replaced', async () => {
    const t = table();
    const before = vector('v', (i) => i + 0.5);
    await t.actions.addDerivedColumn(before);
    await t.actions.updateDerivedColumn(
      'v',
      vector('v', (i) => -i),
    );
    await t.actions.replaceDerivedColumn('v', { ...before, vectorType: 'string' });
    stored();

    await t.actions.undo();
    expect(await row(t, 7)).toEqual({ id: 7, v: -7 });
    await t.actions.undo();
    expect(await row(t, 7)).toEqual({ id: 7, v: 7.5 });
    await t.actions.redo();
    await t.actions.redo();
    expect(await row(t, 7)).toEqual({ id: 7, v: '7.5' });
    await t.actions.dropDerived();
    expect(await helperTables()).toBe(0);
  });

  it('give a renamed vector column its old name over the values it has', async () => {
    const t = table();
    const before = vector('v', (i) => i);
    await t.actions.addDerivedColumn(before);
    await t.actions.addDerivedColumn(vector('w', (i) => -i));
    await t.actions.updateDerivedColumn('v', { ...before, name: 'renamed "v"' });
    await t.actions.addDerivedColumn(expression('sum', '"renamed ""v""" + w'));
    stored();

    await t.actions.undo();
    await t.actions.undo();
    expect(await row(t, 7)).toEqual({ id: 7, v: 7, w: -7 });
    await t.actions.redo();
    await t.actions.redo();
    expect(await row(t, 7)).toEqual({ id: 7, 'renamed "v"': 7, w: -7, sum: 0 });
    expect(stored()).toEqual([]);
    await t.actions.dropDerived();
    expect(await helperTables()).toBe(0);
  });

  it('keep each of two columns that hold one array its values', async () => {
    const t = table();
    const a = vector('a', (i) => i);
    await t.actions.addDerivedColumn(a);
    await t.actions.addDerivedColumn({ ...a, name: 'b' });
    await t.actions.addDerivedColumn(expression('c', 'a - b'));
    stored();
    await t.actions.undo();
    await t.actions.undo();
    expect(await row(t, 7)).toEqual({ id: 7, a: 7 });
    expect(await helperTables()).toBe(1);
    await t.actions.redo();
    await t.actions.redo();
    expect(await row(t, 7)).toEqual({ id: 7, a: 7, b: 7, c: 0 });
    await t.actions.dropDerived();
  });
});

describe('values that come back in another array, as from a saved session', () => {
  const values = [1, NaN, -0];
  const def = { ...vector('v', () => 0), values };
  const copy = { ...def, values: [...values] };

  it('are the same values, NaN included', () => {
    expect(derivedColumnsEqual([def], [copy])).toBe(true);
    expect(derivedColumnsEqual([def], [{ ...def, values: [1, NaN, 2] }])).toBe(false);
    expect(derivedColumnsEqual([def], [{ ...def, values: [1, 0, -0] }])).toBe(false);
  });

  it('are not stored again', async () => {
    await bridge.query('CREATE OR REPLACE TABLE three AS SELECT range AS __rowid__ FROM range(3)');
    const manager = new DerivedColumnManager(bridge, 'three', () => 3);
    await manager.addColumn(def);
    stored();
    const skipped = vi.fn();
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await manager.rebuildColumns([copy, expression('bad', 'nowhere + 1')], [], skipped);
    expect(stored()).toEqual([]);
    expect(skipped).toHaveBeenCalledTimes(1);
    expect(await bridge.query(`SELECT v FROM "${manager.getEffectiveTableName()}"`)).toEqual([
      { v: 1 },
      { v: null },
      { v: 0 },
    ]);
    await manager.destroy();
    expect(await helperTables()).toBe(0);
  });
});
