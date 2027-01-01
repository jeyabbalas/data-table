/**
 * How long the bars of a date or time chart are, when a whole unit for each
 * would leave a few bars only: a day of log times in one bar says nothing of
 * the day, in bars of 2 hours it does.
 */

import type { TimeInterval } from './DateFormatters';

/** A length of bars: `step` times `interval`. */
export interface BarStep {
  interval: TimeInterval;
  step: number;
  seconds: number;
}

/** With fewer bars than this, a chart takes a length that gives more. */
export const FEW_BARS = 5;

/** The lengths, each dividing the next longer unit, from the shortest. */
const STEPS: readonly BarStep[] = (
  [
    ['second', 1, [1, 2, 5, 10, 15, 30]],
    ['minute', 60, [1, 2, 5, 10, 15, 30]],
    ['hour', 3600, [1, 2, 3, 6, 12]],
    ['day', 86_400, [1, 2]],
  ] as const
).flatMap(([interval, seconds, steps]) =>
  steps.map((step) => ({ interval, step, seconds: step * seconds })),
);

/**
 * The shortest length, of `shortest` seconds or more, that draws
 * `rangeSeconds` in at most `maxBins` bars. Undefined past about four weeks,
 * where the bars are weeks or longer.
 */
export function shortestStep(
  rangeSeconds: number,
  maxBins: number,
  shortest = 0,
): BarStep | undefined {
  return STEPS.find(
    ({ seconds }) =>
      // A range that starts and ends within a bar meets two more than it fills.
      seconds >= shortest && Math.floor(rangeSeconds / seconds) + 2 <= maxBins,
  );
}
