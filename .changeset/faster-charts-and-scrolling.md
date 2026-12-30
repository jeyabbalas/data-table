---
'@jeyabbalas/data-table': patch
---

Large tables load and filter faster, and taking the filters off is immediate.

**Faster**, measured on an Apple M5 Pro

- Loading 5 million rows of 24 columns takes 6.2 seconds instead of 9.1, and the charts follow a filter on a price in 1.7 seconds instead of 2.9. A chart of numbers asks for its quartiles once, not three times, and each chart works out the bar of a row once, not twice.
- Taking the last filter off takes 0.02 seconds there, instead of 6.8. The charts draw the unfiltered data they hold.
- A load over a large table starts at once. A CSV of 3 rows loaded over 4 million took 1.5 seconds, now 0.04: the charts of the old table read it once more first.
- Scrolling a table with many decimal numbers takes about a fifth of the script time.
- Hiding a table with many columns, as a tab or an accordion does, leaves its columns as they are. At 1,000 columns it built every header's buttons and every custom stats panel, and took them down again once the table showed.

**Fixed**

- The median of a `DECIMAL` column in its header keeps its fractions. DuckDB rounded it: "med 500" for 499.86, and "med 0" for a column between 0 and 1.
- A table with a column named `bin_idx` shows its number, date, time and interval charts. They failed to load.
- The bars of a number column named `count` are in the order of their values.
- `clearSession()` no longer raises an `error` event for each chart of a table with derived columns. Neither a clear nor a load tells the charts and custom stats panels of the old data that the filters are gone, as they go with it.

**Changed**

- The chart of a `DECIMAL` column can have another number of bars than before, as the quartiles choose it.
- If your app changes a table that is on screen with SQL of its own, call `table.bridge.clearQueryCache()` afterwards, so that the charts read the table again when the last filter goes. They also do after an `INSERT`, `UPDATE`, `DELETE` or other statement that changes rows, sent through `bridge.query()`.
