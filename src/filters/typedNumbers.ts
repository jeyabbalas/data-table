/**
 * Numbers with more digits than a JavaScript number holds, in filters.
 *
 * A number keeps 15 to 17 significant digits, so the id 1790000000000000350
 * typed into the filter panel became 1790000000000000300 and matched another
 * row, or none. A filter can hold the digits as text instead: DuckDB reads
 * `"id" = '1790000000000000350'` as the column's type, exactly. That works
 * only when the type can hold the number. Otherwise the text is a Conversion
 * Error in every query the filter is in, or, for a DECIMAL, is rounded to
 * another value, so such a number stays a number, which matches nothing.
 */

import { parseDuckDBType } from '../core/duckdbType';
import type { ColumnSchema, Filter } from '../core/types';

/** The least and the greatest value of each of DuckDB's integer types. */
const INTEGER_RANGES: ReadonlyMap<string, readonly [bigint, bigint]> = new Map(
  (
    [
      ['TINYINT', 8n],
      ['SMALLINT', 16n],
      ['INTEGER', 32n],
      ['BIGINT', 64n],
      ['HUGEINT', 128n],
    ] as const
  ).flatMap(([name, bits]) => [
    [name, [-(2n ** (bits - 1n)), 2n ** (bits - 1n) - 1n]],
    [`U${name}`, [0n, 2n ** bits - 1n]],
  ]),
);

/** The digits of a number written without an exponent, no zeros around them. */
interface Digits {
  negative: boolean;
  whole: string;
  fraction: string;
}

function readDigits(text: string): Digits | null {
  const match = /^(-?)0*(\d*)(?:\.(\d*?)0*)?$/.exec(text);
  if (!match || !/\d/.test(text)) return null;
  return { negative: match[1] === '-', whole: match[2]!, fraction: match[3] ?? '' };
}

/**
 * What DuckDB makes of the number, given as text, on a column of
 * `originalType`: that number, one rounded to the type's scale, or a
 * Conversion Error. Undefined for a type that is no integer or DECIMAL type.
 */
function readAs(
  { negative, whole, fraction }: Digits,
  originalType: string | undefined,
): 'exact' | 'rounded' | 'error' | undefined {
  // `originalType` is required by the type, but a schema built by hand in
  // JavaScript may leave it out.
  const node = parseDuckDBType(originalType ?? '');
  if (node.kind !== 'scalar') return undefined;
  if (node.dataType === 'decimal') {
    // DuckDB's DECIMAL without arguments is a DECIMAL(18,3).
    const [width = 18, scale = 3] = node.args.map(Number);
    if (whole.length > width - scale) return 'error';
    return fraction.length > scale ? 'rounded' : 'exact';
  }
  const range = INTEGER_RANGES.get(node.name);
  if (!range) return undefined;
  const value = BigInt(whole) * (negative ? -1n : 1n);
  if (value < range[0] || value > range[1]) return 'error';
  return fraction === '' ? 'exact' : 'rounded';
}

/**
 * The number `text` says: a `number`, or its digits as text when a `number`
 * would lose some. `NaN` when `text` does not start with a number.
 *
 * Up to 15 digits a `number` is always exact, and a longer whole number is
 * when it prints as it was written.
 *
 * For DuckDB's text of a column's own value, which the column can hold. What
 * a user types goes through {@link readTypedNumber}.
 */
export function readExactNumber(text: string): number | string {
  const number = parseFloat(text);
  const digits = readDigits(text);
  if (!digits) return number;
  const { negative, whole, fraction } = digits;
  if ((whole + fraction).replace(/^0+/, '').length <= 15) return number;
  const exact = `${negative ? '-' : ''}${whole || '0'}${fraction && `.${fraction}`}`;
  return fraction === '' && String(number) === exact ? number : exact;
}

/**
 * The number `text` says, for a filter on a column of `originalType`: as
 * {@link readExactNumber} reads it, but digits as text only when the column
 * can hold them all.
 *
 * @example
 * ```ts
 * readTypedNumber('42', 'BIGINT');                    // 42
 * readTypedNumber('1790000000000000350', 'BIGINT');   // '1790000000000000350'
 * readTypedNumber('99999999999999999999', 'BIGINT');  // 100000000000000000000
 * readTypedNumber('123456789012345.678', 'DECIMAL(18,3)'); // '123456789012345.678'
 * readTypedNumber('0.12345678901234567', 'DOUBLE');   // 0.12345678901234568
 * ```
 */
export function readTypedNumber(text: string, originalType: string | undefined): number | string {
  const exact = readExactNumber(text);
  if (typeof exact === 'number') return exact;
  return readAs(readDigits(exact)!, originalType) === 'exact' ? exact : Number(exact);
}

/**
 * Whether `a` is less than (-1), equal to (0) or greater than (1) `b`, each a
 * number or its digits as text, compared by every digit: two ids of 19 digits
 * can be the same `number`. `NaN` when either is no number.
 */
export function compareNumbers(a: number | string, b: number | string): number {
  const [x, y] = [readDigits(String(a)), readDigits(String(b))];
  if (!x || !y) return Math.sign(Number(a) - Number(b));
  const places = Math.max(x.fraction.length, y.fraction.length);
  const [p, q] = [x, y].map(({ negative, whole, fraction }) => {
    const size = BigInt(whole + fraction.padEnd(places, '0'));
    return negative ? -size : size;
  }) as [bigint, bigint];
  return p < q ? -1 : p > q ? 1 : 0;
}

/**
 * `filters`, with each number given as text made a `number` when it is out of
 * its column's range: what filters need when their column's type may have
 * changed since they were made, by an edit of a derived column, or between a
 * saved session or preset and the table it comes back to. An id typed on a
 * BIGINT column would otherwise fail every query of an INTEGER one. Text that
 * DuckDB only rounds, `'5.5'` on an INTEGER, stays, and keeps the rows it kept.
 *
 * Only point, set, not-set and range filters on integer and DECIMAL columns
 * that compare by value change. Returns `filters` itself when nothing did.
 *
 * @example
 * ```ts
 * const schema = [{ name: 'id', type: 'integer', nullable: true, originalType: 'INTEGER' }];
 * numbersThatFit([{ type: 'point', column: 'id', value: '1790000000000000350' }], schema);
 * // [{ type: 'point', column: 'id', value: 1790000000000000300 }]
 * ```
 */
export function numbersThatFit(filters: Filter[], schema: readonly ColumnSchema[]): Filter[] {
  let changed = false;
  const result = filters.map((filter): Filter => {
    const { type } = filter;
    if (type !== 'range' && type !== 'point' && type !== 'set' && type !== 'not-set') return filter;
    if (filter.valueType !== undefined) return filter;
    let misfit = false;
    const fit = <T>(value: T): T | number => {
      const digits = typeof value === 'string' ? readDigits(value) : null;
      if (!digits) return value;
      const column = schema.find((entry) => entry.name === filter.column);
      if (readAs(digits, column?.originalType) !== 'error') return value;
      misfit = changed = true;
      return Number(value);
    };
    const fitted: Filter =
      type === 'range'
        ? { ...filter, min: fit(filter.min), max: fit(filter.max) }
        : type === 'point'
          ? { ...filter, value: fit(filter.value) }
          : { ...filter, values: filter.values.map(fit) };
    return misfit ? fitted : filter;
  });
  return changed ? result : filters;
}
