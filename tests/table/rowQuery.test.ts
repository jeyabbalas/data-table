/**
 * SQL shape of `buildRowQuery` and `buildRowColumnsQuery`. What the shapes
 * return on a real engine is `rowQuery.duckdb.test.ts`'s subject; this file
 * pins the text.
 */
import { describe, expect, it } from 'vitest';

import type { ColumnSchema, SortColumn } from '@/core/types';
import { gridValueSQL } from '@/data/valueSql';
import { buildRowColumnsQuery, buildRowQuery, type RowQuery } from '@/table/rowQuery';

const SCHEMA: ColumnSchema[] = [
  { name: 'id', type: 'integer', nullable: false, originalType: 'INTEGER' },
  { name: 'tag', type: 'string', nullable: true, originalType: 'VARCHAR' },
  { name: 'wait', type: 'interval', nullable: true, originalType: 'INTERVAL' },
  { name: 'doc', type: 'string', nullable: true, originalType: 'JSON' },
  { name: 'raw', type: 'string', nullable: true, originalType: 'BLOB' },
  { name: 'tags', type: 'nested', nullable: true, originalType: 'INTEGER[]' },
  { name: 'trio', type: 'nested', nullable: true, originalType: 'INTEGER[3]' },
  {
    name: 'point',
    type: 'nested',
    nullable: true,
    originalType: 'STRUCT(x DOUBLE, y DOUBLE, tier VARCHAR)',
  },
  { name: 'attrs', type: 'nested', nullable: true, originalType: 'MAP(VARCHAR, INTEGER)' },
  { name: 'either', type: 'nested', nullable: true, originalType: 'UNION(n INTEGER, s VARCHAR)' },
  { name: 'v', type: 'nested', nullable: true, originalType: 'VARIANT' },
  // The DuckDB type decides, whatever the DataType says.
  { name: 'words', type: 'string', nullable: true, originalType: 'VARCHAR[]' },
];

const NESTED = ['tags', 'trio', 'point', 'attrs', 'either', 'v', 'words'];

/** The projection `selectList` makes for a column of SCHEMA read as text. */
function asText(name: string): string {
  const column = SCHEMA.find((c) => c.name === name)!;
  return `${gridValueSQL(column, `"${name}"`)} AS "${name}"`;
}

function query(overrides: Partial<RowQuery> = {}): RowQuery {
  return {
    tableName: 't',
    columns: ['id', 'tag'],
    sortColumns: [],
    filters: [],
    offset: 256,
    limit: 128,
    schema: SCHEMA,
    rowidFastPath: false,
    ...overrides,
  };
}

describe('buildRowQuery', () => {
  it('fast path: a __rowid__ range, ordered, with a defensive LIMIT and no OFFSET', () => {
    expect(buildRowQuery(query({ rowidFastPath: true }))).toBe(
      'SELECT "__rowid__", "id", "tag" FROM "t"' +
        ' WHERE "__rowid__" >= 256 AND "__rowid__" < 384' +
        ' ORDER BY "__rowid__" ASC LIMIT 128',
    );
  });

  it('writes a sort direction as ASC or DESC, whatever else is in its place', () => {
    const sorted = (direction: string) =>
      buildRowQuery(
        query({ sortColumns: [{ column: 'tag', direction }] as unknown as SortColumn[] }),
      );
    expect(sorted('asc, (SELECT 1)')).toBe(sorted('asc'));
    expect(sorted('desc; SELECT 1')).toBe(sorted('asc'));
    // As callers without types have it.
    expect(sorted('DESC')).toBe(sorted('desc'));
  });

  it('sorted: pages row ids in a subquery, then reads those rows in the same order', () => {
    const sql = buildRowQuery(query({ sortColumns: [{ column: 'tag', direction: 'desc' }] }));
    expect(sql).toBe(
      'SELECT "__rowid__", "id", "tag" FROM "t"' +
        ' WHERE "__rowid__" IN (' +
        'SELECT "__rowid__" FROM "t" ORDER BY "tag" DESC, "__rowid__" ASC LIMIT 128 OFFSET 256' +
        ') ORDER BY "t"."tag" DESC, "t"."__rowid__" ASC',
    );
  });

  it('filtered: the WHERE clause goes in the subquery only', () => {
    const sql = buildRowQuery(query({ filters: [{ type: 'point', column: 'tag', value: 'A' }] }));
    expect(sql).toBe(
      'SELECT "__rowid__", "id", "tag" FROM "t"' +
        ' WHERE "__rowid__" IN (' +
        `SELECT "__rowid__" FROM "t" WHERE "tag" = 'A' ORDER BY "__rowid__" ASC LIMIT 128 OFFSET 256` +
        ') ORDER BY "t"."__rowid__" ASC',
    );
  });

  it('sorting by __rowid__ adds no tiebreaker to either ORDER BY', () => {
    const sql = buildRowQuery(
      query({
        sortColumns: [
          { column: '__rowid__', direction: 'desc' },
          { column: 'id', direction: 'asc' },
        ],
      }),
    );
    expect(sql).toContain('ORDER BY "__rowid__" DESC, "id" ASC LIMIT 128 OFFSET 256)');
    expect(sql).toMatch(/ORDER BY "t"\."__rowid__" DESC, "t"\."id" ASC$/);
  });

  it('the outer ORDER BY names the table, so a cast interval column sorts by value', () => {
    const sql = buildRowQuery(
      query({ columns: ['wait'], sortColumns: [{ column: 'wait', direction: 'asc' }] }),
    );
    expect(sql).toMatch(/^SELECT "__rowid__", CAST\("wait" AS VARCHAR\) AS "wait" FROM "t"/);
    expect(sql).toMatch(/ORDER BY "t"\."wait" ASC, "t"\."__rowid__" ASC$/);
  });

  it('quotes a table name that needs escaping everywhere it appears', () => {
    const sql = buildRowQuery(
      query({ tableName: 'my "data"', sortColumns: [{ column: 'id', direction: 'asc' }] }),
    );
    // Both FROMs and both qualifiers in the outer ORDER BY.
    expect(sql.match(/"my ""data"""/g)).toHaveLength(4);
    expect(sql).toMatch(/ORDER BY "my ""data"""\."id" ASC, "my ""data"""\."__rowid__" ASC$/);
  });

  it('drops a __rowid__ in the visible columns, which it always selects first', () => {
    const sql = buildRowQuery(query({ columns: ['tag', '__rowid__', 'id'], rowidFastPath: true }));
    expect(sql).toMatch(/^SELECT "__rowid__", "tag", "id" FROM/);
  });
});

