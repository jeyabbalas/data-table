/**
 * The VIEW of the derived columns joins the stored values of the vector
 * columns by position, which costs a query next to nothing. The `LEFT JOIN`
 * on `__rowid__` it was hashed every stored value for each query, also for
 * one that read no vector column: 160 ms to count the rows of a filter at 5
 * million rows, against 8 ms.
 *
 * By position, a row the app deletes or moves shifts the values of every
 * row after it. So the VIEW is a `LEFT JOIN` while a statement of the app
 * runs, and after it unless the rows are where they were.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { StateActions } from '@/core/Actions';
import { createTableState, initializeColumnsFromSchema } from '@/core/State';
import { UndoManager } from '@/core/UndoManager';
import type { WorkerBridge } from '@/data/WorkerBridge';
import { createNodeDuckDB, type NodeDuckDBHarness } from '../helpers/duckdbNode';
import { duckdbWorkerBridge, type DuckDBWorkerBridge } from '../helpers/duckdbWorkerBridge';
import { makeNodeBridge } from '../helpers/nodeBridge';

let harness: NodeDuckDBHarness;
beforeAll(async () => {
  harness = await createNodeDuckDB();
}, 30_000);
afterAll(async () => {
  await harness?.cleanup();
});

const open: { actions: StateActions; bridge: WorkerBridge }[] = [];
afterEach(async () => {
  for (const { actions, bridge } of open.splice(0)) {
    await actions.dropDerived();
    bridge.terminate();
  }
});

interface Table extends DuckDBWorkerBridge {
  state: ReturnType<typeof createTableState>;
  actions: StateActions;
  /** The app's own SQL. */
  app: (sql: string) => Promise<unknown>;
  name: string;
  /** Whether the VIEW joins by position now. */
  byPosition: () => Promise<boolean>;
}

/** A table of `rows` rows: `id`, and `tag`, both told by `__rowid__`. */
async function table(name: string, rows = 3000): Promise<Table> {
  await harness.conn.query(
    `CREATE OR REPLACE TABLE "${name}" AS
     SELECT range AS __rowid__, range::INTEGER AS id, 't' || range AS tag FROM range(${rows})`,
  );
  const made = await duckdbWorkerBridge(harness);
  const state = createTableState();
  state.tableName.set(name);
  state.baseTableName.set(name);
  state.totalRows.set(rows);
  initializeColumnsFromSchema(state, [
    { name: 'id', type: 'integer', nullable: false, originalType: 'INTEGER' },
    { name: 'tag', type: 'string', nullable: false, originalType: 'VARCHAR' },
  ]);
  const actions = new StateActions(state, made.bridge, new UndoManager());
  open.push({ actions, bridge: made.bridge });
  const byPosition = async () => {
    // In the connection's queue, as a query beside one being read ends that one early.
    const [found] = await makeNodeBridge(harness.conn).query<{ sql: string }>(
      `SELECT sql FROM duckdb_views() WHERE view_name = '__dt_view_${name}__'`,
    );
    return /POSITIONAL JOIN/i.test(String(found?.sql));
  };
  return { ...made, state, actions, app: (sql) => made.bridge.query(sql), name, byPosition };
}

const score = (rows = 3000) =>
  ({
    kind: 'vector',
    name: 'score',
    vectorType: 'float',
    values: Array.from({ length: rows }, (_, i) => i * 10),
  }) as const;

/** The rows of the table whose `score` is not the one of their `__rowid__`. */
async function misplaced({ bridge, state }: Table, ids = '__rowid__'): Promise<number> {
  const [row] = await bridge.query<{ n: number }>(
    `SELECT count(*) AS n FROM "${state.tableName.get()}" WHERE score IS DISTINCT FROM ${ids} * 10`,
    undefined,
    { cache: false },
  );
  return row!.n;
}

