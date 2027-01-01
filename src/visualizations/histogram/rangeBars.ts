/**
 * Which bars of a histogram a range filter keeps values of, for the brush
 * that the chart draws over them.
 */

import type { RangeFilter } from '../../filters/FilterTypes';

/** The values a bar stands for. */
export interface BarSpan<T> {
  from: T;
  to: T;
  /** Whether `to` is a value of the bar, and not where the next one starts. */
  closed: boolean;
}

/**
 * The bars a range from `min` to `max` has values in common with, `[first,
 * last]`, or null for none. Its ends count as the filter's SQL compares them:
 * `minExclusive` leaves `min` out (`>`), `maxInclusive` takes `max` in
 * (`<=`). So the filter of a run of bars gives exactly that run.
 *
 * @param span - The values of bar `i`
 * @param compare - Negative, 0 or positive as `a` is less than, equal to or
 *   greater than `b`; `NaN` for a bound that cannot be read, which no bar meets
 */
export function barsInRange<T>(
  count: number,
  span: (i: number) => BarSpan<T>,
  min: T,
  max: T,
  { minExclusive, maxInclusive }: Pick<RangeFilter, 'minExclusive' | 'maxInclusive'>,
  compare: (a: T, b: T) => number,
): [first: number, last: number] | null {
  const length = compare(max, min);
  if (length < 0 || (length === 0 && (minExclusive || !maxInclusive))) return null;

  let first = -1;
  let last = -1;
  for (let i = 0; i < count; i++) {
    const { from, to, closed } = span(i);
    const pastMin = compare(to, min);
    const beforeMax = compare(max, from);
    if (
      (pastMin > 0 || (pastMin === 0 && closed && !minExclusive)) &&
      (beforeMax > 0 || (beforeMax === 0 && maxInclusive))
    ) {
      if (first === -1) first = i;
      last = i;
    }
  }
  return first === -1 ? null : [first, last];
}
