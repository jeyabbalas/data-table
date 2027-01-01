/**
 * The fingerprint that tells whether a table's data is the data its session
 * was saved with, asked of real DuckDB.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import type { ColumnSchema } from '@/core/types';
import type { WorkerBridge } from '@/data/WorkerBridge';
import { quoteIdentifier } from '@/filters/FilterSQL';
import { fingerprintData, type LoadedData } from '@/persistence/dataFingerprint';
import type { DataFingerprint } from '@/persistence/types';
import { createNodeDuckDB, type NodeDuckDBHarness } from '../helpers/duckdbNode';
import { makeNodeBridge } from '../helpers/nodeBridge';

let harness: NodeDuckDBHarness;
let bridge: WorkerBridge;
let tables = 0;

beforeAll(async () => {
  harness = await createNodeDuckDB();
  bridge = makeNodeBridge(harness.conn);
}, 30_000);
afterAll(() => harness.cleanup());

/** The table `select` makes, its rows numbered as a load numbers them. */
async function load(select: string): Promise<LoadedData> {
  const tableName = `data "${++tables}"`;
  const table = quoteIdentifier(tableName);
  await bridge.query(
    `CREATE TABLE ${table} AS SELECT row_number() OVER () - 1 AS __rowid__, * FROM (${select})`,
  );
  const columns = await bridge.query<{ column_name: string; column_type: string }>(
    `DESCRIBE ${table}`,
  );
  const [count] = await bridge.query<{ n: number }>(`SELECT COUNT(*)::INTEGER AS n FROM ${table}`);
  return {
    tableName,
    rows: count!.n,
    schema: columns.map(
      ({ column_name, column_type }) =>
        ({ name: column_name, originalType: column_type }) as ColumnSchema,
    ),
  };
}

const fingerprint = async (select: string) =>
  (await fingerprintData(bridge, await load(select))).fingerprint;
const compare = async (saved: DataFingerprint | undefined, select: string) =>
  (await fingerprintData(bridge, await load(select), [saved])).matches[0];
const values = (...rows: string[]) => `FROM (VALUES ${rows.join(', ')}) v(id, name, n)`;

const ROWS = ["(1, 'ann', 10)", "(2, 'bob', 20)", "(3, 'cy', NULL)"];