describe('the VIEW over vector columns', () => {
  it('joins them by position', async () => {
    const t = await table('p_joined');
    await t.actions.addDerivedColumn(score());
    expect(await t.byPosition()).toBe(true);
    await t.actions.addDerivedColumn({ ...score(), name: 'again', vectorType: 'string' });
    await t.actions.addDerivedColumn({ kind: 'expression', name: 'sum', expression: 'score + id' });
    expect(await t.byPosition()).toBe(true);
    expect(await misplaced(t)).toBe(0);
    const [row] = await t.bridge.query(
      `SELECT * FROM "${t.state.tableName.get()}" WHERE id = 2345`,
    );
    expect(row).toEqual({
      __rowid__: 2345,
      id: 2345,
      tag: 't2345',
      score: 23450,
      again: '23450',
      sum: 25795,
    });
    await t.actions.undo();
    expect(await t.byPosition()).toBe(true);
    expect(await misplaced(t)).toBe(0);
  });

  it('gives each read the rows of a LEFT JOIN, in their order', async () => {
    // Past a row group, whose 122,880 rows DuckDB stores together.
    const rows = 123_500;
    const t = await table('p_reads', rows);
    await t.actions.addDerivedColumn({
      ...score(rows),
      values: score(rows).values.map((v) => v % 7001),
    });
    await t.actions.addDerivedColumn({ kind: 'expression', name: 'e', expression: 'score + id' });
    await harness.conn.query(
      `CREATE OR REPLACE VIEW p_reads_left AS SELECT t.*, (t.__rowid__ * 10) % 7001.0 AS score,
         (t.__rowid__ * 10) % 7001.0 + id AS e FROM p_reads t`,
    );
    const view = t.state.tableName.get()!;
    for (const read of [
      `SELECT * FROM $ WHERE id > 500 AND tag LIKE '%3' ORDER BY __rowid__`,
      `SELECT * FROM $ WHERE score BETWEEN 100 AND 300 ORDER BY __rowid__`,
      `SELECT * FROM $ ORDER BY score DESC, __rowid__ LIMIT 128 OFFSET 60000`,
      `SELECT * FROM $ WHERE __rowid__ >= 122800 AND __rowid__ < 122928 ORDER BY __rowid__`,
      `SELECT * FROM $ WHERE __rowid__ IN (SELECT __rowid__ FROM $ WHERE id % 3 = 0 ORDER BY tag LIMIT 50) ORDER BY __rowid__`,
      `SELECT * FROM $ WHERE __rowid__ IN (5, 122879, 122880, 123499) ORDER BY __rowid__`,
      `SELECT id % 9 AS g, count(*) AS n, sum(score) AS s, sum(e) AS e FROM $ GROUP BY 1 ORDER BY 1`,
      `SELECT __rowid__, rank() OVER (ORDER BY score) AS r FROM $ ORDER BY __rowid__ LIMIT 1000`,
      `SELECT a.__rowid__, b.score FROM $ a JOIN $ b ON a.id = b.__rowid__ + 1 ORDER BY 1 LIMIT 1000`,
    ]) {
      const [ours, left] = await Promise.all([
        t.bridge.query(read.replaceAll('$', `"${view}"`)),
        t.bridge.query(read.replaceAll('$', 'p_reads_left')),
      ]);
      expect(ours.length, read).toBeGreaterThan(0);
      expect(ours, read).toEqual(left);
    }
    expect(await t.byPosition()).toBe(true);
  });

  it('takes the values of a window function, as docs/performance.md stores them', async () => {
    const t = await table('p_rank');
    const name = 'tag_rank';
    const expression = 'rank() OVER (ORDER BY tag)';
    await t.actions.addDerivedColumn({ kind: 'expression', name, expression });
    const read = () =>
      t.bridge.query(
        `SELECT __rowid__, ${name} FROM "${t.state.tableName.get()}" ORDER BY __rowid__`,
        undefined,
        { cache: false },
      );
    const computed = await read();
    const ranks = await t.actions.getColumnValues(name);
    const values = Array.from(ranks as ArrayLike<unknown>, Number);
    expect(
      await t.actions.replaceDerivedColumn(name, {
        kind: 'vector',
        name,
        vectorType: 'integer',
        values,
      }),
    ).toMatchObject({ success: true });
    expect(await read()).toEqual(computed);
  });

  it('is a LEFT JOIN where rows are missing, or not in the order of their ids', async () => {
    for (const [name, change] of [
      ['p_short', 'DELETE FROM "$" WHERE id = 5'],
      ['p_moved', 'CREATE OR REPLACE TABLE "$" AS SELECT * FROM "$" ORDER BY id DESC'],
      ['p_swapped', 'UPDATE "$" SET __rowid__ = 7 - __rowid__ WHERE __rowid__ IN (3, 4)'],
    ]) {
      const t = await table(name!);
      await harness.conn.query(change!.replaceAll('$', name!));
      await t.actions.addDerivedColumn(score());
      expect(await t.byPosition(), name).toBe(false);
      expect(await misplaced(t), name).toBe(0);
    }
  });

  it('is a LEFT JOIN on a table without rows', async () => {
    const t = await table('p_empty', 0);
    await t.actions.addDerivedColumn({ ...score(), values: [] });
    expect(await t.byPosition()).toBe(false);
  });
});

