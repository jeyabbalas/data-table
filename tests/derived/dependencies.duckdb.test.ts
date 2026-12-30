/**
 * Which derived columns read which, on real DuckDB: it decides the order
 * they are built in, the cycles that are refused, and the columns that
 * cannot be deleted or renamed because another reads them.
 *
 * It was found by searching each expression for the other columns' names,
 * its own included. A column `year` made with `year(ts)` read itself: every
 * later expression column was refused as circular, and `year` could be
 * neither deleted nor renamed, "because it is referenced by" itself.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { DerivedColumnManager } from '@/derived/DerivedColumnManager';
import type { DerivedColumnDef } from '@/derived/types';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../helpers/duckdbNode';
import { makeNodeBridge } from '../helpers/nodeBridge';

let harness: NodeDuckDBHarness;
let bridge: ReturnType<typeof makeNodeBridge>;
let manager: DerivedColumnManager;

beforeAll(async () => {
  harness = await createNodeDuckDB();
  bridge = { ...makeNodeBridge(harness.conn), clearQueryCache: () => {} } as ReturnType<
    typeof makeNodeBridge
  >;
  await harness.conn.query(
    `CREATE TABLE t AS SELECT range AS __rowid__, 10 + range::INTEGER AS price,
      TIMESTAMP '2024-01-01' + INTERVAL (range) DAY AS ts FROM range(3)`,
  );
}, 30_000);

beforeEach(async () => {
  await manager?.destroy();
  manager = new DerivedColumnManager(bridge, 't', () => 3);
});

afterAll(async () => {
  await harness?.cleanup();
});

const expression = (name: string, sql: string): DerivedColumnDef => ({
  kind: 'expression',
  name,
  expression: sql,
});

const names = () => manager.getColumns().map((column) => column.def.name);

async function values(column: string): Promise<unknown[]> {
  const rows = await bridge.query<{ v: unknown }>(
    `SELECT CAST("${column.replace(/"/g, '""')}" AS VARCHAR) AS v
     FROM "${manager.getEffectiveTableName()}" ORDER BY __rowid__`,
  );
  return rows.map((row) => row.v);
}

describe('a derived column named like a function or a type', () => {
  it.each([
    ['year', 'year(ts)'],
    ['date', 'ts::date'],
    ['date', 'CAST(ts AS DATE)'],
    ['year', 'EXTRACT(year FROM ts)'],
    ['end', 'CASE WHEN price > 10 THEN 1 ELSE 0 END'],
  ])('%s = %s leaves the others free, and can be renamed and deleted', async (name, sql) => {
    await manager.addColumn(expression(name, sql));
    await manager.addColumn(expression('margin', 'price * 2'));
    expect(await values('margin')).toEqual(['20', '22', '24']);

    await manager.updateColumn(name, expression('renamed', sql));
    await manager.updateColumn('renamed', expression(name, sql));
    await manager.removeColumn(name);
    expect(names()).toEqual(['margin']);
  });

  it('can be added after another, and beside one that calls the function', async () => {
    await manager.addColumn(expression('margin', 'price * 2'));
    await manager.addColumn(expression('year', 'year(ts)'));
    await manager.addColumn(expression('next_year', 'year(ts) + 1'));
    expect(manager.getDependents('year')).toEqual([]);
    await manager.removeColumn('year');
    expect(await values('next_year')).toEqual(['2025', '2025', '2025']);
  });

  it('is still found where it is read', async () => {
    await manager.addColumn(expression('year', 'year(ts)'));
    await manager.addColumn(expression('next_year', 'year + 1'));
    await expect(manager.removeColumn('year')).rejects.toThrow(
      'Cannot delete "year" because it is referenced by: "next_year"',
    );
  });
});

describe('a derived column another reads', () => {
  it.each([
    ['größe', 'größe * 2'],
    ['年齢', '年齢 + 1'],
    ['a$b', 'a$b + 1'],
    ['Net Total', '"net total" * 2'],
  ])('is found by its name: %s in %s', async (source, sql) => {
    await manager.addColumn(expression(source, 'price'));
    await manager.addColumn(expression('reader', sql));
    await manager.addColumn(expression('third', 'price + 100'));
    expect(manager.getDependents(source)).toEqual(['reader']);
    // The columns are built in the order they read each other: `source`
    // now goes after `third`, and `reader` after both.
    await manager.updateColumn(source, expression(source, 'third - 100'));
    expect(await values(source)).toEqual(['10', '11', '12']);
    await expect(manager.removeColumn(source)).rejects.toMatchObject({
      name: 'DerivedColumnError',
      details: { column: source, dependents: ['reader'] },
    });
  });

  it.each([['1 /* tier */'], ['$$tier$$'], [`{'tier': 1}.tier`]])(
    'is not found in %s, and can be deleted',
    async (sql) => {
      await manager.addColumn(expression('tier', 'price'));
      await manager.addColumn(expression('other', sql));
      await manager.removeColumn('tier');
      expect(names()).toEqual(['other']);
    },
  );
});

describe('a derived column that reads itself', () => {
  const circular = {
    name: 'DerivedColumnError',
    code: 'CIRCULAR_DEPENDENCY',
    message: 'Circular dependency detected among derived columns: "a"',
    details: { cycle: ['"a"'] },
  };

  it.each([['alone', false] as const, ['beside another', true] as const])(
    'is refused as circular, %s',
    async (_, beside) => {
      if (beside) await manager.addColumn(expression('b', 'price * 2'));
      await expect(manager.addColumn(expression('a', 'a + 1'))).rejects.toMatchObject(circular);

      await manager.addColumn(expression('a', 'price'));
      // Edited, the column it was is there to read until the VIEW is built.
      const self = expression('a', '"A" + 1');
      await expect(manager.updateColumn('a', self)).rejects.toMatchObject(circular);
      await expect(manager.replaceColumn('a', self)).rejects.toMatchObject(circular);
      expect(await values('a')).toEqual(['10', '11', '12']);
    },
  );

  it('is refused through another, in any letter', async () => {
    await manager.addColumn(expression('größe', 'price'));
    await manager.addColumn(expression('b', 'größe * 2'));
    await expect(manager.updateColumn('größe', expression('größe', 'b + 1'))).rejects.toMatchObject(
      { code: 'CIRCULAR_DEPENDENCY' },
    );
    expect(await values('b')).toEqual(['20', '22', '24']);
  });
});
