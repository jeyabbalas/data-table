---
"@jeyabbalas/data-table": minor
---

Tables with vector columns or many columns make the user wait much less, and a vector column of integers refuses fractions.

**Added**

- `actions.hideColumns(names)` and `actions.showColumns(names)` hide and show many columns in one update and one undo entry. Hiding 980 of 1,000 columns took 7 s in a loop over `hideColumn`, and takes 0.03 s. Columns go back where they were, and one column always stays visible.

**Changed (breaking)**

- **A vector column with `vectorType: 'integer'` refuses fractions.** `addDerivedColumn`, `updateDerivedColumn` and `replaceDerivedColumn` resolve `{ success: false }` with a message that names the first one, for a number (`1.5`) and for a text (`'1.5'`). DuckDB rounded them without a word. Columns of a saved session come back as they were.

**Changed**

- An undo or a redo beside vector columns no longer stores their values again: 10 ms instead of 2.5 s with two of 500,000 values.
- A vector column no longer slows the filters, sorts, charts and exports of the other columns. At 2 million rows, one hidden vector column doubled the time of a filter change.
  - If SQL of your own deletes, adds or moves rows of the loaded table, each value stays with its row, as before, and the table is then as fast as it was.
  - DuckDB has one more VIEW while a table has vector columns, `__dt_rows_<tableName>__`. A query of your own for a range of `__rowid__` is slower on such a table of millions of rows. See [How the VIEW reads vector columns](https://github.com/jeyabbalas/data-table/blob/main/docs/guides/derived-columns.md#how-the-view-reads-vector-columns).
- The results the built-in header charts read are kept for 30 minutes instead of 30 seconds, so scrolling back to them sideways asks DuckDB nothing. `bridgeOptions.cache.ttlMs` still sets one time for everything.
- A statement through `bridge.query()` that is not a query, such as an `UPDATE` or a `SET`, empties the query cache, and so do `bridge.loadData()` and `bridge.dropTable()`. Tables that share the bridge then read their charts again when they next need them.

**Fixed**

- `bridge.query()` no longer gives the result from before your own `UPDATE`, `INSERT` or `CREATE OR REPLACE TABLE` for up to 30 seconds after it.
- Sorting or cutting the array `bridge.query()` resolves with no longer changes what the next caller gets. The row objects in it are still shared.
- `bridge.query()` rejects with `QUERY_ABORTED` when its signal is aborted already, also when the result is in the cache.
- `cache: { maxEntries: undefined }` and `{ ttlMs: undefined }` mean the defaults. They took the limit away.

**Migration**

- Round the values of `integer` vector columns, or give them `vectorType: 'float'`: see [Migration: v0.11 → v0.12](https://github.com/jeyabbalas/data-table/blob/main/docs/migration-guides/from-0.11-to-0.12.md#9-an-integer-vector-refuses-fractions).