describe('SQL of the app', () => {
  it.each([
    ['deletes rows', 'DELETE FROM "$" WHERE id < 10', false],
    [
      'moves a row to the end',
      'DELETE FROM "$" WHERE id = 3; INSERT INTO "$" VALUES (3, 3, NULL)',
      false,
    ],
    ['adds a row', 'INSERT INTO "$" VALUES (-1, -1, NULL)', false],
    ['updates a column', 'UPDATE "$" SET tag = upper(tag)', true],
    ['changes a setting', "SET default_order = 'ASC'", true],
    ['fails', 'INSERT INTO "$" VALUES (1)', true],
  ])('%s: the values stay with their rows', async (_what, sql, again) => {
    const t = await table('p_app');
    await t.actions.addDerivedColumn(score());
    expect(await t.byPosition()).toBe(true);

    t.ran.length = 0;
    const change = t.app(sql.replaceAll('$', 'p_app')).catch(() => undefined);
    // Sent with the statement, and run right after it.
    const reading = misplaced(t, 'nullif(__rowid__, -1)');
    await change;
    expect(await reading).toBe(0);
    // By then the VIEW was a LEFT JOIN already.
    const at = t.ran.findIndex((ran) => ran.startsWith(sql.slice(0, 12)));
    expect(t.ran.slice(0, at).some((ran) => /VIEW .*LEFT JOIN/.test(ran))).toBe(true);

    await expect.poll(() => t.ran.some((ran) => ran.includes('row_number()'))).toBe(true);
    await t.idle();
    expect(await t.byPosition()).toBe(again);
    expect(await misplaced(t, 'nullif(__rowid__, -1)')).toBe(0);
  });

  it('of a higher priority than what was sent before it runs after the LEFT JOIN too', async () => {
    const t = await table('p_first');
    await t.actions.addDerivedColumn(score());
    const before = misplaced(t);
    const change = t.bridge.query('DELETE FROM p_first WHERE id < 10', undefined, {
      priority: 'high',
    });
    expect(await before).toBe(0);
    await change;
    expect(await misplaced(t)).toBe(0);
  });

  it('sent while a column is added does not leave the VIEW joined by position', async () => {
    for (let wait = 0; wait < 12; wait++) {
      const t = await table('p_race');
      await t.actions.addDerivedColumn(score());
      const adding = t.actions.addDerivedColumn({
        kind: 'expression',
        name: 'e',
        expression: 'score + 1',
      });
      for (let i = 0; i < wait; i++) await new Promise((resolve) => setTimeout(resolve));
      await t.app('DELETE FROM p_race WHERE id < 10');
      expect(await misplaced(t), `after ${wait}`).toBe(0);
      expect(await adding).toEqual({ success: true });
      expect(await t.byPosition(), `after ${wait}`).toBe(false);
      const [row] = await t.bridge.query<{ e: number }>(
        `SELECT e FROM "${t.state.tableName.get()}" WHERE id = 20`,
      );
      expect(row, `after ${wait}`).toEqual({ e: 201 });
    }
  });

  it('sent as the first vector column is added is taken into account', async () => {
    const t = await table('p_look');
    const deleting = t.app('DELETE FROM p_look WHERE id = 10');
    await t.actions.addDerivedColumn(score());
    await deleting;
    expect(await t.byPosition()).toBe(false);
    expect(await misplaced(t)).toBe(0);
  });

  it('sent while the library looks at the rows is taken into account', async () => {
    const t = await table('p_looking');
    const query = t.bridge.query.bind(t.bridge);
    vi.spyOn(t.bridge, 'query').mockImplementation((sql, signal, options) => {
      const answer = query(sql, signal, options);
      // The look finds every row in place, and then one goes.
      if (sql.includes('row_number()')) void query('DELETE FROM p_looking WHERE id = 10');
      return answer as Promise<never>;
    });
    await t.actions.addDerivedColumn(score());
    await t.idle();
    expect(await t.byPosition()).toBe(false);
    expect(await misplaced(t)).toBe(0);
  });

  it('in a transaction that is rolled back leaves the VIEW readable', async () => {
    const t = await table('p_rolled');
    await t.actions.addDerivedColumn(score());
    await t.app('BEGIN');
    await t.app('DELETE FROM p_rolled WHERE id < 10');
    expect(await misplaced(t)).toBe(0);
    await t.app('ROLLBACK');
    expect(await misplaced(t)).toBe(0);
    await expect.poll(() => t.byPosition(), { timeout: 3000 }).toBe(true);
    expect(await misplaced(t)).toBe(0);
  });

  it('in a run of statements has the rows looked at once, after the last', async () => {
    const t = await table('p_run');
    await t.actions.addDerivedColumn(score());
    t.sent.length = 0;
    for (let i = 0; i < 20; i++) await t.app(`UPDATE p_run SET tag = '${i}' WHERE id = ${i}`);
    await expect.poll(() => t.byPosition(), { timeout: 3000 }).toBe(true);
    expect(t.sent.filter((sql) => sql.includes('row_number()'))).toHaveLength(1);
    expect(
      t.sent.filter((sql) => sql.startsWith('CREATE OR REPLACE VIEW "__dt_view_')),
    ).toHaveLength(2);
  });

  it('is no longer watched once the vector columns are gone', async () => {
    const t = await table('p_gone');
    await t.actions.addDerivedColumn(score());
    await t.actions.removeDerivedColumn('score');
    t.sent.length = 0;
    await t.app('DELETE FROM p_gone WHERE id < 10');
    await t.actions.dropDerived();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(t.sent.filter((sql) => /VIEW|row_number/.test(sql) && !/^DROP/.test(sql))).toEqual([]);
    const views = await harness.conn.query(
      `SELECT view_name FROM duckdb_views() WHERE view_name LIKE '%p_gone%'`,
    );
    expect(views.numRows).toBe(0);
  });
});

describe('a range of row ids, as the grid reads a block', () => {
  it('is read through a LEFT JOIN, which reads those rows alone', async () => {
    const t = await table('p_range');
    expect(t.actions.rowRangeTable()).toBe('p_range');
    await t.actions.addDerivedColumn(score());
    await t.actions.addDerivedColumn({ kind: 'expression', name: 'e', expression: 'score + 1' });
    const relation = t.actions.rowRangeTable()!;
    expect(relation).not.toBe(t.state.tableName.get());
    const read = (from: string) =>
      t.bridge.query(
        `SELECT * FROM "${from}" WHERE __rowid__ >= 2000 AND __rowid__ < 2128 ORDER BY __rowid__`,
      );
    const block = await read(relation);
    expect(block).toHaveLength(128);
    expect(block).toEqual(await read(t.state.tableName.get()!));

    await t.app('DELETE FROM p_range WHERE id < 10');
    expect(t.actions.rowRangeTable()).toBe(t.state.tableName.get());
    await t.actions.removeDerivedColumn('e');
    await t.actions.removeDerivedColumn('score');
    expect(t.actions.rowRangeTable()).toBe('p_range');
  });
});
