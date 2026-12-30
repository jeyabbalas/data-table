/**
 * Exports and copies of selected rows, on real DuckDB: which rows they hold,
 * in which order, and that they read those rows only.
 */
import type { AsyncDuckDB, AsyncDuckDBConnection } from '@duckdb/duckdb-wasm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ColumnSchema, Filter, SortColumn } from '@/core/types';
import type { WorkerBridge } from '@/data/WorkerBridge';
import { exportToCSV } from '@/export/CSVExport';
import { BATCH_SIZE, type ExportContext } from '@/export/ExportQuery';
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

/** A context for `schema`, and the queries sent with it. */
function context(
  schema: ColumnSchema[],
  selected: Iterable<number>,
  more: Partial<ExportContext> = {},
): { ctx: ExportContext; sent: string[] } {
  const bridge = makeNodeBridge(conn, db);
  const sent: string[] = [];
  const query = bridge.query.bind(bridge);
  bridge.query = (<T>(sql: string) => {
    sent.push(sql);
    return query<T>(sql);
  }) as WorkerBridge['query'];
  const ctx: ExportContext = {
    bridge,
    filters: [],
    sortColumns: [],
    selectedRows: new Set(selected),
    columnOrder: schema.map((c) => c.name),
    schema,
    ...more,
  };
  return { ctx, sent };
}

let files = 0;

/** The values of `name` in an exported Parquet file, in the order of its rows. */
async function parquetColumn(file: Uint8Array, name: string): Promise<string[]> {
  const fileName = `selected_${files++}.parquet`;
  await db.registerFileBuffer(fileName, file);
  const result = await conn.query(
    `SELECT CAST("${name}" AS VARCHAR) AS v
     FROM read_parquet('${fileName}', file_row_number = true) ORDER BY file_row_number`,
  );
  await db.dropFile(fileName);
  return result.toArray().map((row) => String(row.toJSON().v));
}

/** The first field of each row of a CSV file, its header left out. */
const firstFields = (csv: string): string[] =>
  csv
    .split('\n')
    .slice(1)
    .map((line) => line.split(',')[0]!);

describe('a few rows of a table that takes half of the memory', () => {
  const COLUMNS = 40;
  const schema = [
    ...Array.from({ length: COLUMNS }, (_, i) => column(`c${i}`, 'DOUBLE', 'float')),
    ROWID,
  ];
  let memoryLimit = '';

  beforeAll(async () => {
    const [row] = (await conn.query(`SELECT current_setting('memory_limit') AS value`)).toArray();
    memoryLimit = String(row!.toJSON().value);
    const values = Array.from({ length: COLUMNS }, (_, i) => `(i + ${i})::DOUBLE AS c${i}`);
    await conn.query(
      `CREATE TABLE wide AS SELECT ${values.join(', ')}, i AS "__rowid__" FROM range(250000) t(i)`,
    );
    // The table takes 130 MB, and a second copy of it does not fit.
    await conn.query(`SET memory_limit = '200MB'`);
  }, 60_000);

  afterAll(async () => {
    await conn.query(`SET memory_limit = '${memoryLimit}'`);
    await conn.query(`DROP TABLE wide`);
  });

  const sorts: [string, SortColumn[]][] = [
    ['in the order of the data', []],
    ['sorted', [{ column: 'c1', direction: 'desc' }]],
  ];
  const selections: [string, number[]][] = [
    ['two rows apart', [10, 12]],
    ['two neighbours far down', [200000, 200001]],
  ];
  const cases = sorts.flatMap(([order, sortColumns]) =>
    selections.map(([name, rows]) => ({ name: `${name}, ${order}`, rows, sortColumns })),
  );

  it.each(cases)('$name', async ({ rows, sortColumns }) => {
    const expected = rows.map((row) => (sortColumns.length === 0 ? row : 249999 - row));
    const { ctx } = context(schema, rows, { sortColumns });
    expect(firstFields(await exportToCSV('wide', { scope: 'selected' }, ctx)).map(Number)).toEqual(
      expected,
    );
    const file = await exportToParquet('wide', { scope: 'selected' }, ctx);
    expect((await parquetColumn(file, 'c0')).map(Number)).toEqual(expected);
  });
});

describe('a source with a column named as the query names its positions', () => {
  it.each(['__row_idx__', '__ROW_IDX__'])('%s', async (name) => {
    await conn.query(
      `CREATE OR REPLACE TABLE named AS
       SELECT 'row' || i AS v, (9 - i)::INTEGER AS "${name}", i AS "__rowid__" FROM range(10) t(i)`,
    );
    const schema = [column('v', 'VARCHAR', 'string'), column(name, 'INTEGER', 'integer'), ROWID];
    const { ctx } = context(schema, [1, 3]);
    expect(await exportToCSV('named', { scope: 'selected' }, ctx)).toBe(
      `v,${name}\nrow1,8\nrow3,6`,
    );
    const file = await exportToParquet('named', { scope: 'selected' }, ctx);
    expect(await parquetColumn(file, 'v')).toEqual(['row1', 'row3']);

    // Sorted and filtered by it, too.
    const sortColumns: SortColumn[] = [{ column: name, direction: 'asc' }];
    const filters: Filter[] = [{ type: 'range', column: name, min: 2, max: 9, maxInclusive: true }];
    const sorted = context(schema, [0, 2], { sortColumns, filters });
    expect(await exportToCSV('named', { scope: 'selected' }, sorted.ctx)).toBe(
      `v,${name}\nrow7,2\nrow5,4`,
    );
  });
});

