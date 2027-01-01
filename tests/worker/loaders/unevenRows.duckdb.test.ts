/**
 * CSV files whose rows differ in length or in line ends, on a real DuckDB.
 *
 * By itself DuckDB drops the rows above a longer one, puts a file with one
 * short row into a single text column, and refuses a file that mixes Windows
 * and Unix line ends.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadCSV } from '@/worker/loaders/csv';
import type { CSVLoadOptions, LoadResult } from '@/worker/loaders/types';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../../helpers/duckdbNode';

const times = (n: number, f: (i: number) => string): string[] =>
  Array.from({ length: n }, (_, i) => f(i));

describe('uneven CSV files (real DuckDB)', () => {
  let harness: NodeDuckDBHarness;

  beforeAll(async () => {
    harness = await createNodeDuckDB();
  }, 30_000);

  afterAll(async () => {
    await harness?.cleanup();
  });

  const load = (text: string | string[], options: CSVLoadOptions = {}) =>
    loadCSV(
      typeof text === 'string' ? text : text.join('\n'),
      { tableName: 't', ...options },
      { db: harness.db, conn: harness.conn },
    );
  const types = (result: LoadResult) =>
    Object.fromEntries(result.schema.slice(1).map((c) => [c.name, c.originalType]));
  const warnings = (result: LoadResult) =>
    (result.warnings ?? []).map(({ code, details }) => ({ code, details }));
  const padded = (rows: number) => [{ code: 'LOAD_ROWS_PADDED', details: { rows } }];
  const skipped = (lines: number) => [{ code: 'LOAD_LINES_SKIPPED', details: { lines } }];
  const rows = async (where = 'true') =>
    (
      await harness.conn.query(
        `SELECT * EXCLUDE (__rowid__) FROM t WHERE ${where} ORDER BY __rowid__`,
      )
    )
      .toArray()
      .map((row) =>
        Object.values(row.toJSON()).map((v) => (typeof v === 'bigint' ? Number(v) : v)),
      );

  describe('rows of different lengths', () => {
    it.each([
      [
        'longer rows after shorter ones',
        [...times(100, (i) => `${i},x`), ...times(5, (i) => `${i},x,y`)],
        100,
      ],
      [
        'one long row',
        [...times(100, (i) => `${i},x`), '7,x,y', ...times(1000, (i) => `${i},z`)],
        1100,
      ],
      ['a long row after few short ones', ['1,x', '2,y', '3,z', '4,x,y'], 3],
    ])('keeps every row of a file with %s', async (_label, lines, short) => {
      const result = await load(['a,b', ...lines]);
      expect(result.rowCount).toBe(lines.length);
      expect(types(result)).toEqual({ a: 'BIGINT', b: 'VARCHAR', column2: 'VARCHAR' });
      expect(warnings(result)).toEqual(padded(short));
    });

    it('keeps them when every column is text', async () => {
      const result = await load(['a,b', ...times(100, (i) => `k${i},x`), 'k,x,extra']);
      expect(result.rowCount).toBe(101);
      expect(types(result)).toEqual({ a: 'VARCHAR', b: 'VARCHAR', column2: 'VARCHAR' });
    });

    it.each([
      ['early', ['1,2,3', '4,5', ...times(50, (i) => `${i},1,2`)], 1],
      ['after row 20,480', [...times(25_000, (i) => `${i},1,2`), '4,5'], 25_000],
    ])('fills one short row that comes %s', async (_label, lines, at) => {
      const result = await load(['a,b,c', ...lines]);
      expect(result.rowCount).toBe(lines.length);
      expect(types(result)).toEqual({ a: 'BIGINT', b: 'BIGINT', c: 'BIGINT' });
      expect(await rows(`__rowid__ = ${at}`)).toEqual([[4, 5, null]]);
      expect(warnings(result)).toEqual(padded(1));
    });

    it('fills every row when the header is longer than them', async () => {
      const result = await load('a,b,c\n1,2\n3,4\n5,6\n');
      expect(types(result)).toMatchObject({ a: 'BIGINT', b: 'BIGINT' });
      expect(await rows()).toEqual([
        [1, 2, null],
        [3, 4, null],
        [5, 6, null],
      ]);
    });

    it('reads line breaks in quotes beside a short row, and counts no empty field', async () => {
      const result = await load('a,b,c\n1,"x\ny",3\n4,5\n\n6,,\n');
      expect(await rows()).toEqual([
        [1, 'x\ny', 3],
        [4, '5', null],
        [6, null, null],
      ]);
      expect(warnings(result)).toEqual(padded(1));
    });

    it('reads the dates of such a file by the same rules', async () => {
      const result = await load('d,e,n\n03/25/2024,01/02/2024,1\n03/04/2024,03/04/2024\n');
      expect(types(result)).toEqual({ d: 'DATE', e: 'VARCHAR', n: 'BIGINT' });
      expect(warnings(result)).toEqual(padded(1));
    });

    it('leaves one column of text with commas in it as it is', async () => {
      for (const lines of [
        ['address', '1 Main St, Springfield', '2 Oak Ave', '3 Elm St, Shelbyville, USA', '4 Pine'],
        ['name', 'Smith, John', 'Doe, Jane', 'Roe, Ann', 'Prince'],
        ['Dear all, hi', 'second line', 'third', 'a fourth, with, commas', 'fifth'],
      ]) {
        const result = await load(lines);
        expect(types(result)).toEqual({ [lines[0]!]: 'VARCHAR' });
        expect(await rows()).toEqual(lines.slice(1).map((line) => [line]));
        expect(warnings(result)).toEqual([]);
      }
    });

    it('keeps the rows that start with #', async () => {
      // DuckDB takes these for comments once it fills short rows.
      const lines = ['#4,2,3', 'x,5', '#7,8,9', 'y,1,2', '#3,1'];
      const result = await load(['unit,b,c', ...lines]);
      expect((await rows()).map((row) => row[0])).toEqual(['#4', 'x', '#7', 'y', '#3']);
      expect(warnings(result)).toEqual(padded(2));
    });

    it.each([
      ['shorter', '2,7'],
      ['longer', '2,7,G,x'],
    ])('keeps a header that starts with # above a %s row', async (_label, odd) => {
      const result = await load(['# made in 2024', '#CHROM,POS,REF', '1,5,A', '1,6,C', odd]);
      expect(result.columns.slice(1, 4)).toEqual(['#CHROM', 'POS', 'REF']);
      expect(result.rowCount).toBe(3);
    });

    it('drops no row over a delimiter that only one value holds', async () => {
      const lines = [',1.5,F,7,extra', 'x,2.5,T,8', 'semi;colon,3.5,T,9', ',4.5,F,1'];
      expect((await load(['a,b,c,d', ...lines])).rowCount).toBe(lines.length);
    });

    it.each([
      ['a thousands separator', ['100', '200', '1,300', '400']],
      ['several of them', ['100', '1,300', '1,400', '1,500', '1,600', '200']],
      ['a remark', ['10.5', '11.5', '12.5,late', '13.5']],
      ['a remark in the first row', ['2024-08-16,late', '2024-05-16']],
    ])('keeps every row of one column in which values hold %s', async (_label, lines) => {
      const result = await load(['amount', ...lines]);
      expect(types(result)).toEqual({ amount: 'VARCHAR' });
      expect((await rows()).flat()).toEqual(lines);
      expect(result.warnings).toEqual([]);
    });

    it('does not give the columns wrong names when only the header is short', async () => {
      // As R's write.table() writes row names: the first column has none.
      const result = await load('mpg\tcyl\nMazda\t21.5\t6\nDatsun\t22.8\t4\nHornet\t21.4\t6\n');
      expect(types(result)).toEqual({ column0: 'VARCHAR', column1: 'DOUBLE', column2: 'BIGINT' });
      expect(warnings(result)).toEqual(skipped(1));
    });
  });

  describe('lines above the header', () => {
    const table = ['id,name,v', ...times(300, (i) => `${i},x,${i}`)];
    const columns = { id: 'BIGINT', name: 'VARCHAR', v: 'BIGINT' };

    it('leaves out title lines, and says so', async () => {
      const result = await load(['Report 2024', 'Made by me', ...table]);
      expect(result.rowCount).toBe(300);
      expect(types(result)).toEqual(columns);
      expect(warnings(result)).toEqual(skipped(2));
    });

    it('leaves out a block of names and values', async () => {
      const result = await load(['Name,John', 'Date,2024', '', ...table]);
      expect(types(result)).toEqual(columns);
      expect(warnings(result)).toEqual(skipped(3));
    });

    it('leaves out titles above a file with a short row', async () => {
      const result = await load(['Report 2024', 'Made by me', ...table, '7,y']);
      expect(result.rowCount).toBe(301);
      expect(types(result)).toEqual(columns);
      expect(warnings(result)).toEqual([...skipped(2), ...padded(1)]);
    });

    it.each([
      ['blank lines', ['', '']],
      ['comments', ['# made by me', '# in 2024']],
    ])('says nothing of %s', async (_label, above) => {
      const result = await load([...above, ...table]);
      expect(types(result)).toEqual(columns);
      expect(warnings(result)).toEqual([]);
    });

    it('skips as many lines as `skip` says, 0 too, and says nothing', async () => {
      const lines = ['Report 2024', ...table];
      const skip1 = await load(lines, { skip: 1 });
      expect(types(skip1)).toEqual(columns);
      expect(warnings(skip1)).toEqual([]);

      const skip0 = await load(lines, { skip: 0 });
      expect(skip0.rowCount).toBe(301);
      expect(skip0.columns).toContain('Report 2024');
      expect(warnings(skip0).map((w) => w.code)).not.toContain('LOAD_LINES_SKIPPED');
    });

    it('fills rows that grow longer below titles, and below the lines `skip` says', async () => {
      const grows = ['a,b', ...times(100, (i) => `${i},x`), ...times(5, (i) => `${i},x,y`)];
      const expected = { a: 'BIGINT', b: 'VARCHAR', column2: 'VARCHAR' };
      const cases: [string[], CSVLoadOptions, unknown[]][] = [
        [grows, { skip: 0 }, padded(100)],
        [['Report', ...grows], {}, [...skipped(1), ...padded(100)]],
        [['Report', 'x,y,z,0', ...grows], { skip: 2 }, padded(100)],
      ];
      for (const [lines, options, told] of cases) {
        for (const lineEnd of ['\n', '\r\n', '\r']) {
          const result = await load(lines.join(lineEnd), options);
          expect(result.rowCount).toBe(105);
          expect(types(result)).toEqual(expected);
          expect(warnings(result)).toEqual(told);
        }
      }
    });
  });

  describe('line ends', () => {
    it.each([
      ['here and there', 'a,b\r\n1,x\n2,y\r\n3,z\n'],
      ['in the header only', 'a,b\r\n1,x\n2,y\n3,z\n'],
      ['at the end only', 'a,b\n1,x\n2,y\n3,z\r\n'],
    ])('reads a file with Windows line ends %s', async (_label, text) => {
      const result = await load(text);
      expect(types(result)).toEqual({ a: 'BIGINT', b: 'VARCHAR' });
      expect(await rows()).toEqual([
        [1, 'x'],
        [2, 'y'],
        [3, 'z'],
      ]);
      expect(warnings(result)).toEqual([]);
    });

    it('reads one with a short row as well', async () => {
      const result = await load('a,b,c\r\n1,2,3\n4,5\r\n6,7,8\n');
      expect(await rows()).toEqual([
        [1, 2, 3],
        [4, 5, null],
        [6, 7, 8],
      ]);
      expect(warnings(result)).toEqual(padded(1));
    });

    it('keeps the line breaks inside quotes of a file DuckDB can read', async () => {
      await load('a,b\n1,"x\r\ny"\n2,z\n');
      expect(await rows()).toEqual([
        [1, 'x\r\ny'],
        [2, 'z'],
      ]);
    });
  });
});