describe('fingerprintData', () => {
  it('describes the data: its rows, its columns and their types, its DuckDB version', async () => {
    expect(await fingerprint(values(...ROWS))).toEqual({
      duckdb: expect.stringMatching(/^v\d+\.\d+/),
      rows: 3,
      columns: [
        { name: '__rowid__', type: 'BIGINT' },
        { name: 'id', type: 'INTEGER' },
        { name: 'name', type: 'VARCHAR' },
        { name: 'n', type: 'INTEGER' },
      ],
      hash: expect.stringMatching(/^\d+$/),
    });
  });

  it.each([
    ['the same rows', ROWS],
    ['rows added at the end', [...ROWS, "(4, 'dee', 40)"]],
  ])('takes %s for the same data', async (_, rows) => {
    const saved = await fingerprint(values(...ROWS));
    expect(await compare(saved, values(...rows))).toBe('same');
  });

  it.each([
    ['a changed value', ["(1, 'ann', 10)", "(2, 'bob', 21)", "(3, 'cy', NULL)"]],
    ['a value that is missing now', ["(1, 'ann', 10)", '(2, NULL, 20)', "(3, 'cy', NULL)"]],
    ['two rows that changed places', [ROWS[1]!, ROWS[0]!, ROWS[2]!]],
    ['two values of the first column that did', ["(2, 'ann', 10)", "(1, 'bob', 20)", ROWS[2]!]],
    ['two values of the last column that did', ["(1, 'ann', 20)", "(2, 'bob', 10)", ROWS[2]!]],
    ['a row added on top', ["(0, 'zoe', 5)", ...ROWS]],
    ['a row less', ROWS.slice(0, 2)],
    ['no rows', ["(1, 'ann', 10) LIMIT 0"]],
  ])('takes %s for other data', async (_, rows) => {
    const saved = await fingerprint(values(...ROWS));
    expect(await compare(saved, values(...rows))).toBe('changed');
  });

  it('compares the columns it was made of, wherever they are now', async () => {
    const saved = await fingerprint(values(...ROWS));
    const from = values(...ROWS);
    expect(await compare(saved, `SELECT n, 'x' AS city, name AS "NAME", id ${from}`)).toBe('same');
    expect(await compare(saved, `SELECT id, name ${from}`)).toBe('changed');
    expect(await compare(saved, `SELECT id, name, n::VARCHAR AS n ${from}`)).toBe('changed');
  });

  it('compares with several at once, in one query', async () => {
    const queries: string[] = [];
    const counting = {
      query: (sql: string) => {
        queries.push(sql);
        return bridge.query(sql);
      },
    } as unknown as WorkerBridge;
    const saved = await fingerprint(values(...ROWS));
    const shorter = await fingerprint(values(...ROWS.slice(0, 2)));
    const other = await fingerprint(values("(9, 'z', 9)"));
    const { matches } = await fingerprintData(counting, await load(values(...ROWS)), [
      shorter,
      undefined,
      other,
      saved,
    ]);
    expect(matches).toEqual(['same', 'unknown', 'changed', 'same']);
    expect(queries).toHaveLength(1);
  });

  it('compares with none of another DuckDB version, nor with what is no fingerprint', async () => {
    const saved = await fingerprint(values(...ROWS));
    expect(await compare({ ...saved, duckdb: 'v1.0.0' }, values(...ROWS))).toBe('unknown');
    for (const broken of [
      { ...saved, rows: '3; DROP TABLE x' },
      { ...saved, columns: null },
      { ...saved, hash: 7 },
      'a fingerprint',
    ]) {
      expect(await compare(broken as unknown as DataFingerprint, values(...ROWS))).toBe('unknown');
    }
  });

  it('knows an empty table again', async () => {
    const empty = values("(1, 'ann', 10) LIMIT 0");
    const saved = await fingerprint(`${empty}`);
    expect(saved).toMatchObject({ rows: 0, hash: '' });
    expect(await compare(saved, empty)).toBe('same');
    expect(await compare(saved, values(...ROWS))).toBe('same');
  });

  it('sees a change in a column of every kind of type', async () => {
    const pairs = {
      boolean: ['true', 'false'],
      hugeint: [
        '170141183460469231731687303715884105727::HUGEINT',
        '170141183460469231731687303715884105726::HUGEINT',
      ],
      double: ['0.1::DOUBLE', '0.2::DOUBLE'],
      nan: ["'nan'::DOUBLE", "'inf'::DOUBLE"],
      decimal: ['1.25::DECIMAL(9, 2)', '1.26::DECIMAL(9, 2)'],
      date: ["DATE '2024-01-01'", "DATE '2024-01-02'"],
      timestamptz: ["TIMESTAMPTZ '2024-01-01 00:00:00+00'", "TIMESTAMPTZ '2024-01-01 00:00:01+00'"],
      timetz: ["'10:00:00+02'::TIMETZ", "'10:00:00+03'::TIMETZ"],
      interval: ['INTERVAL 1 DAY', 'INTERVAL 2 DAY'],
      uuid: [
        "'00000000-0000-0000-0000-000000000001'::UUID",
        "'00000000-0000-0000-0000-000000000002'::UUID",
      ],
      blob: ["'\\xAA'::BLOB", "'\\xAB'::BLOB"],
      bit: ["'101'::BIT", "'100'::BIT"],
      enum: ["'a'::ENUM('a', 'b')", "'b'::ENUM('a', 'b')"],
      list: ['[1, 2, NULL]', '[1, NULL, 2]'],
      array: ['[1, 2]::INTEGER[2]', '[2, 1]::INTEGER[2]'],
      struct: ["{'x': 1, 'y': 2}", "{'x': 2, 'y': 1}"],
      map: ["MAP {'a': 1}", "MAP {'b': 1}"],
      union: ['union_value(n := 1)', 'union_value(n := 2)'],
      json: [`'{"a": 1}'::JSON`, `'{"a": 2}'::JSON`],
    };
    for (const [kind, [before, after]] of Object.entries(pairs)) {
      const select = (value: string) => `SELECT ${value} AS value, 1 AS n`;
      const saved = await fingerprint(select(before!));
      expect([kind, await compare(saved, select(before!))]).toEqual([kind, 'same']);
      expect([kind, await compare(saved, select(after!))]).toEqual([kind, 'changed']);
    }
  });

  it('rejects when DuckDB does not answer', async () => {
    const data = await load(values(...ROWS));
    await expect(fingerprintData(bridge, { ...data, tableName: 'gone' })).rejects.toThrow('gone');
    const silent = { query: async () => [] } as unknown as WorkerBridge;
    await expect(fingerprintData(silent, data)).rejects.toThrow('No fingerprint');
  });
});
