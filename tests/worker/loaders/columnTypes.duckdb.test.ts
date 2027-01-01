/**
 * The `types` of `sourceOptions.csv` and `sourceOptions.json`, on a real
 * DuckDB: a column loads as the type the app gives it, from the file's own
 * text, where a guess loses something: a column of `F` loads as false, and
 * ids of 20 digits as DOUBLE, which holds 17.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { loadCSV } from '@/worker/loaders/csv';
import { loadJSON } from '@/worker/loaders/json';
import type { CSVLoadOptions, JSONLoadOptions, LoadResult } from '@/worker/loaders/types';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../../helpers/duckdbNode';

const IDS = ['89014103211118510720', '89014103211118510721', '00000000000000000012'];

describe('the types option (real DuckDB)', () => {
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

  const csv = (text: string, options: CSVLoadOptions = {}) =>
    loadCSV(text, { tableName: 't', ...options }, ctx());
  const json = (text: string, options: JSONLoadOptions = {}) =>
    loadJSON(text, { tableName: 't', ...options }, ctx());

  /** Loads rows of text fields; in JSON, those of `numbers` are written as numbers. */
  type Load = (
    rows: Record<string, string | null>[],
    options: CSVLoadOptions & JSONLoadOptions,
    numbers?: string[],
  ) => Promise<LoadResult>;
  const asCSV: Load = (rows, options) =>
    csv(
      [Object.keys(rows[0]!).join(';'), ...rows.map((r) => Object.values(r).join(';'))].join('\n'),
      options,
    );
  const objects = (rows: Record<string, string | null>[], numbers: string[]) =>
    rows.map(
      (row) =>
        `{${Object.entries(row)
          .map(([k, v]) => `${JSON.stringify(k)}:${numbers.includes(k) ? v : JSON.stringify(v)}`)
          .join(',')}}`,
    );
  const asArray: Load = (rows, options, numbers = []) =>
    json(`[${objects(rows, numbers).join(',')}]`, options);
  const asLines: Load = (rows, options, numbers = []) =>
    json(objects(rows, numbers).join('\n'), options);

  describe.each([
    ['csv', 'csv', asCSV],
    ['json array', 'json', asArray],
    ['ndjson', 'json', asLines],
  ] as const)('%s', (_label, source, load) => {
    it('keeps every digit of a long id', async () => {
      const rows = IDS.slice(0, 2).map((id, i) => ({ id, n: String(i) }));
      // As it loads by itself, in JSON from a number.
      expect(types(await load(rows, {}, ['id', 'n']))['id']).toBe('DOUBLE');

      for (const type of ['VARCHAR', 'HUGEINT', 'DECIMAL(20,0)', 'decimal( 38 , 0 )', 'hugeint']) {
        const result = await load(rows, { types: { id: type } }, ['id', 'n']);
        expect(types(result)).toEqual({
          id: type.toUpperCase().replace(/ /g, ''),
          n: 'BIGINT',
        });
        expect(await texts('id')).toEqual(IDS.slice(0, 2));
      }
    });

    it('joins each value to its own row', async () => {
      const rows = Array.from({ length: 30_000 }, (_, i) => ({
        n: String(i),
        id: `${10n ** 19n + BigInt(i)}`,
      }));
      await load(rows, { types: { id: 'VARCHAR' } }, ['n', 'id']);
      const wrong = await harness.conn.query(
        `SELECT 1 FROM t WHERE __rowid__ <> n OR CAST(id AS HUGEINT) - 10000000000000000000 <> n`,
      );
      expect(wrong.numRows).toBe(0);
    });

    it('takes every type it documents', async () => {
      const cases: [string, string, string][] = [
        ['VARCHAR', 'F', 'F'],
        ['BOOLEAN', 'true', 'true'],
        ['TINYINT', '7', '7'],
        ['SMALLINT', '7', '7'],
        ['INTEGER', '7', '7'],
        ['BIGINT', '7', '7'],
        ['HUGEINT', '7', '7'],
        ['UTINYINT', '7', '7'],
        ['USMALLINT', '7', '7'],
        ['UINTEGER', '7', '7'],
        ['UBIGINT', '7', '7'],
        ['UHUGEINT', '7', '7'],
        ['FLOAT', '1.5', '1.5'],
        ['DOUBLE', '7', '7.0'],
        ['DECIMAL(10,2)', '7.1', '7.10'],
        ['DATE', '2024-03-04', '2024-03-04'],
        ['TIME', '10:30', '10:30:00'],
        ['TIMESTAMP', '2024-03-04', '2024-03-04 00:00:00'],
        ['TIMESTAMPTZ', '2024-03-04T10:30:00+05:30', '2024-03-04 05:00:00+00'],
      ];
      const row = Object.fromEntries(cases.map(([type, value]) => [`c ${type}`, value]));
      // A blank is a missing value, for all but text in JSON.
      const blank = Object.fromEntries(cases.map(([type]) => [`c ${type}`, '']));
      const result = await load([row, blank], {
        types: Object.fromEntries(cases.map(([type]) => [`c ${type}`, type])),
      });
      expect(types(result)).toEqual(
        Object.fromEntries(
          cases.map(([type]) => [
            `c ${type}`,
            type === 'TIMESTAMPTZ' ? 'TIMESTAMP WITH TIME ZONE' : type,
          ]),
        ),
      );
      for (const [type, , value] of cases) {
        const missing = type === 'VARCHAR' && source === 'json' ? '' : null;
        expect(await texts(`c ${type}`)).toEqual([value, missing]);
      }
    });

    it('leaves text that holds ISO dates as text', async () => {
      const rows = [{ d: '2024-03-04', e: '2024-03-04' }];
      const result = await load(rows, { types: { d: 'VARCHAR' }, dateFormat: '%Y-%m-%d' });
      expect(types(result)).toEqual({ d: 'VARCHAR', e: 'DATE' });
    });

    it('reads dates in the format given, or in ISO form, and no others', async () => {
      const rows = ['03/04/2024', '2024-04-05', null].map((d) => ({ d, s: 'x' }));
      const dates = { types: { d: 'DATE' }, dateFormat: '%m/%d/%Y' };
      // CSV writes null as an empty field here.
      expect(types(await load(rows, dates))).toEqual({ d: 'DATE', s: 'VARCHAR' });
      expect(await texts('d')).toEqual(['2024-03-04', '2024-04-05', null]);

      // Neither guessed at nor made null.
      for (const value of ['03/04/2024', '04-03-24', '2024-04-05 10:00:00', 'soon']) {
        await expect(load([{ d: value }], { types: { d: 'DATE' } })).rejects.toThrow(
          new RegExp(`Column "d" holds "${value}", .* DATE.*${source}\\.dateFormat`),
        );
      }
    });

    it('rejects a name the file lacks, and keeps the table', async () => {
      await harness.conn.query('CREATE OR REPLACE TABLE t AS SELECT 1 AS before');
      const error = await load([{ Id: '1', n: '2' }], {
        types: { id: 'VARCHAR', n: 'VARCHAR', x: 'DATE' },
      }).catch((err: unknown) => err);
      expect(error).toMatchObject({
        code: 'LOAD_INVALID_OPTIONS',
        details: { option: `${source}.types`, missing: ['id', 'x'] },
      });
      expect((error as Error).message).toContain('"id" (the file has "Id"), "x"');
      const kept = await harness.conn.query('SELECT * FROM t');
      expect(kept.toArray().map((row) => row.toJSON())).toEqual([{ before: 1 }]);
    });

    it('never puts a type into SQL that is not on the list', async () => {
      for (const type of ['VARCHAR); DROP TABLE t; --', 'INTEGER[]', 'DECIMAL', 'DECIMAL(39,0)']) {
        await expect(load([{ a: '1' }], { types: { a: type } })).rejects.toMatchObject({
          code: 'LOAD_INVALID_OPTIONS',
          details: { option: `${source}.types` },
        });
      }
    });

    it('takes column names with quotes, apostrophes and a byte-order mark', async () => {
      const rows = [{ "it's": '1', 'say "hi"': '2', '\ufeffid': '3' }];
      const given = { "it's": 'VARCHAR', 'say "hi"': 'DOUBLE', id: 'VARCHAR' };
      if (source === 'csv') {
        const text = `it's,"say ""hi""",\ufeffid\n1,2,3\n`;
        expect(types(await csv(text, { types: given }))).toEqual(given);
      } else {
        expect(types(await load(rows, { types: given }))).toEqual(given);
      }
      expect(await texts('id')).toEqual(['3']);
    });
  });

  describe('csv', () => {
    it('keeps a column of F, and codes that read as numbers', async () => {
      const text = 'sex,code,zip\nF,1e5,02139\nF,2e5,02140\n';
      expect(types(await csv(text))).toMatchObject({ sex: 'BOOLEAN', code: 'DOUBLE' });
      await csv(text, { types: { sex: 'VARCHAR', code: 'VARCHAR' } });
      expect(await texts('sex')).toEqual(['F', 'F']);
      expect(await texts('code')).toEqual(['1e5', '2e5']);
    });

    it('reads a date whose order is certain without a format', async () => {
      const text = 'd,n\n25/03/2024,1\n03/04/2024,2\n';
      expect(types(await csv(text, { types: { d: 'DATE', n: 'DOUBLE' } }))).toEqual({
        d: 'DATE',
        n: 'DOUBLE',
      });
      expect(await texts('d')).toEqual(['2024-03-25', '2024-04-03']);
    });

    it('works on uneven rows, and with null values of the app’s own', async () => {
      await csv('T\na,b,c\n1,NA,3\n4,5\n6,7,8\n9,NA,1\n', {
        types: { b: 'INTEGER', c: 'VARCHAR' },
        nullValues: ['NA', ''],
      });
      expect(await texts('b')).toEqual([null, '5', '7', null]);
      expect(await texts('c')).toEqual(['3', null, '8', '1']);
    });

    it('names the line and the column of a value that does not fit', async () => {
      await expect(csv('a,b\n1,2\n3,x\n', { types: { b: 'INTEGER' } })).rejects.toThrow(
        /Line: 3[\s\S]*column "b"[\s\S]*"x"/,
      );
    });
  });

  describe('json', () => {
    it('gives a nested value as its JSON, and leaves the other columns', async () => {
      const text = '[{"o":{"a":1},"l":[1,2],"at":"2024-03-04T10:00:00Z"},null,{"o":null,"l":[3]}]';
      const result = await json(text, { types: { o: 'VARCHAR' } });
      expect(types(result)).toEqual({ o: 'VARCHAR', l: 'BIGINT[]', at: 'TIMESTAMP' });
      expect(await texts('o')).toEqual(['{"a":1}', null, null]);
      expect(await texts('l')).toEqual(['[1, 2]', null, '[3]']);
    });

    it('works beside a column of dates that stays text', async () => {
      const text = '[{"d":"03-04-2024","id":89014103211118510720,"e":"03/04/2024"}]';
      const result = await json(text, {
        types: { id: 'HUGEINT' },
        timestampFormat: '%m/%d/%Y',
      });
      expect(types(result)).toEqual({ d: 'VARCHAR', id: 'HUGEINT', e: 'TIMESTAMP' });
      expect(await texts('id')).toEqual([IDS[0]]);
    });

    it('rejects a name that DuckDB gave a key, as it reads none by it', async () => {
      // `id_1` is the key `ID`, which DuckDB renames beside `id`.
      await expect(json('[{"id":1,"ID":2}]', { types: { ID_1: 'VARCHAR' } })).rejects.toMatchObject(
        { code: 'LOAD_INVALID_OPTIONS', details: { option: 'json.types' } },
      );
      // A key of its own that looks the same is fine.
      expect(types(await json('[{"id":1,"id_1":2}]', { types: { id_1: 'VARCHAR' } }))).toEqual({
        id: 'BIGINT',
        id_1: 'VARCHAR',
      });
      expect(await texts('id_1')).toEqual(['2']);
    });
  });
});
