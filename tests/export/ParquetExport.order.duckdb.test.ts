/**
 * Parquet exports of a large table, on real DuckDB: they need no room for a
 * second copy of it, and their rows are in the order of the grid.
 *
 * An export without `ORDER BY` relies on DuckDB writing the rows in the order
 * it stores them. It does for a scan of one table, and not for a join: with
 * the tables below, the rows of a filter on five texts, which DuckDB answers
 * with a join, came out with a few in other places.
 */
import type { AsyncDuckDB, AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { annotatedRowsTableName } from '@/annotations/annotatedRowsSource';
import type { ColumnSchema, Filter, SortColumn } from '@/core/types';
import { SCANNED_SET_VALUES, type ExportContext } from '@/export/ExportQuery';
import { exportToParquet } from '@/export/ParquetExport';
import { filtersToWhereClause } from '@/filters/FilterSQL';

import { createNodeDuckDB } from '../helpers/duckdbNode';
import { makeNodeBridge } from '../helpers/nodeBridge';

let db: AsyncDuckDB;
let conn: AsyncDuckDBConnection;
let cleanup: (() => Promise<void>) | undefined;

beforeAll(async () => {
  ({ db, conn, cleanup } = await createNodeDuckDB());
}, 60_000);

afterAll(async () => {
  await cleanup?.();
});

const column = (
  name: string,
  originalType: string,
  type: ColumnSchema['type'],
  more: Partial<ColumnSchema> = {},
): ColumnSchema => ({ name, type, nullable: true, originalType, ...more });

const ROWID = column('__rowid__', 'BIGINT', 'integer', { system: true });

function context(schema: ColumnSchema[], more: Partial<ExportContext> = {}): ExportContext {
  return {
    bridge: makeNodeBridge(conn, db),
    filters: [],
    sortColumns: [],
    selectedRows: new Set(),
    columnOrder: schema.map((c) => c.name),
    schema,
    ...more,
  };
}

let files = 0;

/** Load an exported file as the table `name`, its rows numbered in file order. */
async function readBack(name: string, file: Uint8Array): Promise<void> {
  // A name of its own for each file: DuckDB remembers what it read under one.
  const fileName = `back_${files++}.parquet`;
  await db.registerFileBuffer(fileName, file);
  await conn.query(
    `CREATE OR REPLACE TABLE "${name}" AS
     SELECT *, file_row_number AS n FROM read_parquet('${fileName}', file_row_number = true)`,
  );
  await db.dropFile(fileName);
}

async function numbers(sql: string): Promise<number[]> {
  const [row] = (await conn.query(sql)).toArray();
  return Object.values(row!.toJSON() as Record<string, unknown>).map(Number);
}

describe('Parquet export of a table that takes half of the memory', () => {
  const COLUMNS = 40;
  const schema = [
    ...Array.from({ length: COLUMNS }, (_, i) => column(`c${i}`, 'DOUBLE', 'float')),
    ROWID,
  ];

  let memoryLimit = '';

  beforeAll(async () => {
    const [row] = (await conn.query(`SELECT current_setting('memory_limit') AS value`)).toArray();
    memoryLimit = String(row!.toJSON().value);
    const values = Array.from({ length: COLUMNS }, (_, i) => `random() AS c${i}`);
    await conn.query(
      `CREATE TABLE wide AS SELECT ${values.join(', ')}, i AS "__rowid__" FROM range(250000) t(i)`,
    );
    // The table takes 130 MB. Its export needs 240 MB in all, and 330 MB when
    // it sorts the rows first.
    await conn.query(`SET memory_limit = '270MB'`);
  }, 60_000);

  // Runs after a failed test too, and before the next `describe`.
  afterAll(async () => {
    await conn.query(`SET memory_limit = '${memoryLimit}'`);
    await conn.query(`DROP TABLE wide`);
  });

  it('writes every row', async () => {
    const file = await exportToParquet('wide', { scope: 'all' }, context(schema));
    await conn.query(`SET memory_limit = '${memoryLimit}'`);
    await readBack('wide_back', file);
    // Row n of the file is row n of the table, in every column.
    const differs = Array.from({ length: COLUMNS }, (_, i) => `a.c${i} IS DISTINCT FROM b.c${i}`);
    expect(
      await numbers(
        `SELECT count(*), count(*) FILTER (WHERE ${differs.join(' OR ')})
         FROM wide a JOIN wide_back b ON a."__rowid__" = b.n`,
      ),
    ).toEqual([250000, 0]);
    await conn.query(`DROP TABLE wide_back`);
  }, 60_000);
});

describe('Parquet export: the order of the rows', () => {
  const ROWS = 1_000_000;
  const schema = [column('id', 'BIGINT', 'integer'), column('s', 'VARCHAR', 'string'), ROWID];

  beforeAll(async () => {
    // Blocks of 3,000 rows: in every third all are `a…`, in the others one
    // row in 150 is. DuckDB passes 2,048 rows at a time from step to step,
    // and may hold small groups back while a large one overtakes them.
    await conn.query(
      `CREATE TABLE t AS
       SELECT i AS id,
              CASE WHEN (i // 3000) % 3 = 0 OR hash(i) % 150 = 0
                   THEN 'a' || (i % 50) ELSE 'z' || (i % 3000) END AS s,
              i AS "__rowid__"
       FROM range(${ROWS}) r(i)`,
    );
    // As the library reads a vector column: through a view that joins it.
    await conn.query(
      `CREATE TABLE helper AS SELECT i AS "__rowid__", (i * 7) % 1000 AS vec
       FROM range(${ROWS}) r(i) ORDER BY hash(i)`,
    );
    await conn.query(
      `CREATE VIEW v AS SELECT t.id, t.s, h.vec, t."__rowid__"
       FROM t LEFT JOIN helper h ON t."__rowid__" = h."__rowid__"`,
    );
    await conn.query(
      `CREATE TABLE "${annotatedRowsTableName('t')}" AS SELECT i AS "__rowid__", 1::UTINYINT AS "__mask__"
       FROM range(0, ${ROWS * 3}, 2) r(i)`,
    );
  }, 60_000);

  /** How many rows an export holds, and how many come after one of a higher id. */
  async function exported(
    table: string,
    scope: 'all' | 'filtered',
    ctx: ExportContext,
  ): Promise<{ rows: number; outOfPlace: number }> {
    const file = await exportToParquet(table, { scope, columns: ['id', 's'] }, ctx);
    await readBack('back', file);
    const [rows, outOfPlace] = await numbers(
      `SELECT count(*), count(*) FILTER (WHERE id < before)
       FROM (SELECT id, lag(id) OVER (ORDER BY n) AS before FROM back)`,
    );
    return { rows: rows!, outOfPlace: outOfPlace! };
  }

  const texts = (count: number): string[] => Array.from({ length: count }, (_, i) => `a${i}`);
  const filters: [string, Filter][] = [
    ['range', { type: 'range', column: 'id', min: 5_000, max: 900_000 }],
    ['pattern', { type: 'pattern', column: 's', pattern: 'a', mode: 'starts' }],
    ['regex', { type: 'pattern', column: 's', pattern: '^a[1-3]', mode: 'regex' }],
    ['point', { type: 'point', column: 's', value: 'a7' }],
    ['four texts', { type: 'set', column: 's', values: texts(SCANNED_SET_VALUES) }],
    ['five texts', { type: 'set', column: 's', values: texts(SCANNED_SET_VALUES + 1) }],
    ['fifty texts', { type: 'set', column: 's', values: texts(50) }],
    ['all but fifty texts', { type: 'not-set', column: 's', values: texts(50) }],
    [
      'raw SQL',
      { type: 'raw-sql', column: '__raw_sql_1__', sql: `s IN ('a1','a2','a3','a4','a5')` },
    ],
    ['annotated rows', { type: 'annotated', column: '__annotated__', table: 't' }],
  ];

  it.each(filters)('is that of the table under a filter: %s', async (_name, filter) => {
    const { rows, outOfPlace } = await exported(
      't',
      'filtered',
      context(schema, { filters: [filter] }),
    );
    const where = filtersToWhereClause([filter]);
    expect([rows]).toEqual(await numbers(`SELECT count(*) FROM t WHERE ${where}`));
    expect(rows).toBeGreaterThan(0);
    expect(outOfPlace).toBe(0);
  });

  it('is that of the table for all rows, and with a vector column beside them', async () => {
    expect(await exported('t', 'all', context(schema))).toEqual({ rows: ROWS, outOfPlace: 0 });
    const derived = [...schema, column('vec', 'BIGINT', 'integer', { isDerived: true })];
    expect(await exported('v', 'all', context(derived))).toEqual({ rows: ROWS, outOfPlace: 0 });
  });

  it('is that of the sort', async () => {
    const sortColumns: SortColumn[] = [{ column: 'id', direction: 'desc' }];
    const { rows, outOfPlace } = await exported('t', 'all', context(schema, { sortColumns }));
    expect([rows, outOfPlace]).toEqual([ROWS, ROWS - 1]);
  });

  it('DuckDB answers a set of up to four values without a join', async () => {
    const plan = async (values: string[]): Promise<string> => {
      const where = filtersToWhereClause([{ type: 'set', column: 's', values }]);
      const rows = (await conn.query(`EXPLAIN SELECT id FROM t WHERE ${where}`)).toArray();
      return rows.map((row) => String(row.toJSON().explain_value)).join('\n');
    };
    expect(await plan(texts(SCANNED_SET_VALUES))).not.toContain('JOIN');
    // If this one has no join either any more, the limit can go up.
    expect(await plan(texts(SCANNED_SET_VALUES + 1))).toContain('JOIN');
  });
});
