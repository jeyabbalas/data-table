---
'@jeyabbalas/data-table': patch
---

Large tables export, copy and scroll without running out of memory or losing your place.

**Fixed**

- A Parquet export of a large table finishes. 5 million rows of 24 columns, or 200,000 rows of 1,000 `INTEGER` columns, failed with "Out of Memory Error" and now take 18 seconds in Chromium on an Apple M5 Pro. The export no longer sorts rows that are in order already. It still sorts, and needs room for a second copy of what it writes, when the table has a sort or a derived column, a raw SQL filter, an annotated filter or a set filter of more than four values, and for selected rows with gaps between them. 200,000 rows of 1,000 `DOUBLE` columns still fail.
- Copying or exporting selected rows reads those rows only. Two rows apart in a table of 200,000 rows and 1,000 `DOUBLE` columns ran out of memory, and now take 0.05 seconds.
- Selected rows of a table with a column named `__row_idx__` are the rows you selected. Others were copied and exported.
- When `Ctrl+C` cannot copy the selected rows, the browser console says why. It said nothing.
- A Parquet file with long texts in few of its rows loads. The estimate of the memory it needs took every row to have a text: a file of 12.3 MiB was refused as needing 3.2 GiB, and takes 0.33 GiB.
- The rows in view stay there in a table of more than 468,750 rows (at the default row height) when a derived column is added, edited, removed or undone. The view jumped, from row 500,000 to 234,373 in one case. The browser's zoom keeps them too.
- A fast wheel in such a table moves the rows as far as it scrolls. When a few of its events came in one frame, the view jumped hundreds of rows. A wheel back up after `PageDown` near the top passes every row, where it skipped some.
- The last rows can be reached on a dense or zoomed screen. In Chrome on a Retina screen at 125% zoom, a table of 440,000 rows ended 20,570 rows early.
- `actions.revealRow()`, `nextAnnotation()` and `previousAnnotation()` right after a filter change stay at the column they went to. The table scrolled back sideways.
- The scroll to the top after a filter change no longer starts with a jump further down.

**Changed**

- `loadData()` opens new data at its first row and first column. It opened at the scroll position of the data before it, part-way down or at the end, and after a failed load the empty table could be scrolled. New data under the same `tableName`, as an app that polls its source loads, still keeps the row at the top of the view, now with a saved filter too, or shows the last rows when there are fewer. So does a load refused for a bad `sourceOptions` value, which went back to the first row.
- A Parquet export that needs no sort writes the rows in the order DuckDB stores them. That is the order of the grid, unless your app changed the loaded table with SQL of its own, by inserting rows with a lower `__rowid__` than those before them, or by updating a column on which it made a unique index.
- In a table of more than 468,750 rows, the scrollbar thumb can stand a little further from the top or the bottom than before after a jump to a row near it. If your page writes `scrollTop` of the table's scroller itself, steps of up to a few thousand px now move the rows by that many px, where steps of more than one viewport height moved them in proportion to the whole table.
