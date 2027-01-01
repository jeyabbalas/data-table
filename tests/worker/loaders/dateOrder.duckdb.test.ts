/**
 * Dates whose order of day, month and year is not certain stay text, and the
 * `dateFormat` and `timestampFormat` options say what the order is, on a real
 * DuckDB.
 *
 * DuckDB guesses: `03/04/2024` loaded as April 3 unless one of the first
 * 2,000 or so rows had a day above 12 in second place, and `14/02/24` as
 * 2014-02-24. In JSON it guesses value by value, so `03-04-2024` loaded as
 * April 3 and `03-25-2024` beside it as March 25.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadCSV } from '@/worker/loaders/csv';
import { loadJSON } from '@/worker/loaders/json';
import type { CSVLoadOptions, JSONLoadOptions, LoadResult } from '@/worker/loaders/types';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../../helpers/duckdbNode';

const two = (n: number) => String(n).padStart(2, '0');
const times = <T>(n: number, f: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => f(i));

describe('dates in an uncertain order (real DuckDB)', () => {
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

  async function texts(column: string, where = 'true'): Promise<unknown[]> {
    const result = await harness.conn.query(
      `SELECT CAST("${column}" AS VARCHAR) AS v FROM t WHERE ${where} ORDER BY __rowid__`,
    );
    return result.toArray().map((row) => row.toJSON().v as unknown);
  }

  describe('CSV', () => {
    /** Loads the values as column `d`, beside a column of numbers. */
    const load = (values: string[], options: CSVLoadOptions = {}) =>
      loadCSV(
        ['d;n', ...values.map((v, i) => `${v};${i}`)].join('\n'),
        { tableName: 't', ...options },
        ctx(),
      );

    it.each([
      ['the first of each month', times(12, (i) => `${two(i + 1)}/01/2024`)],
      ['with a time', times(12, (i) => `${two(i + 1)}/01/2024 09:30:15`)],
      ['with AM and PM', ['03/04/2024 02:30:00 PM', '04/05/2024 10:00:00 AM']],
      ['with dots', ['01.03.2024', '02.03.2024']],
      [
        'two-digit years, day first or year first',
        ['15/01/24', '16/01/24', '28/01/24', '01/02/24'],
      ],
      ['a two-digit year among four-digit ones', ['03/25/2024', '04/26/24']],
      ['a two-digit year among ISO dates', ['2024-03-15', '15-03-24']],
      ['one among ISO timestamps', ['2024-03-15 10:00:00', '15-03-24 10:00:00']],
    ])('keeps %s as text', async (_label, values) => {
      const result = await load(values);
      expect(types(result)).toEqual({ d: 'VARCHAR', n: 'BIGINT' });
      expect(await texts('d')).toEqual(values);
    });

    it.each([
      ['month first', ['03/04/2024', '03/25/2024'], 'DATE', ['2024-03-04', '2024-03-25']],
      ['day first', ['03.04.2024', '25.03.2024'], 'DATE', ['2024-04-03', '2024-03-25']],
      [
        'two-digit years, month first',
        ['03/04/24', '03/25/24'],
        'DATE',
        ['2024-03-04', '2024-03-25'],
      ],
      [
        'two-digit years, day first',
        ['03/04/24', '31/12/99'],
        'DATE',
        ['2024-04-03', '1999-12-31'],
      ],
      [
        'day first with a time',
        ['03/04/2024 14:30:00', '25/03/2024 10:00:00'],
        'TIMESTAMP',
        ['2024-04-03 14:30:00', '2024-03-25 10:00:00'],
      ],
      ['the year first', ['2024/03/04', '2024/04/05'], 'DATE', ['2024-03-04', '2024-04-05']],
      [
        'the year first, in full',
        ['800-01-02', '2024-01-02'],
        'DATE',
        ['0800-01-02', '2024-01-02'],
      ],
    ])('reads %s, which one row makes certain', async (_label, values, type, expected) => {
      const result = await load(values);
      expect(types(result)['d']).toBe(type);
      expect(await texts('d')).toEqual(expected);
    });

    it('loads no wrong date when the first day above 12 comes late', async () => {
      const values = [...times(25_000, (i) => `${two(1 + (i % 12))}/02/2024`), '03/25/2024'];
      expect(types(await load(values))['d']).toBe('VARCHAR');
      expect(await texts('d', '__rowid__ IN (2, 25000)')).toEqual(['03/02/2024', '03/25/2024']);
    });

    it('looks at every row for the order with `sampleSize` too', async () => {
      const sampleSize = 1000;
      const ambiguous = times(3000, (i) => `${two(1 + (i % 12))}/02/2024`);
      expect(types(await load(ambiguous, { sampleSize }))['d']).toBe('VARCHAR');
      // A late row that settles the order the sample gave, and one that refutes it.
      expect(types(await load([...ambiguous, '25/03/2024'], { sampleSize }))['d']).toBe('DATE');
      expect(types(await load([...ambiguous, '03/25/2024'], { sampleSize }))['d']).toBe('VARCHAR');
    });

    it('judges each column by itself', async () => {
      const result = await loadCSV(
        'certain,uncertain,none\n25/03/2024,01/02/2024,\n01/02/2024,03/04/2024,\n',
        { tableName: 't' },
        ctx(),
      );
      expect(types(result)).toEqual({ certain: 'DATE', uncertain: 'VARCHAR', none: 'VARCHAR' });
      expect(await texts('certain')).toEqual(['2024-03-25', '2024-02-01']);
    });
  });

  describe('JSON', () => {
    const load = (rows: unknown[], options: JSONLoadOptions = {}) =>
      loadJSON(JSON.stringify(rows), { tableName: 't', ...options }, ctx());

    it.each([
      ['month first', ['03-04-2024', '03-25-2024']],
      ['day first', ['03-04-2024', '25-03-2024']],
      ['two-digit years', ['15-01-24', '16-01-24']],
      ['a time', ['03-04-2024 10:00:00', '03-04-2024 10:00:00 PM']],
      ['ISO dates among them', ['2024-03-15', '15-03-24']],
      ['spaces around them', [' 03-04-2024 ']],
    ])('keeps dates with %s as text', async (_label, values) => {
      const result = await load(values.map((d, n) => ({ d, n })));
      expect(types(result)).toEqual({ d: 'VARCHAR', n: 'BIGINT' });
      expect(await texts('d')).toEqual(values);
    });

    it('keeps them as text inside lists and objects', async () => {
      const result = await load([{ l: ['03-04-2024'], o: { at: '03-04-2024', n: 1 } }]);
      expect(types(result)).toEqual({ l: 'VARCHAR[]', o: 'STRUCT("at" VARCHAR, n BIGINT)' });
      expect(await texts('l')).toEqual(['[03-04-2024]']);
    });

    it('loads the other columns of such a file as it would without them', async () => {
      const row = {
        iso: '2024-03-15',
        at: '2024-03-15T10:00:00+05:30',
        nested: { at: '2024-03-15T10:00:00Z' },
        'q"uote': '10:00:00',
        id: 7,
        text: 'from 03-04-2024 on',
      };
      const without = types(await load([row]));
      expect(without).toMatchObject({ iso: 'DATE', nested: 'STRUCT("at" TIMESTAMP)' });
      const result = await load([{ ...row, us: '03-04-2024' }, row]);
      expect(types(result)).toEqual({ ...without, us: 'VARCHAR' });
      expect(await texts('us')).toEqual(['03-04-2024', null]);
      expect(await texts('at')).toEqual(['2024-03-15 04:30:00', '2024-03-15 04:30:00']);
    });
  });

  describe.each([
    [
      'csv',
      (rows: Record<string, string>[], options: CSVLoadOptions) =>
        loadCSV(
          [Object.keys(rows[0]!).join(';'), ...rows.map((r) => Object.values(r).join(';'))].join(
            '\n',
          ),
          { tableName: 't', ...options },
          ctx(),
        ),
    ],
    [
      'json',
      (rows: Record<string, string>[], options: JSONLoadOptions) =>
        loadJSON(JSON.stringify(rows), { tableName: 't', ...options }, ctx()),
    ],
  ] as const)('dateFormat and timestampFormat (%s)', (_format, load) => {
    it('read a column they fit, and leave the others', async () => {
      const rows = [
        { iso: '2024-03-04', us: '03/04/2024', at: '2024-03-04 10:00:00', eu: '25.03.24', s: 'x' },
        { iso: '2024-04-05', us: '04/05/2024', at: '2024-04-05 10:00:00', eu: '26.03.24', s: 'y' },
      ];
      const result = await load(rows, { dateFormat: '%m/%d/%Y' });
      expect(types(result)).toEqual({
        us: 'DATE',
        iso: 'DATE',
        at: 'TIMESTAMP',
        eu: 'VARCHAR',
        s: 'VARCHAR',
      });
      expect(await texts('us')).toEqual(['2024-03-04', '2024-04-05']);
      expect(await texts('iso')).toEqual(['2024-03-04', '2024-04-05']);
    });

    it('read timestamps, with and without an offset', async () => {
      const rows = [{ a: '03/04/2024 02:30 PM', b: '04.03.2024 14:30 +0530' }];
      const format = { timestampFormat: '%m/%d/%Y %I:%M %p' };
      expect(types(await load(rows, format))).toEqual({ a: 'TIMESTAMP', b: 'VARCHAR' });
      expect(await texts('a')).toEqual(['2024-03-04 14:30:00']);

      const zoned = await load(rows, { timestampFormat: '%d.%m.%Y %H:%M %z' });
      expect(types(zoned)).toEqual({ a: 'VARCHAR', b: 'TIMESTAMP WITH TIME ZONE' });
      expect(await texts('b')).toEqual(['2024-03-04 09:00:00+00']);
    });

    it('keep the check for the other kind of column', async () => {
      const rows = [{ d: '03-04-2024', at: '03-04-2024 10:00:00' }];
      expect(types(await load(rows, { dateFormat: '%m-%d-%Y' }))).toEqual({
        d: 'DATE',
        at: 'VARCHAR',
      });
      expect(types(await load(rows, { timestampFormat: '%m-%d-%Y %H:%M:%S' }))).toEqual({
        d: 'VARCHAR',
        at: 'TIMESTAMP',
      });
    });

    it('leave a column as text when one value does not fit', async () => {
      const rows = times(3000, () => ({ d: '03/04/2024', e: '' }));
      rows.push({ d: 'n/a', e: '' });
      const result = await load(rows, { dateFormat: '%m/%d/%Y' });
      expect(types(result)).toEqual({ d: 'VARCHAR', e: 'VARCHAR' });
      expect(await texts('d', '__rowid__ >= 2999')).toEqual(['03/04/2024', 'n/a']);
    });

    it.each(['dateFormat', 'timestampFormat'] as const)(
      'reject a %s DuckDB cannot read, and keep the table',
      async (option) => {
        await harness.conn.query('CREATE OR REPLACE TABLE t AS SELECT 1 AS before');
        await expect(load([{ d: '1' }], { [option]: '%Y-%s' })).rejects.toMatchObject({
          code: 'LOAD_INVALID_OPTIONS',
          details: { option: `${_format}.${option}` },
        });
        const kept = await harness.conn.query('SELECT * FROM t');
        expect(kept.toArray().map((row) => row.toJSON())).toEqual([{ before: 1 }]);
      },
    );
  });

  it('dateFormat reads digits alone as dates in a CSV, as they are numbers in JSON', async () => {
    const csv = await loadCSV(
      'd,n\n20240304,1\n20240405,2\n',
      { tableName: 't', dateFormat: '%Y%m%d' },
      ctx(),
    );
    expect(types(csv)).toEqual({ d: 'DATE', n: 'BIGINT' });
    expect(await texts('d')).toEqual(['2024-03-04', '2024-04-05']);
    const json = await loadJSON(
      '[{"d":20240304,"s":"20240304"}]',
      { tableName: 't', dateFormat: '%Y%m%d' },
      ctx(),
    );
    expect(types(json)).toEqual({ d: 'BIGINT', s: 'DATE' });
  });
});
