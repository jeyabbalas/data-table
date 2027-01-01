/**
 * What a vector column stores, on real DuckDB.
 *
 * Its helper table is filled through SQL literals. The text of a timestamp
 * lost its UTC offset there, and a float's infinities became NULL, each
 * without an error.
 */
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { StateActions } from '@/core/Actions';
import { createTableState, initializeColumnsFromSchema } from '@/core/State';
import { DerivedColumnManager } from '@/derived/DerivedColumnManager';
import type { VectorColumnDef, VectorDataType } from '@/derived/types';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../helpers/duckdbNode';
import { makeNodeBridge } from '../helpers/nodeBridge';

let harness: NodeDuckDBHarness;
let bridge: ReturnType<typeof makeNodeBridge>;

beforeAll(async () => {
  harness = await createNodeDuckDB();
  bridge = { ...makeNodeBridge(harness.conn), clearQueryCache: () => {} } as ReturnType<
    typeof makeNodeBridge
  >;
}, 30_000);

afterAll(async () => {
  await harness?.cleanup();
});

afterEach(async () => {
  await bridge.query(`SET TimeZone = 'UTC'`);
  vi.restoreAllMocks();
});

let tables = 0;

/** A table of `rows` rows of its own, `id` counting them, with its actions. */
async function tableOf(rows: number) {
  const name = `t${++tables}`;
  await bridge.query(
    `CREATE TABLE ${name} AS SELECT range::INTEGER AS id, range AS __rowid__ FROM range(${rows})`,
  );
  const state = createTableState();
  state.tableName.set(name);
  state.baseTableName.set(name);
  state.totalRows.set(rows);
  initializeColumnsFromSchema(state, [
    { name: 'id', type: 'integer', nullable: false, originalType: 'INTEGER' },
  ]);
  return { name, state, actions: new StateActions(state, bridge) };
}

const vector = (vectorType: VectorDataType, values: readonly unknown[], name = 'v') =>
  ({ kind: 'vector', name, vectorType, values }) as unknown as VectorColumnDef;

/** DuckDB's text of `v`, by row, in the table the state names. */
async function stored(table: Awaited<ReturnType<typeof tableOf>>): Promise<(string | null)[]> {
  const rows = await bridge.query<{ v: string | null }>(
    `SELECT CAST(v AS VARCHAR) AS v FROM "${table.state.tableName.get()}" ORDER BY __rowid__`,
  );
  return rows.map((row) => row.v);
}

/** What a vector column of `values` stores, as DuckDB's text. */
async function storedOf(vectorType: VectorDataType, values: readonly unknown[]) {
  const table = await tableOf(values.length);
  await expect(table.actions.addDerivedColumn(vector(vectorType, values))).resolves.toEqual({
    success: true,
  });
  return stored(table);
}

describe('a timestamp vector', () => {
  const OFFSETS = [
    ['2024-01-02T03:04:05+05:30', '2024-01-01 21:34:05'],
    ['2024-01-02 03:04:05.123456-07', '2024-01-02 10:04:05.123456'],
    ['2024-01-02T03:04:05+0530', '2024-01-01 21:34:05'],
    ['2024-01-02T03:04:05+00:00', '2024-01-02 03:04:05'],
    ['0044-03-15 (BC) 12:00:00+01', '0044-03-15 (BC) 11:00:00'],
    // An hour New York's clocks skip, which its local time does not have.
    ['2024-03-09T19:30:00-07:00', '2024-03-10 02:30:00'],
  ];
  const NO_OFFSET = [
    ['2024-01-02T03:04:05', '2024-01-02 03:04:05'],
    ['2024-01-02T03:04:05Z', '2024-01-02 03:04:05'],
    ['2024-01-02', '2024-01-02 00:00:00'],
    ['infinity', 'infinity'],
    [null, null],
  ];

  // A load leaves the session in its `sourceOptions.timezone`.
  it.each(['UTC', 'America/New_York'])(
    'stores the time of a text with an offset in UTC, the session in %s',
    async (zone) => {
      await bridge.query(`SET TimeZone = '${zone}'`);
      const values = [...OFFSETS, ...NO_OFFSET];
      expect(
        await storedOf(
          'timestamp',
          values.map(([given]) => given),
        ),
      ).toEqual(values.map(([, expected]) => expected));
    },
  );
});