describe('large selections', () => {
  const ROWS = 60_000;
  const schema = [
    column('id', 'INTEGER', 'integer'),
    column('g', 'INTEGER', 'integer'),
    column('s', 'VARCHAR', 'string'),
    ROWID,
  ];
  const sortColumns: SortColumn[] = [
    { column: 'g', direction: 'desc' },
    { column: 's', direction: 'asc' },
  ];
  const filters: Filter[] = [{ type: 'range', column: 'id', min: 100, max: 55_000 }];

  beforeAll(async () => {
    await conn.query(
      `CREATE TABLE many AS
       SELECT ((i * 7919) % ${ROWS})::INTEGER AS id,
              CASE WHEN i % 11 = 0 THEN NULL ELSE i % 5 END::INTEGER AS g,
              CASE WHEN i % 3 = 0 THEN NULL ELSE 's' || (i % 4) END AS s,
              i AS "__rowid__"
       FROM range(${ROWS}) t(i)`,
    );
  });

  /** The ids of the whole view, in its order. */
  async function view(more: Partial<ExportContext>): Promise<string[]> {
    const where = filtersToWhereClause(more.filters ?? []);
    const order = (more.sortColumns ?? []).map((s) => `"${s.column}" ${s.direction}, `).join('');
    const result = await conn.query(
      `SELECT CAST(id AS VARCHAR) AS id FROM many ${where && `WHERE ${where}`}
       ORDER BY ${order}"__rowid__"`,
    );
    return result.toArray().map((row) => String(row.toJSON().id));
  }

  const span = (start: number, end: number): number[] =>
    Array.from({ length: end - start }, (_, i) => start + i);

  const selections: [string, number[]][] = [
    ['all rows but one', span(0, 50_000).filter((i) => i !== 25_000)],
    ['one long run', span(20_000, 45_000)],
    ['every other row', span(0, 25_000).map((i) => i * 2)],
    ['rows, a long run, and rows again', [3, 5, ...span(1_000, 31_500), 40_000, 40_001, 40_009]],
    ['runs shorter than a batch', [...span(0, 9_000), ...span(9_500, 18_000), 30_000]],
    ['more than the view has', [...span(30_000, 80_000), 90_000, 90_002]],
    ['none that the view has', [90_000, 90_002]],
  ];
  const views: [string, Partial<ExportContext>][] = [
    ['all rows', {}],
    ['a filtered view', { filters }],
    ['a sorted and filtered view', { sortColumns, filters }],
  ];
  const cases = views.flatMap(([of, more]) =>
    selections.map(([name, rows]) => ({ name: `${name}, of ${of}`, rows, more })),
  );

  it.each(cases)('$name', async ({ rows, more }) => {
    const all = await view(more);
    const expected = rows.map((row) => all[row]).filter((id) => id !== undefined);
    // The order the rows were selected in does not matter.
    const { ctx } = context(schema, [...rows].reverse(), more);
    const csv = await exportToCSV('many', { scope: 'selected' }, ctx);
    expect(firstFields(csv)).toEqual(expected);
    const file = await exportToParquet('many', { scope: 'selected' }, ctx);
    expect(await parquetColumn(file, 'id')).toEqual(expected);
  });

  it('reads long runs as one run is read, and numbers the view for the rest only', async () => {
    const { ctx, sent } = context(
      schema,
      span(0, 50_000).filter((i) => i !== 25_000),
    );
    await exportToCSV('many', { scope: 'selected' }, ctx);
    const pages = sent.map((sql) => /LIMIT (\d+) OFFSET (\d+)/.exec(sql)?.slice(1).map(Number));
    expect(pages).toEqual([
      [BATCH_SIZE, 0],
      [BATCH_SIZE, 10_000],
      [5_000, 20_000],
      [BATCH_SIZE, 25_001],
      [BATCH_SIZE, 35_001],
      [4_999, 45_001],
    ]);

    const mixed = context(schema, [3, 5, ...span(1_000, 11_000), 40_000, 40_001, 40_009]);
    await exportToCSV('many', { scope: 'selected' }, mixed.ctx);
    expect(mixed.sent.map((sql) => sql.includes('ROW_NUMBER()'))).toEqual([true, false, true]);
  });
});
