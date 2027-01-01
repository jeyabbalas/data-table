# Troubleshooting

Diagnostic recipes for common problems. For the full list of public errors/warnings with file references, see [API reference → Error catalog](./api-reference.md#error-catalog).

Before anything else: the mount container must have a bounded height. An unbounded one defeats virtualization without erroring (FAQ §25) and a zero-height one renders nothing (FAQ §26). See [Sizing the container](../README.md#sizing-the-container).

## Contents

- [Error code reference](#error-code-reference)
- [Warning events](#warning-events)
- [FAQs — why doesn't X work?](#faqs)
- [Browser support quick reference](#browser-support-quick-reference)

---

## Error code reference

Subscribe once to cover everything:

```ts
table.on('error', ({ error, source }) => {
  console.error(`[${source}] ${error.code}: ${error.message}`, error.details);
});
```

Source: `src/core/errors.ts` + error sites across `src/`.

| Code                                                                                                      | Class                   | Cause                                                                                                                                                                                                                                                                                                                                                                                                                                       | Fix                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OPTIONS_INVALID`                                                                                         | `ConfigurationError`    | Invalid option passed to `createDataTable()` or a preset call, or a `bridgeOptions.duckdbBundles` URL that does not resolve against the page: `initialize()` rejects before it starts a worker. Also a severity that is not `'error'`, `'warning'` or `'info'` passed to `showAnnotatedRows` or `nextAnnotation`, or a `wrap`, `align` or `focus` the navigation actions do not take.                                                       | Check `error.details` for the bad value; align with [`CreateDataTableOptions`](./api-reference.md#createdatatableoptions).                                                                                                                                                                    |
| `PRESET_DUPLICATE_NAME`                                                                                   | `ConfigurationError`    | `FilterPresetManager.save` / `.rename` was called with a name another preset already uses (case- and whitespace-sensitive).                                                                                                                                                                                                                                                                                                                 | Read `presetManager.getPresets()` first and either pick a unique name or call `update(id, …)` to overwrite the existing preset. `error.details.name` echoes the conflicting name.                                                                                                             |
| `CHUNK_LOAD_FAILED`                                                                                       | `ConfigurationError`    | A chunk that loads on first use failed to download: one of the panels and dialogs of the table (see `details.panel`), the table of annotated rows an annotated filter reads (`details.panel: 'annotatedRows'`; the filter's reads go ahead, and the next filter change asks again), or annotation navigation (`details.panel: 'annotationNavigator'`; the action rejects, a key's search is an `error` event, and the next one asks again). | Check that the library's chunk files are served beside its entry file and that your CSP's `script-src` allows them. After a redeploy, reload the page. The table keeps working.                                                                                                               |
| `WORKER_UNSUPPORTED`                                                                                      | `WorkerInitError`       | `strictBrowserCheck: true` detected a missing required API.                                                                                                                                                                                                                                                                                                                                                                                 | Render an "unsupported browser" screen. `error.details.missing` lists the APIs.                                                                                                                                                                                                               |
| `WORKER_CRASHED`                                                                                          | `WorkerInitError`       | The DuckDB worker failed, at init or later. Each table on the bridge emits one `error` event with this code (`source: 'query'`) and stops fetching rows; every request on the bridge rejects with it from then on.                                                                                                                                                                                                                          | At init, a worker script that did not load, or DuckDB's own worker failing to start: the message says which (FAQ §4). Later, the data is gone: destroy the tables and create them again.                                                                                                      |
| `WORKER_INIT_TIMEOUT`                                                                                     | `WorkerInitError`       | Init exceeded `bridgeOptions.initializeTimeoutMs` (default 30 s): a slow network, or a `.wasm` that did not load or compile, which DuckDB-WASM does not report.                                                                                                                                                                                                                                                                             | Check DevTools → Console: a WebAssembly error, or `Failed to fetch` for a `connect-src` block (FAQ §4). If there is none, increase the timeout.                                                                                                                                               |
| `WORKER_TERMINATED`                                                                                       | `WorkerTerminatedError` | Worker was terminated mid-operation.                                                                                                                                                                                                                                                                                                                                                                                                        | Usually a race with `destroy()`; check `isDestroyed()` guards.                                                                                                                                                                                                                                |
| `BRIDGE_NOT_READY`                                                                                        | `ConfigurationError`    | A bridge method was called before init.                                                                                                                                                                                                                                                                                                                                                                                                     | `await createDataTable(...)` before issuing queries.                                                                                                                                                                                                                                          |
| `QUERY_RUNTIME`                                                                                           | `QueryError`            | DuckDB returned an error at query time; or a value read, or a JSON export, met a nested value whose JSON text it could not read to its end.                                                                                                                                                                                                                                                                                                 | Check `error.details.sql` (when present); common causes: referenced a column that was since removed, or a derived-column VIEW is stale.                                                                                                                                                       |
| `QUERY_ABORTED`                                                                                           | `QueryError`            | The bridge rejected a query because the supplied `AbortSignal` fired (or the bridge was torn down) before the worker reply. Also `nextAnnotation`, `previousAnnotation` and `revealRow` when a newer one, a cursor move, or a filter, sort or table change overtook them, or the annotated view refreshed three times under the search.                                                                                                     | Non-fatal — your own `AbortSignal` fired, or the table is being destroyed.                                                                                                                                                                                                                    |
| `QUERY_CANCELLED`                                                                                         | `QueryError`            | The worker reported that DuckDB interrupted an in-flight query/load/export because a `cancel` message reached it mid-flight.                                                                                                                                                                                                                                                                                                                | Non-fatal — paired with `QUERY_ABORTED` on the same `AbortSignal`. Distinct so you can branch on whether DuckDB actually stopped vs. the bridge rejected ahead of the worker.                                                                                                                 |
| `SQL_SYNTAX`                                                                                              | `SQLValidationError`    | Raw-SQL filter / derived-column expression failed validation.                                                                                                                                                                                                                                                                                                                                                                               | Use `actions.validateSQLFilter` or `actions.validateExpression` before submit.                                                                                                                                                                                                                |
| `LOAD_PARSE_FAILED`                                                                                       | `LoadError`             | CSV/JSON/Parquet parse failed. `error.details.stage` indicates which coercion stage (`timestamp`, `date`, `time`). Or, on every load, DuckDB could not fetch its `icu` extension: an `XMLHttpRequest` message.                                                                                                                                                                                                                              | Inspect the offending row; most commonly a bad timestamp format. For an `XMLHttpRequest` message naming `icu`, mirror the extensions: FAQ §4.                                                                                                                                                 |
| `LOAD_INVALID_TIMEZONE`                                                                                   | `LoadError`             | `sourceOptions.timezone` is not a zone name, or one DuckDB does not know; the message lists the zones DuckDB suggests.                                                                                                                                                                                                                                                                                                                      | Use an IANA zone name like `'America/New_York'`.                                                                                                                                                                                                                                              |
| `LOAD_INVALID_OPTIONS`                                                                                    | `LoadError`             | A `sourceOptions` value of the wrong type or out of range, an unknown key, a format DuckDB does not know, or `types` or Parquet `columns` the file lacks. Checked before the table is replaced.                                                                                                                                                                                                                                             | `error.details.option` names the option, such as `'csv.delimiter'`; `details.missing` lists the missing columns.                                                                                                                                                                              |
| `LOAD_FORMAT_UNSUPPORTED`                                                                                 | `LoadError`             | A CSV or JSON load was given a gzip or zip file, which an Excel workbook is.                                                                                                                                                                                                                                                                                                                                                                | Decompress the file first, or save the sheet as CSV. If it is Parquet, pass `sourceFormat: 'parquet'`.                                                                                                                                                                                        |
| `FETCH_FAILED`                                                                                            | `LoadError`             | URL fetch failed (network, CORS, 404). `details.status` is the HTTP status, if there was a response.                                                                                                                                                                                                                                                                                                                                        | Verify the URL; surface a retry UI.                                                                                                                                                                                                                                                           |
| `LOAD_ABORTED`                                                                                            | `LoadError`             | Your own `signal`, given to `loadData()` or `createDataTable()`, aborted the load.                                                                                                                                                                                                                                                                                                                                                          | Not a failure: show no error for it. The table is empty until the next load.                                                                                                                                                                                                                  |
| `PARSE_FAILED`                                                                                            | `LoadError`             | Generic parse fallback.                                                                                                                                                                                                                                                                                                                                                                                                                     | Check `error.details` for context; often a malformed file.                                                                                                                                                                                                                                    |
| `SOURCE_AMBIGUOUS`                                                                                        | `LoadError`             | A string `source` was neither a recognized URL (`http://`, `https://`, `//`, `/`, `./`, `../`) nor inline CSV/JSON/Parquet content (multi-line, or starting with `[`/`{`). The most common case is a bare filename like `'sample.csv'`.                                                                                                                                                                                                     | If it's a path, prefix with `/` or `./` so the library resolves it against `window.location`. If it's inline data, check the format. `error.details.source` echoes the first 200 chars of the offending input.                                                                                |
| `WORKER_PROTOCOL_VIOLATION`                                                                               | `WorkerInitError`       | The worker sent a message the bridge could not read. One with no string id, or one that failed to deserialize (`messageerror`), rejects every pending request, since its reply is lost; a reply to an unknown id is dropped.                                                                                                                                                                                                                | Almost always a buggy custom `bridgeOptions.workerFactory` / `workerUrl`; use the default worker. The requests it rejected can be retried.                                                                                                                                                    |
| `INVALID_IDENTIFIER`                                                                                      | `SQLValidationError`    | A column or table name passed to `quoteIdentifier` was empty or contained a NUL byte.                                                                                                                                                                                                                                                                                                                                                       | Reject empty / NUL-containing identifiers at your input layer.                                                                                                                                                                                                                                |
| `EXPRESSION_INVALID`                                                                                      | `DerivedColumnError`    | Derived-column expression rejected by DuckDB, or one with no one value for each row: an `unnest(…)`, which returns several rows for a row, or an aggregate such as `sum(price)`. Or an `integer` vector column given a fraction, such as `1.5`.                                                                                                                                                                                             | The `error.message` echoes DuckDB's diagnostic; surface it to the user. For an unnest or an aggregate it says what to write instead: a list function or a subquery; `sum(price) OVER ()`. For a fraction it names the value and its position: round the values, or use `vectorType: 'float'`. |
| `CIRCULAR_DEPENDENCY`                                                                                     | `DerivedColumnError`    | Derived column references itself directly or transitively.                                                                                                                                                                                                                                                                                                                                                                                  | Name the column something new, or break the cycle.                                                                                                                                                                                                                                            |
| `DEPENDENTS_INCOMPATIBLE`                                                                                 | `DerivedColumnError`    | `replaceDerivedColumn` would break one or more dependent columns under the proposed new definition.                                                                                                                                                                                                                                                                                                                                         | `error.details.dependentsAffected: string[]` lists the affected columns; `error.details.reasons` maps each name to the validation message. Either fix the new expression or replace the dependent columns first.                                                                              |
| `NOT_FOUND`                                                                                               | `DerivedColumnError`    | `updateDerivedColumn` / `removeDerivedColumn` / `replaceDerivedColumn` targeted a non-existent column.                                                                                                                                                                                                                                                                                                                                      | Read `state.derivedColumns` first.                                                                                                                                                                                                                                                            |
| `VECTOR_LENGTH_MISMATCH`                                                                                  | `DerivedColumnError`    | `values.length !== state.totalRows`.                                                                                                                                                                                                                                                                                                                                                                                                        | Resize your vector to match.                                                                                                                                                                                                                                                                  |
| `DUPLICATE_NAME`                                                                                          | `DerivedColumnError`    | A derived column that a restored session, an undo or a redo brings back has a name another column has, ignoring ASCII letter case, or `__rowid__`. It is not restored: a `console.warn` carries this error.                                                                                                                                                                                                                                 | Rename the column in the source data, or add the derived column again under another name. Column names ignore ASCII letter case, as DuckDB binds them.                                                                                                                                        |
| `INVALID_STEP` / `NOT_A_CONTAINER` / `UNKNOWN_TYPE`                                                       | — (not thrown)          | A `path` for `actions.addNestedFieldColumn` that does not fit the column's DuckDB type: a step of the wrong kind (text where a list position goes, a fraction), a step into a scalar, or into a type that could not be read.                                                                                                                                                                                                                | The action resolves `{ success: false, error }`: the message, not the code. Steps: field names or positions, list positions from 1, map keys, union tags, then JSON keys and indexes from 0.                                                                                                  |
| `NO_SUCH_FIELD` / `POSITION_OUT_OF_RANGE`                                                                 | — (not thrown)          | `addNestedFieldColumn`: a struct field or union member the type does not have, or a position below 1 (below 0 in a JSON array), past a struct's last field, or past a fixed-size array's end.                                                                                                                                                                                                                                               | Check the names and sizes in `ColumnSchema.originalType`. A name matches ignoring letter case; an unnamed struct field is reached by its position.                                                                                                                                            |
| `UNSUPPORTED_MAP_KEY` / `INVALID_MAP_KEY`                                                                 | — (not thrown)          | `addNestedFieldColumn`: a step into a map whose key type holds a UNION or a VARIANT, which no literal matches, or a key that cannot be one of the map's keys, such as `1.5` for integer keys.                                                                                                                                                                                                                                               | Give a whole number for integer keys (as text past ±(2^53−1)), else the key's DuckDB text (`'2024-01-02'`). For UNION or VARIANT keys, write the expression with `addDerivedColumn`.                                                                                                          |
| `EMPTY_PATH` / `NOT_APPLICABLE`                                                                           | — (not thrown)          | `addNestedFieldColumn`: an empty path with `extract: 'value'` on a column that is not JSON or VARIANT (that is the column itself), or an `extract` the path's end does not offer, such as the `'length'` of a struct.                                                                                                                                                                                                                       | `'length'` applies to a list, an array, a map or a JSON value, `'tag'` to a union, and `'value'` to a path that names a part.                                                                                                                                                                 |
| `INVALID_COLUMN`                                                                                          | — (not thrown)          | Internal: the path builder behind `addNestedFieldColumn` got a column without a name or a type.                                                                                                                                                                                                                                                                                                                                             | File a bug: the action passes a column from `state.schema`.                                                                                                                                                                                                                                   |
| `LOAD_RESERVED_COLUMN_NAME`                                                                               | `LoadError`             | Source contains a column named `__rowid__`, which is reserved for the synthetic row id.                                                                                                                                                                                                                                                                                                                                                     | Rename the source column (e.g. to `_rowid_orig`) and reload.                                                                                                                                                                                                                                  |
| `LOAD_MEMORY_EXCEEDED`                                                                                    | `LoadError`             | A Parquet load needs more memory than the browser has left. `error.details.stage` is `'estimate'` (rejected up front; `details.check` names the limit) or `'load'` (ran out mid-load; `details.duckdbMessage` has DuckDB's message).                                                                                                                                                                                                        | Pass a `File`, `Blob`, or URL instead of an `ArrayBuffer`, or load less. See FAQ §27.                                                                                                                                                                                                         |
| `COLUMN_NOT_FOUND`                                                                                        | `QueryError`            | `actions.getColumnValues(name)`, `actions.getCellValue(rowId, name)` or `actions.revealRow(rowId, name)` was called with a name that isn't in `state.schema`, which is empty until data is loaded.                                                                                                                                                                                                                                          | Read `state.schema.get()` to validate the name first, after `loadComplete`; remember `__rowid__` is queryable even though it's hidden by default.                                                                                                                                             |
| `INVALID_PAGINATION`                                                                                      | `QueryError`            | `getColumnValues` was called with a negative or non-integer `limit` / `offset`.                                                                                                                                                                                                                                                                                                                                                             | Coerce inputs to non-negative integers before passing them in.                                                                                                                                                                                                                                |
| `INVALID_ROWID`                                                                                           | `QueryError`            | `getColumnValues({ scope: 'selected' })` found a row id in `state.selectedRows` that is not a non-negative integer; or `getCellValue(rowId, …)` or `revealRow(rowId, …)` got a `rowId` that is not one, or that no row has.                                                                                                                                                                                                                 | Audit the code that fills `state.selectedRows`. For `getCellValue`, pass the row's `__rowid__` (a number or a bigint), not its position in the sorted view; `details.rowId` echoes it.                                                                                                        |
| `NO_TABLE`                                                                                                | `QueryError`            | `getColumnValues` or `getCellValue` found no table loaded while the schema still named the column. A table from `createDataTable` never gets here: before a load its schema is empty, and `COLUMN_NOT_FOUND` comes first. `nextAnnotation`, `previousAnnotation` and `revealRow` reject with it before a load, or on a table with no UI.                                                                                                    | Await `loadComplete` first, or gate on `state.tableName.get()`.                                                                                                                                                                                                                               |
| `INVALID_MAX_CHARS`                                                                                       | `QueryError`            | Internal: a capped read of one cell's JSON text (`fetchCellJson`, which the value inspector uses) got a `maxChars` that is not a non-negative integer. No public method takes `maxChars`.                                                                                                                                                                                                                                                   | File a bug with the repro steps: the library passes fixed caps, so this should not happen.                                                                                                                                                                                                    |
| `ANNOTATION_DUPLICATE_ID`                                                                                 | `AnnotationError`       | An annotation was added or merged with an `id` that already exists in the store, a batch passed to `addMany` repeats an `id`, or a file passed to `loadJSON` does, in either mode. `details: { id, index }`; the store is left as it was.                                                                                                                                                                                                   | Omit `id` to let the library generate one (`ann_` + Crockford base32), or remove the existing annotation first.                                                                                                                                                                               |
| `ANNOTATION_INVALID_SHAPE`                                                                                | `AnnotationError`       | `add`, `addMany` or `loadJSON` rejected a malformed annotation — wrong scope, missing required field, wrong field type, a `bigint` `rowId` — or `loadJSON` a malformed file. `details.index` and `details.field` say which.                                                                                                                                                                                                                 | Validate the JSON against the [annotation file format](./api-reference.md#annotation-json-format) before loading.                                                                                                                                                                             |
| `ANNOTATION_VERSION_UNSUPPORTED`                                                                          | `AnnotationError`       | `loadJSON` was given a file whose `version` is greater than `ANNOTATION_FILE_VERSION`.                                                                                                                                                                                                                                                                                                                                                      | Either upgrade the library or downgrade / regenerate the JSON.                                                                                                                                                                                                                                |
| `ANNOTATION_NOT_FOUND` / `ANNOTATION_*_IMMUTABLE` / `ANNOTATION_TABLENAME_MISMATCH` / `ANNOTATION_FAILED` | `AnnotationError`       | Other annotation lifecycle errors — see the {@link AnnotationError} JSDoc in `src/core/errors.ts` for the full list.                                                                                                                                                                                                                                                                                                                        | Branch on `error.code` to surface the right user message.                                                                                                                                                                                                                                     |
| `NO_TABLE_LOADED`                                                                                         | `ExportError`           | Export called before data is loaded.                                                                                                                                                                                                                                                                                                                                                                                                        | Await `loadComplete` first, or gate the export UI on `state.tableName.get()`.                                                                                                                                                                                                                 |
| `CANVAS_UNAVAILABLE`                                                                                      | `ExportError`           | `HTMLCanvasElement` unavailable (e.g., headless browser without canvas).                                                                                                                                                                                                                                                                                                                                                                    | Skip the export, or use a server-side renderer.                                                                                                                                                                                                                                               |
| `CLIPBOARD_UNAVAILABLE`                                                                                   | `ExportError`           | A copy did not reach the clipboard. With an `err.cause`, the browser refused the write and gives its reason there: no permission, too long after the click or key press, too much text. Without one, the page has no clipboard: it is served over plain `http://` from a host other than localhost. The table shows or announces "Copy failed" there and works otherwise.                                                                   | Fall back to the Download button in the export dialog.                                                                                                                                                                                                                                        |
| `EXPORT_FAILED`                                                                                           | `ExportError`           | Generic export pipeline failure (default code).                                                                                                                                                                                                                                                                                                                                                                                             | Inspect `error.message` and `error.cause` for the underlying issue.                                                                                                                                                                                                                           |
| `EXPORT_DATA_CHANGED`                                                                                     | `ExportError`           | The data changed while a CSV or JSON export, or a copy, was reading it: new data was loaded, or a derived column was replaced, renamed or removed. No file is written, as it would mix old and new rows. Export again.                                                                                                                                                                                                                      |
| `SAVE_FAILED`                                                                                             | `PersistenceError`      | IndexedDB write failed (default code). With `details.record: 'annotations'`, only the annotations record failed to land: the session was saved, naming the annotations that landed before. `The serialized keys and/or value are too large`: the session record passes what the browser stores in one value (133 MB in Chromium), mostly the values of vector columns; reported once.                                                       | Surface a non-blocking message; the facade keeps running. Two in a row on the annotations record stop their saves until `clearSession()` or a reload. Too large: remove vector columns, clear the undo history.                                                                               |
| `PERSISTENCE_QUOTA_EXCEEDED`                                                                              | `PersistenceError`      | IndexedDB rejected the save with `QuotaExceededError`. With `details.record: 'annotations'`, only the annotations record did not fit: the session was saved, naming the annotations that landed before.                                                                                                                                                                                                                                     | Trigger `table.clearSession()` or downsize the dataset; further saves are skipped until the quota frees up. Over the annotations record alone, only the annotations stop saving; the last to land stay.                                                                                       |
| `DESTROYED`                                                                                               | `DestroyedError`        | Public method called after `destroy()`, or async action resolved after `destroy()` and dropped its state mutation.                                                                                                                                                                                                                                                                                                                          | Guard async callbacks with `isDestroyed()`.                                                                                                                                                                                                                                                   |
| `INVARIANT`                                                                                               | `ConfigurationError`    | Internal invariant violation.                                                                                                                                                                                                                                                                                                                                                                                                               | File a bug with the repro steps — this should not happen.                                                                                                                                                                                                                                     |
| `UNKNOWN`                                                                                                 | `DataTableError`        | Default code on the base class. In normal operation a subclass code is always set.                                                                                                                                                                                                                                                                                                                                                          | If you see this, file a bug.                                                                                                                                                                                                                                                                  |

---

## Warning events

Non-fatal issues surface on `table.on('warning', …)` instead of `error`. Those raised before `createDataTable()` resolved are replayed to the first listener, once. With no listener, a warning goes to the console:

```ts
table.on('warning', ({ code, message, details }) => {
  if (code === 'STYLESHEET_MISSING') {
    /* … */
  } else if (code === 'PERSISTENCE_UNAVAILABLE') {
    /* … */
  }
});
```

| Code                              | Source                             | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | Recommended handling                                                                                                                                                                                   |
| --------------------------------- | ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `STYLESHEET_MISSING`              | `src/DataTable.ts`                 | The library didn't find the `--dt-stylesheet-loaded` marker, meaning `@jeyabbalas/data-table/styles` wasn't imported.                                                                                                                                                                                                                                                                                                                                                                                                                                                | Add the import at application entry: `import '@jeyabbalas/data-table/styles';`.                                                                                                                        |
| `PERSISTENCE_UNAVAILABLE`         | `src/DataTable.ts`                 | IndexedDB was requested but unavailable (private browsing, disabled storage), or did not open within 5 seconds (another tab blocks it). `details.reason` says which.                                                                                                                                                                                                                                                                                                                                                                                                 | Inform the user that filters won't persist across reloads.                                                                                                                                             |
| `PERSISTENCE_VERSION_REJECTED`    | `src/persistence/SessionStore.ts`  | Stored snapshot's `version` is outside `[1, SNAPSHOT_VERSION]`; the table booted fresh. Typical cause: a downgrade from a newer library version that wrote the IDB row.                                                                                                                                                                                                                                                                                                                                                                                              | Inform the user that the prior session was reset, or trigger your own reapply path. The library handles boot-fresh automatically.                                                                      |
| `PERSISTENCE_ANNOTATIONS_DROPPED` | `src/persistence/SessionStore.ts`  | A restored session was saved with annotations that could not be brought back, nor their fallback; the rest was restored (warned whoever owns the store). `details.reason`: `'missing'` (their record is gone), `'mismatch'` (another save's: two tabs wrote at once), `'invalid'` (a malformed record or marker, a newer version's, kept until the table has annotations to write, or a file `loadJSON` refused, code in `details.errorCode`) or `'unavailable'` (the database could not be read). `details.count`: how many, when known.                            | Re-apply the annotations from your own source, or tell the user they were reset.                                                                                                                       |
| `PERSISTENCE_DATA_CHANGED`        | `src/DataTable.ts`                 | The data loaded under this `tableName` is not the data its session was saved with. What belongs to the rows of the earlier data was held back: `details.columns` names the vector columns, and the columns that read them, and `details.annotations` counts the annotations of rows and cells. The rest was restored. They stay in the store and come back with that data. `details.copyError`: why no copy could be kept, in which case the stored session is left alone and this data's is not saved.                                                              | Tell the user what is missing and why. Compute the values for the new data, if they are your app's. See [§43](#43-a-vector-column-or-the-annotations-did-not-come-back-with-persistence_data_changed). |
| `DERIVED_COLUMN_NOT_RESTORED`     | `src/DataTable.ts`                 | A reload, an undo or a redo could not rebuild a derived column. The rest was restored, without the column and its filters, sort and place, and the next save leaves it out. `details.column` is its name, `details.reason` and `details.code` say why: `EXPRESSION_INVALID` (its expression no longer binds, often as the data lost a column) or `DUPLICATE_NAME` (the data now has a column of that name). A vector column of other data is held back instead: see `PERSISTENCE_DATA_CHANGED`. One warning for each column, a column that read a lost one included. | Tell the user which column is gone. Add it again with `addDerivedColumn` once its expression or values fit the data.                                                                                   |
| `FILTERS_DROPPED`                 | `src/DataTable.ts`                 | Filters that the table cannot run were dropped, in one event: from a restored session or a loaded preset, those on a column the table lacks or of another type now, and raw SQL that names one; after a derived column was renamed, edited, replaced or removed, or taken away by an undo, a redo or a reset, raw SQL filters that no longer run. `details.filters` lists each `filter` with its `reason`, mostly DuckDB's message. The other filters stay. An undo brings back those that a change of a derived column dropped.                                     |
| `LOAD_ENCODING_GUESSED`           | `src/worker/loaders/textSource.ts` | A CSV or JSON source was not UTF-8 text, and neither a byte-order mark, `sourceOptions` nor its server said what it was in. `details.encoding` is the guess it was read as: `windows-1252`, or `utf-8` when most of its letters are that and a few are damaged, which show as `�`.                                                                                                                                                                                                                                                                                   | Look at the accented letters. If they are wrong, set `sourceOptions.csv.encoding` or `json.encoding`. See [Text in other encodings](./guides/loading-data.md#text-in-other-encodings).                 |
| `LOAD_LINES_SKIPPED`              | `src/worker/loaders/csvDialect.ts` | The first lines of a CSV do not fit the rows below them, as a title does not, and were left out. `details.lines` is how many. Blank lines and `#` comments alone bring no warning.                                                                                                                                                                                                                                                                                                                                                                                   | If a line that matters is missing, set `sourceOptions.csv.skip` to the lines to skip, `0` for none. See [Uneven CSV files](./guides/loading-data.md#uneven-csv-files).                                 |
| `LOAD_ROWS_PADDED`                | `src/worker/loaders/csvDialect.ts` | Some rows of a CSV have fewer fields than others. All rows were loaded, with `null` for the fields missing at the end. `details.rows` is how many rows were short.                                                                                                                                                                                                                                                                                                                                                                                                   | Look at the last columns. A row cut short, or a field with a comma and no quotes, is worth fixing at the source.                                                                                       |
| (console warning)                 | `src/persistence/SessionStore.ts`  | An unknown filter type was encountered while restoring a snapshot.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | Safe to ignore for old snapshots; indicates a filter schema evolved.                                                                                                                                   |
| (console warning)                 | `src/table/TableContainer.ts`      | The mount container measured `getBoundingClientRect().height === 0` at initialization, so no rows render until it has a computed height. Fires once, at construction.                                                                                                                                                                                                                                                                                                                                                                                                | Give the container a bounded height. See [Sizing the container](../README.md#sizing-the-container) and FAQ §26.                                                                                        |

---

## FAQs

### 1. "Stylesheet missing" warning in the console

Symptom: `warning` event with `code: 'STYLESHEET_MISSING'` and the table renders without colors/spacing.

Fix:

```ts
import '@jeyabbalas/data-table/styles'; // Side-effect import — do this once at app entry.
import { createDataTable } from '@jeyabbalas/data-table';
```

The library uses a `--dt-stylesheet-loaded` CSS custom property as a load sentinel. If the sentinel is missing at init time, the warning fires. See `src/core/stylesheet.ts` for the detection logic.

---

### 2. Table renders blank in Next.js / SSR framework

The library needs `window`/`document`/`Worker`. Any SSR framework will attempt to render it on the server and crash or ship empty HTML.

In Next.js and Nuxt, a table that is client-only and still blank may be missing the library's worker: the console has a `WorkerInitError`, or `Failed to construct the library's worker`. Up to 0.10.1 neither served it: upgrade to 0.10.2 or later. An app that still passes the `workerUrl` it needed then must keep the copy of the worker current, or drop both ([Next.js](./integrations/nextjs.md#an-app-set-up-for-0101-or-older), [Nuxt](./integrations/nuxt.md#an-app-set-up-for-0101-or-older)). Nuxt 3's dev server needs [a setting](./integrations/nuxt.md#nuxt-3-leave-the-library-out-of-pre-bundling).

Fix for Next.js App Router:

```tsx
'use client';
import { useEffect, useRef } from 'react';
import { createDataTable, type DataTable } from '@jeyabbalas/data-table';
import '@jeyabbalas/data-table/styles';

export default function TablePage() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let cancelled = false;
    let table: DataTable | undefined;
    (async () => {
      if (!ref.current) return;
      const t = await createDataTable({
        container: ref.current,
        source: '/data.csv',
      });
      if (cancelled) {
        await t.destroy();
        return;
      }
      table = t;
    })();
    return () => {
      cancelled = true;
      table?.destroy();
    };
  }, []);
  return <div ref={ref} style={{ height: 600 }} />;
}
```

For Pages Router, use `dynamic(() => import('./TableClient'), { ssr: false })`.

Note the `height: 600` on the mount `div` — it is load-bearing, not cosmetic. If the table mounts client-side but still shows nothing, the cause is the container's height, not SSR; see §26.

---

### 3. IndexedDB persistence failing in private browsing

Symptom: `warning` event with `code: 'PERSISTENCE_UNAVAILABLE'`, or "IndexedDB is unavailable; session persistence is disabled." in the console when nothing listens, and filters don't survive reload. The same comes, after 5 seconds of waiting, when another tab blocks the database: close it and reload.

Fix: no action required — the library already falls back to in-memory state. If you want to surface this to the user:

```ts
table.on('warning', ({ code }) => {
  if (code === 'PERSISTENCE_UNAVAILABLE') {
    showBanner('Private browsing: your filters won't be saved.');
  }
});
```

Use `table.isPersistenceActive()` to branch UI on availability. If it is `false` and there was no warning, the data was loaded without a `tableName`, the key a session is saved under: pass one, the same at every visit, to `createDataTable` or `loadData`.

---

### 4. DuckDB does not start under a CSP or offline

Symptom: `createDataTable()` or `bridge.initialize()` rejects, hangs until it times out, or the first load fails, on a page that cannot reach jsDelivr or `extensions.duckdb.org`, or that sends a strict Content Security Policy.

Two workers are involved. The library's worker is a module worker, the `assets/worker-*.js` your bundler emits. DuckDB runs in a worker of its own, which the library starts from a `blob:` URL, and which loads the bundle's `mainWorker`, then its `mainModule` (the `.wasm`), then the extensions. The error says which one failed:

| Error                                                                                                                                                        | Cause                                                                                                                                                                                                                                                                                            | Fix                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `ConfigurationError`, `OPTIONS_INVALID`, `details.option` such as `'duckdbBundles.eh.mainWorker'`                                                            | That `duckdbBundles` URL is not a URL.                                                                                                                                                                                                                                                           | Fix it. A relative URL is fine: it resolves against the page.                                                                            |
| `WorkerInitError`, `WORKER_CRASHED`: "The worker script failed to load: assets/worker-\*.js is missing …", or "Failed to construct the library's worker (…)" | The library's worker did not load: its file is missing (a 404, or HTML served in its place), or the page's `worker-src` leaves it out; or the library is served from another origin than the page, as from a CDN without a `workerFactory` ([CDN (no-build)](./integrations/cdn.md#the-worker)). | Serve it, and allow it (`worker-src 'self' blob:`), or construct it with `bridgeOptions.workerFactory`.                                  |
| `WORKER_CRASHED`: "DuckDB's worker failed to start: … importScripts …"                                                                                       | DuckDB's `mainWorker` did not load: a 404, or a `script-src` without its origin.                                                                                                                                                                                                                 | Check the URL the message names.                                                                                                         |
| `WORKER_CRASHED`: "DuckDB's worker could not start from its blob: URL"                                                                                       | `worker-src` leaves out `blob:`. On a [CDN page](./integrations/cdn.md#the-worker), whose own worker starts from a `blob:` URL too, that worker fails first, with `WORKER_CRASHED`: "The worker script failed to load".                                                                          | Add `blob:` to `worker-src`.                                                                                                             |
| `WORKER_INIT_TIMEOUT`, after `initializeTimeoutMs` (30 s by default)                                                                                         | DuckDB's `mainModule`, the `.wasm`, did not load or compile. See below.                                                                                                                                                                                                                          | Fix the cause the console names.                                                                                                         |
| `LoadError`, `LOAD_PARSE_FAILED`, on every load, a CSV's too, about an `XMLHttpRequest`                                                                      | DuckDB cannot fetch its ICU extension, which every load needs: `extensions.duckdb.org` is out of reach, or blocked by `connect-src`.                                                                                                                                                             | Mirror the extensions, and set an absolute `custom_extension_repository` before anything loads. A relative one fails with `Invalid URL`. |

The second row has a cause that no policy is part of: a build tool that moves the library away from its worker file. `vite dev` does with Vite 5, 6 and 7, and so does Nuxt 3's dev server: leave the library out of pre-bundling, in [Vite](./integrations/vite.md#vite-5-6-and-7-leave-the-library-out-of-pre-bundling) or in [Nuxt](./integrations/nuxt.md#nuxt-3-leave-the-library-out-of-pre-bundling). With the library at 0.10.1 or older, Next.js and Nuxt do in every build: upgrade.

A `.wasm` that does not load or compile times out instead of failing at once: DuckDB-WASM leaves that error unhandled, in DuckDB's worker, so nothing reports it but the timeout. DevTools' console has it, in Chromium's words (other browsers word them differently). The causes:

- a 404: `HTTP status code is not ok`;
- a `Content-Type` other than `application/wasm`: `Incorrect response MIME type. Expected 'application/wasm'.`;
- an origin that `connect-src` leaves out: `Failed to fetch`, beside the policy's report of the blocked connection, rather than a WebAssembly error;
- a `script-src` without `'wasm-unsafe-eval'`: `Compiling or instantiating WebAssembly module violates the following Content Security policy directive`.

A library worker started from a URL takes the policy sent with its own script, not the page's, and DuckDB's worker inherits that one: a policy sent only with the page reaches neither. One started from a `blob:` URL, as the `workerFactory` recipe or a CDN page's trampoline starts it, takes the page's policy instead, and passes it on to DuckDB's worker. Send the same policy with every response.

Fix: serve DuckDB-WASM's files and the extensions from your origin, and send one policy with every response, as [CSP and offline deployments](./guides/csp-and-offline.md) describes.

---

### 5. Filters don't apply right after `loadData()`

Symptom: `actions.addFilter()` appears to do nothing immediately after a load.

Cause: `loadData()` is asynchronous. Filters applied before the load finishes are queued against an empty state.

Fix:

```ts
await table.loadData('/data.csv');
table.actions.addFilter({ type: 'range', column: 'age', min: 18, max: 65 });
```

Or subscribe to `loadComplete`:

```ts
const unsub = table.on('loadComplete', () => {
  table.actions.addFilter({/* ... */});
  unsub();
});
```

---

### 6. WASM 404 in production (dev worked fine)

Cause: the app serves DuckDB-WASM itself (`bridgeOptions.duckdbBundles`), and the production build does not have the files, or has them at other URLs. A `mainWorker` that 404s rejects at once with `WORKER_CRASHED` and its URL in the message; a `mainModule` that 404s times out (`WORKER_INIT_TIMEOUT`), with `HTTP status code is not ok` in the console. See §4.

Fix: copy `duckdb-browser-eh.worker.js`, `duckdb-eh.wasm`, `duckdb-browser-mvp.worker.js` and `duckdb-mvp.wasm` from `node_modules/@duckdb/duckdb-wasm/dist/`, with `@duckdb/duckdb-wasm` pinned to exactly `1.33.1-dev57.0`, into what your build serves:

- **Vite**: `public/duckdb/`, which Vite serves at `/duckdb/`.
- **Webpack**: copy them into the output with `copy-webpack-plugin`.
- **Next.js / Nuxt**: `public/duckdb/`.

Then point `duckdbBundles` at them. Relative URLs resolve against the page. Verify in DevTools → Network that each file answers 200, the `.wasm` with `Content-Type: application/wasm`.

---

### 7. React Strict Mode double-initialization

Symptom: two tables briefly appear in dev; console shows two `ready` events.

Fix: use a cancel flag and call `destroy()` in cleanup.

```tsx
useEffect(() => {
  let cancelled = false;
  let table: DataTable | undefined;
  (async () => {
    const t = await createDataTable({ container: ref.current!, source });
    if (cancelled) {
      await t.destroy();
      return;
    }
    table = t;
  })();
  return () => {
    cancelled = true;
    table?.destroy();
  };
}, []);
```

The same pattern handles navigation-driven unmounts.

---

### 8. Memory grows across successive `loadData()` calls

Cause: most of the obvious culprits are already cleaned up by the library:

- The previous base table is dropped on `loadData` when `tableName`
  differs; same-`tableName` reload uses `CREATE OR REPLACE TABLE`, so
  the catalog never accumulates orphans across reloads.
- Derived-column VIEWs are namespaced per `tableName` and dropped by
  `DerivedColumnManager.destroy()` when the table is destroyed.
- The query cache is flushed on each load.

What's left to check when memory still climbs:

- **Consumer-created tables.** Tables you registered yourself via
  `bridge.query('CREATE TABLE foo AS …')` are not tracked by any
  `DataTable`, so they outlive every load. Drop them explicitly with
  `await bridge.dropTable('foo')`.
- **References held by your app code.** A destroyed `DataTable` still
  in a closure or array prevents the worker, snapshots, and DOM from
  being garbage-collected. Null out the reference after `destroy()`.
- **Very large dataset swaps.** Both buffers coexist briefly while the
  new load is in flight. For peak-memory-sensitive paths, prefer
  `await table.destroy(); table = await createDataTable({ … })` over
  `loadData()`.

For a clean UI slate without releasing the underlying DuckDB table,
call `await table.clearSession()` — the table stays queryable until
the next `loadData` or `destroy()`.

---

### 9. Custom visualization never appears on its column

Symptom: you called `defaultVisualizationRegistry.register(...)` but the built-in histogram still shows.

Cause: either the `isApplicable` predicate returns `false` for the column's `DataType`, or your registration's `priority` is `≤ 0` (built-ins use `0` and are evaluated first for same-priority entries in insertion order).

Fix:

```ts
const registry = new VisualizationRegistry(); // per-instance
registry.register({
  name: 'my-viz',
  isApplicable: (type) => type === 'float',
  constructor: MyViz,
  priority: 10, // beats built-ins
});
await createDataTable({ container, source, visualizationRegistry: registry });
```

Prefer a per-instance `VisualizationRegistry` over mutating `defaultVisualizationRegistry` — the latter leaks across every table on the page.

---

### 10. A hidden column is missing from an exported file

Cause: the export dialog writes the columns the grid shows, in all three formats and with its Copy button, as `Ctrl`/`Cmd`+`C` in the grid does. (Up to 0.11 it wrote the hidden columns too, so a file from one of those versions can hold them.)

Fix: tick **Include hidden columns**. The dialog offers the checkbox only while a column is hidden, and it is not ticked when the dialog opens. `__rowid__` is not one of these columns: **Include system columns** adds it.

The export helpers of `/advanced` write what you ask for. With `columns: 'all'`, the default, that includes the hidden columns. To leave them out, name the columns:

```ts
import { exportFromState } from '@jeyabbalas/data-table/advanced';

const csv = await exportFromState(table.state, table.bridge, {
  scope: 'filtered', // 'all' (the default) | 'filtered' | 'selected'
  columns: table.state.visibleColumns.get(),
});
```

`exportJSONFromState` and `exportParquetFromState` take `columns` the same way.

Hiding a column does not keep it from your users, who can show it again or tick the box. Leave such a column out of the data you load.

---

### 11. i18n override doesn't apply after creation

Cause: `messages` is consumed once at `createDataTable()` time and threaded through every component. Mutating the object later has no effect.

Fix: destroy + recreate the table when the locale changes:

```ts
async function swapLocale(locale: 'en' | 'fr') {
  await table.destroy();
  table = await createDataTable({ container, source, messages: messagesFor(locale) });
}
```

---

### 12. Two tables on the same page share filter state

Cause: you passed the same `SessionStore` **and** the underlying tables share a `tableName` (or both auto-generated to the same default). Snapshots are keyed by table name, so they clobber each other.

Fix: pass distinct `tableName` options, or don't share the store at all — let each table own its own:

```ts
const tableA = await createDataTable({ container: aEl, source: '/a.csv', tableName: 'set_a' });
const tableB = await createDataTable({ container: bEl, source: '/b.csv', tableName: 'set_b' });
```

Sharing a `WorkerBridge` for performance is fine even when each table owns its own store.

---

### 13. Undo/redo drifts when derived columns are involved

Cause: `addDerivedColumn` is `async` because it mutates DuckDB. If you push state snapshots from custom `/advanced` code without awaiting, the undo stack can desync from the on-disk VIEW.

Fix: always `await table.actions.addDerivedColumn(...)` before capturing the next snapshot. The facade does this already — the pitfall only affects direct `/advanced` consumers.

---

### 14. Keyboard navigation skips the header row

Cause: `headerHeight` is too small to fit its controls, so the header collapses and there is nothing to land on. The header row is part of the keyboard cursor's space — `ArrowUp` from body row 0 moves onto it — so a collapsed header reads as "the cursor skipped a row".

Fix: `headerHeight: 120` (the default) is usually right. If you've overridden it, keep it at **≥ 96** when visualizations are enabled. Lower values collide with the visualization canvas.

---

### 15. Dark mode doesn't apply inside portalled modals

Cause: modals portal to `document.body` so they don't inherit the `data-dt-color-scheme` attribute from `.dt-root` via the DOM tree.

Fix: the library mirrors the attribute onto the body for you when `colorScheme` is `'light' \| 'dark' \| 'auto'`. If you've replaced the portal target or wrapped the body in a shadow root, pass the root element explicitly:

```ts
import { ExportDialog } from '@jeyabbalas/data-table/advanced';

new ExportDialog(state, bridge, {
  classPrefix: 'dt',
  colorSchemeSource: document.querySelector('.dt-root')!, // mirror-from this element
});
```

For the facade path, `setColorScheme()` handles this automatically.

### 16. `LoadError` with code `LOAD_RESERVED_COLUMN_NAME`

Symptom: loading a CSV / JSON / Parquet file rejects with `error.code === 'LOAD_RESERVED_COLUMN_NAME'`.

Cause: the source contains a column literally named `__rowid__`. The loader synthesizes its own `__rowid__` (BIGINT, 0-indexed) on every source so apps have a stable row key, and refuses to silently overwrite or rename a same-named column.

The same name is rejected at derived-column-add time — `actions.addDerivedColumn({ name: '__rowid__', ... })` resolves `{ success: false, error: '...is reserved...' }` regardless of whether `__rowid__` is currently in the live schema, so the synthetic id can never be shadowed by a user-added column.

Fix: rename the source column (e.g. to `_rowid_orig`, `original_row_id`, anything that's not `__rowid__`) and reload. If the data was generated by an upstream tool, regenerate it without the conflicting column.

### 17. Annotations not visually appearing on rows or cells

Common causes and fixes:

- **Severity filter hides them.** `table.annotations.setSeverityFilter({ info: false })` (or `warning` / `error`) suppresses the matching severity in the rendering layer without removing data: the element keeps its marker class (`dt-cell--annotated`) and `data-dt-annotation-count`, without a severity class, and opens no popover. Read `table.annotations.getSeverityFilter()` to confirm; flip the flag back to `true` to surface them again.
- **`rowId` mismatch.** Annotations are keyed by the synthetic `__rowid__` (BIGINT), as a `number`. When the app derives a `rowId` from `actions.getColumnValues('__rowid__')` (which returns `BigInt64Array`), convert with `Number(rowIds[i])` before adding: a `bigint` is refused with `ANNOTATION_INVALID_SHAPE` (`details.field: 'rowId'`). A `rowId` that is negative or not an integer is stored, but no row has it, so it never renders. A row's position in the sorted view is not its `rowId` either.
- **Row filtered out.** Filtered-out rows simply aren't in the DOM, so their cell-scope annotations don't render. Clear the filter (or change it) and the tint returns. The data is unchanged.
- **No stylesheet.** Annotation classes (`dt-cell--annotated`, `dt-cell--row-annotation-error`, `dt-col-header--annotated`, etc.) need the library stylesheet. If the `STYLESHEET_MISSING` warning fires, see FAQ §1.
- **The object was changed in place.** Setting `annotation.severity = 'error'` on an object `get` or a lookup returned changes nothing the grid sees. Call `table.annotations.update(id, { severity: 'error' })`.

### 18. Column-header tooltip vanished on reload

Symptom: tooltips set via `actions.setColumnHeaderTooltip` disappear when the user reloads the page.

Cause: the embedding app likely created the table with `persistence: false`. That's the recommended pattern when the app already owns its column registry (see [example 12](../examples/12-column-header-tooltips/)) — tooltips stay ephemeral and the embedding app re-applies them on every mount.

Fix (intentional case): re-apply the tooltips at startup by iterating the catalogue:

```ts
const catalogue: Record<string, ColumnHeaderTooltipContent | string> = {/* … */};
for (const [col, content] of Object.entries(catalogue)) {
  table.actions.setColumnHeaderTooltip(col, content);
}
```

Fix (persistence wanted): omit `persistence: false`. Tooltips ride along in `SessionSnapshot.columnHeaderTooltips` and survive reloads.

### 19. After upgrading: my older session reloaded with empty annotations

Symptom: after upgrading to a release that bumped `SNAPSHOT_VERSION` to 5, an existing IndexedDB session reloads with `table.annotations.count() === 0` even though no annotations existed before because the feature is new.

Cause: pre-v5 snapshots have no `annotations` field, so the store loads empty. This is the back-compat path — no error, no warning. Older `columnHeaderTooltips` are absent for the same reason.

Fix: nothing to fix. New annotations / tooltips created from now on persist normally. To start clean, call `await table.clearSession()` before re-loading.

### 20. My custom stats panel never renders — the built-in two-line formatter still shows

Symptom: a `BaseStatsPanel` subclass is registered, the table mounts, but the column header still renders the library's default `min · med · max` (or `<n> unique`) line.

Common causes and fixes:

- **`isApplicable(type)` predicate doesn't match.** The argument is the column's `DataType` from `state.schema.get().find((c) => c.name === name)?.type` — one of `'integer' | 'float' | 'decimal' | 'string' | 'boolean' | 'uuid' | 'date' | 'timestamp' | 'time' | 'interval' | 'nested'`. A panel guarded by `(type) => type === 'number'` (no such type) silently never matches, and one guarded by `'string'` gets no list or struct column, which is `'nested'` (§36). Log the actual type from `state.schema` to confirm.
- **A higher-`priority` registration shadows yours.** Use `statsPanelRegistry.getRegisteredTypes()` to inspect the registered names, then re-register with a higher `priority`. Same-name re-register replaces the existing entry.
- **You registered on the wrong registry.** A common slip: registering on `defaultStatsPanelRegistry` (the module-scoped fallback) but constructing the table with `statsPanelRegistry: new StatsPanelRegistry()` (an empty per-instance one), or vice-versa. The per-instance registry, if passed, fully replaces the default — it does not layer on top.
- **The match is by name, not type.** Subclass `StatsPanelRegistry` and override `create(container, column, options)` to inspect `column.name`; fall back to `super.create(...)` for everything else (same pattern as `examples/08-custom-visualization`'s `StateAwareRegistry`).

### 21. Stats panel renders stale data after a fast filter change

Symptom: rapid brushing or filter toggling flashes an older stat for ~50–200 ms before the latest value renders.

Cause: a panel that issues async DuckDB queries via `options.bridge.query(…)` can have a query for filter set F1 still in flight when F2 arrives. If F1's query resolves _after_ F2's, F1's `paint()` call overwrites F2's. The library's `StatsPanelCoordinator` already stamps a `filterSequence` and short-circuits superseded `updateFilters()` invocations on the _broadcast_ side, but a panel that has its own per-call awaits still needs a local counter to drop stale results once they come back.

Fix: stamp a per-panel `fetchSeq` counter — increment at the top of every `fetch()` call, capture the value into a local, and bail before `paint()` if the local doesn't match the current counter:

```ts
private fetchSeq = 0;

private async fetch(): Promise<void> {
  if (this.isDestroyed()) return;
  const seq = ++this.fetchSeq;
  const rows = await this.options.bridge.query<{ /* ... */ }>(sql);
  if (this.isDestroyed() || seq !== this.fetchSeq) return;   // dropped
  this.paint(rows);
}
```

The canonical pattern is in [`examples/13-custom-stats-panel/main.ts`](../examples/13-custom-stats-panel/main.ts) (lines 107–143).

### 22. Stats-panel errors don't reach my `table.on('error', …)` listener

Symptom: a panel's fetch / render branch throws or rejects, but the error event never fires.

Cause: the panel didn't route the error through `options.onError`. The library's `StatsPanelCoordinator` deliberately swallows per-panel `updateFilters()` rejections so one panel's failure doesn't cascade across the other columns — surfacing the error is the panel's responsibility.

Fix: wrap each fetch / render branch in try / catch and route through `onError`:

```ts
try {
  const rows = await this.options.bridge.query(sql);
  // ...
} catch (err) {
  this.options.onError?.(
    new QueryError(err instanceof Error ? err.message : String(err), {
      code: 'QUERY_RUNTIME',
      cause: err,
    }),
    { source: 'stats-panel', column: this.column.name, phase: 'fetch' },
  );
}
```

The facade re-emits these on the `error` event with `source: 'stats-panel'` (the discriminant in the [error-event source enum](./api-reference.md#event-catalog)) so existing `table.on('error', …)` listeners catch panel failures alongside load / query / persistence ones.

### 23. I added `createSqlExtensions` but no autocomplete dropdown appears

Symptom: the host-built CodeMirror editor mounts, the SQL grammar highlights correctly, but pressing Ctrl+Space (or typing a partial identifier) shows no dropdown.

Cause: `createSqlExtensions` ships only the autocomplete _source_ (a `PostgreSQL.language.data.of({ autocomplete: ... })` extension), not the autocomplete _UI_ extension. The bundled `CodeMirrorExpressionEditor` adds the UI explicitly (`src/sql-editor/CodeMirrorExpressionEditor.ts:71-73`) and the inline comment at `src/sql-editor/extensions.ts:156-158` flags this; host-assembled editors must do the same.

Fix: add `autocompletion()` from `@codemirror/autocomplete` to your extension array:

```ts
import { createSqlExtensions } from '@jeyabbalas/data-table/advanced';
import { EditorState } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { autocompletion } from '@codemirror/autocomplete';

new EditorView({
  state: EditorState.create({
    extensions: [
      createSqlExtensions(ctx),
      autocompletion({ tooltipClass: () => 'my-app-sql-autocomplete' }),
      // ...rest of host plumbing (keymap, history, placeholder, ...)
    ],
  }),
  parent: hostEl,
});
```

`tooltipClass` scopes any CSS targeting `.cm-tooltip-autocomplete` to your instance — the dropdown portals to `document.body` so an unscoped rule would also style any other CodeMirror autocomplete on the page.

### 24. My host SQL editor's autocomplete doesn't pick up new columns after a `derivedChange`

Symptom: a host-built editor (assembled via `createSqlExtensions`) shows the original schema in autocomplete, but a derived column added later via `actions.addDerivedColumn` never appears in the dropdown.

Common causes and fixes:

- **The completion context was a snapshot, not a thunk.** `createSqlExtensions(table.actions.getCompletionContext())` captures the schema at editor-construction time. Pass `() => table.actions.getCompletionContext()` and call it on every refresh so each `Compartment.reconfigure` reads live state. (Example 14 wires this exact pattern at [`main.ts:34, 41, 101-107`](../examples/14-standalone-sql-editor/main.ts).)

- **No subscription to `derivedChange` / `loadComplete`.** Without `table.on('derivedChange', refresh)` and `table.on('loadComplete', refresh)`, schema changes never trigger a re-pull. The `loadComplete` subscription is the one most often missed — without it, the very first `loadData` resolves with the editor still bound to an empty schema.

- **The refresh dispatched a brand-new `EditorState` instead of `Compartment.reconfigure`.** Replacing the entire state works, but loses undo history, focus, selection, and scroll position. Use a `Compartment` and call `view.dispatch({ effects: compartment.reconfigure(createSqlExtensions(getContext())) })` — preserving view state survives schema swaps cleanly. (See `src/sql-editor/CodeMirrorExpressionEditor.ts:156-162` for the rationale and example 14's `refreshContext()` at [`main.ts:101-107`](../examples/14-standalone-sql-editor/main.ts) for the canonical implementation.)

The combined pattern:

```ts
const sqlCompartment = new Compartment();
const getContext = () => table.actions.getCompletionContext(); // thunk

const refresh = () => {
  view.dispatch({
    effects: sqlCompartment.reconfigure(createSqlExtensions(getContext())),
  });
};
table.on('loadComplete', refresh);
table.on('derivedChange', refresh);
```

### 25. The table is slow, the tab freezes, or scrolling stutters on a large dataset

Symptom: the tab stalls for seconds (or indefinitely) after the data loads, memory climbs, and scrolling is unusable. The same page is fine on a small dataset. Nothing is logged — there is no error and no warning for this case.

Cause: the mount container has no bounded height, so virtualization is defeated. `.dt-root` is `height: 100%`, which against an auto-height parent resolves to the content's own height; the internal scroll container `.dt-body-scroll` (`flex: 1`) then grows with it — up to the spacer height the scroller writes, `min(rowCount × rowHeight, 15,000,000)` px (`DEFAULT_MAX_VIRTUAL_HEIGHT = 15_000_000`, `src/table/VirtualScroller.ts:81`). The scroller sizes the visible range from that element's `clientHeight` (`src/table/VirtualScroller.ts:424`), so the "viewport" it measures is that whole capped spacer: the visible range becomes everything under the cap, rows are fetched block by block to fill it, and a DOM row (data or placeholder) is built for each — ~468,750 rows at the default `rowHeight: 32`, or the entire dataset if it is smaller. At 1M rows that is a 15,000,000 px tall element and ~468,750 DOM rows.

The container that looks sized but isn't is the common case: a flex or grid child without `min-height: 0` (flex items default to `min-height: auto` and refuse to shrink below their intrinsic content height), or `height: 100%` on a container whose ancestors don't resolve a height up to the viewport.

Check: compare what the scroller measures against the dataset's full height. Paste this into DevTools with the table mounted.

```js
const root = document.querySelector('.dt-root');
const mount = root.closest('.dt-table-wrapper')?.parentElement ?? root.parentElement;
const scroll = root.querySelector('.dt-body-scroll');
const body = root.querySelector('.dt-body');
console.log({
  mountHeight: mount.clientHeight, // the element you passed as `container`
  measuredViewport: scroll.clientHeight, // what VirtualScroller measures
  fullDataHeight: parseFloat(body.style.height), // min(rowCount × rowHeight, 15,000,000)
  renderedRows: body.querySelectorAll('.dt-row').length,
});
```

Healthy: `measuredViewport` is the on-screen height and stays there as the dataset grows; `renderedRows` is `Math.ceil(measuredViewport / rowHeight) + 10` (the scroller renders 5 buffer rows on each side, and `bufferRows` is not exposed through `createDataTable`). Broken: `measuredViewport` is roughly equal to `fullDataHeight` and `renderedRows` saturates at ~468,750 with the default `rowHeight: 32` — or is roughly the row count if the dataset is smaller than that.

Fix: give the container a height. Either an explicit one:

```html
<div id="my-table" style="height: 600px"></div>
```

or make it a flex/grid child that fills the leftover space, with `min-height: 0`:

```css
#my-table {
  flex: 1;
  min-height: 0; /* required — without it the item won't shrink below content height */
}
```

There is no `height`, `maxHeight`, `autoHeight`, or `fitToContainer` option to do this from JavaScript — the height comes from your CSS. See [Sizing the container](../README.md#sizing-the-container) for the full rules, including why every ancestor up to the viewport needs a resolved height.

### 26. No rows render at all — the table area is blank

Symptom: nothing is visible where the table should be. The mount element and `.dt-root` are in the DOM, but the table occupies no space and no rows exist. The console usually has:

```
[@jeyabbalas/data-table] Mount container has height 0 at initialization. No rows will render
until the container has a computed height. Typical fix: make it a flex/grid child with
`flex: 1; min-height: 0` (see examples/01-minimal) or set an explicit height.
```

Cause: the container's height is zero. `calculateVisibleRange()` returns an empty range whenever the scroll container's `clientHeight` is `0` (`src/table/VirtualScroller.ts:427-429`), so nothing is rendered. The message above is a plain `console.warn` emitted once at construction, when `container.getBoundingClientRect().height === 0` (the `TableContainer` constructor, `src/table/TableContainer.ts`) — it is not a `warning` event and has no error code, so `table.on('warning', …)` will not see it. A container that collapses to zero height _after_ mount produces the same blank body with no message at all. Once the container has a height, the rows in view render without a scroll.

This is the same root cause as §25 — an unresolved height chain — at the other extreme. Note that §2 also describes a blank table, but that one is SSR-specific and looks different: with SSR the library never mounts at all, so there is no `.dt-root` in the DOM. If `document.querySelector('.dt-root')` returns an element, it is a height problem, not an SSR problem.

Fix: as in §25 — an explicit height on the mount element, or `flex: 1; min-height: 0` on a flex/grid child, with a resolved height on every ancestor up to the viewport. See [Sizing the container](../README.md#sizing-the-container) and the flex chain in [`examples/01-minimal`](../examples/01-minimal/).

### 27. `LoadError` with code `LOAD_MEMORY_EXCEEDED`

Symptom: loading a Parquet file rejects with `error.code === 'LOAD_MEMORY_EXCEEDED'`.

Cause: DuckDB-WASM holds the whole table in WebAssembly memory, which browsers cap at 4 GiB, and DuckDB refuses to grow past its own `memory_limit` (3.1 GiB by default). Before loading, the Parquet loader estimates the table's size and the memory needed to decode the file from the file's footer and a sample of its text columns, and rejects a load that will not fit (`details.stage === 'estimate'`) instead of failing after reading most of the file. `details.check` says which limit it hit, and `error.message` gives the numbers:

- `'table'`: the table needs more than 95% of the memory DuckDB has free.
- `'peak'`: the table plus the memory to decode the file (plus the file itself, for an `ArrayBuffer`) would pass what is left of the 4 GiB.

`details.neededBytes` and `details.availableBytes` are the two numbers compared. If the estimate undershoots — text in later rows much longer than in the first few thousand, say — DuckDB runs out mid-load and the loader reports the same code with `details.stage === 'load'`, DuckDB's own message in `details.duckdbMessage` (its first line also ends `error.message`), and drops the part-built table. In both cases the table loaded before stays in DuckDB until the next successful load, or `destroy()`, drops it.

A table takes roughly 5–20 bytes per value — about 2.2 GiB for 200,000 rows × 1,000 mostly numeric columns — plus the length of its text.

Fix, in order of impact:

1. **Pass a `File`, `Blob`, or URL, not an `ArrayBuffer`.** DuckDB then reads the file from disk as it loads. An `ArrayBuffer` has to be copied into DuckDB's memory whole, next to the table, which roughly halves the size you can load. `error.message` says so when this applies.
2. **Release what is already loaded.** `details.usedBytes` is the memory other tables hold. A reload keeps the previous table until the new one is ready, so two large datasets briefly coexist; `destroy()` and recreate the table first when you are near the limit.
3. **Load less.** Load only the columns you use with `sourceOptions: { parquet: { columns: [...] } }`: the others are never read, and the check counts only these. Or drop columns or rows upstream (for example with DuckDB or Polars) before handing the file to the table.

Raising `memory_limit` does not help beyond the 4 GiB WebAssembly ceiling, and lowering it makes loads fail sooner.

### 28. A column of dates loaded as text

Symptom: a column of values like `2024-03-15` or `2024-03-15T14:30:00` has type `string` in `state.schema`, so it sorts as text and shows a value-count chart instead of a histogram.

Cause: the loader converts a text column to a date, timestamp, or time only when every value converts unchanged. One value that does not (`N/A`, `unknown`, `2024-02-30`) keeps the whole column as text, because converting it would turn that value into `null`. So does a value with more than the ISO form (`2024-03-15 (approx)`, a time in a date column, `02:30:00 PM`, more than six fractional digits), which DuckDB would convert by dropping the extra part. Blank values don't count; they become `null`. The loader also skips columns whose first 2,048 rows are blank. Dates in other forms than ISO 8601 stay text when their order of day and month is not certain: in a CSV, `03/04/2024` loads as a date only if some row, such as `03/25/2024`, rules the other order out, and in JSON it never does. Up to 0.11, a CSV load took such dates as day first, and a JSON load guessed at each value of `03-04-2024` by itself. See [Dates and times stored as text](./guides/loading-data.md#dates-and-times-stored-as-text).

Fix: for dates in another form than ISO, give it: `sourceOptions: { csv: { dateFormat: '%m/%d/%Y' } }` (`json` for JSON, `timestampFormat` for timestamps). See [Dates in other forms](./guides/loading-data.md#dates-in-other-forms). Else find the values that keep a date column as text with a raw SQL filter such as `trim(due) <> '' AND (NOT regexp_full_match(trim(due), '^\d{4}-\d{2}-\d{2}$') OR TRY_CAST(due AS DATE) IS NULL)`. Then either clean them upstream and reload, or add a derived column `TRY_CAST(due AS DATE)` and use it in place of the text column; the values that do not convert become `null` there, and DuckDB keeps the date part of the rest.

### 29. Columns are narrower after upgrading to 0.9

Symptom: every column is narrower than it was in 0.8, by 25 px at the default 16 px root font size, so text truncates sooner. Only pages without a global `box-sizing: border-box` reset see this; with a reset (Tailwind, Bootstrap and most design systems have one), nothing changed.

Cause: header and body cells are now `box-sizing: border-box`, so a column's width includes its 0.75rem side padding and its 1 px border. Before, those went on top of the width on pages without a reset, and every calculation that places columns (header against body, pinned columns, keyboard scrolling, the scroll extent) was off by that much per column. See [Theming → Sizing](./guides/theming.md#sizing).

Fix: give the columns the width you want them to occupy, for example `table.actions.setColumnWidth('name', 175)` for the old default look at a 16 px root font size. Don't set `box-sizing: content-box` on `.dt-cell`, `.dt-col-header` or `.dt-row`; that brings the misplacement back.

### 30. "Could not load the rows" over the grid, and `Error fetching rows` in the console

Symptom: under the column headers, a red box says "Could not load the rows: …" with DuckDB's reason and a Retry button, and some or all rows are missing, or some cells stay empty and busy. The table emits an `error` event with `source: 'query'`, once, and the console logs `Error fetching rows:` or `Failed to update filtered row count:`. Until 0.12 only the console said so, and the rows stayed on "Loading row 1…".

Cause: the query for the rows, or the one that counts them, failed. The reason in the box usually tells which of these it is:

- **A filter that DuckDB cannot run**: a raw SQL filter that names a column that is gone, or a filter that converts a value it cannot, such as `CAST(code AS INTEGER) > 10` over text with a few values that are not numbers. No row can be counted then, so the grid shows none, `state.filteredRows` is 0, and no `filterChange` fires.
- **A derived column whose expression fails on some rows only**, such as `CAST(code AS INTEGER)`. Adding the column checks only that the expression binds, and evaluates it on no row, so a value it fails on shows up when a block that holds it is fetched.

Fix: remove or change the filter; the box goes with it. For a derived column, hide it, find the values its expression fails on with a raw SQL filter (while the column is shown, the rows that filter selects are the very rows whose fetch fails), then write the expression so that it does not fail on them, for example with `TRY_CAST`, which gives `null` where `CAST` fails, or clean the data upstream.

Retry asks again at once, which helps once the cause is gone. The grid also tries a failed block of rows again by itself, after 250 ms, then twice as long after each failure in a row, up to every 8 s; it tries at once when the query changes: a column hidden or shown, or a scroll sideways far enough to read other columns (the columns a fetch reads move in steps of 16). A count that failed waits for Retry or for the next filter change. When the DuckDB worker itself failed (`WORKER_CRASHED`), the box has no Retry: destroy the table and create it again.

### 31. A CSV or JSON load fails with `Could not convert string "…" to 'BIGINT'`

Symptom: `loadError` with code `LOAD_PARSE_FAILED`, and a DuckDB message such as `Could not convert string "n/a" to 'BIGINT'` naming a line far into the file.

Cause: the load sets `sampleSize`, so DuckDB types each column from that many rows. When a value past them does not fit the type those rows gave, a number column with text further down, the whole load fails. Up to 0.11, this happened without the option too: DuckDB looked at the first 20,480 rows by default.

Fix: leave `sampleSize` out, or set it to `-1`, so that the types follow from every row. If the odd values stand for missing ones (`n/a`, `-`), list them, with `''` to keep empty fields missing too: `sourceOptions: { csv: { nullValues: ['', 'n/a'] } }`. The column then stays a number column. See [How a source is read](./guides/loading-data.md#how-a-source-is-read).

### 32. "too small to be a Parquet file", or "Prefetch registered for bytes outside file … file size: 0"

Symptom: after a few large loads in one page, or while DuckDB holds a lot of data, loading a Parquet file fails with `Invalid Input Error: File '__dt_source_N.parquet' too small to be a Parquet file`, or `Invalid Error: Prefetch registered for bytes outside file: __dt_source_N.parquet, … file size: 0`, and so does every load after it.

Cause: duckdb-wasm's browser runtime tells DuckDB a file's size by writing it through a signed shift of an address. Once DuckDB's memory has grown past 2 GiB, that address can be above 2 GiB, and the write is lost: DuckDB reads the file as 0 bytes.

Fix: the library corrects this in DuckDB's worker, for the `mvp` and `eh` bundles it uses by default and for self-hosted ones. A `coi` bundle's pthread workers load their own script and are not corrected, so a cross-origin-isolated page that self-hosts `coi` can still see these errors: reload the page to start DuckDB afresh, or load less into it. If the DuckDB worker's console says `[data-table] DuckDB runs without the fix for files opened past 2 GiB of memory`, the duckdb-wasm build in use could not be corrected; report it with that build's version.

### 33. A list or struct cell ends with `… +N`, or its text ends with `…`

Symptom: a cell reads `[1, 2, 3, …, 32, … +968]` or `{k1=1, … +568}`, a long value stops with `…`, or a BLOB cell ends `… +1834`.

Cause: the grid shows a bounded preview of each nested value, so a block of rows stays small whatever the values hold: the first 32 items of a list, array or map and how many more there are, at most 1,000 graphemes of text, the first 256 bytes of a BLOB (`gridValueSQL`, `src/data/valueSql.ts`). DuckDB writes a byte of a BLOB that is not printable ASCII as four characters (`\x89`), so a BLOB's text can pass 1,000 characters; the cell then shows the whole bytes that fit, 250 to 256 of them, and ends `…`, without the count. Only the cell is cut. Filters, sorting, exports and value reads use the whole value.

Fix: nothing to fix. To see the whole value, open the value inspector on the cell: `F2` on the keyboard cursor, a double click, or its inspect icon; it shows the value as a tree, and Copy JSON copies all of it ([Nested and JSON columns → The value inspector](./guides/loading-data.md#the-value-inspector)). In code, read it with `table.actions.getCellValue(rowId, column)`, which takes the row's `__rowid__`. To see one part of it in the grid, add it as a column of its own: from the column header's extract button, or in code with `table.actions.addNestedFieldColumn('point', ['x'])`, or `addNestedFieldColumn('tags', [], { extract: 'length' })` for a list's length; see [Derived columns → Nested columns](./guides/derived-columns.md#nested-columns).

### 34. Exporting an embedding column to CSV or JSON fails

Symptom: a CSV or JSON export of a table with a large nested column, such as a `FLOAT[768]` embedding, fails with `RangeError: Invalid string length` (Chrome's wording) or runs the tab out of memory, while smaller exports work.

Cause: CSV and JSON exports build the file as one string, and write each nested value as JSON text. A 768-float embedding is some 15,000 characters of JSON, and a Chrome string holds at most 2^29 − 24 characters, about 537 million, so some 36,000 such rows pass the limit.

Fix: export to **Parquet**, which writes every column natively and builds no text. Or export less: leave the nested column out of the export's columns, or export the filtered or selected rows only.

### 35. `bridge.query` returns numbers like `6.2e-322` for a list of decimals

Symptom: `table.bridge.query('SELECT prices FROM t')` on a `DECIMAL(10,2)[]` column returns `[6.2e-322, 0, 1.235e-321]` for `[1.25, 2.50, 3.75]`; a `HUGEINT` inside a struct reads as a meaningless number or `NaN`; a `DECIMAL` in a map reads as a `Uint32Array`; an `INTERVAL` reads as an `Int32Array`; or a query that selects a VARIANT column fails with `Unsupported Arrow type VARIANT`.

Cause: `bridge.query` returns values as Arrow carries them. duckdb-wasm labels a `DECIMAL` (and a `HUGEINT`, which it passes as one) inside a list, an array or a struct a `DOUBLE` without converting its data; under a MAP or a UNION it keeps the `DECIMAL`, which apache-arrow reads as a `Uint32Array` of its unscaled integer's 32-bit words (`MAP {'a': 1.25}` as `{ a: Uint32Array [125, 0, 0, 0] }`, and a key as its digits, `'125'`); apache-arrow reads an `INTERVAL` as two 32-bit integers that do not hold it; and Arrow has no VARIANT type at all. See the `WorkerBridge.query` JSDoc (`src/data/WorkerBridge.ts`).

Fix: read the column with `table.actions.getColumnValues(name)` or `getCellValue(rowId, name)`, which are exact. In your own SQL, select the value as JSON text, `CAST(to_json(prices) AS VARCHAR)`, which keeps every digit, or cast it to a type Arrow carries, `CAST(prices AS DOUBLE[])`. Select a VARIANT as `CAST(v AS JSON)`, and a type holding one (`VARIANT[]`, `STRUCT(v VARIANT)`) as `CAST(CAST(c AS VARIANT) AS JSON)`: `to_json` writes a VARIANT as a string (`to_json([42::VARIANT])` is `["42"]`), and on some types holding one fails with an INTERNAL error that invalidates the database. `JSON.parse` of that text rounds integers past 2^53, and rejects the bare `NaN` and `Infinity` DuckDB writes for non-finite doubles and the `.25` it writes for a `DECIMAL` whose digits are all after the point, such as a `DECIMAL(18,18)`.

### 36. A custom visualization or stats panel no longer shows on list or struct columns

Symptom: after upgrading to 0.9, a custom chart or stats panel registered with `isApplicable: (type) => type === 'string'` no longer appears on LIST, ARRAY, STRUCT, MAP, UNION or VARIANT columns, which show a non-null / null bar instead.

Cause: those columns now report `type: 'nested'`, not `'string'`, and the default registry gives them `NestedSummaryVisualization`. JSON columns are still `'string'`.

Fix: accept `'nested'` too, `isApplicable: (type) => type === 'string' || type === 'nested'`, or use `isNestedType` from `/advanced`, with a priority above 0 to win over the built-in summary. A nested value's text is `CAST(col AS VARCHAR)`, as the grid shows it; read `column.originalType` with `parseDuckDBType` to tell a list from a struct.

### 37. `JSON.stringify` writes a MAP value as `{}`, or throws on a BigInt

Symptom: a value from `getCellValue` or `getColumnValues` stringifies as `{}`, or `JSON.stringify` throws `Do not know how to serialize a BigInt`.

Cause: a MAP value is a JS `Map`, which keeps its keys' types and order and holds keys such as `size` and `__proto__` safely; `JSON.stringify` writes any `Map` as `{}`. A `bigint`, which `JSON.stringify` refuses, is what every `getCellValue` of a `BIGINT`…`UHUGEINT` column returns, small values too, and what a `BigInt64Array` from `getColumnValues` holds; an integer beyond ±(2^53 − 1) inside a nested value is one too. (`getColumnValues`' `unknown[]` fallback, for a column with a NULL or a value past 64 bits, holds the small values as numbers.)

Fix: convert before stringifying: `Object.fromEntries(map)` for a map with text keys, `[...map]` for its entries, and a replacer for bigints, `JSON.stringify(value, (_k, v) => (typeof v === 'bigint' ? v.toString() : v))`. To write a file, use the JSON export, which writes maps as objects and integers past 2^53 inside nested values as strings. A `BIGINT`-family column of its own is exported as numbers, rounded past 2^53: when its digits matter, take it from `getColumnValues`, or export to Parquet.

### 38. An exact filter on a nested or JSON column matches nothing, or breaks the grid

Symptom: an exact filter on a list, struct or map column, or on a JSON column, from the filter panel or with `valueType: 'text'`, matches no row, though a cell shows that value. Or one added in code without `valueType: 'text'` makes every grid query fail with `Conversion Error: Type VARCHAR with value '[red' can't be cast to the destination type VARCHAR[]`, or on a JSON column `Conversion Error: Malformed JSON`.

Cause: with `valueType: 'text'`, as the filter panel sets it on nested and JSON columns, the filter compares DuckDB's text for the whole value, and the text must match exactly: a space after each comma (`[red, green]`, not `[red,green]`), a string quoted only when it has to be (`['a, b']`), a map written `{key=value}`, a `DOUBLE` with its decimal point (`{'x': 1.0}`), a JSON document spaced as its cell shows it (`{"a": 1}` is not `{"a":1}`; JSON read from a JSON file is stored without spaces). A cell cut to `… +N` shows only the start of the text the filter compares. Without `valueType: 'text'`, DuckDB casts the filter's text to the column's type, and text that does not read as that type is an error in every query that applies the filter.

Fix: give a point, set or not-set filter on a nested or JSON column `valueType: 'text'`. Type the text exactly as the cell's hover title shows it (rows cannot be selected as text); for a cell cut to `… +N` the title is cut the same way, so match such a value with a "contains" filter, which compares the same text and ignores case. A session restore, with its undo and redo entries, and a loaded or imported preset give an exact filter on a JSON column `valueType: 'text'` when it has none, as one saved before 0.9 does not; `addFilter` leaves it to you, and a derived JSON column's restored filters stay as saved. To filter one field by its value, add it as a column, from the header's extract button or with `table.actions.addNestedFieldColumn('point', ['x'])`, and filter that column.

### 39. A derived column is refused as existing, though no column has its name

Symptom: `addDerivedColumn({ kind: 'expression', name: 'LABEL', … })`, a rename with `updateDerivedColumn`, or `addNestedFieldColumn` with a `name` resolves `{ success: false, error: 'Column name "LABEL" already exists as "label" (column names ignore letter case)' }`. In the add-column dialog or the edit panel, the name field says `A column named "label" already exists` as you type, and the button stays disabled. Or a derived column does not come back after a session restore, an undo or a redo, and the console shows `Failed to restore derived column "LABEL"` with a `DerivedColumnError` coded `DUPLICATE_NAME`.

Cause: DuckDB matches column names ignoring the case of ASCII letters, so `"LABEL"` reads a column named `label`. The derived columns' VIEW would rename the new column `LABEL_1`, and every read of `"LABEL"`, the grid's included, would return `label`'s values; before 0.9 that is what happened. Other letters are compared as they are: `é` and `É` are two names.

Fix: choose a name that differs in more than letter case, such as `label_upper`. A rename that changes only the case of a derived column's own name is allowed. A restore applies the same rule: it leaves the derived column out with its filters, sort and layout, and a base column of the same name keeps its place. Add the derived column again under another name.

### 40. A reload restored everything but the annotations, with `PERSISTENCE_ANNOTATIONS_DROPPED`

Symptom: after a reload the filters, sort and columns come back, the annotations do not, and the table emits a `warning` coded `PERSISTENCE_ANNOTATIONS_DROPPED`.

Cause: annotations are saved in a database of their own, `dt-annotations`, beside the session record in `dt-sessions`. They are written first, and the session record names the write it was saved with and the one before it, as a fallback, so a reload restores the last annotations that landed, whenever a save was cut short. The warning means neither of the two could be restored. `details.reason` says what was found instead:

- `'mismatch'`: another save's annotations, which replaced both: two tabs with the same `tableName` wrote the table's annotations at the same moment.
- `'missing'`: no annotations at all, as when another tab cleared the session.
- `'invalid'`: a record that cannot be read back (malformed, or a newer version's format), or a file `loadJSON` refused (`details.errorCode`). The record stays, and the session goes on naming it, until the table has annotations to write.
- `'unavailable'`: `dt-annotations` could not be opened.

The warning fires whoever owns the session store, a shared `persistence: { sessionStore }` included.

Fix: re-apply the annotations from your own source, as `loadJSON` or `addMany`, on this warning, or tell the user they were reset. Give each tab its own `tableName` when tabs are edited at once. See [Session persistence → Annotations in a database of their own](./guides/session-persistence.md#annotations-in-a-database-of-their-own).

### 41. `F8` (or `Alt+↓`) does nothing

Symptom: pressing `F8`, `Shift+F8`, `Alt+↓` or `Alt+↑` in the table does not move the cursor to an annotation.

Common causes and fixes:

- **No annotations to go to, or no data.** The table takes the keys only while a table is loaded, the store holds a row-scope or cell-scope annotation, and the severity filter shows at least one severity; otherwise they go to the page, and nothing is announced. Column annotations alone single out no row.
- **The severity filter hides them.** Navigation visits the severities the severity filter shows. With every severity hidden, the keys are the page's; with none of the shown ones in the rows the filters keep, the live region says "No annotations shown". Pass `severities` to `actions.nextAnnotation` to visit hidden ones.
- **It is waiting for the annotated view.** With only the annotated rows shown (`actions.showAnnotatedRows()`), `F8` right after a change to the annotations first waits for the view to refresh, some 0.4–0.7 s at a million annotated rows, and, when the change took the cursor's row out of the view, for the query that finds the gap it left, then moves.
- **`annotationNavigation: false`.** The keys are left to the page; call `actions.nextAnnotation()` and `previousAnnotation()` from your own controls.
- **Focus is elsewhere.** The keys work with focus in the table (the grid, the filter bar, the hidden-columns gutter), not in a header's controls mode (`F2`), not in column layout mode (`Shift+F2`), and not while a dialog or panel is open. A handler of your own that calls `preventDefault()` on the key before the table hears it, in the capture phase or on an element inside the table, also keeps it from the table.
- **The key never reaches the page.** On a Mac, `F8` is the media key unless `fn` is held or the keyboard is set to use F1, F2, etc. as standard function keys; use `Alt+↓` (`Option+↓`).
- **The search was overtaken.** A cursor move, a filter or sort change, or another press before a search in a large sorted view ends abandons it. A search that fails for another reason is an `error` event (`source: 'unknown'`).

---

### 42. Long ids lose digits, or a column of `F` loads as `false`

Symptom: in a CSV or JSON file, ids of 20 digits show as `8.90e+19`, and different ones look alike. Or a CSV column of `F` or `T` holds `false` or `true`, or a code such as `1e5` is the number `100000`.

Cause: DuckDB gives a column the first type that all its values convert to. An integer too long for `BIGINT` converts to `DOUBLE`, which keeps 15 to 17 digits, and `F` is a way to write `false`.

Fix: name the column's type: `sourceOptions: { csv: { types: { iccid: 'VARCHAR', sex: 'VARCHAR' } } }` (`json` for JSON). See [Setting a column's type](./guides/loading-data.md#setting-a-columns-type).

### 43. A vector column or the annotations did not come back, with `PERSISTENCE_DATA_CHANGED`

Symptom: after a reload the filters, sort and layout come back. A vector column, the columns that read it, or the annotations of rows and cells do not, and the table emits a `warning` coded `PERSISTENCE_DATA_CHANGED`. Before 0.12 they came back, on the wrong rows.

Cause: they go by row number, and the data loaded under this `tableName` has other rows than the data they were saved with: a changed value, another order, a row added above others or taken away, or a column that is gone or of another type, as other `sourceOptions` make it. Rows added at the end hold back the vector columns alone, which have no values for them.

Fix: nothing is lost. The values are in the browser's store, and come back when the table is given that data again. For the new data, add a column computed from it: `addDerivedColumn` works, as the name is free. If two different files are loaded in turn, give each its own `tableName`. If a source adds its new rows at the top, have them added at the end, and the annotations stay. See [Session persistence → When the data has changed](./guides/session-persistence.md#when-the-data-has-changed).

## Browser support quick reference

```ts
import { checkBrowserSupport } from '@jeyabbalas/data-table';
const { supported, missing } = checkBrowserSupport();
```

Source: `src/core/checkBrowserSupport.ts`.

| Probe             | Feature disabled if missing                       |
| ----------------- | ------------------------------------------------- |
| `Worker`          | Library can't run at all.                         |
| `WebAssembly`     | DuckDB can't initialize.                          |
| `IndexedDB`       | Session persistence. Library still runs.          |
| `ResizeObserver`  | Column resize + visualization responsive layout.  |
| `BigInt`          | Integer columns can't cross the worker boundary.  |
| `structuredClone` | Result sets can't be transferred from the worker. |

If you want initialization to fail fast (rather than render a half-broken table), set `strictBrowserCheck: true`. A `WorkerInitError` with `code: 'WORKER_UNSUPPORTED'` and `details.missing: string[]` is thrown from `createDataTable()`.
