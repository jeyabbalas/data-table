/**
 * How a source is read, end to end: WorkerBridge.loadData → the payload,
 * structured-cloned as a real Worker would → the real dispatcher and
 * loaders on a real DuckDB (Node target) → the table, or the typed error
 * the bridge rejects with.
 *
 * Before `sourceOptions` existed the payload carried only the format and
 * the table name, so none of these options reached a loader.
 */
import { readFile, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { LoadError } from '@/core/errors';
import { WorkerBridge, type LoadOptions } from '@/data/WorkerBridge';
import { handleMessage } from '@/worker/dispatcher';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../helpers/duckdbNode';
import { createMockWorker, type MockWorkerHandle } from '../helpers/mockWorker';

// The dispatcher and loaders reach DuckDB through these module singletons;
// point them at the Node harness.
const duckdb = vi.hoisted(() => ({ harness: null as NodeDuckDBHarness | null }));
vi.mock('@/worker/duckdb', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/worker/duckdb')>()),
  isInitialized: () => duckdb.harness !== null,
  getConnection: () => duckdb.harness!.conn,
  getDatabase: () => duckdb.harness!.db,
}));

describe('WorkerBridge.loadData — source options end to end', () => {
  let harness: NodeDuckDBHarness;
  let mock: MockWorkerHandle;
  let bridge: WorkerBridge;
  const files: string[] = [];
  let tables = 0;

  async function rows(table: string): Promise<Record<string, unknown>[]> {
    const result = await harness.conn.query(`SELECT * EXCLUDE (__rowid__) FROM "${table}"`);
    return result
      .toArray()
      .map((row) =>
        Object.fromEntries(
          Object.entries(row.toJSON() as Record<string, unknown>).map(([k, v]) => [
            k,
            typeof v === 'bigint' ? Number(v) : v,
          ]),
        ),
      );
  }

  async function load(data: ArrayBuffer | string, options: LoadOptions) {
    return bridge.loadData(data, { tableName: `opts_${++tables}`, ...options });
  }

  async function loadError(data: ArrayBuffer | string, options: LoadOptions): Promise<LoadError> {
    const error = await load(data, options).then(
      () => {
        throw new Error('expected the load to reject');
      },
      (err: unknown) => err,
    );
    expect(error).toBeInstanceOf(LoadError);
    return error as LoadError;
  }

  async function parquet(select: string): Promise<ArrayBuffer> {
    const path = join(tmpdir(), `dt_source_options_${process.pid}_${files.length}.parquet`);
    files.push(path);
    await harness.conn.query(`COPY (${select}) TO '${path}' (FORMAT parquet)`);
    const bytes = await readFile(path);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }

  const loadsPosted = () => mock.posted.filter((m) => m.type === 'load').length;

  beforeAll(async () => {
    harness = await createNodeDuckDB();
    duckdb.harness = harness;
    mock = createMockWorker({
      onMessage: (message) => {
        if (message.type !== 'load') return null; // `init` is answered by the mock
        void handleMessage(structuredClone(message), (id, type, payload) =>
          mock.sendFromWorker({ id, type, payload: structuredClone(payload) }),
        );
        return null;
      },
    });
    bridge = new WorkerBridge({ workerFactory: () => mock.worker });
    await bridge.initialize();
  }, 30_000);

  beforeEach(async () => {
    await harness.conn.query("SET TimeZone = 'UTC'");
  });

  afterAll(async () => {
    bridge?.terminate();
    duckdb.harness = null;
    await harness?.cleanup();
    await Promise.all(files.map((f) => unlink(f).catch(() => {})));
  });

  describe('CSV', () => {
    it('reads the first row as data when told there is no header', async () => {
      // Detected, `a,b` is a header over one row of numbers.
      const result = await load('a,b\n1,2\n', { format: 'csv', csv: { header: false } });
      expect(result.columns).toEqual(['__rowid__', 'column0', 'column1']);
      expect(await rows(result.tableName)).toEqual([
        { column0: 'a', column1: 'b' },
        { column0: '1', column1: '2' },
      ]);
    });

    it('splits on the delimiter given, not the one detected', async () => {
      // Detected, the comma splits every row in two.
      const result = await load('a|b,c\n1|2,3\n4|5,6\n', {
        format: 'csv',
        csv: { delimiter: '|' },
      });
      expect(result.columns).toEqual(['__rowid__', 'a', 'b,c']);
      expect(await rows(result.tableName)).toEqual([
        { a: 1, 'b,c': '2,3' },
        { a: 4, 'b,c': '5,6' },
      ]);
    });

    it('skips the lines given', async () => {
      // Skipping the header line leaves rows of numbers, which have none.
      const result = await load('x,y\n1,2\n3,4\n', { format: 'csv', csv: { skip: 1 } });
      expect(result.columns).toEqual(['__rowid__', 'column0', 'column1']);
      expect(await rows(result.tableName)).toEqual([
        { column0: 1, column1: 2 },
        { column0: 3, column1: 4 },
      ]);
    });

    it('reads the null values given as NULL, so a column of numbers stays numeric', async () => {
      const result = await load("n,s\n1,NA\nNA,it's\n3,N/A\n", {
        format: 'csv',
        csv: { nullValues: ['NA', 'N/A', "it's"] },
      });
      expect(result.schema.find((c) => c.name === 'n')?.type).toBe('integer');
      expect(await rows(result.tableName)).toEqual([
        { n: 1, s: null },
        { n: null, s: null },
        { n: 3, s: null },
      ]);
    });

    it('detects types from every row, or from as many as `sampleSize` says', async () => {
      const lines = ['n', ...Array.from({ length: 30_000 }, (_, i) => String(i)), 'x'];
      const csv = lines.join('\n');

      for (const options of [undefined, { sampleSize: -1 }]) {
        const result = await load(csv, { format: 'csv', csv: options });
        expect(result.rowCount).toBe(30_001);
        expect(result.schema.find((c) => c.name === 'n')?.originalType).toBe('VARCHAR');
      }

      // A sample ends before the text at the end, and the load fails on it.
      const failed = await loadError(csv, { format: 'csv', csv: { sampleSize: 20_480 } });
      expect(failed.code).toBe('LOAD_PARSE_FAILED');
      expect(failed.message).toMatch(/Could not convert string "x"/);
    }, 30_000);
  });

  describe('encodings', () => {
    const latin1 = (text: string): ArrayBuffer =>
      Uint8Array.from(text, (c) => c.charCodeAt(0)).buffer;
    const SOURCES = [
      ['csv', 'name,n\nAndré,1\n'],
      ['json', '[{"name":"André","n":1}]'],
    ] as const;

    it.each(SOURCES)('reads %s in Windows-1252, and says so', async (format, text) => {
      const result = await load(latin1(text), { format });
      expect(await rows(result.tableName)).toEqual([{ name: 'André', n: 1 }]);
      expect(result.warnings).toEqual([
        {
          code: 'LOAD_ENCODING_GUESSED',
          message: expect.stringContaining(`sourceOptions.${format}.encoding`) as string,
          details: { encoding: 'windows-1252' },
        },
      ]);
    });

    it.each(SOURCES)('reads %s in the encoding named', async (format, text) => {
      const hints = [{ [format]: { encoding: 'windows-1252' } }, { charset: 'windows-1252' }];
      for (const hint of hints) {
        const result = await load(latin1(text), { format, ...hint });
        expect(await rows(result.tableName)).toEqual([{ name: 'André', n: 1 }]);
        expect(result.warnings).toEqual([]);
      }
    });

    it('checks the encoding before it sends the source', async () => {
      const posted = loadsPosted();
      const error = await loadError('a\n1', { format: 'csv', csv: { encoding: 'ansi' } });
      expect(error.code).toBe('LOAD_INVALID_OPTIONS');
      expect(error.details).toMatchObject({ option: 'csv.encoding' });
      expect(loadsPosted()).toBe(posted);
    });

    it.each(SOURCES)('turns away a zip file given as %s', async (format) => {
      const error = await loadError(new Uint8Array([0x50, 0x4b, 3, 4, 20, 0]).buffer, { format });
      expect(error.code).toBe('LOAD_FORMAT_UNSUPPORTED');
      expect(error.message).toMatch(/zip file/);
    });
  });

  // Arrow's text decoder drops a byte-order mark at the start of a name, so
  // JavaScript asked DuckDB for a column it does not have.
  describe('a byte-order mark in a column name', () => {
    /** Every column's name as DuckDB holds it, marks shown. */
    async function names(table: string): Promise<string[]> {
      const result = await harness.conn.query(
        `SELECT replace(column_name, chr(65279), '<BOM>') AS name FROM (DESCRIBE "${table}")`,
      );
      return result.toArray().map((row) => String(row.toJSON().name));
    }

    it.each([
      ['csv', 'a,\ufeffid\nx,1\n'],
      ['json', '[{"a":"x","\ufeffid":1}]'],
    ] as const)('takes it off in %s', async (format, text) => {
      const result = await load(text, { format });
      expect(result.columns).toEqual(['__rowid__', 'a', 'id']);
      expect(await names(result.tableName)).toEqual(result.columns);
      expect(await rows(result.tableName)).toEqual([{ a: 'x', id: 1 }]);
    });

    it('gives a name that is taken a number, whatever its case', async () => {
      const data = '[{"\ufeffid":1,"ID":2,"id_1":3,"\ufeff":4}]';
      const result = await load(data, { format: 'json' });
      expect(result.columns).toEqual(['__rowid__', 'id_2', 'ID', 'id_1', 'column']);
      expect(await names(result.tableName)).toEqual(result.columns);
      expect(await rows(result.tableName)).toEqual([{ id_2: 1, ID: 2, id_1: 3, column: 4 }]);
    });

    it('still turns away __rowid__', async () => {
      const error = await loadError('[{"\ufeff__rowid__":1}]', { format: 'json' });
      expect(error.code).toBe('LOAD_RESERVED_COLUMN_NAME');
    });

    it('takes it off in Parquet, and takes the name without it in `columns`', async () => {
      const data = await parquet(
        `SELECT 1 AS "\ufeffid", '2024-01-02' AS "\ufeffday", [1, 2] AS "\ufefflist", 'x' AS t`,
      );
      const whole = await load(data.slice(0), { format: 'parquet' });
      expect(whole.columns).toEqual(['__rowid__', 'id', 'day', 'list', 't']);
      expect(whole.schema.map((c) => c.originalType)).toEqual([
        'BIGINT',
        'INTEGER',
        'DATE',
        'INTEGER[]',
        'VARCHAR',
      ]);
      expect(await names(whole.tableName)).toEqual(whole.columns);

      const part = await load(data, { format: 'parquet', parquet: { columns: ['t', 'id'] } });
      expect(part.columns).toEqual(['__rowid__', 't', 'id']);
      expect(await rows(part.tableName)).toEqual([{ t: 'x', id: 1 }]);
    });
  });

  describe('JSON', () => {
    it('reads an array when told the format, and refuses lines for one', async () => {
      const result = await load('\n[{"a":1}]', { format: 'json', json: { format: 'array' } });
      expect(await rows(result.tableName)).toEqual([{ a: 1 }]);

      const failed = await loadError('{"a":1}', { format: 'json', json: { format: 'array' } });
      expect(failed.message).toMatch(/Expected top-level JSON array/);
    });

    it('stops typing nested objects at the maximum depth', async () => {
      const data = '[{"a":1,"b":{"c":{"d":2}}}]';
      const nested = await load(data, { format: 'json' });
      expect(nested.schema.find((c) => c.name === 'b')?.originalType).toMatch(/^STRUCT/);

      const flat = await load(data, { format: 'json', json: { maxDepth: 1 } });
      expect(flat.schema.find((c) => c.name === 'b')?.originalType).toBe('JSON');
    });
  });

  describe('Parquet', () => {
    let data: ArrayBuffer;
    beforeAll(async () => {
      data = await parquet(
        "SELECT range AS a, range * 2 AS b, 'x' || range AS Fare, range % 2 = 0 AS d FROM range(10)",
      );
    });

    it('loads only the columns given, in their order', async () => {
      const result = await load(data, { format: 'parquet', parquet: { columns: ['Fare', 'a'] } });
      expect(result.columns).toEqual(['__rowid__', 'Fare', 'a']);
      expect(result.rowCount).toBe(10);
    });

    it('names the columns the file lacks, and one it has under other case', async () => {
      const error = await loadError(data, {
        format: 'parquet',
        parquet: { columns: ['a', 'fare', 'nope'] },
      });
      expect(error.code).toBe('LOAD_INVALID_OPTIONS');
      expect(error.details).toMatchObject({ option: 'parquet.columns', missing: ['fare', 'nope'] });
      expect(error.message).toBe(
        'Parquet columns not in the file: "fare" (the file has "Fare"), "nope"',
      );
    });
  });

  describe('column types', () => {
    const sources = [
      ['csv', 'Id,d\n89014103211118510720,03/04/2024\n'],
      ['json', '[{"Id":89014103211118510720,"d":"03/04/2024"}]'],
    ] as const;

    it.each(sources)(
      'reads the columns of a %s source as the types given',
      async (format, text) => {
        const options = { types: { Id: 'VARCHAR', d: 'date' }, dateFormat: '%m/%d/%Y' };
        const result = await load(text, { format, [format]: options });
        expect(result.schema.map((c) => c.originalType)).toEqual(['BIGINT', 'VARCHAR', 'DATE']);
        const loaded = await harness.conn.query(
          `SELECT Id, CAST(d AS VARCHAR) AS d FROM "${result.tableName}"`,
        );
        expect(loaded.toArray()[0]?.toJSON()).toEqual({
          Id: '89014103211118510720',
          d: '2024-03-04',
        });
      },
    );

    it.each(sources)('names those a %s source lacks', async (format, text) => {
      const types = { id: 'VARCHAR', d: 'VARCHAR', nope: 'DATE' };
      const error = await loadError(text, { format, [format]: { types } });
      expect(error.code).toBe('LOAD_INVALID_OPTIONS');
      expect(error.details).toMatchObject({ option: `${format}.types`, missing: ['id', 'nope'] });
      expect(error.message).toBe(
        `Columns of ${format}.types not in the file: "id" (the file has "Id"), "nope"`,
      );
    });

    it.each(sources)('fails a %s load with a value that does not convert', async (format, text) => {
      const error = await loadError(text, { format, [format]: { types: { d: 'DATE' } } });
      expect(error.code).toBe('LOAD_PARSE_FAILED');
      expect(error.message).toContain(`sourceOptions.${format}.dateFormat`);
    });
  });

  describe('time zone', () => {
    it('sets DuckDB’s session time zone for the load', async () => {
      await load('a\n1\n', { format: 'csv', timezone: 'America/New_York' });
      const result = await harness.conn.query("SELECT current_setting('TimeZone') AS tz");
      expect(result.toArray()[0]?.toJSON().tz).toBe('America/New_York');
    });

    it('reads text timestamps with the zone’s own offset as local times', async () => {
      // A Parquet text column the loader converts: in New York the offsets
      // are the zone's own and the column loads as TIMESTAMP, 10:00 as
      // written; in UTC it keeps them, as TIMESTAMPTZ.
      const data = await parquet(
        `SELECT * FROM (VALUES ('2024-01-15T10:00:00-05:00'), ('2024-07-15T10:00:00-04:00')) t(seen)`,
      );
      const type = async (timezone: string) => {
        const result = await load(data.slice(0), { format: 'parquet', timezone });
        const seen = result.schema.find((c) => c.name === 'seen')?.originalType;
        const shown = await harness.conn.query(
          `SELECT CAST(seen AS VARCHAR) AS v FROM "${result.tableName}" ORDER BY 1`,
        );
        return { seen, first: shown.toArray()[0]?.toJSON().v };
      };
      expect(await type('America/New_York')).toEqual({
        seen: 'TIMESTAMP',
        first: '2024-01-15 10:00:00',
      });
      expect(await type('UTC')).toEqual({
        seen: 'TIMESTAMP WITH TIME ZONE',
        first: '2024-01-15 15:00:00+00',
      });
    });

    it('rejects a zone DuckDB does not know, with the zones it suggests', async () => {
      const error = await loadError('a\n1\n', { format: 'csv', timezone: 'Mars/Olympus' });
      expect(error.code).toBe('LOAD_INVALID_TIMEZONE');
      expect(error.message).toMatch(/^Unknown timezone: Mars\/Olympus\. Did you mean ".+"\?$/);
      expect(error.details).toMatchObject({
        timezone: 'Mars/Olympus',
        duckdbMessage: expect.stringMatching(/Unknown TimeZone/),
      });
    });
  });

  describe('checked before anything is sent', () => {
    it.each<[string, LoadOptions, string, string]>([
      [
        'an invalid CSV option',
        { format: 'csv', csv: { delimiter: ';;' } },
        'LOAD_INVALID_OPTIONS',
        'csv.delimiter',
      ],
      [
        'an unknown Parquet option',
        { format: 'parquet', parquet: { cols: ['a'] } as never },
        'LOAD_INVALID_OPTIONS',
        'parquet.cols',
      ],
      [
        'a time zone that is not a name',
        { format: 'csv', timezone: "UTC'; --" },
        'LOAD_INVALID_TIMEZONE',
        'timezone',
      ],
    ])('rejects %s without posting the load', async (_label, options, code, option) => {
      const before = loadsPosted();
      const error = await loadError('a\n1\n', options);
      expect(error.code).toBe(code);
      expect(error.details).toMatchObject({ option });
      expect(loadsPosted()).toBe(before);
    });
  });
});
