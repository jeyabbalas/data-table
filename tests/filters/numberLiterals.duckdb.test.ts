/**
 * The numbers `formatSQLValue` writes, as real DuckDB-WASM reads them.
 *
 * DuckDB types a plain fraction as a DECIMAL. Its cast to DOUBLE is exact up
 * to 15 significant digits and can be the neighbouring double after that,
 * and its cast to FLOAT can be off from 8 digits on. An exponent makes the
 * literal a DOUBLE, which is always exact, but a DOUBLE beside a FLOAT column
 * compares as DOUBLE, where 0.7 is not the FLOAT 0.7, and DuckDB's cast of a
 * wide DECIMAL column to DOUBLE is not exact either. So only the numbers that
 * need the exponent may get it: these tests hold both sides.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { formatSQLValue } from '@/filters/FilterSQL';

import { createNodeDuckDB, type NodeDuckDBHarness } from '../helpers/duckdbNode';

let harness: NodeDuckDBHarness;

beforeAll(async () => {
  harness = await createNodeDuckDB();
}, 30_000);

afterAll(async () => {
  await harness?.cleanup();
});

let seed = 1;
function random(): number {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

const make = (count: number, value: () => number): number[] => Array.from({ length: count }, value);

/** A random number below 1,000 as typed with `digits` significant digits. */
const typed = (digits: number) => (): number => Number((random() * 1000).toPrecision(digits));

/** The values a column of `type` holds that `= <literal>` does not find. */
async function notFound(type: string, values: number[]): Promise<number[]> {
  const rows = values.map(
    (value, i) =>
      `SELECT ${i} AS i, CAST('${value}' AS ${type}) = ${formatSQLValue(value)} AS found`,
  );
  const result = await harness.conn.query(
    `SELECT i FROM (${rows.join(' UNION ALL ')}) WHERE NOT found ORDER BY i`,
  );
  return result.toArray().map((row) => values[Number(row.i)]!);
}

describe('a number as DuckDB reads its literal', () => {
  it.each([
    ['a DOUBLE between 0 and 1', 'DOUBLE', () => random()],
    ['a DOUBLE up to a million', 'DOUBLE', () => random() * 1e6],
    ['a negative DOUBLE', 'DOUBLE', () => -random()],
    ['a FLOAT, as JavaScript reads one', 'FLOAT', () => Math.fround(random())],
    ['a FLOAT past 1, as JavaScript reads one', 'FLOAT', () => Math.fround(random() * 1e5)],
    [
      'a FLOAT that is a short fraction',
      'FLOAT',
      () => Math.floor(random() * 2 ** 20) / 2 ** (1 + Math.floor(random() * 14)),
    ],
  ])('is the number itself: %s', async (_name, type, value) => {
    expect(await notFound(type, make(1000, value))).toEqual([]);
  });

  it.each([
    ['six digits on a FLOAT', 'FLOAT', 6],
    ['twelve digits on a DOUBLE', 'DOUBLE', 12],
    ['fifteen digits on a DOUBLE', 'DOUBLE', 15],
    ['twelve digits on a DECIMAL(30,14)', 'DECIMAL(30,14)', 12],
    ['twelve digits on a DECIMAL(38,18)', 'DECIMAL(38,18)', 12],
    ['twelve digits on a DECIMAL(38,20)', 'DECIMAL(38,20)', 12],
  ])('finds what was typed: %s', async (_name, type, digits) => {
    expect(await notFound(type, make(1000, typed(digits)))).toEqual([]);
  });
});
