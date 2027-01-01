/**
 * Numbers with more digits than a JavaScript number holds: read as typed for
 * a column's type, and made to fit a column whose type changed.
 */
import { describe, expect, it } from 'vitest';

import type { ColumnSchema, Filter } from '@/core/types';
import { mapDuckDBType } from '@/data/SchemaDetector';
import {
  compareNumbers,
  numbersThatFit,
  readExactNumber,
  readTypedNumber,
} from '@/filters/typedNumbers';

describe('readExactNumber', () => {
  it.each([
    ['42', 42],
    ['19.990', 19.99],
    ['1790000000000000300', 1790000000000000300],
    ['1790000000000000350', '1790000000000000350'],
    ['-64.95865087295948712345', '-64.95865087295948712345'],
  ])('reads %s, as text only when a number would lose digits', (text, expected) => {
    expect(readExactNumber(text)).toBe(expected);
  });
});

describe('compareNumbers', () => {
  it.each([
    [1, 2, -1],
    [-1, -2, 1],
    [0.5, '0.50', 0],
    ['1790000000000000350', '1790000000000000351', -1],
    ['1790000000000000350', 1790000000000000300, 1],
    ['-0.10000000000000000002', '-0.10000000000000000001', -1],
    [1e300, '5', 1],
    [-Infinity, '5', -1],
    [3, Infinity, -1],
    [NaN, 5, NaN],
  ])('%s and %s', (a, b, expected) => {
    expect(compareNumbers(a, b)).toBe(expected);
  });
});

describe('readTypedNumber', () => {
  it.each([
    // [typed, column type, kept as text]
    ['1790000000000000350', 'BIGINT', '1790000000000000350'],
    ['-1790000000000000350', 'BIGINT', '-1790000000000000350'],
    ['9223372036854775807', 'BIGINT', '9223372036854775807'],
    ['-9223372036854775808', 'BIGINT', '-9223372036854775808'],
    ['18446744073709551615', 'UBIGINT', '18446744073709551615'],
    [
      '170141183460469231731687303715884105727',
      'HUGEINT',
      '170141183460469231731687303715884105727',
    ],
    [
      '340282366920938463463374607431768211455',
      'UHUGEINT',
      '340282366920938463463374607431768211455',
    ],
    ['0001790000000000000350.00', 'BIGINT', '1790000000000000350'],
    ['123456789012345.678', 'DECIMAL(18,3)', '123456789012345.678'],
    ['-0.12345678901234567800', 'DECIMAL(38,18)', '-0.123456789012345678'],
    ['.1234567890123456789', 'DECIMAL(38,20)', '0.1234567890123456789'],
    ['123456789012345.678', 'DECIMAL', '123456789012345.678'],
  ])('keeps the digits of %s on a %s column', (text, type, expected) => {
    expect(readTypedNumber(text, type)).toBe(expected);
  });

  it.each([
    // Exact as numbers.
    ['42', 'BIGINT'],
    ['-0.35', 'DECIMAL(10,2)'],
    ['1e3', 'BIGINT'],
    ['9007199254740991', 'BIGINT'],
    ['1790000000000000300', 'BIGINT'],
    ['123456789012.345', 'DECIMAL(18,3)'],
    // Past what the type holds: as text, a Conversion Error or another value.
    ['9223372036854775808', 'BIGINT'],
    ['-9223372036854775809', 'BIGINT'],
    ['-1790000000000000350', 'UBIGINT'],
    ['1790000000000000350', 'INTEGER'],
    ['1790000000000000350.5', 'BIGINT'],
    ['1234567890123456.789', 'DECIMAL(18,3)'],
    ['123456789012345.6789', 'DECIMAL(18,3)'],
    // Types whose values are JavaScript numbers anyway, or not known.
    ['0.12345678901234567', 'DOUBLE'],
    ['1790000000000000350', 'FLOAT'],
    ['1790000000000000350', undefined],
  ])('reads %s on a %s column as a number', (text, type) => {
    expect(readTypedNumber(text, type)).toBe(Number(text));
  });

  it.each(['', '-', '.', 'abc'])('is NaN for %j', (text) => {
    expect(readTypedNumber(text, 'BIGINT')).toBeNaN();
  });
});

describe('numbersThatFit', () => {
  const column = (name: string, originalType: string): ColumnSchema => ({
    name,
    type: mapDuckDBType(originalType),
    nullable: true,
    originalType,
  });
  const SCHEMA = [
    column('small', 'INTEGER'),
    column('big', 'BIGINT'),
    column('cents', 'DECIMAL(18,2)'),
    column('name', 'VARCHAR'),
    column('score', 'DOUBLE'),
  ];
  const ID = '1790000000000000350';

  it("makes text out of its column's range a number, in every filter that compares values", () => {
    const filters: Filter[] = [
      { type: 'point', column: 'small', value: ID },
      { type: 'range', column: 'small', min: ID, max: Infinity, minExclusive: true },
      { type: 'range', column: 'small', min: 5, max: ID },
      { type: 'set', column: 'small', values: [ID, 5, '7'] },
      { type: 'not-set', column: 'small', values: [ID], includeNull: true },
      { type: 'point', column: 'cents', value: '12345678901234567' },
    ];
    expect(numbersThatFit(filters, SCHEMA)).toEqual([
      { type: 'point', column: 'small', value: Number(ID) },
      { type: 'range', column: 'small', min: Number(ID), max: Infinity, minExclusive: true },
      { type: 'range', column: 'small', min: 5, max: Number(ID) },
      { type: 'set', column: 'small', values: [Number(ID), 5, '7'] },
      { type: 'not-set', column: 'small', values: [Number(ID)], includeNull: true },
      { type: 'point', column: 'cents', value: Number('12345678901234567') },
    ]);
  });

  it('returns the same array when every number fits', () => {
    const filters: Filter[] = [
      { type: 'point', column: 'big', value: ID },
      { type: 'point', column: 'small', value: '42' },
      { type: 'point', column: 'small', value: 'abc' },
      // DuckDB rounds these: the rows they keep must not change on a reload.
      { type: 'point', column: 'small', value: '5.5' },
      { type: 'point', column: 'cents', value: '19.999' },
      { type: 'point', column: 'small', value: ID, valueType: 'text' },
      { type: 'point', column: 'name', value: ID },
      { type: 'range', column: 'score', min: ID, max: Infinity },
      { type: 'range', column: 'cents', min: '1234567890123456.78', max: 3 },
      { type: 'point', column: 'gone', value: ID },
      { type: 'null', column: 'small' },
      { type: 'pattern', column: 'small', pattern: ID, mode: 'contains' },
    ];
    expect(numbersThatFit(filters, SCHEMA)).toBe(filters);
  });
});
