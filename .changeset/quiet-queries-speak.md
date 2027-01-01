---
"@jeyabbalas/data-table": minor
---

When a query fails, the grid says why and your app gets an `error` event, and filters that can no longer run are dropped.

**Added**

- A message over the grid, "Could not load the rows: …", with DuckDB's reason and a Retry button, when the query for the rows or for their count fails. The rows stayed on "Loading row 1…". Its texts are `messages.errors.rowsFailed` and `messages.errors.retryRows`.
- A `warning` event coded `FILTERS_DROPPED`, whose `details.filters` lists each filter that was dropped and why. See [Filters the table cannot run](https://github.com/jeyabbalas/data-table/blob/main/docs/guides/filter-presets.md#filters-the-table-cannot-run).

**Changed (breaking)**

- **Apps that show every `error` event will show more of them.** A failing query for the rows or their count emits one `error` with `source: 'query'`. It went to the console only. The grid tells the user by itself, so you may want to leave these out of your own messages.
- No `filterChange` fires when the filtered rows cannot be counted, and `state.filteredRows` is 0. It fired with the count of the filters before.
- A filter that the table cannot run is dropped, where it made every query fail until the user removed it: one of a restored session or a preset on a column that is gone or has another type, and a raw SQL filter that names a derived column you rename, edit, replace or remove. An undo of that change brings the filter back. A preset's sorts on missing columns are left out too.
- `isPersistenceActive()` returns `false` when the browser gives no IndexedDB, or another tab blocks it, and the documented `PERSISTENCE_UNAVAILABLE` warning comes. It returned `true`, and nothing was saved.
- Warnings raised before `createDataTable()` resolves, those of the initial load included, are replayed to your first `warning` listener, once. None could be heard. A warning that nobody listens for goes to the console.

**Fixed**

- `createDataTable()` no longer waits without end while another tab blocks the session database. It goes on without persistence after 5 seconds.
- SQL errors in the filter and column dialogs read `Parser Error: syntax error at or near "…"`. They showed DuckDB's raw JSON.
- An error whose text holds "cancelled", such as a value of your data that DuckDB quotes, is no longer taken for a canceled query, which sent the failing query again without a pause.

**Migration**

- Look at what your `error` and `warning` listeners show: [Migration: v0.11 → v0.12](https://github.com/jeyabbalas/data-table/blob/main/docs/migration-guides/from-0.11-to-0.12.md#4-a-query-that-fails-is-an-error-event).
- If you self-host the worker script (`bridgeOptions.workerUrl` or `workerFactory`), copy the new worker file when you upgrade: the last two fixes are in it.
