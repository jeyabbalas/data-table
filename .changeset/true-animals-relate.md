---
"@jeyabbalas/data-table": minor
---

A click on a bar of a header chart keeps exactly the rows that the bar shows, and the bars show no peaks and hide no gaps that the data does not have.

**Changed (breaking)**

- **Many header charts draw other bars, with other labels.** Code and tests that count bars, read their labels or click on the third one will notice. Filters saved before stay valid and keep the rows they kept.
  - On a column of whole numbers, each bar holds as many numbers as the others, and up to 15 numbers get a bar each. The hours 0 to 23, each as often, were drawn with every other bar twice as high. The last bar ends at the column's maximum, so it can hold fewer. Labels name the numbers in the bar: "2 – 3".
  - A day of timestamps or times is in bars of 2 hours, and 20 minutes in bars of 2 minutes, where each was a single bar. Wherever a unit would leave fewer than five bars, the chart takes several seconds, minutes or hours, or two days.
  - A period without rows is a bar of height 0 on charts of dates and times. It was left out, so that an outage could not be seen.
  - The months, days and hours of a `TIMESTAMP WITH TIME ZONE` column are those of `sourceOptions.timezone`, and are named so. With `'Asia/Tokyo'`, the bar that holds January said "Dec".
- **Some bars make other filters.** A bar of whole numbers names the first and the last number it holds, `{ type: 'range', min: 2, max: 3, maxInclusive: true }`, and a bar of one number makes a `point` filter. A number too long for a JavaScript number, such as an id of 19 digits, is its digits as text, as the filter panel writes it.
- **A time typed in the filter panel of a `TIMESTAMP WITH TIME ZONE` column is UTC,** as the cells show it: the filter holds `'2024-01-05T12:00:00Z'`. Without the `Z`, DuckDB read it in the time zone of the session, so with `sourceOptions.timezone` set it found other rows. A filter that the panel made before is kept as it is.

**Fixed**

- The only bar of a column of one date kept no rows when clicked, and is now labeled with that date.
- Dates over more than 15 years: a bar's filter gave whole days of rows to the next bar.
- Ids of 19 digits: a click kept no rows on a column of at most five ids, and the first and the last bar of a longer one could miss a row. Ids that are one number to JavaScript were drawn as one value.
- The smallest value of a column of scores or prices could be in no bar.
- A timestamp column with one value and a fraction of a second showed no matches under any filter on another column.
- Two tables on one `WorkerBridge`: a second load without a `timezone` emptied the date charts of the first table under any filter.

**Migration**

- Update tests that count bars or read their labels, and code that reads a bar's filter: take a `string` for a bound of an id, and `maxInclusive` into account. See [Migration: v0.11 → v0.12](https://github.com/jeyabbalas/data-table/blob/main/docs/migration-guides/from-0.11-to-0.12.md#10-header-charts-draw-other-bars) and [What a bar's filter keeps](https://github.com/jeyabbalas/data-table/blob/main/docs/guides/visualizations.md#what-a-bars-filter-keeps).
