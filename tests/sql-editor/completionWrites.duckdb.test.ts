/**
 * What the completion writes for a column, read by DuckDB: the column, for
 * any name. The words DuckDB keeps for itself are its own list
 * (`duckdb_keywords()`), so a new version with another one fails here.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RESERVED_WORDS, columnNameSql } from '@/sql-editor/columnNameSql';
import { quoteIdentifier } from '@/filters/FilterSQL';
import { createNodeDuckDB, type NodeDuckDBHarness } from '../helpers/duckdbNode';

describe('columnNameSql', () => {
  let duck: NodeDuckDBHarness;
  let keywords: { word: string; category: string }[];
  const rows = async (sql: string) =>
    (await duck.conn.query(sql)).toArray() as Record<string, unknown>[];

  /** The expressions of `n`, a column holding 7, that DuckDB fails or reads otherwise. */
  async function misread(name: string, n: string): Promise<string[]> {
    await duck.conn.query(
      `CREATE OR REPLACE TABLE t AS SELECT 7::INTEGER AS ${quoteIdentifier(name)}, 1 AS __other`,
    );
    const tests = [
      `${n} = 7`,
      `1 + ${n} = 8`,
      `${n} - 1 = 6`,
      `-${n} = -7`,
      `${n} IS NOT NULL`,
      `NOT (${n} = 8)`,
      `${n} IN (7)`,
      `${n} BETWEEN 7 AND 7`,
      `${n}::VARCHAR LIKE '7'`,
      `abs(${n}) = 7`,
      `CAST(${n} AS BIGINT) = 7`,
      `coalesce(__other, ${n}) + ${n} = 8`,
      `CASE WHEN ${n} = 7 THEN ${n} ELSE 0 END = 7`,
      `sum(${n}) OVER () = 7`,
    ];
    const read = async (select: readonly string[]) => {
      try {
        const columns = select.map((test, i) => `(${test}) AS c${i}`).join(', ');
        const [row] = await rows(`SELECT ${columns} FROM t`);
        return select.filter((_, i) => row![`c${i}`] !== true);
      } catch {
        return null;
      }
    };
    const together = await read(tests);
    if (together !== null) return together;
    // One fails them all: find which.
    const wrong: string[] = [];
    for (const test of tests) if ((await read([test]))?.length !== 0) wrong.push(test);
    return wrong;
  }

  beforeAll(async () => {
    duck = await createNodeDuckDB();
    keywords = (
      await rows('SELECT keyword_name AS word, keyword_category AS category FROM duckdb_keywords()')
    ).map((r) => ({ word: String(r.word), category: String(r.category) }));
  });
  afterAll(() => duck.cleanup());

  it('writes every keyword of DuckDB so that it is read as the column', async () => {
    expect(keywords.length).toBeGreaterThan(400);
    const wrong: Record<string, string[]> = {};
    for (const { word } of keywords) {
      const failed = await misread(word, columnNameSql(word));
      if (failed.length > 0) wrong[word] = failed;
    }
    expect(wrong).toEqual({});
  }, 60_000);

  it('quotes no word that DuckDB reads as a column without', async () => {
    const needless: string[] = [];
    for (const word of RESERVED_WORDS) {
      if ((await misread(word, word)).length === 0) needless.push(word);
    }
    expect(needless).toEqual([]);
  }, 60_000);

  it.each([
    // Names that are not keywords, and that DuckDB could take for a function or a value.
    ...['current_date', 'current_time', 'current_timestamp', 'localtime', 'localtimestamp'],
    ...['current_user', 'user', 'rowid', 'today', 'now', 'nan', 'inf', 'infinity', 'e', 'x', '_'],
    ...['price', 'Price', 'c0', 'größe', 'ÉLAN', '測試', 'नाम', 'cafe\u0301', 'x²', '٣'],
    ...['Order Total', ' a', 'a ', 'unit-price', '2024', '1e5', 'name$', '$1', 'a.b', 'a"b', `a'b`],
    ...['ORDER', 'Left', '🔑id', '"', 'a\nb', 'a\u00a0b', '*', '--', '/*', ';'],
  ])('writes %j so that it is read as the column', async (name) => {
    expect(await misread(name, columnNameSql(name))).toEqual([]);
  });

  it('leaves plain names as they are', () => {
    for (const name of [
      'price',
      'Price',
      '_x',
      'c0',
      'größe',
      'नाम',
      'name',
      'type',
      'date',
      'year',
    ])
      expect(columnNameSql(name)).toBe(name);
  });

  it('leaves a name that cannot be written in SQL as it is', () => {
    expect(columnNameSql('')).toBe('');
    expect(columnNameSql('a\0b')).toBe('a\0b');
  });
});