describe('columns read as text', () => {
  const expectedList = ['"__rowid__"', '"id"', '"tag"', '"doc"', ...NESTED.map(asText)].join(', ');

  it('a list shows 32 items and how many more; a short array is a plain cast', () => {
    expect(asText('tags')).toBe(
      `left(CAST(list_transform(list_resize("tags", least(len("tags"), 32)), lambda x1: x1) AS VARCHAR), -1)` +
        ` || CASE WHEN len("tags") > 32 THEN ', … +' || (len("tags") - 32) ELSE '' END || ']' AS "tags"`,
    );
    expect(asText('trio')).toBe('CAST("trio" AS VARCHAR) AS "trio"');
    // Text items are capped at 1,000 graphemes on top.
    expect(asText('words')).toMatch(
      /^list_transform\(\[left\(CAST\(list_transform\(list_resize\("words", /,
    );
    expect(asText('words')).toMatch(/ AS "words"$/);
  });

  it('in a block, by either path; scalar and JSON columns are left alone', () => {
    const columns = ['id', 'tag', 'doc', ...NESTED];
    for (const rowidFastPath of [true, false]) {
      const sql = buildRowQuery(query({ columns, rowidFastPath }));
      expect(sql.startsWith(`SELECT ${expectedList} FROM "t" WHERE `)).toBe(true);
    }
  });

  it('in a top-up by row id', () => {
    expect(
      buildRowColumnsQuery({
        tableName: 't',
        columns: ['id', 'tag', 'doc', ...NESTED],
        rowids: [3, 1, 2],
        schema: SCHEMA,
      }),
    ).toBe(`SELECT ${expectedList} FROM "t" WHERE "__rowid__" IN (3, 1, 2)`);
  });

  it('a BLOB shows its first 256 bytes, and an interval keeps its plain cast', () => {
    const sql = buildRowQuery(query({ columns: ['raw', 'wait'], rowidFastPath: true }));
    expect(sql).toContain(`${asText('raw')}, CAST("wait" AS VARCHAR) AS "wait" FROM "t"`);
    expect(asText('raw')).toContain('CAST("raw"[1:256] AS VARCHAR)');
  });

  it('a column the schema does not know is read as it is', () => {
    const sql = buildRowColumnsQuery({ tableName: 't', columns: ['tags'], rowids: [0] });
    expect(sql).toBe('SELECT "__rowid__", "tags" FROM "t" WHERE "__rowid__" IN (0)');
  });

  it('a sort on a nested column orders by the table column, not the text alias', () => {
    const sql = buildRowQuery(
      query({ columns: ['tags'], sortColumns: [{ column: 'tags', direction: 'desc' }] }),
    );
    expect(sql.startsWith(`SELECT "__rowid__", ${asText('tags')} FROM "t" WHERE`)).toBe(true);
    expect(sql).toContain('ORDER BY "tags" DESC, "__rowid__" ASC LIMIT 128 OFFSET 256)');
    expect(sql).toMatch(/ORDER BY "t"\."tags" DESC, "t"\."__rowid__" ASC$/);
  });
});
