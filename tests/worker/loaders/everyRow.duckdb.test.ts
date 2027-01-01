/**
 * Column types follow from every row of a CSV or JSON file, on a real DuckDB.
 *
 * DuckDB types a column from its first 20,480 rows by itself, and casts what
 * comes later to that type: a late `0.4` in a column of whole numbers loaded
 * as 0, `02139` as 2139, and a late timestamp in a column of dates lost its
 * time, each without a sign.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadCSV } from '@/worker/loaders/csv';
import { loadJSON } from '@/worker/loaders/json';
import type { CSVLoadOptions, JSONLoadOptions, LoadResult } from '@/worker/loaders/types';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../../helpers/duckdbNode';

/** More rows than DuckDB samples by itself. */
const ROWS = 25_000;

describe('column types from every row (real DuckDB)', () => {
  let harness: NodeDuckDBHarness;
  const ctx = () => ({ db: harness.db, conn: harness.conn });

  beforeAll(async () => {
    harness = await createNodeDuckDB();
  }, 30_000);

  afterAll(async () => {
    await harness?.cleanup();
  });

  const types = (result: LoadResult) =>
    Object.fromEntries(result.schema.slice(1).map((c) => [c.name, c.originalType]));

  /** The text of `column` from row `from` on. */
  async function texts(column: string, from = ROWS): Promise<unknown[]> {
    const result = await harness.conn.query(
      `SELECT CAST("${column}" AS VARCHAR) AS v FROM t WHERE __rowid__ >= ${from} ORDER BY __rowid__`,
    );
    return result.toArray().map((row) => row.toJSON().v as unknown);
  }

  describe('CSV', () => {
    const load = (text: string, options: CSVLoadOptions = {}) =>
      loadCSV(text, { tableName: 't', ...options }, ctx());
    /** One column `a`, `first` in the rows DuckDB samples and `late` after them. */
    const column = (first: string, late: string[]) =>
      [
        'a,n',
        ...Array.from({ length: ROWS }, (_, i) => `${first},${i}`),
        ...late.map((v) => `${v},0`),
      ] //
        .join('\n');

    it.each([
      ['a decimal among whole numbers', '0', ['0.4', '12.7'], 'DOUBLE', ['0.4', '12.7']],
      ['a ZIP code that starts with 0', '12345', ['02139'], 'VARCHAR', ['02139']],
      ['text among numbers', '1', ['n/a'], 'VARCHAR', ['n/a']],
      [
        'a time of day in a column of dates',
        '2024-03-15',
        ['2024-03-15 14:30:00'],
        'TIMESTAMP',
        ['2024-03-15 14:30:00'],
      ],
      [
        'an offset in a column of timestamps',
        '2024-03-15 14:30:00',
        ['2024-03-15 14:30:00+05:30'],
        'TIMESTAMP WITH TIME ZONE',
        ['2024-03-15 09:00:00+00'],
      ],
      ['another separator in a date', '2024-03-15', ['2024/03/16'], 'DATE', ['2024-03-16']],
      ['PM in a column of times', '02:30:00', ['02:30:00 PM'], 'VARCHAR', ['02:30:00 PM']],
    ])('keeps %s that comes after row 20,480', async (_label, first, late, type, expected) => {
      const result = await load(column(first, late));
      expect(result.rowCount).toBe(ROWS + late.length);
      expect(types(result)['a']).toBe(type);
      expect(await texts('a')).toEqual(expected);
    });

    it.each([
      ['`UTC` after the time', '2024-03-15 14:30:00 UTC', '2024-03-15 14:30:00'],
      ['AM and PM', '03/25/2024 02:30:00 PM', '2024-03-25 14:30:00'],
    ])('reads timestamps with %s', async (_label, value, expected) => {
      const result = await load(`a,n\n${value},1\n${value},2\n`);
      expect(types(result)['a']).toBe('TIMESTAMP');
      expect(await texts('a', 1)).toEqual([expected]);
    });

    it('reads `infinity` in a column of dates, as PostgreSQL writes it', async () => {
      const result = await load('a\n2024-03-15\ninfinity\n-infinity\n');
      expect(types(result)['a']).toBe('DATE');
      expect(await texts('a', 1)).toEqual(['infinity', '-infinity']);
    });

    it('reads quotes that first come after row 20,480', async () => {
      // Read as part of the text, they stayed in the value, and a comma
      // between them failed the load.
      await load(column('x', ['"Smith, John"', '"3.5"" floppy"']));
      expect(await texts('a')).toEqual(['Smith, John', '3.5" floppy']);
    });

    it('reads column names with quotes, apostrophes and a byte-order mark', async () => {
      const result = await load(`it's,"say ""hi""",\ufeffid,a,a\n1,x,2,3,4\n`);
      expect(types(result)).toEqual({
        "it's": 'BIGINT',
        'say "hi"': 'VARCHAR',
        id: 'BIGINT',
        a: 'BIGINT',
        a_1: 'BIGINT',
      });
    });

    it.each([
      ['a row longer than the header after DuckDB’s own sample', ROWS],
      ['one within it', 3000],
    ])('names the line of %s', async (_label, at) => {
      const rows = Array.from({ length: at }, (_, i) => `${i},x`);
      const text = ['a,b', ...rows, '1,x,extra', '2,y'].join('\n');
      await expect(load(text)).rejects.toThrow(new RegExp(`Line: ${at + 2}\\b`));
    });

    it('reads as many rows as `sampleSize` says', async () => {
      // The faster way, for an app that knows its files.
      const text = column('0', ['0.4']);
      expect(types(await load(text, { sampleSize: 1000 }))['a']).toBe('BIGINT');
      expect(types(await load(text, { sampleSize: -1 }))['a']).toBe('DOUBLE');
    });
  });

  describe.each(['array', 'ndjson'] as const)('JSON (%s)', (format) => {
    const load = (rows: unknown[], options: JSONLoadOptions = {}) =>
      loadJSON(
        format === 'array' ? JSON.stringify(rows) : rows.map((r) => JSON.stringify(r)).join('\n'),
        { tableName: 't', ...options },
        ctx(),
      );
    const column = (first: unknown, late: unknown[]) => [
      ...Array.from({ length: ROWS }, () => ({ a: first })),
      ...late.map((a) => ({ a })),
    ];

    it.each([
      ['a decimal among whole numbers', 0, [0.4, 12.7], 'DOUBLE', ['0.4', '12.7']],
      ['one in a list', [1], [[1.5]], 'DOUBLE[]', ['[1.5]']],
      ['one in an object', { x: 1 }, [{ x: 1.5 }], 'STRUCT(x DOUBLE)', ["{'x': 1.5}"]],
      ['true among numbers', 1, [true], 'JSON', ['true']],
      [
        'an offset in a column of times',
        '10:00:00',
        ['10:00:00+05:30'],
        'VARCHAR',
        ['10:00:00+05:30'],
      ],
      // DuckDB guesses a type for these two that it then cannot read.
      ['a date in a column of times', '10:00:00', ['2024-03-15'], 'VARCHAR', ['2024-03-15']],
      [
        'a time of day in a column of dates',
        '2024-03-15',
        ['2024-03-15 14:30:00'],
        'VARCHAR',
        ['2024-03-15 14:30:00'],
      ],
      // Text takes a later value of any kind as it stands, so it stays text
      // rather than JSON, whose strings show their quotes.
      ['a number in a column of text', 'x', [0.4, true], 'VARCHAR', ['0.4', 'true']],
    ])('keeps %s that comes after row 20,480', async (_label, first, late, type, expected) => {
      const result = await load(column(first, late));
      expect(result.rowCount).toBe(ROWS + late.length);
      expect(types(result)['a']).toBe(type);
      expect(await texts('a')).toEqual(expected);
    });

    it('loads a key that first comes after row 20,480', async () => {
      const result = await load([...column(1, []), { a: 2, b: 'late' }]);
      expect(types(result)).toEqual({ a: 'BIGINT', b: 'VARCHAR' });
      expect(await texts('b')).toEqual(['late']);
    });

    it('reads as many rows as `sampleSize` says', async () => {
      const rows = column(0, [0.4]);
      expect(types(await load(rows, { sampleSize: 1000 }))['a']).toBe('BIGINT');
      expect(types(await load(rows, { sampleSize: -1 }))['a']).toBe('DOUBLE');
    });
  });
});