describe('a float vector', () => {
  // A Float64Array has no other way to say that a value is missing.
  it('stores the infinities, and NULL for NaN', async () => {
    const values = [1.5, NaN, Infinity, -Infinity, null, 2];
    expect(await storedOf('float', values)).toEqual(['1.5', null, 'inf', '-inf', null, '2.0']);
  });

  it('is read back as it was given', async () => {
    const values = [0.5, Infinity, -Infinity, -7, 5e-324];
    const { actions } = await tableOf(values.length);
    await actions.addDerivedColumn(vector('float', Float64Array.from(values) as never));
    expect(await actions.getColumnValues('v')).toEqual(Float64Array.from(values));
  });

  // Written plainly, a fraction of 16 or 17 digits is a DECIMAL to DuckDB,
  // and about one in ten came back as the double next to it.
  it('keeps the last digit of long fractions, short ones among them', async () => {
    const values = Array.from({ length: 1500 }, (_, i) => {
      const fraction = Math.abs(Math.sin(i + 1));
      return i % 3 === 0 ? Number(fraction.toFixed(4)) : i % 3 === 1 ? fraction : fraction * 1e-5;
    });
    const { actions } = await tableOf(values.length);
    await actions.addDerivedColumn(vector('float', values));
    expect(await actions.getColumnValues('v')).toEqual(Float64Array.from(values));
  });
});

describe('an integer vector', () => {
  it.each([
    [[1, 1.5, 3], 'values[1] is 1.5'],
    [['1', '2', '-0.5'], 'values[2] is -0.5'],
    [['15e-1', '2', '3'], 'values[0] is 15e-1'],
    [['1', ' 2.5 ', '3.5'], 'values[1] is 2.5'],
    [['9007199254740993.5', '2', '3'], 'values[0] is 9007199254740993.5'],
  ])('refuses the fraction in %j', async (values, message) => {
    const table = await tableOf(3);
    const error = expect.stringContaining(
      `Vector column "v" is an integer column, but ${message}`,
    ) as string;

    await expect(table.actions.addDerivedColumn(vector('integer', values))).resolves.toEqual({
      success: false,
      error,
    });
    expect(table.state.schema.get().map((c) => c.name)).toEqual(['id']);

    await table.actions.addDerivedColumn(vector('integer', [7, 8, 9]));
    await expect(
      table.actions.updateDerivedColumn('v', vector('integer', values)),
    ).resolves.toEqual({ success: false, error });
    await expect(
      table.actions.replaceDerivedColumn('v', vector('integer', values)),
    ).resolves.toMatchObject({
      success: false,
      error: { message: error, code: 'EXPRESSION_INVALID' },
    });
    expect(await stored(table)).toEqual(['7', '8', '9']);
  });

  it('stores integers written with a point or an exponent, long ones to the last digit', async () => {
    const values = ['2.0', '1e3', '9007199254740993', '-9223372036854775808'];
    expect(await storedOf('integer', values)).toEqual([
      '2',
      '1000',
      '9007199254740993',
      '-9223372036854775808',
    ]);
    expect(await storedOf('integer', [2.0, 1e3, 9007199254740993n])).toEqual([
      '2',
      '1000',
      '9007199254740993',
    ]);
  });

  it('stores NULL for NaN, which BIGINT does not have', async () => {
    expect(await storedOf('integer', [1, NaN, null])).toEqual(['1', null, null]);
  });

  // A session saved before fractions were refused may hold some.
  it('restores a saved column that holds fractions, rounded as it was, and renames it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const table = await tableOf(3);
    const saved = vector('integer', [1.5, 2, 3.2]);
    const manager = new DerivedColumnManager(bridge, table.name, () => 3);

    await expect(manager.restoreColumns([saved])).resolves.toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
    table.state.tableName.set(manager.viewName);
    expect(await stored(table)).toEqual(['2', '2', '3']);

    // A rename hands the values back, in the array the column has or in a copy.
    await manager.updateColumn('v', { ...saved, name: 'w' });
    await manager.updateColumn('w', { ...vector('integer', [1.5, 2, 3.2]), name: 'v' });
    expect(await stored(table)).toEqual(['2', '2', '3']);
    await expect(manager.updateColumn('v', vector('integer', [1.5, 2, 3.3]))).rejects.toMatchObject(
      { code: 'EXPRESSION_INVALID' },
    );
    await manager.destroy();
  });

  it('refuses the fractions of a float vector that is made an integer one', async () => {
    const table = await tableOf(3);
    const floats = vector('float', [1.5, 2, 3]);
    await table.actions.addDerivedColumn(floats);
    await expect(
      table.actions.updateDerivedColumn('v', { ...floats, vectorType: 'integer' }),
    ).resolves.toMatchObject({ success: false });
    expect(await stored(table)).toEqual(['1.5', '2.0', '3.0']);
  });
});
