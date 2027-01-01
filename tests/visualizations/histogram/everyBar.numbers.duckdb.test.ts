/**
 * @vitest-environment jsdom
 *
 * A selection of bars of a number column's chart keeps the rows the bars show.
 */
import { describe, expect, it } from 'vitest';

import { drawChart, harness, wrongBars } from '../../helpers/everyBar';

/** SQL for a table `v` of `type` holding each of `values` `times` times. */
const valuesSQL = (type: string, values: readonly (string | number)[], times = 1): string =>
  `SELECT CAST(s AS ${type}) AS v FROM (VALUES ${values.map((v) => `('${v}')`).join(', ')}) x(s), range(${times})`;

/** SQL for 400 numbers in [0, 1), the same ones for the same seed. */
const randomSQL = (seed: number, value: string): string =>
  `SELECT ${value} AS v FROM (SELECT hash(i * 1000 + ${seed}) AS h FROM range(400) r(i))`;

const SEEDS = Array.from({ length: 8 }, (_, seed) => seed + 1);

describe('numbers: a selection of bars keeps the rows the bars show', () => {
  it.each([
    ['ids of 19 digits', `(1728000000000000000 + h % 1000000000000000)::BIGINT`],
    ['nanoseconds since 1970', `(1700000000000000000 + h % 86400000000000)::BIGINT`],
    ['64-bit hashes', 'h::UBIGINT'],
    ['signed 64-bit hashes', '(h::HUGEINT - 9223372036854775808)::BIGINT'],
    ['128-bit ids', '(h::HUGEINT * (h % 4611686018427387904)::HUGEINT)::HUGEINT'],
    ['unsigned 128-bit ids', '(h::UHUGEINT * 18446744073709551615::UHUGEINT)::UHUGEINT'],
    ['whole numbers near 2^53', '(9007199254740992 - 500 + h % 1000)::BIGINT'],
    ['counts', '(h % 1000000)::INTEGER'],
    ['scores', 'h / 18446744073709551616.0::DOUBLE'],
    ['single-precision scores', '(h / 18446744073709551616.0::DOUBLE)::FLOAT'],
    ['doubles with one decimal', '(h % 1000) / 10::DOUBLE'],
    ['floats with one decimal', '((h % 1000) / 10::DOUBLE)::FLOAT'],
    ['decimals with one decimal', '((h % 1000) / 10::DOUBLE)::DECIMAL(4,1)'],
    ['prices', '((h % 1000000) / 100::DOUBLE)::DECIMAL(10,2)'],
    ['decimals of 24 digits', `(CAST(h AS DECIMAL(20,0)) * 0.0000000000000001)::DECIMAL(38,16)`],
  ])('%s', async (_name, value) => {
    const wrong: string[] = [];
    for (const seed of SEEDS) wrong.push(...(await wrongBars(randomSQL(seed, value))));
    expect(wrong).toEqual([]);
  });

  it('scores: the lowest one is in the first bar', async () => {
    // DuckDB read the minimum in the query's text one step too high in about
    // one column in eight, and the row that holds it was in no bar.
    const lost: number[] = [];
    for (let seed = 1; seed <= 60; seed++) {
      await harness.conn.query(
        `CREATE OR REPLACE TABLE t AS ${randomSQL(seed, 'h / 18446744073709551616.0::DOUBLE')}`,
      );
      const { chart } = await drawChart();
      const shown = chart.data.bins.reduce((total, bin) => total + bin.count, 0);
      if (shown !== 400) lost.push(seed);
      chart.destroy();
    }
    expect(lost).toEqual([]);
  });

  it.each([
    ['ids of 19 digits', 'BIGINT', ['1790000000000000350', '1790000000000000351', '7']],
    ['one id of 19 digits', 'BIGINT', ['1790000000000000350']],
    ['two ids that are one number', 'BIGINT', ['1790000000000000350', '1790000000000000351']],
    ['the ends of BIGINT', 'BIGINT', ['-9223372036854775808', '0', '9223372036854775807']],
    ['the ends of UBIGINT', 'UBIGINT', ['0', '1', '18446744073709551615']],
    ['the ends of UHUGEINT', 'UHUGEINT', ['0', '1', '340282366920938463463374607431768211455']],
    ['the largest UHUGEINT', 'UHUGEINT', ['340282366920938463463374607431768211455']],
    [
      'decimals of 38 digits',
      'DECIMAL(38,20)',
      ['64.95865087295948712345', '64.95865087295948712346', '1.5'],
    ],
  ] as const)('few values: %s', async (_name, type, values) => {
    expect(await wrongBars(valuesSQL(type, values, 20))).toEqual([]);
  });

  it.each([
    ['ids', 'BIGINT', Array.from({ length: 9 }, (_, i) => `${1790000000000000350n + BigInt(i)}`)],
    ['decimals', 'DECIMAL(38,20)', Array.from({ length: 9 }, (_, i) => `1.0000000000000000${i}1`)],
  ])('nine %s that are one number to JavaScript', async (_name, type, values) => {
    expect(await wrongBars(valuesSQL(type, values, 20))).toEqual([]);
  });

  it('labels the largest UHUGEINT as the number it is', async () => {
    await harness.conn.query(
      `CREATE OR REPLACE TABLE t AS ${valuesSQL('UHUGEINT', ['5', `${2n ** 128n - 1n}`])}`,
    );
    const { chart } = await drawChart();
    expect(chart.data.bins.map((_, index) => chart.formatBinRange(index))).toEqual([
      '5',
      '3.40e+38',
    ]);
    chart.destroy();
  });

  it.each([
    ['the ends of BIGINT', 'BIGINT', ['-9223372036854775808', '9223372036854775807']],
    ['the ends of UBIGINT', 'UBIGINT', ['0', '18446744073709551615']],
    ['the ends of HUGEINT', 'HUGEINT', [`-${2n ** 127n}`, `${2n ** 127n - 1n}`]],
    ['the ends of UHUGEINT', 'UHUGEINT', ['0', `${2n ** 128n - 1n}`]],
  ] as const)('%s with values between them', async (_name, type, ends) => {
    expect(await wrongBars(valuesSQL(type, [...ends, 5, 6, 7, 8, 9]))).toEqual([]);
  });
});
