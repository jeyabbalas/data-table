---
'@jeyabbalas/data-table': patch
---

Filters keep the rows you asked for, and the filter panel and chips show the filter in force.

**Fixed**

- A click or a brush on the bars of a `DECIMAL` column, or of a column of fractions with many digits, keeps the rows of those bars. The bar of `19.99` could keep none.
- A number typed into the filter panel keeps every digit on a `BIGINT`, `HUGEINT` or `DECIMAL` column. The id `1790000000000000350` was filtered as `1790000000000000300`, another row or none.
- A filter panel opened again for a column shows the filter in force. It showed the one from the last time, after that was removed by its chip or changed by a chart, an undo or a preset, and "Is null" could not be selected again.
- The filter panel shows filters made elsewhere. A brush on a date column, or a filter with `Date` values, left its boxes blank, and a click on a boolean's bar left every box ticked. A filter its controls cannot say, such as two values picked on a chart, now stands above them in the words of its chip.
- "Apply" with nothing changed leaves the filter as it is. It removed or changed most filters made on a chart.
- "Apply" with incomplete input, such as "between" with one bound, half a date or an invalid regular expression, leaves the filter in force, and the browser says at the box what is wrong. It removed the filter. Empty boxes still remove it.
- The chip of a filter with `Date` values names the right day west of Greenwich, and shows the time unless it is midnight. Both are in UTC, as in the cells.
- A `float` vector column keeps the last digit of long fractions.

**Changed**

- A filter from the panel holds a typed number that a JavaScript number cannot hold as text: `{ type: 'point', column: 'id', value: '1790000000000000350' }`. Code that reads `value`, `values`, `min` or `max` from `state.filters`, `filterChange`, a session or a preset should take `number | string`. Every other typed number is still a `number`. You can give such text to `addFilter` too.
- Where a column cannot hold such a number, the filter has a `number`, which matches no row; as text it would fail every query. An edit of a derived column, an undo, a session restore and `loadFilterPreset` convert text that is out of the column's range.
- `getFiltersSQL()` and `formatSQLValue` write some long fractions with an exponent, `0.30000000000000004e0`, so that DuckDB reads every digit.
- A filter saved from an earlier click on a `DECIMAL` bar still holds the wrong number. Click the bar again to replace it.
