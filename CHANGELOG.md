# Changelog

All notable changes to `@jeyabbalas/data-table`, newest release first.

From 0.3.0 on, each release's entries are generated from its
[changesets](https://github.com/changesets/changesets), so they do not follow
the Keep a Changelog format; the changes before 0.3.0, at the end of this
file, were written by hand. Versions follow
[Semantic Versioning](https://semver.org/). While the version is 0.x, a minor
release can carry breaking changes. Walkthroughs for breaking changes are in
[`docs/migration-guides/`](./docs/migration-guides/).

## 0.12.1

### Patch Changes

- e758255: Validate in the SQL editors no longer gets stuck or drops the keyboard focus, and the completion list writes column names as DuckDB reads them.
  
  **Fixed**
  
  - Typing while Validate runs leaves the button ready for the new text. In New Derived Column and in the edit panel of a derived column it stayed disabled until the page was reloaded.
  - Validate, Create, Update, and Copy in the export dialog keep the keyboard focus while they work, and `Escape` still closes the dialog. Focus went to the page with the press.
  - Closing New Derived Column while Validate runs throws no error, and an answer that comes late never enables Create for another or an empty expression.
  - A screen reader says what Validate found.
  - Picking `Order Total` or `order` from the completion list writes `"Order Total"` and `"order"`. It wrote them without quotes, which is a syntax error. A name that needs no quotes, such as `price`, is written as before.
  - After an opening `"`, the list offers the columns alone and writes the closing quote too.
  - The list stays closed after a number. For `price > 64` it offered `BASE64`, and `Enter` wrote that.
  - Names with letters beyond a to z, such as `größe`, complete from their first letters.
  - Fifteen descriptions of functions in the list say what DuckDB does. `even` rounds to an even number, `date_sub` counts whole parts between two dates, and `weekday` is 0 on Sunday.
  
  **Changed**
  
  - **Editors of your own with `createSqlExtensions`** get the same list. A completion option of a column that needs quotes has an `apply` with the quoted name; its `label` is the plain name, and `CompletionContext.columns` is as it was. A column whose name starts with a digit is offered after a `"`.
  - `DUCKDB_FUNCTIONS` and `DUCKDB_FUNCTION_DETAILS` no longer hold `list_agg`, which DuckDB does not have. Use `list` or `array_agg`.
  - **For tests and styles of your own:** a button of these dialogs that is pressed is `aria-disabled="true"` while it works, not `disabled`, as long as it has focus. The line beside Validate has `role="status"`.
  - **For an `editorFactory` of your own:** in the dialogs of derived columns too, `setError(null)` is called when the text changes and when a check starts. An error stayed until the next answer.
  
  See [What an entry writes](https://github.com/jeyabbalas/data-table/blob/main/docs/guides/sql-editor-primitives.md#what-an-entry-writes).

## 0.12.0

### Minor Changes

- a8b00b8: A saved session no longer puts vector columns and annotations on the wrong rows when the data has changed since it was saved.
  
  **Added**
  
  - A `warning` event coded `PERSISTENCE_DATA_CHANGED`, with `details: { tableName, columns, annotations }`: the names of the columns, and the number of annotations, that were held back. See [When the data has changed](https://github.com/jeyabbalas/data-table/blob/main/docs/guides/session-persistence.md#when-the-data-has-changed).
  - `SessionSnapshot` has two optional fields, `dataFingerprint` and `heldBack`, and `/advanced` exports their types, `DataFingerprint` and `HeldBackValues`. `SNAPSHOT_VERSION` stays 5.
  
  **Changed (breaking)**
  
  - **Vector columns, and annotations of rows and cells, no longer come back when the rows they belong to have changed.** They go by row number, so in a file sorted another way, or with other rows, each score and each note stood on another row, without a sign. Now they are held back, with the columns that read them, and the warning says so. The filters, sort, layout, expression columns and annotations of columns come back as before.
    - Nothing is deleted. The browser keeps the earlier session, and the values come back when the table is given that data again. `clearSession()` deletes them.
    - New columns leave everything in place. Rows added at the end leave the annotations in place, and hold back the vector columns, which have no values for them.
    - **An app that loads changing data under one `tableName` gets the warning at the first load of each change**, if the session has such values.
  - A vector column that has another number of values than the data has rows is reported with this warning, and kept. It came as `DERIVED_COLUMN_NOT_RESTORED`, and the next save dropped it for good.
  - A session store of your own is also asked to save, load and delete a session under a second `tableName`, which starts with `__dt_held_back_`.
  
  **Fixed**
  
  - An app that adds its vector column at every start can do so after the data has changed. It got `Column name "score" already exists`, and the restored values of the earlier data stayed.
  - A column that the data gained since the session was saved no longer disappears for good when the user undoes a step from before. It is listed with the hidden columns there, and can be shown again.
  
  **Migration**
  
  - Handle the warning if your table has vector columns or annotations: tell the user, or compute them again. If your app adds its column at every start, see [A vector column your app adds at every start](https://github.com/jeyabbalas/data-table/blob/main/docs/guides/session-persistence.md#a-vector-column-your-app-adds-at-every-start).
  - Sessions saved before this version are restored as before, once. They are compared from the next save on. See [Migration: v0.11 → v0.12](https://github.com/jeyabbalas/data-table/blob/main/docs/migration-guides/from-0.11-to-0.12.md#7-vector-columns-and-annotations-wait-for-their-rows).
- 5c2a3b2: CSV and JSON files of any length and encoding load with all their rows and letters, and a download that stalls no longer blocks the table.
  
  **Added**
  
  - `signal`, an `AbortSignal`, in the options of `loadData()` and of `createDataTable()`, aborts a load: it rejects with a `LoadError` whose new code is `LOAD_ABORTED`, and the table is left empty. See [Cancel a load](https://github.com/jeyabbalas/data-table/blob/main/docs/guides/loading-data.md#cancel-a-load).
  - `sourceOptions.csv.encoding` and `sourceOptions.json.encoding` name the encoding of a file, such as `'shift_jis'`.
  - A `warning` event with the code `LOAD_ENCODING_GUESSED`, when a CSV or JSON file is not UTF-8 and nothing says what it is in. Let the user check the text then.
  
  **Changed**
  
  - A CSV or JSON file that is not UTF-8 is converted: by its byte-order mark, the `encoding` you give, or the charset its server names, else as Windows-1252, which Excel for Windows writes. See [Text in other encodings](https://github.com/jeyabbalas/data-table/blob/main/docs/guides/loading-data.md#text-in-other-encodings).
  - A newer `loadData()`, `clearSession()` or `destroy()` stops a download still under way. The promise of the load it replaces resolves without an event, as before, but sooner. With a mock of `fetch` in your tests, expect a second argument, `{ signal }`.
  - A download that fails for want of a connection or for CORS rejects with the code `FETCH_FAILED`, as documented. It was `PARSE_FAILED`: change a check for that.
  - A gzip or zip file loaded as CSV or JSON, `.xlsx` included, rejects with `LOAD_FORMAT_UNSUPPORTED` and a message that says what it is.
  - Files named `.ndjson` and `.jsonl` load as JSON, and `.pq` files as Parquet, without `sourceFormat`. They loaded as CSV.
  - JSON text that starts with `{` is read as one object per line, so a file with a single object on one line loads.
  - If you self-host the worker script (`bridgeOptions.workerUrl` or `workerFactory`), copy the new worker file when you upgrade: it does the converting.
  
  **Fixed**
  
  - A CSV or JSON file past the longest string a browser can make, 512 MiB in Chrome, loads with all its rows. It loaded as an empty table, without an error. Smaller files load a little faster.
  - Accented letters in a Windows-1252 file no longer turn into `�`, and a UTF-16 file loads.
  - A download that stalls no longer blocks every later `loadData()` and `clearSession()`, and every one of them settles after `destroy()`.
  - Pasted text of several lines is loaded even when it starts like a URL or a path. A list of links was sent, whole, as a request to the first link's server.
  - A JSON or Parquet file whose first column name starts with a hidden byte-order mark shows its rows, and a CSV `Blob` or `ArrayBuffer` that starts with one no longer has a quoted first name split in two. The mark is taken off the name in DuckDB too: SQL of yours that writes it has to leave it out.
- 5d28ffc: Exported files hold what the table shows, in a form other tools can read: negative numbers are numbers, and hidden columns stay out.
  
  **Added**
  
  - The export dialog has a checkbox, "Include hidden columns", while a column is hidden. It is not ticked when the dialog opens. Its label is `messages.export.includeHiddenColumnsLabel`.
  - A download or a copy of the export dialog that fails is an `error` event with `source: 'export'`, besides the message in the dialog.
  
  **Changed (breaking)**
  
  - **Numbers in a CSV have no apostrophe in front.** `-16.5` was written as `'-16.5`, to keep spreadsheets from running it as a formula, and every reader took the column for text, this library's own loader included. The same goes for copied rows: `Ctrl`/`Cmd` + `C`, the dialog's Copy button and `copyRowsToClipboard`. The `nullValue` you choose is written as it is too, `-` and not `'-`.
    - Text that starts with `=`, `+`, `-` or `@` keeps the apostrophe, and so do values written as text, such as the interval `'-5 days`, and `'-Infinity`.
  - **The export dialog leaves hidden columns out** of its files and copies, unless the user ticks the new box. A user who hid a column with personal data could not see that the file held it.
    - `exportFromState`, `exportJSONFromState` and `exportParquetFromState` write hidden columns as before, with `columns: 'all'`. Pass `columns: table.state.visibleColumns.get()` to leave them out.
  - **`INTERVAL` and `TIME WITH TIME ZONE` columns are text in a Parquet file**: `-1 day`, `12:34:56+05:30`. One negative interval made the whole export fail, and the times lost their offset. A cast reads them back. Inside a list, struct or map they are written as before.
  - **An export stops when the data changes while it runs**, with an `ExportError` coded `EXPORT_DATA_CHANGED`. A load, or a derived column replaced, renamed or removed, during a CSV or JSON export or a copy put old and new rows in one file. Export again. The dialog says so (`messages.export.dataChanged`).
  
  **Fixed**
  
  - Cancel in the export dialog no longer shows "Operation aborted" as an error.
  - A double click on Download starts the download. The second click cancelled it. The button takes no other click for half a second after one.
  
  **Migration**
  
  - If a script of yours removes the apostrophe from exported numbers, or reads an interval from an exported Parquet file, see [Migration: v0.11 → v0.12](https://github.com/jeyabbalas/data-table/blob/main/docs/migration-guides/from-0.11-to-0.12.md#8-exported-files-hold-what-the-table-shows).
  - If you translate the table, add the two new messages.
- e9e308f: When a query fails, the grid says why and your app gets an `error` event, and filters that can no longer run are dropped.
  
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
- 4f4dd9b: Tables with vector columns or many columns make the user wait much less, and a vector column of integers refuses fractions.
  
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
- b05ae3a: A click on a bar of a header chart keeps exactly the rows that the bar shows, and the bars show no peaks and hide no gaps that the data does not have.
  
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
- 0663a63: CSV and JSON files load with the values they hold: no guessed dates, no rounded numbers, no missing rows.
  
  **Added**
  
  - `types` in `sourceOptions.csv` and `sourceOptions.json` sets the DuckDB type of a column: `{ iccid: 'VARCHAR', sex: 'VARCHAR' }` keeps ids of 20 digits, and a column of `F`, which load as `DOUBLE` and as `false` by themselves. See [Setting a column's type](https://github.com/jeyabbalas/data-table/blob/main/docs/guides/loading-data.md#setting-a-columns-type).
  - `dateFormat` and `timestampFormat`, in the same two places, say what form the dates of a file have, such as `'%m/%d/%Y'`. See [Dates in other forms](https://github.com/jeyabbalas/data-table/blob/main/docs/guides/loading-data.md#dates-in-other-forms).
  - Two `warning` events: `LOAD_ROWS_PADDED`, when rows of a CSV were shorter than the others and got `null` for the fields they lack, and `LOAD_LINES_SKIPPED`, when lines above the table, such as a title, were left out.
  
  **Changed (breaking)**
  
  - A column of dates such as `03/04/2024` loads as text, unless a row of the CSV, such as `03/25/2024`, makes the order of day and month certain. In JSON, such dates are always text. They loaded as dates in an order that DuckDB guessed, often the wrong one. ISO dates load as before.
  - The type of a CSV or JSON column follows from every row, not from the first 20,480. In a longer file, a column of whole numbers with `0.4` further down is now `DOUBLE`; the `0.4` loaded as `0`. One with `n/a` further down is text in a CSV and `JSON` in JSON, and a JSON key that first comes there gets its column; both failed the load. Large files take longer: a CSV of 72 MiB took 1.1 s where it took 0.3 s. `sampleSize: 20_480` brings the old way and its speed back.
  - A CSV whose rows differ in length keeps them all, and columns that its header does not name are `column2`, `column3`, …. Rows were dropped without a sign, or the file loaded as one column of text. A row longer than all of the first 2,000 or so still fails the load.
  - `sourceOptions.csv.skip: 0` skips no lines. It was ignored, and title lines were left out all the same: remove it to have them detected.
  - A CSV timestamp column is `TIMESTAMP WITH TIME ZONE` wherever its first offset, such as `+05:30`, stands. One after the first 2,000 or so rows was dropped, which changed the time.
  
  **Fixed**
  
  - A CSV that mixes Windows and Unix line ends loads. It was refused.
  - A JSON file with a column of dates in which a timestamp comes after 20,480 objects loads, with that column as text. It failed.
  
  **Migration**
  
  - If your files hold dates in a local form, set `dateFormat`, and `timestampFormat` for dates with a time. Without them, a saved session's filter on such a column may match no row, and a derived column made from it is left out with a `DERIVED_COLUMN_NOT_RESTORED` warning.
  - If you self-host the worker script (`bridgeOptions.workerUrl` or `workerFactory`), copy the new worker file when you upgrade.
  - See [Migration: v0.11 → v0.12](https://github.com/jeyabbalas/data-table/blob/main/docs/migration-guides/from-0.11-to-0.12.md).

### Patch Changes

- a3ae985: Selecting other bars on a header histogram gives the range the user picked, and a click inside a range typed by hand leaves it as it was typed.
  
  These are the charts of numbers, dates, times and intervals. The chart of categories is as it was.
  
  **Fixed**
  
  - A click inside the selection changes nothing. It gave the filter the bounds of the bars, so a range typed as 25 to 37 became 18 to 44, and "is not null" became a range.
  - A click on another bar moves the selection there. With a filter on another column it often only cleared the selection: with every tap, and with a mouse whenever the query took longer than the click.
  - A drag over other bars while some are selected selects the bars dragged over. It selected the one it ended on.
  - A selection that is being slid stays under the pointer when new counts arrive. It jumped back to where it was, and the slide was lost.
  - A range from the filter panel or from `addFilter` lights every bar that holds values it keeps. "Between 1 and 3" on a column of ratings lit the 2 alone, and counted its rows alone.
  - A time without a zone in a range on a `TIMESTAMP` column is read as UTC when the chart places it, as DuckDB reads it. The bars lit were hours off. The rows kept were right.
  - A set such as 1 and 5, with a bar for 2 between them, draws no brush. It drew one from 1 to 5 and counted all rows under it.
  - After a double click that is let go outside the chart, the next click works.
  
  **Changed**
  
  - **Moving a selection is one change.** `filterChange` fires once where it fired twice, first without the column's filter and then with the new one. One undo brings the old selection back, where it took two.
  - **The filter changes when the button is let go,** not when it is pressed. A press becomes a drag once the pointer has moved 3 pixels. A test that sends only a `mousedown` to clear a selection has to send `mouseup` and `click` too.
  - A click on a part of the chart without a bar clears the selection, as before, and so does one on a bar that other filters left without rows.
  - For a visualization host of your own: a brush that replaces another calls `onBrushCommit` without an `onBrushClear` before it.
  
  See [Clicks and drags](https://github.com/jeyabbalas/data-table/blob/main/docs/guides/visualizations.md#reading-the-column-stats).

## 0.11.0

### Highlights

- **Preset files no longer run SQL.** An import refuses a filter preset that holds a raw SQL filter, which could read the whole table and send it to another server. The Presets panel says what it refused, the other presets of the file are imported, and presets already saved keep loading. An app that trusts its files passes `allowRawSQL`.
- **Types under `node16` and `nodenext`.** Every type of the library was `any` there. `tsc` now sees the real ones.
- **The page keeps its own colors.** The stylesheet sets `color-scheme` on the table and what it opens, no longer on the page. The filled buttons keep their color next to Tailwind and other resets.
- **Regex filters that do what DuckDB does.** A pattern such as `^(a+)+$` no longer freezes the page, `(?i)smith` works, and a pattern that DuckDB cannot read is refused with its reason.
- **Upgrading:** most apps have nothing to change. Read the [migration guide](./docs/migration-guides/from-0.10-to-0.11.md) if your users import presets with SQL expressions, if you compile under `node16` or `nodenext`, if your page has a dark mode and declares no `color-scheme`, or if you recolor one of the table's filled buttons.

### Minor Changes

- 346eb64: Presets from a file or a link can no longer run SQL in your users' browsers unless you allow it, and TypeScript's nodenext apps get the library's types.

  **Changed (breaking)**

  - `importFromJSON` and the Import button of the Presets panel refuse a filter preset that holds a raw SQL filter, the kind the Expression button makes. DuckDB can open a web address from inside a query, so a preset file or a `?preset=` link could read the whole table and send it elsewhere. The other presets of the file are imported, and the panel says what it refused. Presets that are already saved keep loading.
  - Under TypeScript's `node16` and `nodenext` resolution, every type of the library was `any`. Its types now arrive there, so `tsc` can report mistakes it had let through. Nothing changes under `bundler`, or at runtime.
  - The stylesheet no longer sets `color-scheme` on your page, only on the table, its dialogs, panels and popovers. On a dark system it had turned the page around the table dark, scrollbars and text included. If your page has a dark mode and declares no `color-scheme`, declare one.
  - To recolor one of the Apply, Save, Create and Download buttons, write the element too, as in `button.dt-export-btn`. Themes that set `--dt-primary` are not affected.

  **Migration**

  - [Raw SQL in imported presets](https://github.com/jeyabbalas/data-table/blob/main/docs/migration-guides/from-0.10-to-0.11.md#1-an-import-refuses-presets-that-hold-raw-sql): pass `{ allowRawSQL: true }` to `importFromJSON`, or `presets: { allowRawSQL: true }` for the Import button. Whoever writes such a file can then run code in your users' browsers, so do it only where your own users or your own server wrote every file.
  - [`node16` and `nodenext`](https://github.com/jeyabbalas/data-table/blob/main/docs/migration-guides/from-0.10-to-0.11.md#2-node16-and-nodenext-builds-get-the-librarys-types): run `tsc --noEmit`, and correct the calls it reports.
  - [`color-scheme`](https://github.com/jeyabbalas/data-table/blob/main/docs/migration-guides/from-0.10-to-0.11.md#3-the-page-keeps-its-own-color-scheme): add `:root { color-scheme: light dark; }` to a page that follows the system.
  - [The filled buttons](https://github.com/jeyabbalas/data-table/blob/main/docs/migration-guides/from-0.10-to-0.11.md#4-recoloring-one-filled-button-takes-button): write `button.dt-export-btn` in place of `.dt-export-btn`.

  **Added**

  - `allowRawSQL`, in the options of `importFromJSON` and in `presets`, and `rawSQLRefused` in the result of an import: how many presets it refused for their SQL.
  - The Presets panel says which presets hold an SQL expression, and the title of an expression filter's chip shows its SQL, whatever its label says.
  - `--dt-color-scheme`, the `color-scheme` of the table's own elements. It changes with the colors.
  - `SECURITY.md` says how to report a vulnerability.

  **Changed**

  - Apply on a regex filter waits for DuckDB to read the pattern, and shows DuckDB's reason when it refuses one. A test of yours that applies a regex and looks at once has to wait for the filter.
  - Category charts underline nothing for a regex filter. For contains, starts with and ends with they ignore case, as the filter does.
  - `Strings` has three more keys, `presets.importRawSQLRefused`, `presets.duplicateName` and `presets.holdsRawSQL`. A `messages` option without them shows them in English.

  **Fixed**

  - A regex such as `^(a+)+$` no longer freezes the page: only DuckDB runs it, in its worker.
  - The filter panel takes the regexes DuckDB takes, `(?i)smith` among them, and refuses those it cannot read. It checked them by JavaScript's rules, and some it let through failed every query of the table.
  - Saving a preset under a name another one has says so, in the panel. It did nothing, and threw an uncaught error.
  - When you type Japanese or Chinese, the `Enter` that accepts a word no longer saves the preset or applies the filter. In Safari, the extract panel and the value inspector took it too.
  - The direction of a sort in a saved session or a preset no longer reaches DuckDB as it was stored: any text there ran as SQL. A sort whose direction is neither `'asc'` nor `'desc'` is left out.
  - Apply, Save, Create and Download keep their fill in an app that loads Tailwind up to 3.4.1, or another reset of `[type='button']`, after the library's stylesheet. They were white on white.

## 0.10.2

### Highlights

- **Starts in more apps.** The table runs in Next.js and Nuxt without a copy of its worker, in apps built with Vite 5 and 6 with every button working, and on plain `http://` pages. Rollup, esbuild and Bun have a guide, and a worker script whose name does not change.
- **Filters and headers that agree with the rows.** Long ids and decimals keep every digit, a click on a bar keeps the rows of that bar, the filter panel shows the filter in force, and a header's numbers are those of the filtered rows.
- **Nothing lost on the way.** Derived columns, filters, presets and the last change survive a reload, an undo and loads that overlap, and saved sessions no longer grow from visit to visit.
- **Faster and lighter with large tables.** 5 million rows of 24 columns load in 6.2 seconds instead of 9.1, taking the last filter off is immediate, and Parquet exports that ran out of memory finish.
- **Safari, Firefox and the page around the table.** Copying works in Safari, `Tab` stays in the table's dialogs there, and the table works inside a page's own dialogs and shadow roots.
- **Upgrading:** most apps have nothing to change. Read the **Changed** parts below if you load tables without a `tableName` (their sessions are no longer saved), read filter values in code (a long number can now be text), change a loaded table with SQL of your own, call `copyToClipboard` or `copyRowsToClipboard`, look for the table's dialogs as children of `<body>`, or style the table's text from an element around it.

### Patch Changes

- 1fc10eb: Copying the selected rows works in Safari and takes the rows, a table with a pinned column scrolls up as far as asked, and a table opens on http pages.

  **Fixed**

  - `Ctrl`/`Cmd`+`C` and the export dialog's Copy button work in Safari up to 26.4. The key left the old content on the clipboard and said nothing, and the dialog showed the browser's error. A copy that takes DuckDB longer than about five seconds now works in Firefox and newer Safaris too.
  - `Ctrl`/`Cmd`+`C` copies the selected rows when text was selected elsewhere before: in a paragraph or a search box of the page, or in a column's header. That text, or an empty line, was copied instead. In Safari, a click that slipped by two pixels selected text in the cell, and that was copied.
  - With a pinned column, the arrow keys, the mouse wheel and the scrollbar move the table up as far as they should in Chrome and Edge. The table scrolled back down by a row at a time, so the cursor left the view and the wheel fell short, or did not move the table at all. Tables of about 16 million rows and more did so without a pinned column.
  - `createDataTable` works on pages served over plain `http://`, as on an intranet. It failed there with `crypto.randomUUID is not a function`. Copying still needs HTTPS or `localhost`, as browsers give other pages no clipboard.
  - When `Ctrl`/`Cmd`+`C` cannot copy, a screen reader hears "Copy failed". The export dialog says so on a page without a clipboard, where it showed a `TypeError`. Both use your `messages.export.copyFailedFallback`.

  **Changed**

  - `copyToClipboard` and `copyRowsToClipboard` (from `/advanced`) reject with the documented `ExportError` coded `CLIPBOARD_UNAVAILABLE` when the browser refuses. Its message is the browser's, and the browser's error is its `cause`. If your code tests `err.name === 'NotAllowedError'`, test `err.code`, or `err.cause`.
  - `copyRowsToClipboard` starts its write before it reads the rows, with `navigator.clipboard.write`, where the browser has `ClipboardItem`. Call it in the click itself, before any `await`. A test that replaces `navigator.clipboard.writeText` has to replace `write` too. Of two copies made in quick succession, the last one is on the clipboard, also when the first takes longer.
  - A click on a row drops the text selected on the page, as a click on ordinary text does. `Ctrl`/`Cmd`+`C` still leaves text selected inside the table to the browser.
  - In Safari, text in the cells can no longer be selected by dragging, as in the other browsers. If your styles allow it with `user-select: text`, add `-webkit-user-select: text`.
- 685cfb6: Large tables load and filter faster, and taking the filters off is immediate.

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
- f216439: Filters keep the rows you asked for, and the filter panel and chips show the filter in force.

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
- 59f47f3: The charts and numbers in the column headers agree with the rows, and a click on a chart filters on what you clicked.

  **Fixed**

  - Under a filter, a header's `min` and `max`, and the range of a date, time or interval column, are those of the rows that pass. They stayed those of the whole table, beside the median of the filtered rows. A custom stats panel gets them in `update(stats)` too.
  - The "Other" segment of a category chart is filled by the share of its rows that pass the filters. 10% could look like 17%, and 50% like 89%. A category named "Other" has its own width and fill, not those of the group.
  - A header says "all values: …", "100% true", "0% true" or "(100%)" only when that is exact. One `false` among 1,000 rows reads "99% true". Timestamps within one day read "2024-05-01 08:00:00 – 17:26:06", where the header said "all values: 2024-05-01", and times within one second show their fractions.
  - `Ctrl`/`Cmd`-click on a category adds it to the column's filter, or takes it off, and keeps the rest of that filter. It dropped a value too rare to have a segment, filtered on another value after the column was resized, and on the only selected segment left the filter on.
  - A column of few but long texts no longer freezes the page. With four texts of 5,000 characters it stopped for about 0.4 seconds as it loaded, and again as the pointer moved over the chart; with texts of 20,000, loading could take minutes.
  - Pressing `End` and then `Home` on a slow computer no longer leaves the headers in view without their charts.
  - Rare categories are grouped under "Other" also when the rarest is an empty string.
  - With `visualizations: false`, editing a derived column that a filter reads counts the rows again. The grid could end after 5 rows where 500 passed, or show rows that never loaded.

  **Changed**

  - With `visualizations: false`, the headers show "892 / 1,234 rows" while a filter is active, and "0 rows" for an empty table, as they do with charts. They always showed the count of the whole table, and nothing for an empty one.
  - With `visualizations: false`, the custom stats panels of a `statsPanelRegistry` are built, as the guide says. They were ignored. With no chart to give them numbers, they get `update(null)`, so a panel that needs numbers has to query them. Leave the option out to keep the headers as they were.
  - `Ctrl`/`Cmd`-click on a category while a text pattern filters the column is a plain click: it replaces the pattern.
- 1865c8a: The table starts in Next.js and Nuxt apps, and every button works in apps built with Vite 5 and 6.

  **Fixed**

  - The table starts in Next.js 14, 15 and 16 and in Nuxt 3 and 4. The app built, and then showed a blank page or no table, because the page asked for the library's worker at a wrong address. An app that copies the worker to `public/` and passes `bridgeOptions.workerUrl`, as the guides told you to, keeps working. You can take both out: see [Next.js](https://github.com/jeyabbalas/data-table/blob/main/docs/integrations/nextjs.md#an-app-set-up-for-0101-or-older) and [Nuxt](https://github.com/jeyabbalas/data-table/blob/main/docs/integrations/nuxt.md#an-app-set-up-for-0101-or-older). The dev server of Nuxt 3 needs one setting, which the Nuxt guide shows.
  - In apps built with Vite 5 or 6, the Expression and Presets buttons, the "+" that adds a column and the edit button of a derived column open their dialogs. They did nothing.
  - These four dialogs no longer open late over another one, when you click something else while the first is still loading. The last click wins. A second click on Presets during that time no longer cancels the first.

  **Added**

  - `@jeyabbalas/data-table/worker`, the script of the library's worker under a name that does not change. Rollup, esbuild and Bun leave the worker out of your build, and the table does not start until you add it. The [new guide](https://github.com/jeyabbalas/data-table/blob/main/docs/integrations/rollup-esbuild-bun.md) shows two ways.

  **Changed**

  - When the code of one of these four dialogs cannot be downloaded, the table says so to screen readers and emits an `error` event with the code `CHUNK_LOAD_FAILED`, as the value inspector does. `error.details.panel` is `sqlFilterModal`, `presetPanel`, `derivedModal` or `derivedEditPanel`. It was an unhandled rejection.
  - The published stylesheet has no comments and no spare whitespace: 9.0 kB compressed instead of 23.6. Its rules, its order and the values of the `--dt-*` variables are the same.
- abb0b2c: Large tables export, copy and scroll without running out of memory or losing your place.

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
- d25b34c: A reload, an overlapping load or a closed page no longer loses a table, a preset or the last change, and saved sessions stop growing from visit to visit.

  **Fixed**

  - Loads that overlap no longer delete the table they have just made. With `loadData` called three times in a row on two table names, the grid could end empty, with every query failing. It also happened when a load was refused for its source options while another ran, and when two names differed only in letter case, as `Orders` and `orders`, which are one table to DuckDB.
  - A saved session with a vector column holds its values once. Each visit that changed something added a copy of them, up to 50, so a table with a million rows stopped saving at about the tenth visit. Sessions that already grew shrink at the next save.
  - The last change before a reload, or before a link is followed, is saved. A change made less than half a second before could be lost, with a large session at nearly every reload.
  - A filter preset with an open end, such as `price > 50`, keeps it when it is exported and imported. The imported filter matched no row. Files exported before are read correctly too, and the format of the file stays the same.
  - `exportToJSON()` of a `FilterPresetManager` no longer throws when a filter holds a `bigint`: its digits are written as text.
  - With a `FilterPresetManager` that you pass in, a restored table adds its saved presets to the list instead of replacing it. A table with an older copy removed the newer presets for every table, and for good.

  **Changed**

  - Of two versions of a preset in such a manager, or of two presets with the same name, the one updated last stays. So a preset your app saves under a fixed name at each start, before it creates the table, now wins over the saved one of that name. A preset deleted while one of the tables is not on the page can come back with that table on a later visit.
  - No session is saved for a table loaded without a `tableName`, and `isPersistenceActive()` returns `false` while its data is shown. Such a session was saved at every visit under a new name, such as `table_1_1767052800000`, so it never came back. The ones already stored are deleted, with their annotations, the first time a page opens a `SessionStore`; `SessionStore.list()` no longer returns them. To have filters, sort and layout come back after a reload, pass a `tableName`. A session store of your own is still given these sessions.
  - A session too large for the browser to store (133 MB in Chromium) is reported once as `SAVE_FAILED`, not at every change. It is saved again once the derived columns change or the undo history is cleared.
  - `importFromJSON` skips a filter with a date that does not exist, such as `2024-13-45`, and says so in `errors`. Such a filter matched nothing, and kept the session from being saved.
- 44bf706: The table works inside a page's dialogs and shadow roots, its dialogs keep the keyboard in Safari, and the page's text styles stop at the table.

  **Fixed**

  - In a dialog of your page (`role="dialog"`) the grid takes its keys: the arrows, `Enter`, `F2`, undo and copy did nothing there.
  - In a `<dialog>` opened with `showModal()`, the derived-column editor, the SQL filter editor, the export dialog and the tooltips open over your dialog and can be used. They opened under it. An `Escape` that closes one of the table's panels leaves your dialog open.
  - In a shadow root, the buttons of the filter, preset, extract and edit panels work with the mouse. The panels closed instead. `Enter` on a button in a header or a chip presses it, and focus stays in the row when a chip is removed.
  - Picking a completion with the mouse no longer closes the derived-column edit panel, on any page.
  - In Safari, `Tab` stays in the table's dialogs and reaches their buttons. It left for the page after a few presses, and `Escape` then no longer closed the dialog. In every browser, `Shift`+`Tab` after a click on a dialog's title stays in it too.
  - One `Escape` clears one chart's filter. With several tables on a page it cleared one in each. With focus in a table it is that table's, and otherwise the most recent on the page. The table leaves alone an `Escape` that your page has used with `preventDefault()`, or that is meant for a dialog the table is not in.
  - In a table with a forced `colorScheme`, the tints and the hover colors of annotated cells follow it. In dark mode under a light system, or the reverse, the text of a hovered annotated cell could hardly be read.
  - A page that centers its text, as the starter templates of Vite do, no longer centers the table's. The page's `text-transform`, `letter-spacing`, `word-spacing`, `white-space` and `font-style` stop at the table too.
  - In Safari, the rows of filter and hidden-column chips stay where they were scrolled to when a chip is added or removed. In Firefox, they are no tab stops of their own any more, so a table has five, as in the other browsers.

  **Changed**

  - Without a `portalTarget`, a table in a modal `<dialog>` puts its dialogs and tooltips into that dialog, and no longer into `<body>`. If a stylesheet or a test of yours looks for them as children of `<body>`, look in the dialog. Other tables are as before.
  - In a dialog of your page, the grid uses the `Escape` that takes its cursor away. The next one closes your dialog.
  - If your page aligned, spaced or slanted the table's text on purpose from an element around it, set that on the table, in a stylesheet that loads after the library's: `.dt-root { text-align: center; }`.
  - If your styles set a mixed token, such as `--dt-primary-alpha-20` or `--dt-annotation-error-bg-hover`, only on `:root`, a table with a forced `colorScheme` now mixes its own there. Set the token on `[data-dt-color-scheme]` as well.
  - `new InteractionManager(root)` (from `/advanced`) takes the element that holds your table, and answers only the `Escape`s meant for that table. Without it, a manager answers each `Escape` that no table with focus takes.
- 39c9f78: An undo, a redo, a reload or an edit no longer loses a derived column, a filter or a column's type, and a derived column can have the name of a function.

  **Fixed**

  - A derived column edited to read one added after it comes back after a reload, an undo and a redo. It was dropped, with its filter, its sort and its place, and the next save made that permanent. A column lost that way before this version has to be added again.
  - A filter, a sort, or a column hidden, pinned, moved or resized while an undo, a redo or `resetToInitial` rebuilds the derived columns stays. It was shown, then lost. It has its own undo step, after the undo: the next `Ctrl+Z` takes it back, and, as after any change, there is nothing to redo. A resize that ended during an undo no longer brings the undone column back later.
  - A change made while new data loads, such as a sort, no longer leaves an undo step that blanks the grid. The change stays, and cannot be undone.
  - When an edit gives a derived column another type, the columns that read it get their new types too, in their cells, headers, charts and exports. With `due_copy` reading `due`, a `due` made a date showed `1.70e+12` in `due_copy` and exported milliseconds. The filters on those columns that no longer fit are dropped, as the filters on the edited column are, where they stopped the grid. One undo brings them back.
  - A derived column can have the name of a function or a word in its own expression, such as `year` for `year(ts)`. Every expression column added after it was refused as circular, and it could not be deleted.
  - Deleting or renaming a derived column is refused when another reads it, also when its name has a letter such as the ones in `größe`, or is quoted in another letter case: that went through, and broke the other column. It is no longer refused because another expression has the name in a comment, in quoted text or as a function.

  **Added**

  - A `warning` event coded `DERIVED_COLUMN_NOT_RESTORED` for each derived column that a reload, an undo or a redo cannot bring back, with `details: { column, reason, code }`. Only the console told. If your app shows every warning to its users, they can see this one.
- a7654f4: Values are read, stored and shown as they are, where some lost digits, changed rows, moved under another header or never appeared, and an expression filter opened from its chip is ready to type in.

  **Fixed**

  - `getColumnValues` gives its values in row order when the table has a derived column. A window function such as `NTILE(100) OVER (ORDER BY price)`, or a vector column in a large table, made DuckDB give them in another order.
  - In the "New Derived Column" dialog, values entered one per line are taken as `float` only when the whole line is a number: `1,234.50` was stored as 1. An `integer` past 2^53 keeps every digit.
  - A vector column keeps `±Infinity` in a `float` column, where it became `NULL`, and converts a `timestamp` text with a UTC offset (`2024-01-02T03:04:05+05:30`) to UTC, where the offset was dropped. This holds for the vector columns of a saved session too. `NaN` is stored as `NULL`, as before.
  - "Add as column" reads an integer past 2^53 inside JSON, such as a long id, as text with every digit, so the new column sorts and filters as text. As a number it was rounded, and two ids could become one. The value you add it from decides, so a longer id in another row is still rounded. Columns added before keep their expression.
  - A map's cell shows the map when the table also has a column named `e1`, `e2` and so on. It showed that column's data, or the grid never filled.
  - A nested value with a wide record in it, such as one with 135 lists or with 1,000 fields and a list, no longer runs out of memory and leaves the grid empty. The grid also fills when a record that holds a fixed-size array beside a list is missing in some rows, where DuckDB refused the query.
  - A `DECIMAL` whose digits are all after the point, such as a `DECIMAL(18,18)`, no longer cuts short the nested value it is in: `getCellValue`, `getColumnValues`, JSON export and the value inspector dropped it and all that came after it. CSV export and the clipboard write it as `0.25`, not `.25`, which is not JSON.
  - `setColumnOrder` ignores a name the table does not have. "Show all" gave such a name a place among the cells but no header, so every value after it stood under the wrong one.
  - The dialog of an expression filter opened from its chip keeps focus in its editor. It moved to the Close button a moment later.

  **Changed**

  - Every `getColumnValues` call reads from DuckDB, so the same call made twice runs its query twice: keep the array if you need it again. The query cache held the rows of each call, about 44 MB for a million numbers. A signal that is already aborted now always rejects the call.
  - `getCellValue`, `getColumnValues` and JSON export throw a `QueryError` coded `QUERY_RUNTIME` when they cannot read a nested value to its end, where they gave the part they could read.

## 0.10.1

### Patch Changes

- 4677805: The value inspector names each list, struct, map or JSON row with everything the row shows, preview included: `point: struct(3), 3 fields, {x: 1.5, y: -0.5, tier: "gold"}`, where it was `point: struct(3), 3 fields`.

  Such a row shows its type, its count and a preview of what it holds, but its accessible name left the preview out, so a speech-input user saying the words on screen could miss the row, and screen readers did not read the preview. WCAG 2.5.3 (Label in Name) asks that the name contain the visible text; axe-core 4.14 checks it by default (`label-content-name-mismatch`) and found every such row. The row's text also has a space between its type, count and preview now, where only CSS spaced them, so it reads as the same words; on screen the gap is the same 0.75ch. Leaf, bucket and key rows are unchanged, and type-ahead still matches the start of the name.

## 0.10.0

### Highlights

- **Annotations at a million.** A table holds a million annotations: lookups take microseconds, a scroll step stays within 2 ms of the table without them, and a save writes them only when they change. `F8` / `Shift+F8` go from one annotation to the next, and `actions.showAnnotatedRows()` shows only the rows that have any.
- **Gutters that scroll.** Hidden columns sit in one row of chips that scrolls sideways, as active filters do, so hiding hundreds of columns no longer takes the table's height. Both rows glide to the chips a change adds.
- **A new demo.** The [demo](https://jeyabbalas.github.io/data-table/) opens on the table, reads Excel workbooks, and lists every key and gesture on a [Shortcuts](https://jeyabbalas.github.io/data-table/shortcuts/) page; the [examples](https://jeyabbalas.github.io/data-table/examples/) share its look.
- **Upgrading:** nothing to change, unless a stylesheet styles the filter bar or the hidden-columns gutter by their structure (their buttons moved into the rows' new scrollers, `.dt-filter-scroll` and `.dt-hidden-scroll`), or TypeScript code switches exhaustively over `filter.type`, which needs a case for the new `'annotated'` filter. Code that reads `getByCell` for a whole row or column, asserts on annotation events, or runs 0.9 against the same saved sessions should read the [0.9 → 0.10 migration guide](./docs/migration-guides/from-0.9-to-0.10.md).

### Minor Changes

- Annotations scale to a million, persist apart from the session, and gain navigation (`F8`, `actions.nextAnnotation`, `revealRow`) and a filter for the annotated rows.

  **Changed**

  - The annotation store indexes each scope, so no lookup, update or removal passes over the store. At a million annotations (90% cell, 9% row, 1% column over 200,000 rows × 1,000 columns; Node 22, Apple M1 Pro):
    - **Adding:** `addMany` took 0.77–0.88 s, where it took 4.95 s, and each annotation 258 bytes of heap, where it took 572.
    - **Lookups:** the median `getByCell` took 2–2.6 µs (856 µs before), `getByRow` about 2 µs (48 ms) and `getByColumn` 131–155 µs (62 ms).
    - **Removing:** `remove` took 5–6 µs (43.5 ms), `removeMany` of 100 under 0.5 ms (5.4 s), and `clear('all')` 0.1 ms.
    - **JSON:** `toJSON` took 13–14 ms (237 ms) and `loadJSON(file, 'replace')` onto a million 0.65–0.73 s (3.0 s).
  - The grid renders annotations from an O(1) summary per row, column and cell, hears the store through one subscription per table, and writes only the classes and counts that change. At 100,000 annotations a scroll step took 1.3 s on a 1,000-column table; with a million it stays within 2 ms of the table without them (headless Chromium), and a change far from the view touches no DOM. `TableBody` and `ColumnHeader` used on their own from `/advanced` keep their own subscription.
  - `getByCell(rowId, column)` returns the exact intersection its documentation describes: the row's row-scope annotations, the column's column-scope annotations and that cell's own. It returned every cell annotation in the row and in the column too. `getByRow` and `getByColumn` keep their content and order: a row's or a column's own annotations and its cells'.
  - `loadJSON(file, 'replace')` fires `cleared` for what the store held, then `added` for what the file holds, each only when there is anything to report; it fired one `added`. Change payloads gain `annotations`, the affected annotations (as they were, for `removed` and `cleared`), and, for `updated`, `previous`. A test that compares a whole payload needs `toMatchObject`. Payloads are built only when a listener is subscribed.
  - `addMany` checks every entry before it stores any: an error's `details.index` is the entry's position, where it was `-1`, and entries without `createdAt` share one timestamp.
  - The annotation popover lists five annotations per section and counts the rest ("+3 more"), leaves out the severities the severity filter hides and counts them ("2 hidden by the severity filter"), and scrolls past `min(24rem, 100vh − 8px)`, a tab stop while it overflows. A cell or header whose every annotation is hidden opens no popover, and the cell keeps its native `title`; a cell that shows a severity gives its `title` up to the popover. A change to the annotations updates an open popover in place instead of hiding it, and announces nothing when what it shows is the same.
  - Annotations persist in an IndexedDB database of their own, `dt-annotations`, as a head and chunks of at most 10,000 annotations or about 8 MiB, written only when they change, and before the session record that names them. The record names those annotations and, as a fallback, the ones it named before, which the write keeps until the record has landed, so a reload, a crash or a failed write restores the last annotations that landed. A save after a sort, filter, width or severity-filter change writes nothing there: 0.2–0.3 ms at a million in Chromium, where every save serialized and cloned them all (about 1.2 s). Writing a million takes 0.43–0.51 s in tasks of at most 16 ms, and restoring them 0.70–0.73 s. The chunks keep each value under Chromium's 127 MiB limit. `dt-sessions` keeps version 1 and `SNAPSHOT_VERSION` stays 5; a 0.9 session's annotations restore and move to `dt-annotations` on the next save, and 0.9 restores a 0.10 session without them.
  - With two tabs on one table, the last to write wins, annotations included: a save of the session alone reads the head first, and writes this tab's annotations again when another tab has replaced them, and a `saveSync()` takes another tab's record as its fallback. Only two tabs writing one table's annotations at the same moment can lose them. A table's saves, loads and deletes run one at a time, in call order, and a record this version cannot read, such as one of a newer format, stays until the table has annotations to write. A record a session saved without annotations stopped naming is deleted by the save, or else by a later load.
  - A custom store passed as `persistence.sessionStore` still receives each snapshot whole, now with the same `annotations` file object from save to save while the annotations do not change, and a new one once they do, where 0.9 built a new one at each save. A `SessionStore` whose `save` or `saveSync` is overridden or wrapped is handed snapshots the same way.
  - `SessionStore.close()` closes the connections only once the operations asked for before it have ended, those asked for in the same task included; an operation asked for after it opens the databases again. A table's saves, loads and deletes run one at a time, in call order, whichever store asks for them, so a store opened for a table that another is closing reads what the other saved, and a table mounted again on the same name restores the latest. `destroy()` therefore drops neither a save under way nor a `clearSession()` called just before it, and that `clearSession()` resolves, where it rejected with `DestroyedError`. It still rejects, leaving the session, when the store had to open the databases again for the delete (as after another tab closed its connection), since the close refuses that.
  - `loadData()` writes the save it finds pending asynchronously, and `clearSession()` drops it, where both wrote it in one synchronous task. `saveSync()` runs only from `destroy()` and when the page is hidden or unloaded, and covers a save under way too: when that save is writing the same annotations, it writes a session record naming that write, in a millisecond or less.
  - A failed save of the annotations alone is reported with `details.record: 'annotations'`, and the session keeps saving, naming the annotations that landed before: a quota error on them, or a second failure in a row, stops only their saves, until `clearSession()` or a reload, and a reload restores the last that landed.
  - `SessionStoreOptions.onLoadIssue` is told of `PERSISTENCE_ANNOTATIONS_DROPPED` too: a handler that reads `issue.details.version` must narrow on `issue.code` first, and one in JavaScript that does not reads `undefined`.
  - `Alt+↑` and `Alt+↓` no longer leave a header's controls mode.

  **Added**

  - An eighth filter type, `annotated` (`AnnotatedFilter`, exported from the root entry): `{ type: 'annotated', column: '__annotated__', severities?, table? }` keeps the rows with row- or cell-scope annotations of the severities it names, or of any. The `Filter`, `FilterType` and `SerializedFilter` unions grow, so a TypeScript `switch` exhaustive over `filter.type` needs a case.
    - **Its rows** come from a DuckDB temporary table of the annotated rows, `__dt_annot_<base table>__`, built in one statement when something reads it (0.38 s for a million annotated rows in Node's DuckDB-WASM) and dropped with its base table. The grid, the count and the charts wait for it, so a filter restored with a session or loaded from a preset never queries a table not yet built. A rebuild drops only the cached results that read that table; one that fails is reported once, and the view does not try it again until the annotations, the filters or the base table change.
    - **The view follows the annotations:** a change that adds or removes a row the filter keeps refreshes the view in place, keeping the scroll position, and fires `filterChange`, with the same filters, once the rows and the count are in. The cursor follows its row wherever the refresh puts it, without scrolling, even when the user has scrolled far from it, and an open value inspector follows it too. After a sort, or a change to a derived column the filters or the sort name, it follows the row at its place then, which the table learns with one query when the user has scrolled away from the cursor; a derived column nothing filters or sorts by leaves the cursor its row, and the gap it stands at. When its row leaves the view, the cursor goes to the gap the row left, on the first kept row after it, and `F8` and `Shift+F8` go on from the row that left: to the first kept row after it, the next annotated one, and to the last before it. A change that keeps the same rows refreshes nothing, and the severity filter does not change which rows it keeps.
    - **Reads of the filtered rows wait for it:** `getColumnValues(name, { scope: 'filtered' })` and an export of the filtered rows. The selected rows are read as the view shows them.
    - **Chips, presets, undo and sessions** handle it: its chip reads "Annotated rows · any severity" or the severities' names, and a preset load or a restore points it at the table it comes back to. 0.9 drops it on restore, with a warning.
  - `actions.showAnnotatedRows({ severities? })` and `hideAnnotatedRows()` add and remove it, one undo entry each.
  - `actions.nextAnnotation(options?)` and `previousAnnotation(options?)` move the cursor to the next or previous annotation in the view as filtered and sorted, of the severities the severity filter shows unless told which, going round the end unless told not to, and resolve to where it landed with the annotations there. `actions.revealRow(rowId, column?, options?)` scrolls a row into view by its `__rowid__` and puts the cursor on it, or resolves `null` when the filters hide it. One runs at a time: a newer one, a cursor move or a view change rejects the one running with `QUERY_ABORTED`. Under an annotated filter, one first waits for the view to catch up with a change to the annotations, and searches again when the view refreshes under it, up to three searches in all. `revealRow(…, { focus: false })` leaves the cursor, the popover and the value inspector as they are. Types: `AnnotationNavigationOptions`, `AnnotationNavigationResult`, `RevealRowOptions`, `RevealRowResult`.
    - **Cost:** from the rows the grid holds, or by binary search in a view neither filtered nor sorted, under 2 ms; otherwise a DuckDB query, 0.1–0.9 s for the search on ten million rows with a million annotated rows in Chrome. Under an annotated filter, a jump right after a change waits 0.4–0.7 s for the view at a million annotated rows, and, when the change took the cursor's row out of the view, for the query that finds the gap it left: about 23 ms in Node's DuckDB-WASM when the gap is among the rows the grid holds, up to about 90 ms deep in ten million rows when it is not, and a few hundred ms in a view sorted on a column.
  - `F8` / `Shift+F8` and `Alt+↓` / `Alt+↑` run them from the grid, the filter bar and the hidden-columns gutter, taking the key only while data is loaded, the store holds row or cell annotations and the severity filter shows a severity. The live region reads out where the cursor landed, "Row 1,204 of 9,880,000, age: error, value 200 exceeds maximum 150, and 2 more", naming the column only for a cell annotation. A search the keys start that fails is reported as an `error` event, and a navigator chunk that does not load as `CHUNK_LOAD_FAILED` with `details.panel: 'annotationNavigator'`. The chunk loads the first time navigation runs, or the first time the annotated view looks for the cursor's row beyond the rows the grid holds: to follow it through a refresh, or to learn which row it is on after a sort. The `annotationNavigation` option (default `true`) leaves the keys to the page. Nothing becomes focusable: the tab-stop census stays five.
  - `messages.annotations` (`severityNames`, `popover`, `navigation`) and `messages.filters.chipDescriptions.annotatedColumn`, `anySeverity` and `severityList`.
  - The `warning` code `PERSISTENCE_ANNOTATIONS_DROPPED`, with `details.reason` `'missing'`, `'mismatch'`, `'invalid'` or `'unavailable'`: a reload restored the session without the annotations it was saved with, as neither they nor their fallback could be read. A table warns of it whoever owns its session store.
  - `AnnotationPopoverOptions.messages` and `severityFilter`, for a popover built from `/advanced`.

  **Fixed**

  - `clear()` threw a `RangeError` from about 125,000 annotations, and so did `loadData()` and `clearSession()`, which clear the store; below that it removed them one at a time (140 s at 100,000, and `clear('column')` 430 s at a million).
  - `loadJSON` of a file that repeats an `id` stored both entries, and the second could not be removed. It throws `ANNOTATION_DUPLICATE_ID` (`details: { id, index }`) and leaves the store as it was. A session saved with a repeated id still restores, keeping the first.
  - `update(id, { severity: undefined })` and `{ message: undefined }` set them to `undefined`, leaving an annotation the grid could not render; they are ignored now.
  - The popover did not open again on a cell it had been hidden on, by `Escape`, a scroll or a click elsewhere, until the pointer had left the cell.
  - A popover taller than the room below its cell was moved up until it fit the window, over the cell it describes. It opens on the side with more room now, its height capped to that room (96 px at least), and scrolls.
  - A table in a background tab waited on throttled timers. The grid's fetches, the row count, the stats panels, navigation and the build of the annotated rows waited for the next task with `setTimeout(0)`, which Chrome throttles there to one a second, and a chain of them to one a minute after five minutes hidden: a million-annotation session restored in a hidden tab with the annotated filter on waited about 18 s. They wait for a message channel's task now.
  - A load that a newer load or a `clearSession()` overtook still restored its saved session, so a second load with no saved session could show the first one's annotations, and save them as its own. The first load to finish also turned auto-save back on while the other was still reading its session. A superseded load restores nothing now, a load clears the annotations, and the presets the table owns, only once the worker has loaded its data (a load turned away for its source options keeps them), and auto-save waits until no load or clear is running.
  - A query result still in flight when `WorkerBridge.clearQueryCache()` ran was stored in the cache, and served to the next identical query. It is no longer stored.
  - Generated annotation ids took 264 bytes each, kept as a rope of their parts; they take 56, and a million take 93 ms to make instead of 419.
  - Docs: the annotations guide said `getByRow` and `getByColumn` return one scope only, that `clear` fires an event when it removes nothing, that `update` ignores a change to an immutable field (it throws), and named the header classes `dt-header--annotated` (they are `dt-col-header--annotated`) and the error codes without their `ANNOTATION_` prefix. The troubleshooting guide said a `bigint` `rowId` is stored; it is refused.

- ac5bb53: The hidden-columns gutter keeps its chips in one row that scrolls sideways, as the filter bar does, and both bars scroll to the chips a change adds.

  **Changed**

  - The hidden-columns gutter lays its chips out in one row that scrolls sideways once it is wider than the table, however many columns are hidden. It wrapped them onto rows, up to 200px of the table's height, so hiding a few dozen columns left the grid a row or two.
  - Hiding a column whose chip lands out of view scrolls the gutter to it, smoothly. Columns hidden together, as code that hides them in a loop does, make one scroll, to the right-most of their chips. A filter added does the same in the filter bar. Under `prefers-reduced-motion: reduce` the row jumps instead.
  - The filter bar scrolls only for a chip a filter adds. It glided to its end on every filter change, so changing or removing a filter took the bar away from the chip in hand.
  - Both bars keep their buttons ("Show all"; "Clear all", "Expression" and "Presets") pinned at the end of the row, which scrolls beneath them. The buttons moved into the row's new scroller, `.dt-hidden-scroll` or `.dt-filter-scroll`, in a group, `.dt-hidden-actions` or `.dt-filter-actions`. `.dt-hidden-chips` and `.dt-filter-chips` still hold the chips alone, but no longer scroll: a stylesheet that styled the bars by their structure, or the chips' scrollbar, may need its selectors updated.
  - `←` and `→` move the gutter's keyboard stop, as in the filter bar; `↑` and `↓` no longer do, now that the chips sit in one row.

  **Fixed**

  - With its chips overflowing, the filter bar failed axe's `scrollable-region-focusable` (WCAG 2.1.1) whenever its one tab stop rested beside the chips, on "Expression", "Presets" or "Clear all", as it does by default. Its buttons are inside the row that scrolls now, so its tab stop always is.
  - Removing a filter, or restoring a column, with its chip's own button hands focus to the chip after it, or before it at the end of the row. Focus went to the first chip, which scrolled the row back to its start.
  - Tab and the arrow keys show the whole chip they move to, clear of the pinned buttons. Only the chip's button was brought into view, which could leave the chip's name cut off or under the buttons.
  - The bars' labels, "Active filters" and "Hidden columns", line up with the chips' text when a scrollbar shows under the chips.
  - The filter bar no longer clips the scrollbar under its chips at a root font size above 16px.

### Patch Changes

- 9fbd242: The demo and the examples have a new look, and the demo opens Excel workbooks. The library itself is unchanged.

  **Changed**

  - The [demo](https://jeyabbalas.github.io/data-table/) opens on the file picker and the table: a compact top bar, one row to open a file, paste a link or try an example, and the table filling the rest of the window above a status bar. Its theme switch now themes the whole page, not only the table, and is remembered.
  - The demo's instructions moved to a [Shortcuts](https://jeyabbalas.github.io/data-table/shortcuts/) page, which lists every keyboard shortcut and mouse gesture of the table.
  - The [examples](https://jeyabbalas.github.io/data-table/examples/) share the demo's look and follow its theme, and their index is a grid of cards.
  - The README links to the demo, the examples and the shortcuts.

  **Added**

  - A load that takes a moment shows an overlay over the table: the step it is on, a download's progress and the seconds spent.
  - A file dropped anywhere on the demo loads.
  - The demo opens Excel workbooks (`.xlsx`, `.xls`, `.xlsm`, `.xlsb`, `.ods`), asking which sheet to load when a workbook has several. The demo reads them with SheetJS and converts the sheet to JSON, keeping each column's type; the library still loads CSV, JSON and Parquet.
- d7c028f: The docs describe the table's keys, sort gestures and tab stops as the source has them.

  **Fixed**

  - Sorting: `actions.addToSort`'s JSDoc said Shift+click adds a column to a multi-column sort. Cmd/Ctrl+click on the column's sort button does, and from the keyboard Shift, Ctrl or Cmd with Enter or Space on its header. The accessibility guide's manual test plan and example 01's README said clicking a column header sorts; only its sort button does.
  - SQL autocomplete opens on Ctrl+Space, the Control key on a Mac too, where Option+I also works. The SQL editor guide and troubleshooting entry 23 said Ctrl/Cmd+Space.
  - Tab stops: with the `derivedColumns` UI on (the default), the "+" add-column button after `.dt-root` is a tab stop, so `Tab` crosses six stops, not five. The accessibility guide, AGENTS.md and the 0.5 → 0.6 migration guide counted only the five inside `.dt-root`, and said six presses step from the control before a table to the one after it, where it takes seven.
  - Undo and redo: Cmd/Ctrl+Z undoes, and Cmd/Ctrl+Shift+Z or Ctrl+Y redoes. The README left out Cmd/Ctrl+Shift+Z, and the `undoRedo` option's JSDoc and AGENTS.md left out Ctrl+Y.
  - The accessibility guide's keyboard map gains the keys it left out: `Escape` clearing a chart's brush or selection, the most recent first; `Shift+F2`, `F2` and `↓` in column layout mode; and when `Ctrl/Cmd+C` leaves the copy to the browser. It said the grid's keys are off while a dialog holds focus; they are off while any dialog or panel is open.
  - Example 10's README opened the export dialog from a right-click menu on a column header, which does not exist; `table.openExportDialog()` opens it.

## 0.9.0

### Highlights

- **Nested & JSON columns.** Lists, arrays, structs, maps, unions and VARIANT load as `type: 'nested'`: readable cells, a type outline and summary chart in the header, a value inspector (`F2`), "Extract field → column", exact reads (`getCellValue`, `getColumnValues`) and JSON-correct exports.
- **1,000-column tables.** Only the columns near the view are rendered, fetched and charted, and Parquet is read from disk with a memory pre-check, so a 200K × 1,000 file loads in the browser.
- **Upgrading:** read the [0.8 → 0.9 migration guide](./docs/migration-guides/from-0.8-to-0.9.md) if you register charts or panels for `'string'`, read MAP, UNION or time values with `getColumnValues`, self-host the worker, read exported dates as numbers, still call `VisualizationFactory`, or pin `@duckdb/duckdb-wasm` below `1.33.1-dev57.0`.

### Minor Changes

- dcf3f82: Body rows render cells only for the columns near the view, not for every column.

  **Changed**

  - Body rows render only the columns near the view. That is the pinned columns, the columns in view and a viewport's width either side, and the columns holding the keyboard cursor or DOM focus. A spacer stands in for the rest, so the scroll width and every column's position stay the same.
    - **Fewer cells:** at 1,000 columns in a 1,200 px view, a row holds about two dozen cells instead of 1,000.
    - **Scrolling sideways:** cells are added and removed as columns come within reach. The cells of columns that stay are left in place, and a reorder never moves the cell holding focus, so a clicked cell keeps focus through both.
    - **Code that looks up body cells in the DOM** finds only these. The cursor's cell is among them whenever its row is rendered, so `aria-activedescendant` keeps resolving.
- f374500: A header chart whose data fails to load says "Failed to load" instead of keeping stale stats or hover detail, and its `error` events always name the column.

  **Fixed**

  - A header chart whose data fails to load no longer keeps the detail of the bar or segment under the pointer, or of its brush or selection, in its stats slot. Nothing is drawn after a failure, so nothing is hovered and no detail shows. A selection's detail comes back with the next fetch that lands.
  - Its stats slot no longer keeps the stats the chart reported for the filters before. It shows the table-wide row count, kept current, until the chart reports stats again. A failure of a refetch a newer one superseded, or of a chart already destroyed, is reported but leaves the slot alone.
  - A column whose custom chart reports no stats of its own keeps its table-wide row count current through filter changes. It kept the count from when the chart was made.
  - `error` events with `source: 'visualization'` now always name the column, in `error.details.column`, and the stage that failed, when the chart reported it, in `error.details.stage`. Before, only some of the charts' queries put the column on the error, and a chart that threw while being built never did. The event carries a copy of the error the chart reported, a native error of the same class, so an error that several charts pass on names each one's column.

  **Added**

  - A chart whose data failed to load no longer looks like one still loading. Its stats slot says "Failed to load" (`messages.statistics.chartFailed`) beneath the row count until the chart reports stats again, for a chart that reports them, and a built-in chart's `<canvas>` carries a `data-fetch-failed` attribute until a fetch lands.
  - `VisualizationOptions.onError`'s context has `superseded: true` for a filter update that failed after a newer one had started.
  - `BaseVisualization.reportsDefaultStats`, true for the built-in charts, says a chart reports its stats through `onDefaultStatsChange` each time a fetch lands. The stats slot says a chart's fetch failed only for a chart that reports stats, since only new stats take the line back. A custom chart that reports its stats after every fetch can set it, so that a failure of its first fetch is said too.
- 3506285: The "No data" a header chart draws can be translated with `messages.statistics.noData`, and labels cut to fit are cut between graphemes.

  **Added**

  - `messages.statistics.noData`, the "No data" a header chart draws for a column with no values and no nulls, as an empty table has. The histograms and the value counts drew it in English whatever `messages` said.

  **Fixed**

  - A header chart's labels, cut to fit, are cut between graphemes. The cut dropped one UTF-16 unit at a time, so it could stop inside a character: a value-count segment for `📍 Paris 🚀🚀` read `📍 Paris �…`, half an emoji drawn as the replacement character, and a flag or an emoji joined with ZWJ could be split, or a decomposed letter lose its accent.
- bdbc4ec: Charts and custom stats panels wait out a derived-column change before they refetch, instead of querying the VIEW it dropped and reporting errors.

  **Fixed**

  - Charts no longer refetch while a derived-column change can drop or rebuild the relation they query.
    - **Before:** a filter changed during a removal, an edit or a replacement, an undo or redo, a reset or a session restore made every chart in view query the VIEW the change had dropped, and each reported an `error` event with `source: 'visualization'`.
    - **Now:** their refetches wait for the change to settle, as the filtered-row count already did. A chart whose filters changed more than once meanwhile refetches once, with the filters in force then. Adding a derived column holds nothing back.
  - Custom stats panels likewise: `updateFilters` waits out such a change, so a panel that queries the relation no longer reports an `error` event with `source: 'stats-panel'` for each filter change made during one.

  **Added**

  - `StatsPanelCoordinator` takes the table's actions as an optional third argument. Given them, as the facade gives them, a broadcast waits out a derived-column change that can drop or rebuild the relation, and then goes once to the panels still registered. For `/advanced` users who drive the coordinator directly.
- f3bf86a: Hiding, showing, moving or pinning a column keeps every other column's chart and custom stats panel, and custom stats panels exist only for the columns near the view.

  **Changed**

  - Hiding, showing, moving or pinning a column keeps every other column's chart and custom stats panel. Only the column shown gets new ones.
    - **What it saves:** a change queries only for the charts and panels of the columns it brings near the view, such as the column shown. Before, every change rebuilt every chart and panel near the view, about 20 queries at 1,000 columns.
    - **Charts:** a brush or selection is never lost to another column's change.
  - Custom stats panels live only while their column is near the view, the same columns body rows render.
    - **Lifecycle:** a panel is built as its column comes within about a viewport of the view, and destroyed once the column moves away. It used to exist for every column, and every column change rebuilt them all.
    - **`update()` on mount:** a panel built while its column's chart is live is passed the chart's latest stats, not `null`.
    - **A panel that throws** in its constructor is not tried again until new data arrives or its column's header is rebuilt.
- f851432: Row fetches select only the columns near the view, and a sideways scroll reads the newly reached columns for the rows already fetched.

  **Changed**

  - Row fetches select only the columns near the view.
    - **Which columns:** around the columns rows render, a fetch selects as many again on either side, rounded out to steps of 16 columns, so a short sideways scroll reuses rows already fetched.
    - **At 1,000 columns:** in a 1,200 px view a fetch selects 32 to about 100 columns instead of 1,000. In Chrome, a 128-row block takes a median of 7.8 ms with 96 of 1,000 columns selected, against 76 ms with all of them. Most of that time went into converting the block to JavaScript objects.
  - Scrolling sideways past what the rows were fetched with reads the new columns for those rows by their row id, without filtering or sorting the table again.
    - **Until they arrive:** the cells stay empty with the class `dt-cell--pending`, and the row carries `aria-busy="true"`.
    - **The keyboard cursor:** it is named by `aria-activedescendant` once its cell has its value, so a screen reader announces the value rather than an empty cell.
- 34e040c: Header cells, body cells, rows and the table root are `box-sizing: border-box`, which fixes where columns and rows are placed on pages without a global `box-sizing` reset and makes columns there 25 px narrower at the default font size.

  **Changed**

  - Header cells, body cells, rows and the table root are `box-sizing: border-box`, so a column's width and a row's height include their padding and border. On a page without a global `box-sizing` reset, columns are narrower than before by their side padding and border: 25 px at the default 16 px root font size, so a column is 150 px wide by default where it took 175 px. Pages with a reset, such as Tailwind's or Bootstrap's, look the same.

  **Fixed**

  - On pages without a `box-sizing` reset, every calculation that places columns treated them as narrower than they drew, by 25 px per column at the default font size. `End` and the arrow keys could leave the cursor's column off-screen (on 1,000 columns, `End` stopped more than 100 columns short of the last); pinned columns overlapped and the pinned divider sat inside the last pinned column; with a filter matching no rows, the body scrolled only as far as the declared widths reached, well short of the last headers; and in a table narrower than 550 px, where the header padding shrinks, headers drifted 8 px per column from their cells.
  - On pages without a reset, each row also took 1 px more than `rowHeight`, so rows drifted 1 px per row from where the scroller placed them and walking the cursor down with the arrow keys could leave its row partly below the view. The table overflowed its container by 2 px.
  - Starting a resize drag no longer widens the column before the pointer moves. On pages without a reset it added the padding and border.
- 92c2198: Hiding, showing, moving or pinning a column updates the header and the body in place instead of rebuilding them, which is several times faster at 1,000 columns.

  **Changed**

  - Hiding, showing, moving or pinning a column updates the header and the body in place instead of rebuilding them.
    - **Headers:** every other column keeps its `ColumnHeader`, and DOM focus on one of its buttons stays put. A column's header is rebuilt only when its schema entry changes, as when a derived column is edited or new data is loaded. Header ids and `aria-colindex` follow the columns to their new places.
    - **Body:** the rows stay. A hide or a move fetches nothing, and a column shown is read by itself, by row id, for the rows already fetched.
    - **At 1,000 columns:**
      - Hiding a column takes 24 ms instead of 182 ms, and the next frame follows 59 ms after it instead of 830 ms.
      - Moving a column takes 28 ms instead of 175 ms.
      - Measured in Chrome on a 50K × 1,000 Parquet file.
    - **Pinning** animates only the headers near the view.
- 7c0389c: A date or timestamp column whose values reach before year 1, past year 9999 or to `infinity` gets its histogram: the bars and the range leave `infinity` out, and the stats line counts it, `· 2 non-finite`.

  The chart read its minimum and maximum as DuckDB's text, and `new Date()` reads none of `0044-03-15 (BC)`, `12000-01-01 00:00:00` and `infinity`, so such a column drew nothing. It read a `DATE` from year 1 to 99 as one from 1950 to 2049 (`0050-06-15` as 1950), and a `TIMESTAMP WITH TIME ZONE` before year 100 the same way (`0044-03-15 (BC)` as 2044), so the bars started in the wrong place and left rows out. The chart now takes each value's position from DuckDB as a number of milliseconds.

  - `infinity` and `-infinity` stay out of the bars and of the range, and line 2 ends with how many there are (`messages.statistics.nonFiniteCount`), as it counts dates more than about 270,000 years from 1970, which a JavaScript `Date` cannot hold (a `DATE` reaches the year 5881580). Line 1 and the percentages still count them. A column with none the chart can draw shows "No data", or its null bar.
  - A brush past year 9999 filters `'12000-01-01T00:00:00.000Z'`. It wrote `'+012000-01-01T00:00:00.000Z'`, which DuckDB rejects (`invalid date field format`), so every query failed until the filter went, as with a range filter given a `Date` past 9999: `formatSQLValue` writes such a `Date` the same way now.
  - A brush keeps a `TIMESTAMP_NS` column's bounds inside the type. A bar's edge past 2262-04-11 23:47:16.854775806, such as the last calendar bar's `2263-01-01`, or before 1677-09-22 failed every query with a Conversion Error; the bound is now the type's end.
  - A brush over the last of the equal-width bars of a `TIMESTAMP` with digits past the millisecond keeps the column's maximum, which it left out.
  - A range filter in DuckDB's text for a date before year 1, `'0044-03-15 (BC)'`, draws its brush.
  - Line 2 writes a year before 1 or past 9999 as the grid does, `-000043-03-15 – +012000-01-01`, and the labels write it in full, `Mar 15 -43`, where they read `'43`.
  - `TemporalColumnStats` and `DateHistogramData` gain an optional `nonFiniteCount`.

  A chart binned by calendar unit, over 15 years or less, also queries in well under half the time (39 ms against 92 ms for a million timestamps): its bars are grouped before each one's start is read, where every row's bar was written out as text. Once a column's first fetch finds every value can be drawn, its later fetches test no value one by one.
- 3506285: A session restore, an undo or a redo skips a derived column whose name another column has in any letter case, which made reads of it return that column's values.

  **Fixed**

  - A session restore, an undo and a redo apply the name rule an added derived column does. A derived column named as a column of the table in any letter case, as a column restored before it, or as `__rowid__`, is not brought back: a console warning gives a `DerivedColumnError` coded `DUPLICATE_NAME`, and the filters, sort and layout saved for it are dropped.
    - **Before:** the VIEW renamed such a column, `Total` beside `total` to `Total_1`, and every read of `"Total"`, the grid's included, returned `total`'s values. A derived `Total` saved on one file and restored on another that has a column `total` did this, and so did a 0.8 session that holds `LABEL` beside `label`.
  - A derived column that a restore, an undo or a redo cannot bring back no longer takes a base column of the same name out of the grid. Its filters, sort, order, width and visibility were dropped by name, so a column of exactly that name in the new data stayed in the schema but left the column order and the visible columns, and lost its width.
  - An undo or a redo that cannot bring a derived column back drops the filters, sort and layout it had, as a session restore already did.

  **Added**

  - `DerivedColumnManager.restoreColumns(defs, columnNames?)` (`/advanced`) takes the names of the table's own columns, and skips a derived column named as one of them, ignoring ASCII letter case, with the `DUPLICATE_NAME` warning.
- a8640ce: The `@duckdb/duckdb-wasm` peer floor is now 1.33.1-dev57.0, the version the library's DuckDB worker is built with: the range is `^1.33.1-dev57.0`, up from `^1.33.1-dev45.0`.

  The worker carries duckdb-wasm's JavaScript from 1.33.1-dev57.0 and, unless `bridgeOptions.duckdbBundles` names other files, fetches that version's WASM and worker files from jsDelivr, so a table runs 1.33.1-dev57.0 whichever version the app installs. The library's fix for files opened once DuckDB's memory passes 2 GiB is written for that version's worker, and DuckDB files an app hosts itself must come from the same version. 0.9 is tested on 1.33.1-dev57.0 only, and the old floor let an app install 1.33.1-dev45.0 to 1.33.1-dev56.0 and copy their files.

  **Migration**

  - Install a version in range. npm picks the version duckdb-wasm's `latest` tag names, 1.33.1-dev57.0 at this release, for an app that does not list `@duckdb/duckdb-wasm`, and moves an app on `^1.33.1-dev45.0` to it. An app that pins an older version stops with `ERESOLVE` until the pin moves to 1.33.1-dev57.0 or later.
  - When you self-host DuckDB's files through `bridgeOptions.duckdbBundles`, or through `new WorkerBridge({ duckdbBundles })` for a bridge tables share, copy them from `@duckdb/duckdb-wasm@1.33.1-dev57.0` and pin that exact version in `package.json` (`"@duckdb/duckdb-wasm": "1.33.1-dev57.0"`, without `^`). The range also admits later releases, such as 1.33.1-dev65.0, and the worker is not built for their files.
- 1272cb3: CSV, JSON and clipboard exports write dates and times as ISO 8601 text instead of epoch numbers.

  **Changed (breaking)**

  - `DATE`, `TIME`, `TIMESTAMP` (`TIMESTAMP_S`, `TIMESTAMP_MS`, `TIMESTAMP_NS`) and `TIMESTAMP WITH TIME ZONE` columns are exported as text, every digit kept and trailing zeros dropped.
    - **Before:** a `DATE` or `TIMESTAMP` was epoch milliseconds (`1704164645123.456`), a `TIMESTAMP_NS` rounded to them, and a `TIME` microseconds since midnight (`11045500000`). A `TIMESTAMP`, `TIMESTAMP_S`, `TIMESTAMP_MS` or `TIMESTAMP WITH TIME ZONE` holding `infinity` or `-infinity` failed the whole export, and a `DATE` or `TIMESTAMP_NS` `infinity` was a meaningless number (`185542587100800000`, `9223372036854.775`).
    - **Now:** JSON writes `"2024-01-02"`, `"03:04:05.5"` and `"2024-01-02T03:04:05.123456"`. CSV and the clipboard write a space between the date and the time, `2024-01-02 03:04:05.123456`, so a `DATE` or `TIMESTAMP` is in the form spreadsheets read. A `TIMESTAMP WITH TIME ZONE` is written in UTC with `Z`, `2024-01-02T03:04:05.5Z`, whatever time zone the table was loaded in, and some spreadsheets show it as text; a `TIMESTAMP` has no zone and is written without one. `infinity`, `-infinity` and dates before year 1 (`0044-03-15 (BC)`) are written as DuckDB writes them. Loaded back, ordinary values read as dates and times; a column holding `infinity`, `'-infinity` (CSV's formula guard), a BC date or a five-digit year may load as text or another type, and DuckDB's JSON reader can read `infinity` as `1900-01-01`. Dates inside a nested value stay DuckDB's text, and Parquet export, `getColumnValues`, `getCellValue` and `bridge.query` are unchanged.

  **Migration**

  - Code or pipelines that read exported dates as numbers: see [Exports write dates and times as ISO 8601 text](./docs/migration-guides/from-0.8-to-0.9.md#4-exports-write-dates-and-times-as-iso-8601-text).
  - JavaScript reads a date and time without a zone as local time: read an exported `TIMESTAMP` as UTC, the instant 0.8's number held, with `` new Date(`${value}Z`) ``.
- 870cb19: Column headers far from the view leave out their buttons and handles, and closing a filter panel or a derived-column editor gives focus back to the header button that opened it.

  **Changed**

  - Column headers far from the view leave out their buttons. Every visible column keeps its header: name, type, stats line, chart slot, id, `aria-colindex`, label and sort state. Only the columns near the view, the ones body rows render cells for, get the pin, hide, filter and sort buttons and the drag and resize handles.
    - **At 1,000 columns:** the header holds about 10,500 elements instead of 36,000, and switching the colour scheme restyles the table in 21 ms instead of 110 ms (Chrome, 50K × 1,000 Parquet file).
    - **Where they are needed, they are there:** the keyboard cursor's column and the column holding DOM focus have their buttons wherever they are, and so does a column being resized or dragged, or whose filter panel or derived-column editor is open.
    - **Code that looks up header buttons in the DOM,** such as `.dt-col-sort-btn`, or `ColumnHeader.getControls()` through `TableContainer.getColumnHeaders()`, finds them only for those columns. `getStatsElement()` and `getVizContainer()` still answer for every column, and a `ColumnHeader` you create yourself still has all its buttons.

  **Fixed**

  - Closing a filter panel or a derived-column editor gives focus back to the header button that opened it for the column it shows. After switching the panel to another column by clicking that column's button, focus used to go back to the first column's button, which could be far out of view.
- 2a1852a: A numeric column holding `NaN`, `Infinity` or `-Infinity` gets its histogram: the bars and the stats leave those values out, and the stats line counts them, `· 30 non-finite`.

  The histogram wrote a maximum of `NaN` or `Infinity` into its SQL, so the chart showed **Failed to load** (`Binder Error: Referenced column "NaN" not found in FROM clause!`). A column with five distinct values or fewer drew bars for `-Infinity`, `Infinity` and `NaN` instead, and clicking one filtered `"v" = NULL`, which matched no rows. A column of finite values from `-1e308` to `1e308`, such as `±Number.MAX_VALUE` sentinels, failed the same way, its range and so its bin width past the largest double; its bins are now computed in a form that stays finite.

  Now the bars, `min`, `med`, `max` and the distinct count are of the finite values. Line 1 and the percentages still count every row, and line 2 ends with how many values the chart left out of the rows passing the filters (`messages.statistics.nonFiniteCount`, new). A column with no finite values draws "No data", or its null bar if it has nulls. `NumericColumnStats` and `HistogramData` gain an optional `nonFiniteCount`, and their `distinctCount` counts the distinct finite values.
- 84bc227: A new `sourceOptions` option says how a source is read, such as a CSV's delimiter, the Parquet columns to load or the time zone, and `loadProgress` events now fire.

  **Added**

  - `sourceOptions` on `createDataTable()` and `table.loadData()` says how a source is read, per format: a CSV's `delimiter`, `header`, `skip`, `nullValues` and `sampleSize`; a JSON source's `format`, `sampleSize` and `maxDepth`; the Parquet `columns` to load; and the `timezone` DuckDB works in. `WorkerBridge.loadData()` takes the same fields next to `format`. The loaders had most of these options, but no public path reached them. New types: `SourceOptions`, `CSVSourceOptions`, `JSONSourceOptions` and `ParquetSourceOptions`.
  - A `sampleSize` of `-1` has DuckDB type CSV or JSON columns from every row, for a file whose odd values come after the rows it samples by default.
  - A load of some Parquet columns counts only those in the memory check before the load: the scan and prefetch estimates leave out the columns DuckDB does not read.

  **Fixed**

  - `LOAD_INVALID_OPTIONS` and `LOAD_INVALID_TIMEZONE`, documented but unreachable, now reject a bad `sourceOptions` value before the source is read, with `details.option` naming it, and the table keeps the data it had. A time zone DuckDB does not know rejects as `LOAD_INVALID_TIMEZONE`, listing the zones it suggests, and Parquet `columns` the file lacks as `LOAD_INVALID_OPTIONS`, naming them: DuckDB finds these once the load has begun, and the table keeps its data then too.
  - `loadProgress` never fired: nothing passed the worker's progress messages on. The table now emits one per message, between `loadStart` and `loadComplete` or `loadError`, for the initial `source` load and for `table.loadData()`. An `onProgress` passed to `table.loadData()` or `actions.loadData()` is called with them too.
- 804d9c7: Lists, arrays, structs, maps, unions and VARIANT load as `type: 'nested'` columns, with readable cells, a type outline and a summary chart in the header, a value inspector (`F2`) and "Extract field → column" for them and for JSON columns, exact reads with `getCellValue` and `getColumnValues`, and JSON-correct exports.

  **Added**

  - Nested columns have a type of their own. `DataType` gains `'nested'`: `ColumnSchema.type` is `'nested'` for every LIST (`INTEGER[]`), fixed-size ARRAY (`FLOAT[768]`), STRUCT, MAP, UNION and VARIANT column, and `ColumnSchema.originalType` says which. A JSON column stays `'string'`. `/advanced` exports `isNestedType(type)`, beside `isCategoricalType`, and `parseDuckDBType(originalType)`, which reads a DuckDB type into a `DuckDBTypeNode` tree (struct fields, list elements, map keys and values, union members), and never throws: text it cannot read is an `unknown` node.
  - A value inspector shows a nested or JSON cell's whole value. `F2` on the keyboard cursor, a double click, or a click on the cell's inspect icon (shown at its end on hover and on the cursor's cell) opens a panel beside the cell, on any non-NULL value of a nested or JSON column. It reads the exact value by `__rowid__` and shows it as a keyboard tree (the WAI-ARIA tree pattern): keys, values in their types' styles, each container's type, count and preview, map entries as `key → value`, and containers too big to list at once in buckets of 100. Copy JSON copies the whole value as standard JSON, and `Ctrl/Cmd+C` the active item's. The panel shows the first 2,097,152 characters of a value's JSON text; when the value shown was cut short, Copy JSON, and `Ctrl/Cmd+C` on an item the cut runs through, read the value again, up to 8,388,608 characters, and past that the panel says "Too large to copy". `Escape` closes it, as do a press outside it and a filter, sort, selection or data change, and focus goes back to the grid with the cursor where it was. `F2` on a row still loading opens the panel once the row arrives, if the cursor and focus are still there. An open still waiting, for its row or for the panel's chunk, is dropped when the user moves on: the cursor leaves the cell, focus leaves the table, another panel opens, or a filter, sort, selection or the data changes. Inspectable cells carry `aria-haspopup="dialog"` and `aria-keyshortcuts="F2"`; the icon is drawn by the stylesheet and adds no element and no tab stop. The panel is a lazy chunk, loaded the first time a table opens it. `TableContainer.openValueInspector({ row, column })` opens it from code (`table.container`), on a row the grid has rendered with its values, and returns `false` for any other row, a NULL, or a column that is neither nested nor JSON; its strings are new `messages.values` keys (`inspectorTitle`, `copyJson`, …).
  - "Extract field → column" from the table. A nested or JSON column's header has an extract button, after its filter button and in the `F2` cycle, that opens a panel: a keyboard tree of the column's type (struct fields at any depth, a union's tag and members, a list's or array's length and element, a map's size and value), a field for each 1-based position or map key on the way to the part picked, a JSON path and a "Read as" choice for a part that is JSON or VARIANT, the new column's name, and the SQL it will read. Add column, `Enter` in a text or number field or `Ctrl/Cmd+Enter` adds it. The value inspector's "Add as column", "Add length as column", "Add size as column" and "Add tag as column" buttons, its row "+" and `Ctrl/Cmd+Enter` add the active node the same way. Either way the column goes right after its source as one undo entry, the cursor moves to it, it scrolls into view and the live region says "Column point_x added"; a failure shows in the panel that asked. An add still running is made once, however often it is asked for, and a panel opened again on its column says it is adding. Once the panel that asked is closed, the add still lands and is announced, but the cursor, the view and focus stay where the user went. Both are part of the `derivedColumns` UI, so `derivedColumns: false` removes them (`TableContainerOptions.extractColumns` on `/advanced`); the inspector still opens, and `actions.addNestedFieldColumn` works either way. `TableContainer.extractColumn(request)` is the same add from code, with the cursor and the announcement, and gives a request for an add under way that add's promise. The panel is a lazy chunk too, and new `messages.values` keys hold its strings (`extractTitle`, `addColumn`, …).
  - `actions.getCellValue(rowId, column, { signal })` reads one cell exactly, by its `__rowid__` (a number or a bigint): a list as an array, a struct as an object, a MAP as a `Map` with typed keys in order, a UNION as `{ [tag]: value }`, an integer inside as a number when exact and a bigint beyond 2^53, a `BIGINT`…`UHUGEINT` column's value as a bigint, DECIMAL and FLOAT values as numbers, dates, UUIDs, intervals and BLOBs inside as DuckDB's text. One query, which skips the query cache and runs ahead of queued chart and stats queries, though behind the grid's row fetches. It rejects with `QueryError` `COLUMN_NOT_FOUND` (also before any data is loaded: the schema is empty until then), `INVALID_ROWID` (also when no row has the rowid) or `QUERY_ABORTED`. New type: `GetCellValueOptions`.
  - `actions.addNestedFieldColumn(column, path, { name, extract, jsonLeaf })` adds a column that reads one part of a nested or JSON column: a struct's field, a list's element, a map's value, a union's member, a key or index inside JSON, or with `extract` a list's `'length'`, a map's size or a union's `'tag'`. It writes the expression (`"point"['x']`, `len("tags")`, `json_extract_string("doc", '$."a.b"[0]')`) and adds it as an ordinary derived column, with the chart, stats and filters of its type. The path is read against the column's type: struct fields by name (ignoring ASCII letter case) or 1-based position, list positions from 1, map keys, union tags, then JSON keys (matched exactly) and indexes from 0. The default name needs no quoting (`point_x`, `tags_length`, `doc_a_b_0`, with `_2` when taken); the column goes right after its source, past the extracts already made of it, so `point, point_x, point_y` stay together; one undo entry. It resolves `{ success: false, error }` for a path that does not fit, naming the step. New type: `NestedFieldColumnOptions`.
  - `valueType: 'text'` on point, set and not-set filters, and on their serialized forms. It compares the column's DuckDB text, `CAST(col AS VARCHAR)`, which is the text the grid shows, with each value as text: `{ type: 'point', column: 'tags', value: '[red, green]', valueType: 'text' }` matches the cell that reads `[red, green]`. `IS NULL` still tests the column itself. Sessions, presets and undo keep it, and undo tells a text filter from a value filter. On preset import, a range, point, set or not-set filter whose `valueType` is not the one its type reads (`'interval'` for a range, `'text'` for the others) is dropped, like a filter of an unknown type, and the rest of the preset imports; a preset left with no valid filter is skipped.
  - `NestedSummaryVisualization`, the header chart of nested columns (the default registry's `nested-summary` entry, priority 0), and its stats, `NestedColumnStats`: `kind: 'nested'`, the row and null counts, and `outline`, the type summary that `formatDefaultStats` writes, escaped, as line 2 (`x double · y double · tier varchar`). Both on `/advanced`, with the `NestedSummaryData` type; `statsKindForDataType('nested')` is `'nested'`.
  - `messages.values` says nested types in words, for the column header's accessible name (`typeList`, `typeArray`, `typeStruct`, `typeMap`, `typeUnion`, `typeJson`, `typeVariant`), and holds the value inspector's and the extract panel's strings. `messages.statistics.nonNullCategory` labels the non-null segment of the summary chart.
  - A value inspector or extract panel whose chunk does not download says so in the live region, "The panel could not be loaded. Reload the page to try again." (`messages.values.panelLoadFailed`), and the table emits an `error` event with `source: 'unknown'`: a `ConfigurationError` coded `CHUNK_LOAD_FAILED`, with `details.panel` (`'valueInspector'` or `'extractPanel'`) and the import's error as `cause`. The next open asks for the chunk again, though Chrome repeats the failure until the page reloads. A `TableContainer` built from `/advanced` hands the error to its new `onError` option.
  - `QueryOptions.priority` takes `'elevated'`, between `'high'` and `'normal'`: such a query runs after the queued viewport row fetches and ahead of queued chart, stats and other `'normal'` work. `getCellValue` and the value inspector's read use it, so a loop of reads leaves scrolling alone.

  **Changed**

  - A nested or JSON column's header shows a short outline of its DuckDB type: `[integer]`, `struct(3)`, `{varchar → integer}`, `float[768]`, `union(2)`, `json`, `variant`. It is cut with `…` when the column is narrower, and its title holds the full type. The header's accessible name says the type in words, "tags, list of integer", and the filter panel's type badge shows the same outline. Both said `string`.
  - A nested column's header chart is a summary: a bar of its non-null and null shares with the type outline under it (`{x, y, tier}`), and with filters on, the share of each that passes them. Each label's ink is picked against what shows under it, so a translucent `--dt-primary` or `--dt-accent` keeps it readable. It has no click-to-filter, brush or keyboard selection; a nested column is filtered from its filter panel.
    - **Before:** it was the value counts, which group the values by their text: 18 to 21 s on a 200,000-row `FLOAT[768]` column, with the worker, and so the grid, frozen meanwhile.
    - **Now:** it counts, with no GROUP BY and no cast of the values: `COUNT(*)` and `COUNT(c)`, which reads only the column's validity, over the table and, with filters on, over the rows passing them. The filters go in a `WHERE` clause, as in every other query, so a raw-SQL filter counts the rows the grid shows. That column takes 58 ms with a filter on. JSON columns keep the value counts.
  - CSV export and the clipboard's TSV write a nested value as standard JSON: `[56,3,91]`, `{"x":1.25,"tier":"bronze"}`, a MAP as an object in key order, a UNION as `{"tag":value}`, with every digit kept and `NaN` and `±Infinity` as `null`. They wrote a struct as `[object Object]`, and so did JSON export, as a string. JSON export now writes real arrays and objects: a MAP as an object keyed by each key's text, a UNION as `{"tag": value}`, an unnamed struct as an array, an integer inside past 2^53 as a string of its digits, and `NaN` and `±Infinity` as `null`. Both write `INTERVAL`, `BLOB`, `BIT`, `GEOMETRY`, `BIGNUM` and `ENUM` values as DuckDB's text, and a JSON column's value as its text, and both sort by value, as the grid does. Parquet export writes every column natively, as before.
    - A type that holds a VARIANT (`VARIANT[]`, `STRUCT(v VARIANT)`) is read through VARIANT. A UNION inside it then loses its tag and is its member's value, in exports, value reads and the inspector alike, and CSV and the clipboard write a MAP inside it as a list of `{"key": …, "value": …}` objects.
    - Parquet keeps a few types only in part: an ARRAY loads back as a LIST, a `HUGEINT` or `UHUGEINT` as a `DOUBLE`, an `INTERVAL` to the millisecond, and an `ENUM` inside a struct or a `BIT` inside a list as `VARCHAR`. A UNION or an unnamed STRUCT column exports, but its file does not load again, and a VARIANT inside a list or struct does not export.
    - A CSV or JSON export is built as one string, which a large nested column can make longer than the browser allows a string to be: a `FLOAT[768]` value is some 15,000 characters of JSON, so a few tens of thousands of rows of one pass the limit. Export such columns to Parquet.
  - Filter chips show each value up to 60 characters, cut between graphemes with `…`, and the chip's title holds each value whole. A nested value's whole text was the chip's text, which a screen reader read out in full.
  - A Parquet source holding JSON, as a column of its own or inside a list, struct or map, loads DuckDB's `json` extension with the table, so its cells and filters read the same from the first query. JSON inside a list reads `[1, NULL, null]`, where DuckDB writes `[1, NULL, 'null']` until the extension is loaded. An exact filter on a JSON column added without `valueType: 'text'` refuses text that is not JSON from the start, where it used to match nothing until the first JSON read and then fail every grid query. DuckDB-WASM fetches the extension from DuckDB's extension repository, as it already did for a JSON source; where it cannot, the table loads as before.

  **Fixed**

  - A list or fixed-size array column (`INTEGER[]`, `VARCHAR[3]`, …) no longer leaves rows loading for good.
    - **Before:** the worker could not send a list value to the page, and the query waited for a reply that never came. On a wide table, dragging the horizontal scrollbar to the list columns blanked every body cell, and no scroll brought them back. `loadData` on a JSON file with an array field in its first screen never resolved. `bridge.query`, `actions.getColumnValues` and the CSV, JSON and clipboard exports hung the same way on a list column.
    - **Now:** list values reach the page as arrays: `bridge.query` returns `BIGINT[]` items as numbers and `STRUCT(…)[]` items as objects, and the exports and `getColumnValues` read list columns without hanging.
  - Nested columns (lists, arrays, structs, maps, unions, VARIANT) show in the grid as DuckDB's text for them: `[56, 3, 91]`, `{'x': 1.25, 'y': 0.58, 'tier': bronze}`, `{k1=1, k2=2}`. Sorting a nested column still orders by value.
    - **Before:** a struct cell showed `[object Object]`, and so did a BLOB, BIT, GEOMETRY or BIGNUM cell; and an ENUM cell was empty, its values read as `null`.
    - **Now:** each shows DuckDB's text, bounded in what it shows and in what DuckDB formats for it. A list, a map, or an array of more than 32 items shows its first 32 and then how many more: `[1, 2, …, 32, … +968]`, `{k1=1, … +568}`. DuckDB formats only the items a cell shows, and no more than the first 1,001 of each list, array or map inside a value, so a long list inside a value costs little: a 128-row block of `STRUCT(id BIGINT, v DOUBLE[])` with 200,000-item lists takes 34 ms. A union, a VARIANT and a map's keys are formatted whole. Text past 1,000 graphemes is cut and ends `…`, only when something was cut, and never inside an emoji. A BLOB shows its first 256 bytes, then `… +N`. DuckDB writes a byte that is not printable ASCII as four characters (`\x89`), and when that makes the text longer than 1,000 characters, the cell shows the whole bytes that fit, 250 to 256 of them, and `…`, without the count. A 128-row block of a `FLOAT[768]` embedding column is about 50 KB, where its whole text was 1.18 MB.
  - A VARIANT column no longer fails what reads it. A table with one failed every row fetch, and `getColumnValues`, the CSV, JSON and clipboard exports, and the validation of a derived column whose expression is a VARIANT failed too, all with `Unsupported Arrow type VARIANT`.
  - An "exact" filter on a nested column, set from its filter panel, compares the value's text (`valueType: 'text'`), and matches the cell that shows that text.
    - **Before:** DuckDB cast the text to the column's type. Text that did not read as a list, struct or map was a Conversion Error that broke the grid's queries until the filter was removed; a UNION found only the member the text read as (`0` matched the text `'0'`, not the integer `0`, though both show `0`); and a VARIANT failed on values of any other type.
    - **Now:** every value matches by its text, as the pattern modes already did.
  - An "exact" filter on a JSON column, set from its filter panel, compares the text too.
    - **Before:** an exact filter on a JSON column with text that is not JSON was a Conversion Error (`Malformed JSON`) that broke the grid's queries.
    - **Now:** the filter panel compares the text, which is how valid JSON compared anyway: `{"a": 1}` matches only that spacing. A filter added in code needs `valueType: 'text'` for this. One saved without it, on a JSON column of the table, gets it when a preset loads it, imported or not, and when a session restore brings it back, undo and redo entries included, so a filter saved by 0.8 matches the rows it matched.
  - `bridge.query` returns STRUCT and MAP values intact. A field or key named `size` read as the entry count; one named `toJSON` or `constructor` as a function, which the worker could not post; `__proto__` was lost, or became the object's prototype; an unnamed STRUCT's fields, all named `''`, overwrote one another or made the query fail; and a STRUCT with `months` and `days` fields turned into interval text. An unnamed STRUCT now arrives as an array, and a BLOB as a `Uint8Array` of its own bytes, not a view of the whole result batch. `WorkerBridge.query`'s documentation says what Arrow still loses, `DECIMAL`, `HUGEINT` and `INTERVAL` values inside a nested value, which `CAST(to_json(c) AS VARCHAR)` reads exactly, and a VARIANT, or a value holding one, which cannot cross Arrow at all: select a VARIANT as `CAST(c AS JSON)`, or read it with `getCellValue` or `getColumnValues`.
  - A table with numeric `months` and `days` columns no longer shows `null` in every cell. Each of its rows was taken for an interval value and turned into text such as `1 year 1 month 1 day`.
  - `ENUM` values read through `bridge.query`, on their own or inside a LIST or STRUCT, are no longer `null` in a query's result. A single `SELECT`, `WITH`, `FROM` or `VALUES` query whose result holds one is read again through DuckDB's query path that carries ENUM dictionaries; that second read cannot be cancelled. Any other statement runs once, so that it does not take effect twice, and its ENUM values stay `null`: an `INSERT`, `UPDATE` or `DELETE … RETURNING`, several statements in one text, and a query that calls `nextval` (one called through a view or a macro is not seen, and advances its sequence twice). `CAST(e AS VARCHAR)` reads an ENUM's text in one run.
  - A worker error whose code is not a string, such as a `DOMException`'s number, now rejects its query with a `QueryError` whose code is `QUERY_RUNTIME`. The bridge threw `code.startsWith is not a function` instead, and the query stayed pending for good. An error reply the bridge cannot read at all rejects with `WORKER_PROTOCOL_VIOLATION`.
  - A derived column whose name differs from another column's only in letter case is refused.
    - **Before:** `LABEL` added beside `label` was accepted, the derived columns' VIEW renamed it `LABEL_1`, and reads of `"LABEL"`, the grid's included, returned `label`'s values, since DuckDB matches names ignoring case.
    - **Now:** `addDerivedColumn`, `updateDerivedColumn` and `addNestedFieldColumn` compare names as DuckDB does, ignoring the case of ASCII letters, and resolve `{ success: false, error }` with `already exists as "label"`. The add-column dialog, the edit panel and the extract panel say so as you type: `PRICE` beside `price` shows "A column named "price" already exists". A rename that changes only the case of a column's own name is still allowed, and `__rowid__` is reserved in any case.
  - A derived column on an empty table gets its expression's type. It was `VARCHAR` whatever the expression: the type was read from the first row, and there was none.
  - The memory check before a Parquet load sizes nested columns from how DuckDB stores them.
    - **Before:** every nested value counted 40 bytes, so a `FLOAT[768]` column was estimated at 3% of its size and a table that could not fit was loaded anyway. A `VARCHAR[]` or `JSON[]` column, or a JSON column read from Parquet, also failed the sample that measures text, and every text column then counted 8 bytes.
    - **Now:** lists, arrays, structs, maps, unions and VARIANT are sized from DuckDB's storage layout, with the items of each list or map and the length of each text inside them sampled on their own, so a struct holding a short list of long text beside a long list of ids is sized list by list. An embedding table is estimated within 1% and a table of `VARCHAR[]` and long text within 2%; VARIANT errs high.

  **Changed (breaking)**

  - Nested columns report `type: 'nested'`, not `'string'`.
    - **Before:** filters, the column header, the stats and the charts treated lists and structs as text, and a custom visualization or stats panel whose `isApplicable` accepted `'string'` was built for nested columns too.
    - **Now:** such a registration no longer receives them. Accept `'nested'` as well, or test with `isNestedType`, to keep them; JSON columns are still `'string'`. TypeScript code that switches over `DataType` exhaustively needs a `'nested'` case, and so does a switch over a stats panel's `stats.kind`, since `ColumnStatsData` gains `NestedColumnStats`.
  - `getColumnValues` returns every value exactly, some in a new form: a MAP as a `Map`, a UNION as `{ [tag]: value }`, and a `TIME WITH TIME ZONE` or `TIME_NS` value as DuckDB's text.
    - **Before:** values came as Arrow carries them. A MAP came as a plain object, a UNION as its member's value, and a `TIME WITH TIME ZONE` or `TIME_NS` value as a number, of microseconds or nanoseconds since midnight, a time zone's offset dropped. A `DECIMAL` inside a struct read as a meaningless number (`1.25` as `6.2e-322`), and so did a `HUGEINT`; an `INTERVAL` came as numbers that do not hold it, `ENUM` values as `null`, and a VARIANT column failed the query. A `BIGINT` past 2^53 was rounded before it reached the `BigInt64Array`, and a `UINTEGER` past 2^31 − 1 turned negative in an `Int32Array`.
    - **Now:** a nested column is read as exact JSON text and its values returned as `getCellValue` returns them: arrays, objects (an unnamed struct as an array), a `Map` for each MAP value, `{ [tag]: value }` for a UNION, integers as numbers when exact and as bigints beyond. `BIGINT`, `UBIGINT`, `HUGEINT` and `UHUGEINT` keep every digit: a `BigInt64Array` when every value fits one, else an `unknown[]` of numbers and bigints. A `UINTEGER` past 2^31 − 1 gives an `unknown[]` of numbers. A `DECIMAL` is the double nearest its value. `INTERVAL`, `ENUM`, `BIT`, `BIGNUM`, `GEOMETRY`, `TIME WITH TIME ZONE` and `TIME_NS` values are DuckDB's text: `'1 year 2 months 3 days'`, `'POINT (1 2)'`, `'03:04:05+02'`, `'03:04:05.123456789'`. A `BIGINT`-family column is now read as text and parsed, which is slower than reading numbers, and a nested column's values skip the query cache.
  - If you self-host the worker script (`bridgeOptions.workerUrl` or `workerFactory`), copy the new worker file when you upgrade: the fixes to `bridge.query` results above are made in it, and so is the load of DuckDB's `json` extension with a Parquet source that holds JSON.
  - Offline, or under a CSP that blocks DuckDB's extension repository, serve DuckDB's `json` extension yourself when your data has nested columns. `getCellValue` and `getColumnValues` on a nested column, the value inspector, and CSV, JSON and clipboard exports that include one read its values as JSON, through the extension; 0.8 read them as Arrow carries them, without it. The CSP and offline guide says how to serve it.

  **Migration**

  - A custom visualization or stats panel registered for `'string'`, or a switch over `DataType`, that handled lists and structs: see [Nested and `TIME_NS` columns have types of their own](./docs/migration-guides/from-0.8-to-0.9.md#1-nested-and-time_ns-columns-have-types-of-their-own).
  - Code that reads MAP, UNION, `TIME WITH TIME ZONE` or `TIME_NS` values with `getColumnValues`: see [`getColumnValues` returns MAP, UNION and time values in new forms](./docs/migration-guides/from-0.8-to-0.9.md#2-getcolumnvalues-returns-map-union-and-time-values-in-new-forms).
  - A self-hosted worker file, or an offline or strict-CSP deployment with nested data: see [Self-hosted workers and offline deployments](./docs/migration-guides/from-0.8-to-0.9.md#3-self-hosted-workers-and-offline-deployments).
- e580a24: `VisualizationFactory`, deprecated since 0.3.1, is removed from `/advanced`: register custom charts on a `VisualizationRegistry`, or on the shared `defaultVisualizationRegistry`.

  **Changed (breaking)**

  - `@jeyabbalas/data-table/advanced` no longer exports `VisualizationFactory`. Its static methods forwarded to `defaultVisualizationRegistry`, a root export that has every one of them: `register`, `unregister`, `create`, `isApplicable`, `getRegisteredTypes` and `resetToDefaults`. The type predicates (`isNumericType`, `isDateType`, `isTimeType`, `isCategoricalType`, `isIntervalType`, `isNestedType`, `needsVisualization`) stay on `/advanced`, and `VisualizationRegistry`, `defaultVisualizationRegistry` and the `VisualizationRegistration` and `VisualizationConstructor` types at the root.

  **Migration**

  - Calls to `VisualizationFactory.*`: replace `VisualizationFactory.` with `defaultVisualizationRegistry.` and import it from `@jeyabbalas/data-table`; see [`VisualizationFactory` is removed](./docs/migration-guides/from-0.8-to-0.9.md#5-visualizationfactory-is-removed).
- 3506285: A `TIME WITH TIME ZONE` cell keeps its offset, and a `TIME_NS` column loads as `type: 'time'` with every digit shown.

  **Fixed**

  - A `TIME WITH TIME ZONE` cell shows DuckDB's text, offset kept: `14:05:06+05:30`, `14:05:06.5-08`. It showed the time alone, `14:05:06`. A `TIME` cell still shows to the millisecond.

  **Changed (breaking)**

  - A `TIME_NS` column loads as `type: 'time'`, not `'string'`, so it gets a time column's chart, stats and filter controls, and its cell shows DuckDB's text with every digit, `03:04:05.123456789`, where it showed the nanoseconds since midnight as a number, `11045123456789`. A custom visualization or stats panel whose `isApplicable` accepts `'string'` no longer receives it; accept `'time'` as well to keep it.

  **Migration**

  - A `'string'` registration, or code reading `ColumnSchema.type`, that handled `TIME_NS` columns: see [Nested and `TIME_NS` columns have types of their own](./docs/migration-guides/from-0.8-to-0.9.md#1-nested-and-time_ns-columns-have-types-of-their-own).
- 762fc54: A `TIME WITH TIME ZONE` column gets its histogram and the time range in its stats line, and a `TIME` column holding `24:00:00` gets its histogram.

  The chart read the minimum and maximum from DuckDB's text, which it could not parse with an offset (`23:00:00+05:30`) or at `24:00:00`, so it drew no bars: a column with nulls showed only its null bar, and the stats line showed no range. It now takes them from DuckDB as numbers, `EXTRACT(EPOCH …)`, as its bars always did. A `TIME WITH TIME ZONE` value is charted at its time of day as written, the offset ignored: `01:30:00+05:30` is in the 1am bar, and a column of such values reads `01:30:00 – 24:00:00`. Its brush and its filter-panel range compare the same way, through the new `valueType: 'time'` on `RangeFilter`, which compares `CAST("t" AS TIME)`. Compared as `TIME WITH TIME ZONE`, `'01:30:00'` takes the offset of DuckDB's session time zone and rows compare by instant, so a brush over three bars could match one of their rows. Give a range you add with `addFilter` on such a column `valueType: 'time'` yourself; without it the range compares instants, and the chart draws no brush for it.

  A range filter on such a column restored from a session or loaded from a preset gets `valueType: 'time'` when it has none and both its bounds are times without an offset (`'01:30:00'`), as the panel and the brush write them; one whose bounds carry an offset (`'20:00:00+00'`) keeps comparing instants. A restored or loaded range filter whose column is not `TIME` or `TIME WITH TIME ZONE` loses a `valueType: 'time'`, which would make every query fail.

  `24:00:00` is counted in the day's last bar, and a brush over that bar takes it in (`"t" <= '24:00:00'`). A brush over the last of a column's equal-width bars takes in the maximum's fraction of a second: it ends at `'20:00:01'` for a maximum of `20:00:00.7`, where `'20:00:00'` left that row out. The last hour's bar reads `11pm - 12am`, not `11pm - 12pm`. A `TIME_NS` column's earliest value is no longer left out of its bars when it has digits past the microsecond (`00:00:00.000000001`), and a column of one value with a fraction of a second (`12:30:00.5`) keeps its bar once a filter is on.
- c223b5e: Header charts are built only for the columns near the view, and a chart's brush or selection no longer outlives the filter it made: `setOnFilterRemove` now fires for every way a filter can be dropped.

  **Changed**

  - Column-header charts are built only for columns near the view. A chart is created when its header scrolls within 200 px of the visible header row and removed once the header is 400 px away, and a filter change refreshes only the charts that exist. A column scrolled into view later gets its chart built with the filters in force then. On a 50,000-row × 1,000-column Parquet file in Chrome, `loadData` drops from 20.4 s to 6.2 s (2,004 queries to 22), a filter from 4.4 s to 0.5 s, and hiding a column from 20.6 s to 2.2 s.
  - `loadData`, and `await createDataTable({ source })`, now wait for the charts in view to draw their first data rather than every column's. In a hidden tab they don't wait for charts, and in a page the browser isn't rendering, such as a hidden iframe, they stop waiting after one second. Without `IntersectionObserver` (jsdom, for example), every column's chart is built at once, as before.
  - A custom visualization is now constructed each time its column comes within reach, and destroyed when the column leaves. Header rebuilds still re-create the ones near the view. One that throws in its constructor is reported once and not tried again until the next header rebuild. A custom stats panel gets `update(null)` again when its column's chart is removed.
  - **`setOnFilterRemove` fires once per column that loses its filter, from every path that can drop one**: `removeFilter` (and so the chips, the filter panel, `removeRawSQLFilter`, and a chart clearing its own brush or selection), `clearFilters`, `loadFilterPreset` for columns the preset does not carry forward, plus the `undo` / `redo` / `resetToInitial` / derived-column paths that already fired. It is called synchronously once the signals have settled, so reading `state.filters` inside the callback shows the post-removal list.

    The documented contract was always the broad one ("called when a filter chip is removed"). The code implemented a narrower one: `StateActions.notifyRemovedFilters` was reachable only from `undo`, `redo`, `resetToInitial` and the derived-column paths. `removeFilter` and `clearFilters` — which is to say the filter chips, the filter panel, and a chart clearing its own selection — never called it, so anything keyed to a filter went stale the moment a user removed one by hand.

  - **It still does not fire when a filter is merely replaced** — `addFilter` over a column that already has one, or a preset that hands that column a different filter. The column still has a filter, so state keyed to it is still live. Removal is judged per column, not per filter.
  - **`removeFilter` and `clearFilters` are now idempotent.** Asking to remove a filter that is not there writes nothing, notifies no subscriber, and pushes no undo entry; previously it set `state.filters` to a fresh array with identical contents, which woke every subscriber and cost a full filter cycle, and it recorded an undo step that made the first `Ctrl+Z` look broken. `clearFilters` still resets `filteredRows` to `totalRows` unconditionally — that repairs the count whether or not there was anything to clear.

    This is what makes the wider callback safe rather than merely correct: clearing a chart's brush calls `onFilterChange(null)`, which the crossfilter coordinator routes straight back into `removeFilter` while the removal that triggered it is still unwinding. Without idempotence every chip click would have cost a duplicate filter cycle and a dead undo step, and clearing *n* filters would have cost *n* of each.

  **Added**

  - `InteractionManager.replaceVisualization(columnName, viz)` points a column's brush or selection at another visualization without moving it on the Escape stack. Escape now still clears the most recent brush or selection when its column has scrolled out of view.

  **Fixed**

  - A chart's brush or selection is now always drawn from its column's filter. Hiding, showing, pinning or reordering any column used to put back a saved brush or selection, which after the filter was removed with its chip or Clear all drew a brush that no longer filtered anything. For example: drag a brush on a histogram, remove the resulting filter from its chip, then hide any column. The header row rebuilt, the chart was re-created, and the brush came back, with the stats slot reading `60,000 rows` on line one and `24,271 rows (40.5%)` underneath.
  - `loadData` no longer resolves before the charts of a header rebuild that happens while it waits, such as a column change during the load.

  **If you registered `setOnFilterRemove`**

  On `table.actions`, don't: the callback has one slot, and the table fills it to clear its charts' brushes and selections, so registering your own replaces that handler. Listen to the `filterChange` event instead.

  On a `StateActions` you built yourself, you will now see calls you did not see before — one per column, on paths that previously stayed silent. Handlers should be idempotent and cheap: the callback fires synchronously inside the removal, and one user action can produce several calls. Removing a filter from inside the handler is safe.

  Nothing else about removing filters changes. Filters, chips, presets, undo and redo behave as before; only the notification and the two no-op cases are different.
- 28b4062: A Parquet `File`, `Blob` or URL is read from disk as the table is built, not copied into memory first, and a load that will not fit rejects before it starts, with `LOAD_MEMORY_EXCEEDED`.

  **Added**

  - `LoadError` code `LOAD_MEMORY_EXCEEDED`. A Parquet load that will not fit in browser memory now rejects before anything is loaded. The message names the check that failed — the table's share of DuckDB's free memory, or the load's peak against the 4 GiB WebAssembly limit — with its numbers, which `error.details` also carries (`check`, `neededBytes`, `availableBytes`, plus the estimated size, the memory limit, and the memory other tables already hold). If DuckDB still runs out partway through, the load rejects with the same code, `details.stage: 'load'`, and DuckDB's own message in `error.details.duckdbMessage` and at the end of `error.message`, and the partly built table is dropped. Such loads used to fail late with a raw DuckDB "Out of Memory" message under `LOAD_PARSE_FAILED`.

  **Changed**

  - A Parquet `File`, `Blob`, or URL is no longer read into memory before loading. DuckDB reads the file from disk as it builds the table, so the file no longer has to fit in memory alongside it. A 1.1 GB file of 200,000 rows × 1,000 columns now loads in about 11 seconds in Chrome. Copying the file into memory first, as 0.8 did, ran out of memory at 1,000 columns of random data somewhere between 150,000 and 200,000 rows. Typical files load about as fast as before; near the memory limit, or with very large row groups, a file is read a column chunk at a time, two to four times slower. A Parquet `ArrayBuffer` is still copied into memory whole, so pass a `File` or `Blob` for large files.
  - `table.loadData`, `actions.loadData`, and `WorkerBridge.loadData` accept a `Blob` directly. The facade used to convert a `Blob` to an `ArrayBuffer` first.

  **Fixed**

  - A load that fails no longer leaves the previous table in DuckDB for good. The next successful load, or `destroy()` over a shared `WorkerBridge`, drops it.

  **Changed (breaking)**

  - If you self-host the worker script (`bridgeOptions.workerUrl` or `workerFactory`), copy the new worker file when you upgrade. The main thread now posts a Parquet `File` or `Blob` to the worker as is, and an older worker file cannot read it, so every Parquet load from a `File`, `Blob`, or URL fails.

  **Migration**

  - A self-hosted worker file: copy the new one; see [Self-hosted workers and offline deployments](./docs/migration-guides/from-0.8-to-0.9.md#3-self-hosted-workers-and-offline-deployments).

### Patch Changes

- b4ad31d: A `TableBody` used without `TableContainer` refetches its rows when the schema changes, so an edited derived column no longer shows its old values.

  - A `TableBody` used without `TableContainer` (from `/advanced`) fetches its rows again when the schema changes. Editing a derived column's expression used to leave the values fetched before it on screen.
- 807818c: Requests to the DuckDB worker reject with `WORKER_CRASHED`, `WORKER_PROTOCOL_VIOLATION` or `WORKER_TERMINATED` when the worker fails or is terminated, instead of waiting for good, and a table whose worker fails reports it once and stops fetching rows.

  - A request to the DuckDB worker no longer waits for good on a reply that will never come:
    - An error the worker does not catch, during init or later, now rejects every pending request with a `WorkerInitError` whose code is `WORKER_CRASHED`, and terminates the worker. Every later call rejects at once with the same code, instead of being posted to a worker that will not answer, until `bridge.initialize()` starts a new one. Tables sharing the bridge all get this error.
    - A message from the worker that cannot be deserialized (`messageerror`), or that has no string id, rejects every pending request with `WORKER_PROTOCOL_VIOLATION`, since there is no telling whose reply it was, and cancels them in the worker, which carries on. A load rejected this way may still have created its table in DuckDB.
    - A result reply without its payload rejects its request with `WORKER_PROTOCOL_VIOLATION`.
    - A request whose payload cannot be cloned, such as a detached `ArrayBuffer`, still rejects with the clone error, and no longer leaves its entry and its abort listener behind.
    - `terminate()` while `initialize()` waits for the worker now rejects it at once with `WORKER_TERMINATED`, instead of leaving it to time out 30 s later.
    - A worker script that fails to load now says so, with its URL when the bridge was given one, instead of "Worker error: undefined".
  - A table whose worker fails reports it once, as an `error` event with `source: 'query'` and code `WORKER_CRASHED`, and stops fetching rows. It drops the errors that follow from it, those of the charts, panels and loads that fail after it, which carry the failure in their `cause` chain; a failed load still rejects and fires `loadError`. The data is gone with the worker: destroy the table and create it again, which starts a new one.
- 529e430: Header histograms stay blank until their data arrives, instead of showing "No data" first.

  - Header histograms no longer show "No data" before their first query returns. Every histogram built at load, or as its column scrolled into view, showed it until its data arrived, which on a large table could take seconds. A chart's area now stays blank until its data lands, and "No data" appears only for a column with no values and no nulls.
  - A histogram whose query fails now stays blank, as value counts already did, instead of showing "No data". The error still reaches the `error` event with `source: 'visualization'`.
- dff2e7d: Pinned columns no longer fall out of the pinned block or off their offsets when a column is shown, hidden, resized, reordered or pinned, or a session is restored.

  - Showing a hidden column no longer puts it in front of a column pinned while it was hidden. It went back next to the neighbours it had when hidden; if one of them had been pinned since, the restored column landed before the pinned block, the pinned divider cut through it, and `aria-colindex` stopped ascending along the header row (3, 1, 4). An unpinned column now goes after the pinned columns, and a pinned one back to its place in pin order among them.
  - A column shown back next to its old neighbours also moves there in `columnOrder` when a reorder since then had filed it elsewhere, so `visibleColumns` always follows `columnOrder`. `aria-colindex` is numbered from `columnOrder` and could descend after such a show.
  - `setColumnOrder` keeps the pinned columns first, hidden pinned columns included.
    - **What went wrong:** an order that put a pinned column after an unpinned one left it sticky at the left edge over another column, and out of step with the pinned divider.
    - **How it happened:** besides code calling `setColumnOrder`, dragging or moving a column to the front with the keyboard while a pinned column was hidden did it. Pinning another column then put it after the moved one.
    - **The pinned columns' order:** they keep the order given, and a pinned column hidden and shown again goes back to its place among them.
  - Pinning or unpinning a column, and `setColumnOrder`, change `pinnedColumns`, `columnOrder` and `visibleColumns` in one update, so a subscriber to any of them sees the others already updated. A `pinnedColumns` subscriber no longer sees the pinned column outside the pinned block, and a `TableBody` used directly no longer fetches its rows again on a pin change.
  - `toggleColumnPin` ignores a column name the table does not have. It pinned it and added it to `columnOrder`, where the phantom shifted every later column's `aria-colindex`. A stale pinned name is unpinned without being added.
  - A restored session keeps the pinned columns first too, and shows its columns in the order the table last showed them, with hidden ones kept beside their old neighbours.
    - **Undo and redo:** the entries saved with the session get the same fix.
    - **Old sessions:** sessions saved before the column actions kept pinned columns first could restore a pinned column out of place, or undo back to one, with `aria-colindex` descending along a row. A pinned column in such a session now moves into the pinned block.
  - Hiding a pinned column no longer leaves the pinned columns after it offset by its width. The next pinned column stuck that far from the left edge, over the column beside it, and the pinned divider sat past the pinned block. With every pinned column hidden, the divider no longer stays on screen.
  - Resizing a pinned column moves the pinned columns after it, and the divider, with it. They kept their old offsets, so when scrolled sideways they overlapped the resized column or left a gap beside it.
  - Pinned columns are offset in the order they appear. The order they were pinned in was used instead, which differs once `setColumnOrder` has moved them.
  - Keyboard navigation counts only visible pinned columns in the width of the pinned block, matching where the pinned columns are now drawn. Counting hidden ones scrolled a column that much too far.
  - A column whose stored width is not a finite, non-negative number, for example from `setColumnWidth` or a restored session, is drawn 150 px wide in both the header and the body. The browser dropped the invalid width and left whatever width the element had before. Stored widths are drawn rounded to whole pixels.
- a2105fe: A column width under 50 px is drawn 50 px wide, which keeps the cells after it in line with their headers.

  **Changed**

  - A column width under 50 px is drawn 50 px wide, the same minimum as resizing by drag or keyboard. Only `setColumnWidth` or a restored session can set such a width. A cell cannot be narrower than its padding and border, so a smaller width took more room than it said. With rows rendering only some columns, that left the cells after it out of line with their headers.
- b4ad31d: `setColumnOrder` no longer puts a column in the order twice when its name is given twice.

  - `setColumnOrder` counts a column name given twice once, at its first place. A repeated name used to put the column in the order twice.
- 01b1c4c: `CrossfilterCoordinatorOptions` is now exported from `@jeyabbalas/data-table/advanced`, beside `CrossfilterCoordinator`.

  It types the constructor's last argument, `{ onFilterCycleComplete? }`, which code could pass but not import by name.
- 24b2ed2: Keys that act on the keyboard cursor scroll it into view first, so `F2`, `Shift+F2`, `Enter` and `Space` no longer act on a column or row out of sight.

  - Keys that act on the keyboard cursor now scroll it into view. Once the user had scrolled away from the cursor with the mouse, `F2` put focus on a header button out of sight, `Shift+F2` opened column layout mode on a column nobody could see, and `Enter` or `Space` sorted a column, or `Enter` selected a row, off-screen.
  - In column layout mode (`Shift+F2`), widening a column at the right edge no longer pushes it out of view, and `Escape` after moving a column scrolls back to where the column returns.
  - A column wider than the table's view no longer jumps between its two edges on every key press that keeps the cursor on it; the view shows the column's start and stays put.
- 3506285: A derived column whose expression does not give one value per row, such as `unnest(tags)` or a bare `sum(price)`, is refused, and a derived-column change that fails leaves everything as it was.

  - A derived column whose expression does not give one value per row is refused with `EXPRESSION_INVALID`, and the message says what to write instead.
    - **Before:** validation bound the expression alone, which takes both kinds. `unnest("tags")`, and a macro over it such as `generate_subscripts`, gave the VIEW a row for each element and none for an empty list, with `__rowid__` repeated: the grid's blocks stayed placeholders and a filtered count read `3 / 2 rows`. A bare aggregate such as `sum(price)` passed validation but not the VIEW build, and stayed in the list of derived columns, so every later add, extract and removal failed until an undo, a redo or a new load.
    - **Now:** validation binds the expression as the VIEW will. An `unnest` asks for a list function such as `list_transform`, or a subquery; an aggregate asks for a window, `sum(x) OVER ()`. Window functions, list comprehensions, lambdas and an `unnest` inside a subquery still work. A saved session, an undo or a redo that holds such a column leaves it out, with a console warning.
  - Every derived-column change is all or nothing. When an add, an edit, a replacement or a removal fails, the derived columns and the VIEW are as they were.
  - Editing a vector column no longer breaks the VIEW. An update dropped the column's helper table before it checked the new definition, so values of the wrong length, or any edit of a vector column into an expression, left the VIEW reading a table that was gone, and every query failed. An update or a replacement now makes its new helper table beside the old one, and drops the one no column reads once the VIEW is built.
- c3161a7: Derived-column changes, `undo`, `redo`, `resetToInitial` and `loadData` run one at a time, in call order, so one started before another has landed no longer interferes with it.

  **Fixed**

  - Derived-column changes no longer interfere when one starts before another has landed. Adds, edits, replacements and removals, `undo`, `redo`, `resetToInitial` and `loadData` now run one at a time, in call order, and each validates against the columns the one before it left. Previously a removal landing while a vector add was still inserting could leave `state.tableName` naming a VIEW not yet created, an edit could drop a column added while it ran from `state.schema`, and an undo pressed during an add undid the entry below it.
  - An undo pressed while an add runs now waits for the add and undoes it. An edit made while a derived-column change runs, such as a filter added during a slow vector add, keeps its own undo entry.
  - A derived-column change, undo, redo or reset that is still waiting or running when `loadData` or `clearSession` is called no longer applies to the new or emptied table. An add or update resolves `{ success: false }`, a replacement resolves a `NOT_FOUND` error, a removal rejects with one, and an undo, redo or reset resolves `false`. `loadData` also waits for the previous data's derived-column tables to be dropped before it resolves, and `clearSession` now drops them too.
  - An `undo`, `redo` or `resetToInitial` called while a load is under way now resolves `false` instead of acting on the session the load restores.

  **Changed**

  - A second add of a name that an earlier add is still adding now waits for that add and gets `Column name "X" already exists`. The same applies to a rename to that name.
- 56d3fae: A restored session whose filters or sort name a derived column restores them with that column, and a saved session that cannot be read no longer makes the load reject.

  - A restored session whose filter or sort names a derived column now counts and reads its rows once that column is back. The filters, sort and column layout are restored in one change with the derived columns. Before, they were written first, so the filtered-row count and the first row reads ran against the base table, which lacks the column, and failed. With `visualizations: false` nothing counted again, and the rows past the true count stayed placeholders.
  - A restored session none of whose derived columns can be rebuilt, for example because an expression names a column the data no longer has, no longer keeps filters, a sort or columns that name them.
  - A saved session that cannot be read no longer makes the load reject. The load logs a console warning and goes ahead without the session, and whatever part of it was already written is taken back. Before, a snapshot with malformed fields rejected the load when it had no derived columns, and was reported as a derived-column failure when it had some.
  - A derived column that a restored session cannot rebuild no longer leaves its header tooltip behind for a later column of the same name.
- 3506285: A derived column's filters are dropped when an edit or a replacement changes its DuckDB type, unless both types are integers or both are DECIMALs, so a filter made for the old type no longer makes every query fail.

  - Editing or replacing a derived column drops its filters whenever its DuckDB type changes, unless both types are integers or both are DECIMALs, which DuckDB compares by value.
    - **Before:** the filters went only when `ColumnSchema.type` changed. An edit from `json_extract_string` to `json_extract`, `VARCHAR` to `JSON`, kept a set filter `['active']` from a value-count bar, which DuckDB then read as JSON, and every grid, count and chart query failed with `Malformed JSON` until the chip was removed. A change to `BIT`, `BIGNUM` or `GEOMETRY` failed the same way, and a STRUCT made a LIST, or `INTEGER[]` made `BIGINT[]`, kept filters made for another shape.
    - **Now:** `DOUBLE` made `FLOAT`, `TIMESTAMP` made `TIMESTAMP WITH TIME ZONE` and any change between nested types drop the filters too. `INTEGER` made `BIGINT`, or `DECIMAL(12,3)` made `DECIMAL(13,4)`, keeps them.
- 9a6ca83: The docs now say what `createDataTable` does with `source`, how a string source is read and what `ProgressInfo` holds.

  - `createDataTable`'s documentation now says what it does with `source`: it awaits that first load, and the first fetches of its rows and of the charts in view, and if the load fails, it tears down the table it mounted, as `destroy()` would, then rejects with the load's error. The API reference and AGENTS.md said the initial load was not awaited. The `tableName` and `sourceFormat` options now say they apply to `source` only, and the docs that recommend loading with `loadData()` instead pass them to it.
  - The loading guide's rules for string sources: a string is fetched when it looks like a URL or path (a scheme, `//`, `/`, `./` or `../`), loaded inline when it spans lines or starts with `[` or `{`, and otherwise rejected with `SOURCE_AMBIGUOUS`. It said any string not starting with `http` was parsed as CSV or JSON.
  - The loading guide's `ProgressInfo` details: `percent` runs 0–100 (it said 0–1), and the worker's stages are `reading`, `parsing` and `indexing` (it listed `analyzing` too).
- 8caa5d2: A column dragged by its handle drops where the pointer is after the table scrolls beneath it.

  - A column dragged by its handle now drops where the pointer is after the table scrolls beneath it. Wheeling or swiping sideways with the button held takes a column somewhere out of view; letting go without moving the pointer used to drop it where the pointer had been before the scroll, usually right back where it started. The drop indicator now stays under the pointer as the headers scroll, including in a table inside a shadow root.
- 67e4dd1: A dragged column lands where the drop indicator shows, also over the pinned columns and in a scaled table, and a drag ends without a drop when its button is released outside the browser.

  - A column let go over the pinned columns, while the table is scrolled sideways, now lands at the pinned block's edge, before the first unpinned column in view. It used to land among the columns scrolled out of view beneath the pinned block, wherever the pointer met their hidden headers, and so vanished from view. Drops are now found from the column layout and the header scroll rather than from header positions, and the drop indicator marks where the column will land.
  - A drag whose mouse button is released outside the browser, after switching to another window, now ends without moving the column. It stayed alive, with its indicator following the pointer, until the next click anywhere dropped the column there. A drag also ends, without a drop, when the window loses focus, the page is hidden or the browser cancels the pointer.
  - The drop indicator now marks the right place in a table inside a scaled element, under a CSS `transform` or `zoom`. It was placed in screen pixels inside the scaled header row, far from the gap it marked.
- 86d8517: The SQL editors in the add-column dialog, the column edit panel and the expression filter take their placeholder and accessible name from `messages`, and hand both to an `editorFactory`.

  - The two derived-column editors showed `Enter SQL expression, e.g. price * quantity` in every language. They now show `messages.derived.expressionPlaceholder`, which only `DefaultExpressionEditor` read before.
  - All three editors were named "SQL Expression" for screen readers, in English. Each is now named by the label above it: `messages.derived.expressionLabel`, or in the expression filter `messages.filters.sqlFilter.conditionLabel`, so its English name becomes "SQL WHERE condition". An empty label falls back to the English name instead of leaving the editor unnamed.
  - An `editorFactory` gets a third argument, `config`: the dialog's placeholder and name, translated, as an `ExpressionEditorConfig` (`{ placeholder?, ariaLabel? }`, a new type on the root entry). A factory written for two arguments still works. `CodeMirrorExpressionEditor` takes the same object as its fourth argument, which gains `ariaLabel` beside `placeholder`; one left out is the English default, the same text as before.
  - `DefaultExpressionEditor`'s textarea had no accessible name, and through a factory the expression filter showed the derived-column placeholder in it. It now takes `config` as a fifth argument and names the textarea `config.ariaLabel`, else `messages.derived.expressionLabel`; its placeholder is `config.placeholder`, else `messages.derived.expressionPlaceholder`.
- dd4bc5b: Errors from the built package report their class name (`LoadError`, `WorkerInitError`, …) in `error.name`, `String(error)` and `toJSON()`, instead of a one-letter minified name.

  Each error took its `name` from its class, and the build renames classes when it minifies. In 0.8.0 a `LoadError` was named `a`, a `WorkerInitError` `n` and a `DataTableError` `e`, so `String(error)` read `a: …`, and `toJSON().name`, the stack header the console shows and `error.constructor.name` had the letter too. Each class now has its name written out in a string literal, which neither the build nor an app's own minifier renames. `instanceof` checks and `error.code` were right before and are unchanged, and a subclass an app defines is still named after its own class.

  Every release from 0.3.1, which brought the typed errors, to 0.8.0, and the 0.9.0-next.0 prerelease, had the minified names. The letters changed twice: `LoadError` was `y` through 0.4.1, `l` in 0.5.0 and `a` from 0.5.1.

  **Migration**

  - A log parser, alert or dashboard keyed on the letters: key it on the class names now, or on `error.code`.
- 3506285: CSV, JSON and clipboard exports no longer fill the query cache, and ordered export batches, clipboard copies and `getColumnValues` pages read the values of only the rows they keep.

  **Fixed**

  - CSV, JSON and clipboard exports no longer fill the query cache. Their batches went through it and stayed until the next filter, sort or derived-column change: 460 MB after a 30,000-row CSV export of a `FLOAT[768]` column. A long export also pushed the charts' and stats' results out of the cache. The batches now skip it, as a nested column's `getColumnValues` and the value inspector's reads do.

  **Changed**

  - Export batches, clipboard copies and pages of `getColumnValues` (`limit`, `offset`) that DuckDB has to order pick their rows by `__rowid__` first, then read the values of those rows alone. In one `SELECT`, DuckDB worked out the values of every row before it kept the page, the JSON of each nested value included. A 10-row copy at row 30,000 of 100,000 `FLOAT[768]` rows takes 4 ms, a 10,000-row export batch of them about 0.5 s, and `getColumnValues(name, { scope: 'filtered', limit: 1000 })` over 60,000 of them 55 ms.
- 3506285: CSV, JSON and clipboard exports write a `TIME WITH TIME ZONE` value with its offset, a `TIME_NS` value with every digit and a `DECIMAL` as the double nearest its value.

  - CSV and JSON exports and the clipboard write a `TIME WITH TIME ZONE` value as DuckDB's text, offset kept (`12:34:56+05:30`), and a `TIME_NS` value as its text, every digit kept (`03:04:05.123456789`). They wrote a `TIME WITH TIME ZONE` as microseconds since midnight, the offset dropped: `12:34:56+05:30`, `12:34:56+00` and `12:34:56-08` were all `45296000000`. A `TIME_NS` they wrote as nanoseconds.
  - They write a `DECIMAL` as the double nearest its value: `0.35`, not `0.35000000000000003`, and `19.99`, not `19.990000000000002`. A DECIMAL was multiplied by 10^-scale on its way out of DuckDB, which missed the nearest double for 13% of the `DECIMAL(10,2)` values from 0 to 200. The rows are still filtered and sorted by the values themselves.
- 373ab25: `filterChange` fires as soon as the filtered row count is known, without waiting for the charts to refetch.

  - `filterChange` now fires as soon as the filtered row count is known, instead of waiting for every column chart to refetch, which took seconds on a 10M-row table.
- cf8d9ca: The grid is laid out left to right on a right-to-left page too, which keeps pinned columns and scrolling in place there.

  **Changed**

  - The table's grid is laid out left to right on a right-to-left page too. Pinned columns, keyboard scrolling and sideways scrolling all place columns by their left offsets, which a right-to-left grid reversed. On a page marked right to left with a `dir` attribute, each cell value and column name still takes its direction from its own text, as with `dir="auto"`. Right-to-left layouts are still not supported.
- 47f1ac9: The column header scrolls exactly as far as the body, whatever width the body's vertical scrollbar takes, so `--dt-scrollbar-width` no longer has a visible effect.

  - The column header now scrolls exactly as far as the body. The header keeps a gap beside it for the body's vertical scrollbar, and the gap was a fixed 17px whatever the scrollbar measured. Overlay scrollbars (the macOS default) take no width, and neither does a table with too few rows to scroll, so the header's viewport was up to 17px narrower than the body's (2px with classic 15px scrollbars). At the far right the last header was cut off, and moving the keyboard cursor onto a header at the right edge left part of it hidden. A scrollbar wider than 17px did the opposite: the header could not scroll as far as the body and pulled it back, so the last few pixels of the table could not be reached. The gap now matches the body's scrollbar as measured, before the first paint, so `--dt-scrollbar-width` no longer has a visible effect.
- a5b9459: Hiding or removing the column the keyboard cursor is on moves the cursor to the column in its place, not to the first column.

  - Hiding or removing the column the keyboard cursor is on moves the cursor to the column in its place, not to the first column. That is the next column still shown, or the one before it when it was the last. For a pinned column it is another pinned column, which is always in view, or with none left, the first column at the left of the view. A derived column renamed while the cursor is on it keeps the cursor. The first column was far from where the user was: hiding a column far to the right, from its header's hide button for example, left the cursor off-screen with the view unchanged, and the next arrow key jumped the table back to its start.
- 450dff2: Histograms no longer fail on integer and `DECIMAL` columns whose values span more than the column's type can hold (#172).

  Binning subtracted the column's minimum in the column's own type, so a `SMALLINT` column from −28,775 to 29,539 failed with `Out of Range Error: Overflow in subtraction of INT16` and its chart showed as failed, as did a `TINYINT`, `INTEGER` or `BIGINT` column spanning more than its type's maximum and a `DECIMAL` spanning most of its precision. Each value is now cast to `DOUBLE` before the minimum is subtracted, as the minimum and maximum already were.

  That also fixes integers past 2^53, whose minimum can round above the smallest value: a `UBIGINT` column failed with `Overflow in subtraction of UINT64`, and a `BIGINT` column left its smallest values out of the bins.
- 846590f: A table holding `infinity` timestamps no longer fails to show its rows, and its cells show `infinity`.

  DuckDB stores a `TIMESTAMP`'s `infinity` and `-infinity` as the largest 64-bit integer and its negation; a CSV file of PostgreSQL's infinite dates loads that way. The worker read every value through Arrow's getter, which throws `9223372036854775 is not safe to convert to a number` on them, so a block of rows holding one failed whole: the grid kept its placeholder rows and logged `Error fetching rows`, and `getCellValue` and `getColumnValues` failed too. A year near 294247 or 290309 BC failed the same way, a `DATE`'s `infinity` showed as `185542587100800000`, and a `TIMESTAMP_NS`'s as `2262-04-11 23:47:16.854`.

  - The worker reads date and timestamp columns, and lists of them, from Arrow's storage, so the grid, `getCellValue`, `getColumnValues` and `bridge.query` read them. Every other value is the number it was, to the last digit; `infinity` and `-infinity` are `Infinity` and `-Infinity`; a timestamp past ±2^53 ms, after year 287396 or before 283458 BC, is the nearest number, as a `BIGINT` is past 2^53.
  - A cell shows `infinity` and `-infinity`, as DuckDB writes them, and a date a JavaScript `Date` cannot hold, past year 275760, as the ISO text a `Date` would give, `+294247-01-10 04:00:54.776` and `+5881580-07-10`, where it showed the raw number.
  - A time before 1970 with digits past the millisecond shows the millisecond it falls in: `1969-12-31 23:59:59.9995` shows `1969-12-31 23:59:59.999`, where it showed `1970-01-01 00:00:00`.
  - `getCellValue` and `getColumnValues` return `Infinity` and `-Infinity` for them.
  - Inside a STRUCT, MAP or UNION, Arrow still reads a date or timestamp itself, so a raw `bridge.query` of one gets `infinity` wrong; `CAST(to_json(c) AS VARCHAR)` reads it as `"infinity"`.
- 97dd322: A `createDataTable({ source })` whose load fails tears the table down before it rejects, instead of leaving it mounted with no handle to destroy it.

  - A `createDataTable({ source })` whose load fails no longer leaves the table behind. It used to reject with the table still mounted in the container and, when it had created them, its worker running and its session store open, and the caller never got a handle to `destroy()` them. It now tears the table down as `destroy()` would, then rejects with the load's error. A `bridge` or `persistence.sessionStore` passed in stays open, though a table the load finished creating in that bridge is dropped, and the saved session is not written. The container is left ready for another `createDataTable`.
- 07a978f: An `INTERVAL` column's histogram counts the values with fractions of a second, and its stats line shows a median.

  Binning read each value's seconds with `EXTRACT(second …)`, a whole number, while the chart's range kept the fraction, so a value fell below its bar and was dropped: 100 values from `1 millisecond` to `991 milliseconds` drew 15 empty bars. Binning now keeps the fraction, and the minimum, median and maximum come from the same seconds, so the stats line reads `min 0.001s · med 0.496s · max 0.991s`. It never showed a median, since DuckDB's `APPROX_QUANTILE` takes no `INTERVAL`. A column mixing months and days, `1 month` beside `30 days 06:00:00`, no longer draws its bars from a minimum above its maximum. No bar is narrower than a microsecond, the finest step an `INTERVAL` holds: `1 µs` and `3 µs` make two bars, not fifteen.

  A brush filters from the smallest value in its first bar to the largest in its last, written as DuckDB writes them, so it matches exactly the rows its bars count. It filtered between the bars' edges, written in years and months on the chart's scale, which DuckDB reads as 360 and 30 days: a brush from 400 to 500 days passed the rows from 395 to 492 days, and an edge between two microseconds could take a row of the bar beside it. A brush over bars holding no value removes the column's filter rather than writing one that matches nothing, and a filter saved by an older version restores onto the bars holding the values it passes. In a column whose values mix months with days or time, or days and time of opposite signs, DuckDB still compares part by part, so a value near a bound can fall on the other side of it from its bar.

  Under a second, the stats line, the axis and the hover text keep the microseconds (`0.000001s`, which read `0s`), and rounding carries into the next unit: `2m`, not `1m 60s`. A grid cell shows an interval's parts as DuckDB stores them: `100h 0.5s` for `100:00:00.5`, which read `0.5s`, and `-1d 1h` for `-1 day -01:00:00`, which read `1d 1h`.

  `fetchIntervalStats` runs the chart's stats query, so it gains the median too, and reads `100:00:00.5` as 100 hours, not half a second. A range filter added in code shows on the chart's bars in any unit DuckDB reads (`2 hours`, `90 minutes`, `500ms`, `1.5 days`), which the chart read as 0, and at 100 hours or more. Text finer than a microsecond is cut, as DuckDB cuts it.
- 95e9fa8: Callbacks in `messages` keep their parameter types, so `rowCount: (count) => …` type-checks under strict TypeScript, and a value of the wrong type is a type error.

  `DeepPartial<Strings>`, the type of `messages`, has turned every callback in it into `{}` since the option was added. Under `strict`, a callback written without annotations failed with TS7006, `Parameter 'count' implicitly has an 'any' type`, unless each parameter was annotated. A value of the wrong type was accepted without error: `rowCount: 42`, `panelTitleForColumn: 'oops'` and `rowCount: (x: boolean) => x` all compiled.

  `DeepPartial` told a callback from a group of strings by testing it against `(...args: unknown[]) => unknown`. Under `strictFunctionTypes`, which `strict` turns on, parameters compare contravariantly, so no function with a typed parameter matched. It now tests against `(...args: never[]) => unknown`, which every function matches, so each callback keeps its signature from `Strings`: `count` is a `number`, and each of the three values above is an error. Only code that passed a value of the wrong type can fail to compile now.
- 15b5e66: The SQL filter modal offers Remove when it edits a filter, dialogs keep focus through their delete confirmations, and two tables on one page no longer share their dialogs' radio buttons.

  - The SQL filter modal shows its Remove section when it edits an expression filter. The stylesheet hid the section in both modes, and opening a filter for editing only cleared an inline style, so the modal never offered Remove; the filter's chip was the only way to remove it. The section is also `hidden` outside edit mode, so a table with a class prefix of its own never shows it when creating a filter.
  - Closing the SQL filter modal after editing a filter gives focus back to the filter bar's Expression button. Focus used to drop to the page: the filter's chip, which opened the modal, takes no focus, and updating or removing the filter rebuilds it. `SQLFilterModal.openForEdit()` takes an optional `returnFocus` for hosts that open it themselves.
  - Delete confirmations keep keyboard focus in their dialog, in the SQL filter modal, the derived-column editor and the filter-preset panel. The Remove or Delete button hides itself to show the confirmation, which took focus with it to the page, where `Tab` and `Escape` no longer reached the dialog. Focus now moves to the confirmation's Cancel or No, and back to Remove or Delete if you cancel, or if deleting a derived column fails. Deleting a filter preset, which rebuilds the list and leaves the panel open, puts focus on the next preset's Delete button, else the previous one's, else the name field.
  - Two tables on one page no longer share the radio buttons of their dialogs. The export dialog's format and scope, and the derived-column modal's mode, were named after the class prefix alone, and radio buttons that share a name form one group across the page: adding the second table's export dialog, with its defaults checked, unchecked the first's, which then opened with no format or scope checked. Each dialog now names its radio groups after its table's instance id. An export dialog or derived-column modal constructed without an `instanceId` generates its own, for its element ids too.
- d562f40: A column narrower than its action buttons clips them at its edge, instead of spilling them over the next header, and shows them all on hover or `F2`.

  - The action buttons of a column narrower than them no longer spill over the next header at rest. A header's five buttons need about 135 px, and a column can be 50 px wide. Past the header's edge, they sat under the next header, which covered them and took their clicks. A narrow pinned column was worse: its buttons lay over the first unpinned header and took the clicks meant for it. The action bar now clips its buttons at the header's edge.
    - **Every action stays reachable.** Once the pointer has rested on the bar for 200 ms, or at once when keyboard focus is in it (`F2`), the bar shows every button, running on over the next header's bar. `F2` scrolls the table so the button it focuses is in view. The last column's bar runs on leftward instead, over its own header and the one before, so it neither leaves the view nor widens the header's scroll range.
    - **While shown, a narrow column's bar sits on top of the next header's first buttons,** visibly, until the pointer leaves it. A pointer passing along the row of bars without pausing reveals nothing, so a click there lands on the button under it.
- 7d402ff: A nested or JSON column is 168 px wide until it is resized, and a column header's controls keep at least 2 px between them, so their centres are 24 px apart, as WCAG 2.2's target spacing asks (SC 2.5.8).

  - **Why 168 px.** A nested or JSON column's header has six 22 px controls: pin, hide, filter, extract, sort and the drag handle. At the 150 px every column had, they needed 132 px where the bar had 128: they touched, and the drag handle lost the last 4 px of its box until hover or `F2` showed the bar whole. At 168 px and the default 16 px root font, all six show whole, 2 px or more apart. The header's side padding is `0.75rem`, so at a larger root font they need more room and clip at rest until pointed at or focused, still 2 px apart. A derived nested or JSON column counts too, and so does one whose header has no extract button (`derivedColumns: false`).
  - **Only the default changes.** A width set by dragging, by the keyboard, by `setColumnWidth` or in a saved session is kept. Resetting a nested column's width (double-click the resize handle, or `Backspace` in column layout mode) brings it back to 168 px, and `ColumnHeader.getWidth()` reports 168 for one without a width of its own. Other columns stay 150 px wide, and their five controls stay where they were.
  - **Narrow columns.** A column narrower than its controls still clips them at its edge until pointed at or focused: at the default 16 px root font, now below about 143 px for five (it was 135) and 167 px for six. Shown whole, they are 2 px apart, where they used to touch.
- 8c751eb: Opening a filter panel moves focus into it, and `Tab`, `Shift+Tab` and clearing its filter no longer take focus out of it.

  - Opening a filter panel now moves focus into it. The panel gave focus to its first control, the Clear button, which is hidden until the column has a filter, and focusing a hidden button does nothing, so focus stayed on the header's filter button, outside the panel. With the hidden button counted as the panel's first control, `Shift+Tab` from the Close button also walked out of the panel. Panels and dialogs now skip controls that a stylesheet hides, using `checkVisibility()` where the browser has it and computed styles where it does not.
  - `Tab` no longer walks out of an open filter panel from its last control. The panel ends with the null filter's three radio buttons, which the browser treats as one stop, at the checked radio. The focus trap waited for focus on the group's last radio instead, so from any other one `Tab` left the panel.
  - Clearing a column's filter with the keyboard no longer drops focus out of the filter panel. The Clear button hides itself, and it took focus with it to the page, where `Escape` no longer closed the panel; focus now moves to the Close button first.
- 558120d: The filter panel, the filter-preset panel and the derived-column editor are named by their titles, and the SQL editors' placeholder and the confirmations' **No** and **Cancel** meet WCAG AA contrast.

  - **Dialog names.** The three panels were `role="dialog"` with no accessible name (axe `aria-dialog-name`), so a screen reader announced only "dialog". Each is now `aria-labelledby` its title: "Filter: price", "Filter Presets", "Edit: total". The filter panel's and the editor's follow a switch to another column. Like the modals, each takes an `instanceId` option, which `createDataTable()` passes, for its ids.
  - **The SQL editors' placeholder** kept CodeMirror's `#888`: 3.54:1 on a light panel, and 4.14:1 in dark on `dataTableTheme`'s active-line highlight, in an editor that turns it on with `highlightActiveLine()`. `dataTableTheme` now paints it `--dt-text-tertiary` (7.56:1 in light, 9.57:1 in dark), falling back to the light value, `#4b5563`, without the library's stylesheet. That reaches editors built with `createSqlExtensions` too.
  - **A placeholder wider than the library's own expression editor**, as the default one is in the 360 px derived-column editor, now ends in an ellipsis at the editor's edge. It ran on past it, into a scroll region no key could scroll. Editors built with `dataTableTheme` keep their whole placeholder.
  - **The plain-text expression editor** (`DefaultExpressionEditor`) and the derived-column modal's values field painted their placeholders in the browser's own grey. They use `--dt-text-tertiary` now.
  - **The preset delete confirmation's No** set no colour and took the page's: white on the white panel (1.00:1) on a page whose buttons have white text, as the demo's do. It is `--dt-text-secondary` now, with a hover state of its own.
  - **Under the pointer, a page's `button:hover` background replaced** the background of **Cancel** in the SQL filter modal's Remove confirmation and in the derived-column editor's delete confirmation, whose hover states set none: their text read 2.65:1 on the demo's blue. Their hover states set their own background now.
- 3506285: A column named `__proto__` keeps its values, and `bridge.query` reads results about three times as fast.

  **Fixed**

  - A column named `__proto__`, which a CSV header can give a table, keeps its values. Rows were built by assigning each column to a plain object, and assigning `__proto__` sets the object's prototype instead of a property: the column's cells showed `[object Object]`, CSV and JSON exports wrote it, and `getColumnValues` of selected rows read it the same way. When the column held a STRUCT, the assignment of the next column threw `'set' on proxy: trap returned falsish`, so a query that read a column after it failed, the grid's row fetches and `bridge.query('SELECT * …')` included.

  **Changed**

  - `bridge.query` builds each row from the result's columns by position, rather than from Arrow's row objects, which reads a result about three times as fast: 2,000 rows of 1,000 columns in 0.41 s against 1.11 s, and a 128-row block of 30 columns in 1.4 ms against 2.5 ms.
- 7c0698f: A filter's row count no longer waits behind queued chart queries, exports are named after their table instead of the derived columns' VIEW, and `Strings` gains two messages.

  **Added**

  - `Strings` gains `derived.nameReserved(name)`, the message for a new column name that spells `__rowid__`, and `statistics.otherSegmentLabel`, the label drawn inside a value-count bar's "Other" segment, which was always English.

  **Fixed**

  - Above the 15,000,000 px height cap (about 470,000 rows at 32 px), moving the cursor with `↑`, `↓`, `PageUp` or `PageDown` onto a partly shown row next to the top or bottom edge of the table left it partly out of view, by up to a row height, until the next key.
  - The row count of a filter change no longer waits behind the chart and stats queries queued before it. On a 10M-row table, a filter added while Clear all's charts rebuilt took up to 7 s to show its count; it now takes about a second.
  - The derived-column panels and the extract panel refused `__ROWID__` with `A column named "__rowid__" already exists`. They now say the name is reserved for the synthetic row id, as `addDerivedColumn` does.
  - An export of a table with derived columns was named after their VIEW, `__dt_view_<table>___export.csv`. It is now named after the table, `<table>_export.csv`.
- cd45424: Parquet loads no longer fail once DuckDB's memory has grown past 2 GiB.

  - Loading a Parquet `File`, `Blob` or URL no longer fails once DuckDB's memory has grown past 2 GiB, which a few large loads in one page reach. Such a load failed with "too small to be a Parquet file" or "Prefetch registered for bytes outside file … file size: 0", and so did every load after it: duckdb-wasm's runtime lost the size of any file it opened at a memory address above 2 GiB. The library now corrects this in DuckDB's worker.
- 16d217b: A failed row fetch is retried with backoff instead of at once, and rows are not fetched or counted while a derived-column change can drop the relation they come from.

  - A row fetch that fails, or comes back short, is no longer issued again at once.
    - **Before:** the body repeated it as fast as DuckDB answered, for as long as the failure lasted, and logged `Error fetching rows` each time: thousands of failed queries in a browser test that held a derived-column change for a second.
    - **Now:** the same fetch waits 250 ms, then twice as long after each failure in a row, up to 8 s. A fetch of other columns or rows goes ahead at once, and a filter, sort or data change starts afresh.
  - Rows are not fetched, and filtered rows not counted, while a derived-column change can drop or rebuild the relation they come from: a removal, an edit or a replacement, an undo or redo, a reset, or a session restore rebuilding its derived columns.
    - **Before:** a scroll during one read from the VIEW it had dropped, or read a column it was removing, and every read failed. A filter added during one kept the row count from before it, and the rows past the true count stayed placeholders.
    - **Now:** both run once the change settles, whether it succeeded or failed. Adding a derived column leaves the relation readable until its last statement, so rows scrolled to or sorted while one is added load at once.
  - A table body whose row count dropped below the rows in view while its first fetch was in flight, as when a filter's count lands at zero, no longer asks for the same empty block over and over in one call stack until the stack overflows.
  - A derived column added while another of the same name is still being added is refused. The two shared a vector column's helper table, each dropping the other's.
- 5cc24ee: The table's own scroll updates no longer undo or stop a scroll the user or the page has started, and adding a column scrolls all the way to it.

  - A sideways scroll right after a filter change now stays where the user put it. For a second after a filter change, a table scrolled sideways put its horizontal position back every frame, which undid any scroll made in that second. A wheel scroll straight after brushing a chart went nowhere, and moving the keyboard cursor with `End` could leave it off-screen. The hold now ends at the first wheel, key press, click or touch in the table.
  - Hiding, showing, pinning or moving a column now puts the scroll position back as soon as the table is rebuilt, not a frame later. The table no longer flashes to its first column for a frame. The late restore also undid a scroll made right after the rebuild: moving a column to the far right with `Shift+F2` and then `Shift+End` left it off-screen. And it lost the position when the table was rebuilt twice in a row, as when a derived column is added: the table jumped back to its first column.
  - A smooth sideways scroll of the table body, such as a host's `scrollTo({ left, behavior: 'smooth' })`, no longer stops a pixel or two in. At a device pixel ratio of 2, Chrome can deliver the header's scroll event for a sync a frame late, after the body has moved on, and the table then wrote the header's older position back into the body, which cancelled the animation. The table now drops a scroll event that finds a scroller where the table itself last put it, to within a pixel, so the header follows the body without pulling it back. An animated scroll of the header, such as a fling over it or a host's `scrollTo` on it, is no longer pulled back by the body in the same way.
  - Adding a column with the + button now scrolls the table all the way to it, on a busy machine too. The smooth scroll to the right end was cut off after 600ms, before a wide table got there, and the new column was left out of view. It also turned off the header's sync until the body seemed to stop, and stalled frames made it look stopped mid-way.
- 8223869: `actions.selectAll()` selects the rows of the current view while a filter is active, and `Ctrl/Cmd+C` copies only the visible columns.

  - **`selectAll()`.** A selection holds 0-based positions in the filtered, sorted view, but `selectAll()` selected `totalRows` positions: under a filter it also selected positions past the view's last row, and the export dialog counted them, "(40)" for a view of 10 rows. It now selects `filteredRows` positions while a filter is active. DuckDB counts those after each filter change, so call `selectAll()` once `filterChange` has fired.
  - **The export dialog's Selected count** leaves out positions past the end of the current view, which a filter change can leave in a selection: it is the number of rows a Selected export or copy writes. While the count is 0 the dialog checks All instead, as it did for an empty selection, and it now checks Selected again once the count is back, unless another scope was picked meanwhile.
  - **`Ctrl/Cmd+C` and `copyRowsToClipboard`** copied every column but `__rowid__`, hidden ones included. They copy the visible columns in the order the grid shows them, `__rowid__` among them when the app has shown it. With no selected row left in the view, `Ctrl/Cmd+C` leaves the browser its own copy, and `copyRowsToClipboard` writes nothing instead of the column names alone. The export dialog keeps its own choice of columns.
  - **A `Shift`-click** whose starting row a filter change has left past the end of the view selects its row alone, instead of a range reaching past the view. A new load or `clearSession()` forgets that starting row, which pointed into the previous data.
  - Filter and sort changes still leave a selection as it is. The docs no longer say that `selectionChange` fires on filter changes, or that the built-in UI adjusts a selection when the filters change.
- 80c861f: Self-hosted DuckDB-WASM bundles now load from URLs relative to the page or from `URL` objects, and DuckDB failing to start rejects at once with a typed `WorkerInitError` instead of a 30 s timeout or a `QueryError`.

  **Fixed**

  - `bridgeOptions.duckdbBundles` URLs resolve against the page, its `document.baseURI` (a `<base href>` when it has one), when `WorkerBridge.initialize()` starts, before any worker exists. DuckDB's own worker fetches these files, from a `blob:` URL that is no base for a relative URL, so a root-relative path such as `/duckdb/duckdb-browser-eh.worker.js`, which every self-hosting recipe in the docs used, failed at `importScripts`.
  - `URL` objects are accepted as bundle URLs. One used to throw a `DataCloneError` from `postMessage`, which was not a `DataTableError`.
  - A bundle URL that is not a URL string or a `URL`, or that does not resolve, rejects `initialize()` with a `ConfigurationError` whose code is `OPTIONS_INVALID` and whose `details.option` names it, such as `'duckdbBundles.eh.mainWorker'`. The object you pass is not changed.
  - DuckDB's worker failing to start rejects `initialize()` at once with a `WorkerInitError` whose code is `WORKER_CRASHED` and whose message says what to check: its `mainWorker` not loading (a 404, or a URL the Content Security Policy blocks), named in the message, or a `worker-src` without `blob:`, which used to wait for the 30 s timeout. Any failure of DuckDB's init in the worker is now a `WorkerInitError`, not a `QueryError` coded `QUERY_RUNTIME`, and calling `initialize()` again starts a new worker. A `.wasm` file that does not load or compile still ends in `WORKER_INIT_TIMEOUT`, whose message now names the usual causes: duckdb-wasm leaves that error unhandled.
  - A request sent while `initialize()` runs rejects with the init's error when DuckDB fails to start or times out, instead of waiting for good.
  - A worker that could not be constructed, from a `workerFactory` that throws or the default worker on another origin, no longer leaves `initialize()` returning the same rejection: calling it again constructs the worker again.
  - The library's default worker fails with a `WorkerInitError` (`WORKER_CRASHED`) whose message names `bridgeOptions.workerFactory` and the Content Security Policy. A library served from another origin than the page threw the browser's `SecurityError` instead (now with `details.source: 'default'`), and a worker script the page's policy blocks said only "The worker script failed to load".

  **Changed**

  - `WorkerBridgeOptions.duckdbBundles` takes `URL` objects as well as strings, so its type is no longer duckdb-wasm's `DuckDBBundles`: code that reads `WorkerBridgeOptions['duckdbBundles']` as a `DuckDBBundles`, or passes it on to duckdb-wasm, no longer compiles. Passing a `DuckDBBundles` to the option still does.
  - The self-hosting docs now describe a setup the library's browser test runs: DuckDB-WASM's files copied from `@duckdb/duckdb-wasm` pinned to exactly `1.33.1-dev57.0`; DuckDB's `icu` extension, which every load needs, mirrored with `parquet` and `json`, through an absolute `custom_extension_repository`; and one Content Security Policy sent with every response, with `'wasm-unsafe-eval'` and `worker-src 'self' blob:` and no `'unsafe-eval'`, in Chromium. See `docs/guides/csp-and-offline.md`.
- 3506285: Panels and dialogs in a table inside a shadow root keep `Tab` inside them and give focus back to the control that opened them.

  - In a table mounted inside a shadow root, the panels and dialogs keep `Tab` inside them and give focus back to the control that opened them. They took the focused element from `document.activeElement`, which there is the shadow root's host, so `Tab` jumped to a panel's first control every time and `Shift+Tab` to its last, and closing one gave focus back to nothing inside the table. The filter, preset and derived-column panels, the SQL filter and the export dialog all did this.
- f854109: Column headers no longer slide in from their load-time positions the first time a column is hidden, shown or moved after a sideways scroll.

  - The first time a column was hidden, shown or moved after scrolling sideways, every column header slid in from where it was when the data loaded. The pin animation's saved positions are now used only by the change that saved them.
- 0e34cbe: A smooth sideways scroll builds custom stats panels only once the view has held still for 150 ms, not for every column it passes.

  **Fixed**

  - A smooth sideways scroll no longer builds a custom stats panel for every column it passes. The scroll to a derived column just added, across a 1,000-column table, built about 500 panels, and the charts at the far end waited more than 10 seconds behind their queries. A panel is now built once the columns near the view have held still for 150 ms. A column that scrolls away still loses its panel at once.

  **Changed**

  - While a column's panel waits to be built, its stats slot shows the table-wide row count, and its chart keeps its stats out of the slot. The panel's first `update()` receives them, and `setHoverStats()` the detail the chart shows then, such as a committed selection's. The slot no longer shows the chart's stats just before the panel replaces them.
  - A column that leaves the view's reach gets its stats slot back as it is without a panel, its chart's stats or the table-wide count, instead of whatever the destroyed panel left.
- 0805779: After two quick filter changes, charts and their row counts show the second change's filters, not the first's.

  - After two filter changes in quick succession, such as **Clear all** and a new filter, a column chart and its row count could keep the first change's filters until the next one. A filter change's chart refetches that are still waiting for their turn are now dropped once a newer change starts, as the stats panels' already were.
- 90a6a79: Tables sharing a `WorkerBridge` keep their derived-column helper tables apart, loads that are superseded, cleared or destroyed no longer leave tables in DuckDB or fire stale events, and `clearSession()` and `resetToInitial()` fire `derivedChange` when they drop derived columns.

  - Two tables sharing a `WorkerBridge`, each with a vector derived column of the same name, no longer share one DuckDB helper table. Before, the second add replaced the first table's values with its own, and removing the column from either table broke the other's VIEW. Helper tables are now named per derived-column manager, and a manager is numbered per bridge. That also keeps a table's new helper tables apart from those of the manager it replaced on a new load or an undo.
  - Destroying a derived-column manager, which a reset, a new load or an undo of a derived column does, now drops a helper table left by a vector add or edit that failed part-way through, instead of leaving it in DuckDB.
  - `destroy()` on a table sharing its bridge now drops the table's derived-column VIEW and vector helper tables as well as its base table. It waits for a derived-column change still running to finish first, so the change cannot rebuild one after the drop. Before, they stayed in DuckDB for as long as the bridge lived.
  - A `loadData()` still in flight when `clearSession()` is called no longer fires `loadComplete` with an empty `tableName` and a `rowCount` of 0 after the clear. The clear now deletes the snapshot of the table it empties, which is the one the load made. That table is also dropped once a load lands or on `destroy()`, instead of being left in DuckDB for good.
  - A load that a newer `loadData()` or `clearSession()` supersedes before it ends now fires neither `loadComplete` nor `loadError`. Its promise still resolves, or rejects if the load itself failed. Each `loadStart` is followed by at most one of the two.
  - A load that a newer `loadData()` supersedes no longer leaves its base table in DuckDB for good, even after `destroy()`; with 200K rows × 1,000 columns that was about 2.2 GiB. `destroy()` during a load in flight, on a shared bridge, now drops both the table the load was replacing and the one it makes once it lands, instead of leaving both. Each load now reports the table it replaces as its turn begins, so whatever happens to the load, the next successful load or `destroy()` drops it.
  - Two loads of the same `tableName`, neither awaited, no longer risk one dropping the table the other has just made.
  - A table destroyed while a session restore rebuilds its derived columns no longer logs "Failed to restore derived columns"; the load rejects with `DestroyedError`, as a load destroyed at any other point does.
  - `clearSession()` and `resetToInitial()` now fire `derivedChange` (with `kind: 'updated'`) when they drop the derived columns, so a SQL editor refreshing its completions on that event no longer offers the dropped columns.
- 0ad8272: The rows in view follow the table body's height, so a container that grows, shrinks or was hidden shows the right rows without a scroll.

  - The rows in view now follow the table body's height, not only its scroll position.
    - **Before:** a container that grew taller showed blank space below the rows rendered for its old height until the next scroll, one that shrank went on rendering rows out of view, and a table mounted hidden, in a closed tab or a collapsed panel, showed no rows once it was shown.
    - **Now:** the rows in view are worked out again whenever the body resizes, whatever resized it: the container, the window, or a filter bar that wraps onto another line.
- 42cb3a1: The derived-column panels and the export dialog show the errors they set but the stylesheet hid.

  - The derived-column panels show their name and vector-value errors and why creating a column failed, and the export dialog why an export or copy failed: each was set but hidden by the stylesheet. Validate with no expression says one is required, the name and values fields are labelled and described by their errors, and a failed create or export is announced.
- 20b08c7: Destroying a table while a filter's row count is still being counted no longer logs an error.

  - Destroying a table while a filter's row-count query is still running no longer logs `[CrossfilterCoordinator] Failed to update filtered row count` when the terminated worker rejects that query. `CrossfilterCoordinator.destroy()` now also discards a count that settles afterwards: it no longer writes `state.filteredRows` or fires `onFilterCycleComplete` — relevant to `/advanced` users who drive the coordinator directly.
- 9d2827c: A `tableName` holding a single quote, such as `O'Brien`, no longer breaks the load.

  - A `tableName` containing a single quote (for example `O'Brien`) no longer breaks the load with a SQL parser error. Loaders used to register the source as `<tableName>.<ext>` and splice that name unescaped into `read_csv_auto('…')` / `read_json_auto('…')` / `read_parquet('…')`; the source file now gets a generated name, so the table name only ever reaches SQL as a quoted identifier.
  - A failure while unregistering the source file after a load no longer replaces the load's own error, or fails a load that succeeded.
- 2f5cb4b: Text columns of dates, timestamps and times convert only when every value converts unchanged, and text timestamps with a UTC offset load as `TIMESTAMP WITH TIME ZONE`.

  - Converting text columns of ISO dates, timestamps, or times no longer loses values. The loader sampled 100 distinct values and converted the column if 95% of them matched, and any other value became `null` without warning. It now checks every value, and a column with one value that would not convert unchanged stays text: `N/A` or `2024-02-30`, which would become `null`, and `2024-03-15 (approx)`, `02:30:00 PM` or a seventh fractional digit, which DuckDB would cut. Blank values count as missing and become `null`, as before.
  - Text timestamps with a UTC offset (`2024-03-15T14:30:00+05:30`) now load as `TIMESTAMP WITH TIME ZONE`, displayed in UTC. They used to load as plain timestamps with the offset dropped, which shifted each value by its offset.
  - A Parquet file with text columns of dates no longer needs memory for a second copy of the table. The dates convert as the file is read, and the memory check counts them at their final size. A 200,000 rows × 1,000 columns file with 10 such columns now loads; it used to run out of memory. CSV and JSON loads convert each date column in place instead of rebuilding the table.
- c610c6a: Scrolling deep into a sorted or filtered table no longer runs DuckDB out of memory, and an interval column sorts by duration.

  - Scrolling deep into a sorted or filtered table no longer runs DuckDB out of memory. Each block of rows used to be fetched by sorting every visible column down to the block's position, so DuckDB held all the rows above it in full; halfway down a sorted 5-million-row, 40-column table that exceeded the browser's WASM memory limit and the rows never loaded. The table now sorts only the sort columns and row ids to find the block, then reads that block's rows, which takes under a second at that size. Scrolls still slow down with depth when sorted or filtered.
  - Sorting the grid by an interval column now orders rows by duration. While the column was displayed, the grid sorted it by its text, so `100 days` came before `9 days`.
- a4ab723: Timestamp cells drop every trailing zero from the milliseconds.

  - Timestamp cells now drop every trailing zero from the milliseconds. A whole-second value such as `2020-01-01 00:00:16.000` used to render as `2020-01-01 00:00:16.00`, and `.100` as `.10`; they now render as `2020-01-01 00:00:16` and `.1`, matching the documented format.

## 0.8.0

### Minor Changes

- c94803d: Column-header stats now measure every count against the full dataset total, fixing the confusing filter-dependent denominators on filter-participant columns.

  **Display changes**

  - Line 1 (the row-count line) is now identical on every column and never disappears: `F / N rows` — rows passing **all** active filters out of the dataset total. It shows whenever any filter is active, including when `F == N`.
  - A column whose own filter has a chart representation shows a committed detail below line 1: its selection label (`Bin: 30 – 40`, `Category: US`, `Selected: a, b`) plus `X rows (p%)`, where `X` is what that filter **alone** matches in the unfiltered data and `p% = X/N`. The old `Count: fg / bg (ratio)` form — whose denominator was the selection's own post-filter count — is gone.
  - The committed detail is stable when other columns' filters change (previously it went stale), and identical regardless of how the filter was created: chart gesture, funnel panel, `actions.addFilter`, preset load, session restore, or undo/redo (previously panel/API-created filters displayed differently until first hover).
  - Hover swaps only the detail region: `800 rows (8.0%)` — the bin's share of the dataset — plus `· 300 match` for its rows passing all filters when filters are active.
  - Filters with no countable chart representation produce no committed detail; line 1 and the funnel indicator still reflect them. This covers pattern and raw-SQL filters, and — on categorical columns — any filter naming a value folded into the `Other` segment: the chart knows Other's total but not its membership, so `IN`/`=` on a folded value would undercount and `NOT IN` would overcount by that value's rows. Filters produced by the chart's own gestures are always countable, including the `NOT IN` emitted by clicking Other.
  - Non-visualization columns' stats are now filter-aware on first paint and localized (previously hardcoded English).

  **API surface**

  - `Strings.statistics` gains `binLabel`, `categoryLabel`, `selectedLabel`, `nullBinLabel`, `otherCategory`, `allUniqueCategory`, `selectionRowCount`, `matchCount`, `valueListSuffix`. Runtime-compatible for all consumers (deep-merge defaults); consumers hand-authoring a **complete** `Strings` literal must add the new keys to satisfy the type.
  - `VisualizationOptions` gains optional `messages?: Strings` — custom visualizations can localize their stats text; omitted, English defaults apply.
  - New named exports from `src/statistics/StatsFormatters`: `formatStatsLine1`, `formatStatsLine2` (internal module path; the public `formatDefaultStats` output is unchanged apart from the `F == N` rule).
  - `BaseStatsPanel.setHoverStats` contract is unchanged, but the pre-formatted HTML strings it receives use the new format, and committed selections now also arrive through it (persisting until the filter clears).

## 0.7.0

### Minor Changes

- 55193b9: The scrollbar now reaches the last row at any dataset size, and rapid scrolling no longer flashes stale or shifting cell values. Both fixes target datasets in the millions of rows, where browser height limits and DuckDB query latency expose failure modes that are invisible at 100K rows.

  **The scroll spacer is capped at 15,000,000 px with dual-mode scroll-space compression.** Browsers silently saturate element heights (Blink/WebKit at ≈33,554,431 px, Gecko at ≈17,895,697 px), so the old `totalRows × rowHeight` spacer stopped growing partway through a large dataset and stranded the scrollbar — at the default 32 px row height, a 1.5M-row table bottomed out near row ~1,048,576 in Chrome and ~559,240 in Firefox. `setTotalRows()` now writes `min(totalRows × rowHeight, 15,000,000)` px (`src/table/VirtualScroller.ts:434`); datasets at or below 468,750 rows at 32 px keep bit-for-bit the previous behavior. Above the cap, one virtual anchor is updated per scroll event: deltas up to a viewport height move linearly (wheel, trackpad, and keyboard feel unchanged at any scale), larger jumps (thumb drags, `Home`/`End`) map proportionally, and the top and bottom edges reconcile exactly — `scrollTop` 0 is row 0, max scroll puts the last row flush with the viewport's bottom edge. The mapping reads the measured `scrollHeight` at event time, so engines that clamp below 15M px (Chrome at high zoom) self-correct. The viewport is positioned via inline `style.top` instead of `transform: translateY(…)`, which is float32 and quantizes above ~8.4M px.

  **Row fetching is block-quantized, cancellable, and never blocks a paint.** Every scroll frame renders immediately — cached rows as data, missing rows as placeholders that are swapped whole when their block arrives; a row whose cache entry was evicted demotes back to a placeholder rather than keep stale paint. Fetches are aligned blocks of `fetchBlockSize` rows (default 128) with at most 2 in flight, each with its own `AbortController` and an epoch guard: blocks scrolled out of the viewport (±1 block) are aborted mid-flight, and results from before a filter/sort/data change are dropped. When the view is unsorted and unfiltered, blocks are fetched by a `__rowid__` range predicate — zonemap-pruned, roughly constant cost at any scroll depth — with a runtime density valve that falls back to `OFFSET` pagination if a result is ever inconsistent; sorted and filtered fetches keep `ORDER BY … LIMIT n OFFSET k` with the deterministic `"__rowid__" ASC` tiebreaker. Scroll SQL bypasses the SQL-text query cache (`cache: false`), so a fast scroll no longer evicts header-stats and histogram entries.

  **New options and surface.** `createDataTable` accepts `fetchBlockSize` (128, clamped 16–1024), `rowCacheRows` (row-cache capacity, default 2048, rounded up to whole blocks with a 4-block floor, whole-block eviction keyed to the live viewport), and `prefetch` (default `true`, one direction-aware block ahead at normal worker priority). On the `/advanced` surface, `VirtualScroller.getVirtualScrollTop()` returns the virtual-space scroll position (identical to `getScrollTop()` below the cap) and `VirtualScrollerOptions.maxVirtualHeight` overrides the spacer cap — primarily a test hook. `WorkerBridge.query(sql, signal?, options?)` gains `QueryOptions` (`{ cache?: boolean; priority?: 'high' | 'normal' }`).

  **The worker executes queries serially with priority scheduling and genuine cancellation.** Messages drain through an explicit two-priority FIFO — `'high'` for viewport row fetches, `'normal'` for everything else — with one query running at a time; SQL already serialized inside DuckDB-WASM's single-threaded worker, so this trades nothing real for truthful cancel targeting. A cancel bypasses the queue: a still-queued target is dequeued without DuckDB ever seeing it, and the running query is genuinely interrupted through the connection's pending-query path (`conn.send()` + `cancelSent()`) instead of running to completion behind the scenes.

  Verified in a real browser against the originally reported dataset (1,510,911 rows × 9 columns): dragging the scrollbar thumb to the bottom lands on the true last rows, the midpoint lands within ±0.5% of the proportional row, `Ctrl+End`/`Ctrl+Home` reach both extremes, and ten seconds of scroll-storming settles to correct, stable values with `data-row-id === data-row-index` on every rendered row. Playwright regression suites prove the same invariants at 1.6M and 2M rows, with mid-storm probes asserting zero self-inconsistent rows.

  Symptom this fixes: dragging the scrollbar to the bottom of a 1.5M-row table showed rows from the middle of the dataset (stuck near row ~1,048,576) instead of the last rows, and rapid scrolling flashed values that changed in place or differed between visits to the same scroll position.

## 0.6.0

### Minor Changes

- 332374a: Column-header plots now map every x inside the plot to its nearest bar or segment, so the gaps between bars are no longer interaction dead zones.

  `SharedHistogramBase` and `ValueCounts` hit-tested x against each bar's or segment's exact bounds, so the space between them — 15% of bar width on histograms with 5 or fewer bins, a 1px seam on value-counts — belonged to nothing. Scrubbing across a plot made the hover highlight flash off at every gap, a click that landed in one did nothing, a drag that _started_ in one started no brush, and a press a pixel past a committed brush's edge cleared the filter and immediately re-created a one-bin one — two `filterChange` emissions for what reads as a slide.

  Every x-hit-test in the library now shares one rule: every x inside a plot's horizontal extent belongs to exactly one slot, and the gap between two neighbouring slots splits at its midpoint. The histogram's null bar is a slot too, so `LAYOUT.nullBarGap` splits rather than falling wholly to the last bar, and a null bar crossfiltered to zero is hoverable but inert on click, exactly like a ghost bar. x _outside_ the extent still belongs to nothing, so clicking the paddings, the label band, or any y outside the bar band still clears a selection. `slideBrush` now derives its snap step from the laid-out bar positions instead of `barPositions[0].width + LAYOUT.barGap`, which drifted a sliding brush off its bins whenever the few-bin gap ratio applied.

  One behavior trade comes with the uniform rule: a single-value histogram draws one deliberately narrow bar centered in the chart area, and the rule hands that bar the whole chart area. There are no inter-bar gaps there, so nothing flickered either way — the change buys a much larger target for a small bar at the cost of the in-chart "click blank space to clear" escape, which stays available via the paddings, the y-bands, double-click, and Escape.

  Symptom this fixes: scrubbing the mouse across a low-cardinality integer column's histogram made the highlighted bar flash on and off as the cursor crossed each gap, and clicks that landed a pixel or two off a bar were silently swallowed.

- e8375c0: Column resize and column reorder are now fully operable from the keyboard, through one modal gesture on the header cursor that costs no tab stop, and `aria-colindex` follows the presented column order instead of the schema.

  Issue #84 made every per-column control keyboard-reachable except two: the resize handle (`role="separator"`) and the header drag handle. Both were deliberately left out of `ColumnHeader.getControls()` and so out of the `F2` controls-mode cycle, because a focus stop whose `Enter` key does nothing is worse than no stop at all — and because ARIA requires a _focusable_ separator to carry `aria-valuenow` / `aria-valuemin` / `aria-valuemax`, so the cheap fix would have traded a WCAG 2.1.1 (Keyboard, Level A) gap for an `aria-required-attr` violation. That left two operations available by mouse and programmatically (`actions.setColumnWidth`, `actions.setColumnOrder`) but not by keyboard at all.

  **`Shift+F2` on a column header opens column layout mode.** Inside it `←` / `→` resize by 16px clamped to the same 50–500 bounds the mouse drag uses, `Shift`+`←` / `→` move the column one position, `Home` / `End` jump to the width bounds, `Shift`+`Home` / `End` move to the first and last position the column may occupy, `Backspace` resets the width to the default (the double-click path), `Enter` commits, and `Escape` restores the entry width **and** the entry position. `Shift+F2` was chosen as the sibling of the existing `F2` "enter this cell's controls" gesture: nothing in the browser, the OS, or NVDA / JAWS / VoiceOver binds it, and it collides with nothing already in the grid keymap.

  Nothing becomes focusable. The mode is a state machine in `KeyboardNavigator` and real DOM focus stays on `.dt-grid` throughout, which is what keeps the separator out of the accessibility tree as a widget and keeps the tab-stop census at exactly five. The #84 invariant holds unchanged — `claimGridFocus()` is still called from the individual action paths rather than once up front, so `Tab` is never intercepted in the new mode either; walking out of the grid commits the gesture on the way. Because the mode has no DOM-focus correlate it has to be stored rather than derived, which is the failure mode #84 diagnosed for controls mode, so the desync risk is closed three ways: the gesture is keyed by column **name** (a move rebuilds every `ColumnHeader`, so anything else would be stale one keystroke in), every keystroke re-validates that the cursor still names that column on the header row and that no header control has taken focus, and `focusin` / `focusout` listeners on `.dt-grid` close it the moment focus moves off the grid element.

  The gesture is **one undo entry**, however many keystrokes it took. `StateActions` grows `beginColumnLayoutChange()` / `endColumnLayoutChange()` / `cancelColumnLayoutChange()`; `beginColumnWidthChange()` / `endColumnWidthChange()` become thin delegates, so the existing `ColumnResizer` wiring is untouched and the mouse drag inherits the same bracket. The suppression flag is deliberately separate from `suppressUndoCapture`, which `toggleColumnPin` clears in a `finally` and would otherwise clobber a live gesture. The commit pushes **only if the state actually changed**, which fixes a real bug on the mouse path as well: a mousedown and mouseup on the resize handle with no movement in between used to push an undo step that undid to an identical state, so the first `Ctrl+Z` after a mis-click appeared to do nothing.

  Discoverability is the part that is easy to get wrong, so the key is named in four places: `aria-keyshortcuts="Shift+F2"` on every `.dt-col-header`, the drag handle's `title`, the resize handle's `aria-label`, and a live-region announcement on entry that reads the whole key map aloud. All of it is translatable — eight new `a11y` string leaves, plus the two existing handle strings.

  Announcements needed somewhere to go. `TableContainer.updateLiveRegion()` takes no arguments and rebuilds its whole sentence from filter, sort and row-count state on every flush, so anything written into that node is clobbered by the next frame. A second `role="status" aria-live="polite"` region (`.dt-announce`) now carries transient messages via a public `TableContainer.announce(message)`. Width and order changes were silent to a screen reader before this — **for the mouse too**, not just the keyboard — so `ColumnResizer`'s drag end and the drag-to-reorder callback announce through it as well.

  **`aria-colindex` now numbers from `state.columnOrder`, not from `schema`.** WAI-ARIA defines it as a column's position in the _presented_ table and requires the values to ascend in DOM order within a row — a MUST, not a SHOULD. Rows render in `visibleColumns` order while the index came from the schema, so moving the third column to the front made a row report `3, 1, 2`: assistive tech announced the wrong position and "go to column N" landed in the wrong place. `visibleColumns` is a filter over `columnOrder`, so indexing into it ascends by construction, while hidden columns still leave the gaps ARIA uses to signal "columns not present here". `aria-colcount` stays `schema.length`. `TableBody` also subscribes to `columnOrder` now, since a reorder leaves the schema untouched and the indices would otherwise freeze at their pre-reorder values.

  Two more adjacent bugs fixed alongside. Drag-to-reorder could drop an unpinned column _inside_ the pinned block — `ColumnReorder.updateDropPosition` used raw header midpoints with no pinned guard, while `TableContainer.updatePinnedColumnStyles` and `TableBody.updateRowContent` both compute sticky `left` offsets assuming the pinned columns lead, so every offset after the drop desynced. A new exported `clampUnpinnedIndex()` holds the drop out of the pinned prefix, and the keyboard move uses the same helper; a pinned column refuses to move outright, matching the mouse, whose drag handle is `pointer-events: none` while pinned. And `TableBody` no longer invalidates its row cache when a `visibleColumns` write only permutes the set — rows are keyed by column name, so a re-render suffices.

  Verified in a real browser on the 266-column CSV from #84, with a fresh profile. `Shift+F2` from the header cursor announced the full key map; three `→` and one `←` took the column from 150px to 182px, `End` to 500 ("maximum"), `Home` to 50, and `Backspace` back to the 150px default without the browser navigating back. Two `Shift+→` announced "moved to column 3 of 266" and `Shift+End` put it at 266 of 266, with the cursor riding the column rather than the position. `Escape` restored both — position 1, width 150 — and pushed nothing. A committed gesture of four resizes and three moves left the column at position 4 and 214px wide, and a single `Cmd+Z` restored all seven mutations and emptied the undo stack. `aria-colindex` ascended strictly across all 266 headers after the reorder, with a gap where the hidden `__rowid__` column sits, and the body cells matched. `.dt-root` held exactly five tabbable elements before, during and after the gesture; crossing the table took six `Tab` presses forward and six `Shift+Tab` back, with an open gesture and without. `axe.run('.dt-root')` with every rule enabled — 88 rules, contrast included — reported zero violations and zero incomplete results in both themes with layout mode active.

  One measurement did not come out the way it was meant to, and is worth stating rather than burying. Skipping cache invalidation on an order-only write was expected to cut the cost of a keyboard move at 266 columns; measured before and after, it changes nothing at the container level. One move issues 534 DuckDB queries either way, and **none of them are body-row fetches** — they are the column-header stats and plot queries from `TableContainer.render()` destroying and rebuilding all 266 headers on any `visibleColumns` write, which also rebuilds the `TableBody` wholesale. The fix is still correct and still lands where `TableBody` is driven directly (it is a `/advanced` export), but the real cost of a wide-table reorder is the header rebuild, and reusing headers across a reorder is a larger change than this one.

  Symptom this fixes: a keyboard-only user could sort, pin, hide and filter any column but could not resize or reorder one at all — the resize handle and the drag handle took no focus and answered to no key. `Shift+F2` on a column header now opens a mode where the arrow keys resize it, `Shift`+arrow moves it, `Escape` puts both back, and one `Ctrl+Z` undoes the whole thing.

- e90e9e2: Tab now moves through the table instead of getting stuck in it, every per-column control is reachable from the keyboard, and the grid implements the WAI-ARIA grid pattern properly.

  `KeyboardNavigator` called `e.preventDefault()` on every `Tab` before deciding anything, from a bubble-phase listener on `.dt-root` — so it swallowed Tab from the root and from every descendant, and `moveFocusTab` then returned at the grid boundary with the default already suppressed. `.dt-root` also carried `tabindex="0"` under a `.dt-root:focus { outline: none }` rule, so Tab from the page landed on the table invisibly and the next Tab went nowhere. On a 266-column table, `document.querySelector('.dt-root :focus')` stayed `null` across 900+ consecutive Tab presses — a WCAG 2.1.2 "No Keyboard Trap" (Level A) failure that also took 2.1.1 (the ~1,600 header buttons were unreachable) and 2.4.7 (the grid's only tab stop hid its focus ring) with it.

  Deleting the `preventDefault()` turned out not to be enough on its own. Focus ownership simply moved from `preventDefault()` to a `focus()` call: the dispatcher reclaimed `.dt-grid` for _every_ key that got past its cursor-key gate, `Tab` included, so by the time the browser looked for the next element in sequential order it was starting from the grid again — and walked straight back into the grid's first tabbable descendant. Forward `Tab` looped on `.dt-header-scroll` indefinitely (80 consecutive presses, no escape, at 4 columns and at 266); `Shift+Tab` still got out, because backwards from `.dt-grid` lands before it rather than inside it. The invariant that closes it for good is now the first thing `KeyboardNavigator`'s header comment says: **a branch that does not act on a key must not move focus either.** `claimGridFocus()` is called from the individual action paths — the cursor moves, the Enter/Space sort, the row-select toggle, Escape — instead of once up front, so an unhandled key is inert by construction rather than because somebody remembered to enumerate it.

  The `Tab` branch and `moveFocusTab` are deleted outright — no boundary logic that can regress — and the ARIA grid moves onto a new inner `.dt-grid[role="grid"][tabindex="0"]` that wraps only the header area and the body scroller. `.dt-root` keeps its class, border and container name but sheds its role, `tabindex` and `aria-*`: it hosts the grid _and_ the toolbar filter bar, the status live region and the toolbar hidden-columns gutter, none of which a grid may own. The whole table now contributes exactly five tab stops — the filter bar, the grid cursor, the header and body scroll regions, which WCAG 2.1.1 requires to be keyboard-reachable, and the hidden-columns gutter — and that count holds at any column count, with any number of columns hidden and any number of filters active. The filter bar and the gutter reach one stop each by being `role="toolbar"`s with the APG roving-tabindex treatment rather than plain rows of buttons: the gutter used to emit a focusable button per hidden column, so hiding 250 of 266 columns added 251 stops, most of them clipped out of sight by the gutter's own `max-height`, and the filter bar added one per chip. The three grid stops disappear before data is loaded. Everything else inside is `tabindex="-1"`, and the cursor is published through `aria-activedescendant` rather than by moving DOM focus, because the body's pooled row recycler would otherwise carry real focus into the pool. Since a click parks real focus on whatever it hit, the grid takes focus back on the next cursor keystroke rather than on the click, which keeps pointer interactions — and the annotation popovers that open on `focusin` — untouched. The cursor now spans the header row too (`focusedCell.row === -1`), so `↑` from body row 0 reaches the column headers, `←`/`→` walk them, `Enter`/`Space` sorts, and `F2` hands real focus to that header's buttons with `←`/`→` to cycle and `Escape` to come back. Body cells become `role="gridcell"`, `aria-rowcount` becomes the rendered row count plus 1 and body `aria-rowindex` becomes `row + 2`, since the header is row 1 under `role="grid"`.

  Two visual changes come with it. The filter bar moves above the column headers, since it cannot live inside the grid element. And a colour-token sweep clears the contrast bars the shipped defaults were missing. The light theme's `--dt-text-secondary` / `--dt-text-tertiary` darken to `#374151` / `#4b5563`, with dark-mode `--dt-text-tertiary` lifting to `#b8bfc9`: the old values were chosen to read on dark `#1f2937` but were used in both themes, leaving the column-header stats at 2.31:1 against a hovered header where AA wants 4.5:1. `.dt-col-stats`'s second line swaps `opacity: 0.8` for an explicit colour — opacity composites against whatever is behind the text, which is why that line failed contrast in _dark_ mode too. `--dt-arrow-default` / `--dt-arrow-hover` move to `#6b7280` / `#4b5563` in light and `#9ca3af` / `#d1d5db` in dark: they paint the only indicator that a column is sortable, pinnable or filterable, which is non-text content under WCAG 1.4.11 at a 3:1 floor, and gray-300 managed 1.41:1 on a resting header. Dark-mode `--dt-primary` / `--dt-primary-hover` lift a full step to `#60a5fa` / `#93c5fd` for the same reason — the cursor ring read 2.80:1 against a hovered header — so filled buttons take `color: var(--dt-bg)` instead of white, because no blue light enough to serve as an indicator can also carry white text at 4.5:1. `--dt-success` and `--dt-syntax-string` darken to `#15803d` and light `--dt-error` to `#dc2626`, since all three are painted as text on near-white; `--dt-error-dark` / `--dt-error-darker` stay at `#dc2626` / `#b91c1c` in both themes, because they are fills carrying white `--dt-on-error` rather than text. The tertiary/secondary distinction is quieter than before in both themes; that is the cost of clearing AA at 11.2px.

  Two trade-offs are deliberate. Column resize and drag-to-reorder stay mouse-only and are excluded from the F2 cycle rather than being given a focus stop that does nothing on Enter — keyboard resize and reorder need designed gestures, which is a feature rather than this fix, tracked as issue #87. And an unloaded table now carries no grid semantics at all: the empty shell owns no rows, so `role="grid"` on it would be an `aria-required-children` violation, and a tab stop with nothing to navigate is noise.

  Three smaller ARIA corrections ride along, all in code this change was already rewriting. `aria-rowcount` now counts the filtered rows rather than the total, so a five-row result no longer announces "row 3 of 5,001". The grid picks up its semantics even when a caller sets the table name after the schema, which previously left it permanently roleless. And filtering from the header row no longer wipes the cursor — the header exists regardless of how many data rows survive.

  Tab stops also have to survive the table redrawing itself. The cursor rides on `aria-activedescendant`, but that only resolves while real DOM focus sits inside the grid — and the body is a pooled virtual scroller that detaches the row you are standing on at the slightest provocation. Five places in `TableBody` removed a node that could be holding focus, and none of them said anything about it: the full re-render returning every row to the pool, the scroll recycler evicting rows that left the visible range, the pooled-row replacement when a recycled row has the wrong cell count, the surplus-cell trim on a row that itself survives, and `destroy()` detaching the whole viewport subtree — which `TableContainer.render()` triggers on every schema or `visibleColumns` change. Detaching a focused node drops focus to `<body>`, so from that moment every keystroke goes to the page instead of the grid, with nothing on screen to say the keyboard layer is gone. Each of those sites now hands focus back to `.dt-grid` before the node leaves the tree. `TableContainer` had the mirror-image bug on the way back in: it restored focus after a render whenever focus had been inside the table before it, so a `Tab` that landed _outside_ the table during the render's animation frame got reeled straight back — trapping by rescue rather than by `preventDefault()`. It now remembers the specific element rather than a boolean, and restores only when that element is gone from the table _and_ focus has fallen to nothing.

  Four more ARIA corrections come out of the same pass. Unselected rows carry `aria-selected="false"` rather than nothing, because inside a `role="grid"` an absent `aria-selected` announces "not selectable at all" for rows that answer to click, ctrl-click and shift-click; the grid pairs it with `aria-multiselectable="true"`, without which those same rows announce a single-select grid. Loading placeholder rows carry `aria-busy="true"` — a placeholder is one cell against a grid advertising N columns, and padding it out to N is not an option, since cell count is exactly how the renderer tells a placeholder from a data row. The header row is mounted only once it actually owns headers, because a childless `role="row"` is a critical `aria-required-children` violation and an empty visible set is reachable both permanently, through `setColumnOrder([])`, and transiently, whenever `schema` and `visibleColumns` land as separate signal writes. And `instanceId` now always picks up a random suffix, including one you supply: two tables handed the same value used to mint identical cell ids and publish an `aria-activedescendant` that resolves document-wide to whichever grid comes first. `DataTable.instanceId` reports the resolved value, which is the one actually in the DOM.

  `aria-required-children` is no longer disabled in the axe suite — leaving it off is what let the original violation sit unnoticed. Two new source-level tests cover what neither jsdom nor axe can see: `tests/styles/contrast.test.ts` computes WCAG ratios straight from the token declarations, and `tests/styles/focusIndicator.test.ts` asserts that the cursor ring is re-composed against every annotation and filter tint that sets `box-shadow` on the same element at the same specificity — an omission that would silently erase the focus indicator on exactly the columns a user is most likely to inspect.

  Verified in a real browser against the reported setup. On a 266-column table with 1,330 header buttons, the whole `.dt-root` subtree holds five tabbable elements — the filter bar, `.dt-grid`, the two scroll regions and the hidden-columns gutter — and the same five at 4 columns, with six of eight columns hidden, and with three filters applied. A Tab from the control before the table reaches the one after it in six presses — five to walk the stops, one to leave — Shift+Tab retraces in the same six, and the walk passes _through_ the grid rather than around it. Neither held before: forward Tab never escaped at all, looping on `.dt-header-scroll` for as long as it was pressed, and the census stood at six elements at rest, thirteen after hiding six of eight columns, ten with three filters applied. The issue's own probe, `document.querySelector('.dt-root :focus')`, resolves to `.dt-grid` with a visible 2px ring where it used to stay `null`. `axe.run('.dt-root')` with every rule enabled — contrast included, which jsdom cannot compute — reports zero violations in both themes, with `aria-required-children`, `scrollable-region-focusable` and `color-contrast` all landing in the passes bucket, including with the hovered-header and selected-hovered-row backgrounds forced.

  Symptom this fixes: pressing Tab with focus just before the table never got past it — focus vanished, no control inside ever showed a ring, and neither Tab nor Shift+Tab could get back out without reloading the page. Tabbing past the table now takes six presses in either direction — five stops inside it, one to step off — and stays six as columns are hidden and filters pile up.

### Patch Changes

- 8d6de0c: Documentation: the mount container's bounded height is now stated as a requirement everywhere a user meets the mount API, instead of appearing only as an unexplained `style="height: 600px"` in a handful of snippets.

  The library is virtualized against the container. `VirtualScroller` reads `clientHeight` off the internal `.dt-body-scroll` element (`src/table/VirtualScroller.ts:245`) and renders `⌈clientHeight / rowHeight⌉ + 2 × bufferRows` rows, `bufferRows` defaulting to 5 (`:257-262`, `:103`). Nothing in the stylesheet introduces a height of its own — `.dt-root { height: 100% }`, `.dt-grid { flex: 1; min-height: 0 }` and `.dt-body-scroll { flex: 1; overflow: auto; min-height: 0 }` (`src/styles/02-shell.css:11-19`, `:33-38`, `:448-452`) each take what the level above gives them, so the mount container is the only place a concrete number can enter. There is no `height`, `maxHeight`, `minHeight`, `autoHeight` or `fitToContainer` option; sizing is the host page's job and the library never writes styles onto the element it is handed.

  **When the container is content-sized the chain runs backwards and virtualization disappears.** `setTotalRows()` writes an explicit `rowCount × rowHeight` px height onto `.dt-body` so the scrollbar is proportioned to the whole dataset (`VirtualScroller.ts:300-308`). `overflow: auto` on `.dt-body-scroll` clips that only while the scroller is constrained from above; against an auto-height parent `.dt-root`'s `height: 100%` resolves to `auto`, so `.dt-body-scroll` grows to fit its content rather than clipping it and `clientHeight` comes back as the height of the entire dataset. The computed visible range is then every row: a single `LIMIT <totalRows>` query (`src/table/TableBody.ts:732`) and one DOM row per result (`:812`). At 1M rows and the default 32px `rowHeight` that is a 32,000,000px element, `LIMIT 1000000`, and a million rows of DOM, where a 600px container would have rendered about 29.

  Two properties make this worth documenting loudly rather than filing as a footnote. It is **silent** — no thrown error, no `warning` event, nothing in the console. The one diagnostic that exists (`src/table/TableContainer.ts:357-368`) fires only when `getBoundingClientRect().height === 0` at construction, and an unbounded container has a perfectly ordinary non-zero height, just the wrong one, so it never trips. And it **scales invisibly**: on a few-hundred-row development fixture, rendering everything is fine, so the mistake ships and only surfaces on production-sized data, by which point the symptom (a frozen tab) looks nothing like its cause (a missing CSS rule).

  The requirement is now on every surface where a user or an agent writes mount code. `README.md` grows a `## Sizing the container` section — the canonical treatment, covering both correct layouts, the `min-height: 0` trap, the ancestor-height chain, and both failure modes — and the quick start leads with the container markup instead of starting at the JS. `docs/performance.md` states it as a prerequisite in the opening, since every threshold in that document assumes it, expands `### The virtual scroller` with the full mechanism, and adds it as the first entry under common pitfalls with a pasteable DevTools check. `docs/concepts/architecture.md` gains `### The height chain` and `### Why an unbounded container defeats virtualization` for the reader who wants the trace. `docs/troubleshooting.md` gains two FAQs — one for the slow/frozen symptom, one for the blank-table symptom — plus a `## Warning events` row for the zero-height `console.warn`, which had never been documented anywhere. `docs/api-reference.md`, `docs/glossary.md` (new **Mount Container** and **Virtual Scrolling** entries — the latter had no glossary entry at all), `docs/README.md`, `examples/README.md`, `llms.txt`, all nine integration guides and `docs/guides/theming.md` are updated in proportion, the last of these because a reader looking for sizing guidance lands on the `--dt-*` token table and needed to be told those tokens are not how you size the table.

  `AGENTS.md` gets the heaviest revision, because its canonical snippets are copied verbatim by coding agents and snippet (a) previously showed a bare `createDataTable()` call with no container markup — propagating the bug by construction. Snippet (a) now leads with the sized container, the section preamble makes the bounded height an assumption of every later snippet, the cheat-sheet states that container height is not an option, and the unbounded container is now pitfall 1.

  The public `container` option's JSDoc (`src/DataTable.ts`) carries the requirement too, so it appears in editor tooltips and in the generated reference rather than only in prose a reader has to go looking for.

  One real defect fixed along the way: `docs/integrations/vue.md`'s "Subscribing to events" snippet mounted into a bare `<div ref="host" />` with no height at all — a documented example that reproduced exactly the failure being described. It now matches the sized container used elsewhere in that guide.

  Symptom this addresses: a user drops the table into a page, it works on their test CSV, and on real data the tab freezes for seconds, memory climbs into the gigabytes and scrolling becomes unusable — because the container was never given a height and the "virtual" scroller was faithfully rendering all million rows.

- ef8a7b9: `rowHeight` now drives the `--dt-row-height` token, so a non-default row height stops rendering stretched cells off-centre — and `rowHeight` / `headerHeight` no longer collapse to `undefined` when omitted, which had been silently dropping the header's `min-height` on every table built through `createDataTable()`.

  `rowHeight` reached the virtual scroller's arithmetic (`src/table/VirtualScroller.ts:257-262`) and the inline height on each row element (`src/table/TableBody.ts:970`), but never `--dt-row-height`. That token is not decorative. `.dt-row` takes its height from it, and — the part that broke — so does the `line-height` that re-centres text in every cell using `align-self: stretch`: `.dt-cell--focused` (`05-data-grid.css:244`), `.dt-cell--derived` (`03-columns.css:399`), and all three annotation-tint families (`05-data-grid.css:332`, `:354`, `:377`). Those cells deliberately opt out of the row's `align-items: center` so their background and left stripe fill the whole cell rather than just the text line-box, which leaves `line-height` as the only thing centring them. With the token stuck at its 32px stylesheet default, a table built with `rowHeight: 48` drew 48px rows in which the focused cell — and every annotated or derived cell — centred its text against a 32px line box and sat 8px high against its neighbours. The taller the row, the worse the misalignment.

  `TableContainer` now publishes both `rowHeight` and `headerHeight` as `--dt-row-height` / `--dt-header-height` on `.dt-root`. Written as inline declarations, so the option wins over a stylesheet override of the same token. That precedence is the deliberate half of the fix rather than an accident of implementation: the row height is also the scroller's scroll arithmetic — which rows exist, where the viewport sits, how tall the scrollable content is — and that runs in JS where a stylesheet value is not visible. Letting CSS move the row height on its own would simply relocate the desync into the scroller, including dynamically through a media query the scroller never observes. One number, one place, and the token follows it.

  **A second defect surfaced while proving the first, and it was the more damaging one.** `createDataTable()` forwards `rowHeight: opts.rowHeight` and `headerHeight: opts.headerHeight` verbatim (`src/DataTable.ts`), so omitting either from the public options spread an explicit `undefined` over `TableContainer`'s defaults — the same hazard the constructor already guarded for `messages` and `colorScheme`, with these two missed. `TableBody` happened to carry its own `options.rowHeight ?? 32` fallback and so escaped, but `headerHeight` did not: `createHeaderRow()` interpolates it straight into `el.style.minHeight = \`${headerHeight}px\``, which produced the invalid `"undefinedpx"`. Browsers drop an invalid declaration silently, so **the documented 120px header default was never applied to any table created through the public API** — the header row had no `min-height`at all and depended entirely on its content to hold the visualizations open. Both fields now join the existing`??=` restoration block.

  Verified in Chromium rather than jsdom, which resolves no `var()` and computes no `line-height` and so cannot see any of this. `tests/browser/row-height.spec.ts` mounts real tables and reads computed style: at `rowHeight: 48` the token, the row box, and the focused cell's `line-height` are all `48px`, and at the default all three are `32px`, with the spec also asserting the focused cell is still `align-self: stretch` so it fails loudly rather than silently testing nothing if that ever changes. The unit tests in `tests/table/TableContainer.test.ts` cover the token contract and the explicit-`undefined` path; all five were confirmed to fail against the unfixed source before being kept. The full suite — 4,023 unit tests and all 21 browser specs, axe included — passes.

  `examples/06-custom-theme` was demonstrating the bug. It set `--dt-row-height: 28px` and `--dt-header-height: 104px` in `theme.css` and passed neither option, so its "compact variant" never applied: rows stayed 32px while stretched cells centred against a 28px line box, and the header ignored 104px. It now passes `rowHeight: 28` / `headerHeight: 104` and leaves the two tokens out of the stylesheet; measured in a browser, rows and the header now render at 28px and 104px. The theming guide's `### Sizing` section, the API reference, AGENTS.md and the `rowHeight` / `headerHeight` JSDoc all now state that these two tokens are outputs rather than inputs.

  Symptom this fixes: passing `rowHeight` produced rows of the right height whose focused, derived and annotated cells had their text sitting high inside them, and every table created with `createDataTable()` was missing the 120px header `min-height` it was documented to have.

## 0.5.1

### Patch Changes

- 24bd0e2: Build-toolchain bump: rebuild against Vite 8.0.13 (rolldown 1.0.1).

  The published bundle is unchanged in API and behaviour, but rolldown 1.0.1 chunks the output slightly differently:
  - The shared `ModalHost` lazy chunk is no longer emitted; its helpers are inlined into each modal consumer (`SQLFilterModal`, `DerivedColumnModal`, `DerivedColumnEditPanel`, `FilterPresetPanel`). Per-modal brotli sizes grow by ~10–30 bytes each.
  - The `VisualizationRegistry` (lazy ExportDialog) chunk grows from ~63.3 kB to ~67.6 kB brotli as more helper code resolves into it. Initial-load bundles are unaffected; only consumers that open the export dialog incur the extra bytes.

  Size-limit budgets in `.size-limit.cjs` are updated to match the new baseline.

## 0.5.0

### Minor Changes

- a7d429b: Add `derivedColumns` option to `createDataTable` and lazy-load the SQL / derived-column modal chunks.

  Set `derivedColumns: false` to hide the "+" add-column button and the per-header `f(x)` edit icon. The programmatic API (`actions.addDerivedColumn`, `actions.removeDerivedColumn`, `actions.updateDerivedColumn`) is unaffected.

  `SQLFilterModal`, `DerivedColumnModal`, `DerivedColumnEditPanel`, and `FilterPresetPanel` now load via dynamic `import()` inside the click handlers that open them. Consumers' bundlers chunk-split these out of the main bundle and only fetch them on first use. Combined with `expressionFilter: false` and `derivedColumns: false`, this lets consumers omit the `@codemirror/*` and `@lezer/highlight` optional peer dependencies entirely.

  No breaking changes. The `/advanced` entry's exports of these modal classes still drag CodeMirror through their static module-top imports — that remains the documented contract for the power-user entry.

  Tightened raw-SQL chip styling so the chip body no longer shows a `cursor: pointer` or an underline-on-hover affordance when `expressionFilter: false`. The chip stays visible (and removable via its `×`) but no longer hints at an action that does nothing.

## 0.4.1

### Patch Changes

- 1ead118: Fix: overlapping `BaseVisualization.updateFilters` calls no longer leave the brush / selection overlay desynced from the chart's data.

  `BaseVisualization` used a shared `isFilterUpdate` boolean to gate `syncVisualStateFromFilter`. When two `updateFilters` calls overlapped, the _first_ call's `finally` block reset the flag to `false` while the _second_ was still mid-await — so the second call's post-await read saw a stale `false` and skipped the brush / selection reset that should have happened for the latest filter state.

  `updateFilters` now bumps a `filterUpdateSequence` counter on entry, captures the local sequence, and the `finally` block only clears `isFilterUpdate` when its captured sequence still matches the current counter. Older calls' `finally` blocks become no-ops, so the flag stays `true` across the entire overlap window and every concurrent call observes the correct value after its await.

  Symptom this fixes: rapid brush-then-clear-then-brush gestures on a histogram (or any pattern that fired two `updateFilters` calls before the first resolved) could leave the brush rectangle painted on top of a chart whose underlying query had already moved on, so the visual selection no longer matched what was filtered in the table.

- 1ead118: Fix: `await createDataTable({ source })` and `await table.loadData(...)` now resolve only after the first table-body paint completes.

  Previously the public load promise resolved as soon as `loadDataImpl` returned, which happened _before_ the body's `initialize()` chain settled. The first SELECT was therefore still in flight when consumer code resumed after the `await`, so any action issued in that window (most visibly an `addFilter`) raced the unfiltered first fetch — and could be undone by the unfiltered result landing afterwards.
  - `TableContainer` now tracks `currentBodyInit: Promise<void>` (capturing each `TableBody.initialize()` chain, with a `.catch` that swallows transient body-init errors so they don't reject the public load promise) and exposes `whenBodyReady(): Promise<void>`.
  - `DataTable.loadDataImpl` awaits `tableContainer.whenBodyReady()` before emitting `loadComplete`, with a final `if (this.destroyed)` guard so a torn-down table fails loudly rather than leaking events to detached subscribers.
  - `TableBody.initialize` reorders work — subscribe to state first, run the manual `handleScroll` (when data is present), _then_ attach the virtual scroller's `onScroll` callback. Stops the scroller's auto-fired callback from racing the first manual fetch during `initialize`'s own await.

  This strictly tightens the existing timing contract — consumers can now rely on the first paint having happened by the time `await` returns. Callers that did not depend on the previous (looser) timing are unaffected.

  Symptom this fixes: code that did `const t = await createDataTable({ source }); t.actions.<...>` could observe the table empty for a few hundred ms after the await, and any actions issued in that window raced the first SELECT — most visibly, filters added before the body's initial fetch landed could be undone by the unfiltered result.

- 1ead118: Fix: CSV / JSON / Parquet exports and table scrolling no longer reorder rows within tie groups.

  DuckDB's `ORDER BY` is non-deterministic for tied keys, so two queries with the same `ORDER BY <user_sort>` could shuffle ties differently across runs. Without a tiebreaker:
  - Repeating an export of the same dataset with the same sort produced files with rows shuffled within tie groups (non-reproducible exports).
  - "Export selected rows" computed selection indices via `ROW_NUMBER() OVER(ORDER BY <user_sort>)`, then issued the export query with the same `ORDER BY`. The two orderings of tied rows could disagree, so the indices addressed _different_ underlying rows on the export — writing rows the user had not selected.
  - The scroll path re-fetched overlapping `LIMIT`/`OFFSET` windows, so rows could shuffle in place as the viewport moved.

  `ExportQuery.buildOrderByClause`, `ExportQuery.buildBaseQuery`, `ExportQuery.buildSelectedRowsQuery`, and `TableBody.buildRowQuery` now append `"__rowid__" ASC` as the final tiebreaker on every ordered query (skipped only when the user's sort already includes `__rowid__`). Empty-sort branches now emit `ORDER BY "__rowid__" ASC` instead of no `ORDER BY`. The Parquet empty-selection path switched from `WHERE FALSE` to `LIMIT 0` because `WHERE` must precede `ORDER BY` in the rewritten query.

  Symptom this fixes: exporting twice from the same filtered + sorted view yielded files with rows shuffled within ties, and "Export selected rows" could write rows the user hadn't actually selected when the sort column had duplicates.

- 1ead118: Fix: filters added immediately after `await createDataTable(...)` no longer briefly render unfiltered rows.

  `TableBody.fetchRows` had no way to drop late-arriving results when state changed mid-fetch. The body's initial unfiltered SELECT (kicked off during `initialize()`) could land in `rowDataCache` _after_ `invalidateCacheAndRefresh()` had cleared it, and `checkNeedsFetch` would then short-circuit because the cache appeared "full" — leaving the unfiltered rows on screen with no follow-up filtered query to correct them.
  - `fetchRows` now bumps a monotonic `fetchSequence` on entry and re-checks it after the worker resolves; superseded results are dropped _before_ they touch `rowDataCache`. The same counter is bumped in `invalidateCacheAndRefresh` and `destroy()` so cache invalidation and teardown both win against any in-flight fetch.
  - `fetchRows` now returns `boolean` — `true` when fresh rows landed, `false` when the fetch was dropped (superseded, no table, no visible columns, or destroyed). `fetchAndRender` skips the immediate render on `false` because the `finally` block has already queued a follow-up fetch that will paint the correct result.

  Symptom this fixes: code that does `const t = await createDataTable({ source }); t.actions.addFilter(...)` could see the unfiltered dataset render briefly before being replaced — and on some interleavings the filtered re-fetch was skipped entirely, so the unfiltered rows stayed on screen.

- 1ead118: Fix: filters issued right after `await createDataTable(...)` no longer race visualization init, and recycled placeholder rows no longer render with empty trailing cells.

  Two coupled fixes that both protect the post-`createDataTable` window when header visualizations are attached:
  - **Visualization first-paint barrier.** `attachVisualizations` now collects the initial `fetchData` promises from every visualization (via a new `BaseVisualization.waitForData(): Promise<void>`) and from both coordinators' `syncExistingFilters` calls (now `Promise<void>`-returning). `loadDataImpl` awaits `Promise.all([tableContainer.whenBodyReady(), pendingVizInit])` before emitting `loadComplete`, so a consumer's `addFilter` issued synchronously after `await createDataTable(...)` can no longer race viz init or land while a coordinator's filter-sync is still in flight.
  - **Placeholder row shape mismatch.** `TableBody.rowElementMap` could hold two structurally incompatible row shapes — full data rows (`visibleColumns.length` cells) and 1-cell loading placeholders. When a placeholder was promoted in place via `updateRowContent`, the loop's `min(columns, cells)` bound only rendered column 0, leaving columns 1..N empty and stripped of event listeners. `renderVisibleRows` now detects the cell-count mismatch, swaps in a fresh pool element with the correct shape, and refuses to return placeholder-shaped rows to the pool so they cannot contaminate later renders.

  Symptom this fixes: with header visualizations enabled, an `addFilter` issued synchronously after `await createDataTable(...)` could be silently ignored or applied against stale viz state. Separately, when a brush change rapidly grew the visible row count (e.g. 4 → 64), the new rows showed only the first column with empty space across the rest until the next render pass.

- 1ead118: Fix: histograms and value-counts no longer paint with stale aggregates when an in-flight fetch is superseded.

  The no-filter branch of `fetchData` in `Histogram`, `DateHistogram`, `TimeHistogram`, `IntervalHistogram`, and `ValueCounts` assigned `this.data = await fetch...()` _before_ running its post-await `seq !== this.fetchSequence || this.destroyed` guard. A stale result therefore wrote into `this.data`, repainted the canvas, and was only corrected when the newer fetch completed — producing a visible flash of outdated bins or category counts.

  Each subclass now stores the awaited result in a local variable, runs the guard, and only mutates `this.data` if the fetch is still current. This matches the existing guard already in place on the filtered branch and mirrors the `filterSequence` pattern in `CrossfilterCoordinator`.

  Symptom this fixes: rapidly toggling filters that hit a column's histogram (or value-count chart) caused a brief flash of outdated bin counts or category aggregates before the latest query corrected the canvas.

## 0.4.0

### Minor Changes

- 4ea2988: Make the documented quick-start work end-to-end. Several friction points
  in the published `0.3.1` build prevented consumers from getting a table
  on screen without reading the source of `WorkerBridge`.

  **🔴 Fix: Worker URL no longer broken in the published bundle.**
  The library's default worker construction (`new Worker(new URL('../worker/worker.ts',
import.meta.url), { type: 'module' })`) was rewritten by Vite's library
  build to an absolute path (`/assets/worker-XXX.js`) that resolved against
  the consumer's site root rather than against the bundle's installed
  location in `node_modules/`. Every `createDataTable()` call therefore
  failed with `Worker error: undefined` on first load. Setting `base: './'`
  in the library's Vite config switches the rewrite to a relative path,
  which `import.meta.url` resolves correctly.

  **BREAKING — CJS build dropped.** The library is browser-only (uses
  `Worker`, `IndexedDB`, `WebAssembly`); CJS environments can't run it
  regardless. The CJS bundle was structurally non-functional in `0.3.1`
  anyway — Terser substituted `import.meta.url` with `{}.url` (= `undefined`)
  during minification, so `new URL` threw synchronously, and the worker
  itself is an ES module that a CJS wrapper cannot load as
  `{ type: 'module' }`. Modern bundlers (Vite, webpack 5, Rollup, esbuild,
  Bun) all resolve `exports.import` first, so anyone consuming the library
  through a bundler is unaffected. Consumers calling
  `require('@jeyabbalas/data-table')` directly must switch to
  `import` syntax.

  `package.json` updates: `main` repointed to ESM; `require` paths removed
  from `exports['.']` and `exports['./advanced']`; `exports['./styles']`
  upgraded to an object form with a `types` field.

  **🟡 Fix: Root-relative and dot-prefixed URL strings now resolve correctly.**
  `source: '/sample.csv'` previously fell through the `startsWith('http')`
  discriminator and was passed to DuckDB as inline content — yielding a
  one-column garbage table with header `"/sample.csv"` and zero rows, with
  no error or warning. The classifier now recognizes `http://`, `https://`,
  `file:`, `data:`, `blob:`, protocol-relative `//host/...`, root-relative
  `/path`, and dot-prefixed `./path` / `../path` as URLs, and resolves the
  relative forms against `window.location.href` (matching `<img src>` and
  `fetch` semantics).

  **Fix: Ambiguous string sources now fail loud.** A single-line string
  that has no URL prefix and no JSON delimiter (e.g. `'sample.csv'`) now
  throws `LoadError` with the new error code `SOURCE_AMBIGUOUS` instead of
  silently letting DuckDB parse the literal text as a CSV header. The
  error message points the consumer at the fix (prefix the path with `/`
  or `./`).

  **Fix: `VERSION` constant now matches `package.json#version`.** The
  constant was hand-maintained and had drifted (`'0.2.0'` while the package
  shipped `0.3.1`). It's now substituted at build time via Vite's `define`
  so the two cannot diverge.

  **Fix: `import '@jeyabbalas/data-table/styles'` typechecks under strict TS.**
  The `./styles` export now resolves to a one-line type stub
  (`dist/styles.d.ts`) generated by the build, so consumers no longer hit
  TS2882 ("Cannot find module or type declarations for side-effect import").

  **Docs:** README quick-start now shows both the immediate-`source` and
  the mount-then-`loadData()` patterns; a new paragraph documents the URL
  resolution behavior and the `SOURCE_AMBIGUOUS` failure mode; a
  `checkBrowserSupport()` example highlights the existing pre-flight
  helper.

## 0.3.1

### Patch Changes

- b4b0a61: Fix: `loadData` and `clearSession` no longer leak per-dataset session state across dataset switches or shared preset managers.
  - `loadData` now clears the owned filter-preset manager, the annotation store, and the bridge query cache before loading the new dataset. The next snapshot persisted by `AutoSave` therefore reflects only the current dataset, not state inherited from whichever dataset was loaded previously.
  - `clearSession` now only clears `FilterPresetManager` instances created by the library itself. User-supplied managers passed via `presets: { manager }` (multi-table dashboards) are left untouched, since wiping them would destroy the other tables' presets.
  - A single table that uses the default `presets: true` is unaffected by the second change — its manager is owned, so `clearSession` keeps clearing it as before.

  Symptom this fixes: in a single-table app, saving a filter preset on dataset A and then loading dataset B left A's preset visible on B. After this change, the preset list resets between datasets, while session-restore on the same dataset (matching `tableName`) still re-populates it from the saved snapshot.

- 96b7f96: Fix: loading a new dataset (or destroying the DataTable on a shared bridge) now drops the previous base table from DuckDB instead of leaking it. Long-running dashboards that reload data many times in one page lifetime — or unmount tables in a multi-table dashboard — no longer accumulate orphan tables in the worker's DuckDB catalog.
  - `loadData` captures `state.baseTableName` before the new load and, on success, issues `DROP TABLE IF EXISTS` for the previous name. Skipped when the new load reuses the same name (`CREATE OR REPLACE TABLE` already replaced it atomically). A failed load leaves the previous data queryable.
  - `destroy()` drops `state.baseTableName` when the bridge is shared (`ownsBridge=false`). When the DataTable owns the bridge, `bridge.terminate()` discards the entire worker, so the drop is skipped.
  - `clearSession()` is unchanged — it still clears UI state and the IndexedDB snapshot but leaves the DuckDB table queryable until the next `loadData`.

  New API: `WorkerBridge.dropTable(tableName)`. Convenience for consumers managing ad-hoc tables via `bridge.query('CREATE TABLE …')`. Idempotent (uses `DROP TABLE IF EXISTS`) and quotes the identifier the same way the worker-side loaders do.

- b4b0a61: Fix: calling `loadData` twice with the same `tableName` no longer throws a DuckDB "Catalog Error: Table with name 'X' already exists!".

  The CSV / JSON / Parquet worker loaders now use `CREATE OR REPLACE TABLE` instead of `CREATE TABLE`, so a reload under the same name atomically replaces the previous registration. This came up in the demo when re-uploading a file whose content hash drove the same `tableName` as the prior load — the `loadData` call hit the conflict before the library could surface a useful error.

  Behavior with a brand-new `tableName` is unchanged.

## 0.3.0

### Minor Changes

- 1a228a8: Type tightening: `TableEvents` payload fields carrying mutable collections (`filterChange.filters`, `sortChange.sortColumns`, `selectionChange.selectedRows`, `columnChange.{visibleColumns, pinnedColumns, columnOrder}`, `derivedChange.derivedColumns`, `loadComplete.schema`) are now typed `readonly` / `ReadonlySet`. Phase 8 already cloned these at runtime; this completes the contract at the type level so handler-side mutation surfaces as `TS2540` instead of compiling silently. JavaScript consumers unaffected; TypeScript consumers that mutated the payload should clone via `.slice()` / `new Set(...)` at the destructuring point. See `docs/migration-guides/phase-9-readonly-event-payloads.md` for examples.

### Patch Changes

- 7e190b9: Phase 1 security audit: harden SQL/DOM/IndexedDB/export trust boundaries.

  **XSS fixes**
  - `TableContainer` fallback header (used by `/advanced` consumers without `actions`) no longer interpolates `colSchema.name`/`colSchema.type` into `innerHTML`; uses safe DOM construction.
  - `DataTable` stats placeholders now escape `messages.statistics.rowCount` / `filteredRowCount` outputs before splicing into `innerHTML`, so consumer-overridden i18n functions can't inject markup.

  **SQL hardening**
  - `quoteIdentifier` rejects empty strings and embedded NUL bytes with `SQLValidationError({ code: 'INVALID_IDENTIFIER' })`; tightened JSDoc on Unicode handling.
  - `formatSQLValue` emits `bigint` values as bare numeric literals (was previously falling through to a single-quoted string fallback).
  - Trust-boundary JSDoc added to `Actions.addRawSQLFilter`, `RawSQLFilter.sql`, the `case 'raw-sql':` site, and the `pattern` `regex` mode comment.
  - `filtersToWhereClause` JSDoc now states explicitly that callers must wrap the result in `WHERE (…)`.

  **CSV / export**
  - **Behavior change.** `exportToCSV` / `exportFromState` / `exportToClipboard` (CSV path) now neutralise cells whose first character is `=`, `+`, `-`, `@`, `\t`, or `\r` by prepending a single quote. Defuses CSV injection in Excel / LibreOffice / Google Sheets per OWASP guidance. Header-row column names go through the same escape. Consumers that pipe library-generated CSV directly into a non-spreadsheet tool will see the leading quote on those cells; remove it at your sink if needed.
  - New `sanitizeFilenameStem` strips path separators, NUL/control characters, and leading dots from `setSourceName` / `getExportFilename` inputs; caps stem length at 100.

  **Worker / IndexedDB**
  - `WorkerBridge.handleMessage` validates inbound `MessageEvent` shape; malformed messages are dropped with a console warning, and unknown `type` values reject the pending request with `WorkerInitError({ code: 'WORKER_PROTOCOL_VIOLATION' })`.
  - `WorkerBridgeOptions.workerUrl` and `duckdbBundles` JSDoc now spells out the trust boundary: developer-controlled, no scheme/origin validation.
  - `SessionStore.save` / `saveSync` surface IndexedDB transaction errors instead of swallowing them; `SessionStore.load` shape-checks the stored blob and returns `null` on missing required keys.
  - `AutoSave` maps `QuotaExceededError` to `PersistenceError({ code: 'PERSISTENCE_QUOTA_EXCEEDED' })`; `reconstructError` recognises `PERSISTENCE_*` codes alongside the existing `PERSIST_*`.

  **Tests**
  - Added `tests/security/` with 6 new test files (78 cases) covering CSV formula injection, filename sanitisation, snapshot tampering, worker protocol guards, quota error classification, and XSS smoke for the rendering paths.
  - Extended `tests/filters/FilterSQL.test.ts` with 13 new adversarial cases for `quoteIdentifier`, `formatSQLValue`, and string-injection-shaped patterns.

- c44f94b: Phase 2 — public API & packaging audit. Locks the published surface ahead of subsystem deep-dives in later phases.

  **Packaging**
  - Advertise `dist/advanced.cjs` via `package.json#exports["./advanced"].require` so Node CommonJS consumers (`require('@jeyabbalas/data-table/advanced')`) actually resolve. The CJS file was already emitted by `vite build` but was unrouted — a latent `ERR_PACKAGE_PATH_NOT_EXPORTED` for any CJS consumer of the advanced surface.
  - `tsconfig.build.json` now sets `stripInternal: true`, so JSDoc-tagged `@internal` symbols (e.g., `__resetModalHostForTests`) are dropped from emitted `.d.ts` declarations.

  **Documentation surface**
  - Resolved every typedoc warning (`docs:api:check` goes from 20 warnings → 0). Internal types referenced by public types but never publicly exported (`Signal`, `Computed`, `HistogramColors`, `AnnotationBase`, `EventCallback`) are listed in `typedoc.json#intentionallyNotExported`. Cross-tier `{@link}` references that typedoc cannot resolve (e.g., `{@link DataTable}` from a `/advanced` symbol) were swapped for plain backtick text following the precedent set in Phase 1. The `@media (prefers-color-scheme: dark)` reference in `dataTableTheme`'s JSDoc was wrapped in backticks so it renders as code instead of being parsed as a JSDoc tag.
  - Backfilled JSDoc on every top-level public symbol that was missing or thin: `VERSION`, the per-filter shape interfaces (`RangeFilter`, `PointFilter`, `SetFilter`, `NotSetFilter`, `NullFilter`, `PatternFilter`, `RawSQLFilter`), `Filter`, `FilterType`, `ColumnSchema`, `SortDirection`, `SortColumn`, `Strings`, `TableEvents`, `DataTableErrorOptions`, `DataFormat`, `LoadResult`, `LoadOptions`, `LoadDataResult`, `QueryCacheOptions`, `FilterPreset`, `FilterPresetCollection`, `SerializedRangeFilter` / `SerializedPointFilter` / `SerializedSetFilter` / `SerializedNotSetFilter` / `SerializedFilter`, `defaultStrings`, `DUCKDB_FUNCTIONS`, `DUCKDB_FUNCTION_DETAILS`, `dataTableTheme`, `dataTableHighlighting`, plus class-level docs on every `/advanced` class (`EventEmitter`, `AnnotationStore`, `AutoSave`, `CrossfilterCoordinator`, `StatsPanelCoordinator`, `VisualizationFactory`, `Histogram` / `DateHistogram` / `TimeHistogram` / `IntervalHistogram` / `ValueCounts`, `InteractionManager`, `FilterPanel` / `FilterPresetPanel` / `SQLFilterModal`, `DerivedColumnEditPanel` / `DerivedColumnModal` / `DerivedColumnManager` / `DefaultExpressionEditor` / `AddColumnButton`, `ExportDialog`, `AnnotationPopover`, `ColumnHeaderTooltipPopover`, `KeyboardNavigator`, `VirtualScroller`).

  **New exports**
  - Root entry (`@jeyabbalas/data-table`): `LoadDataResult`, `QueryCacheOptions` (referenced by the existing `WorkerBridge.loadData` and `WorkerBridgeOptions.cache`); the per-filter `Serialized*` union members (`SerializedRangeFilter`, `SerializedPointFilter`, `SerializedSetFilter`, `SerializedNotSetFilter`) plus `DateWrapper` so consumers round-tripping individual filters can name the shape directly instead of indexing into `SerializedFilter`.
  - `/advanced`: `BrushCapable`, `SelectionCapable` (the capability markers that compose `InteractiveVisualization`), `LoadJSONOptions` (`AnnotationStore.loadJSON` parameter shape), `ListenerErrorHandler` (`EventEmitter` constructor parameter shape).

  All additions are type-only; the runtime keys exposed by `Object.keys(rootModule)` and `Object.keys(advancedModule)` are unchanged, so the existing `tests/api-surface.exports.test.ts` deny / allow lists and the snapshot at `tests/__snapshots__/api-surface.snapshot.test.ts.snap` are still green without modification.

  **Source-only deduplication**
  - Removed the duplicate `ExpressionColumnDef` / `VectorColumnDef` re-exports in `src/persistence/types.ts`; `SerializedDerivedColumnDef` now references the canonical declarations from `src/derived/types.ts` directly. The original interfaces remain exported from the root entry.
  - Replaced the local `ContainerColorScheme` type in `src/table/TableContainer.ts` with a type-only import of the public `ColorScheme` from `src/DataTable.ts`. The two were structurally identical; consolidation removes a duplicate name from the public `.d.ts` surface.

  **Bundle-size budgets**
  - New `size-limit` dev dependency (`size-limit` + `@size-limit/file`) gates the brotli-compressed size of every published artifact. Phase 2 baselines (raw → brotli) were captured at 2026-04-26 and budgets were set with ~10–15 % headroom so unrelated peer churn does not trip the gate. Run `npm run size` locally; Phase 9 will tighten the caps and wire size-limit into CI.

  **No runtime behavior changes.** Tests: 2693 → 2946 (+253). `npm run docs:api:check`: 20 → 0 warnings.

- 1fdae4a: Phase 3 — Core reactivity, state, errors, modals, i18n. Hardens the substrate every later phase trusts.

  **Async destroy guards on `StateActions`**
  - `DataTable.destroy()` now calls a new `actions.markDestroyed()` first thing, before any other teardown step. After that flag flips, every public `StateActions` method short-circuits:
    - Sync mutators (filters, sort, column visibility, pin, width, header tooltip, selection, hover, focused-cell, and the `setOnFilterRemove` / `setOnDerivedChange` callback registrations) throw `DestroyedError`. Pure getters (`getUndoManager`, `getRawSQLFilters`, `getFiltersSQL`, `getColumnHeaderTooltip`, `getCompletionContext`) keep working so consumers can still read last-known state during teardown.
    - Async methods returning `Promise<void>` (`loadData`, `removeDerivedColumn`) and `Promise<typed-array>` (`getColumnValues`) and `Promise<{ valid, … }>` (`validateExpression`, `validateSQLFilter`) check the flag both at entry and after each `await` — if destruction landed mid-flight, they reject with `DestroyedError` and **drop** the post-await state mutation.
    - Async methods returning `{ success, error? }` (`addDerivedColumn`, `updateDerivedColumn`, `replaceDerivedColumn`) return `{ success: false, error: 'DataTable is destroyed' }` (or, for `replaceDerivedColumn`'s typed-error variant, `DerivedColumnError({ code: 'DESTROYED' })`) at the same checkpoints.
  - `DataTable.loadDataImpl` and `DataTable.clearSession` add post-await destroy guards so a destroy mid-load no longer emits `loadComplete` / `loadError` / `error` on a torn-down emitter, and no longer mutates state after `resetTableState` if the table was already torn down.
  - New tests: `tests/core/Actions.destroy.test.ts` (29 cases — sync mutator coverage, pre-call destroyed coverage on every async method, and three destroyed-during-await race tests) plus `tests/DataTable.destroy.race.test.ts` (8 integration cases — `table.actions.*` post-destroy, `loadData` mid-flight, `ready` replay race).

  **Error-code drift fix and lock test**
  - `docs/troubleshooting.md` error-code reference table updated to match what `src/` actually throws. Renamed `RESERVED_COLUMN_NAME` → `LOAD_RESERVED_COLUMN_NAME` (Phase 1 prefix-routing); replaced `DUPLICATE_ID` / `INVALID_SHAPE` / `VERSION_UNSUPPORTED` with their actual `ANNOTATION_*`-prefixed forms; added rows for `WORKER_PROTOCOL_VIOLATION` (Phase 1), `INVALID_IDENTIFIER` (Phase 1), `INVALID_ROWID`, `EXPORT_FAILED` (default), `PERSISTENCE_QUOTA_EXCEEDED` (Phase 1), `UNKNOWN` (`DataTableError` default), and a consolidated row for the rest of the `ANNOTATION_*` family pointing at `errors.ts`'s JSDoc list. Removed the `DUPLICATE_NAME` row (the duplicate-name path returns a string error, never sets that code).
  - New `tests/api-surface.error-codes.test.ts` programmatically scans every `code: 'X'` literal across `src/`, every subclass-default code, and an explicit indirect-codes allowlist (currently `PERSISTENCE_QUOTA_EXCEEDED` from `classifyPersistenceFailure`). Asserts every code appears in `docs/troubleshooting.md`'s error-code table and vice versa, modulo a small documented-but-currently-unwrapped allowlist (`CLIPBOARD_UNAVAILABLE` — Phase 7 will wrap it). Future PRs that add a new code without documenting it (or doc a code without throwing it) will fail this test.

  **Reactive substrate test gaps closed**
  - `tests/core/reactive-substrate.phase3.test.ts` (13 new cases) locks behaviour the audit found unverified: `Computed` does not auto-track reads (only declared `deps` trigger recomputation), `batch()` flushes pending notifications even when the callback throws and resets the depth counter for subsequent batches, `EventEmitter.emit()` iterates a snapshot of the listener set so `off()` from one handler does not skip later handlers in the same emit, post-`removeAllListeners()` emit is a no-op, `once()` unsubscribed before its first emit does not fire, and multiple handlers throwing in the same emit each route to `onListenerError` (or each microtask-rethrow when no handler is supplied) without aborting the emit loop.

  **ModalHost test gaps closed**
  - `tests/core/ModalHost.phase3.test.ts` (7 new cases) adds the nested-modal Esc behaviour (Esc on the inner host closes only inner; outer's z-index reservation and focus restoration to the inner-opener button are preserved), the `destroy()`-without-`close()` path (asserts `wheel` and `touchmove` document listeners are torn down and the open-stack reservation is released), and mixed inline-panel + portalled-modal stacking (modal base 1000 always tops panel base 50 regardless of open order).

  **Strict-TS rollout**
  - `tsconfig.json` now sets `exactOptionalPropertyTypes: true` (deferred from Phase 2 §10). Every public option type whose field is genuinely "optional and may be `undefined`" was widened from `prop?: T` to `prop?: T | undefined` so explicit-undefined consumer pass-throughs continue to compile. The runtime behaviour is unchanged; the api-surface snapshot reflects only the type-level diff. See [`docs/migration-guides/phase-3-exact-optional-properties.md`](./docs/migration-guides/phase-3-exact-optional-properties.md) for the full list of affected option types and the guidance for downstream apps that mirror the flag.
  - `noUncheckedIndexedAccess` was temporarily flipped on to identify and fix every offending site in `src/core/` (32 sites across `Actions.ts`, `UndoManager.ts`, `ModalHost.ts`, `columnHeaderTooltip.ts`). Sites were narrowed via post-bounds-check non-null assertions or `?? null` fallbacks. The flag stays disabled globally until Phase 9 flips it project-wide; subsystem phases 4–8 each clean their slice in turn.

  **No public-API runtime surface change.** `tests/api-surface.exports.test.ts`, `tests/api-surface.snapshot.test.ts`, `tests/api-surface.jsdoc.test.ts`, `tests/api-surface.private-paths.test.ts`, and `tests/api-surface.cjs-routing.test.ts` all stay green. Tests: 2946 → 3007 (+61). `npm run docs:api:check`: 0 → 0 warnings.

- 60a89f7: Phase 4 — Worker, data loading, type inference. Closes the largest remaining test gap in the repo and fixes the long-standing worker `cancel` TODO.

  **Worker-side cancel implemented**
  - `src/worker/dispatcher.ts` (extracted from `worker.ts` for testability) now tracks an in-flight `{ id, type }` reference and, on receipt of a `cancel` message whose `targetId` matches, calls `connection.cancelSent()`. Mismatched targetIds reply with `{ cancelled: false, reason: 'no-matching-inflight' }`. Previously the worker accepted the cancel message but did nothing — DuckDB kept grinding the orphaned query.
  - New error code `QUERY_CANCELLED` (worker-side, when DuckDB interrupts an in-flight query/load/export) is distinct from the existing `QUERY_ABORTED` (bridge-side, when the consumer's `AbortSignal` fires before the worker reply lands). Consumers branching on `QUERY_ABORTED` continue to work; `QUERY_CANCELLED` is purely additive. See [`docs/migration-guides/phase-4-cancel-codes.md`](./docs/migration-guides/phase-4-cancel-codes.md).
  - DuckDB does not ship a typed `CancelledError`; the worker maps interrupt-shaped rejection messages (`INTERRUPT`, `interrupted`, `cancelled`) to `QUERY_CANCELLED` via a single `isCancelRejection` helper. Future DuckDB-WASM versions could add a typed cancel class — the heuristic lives in one place behind a documented helper.
  - `docs/troubleshooting.md` gains the `QUERY_CANCELLED` row; `tests/api-surface.error-codes.test.ts` (Phase 3 lock) auto-validates the addition.

  **Loaders made testable: optional `{ db, conn }` context**
  - `loadCSV` / `loadJSON` / `loadParquet` accept an optional third `LoaderContext` argument. When supplied, the loader uses the provided `AsyncDuckDB` / `AsyncDuckDBConnection` instead of the module-level singletons in `src/worker/duckdb.ts`. Production callers (`worker.ts` → `dispatcher.ts`) omit it and behavior is unchanged. Internal seam — loaders are not exported from `src/index.ts` or `src/advanced.ts`.

  **End-to-end loader integration tests against real fixtures**
  - New `tests/helpers/duckdbNode.ts` builds a real `AsyncDuckDB` against `@duckdb/duckdb-wasm/dist/duckdb-node.cjs` using `worker_threads.Worker` plus a tiny bootstrap script (`tests/helpers/duckdbNodeWorkerBoot.cjs`) that installs the DOM-Worker shape on `global` so duckdb-wasm's worker module can run inside Node. Tests pass `{ db, conn }` directly into the loaders.
  - New `tests/helpers/fixtures.ts`, `tests/helpers/mockWorker.ts` round out the test infra. `mockWorker` consolidates the inline mock-worker patterns previously duplicated in `tests/data/WorkerBridge.workerFactory.test.ts:18-24` and `tests/security/workerBridgeProtocol.test.ts`.
  - New tests:
    - `tests/worker/loaders/csv.integration.test.ts` (13) — titanic, nyc_taxi (100k), vins_de_france, us_customer_orders, plus reserved-column / delimiter / timezone / string-vs-buffer paths.
    - `tests/worker/loaders/json.integration.test.ts` (12) — titanic, nyc_taxi, vins_de_france, test_patterns, plus NDJSON auto-detection and option validation.
    - `tests/worker/loaders/parquet.integration.test.ts` (8) — titanic, nyc_taxi, numeric-stress, datetime-stress, plus selective `columns` and reserved-name rejection.
    - `tests/worker/loaders/numericStress.test.ts` (14) — locks per-format type inference for mixed-type, all-NULL, single-value, scientific notation, extreme magnitudes.
    - `tests/worker/loaders/datetimeStress.test.ts` (19) — locks per-format DATE / TIME / TIMESTAMP / TIMESTAMPTZ behavior, epoch / Y2K / leap-year boundaries, ambiguous date strings staying VARCHAR, and one documented quirk: `str_date_compact` (8-digit numerics) is sniffed as integer by DuckDB CSV.
    - `tests/worker/cancel.test.ts` (8) — dispatcher cancel paths, in-flight tracking, INTERRUPT-message rewrap to `QUERY_CANCELLED`.

  **Type inference + pattern detection behavior locked**
  - `tests/data/TypeInference.behavior.test.ts` (18) — drives `inferStringColumnType` against a real DuckDB connection. Locks: all-NULL → string with confidence 0, mixed-type → string, scientific notation → float, leading zeros, boolean variants (`true`/`false`/`yes`/`no`/`Y`/`N`/`1`/`0`), ISO date/timestamp/time, US (MM > 12 → `month >12` resolution wait, day > 12) and EU disambiguators, ambiguous-slash dates → string, high-cardinality strings, and the `minConfidence` demotion gate.
  - `tests/data/PatternDetector.behavior.test.ts` (13) — UUID / email / URL / IPv4 / phone / identifier acceptance plus tie-breaking precedence and a deferred-feature lock asserting currency / percentage / unit strings currently return `pattern: null` (so adding those detectors later becomes a deliberate, observable change).
  - `tests/data/QueryCache.invalidation.test.ts` (6) — default `maxEntries=100` LRU eviction, 200-distinct-set stress, every `state.*` signal triggers `bridge.clearQueryCache`, unsub stops triggers, TTL=0 immediate-expiry semantics, and TTL boundary hit/miss.

  **WorkerBridge race / lifecycle / error round-trip**
  - `tests/data/WorkerBridge.cancel.test.ts` (6) — early `AbortSignal.aborted` → `QUERY_ABORTED`, mid-flight abort dispatches a `cancel` `WorkerMessage` with the matching `targetId`, worker `QUERY_CANCELLED` reply reconstructs as `QueryError({ code: 'QUERY_CANCELLED' })`, cancel-after-completion is a no-op, abort-listener cleanup, cache not poisoned by aborted SELECT.
  - `tests/data/WorkerBridge.parallel.test.ts` (4) — 100 concurrent queries replied in reverse / random order all resolve to the matching caller; one failing query among 99 successes only rejects that promise; identical SELECTs hit the cache and don't re-dispatch.
  - `tests/data/WorkerBridge.lifecycle.test.ts` (6) — `initializeTimeoutMs` honored on inert workers, `terminate()` rejects every pending request with `WorkerTerminatedError`, terminate→re-`initialize()` flow, two-bridge isolation, `isInitialized()` flips, no-op on uninitialized bridge.
  - `tests/data/WorkerBridge.errorRoundTrip.test.ts` (20) — every error subclass (`WorkerInitError`, `WorkerTerminatedError`, `QueryError` × 3 codes, `LoadError` × 2, `SQLValidationError`, `DerivedColumnError` × 2, `PersistenceError` × 2, `AnnotationError`, `ExportError`, `ConfigurationError` × 2, `DestroyedError`) round-trips with `code` / `details` / `message` preserved. BigInt in `details` survives structured-clone. No-code error defaults to `QueryError(QUERY_RUNTIME)`.
  - `tests/data/WorkerBridge.bundles.test.ts` (5) — `duckdbBundles` forwarding into the `init` payload (omitted, present), `workerFactory` failure paths surface `WorkerInitError({ code: 'WORKER_CRASHED', details.source })`, `workerUrl` constructor failure path.

  **Performance baseline (opt-in)**
  - `tests/performance/benchmarks.duckdb.test.ts` (4) — gated by `RUN_DUCKDB_PERF=1`. Budgets keyed off local M1 medians × 4-5 for CI variance: nyc_taxi.parquet load < 8000ms; nyc_taxi.csv load < 15000ms; 100 cached SELECTs < 150ms; 100 uncached random-WHERE COUNT(\*)s < 3000ms. Default `npm test` skips the file.

  **Strict-TS rollout for the data + worker slice**
  - `noPropertyAccessFromIndexSignature: true` was temporarily enabled and the data + worker slice cleaned: 11 sites in `src/worker/duckdb.ts` (interval-shape reads) and `src/worker/loaders/common.ts` (DESCRIBE row reads) flipped to bracket access. Flag is OFF globally — `~83` sites in other slices (`src/annotations/`, `src/filters/FilterPresets.ts`, `src/persistence/SessionStore.ts`, `src/table/`, `src/visualizations/histogram/IntervalHistogramData.ts`) remain to be cleaned by their respective phases per the Phase 0 §11 routing (Phase 5 / 6 / 7 / 8). Phase 9 flips the flag globally.
  - `noUncheckedIndexedAccess: true` was temporarily enabled and the data + worker slice cleaned: 17 sites in `src/data/TypeInference.ts` (regex `match[i]` reads + `daysInMonth[month-1]` access) and `src/worker/loaders/{common.ts, json.ts}` flipped to non-null-assertion-after-bounds-check. Flag is OFF globally; subsystem phases continue cleaning per Phase 0 §11.

  **Worker dispatcher extracted for testability**
  - `src/worker/worker.ts` is now a thin entry point that wires `self.onmessage` → `handleMessage` from the new `src/worker/dispatcher.ts`. The split lets tests drive `handleMessage` directly via vi.mock against `./duckdb` and `./loaders/*`. Two `@internal` test-only exports (`__resetInFlightForTests`, `__getInFlightForTests`) are stripped from `dist/.d.ts` by `stripInternal: true` (Phase 2). No public-API change.

  **Tests:** 3007 → 3163 (+156 added; 4 opt-in-skipped → 152 active in default run). **Coverage:** every metric ticked up — statements 73.17% → 74.66%, branches 60.15% → 61.57%, functions 78.28% → 80.47%, lines 75.01% → 76.46%. Worker loaders move from near-zero to 89-93% per file. **No public-API runtime surface change** — every api-surface gate (`exports`, `snapshot`, `jsdoc`, `error-codes`, `private-paths`, `cjs-routing`) stays green untouched. **No new dependencies** added — `@duckdb/duckdb-wasm` was already a peer dep.

- 89ddcf1: Phase 5 — Filters & derived columns. Hardens the management layer
  behind the seven filter types and the two derived-column kinds, closes
  remaining test gaps, and lands the Phase 0 §11-routed strict-TS slice
  for `src/filters/` + `src/derived/`.

  **Two consumer-visible behavior changes**
  - `FilterPresetManager.save` and `.rename` now throw
    `ConfigurationError({ code: 'PRESET_DUPLICATE_NAME', details: { name } })`
    when the trimmed name collides with another preset. Previously
    duplicates silently coexisted, which made the picker show two
    identically-named entries. `importFromJSON` keeps importing — duplicate
    presets within the imported file or against the existing collection
    are skipped and reported on the `errors[]` channel rather than
    throwing. Migration: [`docs/migration-guides/phase-5-preset-name-uniqueness.md`](./docs/migration-guides/phase-5-preset-name-uniqueness.md).
  - `actions.addDerivedColumn` and `actions.updateDerivedColumn` (rename
    path) now reject the reserved name `__rowid__` with the message
    `Column name "__rowid__" is reserved for the synthetic row id`. The
    duplicate-name guard already caught this in the typical post-load
    state; the explicit reservation closes a hole in the pre-load case
    and produces a clearer error message. `replaceDerivedColumn` is
    unaffected (rename is already rejected separately). The
    `Promise<{ success: boolean; error?: string }>` return shape is
    unchanged — no new error class, no api-surface delta. Migration:
    [`docs/migration-guides/phase-5-derived-rowid-reservation.md`](./docs/migration-guides/phase-5-derived-rowid-reservation.md).

  **New error code routed to `ConfigurationError`**
  - `PRESET_DUPLICATE_NAME` joins the `CONFIG_*` / `OPTIONS_*` / `CONTAINER_*` /
    `BRIDGE_*` / `INVARIANT` family so worker-boundary error reconstruction
    rebuilds it as `ConfigurationError`. Documented in
    `docs/troubleshooting.md`; the Phase 3 `tests/api-surface.error-codes.test.ts`
    lock auto-validates the addition.

  **Documentation drift fix (carryover from Phase 3)**
  - `docs/troubleshooting.md` section 16 still referenced the old
    `RESERVED_COLUMN_NAME` heading. Renamed to `LOAD_RESERVED_COLUMN_NAME`
    to match the table at line 51 (Phase 3 renamed the table entry but
    missed the section heading). Body updated to mention the
    derived-column-add-time reservation.

  **Tests added** — 64 new cases across 9 files; 1 new file:
  - `tests/filters/FilterSQL.test.ts` (+14) — pattern NULL handling for
    every mode, special chars in `point`/`set`/`not-set` value-side
    payloads, range with Date+`maxInclusive` and Date+`Infinity`, range
    with bigint bounds, raw-sql synthetic-key collision precedence.
  - `tests/filters/RawSQLFilter.test.ts` (+3) — empty-string label
    fallback, label round-trip including `undefined`.
  - `tests/filters/FilterRoundTrip.test.ts` (NEW, 21) — every filter type
    serialised → deserialised through both the structured-clone-equivalent
    path (preserves Date / Infinity / bigint) and the JSON path (FilterPresetManager
    export/import; documents the Infinity → null limitation).
  - `tests/filters/FilterPresets.test.ts` (+8) — name-uniqueness
    contract on `save` / `rename` / `importFromJSON`, full round-trip
    every filter type via `save` → `exportToJSON` → `importFromJSON` →
    `load`.
  - `tests/filters/SQLFilterModal.test.ts` (+6) — open-time autocomplete
    refresh including derived columns (live `derivedChange` refresh while
    the modal is open is deferred to Phase 8), empty / whitespace-only
    SQL gating on Validate and Apply.
  - `tests/filters/CrossfilterQuery.test.ts` (+1) — documents the
    divergence between `splitCrossfilterFilters` and
    `filtersToWhereClause` when the `column` argument matches a
    raw-sql synthetic key (only `filtersToWhereClause` has the explicit
    raw-sql carve-out).
  - `tests/derived/DerivedColumns.test.ts` (+4) —
    `addDerivedColumn({ name: '__rowid__' })` reservation in both
    schema-loaded and pre-load states; `updateDerivedColumn` rename
    refuses `__rowid__`; `setColumnOrder` reordering derived columns is
    undoable.
  - `tests/derived/replace-derived-column.test.ts` (+1) — transitive
    multi-level cascade (a → b → c): replacing `a` with a numeric
    expression breaks both direct dependent `b` and transitive dependent
    `c`; `DEPENDENTS_INCOMPATIBLE.details.dependentsAffected` enumerates
    both.
  - `tests/derived/DerivedColumnModal.test.ts` (+3) — kind toggle
    preserves expression text and vector textarea content across mode
    round-trips; clears the validation chip when toggling.

  **Strict-TS slice cleanup (Phase 0 §11 routing)**
  - `noPropertyAccessFromIndexSignature: true` was temporarily enabled
    and the **34 sites in `src/filters/FilterPresets.ts`** flipped to
    bracket access (concentrated in `importFromJSON`'s validation
    switch). Other slices (`src/annotations/`, `src/persistence/`,
    `src/table/`, `src/visualizations/histogram/IntervalHistogramData.ts`)
    remain to be cleaned by Phases 6 / 7 / 8; flag stays OFF globally
    until Phase 9.
  - `noUncheckedIndexedAccess: true` was temporarily enabled and the
    filters + derived slice cleaned: **102 sites** total —
    `FilterPanelField.ts` (~70 sites: `inputs[N]?.value` and
    `inputs[N].value` patterns in DOM-node iteration loops),
    `FilterPresets.ts` (2 sites), `DerivedColumnManager.ts` (~6 sites:
    `findIndex`-then-direct-access patterns and topological sort
    loops), `DerivedColumnModal.ts` (~25 sites: `lines[i]` reads after
    bounds checks). Pattern: post-bounds-check non-null assertion
    `arr[i]!`. Other slices cleaned by their respective subsystem
    phases; flag stays OFF globally until Phase 9.

  **Tests:** 3163 → 3227 (+64 in default run; opt-in skipped count
  unchanged). **Coverage:** thresholds met; metrics ticked up vs Phase 4
  baseline. **No public-API runtime surface change** — every api-surface
  gate (`exports`, `snapshot`, `jsdoc`, `error-codes`, `private-paths`,
  `cjs-routing`) stays green untouched. **No new dependencies** added.

- 8fa1838: Visualizations & stats hardening (review-plan Phase 6).
  - All five `BaseVisualization` subclasses (`Histogram`, `DateHistogram`,
    `TimeHistogram`, `IntervalHistogram`, `ValueCounts`) now route
    `fetchData` failures through `options.onError({ stage: 'fetch' })`
    instead of swallowing them with `console.error`. The facade re-emits
    these as `error` events with `source: 'visualization'`. The empty-canvas
    rendering after error is unchanged. See
    `docs/migration-guides/phase-6-viz-fetch-error-routing.md` for the
    consumer-side impact (consumers branching on the `error` event will
    start seeing fetch failures they could previously only observe in the
    developer console).
  - Added ~85 new test cases across 9 new files + 3 extensions:
    histogram math correctness against real DuckDB (numeric, date /
    timezone-stable, time, interval), value-counts top-N + "Other" cap with
    high cardinality, `BaseVisualization` lifecycle / in-flight destroy /
    onError contract, registry tie-break determinism, full fall-through to
    `PlaceholderVisualization`, `CrossfilterCoordinator` filter-flow
    integration, `StatsFormatters` line-2 edge cases.
  - Strict-TS slice cleanup for `src/visualizations/` + `src/statistics/`:
    `noPropertyAccessFromIndexSignature` (4 sites in
    `IntervalHistogramData.ts`) and `noUncheckedIndexedAccess` (~146 sites)
    are now clean for the slice. Both flags remain disabled globally; the
    remaining slices land in Phases 7 / 8 / 9.

- 676bd80: Persistence, annotations, and export hardening (review-plan Phase 7).
  - `coerceLoadedSnapshot` in `src/persistence/SessionStore.ts` now rejects
    snapshots whose `version` is not an integer in `[1, SNAPSHOT_VERSION]`.
    Future-version blobs (e.g., `version: 6` from a newer library that wrote
    the IDB row before a downgrade) load as `null` so the table boots fresh
    rather than risk misinterpreting unknown fields. Pre-1.0 clean break:
    no migration framework. See
    `docs/migration-guides/phase-7-snapshot-version-policy.md`.
  - `AutoSave` latches a one-shot quota circuit-breaker on the first
    `PERSISTENCE_QUOTA_EXCEEDED` error. Subsequent debounced saves become
    no-ops until `enable()` is re-entered (the canonical reset is
    `actions.clearSession()`'s built-in `disable()` → `enable()` cycle).
    Consumers see exactly one `onError` per quota episode instead of one
    per state mutation. Non-quota errors (`SAVE_FAILED`) are NOT latched.
    See `docs/migration-guides/phase-7-autosave-quota-circuit-breaker.md`.
  - Vector value pool dedup is documented as **reference-identity, not
    content-hash**. New JSDoc on `PooledVectorColumnRef` /
    `VectorValuePoolEntry` makes the contract explicit, and a new
    regression test in `tests/persistence/serialization.test.ts` locks
    the semantic (two structurally-identical-but-distinct arrays produce
    two pool entries; same array reference across stack entries shares
    one entry).
  - New tests: `~65 cases across 4 new files + 6 extensions` covering
    snapshot version policy (12), AutoSave quota circuit-breaker (8),
    vector pool reference-identity (2), DateWrapper timezone stability
    (6), AnnotationStore tableName Signal binding (6), CSV
    formula-injection prefixes (=, +, -, @, \t, \r — 11), Parquet
    round-trip via real DuckDB (5 cases, mixed types + scope variants),
    ExportDialog system-columns toggle (4), JSON BigInt + Date round-trip
    through `JSON.parse` (5), Clipboard format / size invariants (3), and
    CSV `__rowid__` end-to-end with BIGINT decimal-string formatting (3).
  - Strict-TS slice cleanup for `src/persistence/` and `src/annotations/`
    (Phase 0 §11): `noPropertyAccessFromIndexSignature` and
    `noUncheckedIndexedAccess` are clean for these two slices. Both
    flags remain disabled globally; the remaining slices land in
    Phases 8 / 9.
  - Documentation: cross-tab race (last-writer-wins, no
    `BroadcastChannel`), AutoSave quota circuit-breaker behaviour,
    snapshot version-policy contract added to
    `docs/guides/session-persistence.md`.
  - JSDoc: clarified the BigInt safe-vs-unsafe coercion in `JSONExport`
    and the no-size-precheck contract on `Clipboard.copyToClipboard`.

- f22a19e: Table UI rendering, accessibility, and i18n hardening (review-plan Phase 8).
  - **Event payloads are independent shallow copies.** Every
    `TableEvents` payload field that carries a mutable collection
    (`Filter[]`, `SortColumn[]`, `Set<number>`, `string[]`,
    `DerivedColumnDef[]`) is allocated fresh at emit time. Pre-fix
    consumers that mutated the payload from a handler silently corrupted
    the live signal value; post-fix the mutation is contained in the
    consumer's copy. Item identity inside the collection is unchanged —
    treat the items as read-only. Runtime contract only; the typed
    `readonly` markers on `TableEvents` are deferred to Phase 9 so this
    release lands without forcing a TS2540 on consumer destructure-and-
    mutate code. See
    `docs/migration-guides/phase-8-event-payload-immutability.md`.
  - **`SQLFilterModal` and `DerivedColumnModal` autocomplete refresh
    live.** Both modals subscribe their open editor to `state.schema` and
    `state.derivedColumns` so adding a derived column elsewhere in the UI
    while the modal is open updates the autocomplete dropdown without
    remounting. Cursor / focus / scroll preserved via the editor's
    existing `Compartment.reconfigure` path
    (`CodeMirrorExpressionEditor.updateCompletionContext`). Microtask
    debounce so a bulk reconcile (undo / redo / session restore)
    collapses to one editor dispatch. New shared helper
    `src/sql-editor/wireLiveCompletionContext.ts` (internal). See
    `docs/migration-guides/phase-8-sql-modal-live-autocomplete.md`.
  - **i18n: 5 new translatable strings.** Added
    `derived.expressionPlaceholder`, `derived.availableColumnsLabel`,
    `export.includeSystemColumnsLabel`, `a11y.resizeHandleLabel`, and
    `a11y.loadingRowLabel(rowNumber)`. Sites: `DefaultExpressionEditor`
    (placeholder + column-hint label), `ExportDialog` (system-columns
    checkbox), `ColumnResizer` (drag-handle ARIA), `TableBody`
    (loading-row placeholder text). `DefaultExpressionEditor`,
    `ColumnResizer`, and `TableBody` gained an optional
    `messages?: Strings` constructor option (Tier-2, additive). The
    bundled `TableContainer` and `ColumnHeader` plumb this automatically;
    consumers using a custom `editorFactory` should forward `messages`
    themselves. French overrides extended in `examples/07-i18n-french/`.
  - **`AnnotationPopover` and `ColumnHeaderTooltipPopover`: stale
    aria-describedby fix.** A sequence of `show(A) → show(B)` previously
    left A's `aria-describedby` pointing at the popover after the popover
    had moved on to B. Both popovers now clear the previous anchor's
    attribute before re-pointing.
  - **`ExportDialog` label-control association.** The CSV / JSON select
    elements gained `for` / `id` pairing (axe `select-name` rule) and the
    headers / pretty-print checkboxes are now wrapped inside their labels
    for implicit `label` association. Surfaced by the new axe scenarios.
  - **Comprehensive axe-core suite.** `tests/a11y/axe.test.ts` expanded
    from 1 scenario (empty grid) to 12: filters open, sort active, every
    modal (Export / SQL filter / Derived column), every popover
    (annotation + header tooltip), light + dark mode, multi-table,
    `dir="rtl"` smoke. Modal scenarios re-enable `aria-required-children`
    (relaxed only for the table-root toolbar-sibling pattern). The select-
    name and checkbox-label fixes in `ExportDialog` were caught by this
    expansion.
  - **Tests added: ~50+ new cases across 8 new files + 5 extensions.**
    Event-payload immutability (9), SQLFilterModal live-refresh (6),
    DerivedColumnModal live-refresh (3), DataTable.i18n keys (3),
    DefaultExpressionEditor messages (2), `buildCompletionContext` edges
    (4), KeyboardNavigator undo / redo / copy (5), VirtualScroller edges
    (5), AnnotationPopover multi-anchor (2), axe-core scenarios (10
    new), and the meta-scanner
    `tests/i18n/hardcodedStringsScan.test.ts` that prevents future
    hardcoded English strings from sneaking back in.
  - **Strict-TS slice cleanup.** `noPropertyAccessFromIndexSignature`
    and `noUncheckedIndexedAccess` enabled temporarily, applied to
    `src/table/{Cell,ColumnHeader,ColumnReorder,KeyboardNavigator,TableBody,TableContainer}.ts`
    (~50 sites) plus 3 sites in `src/export/ExportQuery.ts` missed by
    Phase 7. Both flags reverted to `false` globally per the per-phase
    routing — Phase 9 flips globally.
  - **Documentation.** `docs/guides/accessibility.md` adds a structured
    manual screen-reader test plan (VoiceOver / NVDA / JAWS matrix), a
    Lighthouse contrast-verification recipe, and an explicit "what's not
    yet supported" section (`prefers-contrast: more`, `forced-colors`,
    touch + drag). `docs/guides/i18n.md` documents the 5 new keys and
    the meta-scanner.
  - No public-API symbol moves; `tests/api-surface.exports.test.ts` and
    `tests/api-surface.snapshot.test.ts` remain green untouched.

- 1a228a8: Surface `AnnotationError` in the `MUST_EXIST_AT_ROOT` API gate (`tests/api-surface.exports.test.ts`). The class was already exported from `src/index.ts` and tracked by `tests/api-surface.snapshot.test.ts`; this aligns the explicit gate manifest with the runtime exports so future drift surfaces immediately.
- 1a228a8: Phase 9 — performance, memory, release readiness. Tightened coverage thresholds (76 / 63 / 81 / 77 — actuals minus 1 pp) and bundle-size budgets (root ESM 7.7 kB, lazy ExportDialog 81 kB ESM, etc. — actuals + ~5 % headroom). Added an opt-in perf suite (`npm run test:perf`, `RUN_DUCKDB_PERF=1` / `RUN_LIFECYCLE_STRESS=1`) covering 1 M-row filter latency, 10 k annotation insert / lookup, scroll-handler frame budget, 1000-cycle create / destroy stress, and shared-bridge / 1k-mutation autosave memory leak gates. Wired `npm run size` into the CI matrix as a third job. Added high-contrast + forced-colors CSS for `prefers-contrast: more` and `forced-colors: active`. Removed the dead-code `splitCrossfilterFilters` (was never exported). Coalesced duplicate `columnChange` emit on column re-pinning via `queueMicrotask`. Defensive shallow-clone of `loadComplete.schema`. New `warning` event with `code: 'PERSISTENCE_VERSION_REJECTED'` when `SessionStore.load()` rejects a stored snapshot whose version is outside `[1, SNAPSHOT_VERSION]`. Documented OIDC trusted publishing in `DEVELOPMENT.md`. Refreshed `docs/performance.md` with a 0.2.0 benchmark snapshot.

## Before 0.3.0

Changes made after 0.1.0 and before the project moved to changesets in April
2026, written by hand. No version was released for them alone: they are part
of 0.3.0, the first version cut with changesets, whose entry above lists only
its changesets. 0.3.0 was never published; 0.3.1 is the first version on npm.
There was no 0.2.0 release: `package.json` was bumped to 0.2.0 by hand just
before that first changesets release, whose minor bump then made it 0.3.0.

### Added

- **Public SQL editor primitives for host-app embedding.** The library now
  exposes the building blocks needed to assemble a SQL-, schema-, and
  DuckDB-aware CodeMirror editor _outside_ the data table — for filter
  preset composers, derived-column wizards, query-template editors, etc.
  Three new exports on `@jeyabbalas/data-table/advanced`:
  `createSqlExtensions(context, options?)` returns a CodeMirror
  `Extension[]` (PostgreSQL grammar + schema/function autocomplete +
  optional theme) ready to drop into any `EditorState.create({ extensions
})`; `buildCompletionContext(columns, options?)` normalizes any
  column-like array (`ColumnSchema[]`, ad-hoc `[{name, type}, …]`) into the
  `CompletionContext` shape; and `DUCKDB_FUNCTION_DETAILS` carries the
  curated `{ name, category, description }` metadata used to populate the
  autocomplete `detail` (category) and `info` (one-line description)
  fields. The library theme (`dataTableTheme`, `dataTableHighlighting`) is
  also re-exported from `/advanced` for hosts that opt out of
  `includeTheme` and want to apply the theme separately. The bundled
  `CodeMirrorExpressionEditor` is now a thin wrapper around
  `createSqlExtensions`, so its autocomplete dropdown picks up the new
  category chip and description panel for free — a visible UX upgrade with
  no public API change. `DUCKDB_FUNCTIONS` keeps its names-only shape and
  is now derived from `DUCKDB_FUNCTION_DETAILS` so the two cannot drift.
  Example 14 (`examples/14-standalone-sql-editor/`) demos two
  host-assembled editors (filter SQL composer + derived expression
  composer) that share a data table's live schema via
  `actions.getCompletionContext()` and refresh their autocomplete on every
  `derivedChange` via a single `Compartment.reconfigure()`.
- **Custom column-stats panels.** A new `BaseStatsPanel` abstract class
  (Tier-2, `@jeyabbalas/data-table/advanced`) plus a per-instance
  `StatsPanelRegistry` (Tier-1, root) lets downstream apps replace the
  library's built-in two-line stats display in a column header — the
  `.dt-col-stats` slot — with their own DOM and DuckDB queries. The
  registry is empty by default; when no registration matches a
  column's `DataType`, the library falls back to `formatDefaultStats`,
  so existing apps see no behavior change. Per-instance via
  `createDataTable({ statsPanelRegistry })`; the module-scoped
  `defaultStatsPanelRegistry` is the implicit fallback when omitted.
  Lifecycle: `constructor(container, column, options)` → `update(stats:
ColumnStatsData | null)` (called with `null` once on mount, then
  with each `ColumnStatsData` the column's visualization emits) →
  `updateFilters(filters: Filter[])` (called on every filter change
  before any subsequent `update` from a viz refetch; default
  implementation only refreshes `this.options.filters`) →
  `setHoverStats(html: string | null)` (HTML string from the
  visualization's hover snippet; default no-op) → `destroy()`. Panel
  options carry `{ tableName, bridge, filters, messages, onError }`;
  errors route through `onError(err, { source: 'stats-panel', column,
phase: 'construct' | 'update' | 'hover' | 'fetch' | 'destroy' })`
  and are re-emitted on the facade's `error` event with `source:
'stats-panel'` (a new discriminant in `TableErrorSource`). Tier-1
  exports: `StatsPanelRegistry`, `defaultStatsPanelRegistry`,
  `StatsPanelRegistration`, `StatsPanelConstructor`. Tier-2
  (`/advanced`): `BaseStatsPanel`, `StatsPanelOptions`,
  `StatsPanelErrorContext`, `StatsPanelErrorPhase`,
  `StatsPanelCoordinator`. The coordinator stamps a monotonic
  `filterSequence` on every broadcast and bounds fan-out to
  `DEFAULT_PANEL_CONCURRENCY = 4` so panel-issued queries don't
  flood the single-threaded worker on wide tables. Example 13
  (`examples/13-custom-stats-panel/`) demos numeric (`n · μ · σ`
  from a custom `AVG` / `STDDEV_POP` query) and categorical
  (`top: <value> (<pct>%)` from a `GROUP BY ... ORDER BY COUNT
DESC LIMIT 1`) panels with the recommended per-panel `fetchSeq`
  stale-result guard.
- **Stable synthetic `__rowid__` + read-only column export.** A
  `BIGINT` `__rowid__` column is synthesized at load time on every CSV /
  JSON / Parquet source (`row_number() OVER () - 1`) and survives sort,
  filter, and derived-column add / remove. The column is reserved —
  loading a source that already contains `__rowid__` rejects with
  `LoadError('RESERVED_COLUMN_NAME')`. It is hidden from the grid by
  default and excluded from default exports unless the user ticks
  "Include system columns" in the export dialog. New
  `table.actions.getColumnValues(name, opts?)` returns a column as a
  typed JS array — `Int32Array` (INTEGER), `Float64Array` (FLOAT /
  DECIMAL), `BigInt64Array` (BIGINT including `__rowid__`), or
  `unknown[]` (strings / dates / booleans). Options: `scope: 'all' |
'filtered' | 'selected'`, `limit`, `offset`, `signal`. Throws
  `QueryError` with `COLUMN_NOT_FOUND` / `INVALID_PAGINATION` /
  `NO_TABLE`. Public exports: `ROWID_COLUMN` constant,
  `RowId` type, `GetColumnValuesOptions` type. Example 10 (`examples/
10-column-export/`) demos every option and the `BigInt64Array`
  ergonomics for `__rowid__`.
- **`actions.replaceDerivedColumn` with dependent re-validation.** A
  same-name replacement variant that pre-flight-validates every
  dependent against the proposed new definition and reports affected
  dependents on failure. Discriminated return: `{ success: true; info
} | { success: false; error: DerivedColumnError }`. New error code
  `DEPENDENTS_INCOMPATIBLE` carries `details.dependentsAffected:
string[]` and `details.reasons: Record<string, string>`. The
  `derivedChange` event payload widened to carry a `kind: 'added' |
'removed' | 'replaced' | 'updated'` discriminator and the affected
  `columnName`. Use `replaceDerivedColumn` when an end-user edits an
  expression whose dependents you want to re-validate atomically;
  continue using `updateDerivedColumn` for renames.
- **`table.annotations` namespace — programmatic CRUD + JSON I/O +
  session persistence.** A new `AnnotationStore` exposed on
  `table.annotations` (constructed by `createDataTable`; the class
  itself lives on `/advanced`). Three scopes (`row` / `column` /
  `cell`) discriminated by `scope`, three severities (`error` /
  `warning` / `info`). Public surface: `add`, `addMany` (atomic),
  `update` (`scope` / `rowId` / `column` immutable), `get`, `getAll`,
  `getByRow`, `getByColumn`, `getByCell` (intersection sorted by
  severity → `createdAt` → insertion), `remove`, `removeMany`,
  `clear(scope?)`, `count`, `toJSON`, `loadJSON(file, mode?: 'replace'
| 'merge')`, `on('change', handler)`, `setSeverityFilter`,
  `getSeverityFilter`. JSON file format documented at
  `docs/api-reference.md#annotation-json-format` with
  `ANNOTATION_FILE_VERSION = 1`; unknown top-level and per-annotation
  fields round-trip verbatim. Auto-persisted into
  `SessionSnapshot.annotations`; `SNAPSHOT_VERSION` bumped to 5
  (back-compat — pre-v5 snapshots load with empty store). New
  `AnnotationError` (codes `DUPLICATE_ID` / `NOT_FOUND` /
  `INVALID_SHAPE` / `VERSION_UNSUPPORTED`). Annotations live outside
  `TableState` and do **not** participate in undo/redo. Example 11
  (`examples/11-annotations/`) demos full CRUD, JSON round-trip,
  severity filter, and IndexedDB persistence.
- **Annotation rendering — row / cell / header tint + intersection
  popover.** DOM classes applied at render time:
  `dt-row--annotated`, `dt-cell--annotated`, `dt-header--annotated`
  with severity modifiers (`dt-*--annotation-error` / `-warning` /
  `-info`). Highest-severity-wins per element. Shared
  `AnnotationPopover` (single instance, anchored on hover / focus,
  dismissed on Escape / blur / scroll / click outside; `role="tooltip"`
  - `aria-live="polite"`) renders the `getByCell` intersection grouped
    by scope. Severity filter (`setSeverityFilter`) is a view concern —
    data is unchanged; the rendering layer reads the flags and hides
    non-matching annotations. CSS tokens: `--dt-annotation-{error,
warning, info}-{fg,bg,bdr}` plus derived `-bg-hover` variants in
    light + dark; new z-index `--dt-z-annotation-popover: 55` between
    floating panels and CodeMirror autocomplete.
- **Programmatic column-header tooltip popover.** New
  `table.actions.setColumnHeaderTooltip(column, content | string |
null)` and `getColumnHeaderTooltip(column)`. Structured content
  shape: `{ title?, description?, items?: Array<{ label, value:
string | string[] }> }`. String shorthand normalises to `{
description }`; `null` (or any input that normalises to empty)
  clears the override. Every text field is rendered via
  `.textContent` — HTML strings, DOM nodes, and render functions are
  not accepted. Persisted into `SessionSnapshot.columnHeaderTooltips`
  by default (legacy string entries from in-flight sessions are
  normalised on restore). Anchored on the column-name span (distinct
  DOM node from the annotation popover) with `tabindex="0"` added
  only when an override is set, so the keyboard tab order stays
  clean for tables that don't use the feature. New z-index
  `--dt-z-col-tooltip: 56` above the annotation popover. Public type
  exports: `ColumnHeaderTooltipContent`, `ColumnHeaderTooltipItem`.
  Tier-2 export (`/advanced`): `ColumnHeaderTooltipPopover`. Example
  12 (`examples/12-column-header-tooltips/`) demos rich, enum, string
  shorthand, clearing, the XSS-safety contract, and the recommended
  no-persistence pattern (`persistence: false`).
- **Typed error model and event bus.** A new `DataTableError` base class plus
  focused subclasses (`WorkerInitError`, `WorkerTerminatedError`, `QueryError`,
  `LoadError`, `SQLValidationError`, `DerivedColumnError`, `PersistenceError`,
  `ExportError`, `ConfigurationError`, `DestroyedError`). Every throw site
  across the library now raises one of these with a `SCREAMING_SNAKE_CASE`
  `code`, optional `details`, and native `Error.cause` chaining. `TableEvents`
  gains `error` (typed `DataTableError` + a `source` discriminator) and
  `warning` (`code` / `message` / `details`) events.
- **Lifecycle hardening.** `DataTable` exposes `isDestroyed()` and
  `isPersistenceActive()` getters. Post-destroy method calls now throw
  `DestroyedError`. `EventEmitter` isolates listener errors via an optional
  `onListenerError` hook and reroutes them through the `error` event with
  `source: 'listener'` so one throwing subscriber no longer breaks later ones.
  The `ready` event replays once per late subscriber so
  `const t = await createDataTable(…); t.on('ready', …)` always fires.
- **Worker configurability.** `WorkerBridgeOptions` gains `workerFactory`,
  `workerUrl`, and `duckdbBundles`. Strict-CSP (`worker-src 'self'`) and
  air-gapped embedders can now self-host the worker script and DuckDB WASM
  bundles without patching the library.
- **`/advanced` subpath entry.** Lower-level building blocks (low-level state,
  table/filter/derived-column UI components, export helpers, visualization
  internals, persistence snapshot serializers, `AutoSave`, and the deprecated
  `VisualizationFactory` wrapper) are re-exported from
  `@jeyabbalas/data-table/advanced`. Most consumers should stay on the root
  entry; reach for `/advanced` only when the `createDataTable()` facade does
  not expose what you need. API-surface snapshot test
  (`tests/api-surface.snapshot.test.ts`) and explicit Tier-1 / Tier-2 / Tier-3
  guards (`tests/api-surface.exports.test.ts`) lock the exported symbol list;
  future changes require intentional snapshot updates.
- **`VisualizationRegistry`.** Per-instance visualization registry (via
  `createDataTable({ visualizationRegistry })`) replaces the global
  `VisualizationFactory` registration pattern. `defaultVisualizationRegistry`
  is available for apps that still want a shared default across tables.
- **Modal & panel infrastructure.** Shared `ModalHost` primitive (exported
  from `/advanced`) drives every modal and panel: focus trap, Escape to
  close, scroll lock (modals only, reference-counted), focus restore to the
  opener, and stack-index-aware z-indexes. New CSS variables
  `--dt-z-modal-stack-step` (layer step between simultaneous modals) and
  `--dt-panel-width` (filter / preset / derived-column panel width).
- **Grid accessibility.** `role="grid"` on the root with live
  `aria-rowcount` / `aria-colcount`; `role="columnheader"` / `row` /
  `gridcell` with `aria-sort` / `aria-rowindex` / `aria-colindex`;
  `aria-selected` on selected rows; roving `tabindex`; keyboard navigation
  (arrow keys, Home / End, Ctrl+Home / End, PageUp / PageDown, Enter on
  header sorts, Enter on cell selects); a polite `aria-live` region
  announcing filter / sort / row-count changes. `axe-core` runs in the
  test suite.
- **Programmatic color scheme.** New `colorScheme?: 'light' | 'dark' | 'auto'`
  option on `createDataTable` and `DataTable.setColorScheme()` /
  `getColorScheme()` methods. Dark-mode styles are dual-scoped across
  `@media (prefers-color-scheme: dark)` and
  `[data-dt-color-scheme="dark"]` attribute selectors; body-portalled modals
  observe the attribute via `MutationObserver` so they stay in sync when
  the theme flips while a modal is open. A new `<!-- dt-vars -->` auto-
  generated variable reference table in the README is kept in sync with
  `src/styles/` via `scripts/check-css-vars.mjs` (wired into `npm run build`).
- **Internationalization hook.** New `messages?: DeepPartial<Strings>` option
  on `createDataTable` overrides every user-facing string (button labels,
  placeholders, `aria-label` copy, live-region templates, stats formatters).
  `defaultStrings` and `mergeStrings` are exported for consumers who want to
  build a fallback chain. No locales bundled — ship your own.
- **Stylesheet presence detection.** New `isStylesheetLoaded(root?)` sync
  getter pairs with the `warning` event (`code: 'STYLESHEET_MISSING'`) — the
  getter is useful for pre-mount checks, the event for logging.
- **`filtersToWhereClause` re-exported from the root.** The canonical
  `Filter[] → SQL` converter (already used internally by every built-in
  visualization, stats computer, and the export path) is now part of the
  public API, alongside `quoteIdentifier` and `formatSQLValue`. Enables
  custom `BaseVisualization` subclasses to rescope against active filters
  in one line. Example 08 (custom choropleth) now demonstrates this:
  `fetchData()` composes `filtersToWhereClause(this.options.filters)`
  into its aggregation, so the map re-shades whenever filters change.
- **Browser feature detection.** New `checkBrowserSupport(): { supported,
missing }` sync probe of `Worker`, `WebAssembly`, `indexedDB`,
  `ResizeObserver`, `BigInt`, and `structuredClone`. New
  `strictBrowserCheck?: boolean` option on `createDataTable` — when `true`,
  rejects with `WorkerInitError` (`code: 'WORKER_UNSUPPORTED'`,
  `details.missing: string[]`) before touching the worker. Default remains
  best-effort init (real failures surface later via the `error` event).
- **Documentation — Phase 2 depth content.** Task-oriented guides under
  `docs/guides/` (loading data, filters, derived columns, events,
  visualizations, session persistence, theming, i18n, accessibility,
  multi-table, CSP/offline, filter presets), architecture and state-model
  concept docs under `docs/concepts/`, framework and bundler integration
  guides under `docs/integrations/` (React, Vue, Svelte, Solid, Next.js,
  Nuxt, Vite, Webpack, CDN), a methodology-first performance playbook at
  `docs/performance.md`, and a docs landing index at `docs/README.md`. New
  `llms.txt` at the repo root follows the [llmstxt.org](https://llmstxt.org)
  convention for coding-agent indexing. Two new runnable examples —
  `09-multi-table` (shared `FilterPresetManager` + `SessionStore` across
  instances) and `10-filter-presets` (save / load / export / import
  preset JSON). README's theming section trimmed to a summary + link;
  the complete `--dt-*` CSS variable reference (60 tokens with light /
  dark defaults side-by-side) now lives in `docs/guides/theming.md`, and
  `scripts/check-css-vars.mjs` validates sync against that file. AGENTS.md
  §9 Pointers expanded with links to every new guide, concept, and
  integration doc.

### Changed

- `ready` event now emits inside a microtask after `createDataTable()`
  resolves, and replays exactly once per late subscriber so the event is
  no longer missed by `const t = await createDataTable(...); t.on('ready',
…)`.
- `EventEmitter` wraps each listener in try/catch so one throwing
  subscriber no longer blocks the rest.
- The `ConfigurationError` subclass now surfaces option-validation failures
  (`code: 'OPTIONS_INVALID'`) that previously threw plain `Error`s.
- `derivedChange` event payload widened (additive) — now carries
  `kind: 'added' | 'removed' | 'replaced' | 'updated'` and an optional
  `columnName: string` alongside the existing `derivedColumns` array.
  Existing handlers that only read `derivedColumns` keep working.
- `SNAPSHOT_VERSION` bumped from 4 → 5 to accommodate the new
  `annotations` and `columnHeaderTooltips` fields. Back-compat — older
  snapshots load with empty `annotations` and absent
  `columnHeaderTooltips`, no error.

### Fixed

- `AbortSignal` leak on the worker-bridge abort path:
  `signal.removeEventListener` is now called on every resolved / rejected /
  aborted query, and on bridge teardown for any in-flight request.
- `AutoSave.enable()` is idempotent — repeat calls no longer stack
  `visibilitychange` / `beforeunload` listeners.
- `ColumnResizer` clears its `transitionend` fallback `setTimeout` on detach
  so abandoned animations don't fire against removed elements.
- **Stats-panel filter-broadcast race.** `StatsPanelCoordinator` now
  stamps a monotonic `filterSequence` per broadcast and short-
  circuits per-panel `updateFilters()` calls whose tag has been
  superseded, so a fresh filter change can no longer land stale
  data on a panel mid-fan-out (the base-class default's last-write-
  wins on `this.options.filters` previously made this possible). The
  `setHoverStats` contract is also tightened: the argument is an
  **HTML string** (the same pre-formatted markup the library's
  built-in panel renders in place of line 2); the bundled
  `Histogram` / `ValueCounts` visualizations escape every user-
  derived value before producing it, and custom visualizations are
  responsible for escaping any user-derived text before passing it
  to `onStatsChange`.

### Changed (breaking)

- **Post-destroy method calls now throw `DestroyedError`.** Previously
  silent no-ops; now they throw. Framework-integration cleanup paths should
  either `await table.destroy()` in the unmount handler or guard with
  `if (!table.isDestroyed()) …` — see the README's "Framework integration"
  section.
- **`getDefaultBridge()` removed.** Migrate to `new WorkerBridge()`
  (optionally share via `createDataTable({ bridge })`).
- **Static `VisualizationFactory` deprecated.** Still exported from
  `/advanced` for source-compatibility; migrate to `VisualizationRegistry`
  (per-instance) or `defaultVisualizationRegistry` (shared default). The
  static wrapper will be removed in a future minor.
- **Root entry pruned.** The public surface (`@jeyabbalas/data-table`) now
  exports only the facade, typed error classes, essential types, and a
  small set of power-user hooks. Tier-2 symbols moved to
  `@jeyabbalas/data-table/advanced`. Tier-3 implementation internals
  (`createSignal` / `computed` / `batch`, `PerfMonitor`, `QueryCache`,
  `DataLoader`, schema / type-inference / pattern-detection helpers,
  `filterToSQL` / `filtersToWhereClause`, crossfilter splitter,
  state-snapshot serializers, progress formatters, worker message types,
  and others) were removed from the public surface entirely.
- `quoteIdentifier` and `formatSQLValue` remain public at the root —
  elevated from their previous classification so consumers authoring raw
  SQL (for example the downstream data-quality rule authoring app) have a
  stable, safe helper instead of re-implementing identifier/literal
  escaping.
- Legacy `DataTableOptions` interface removed from `src/core/types.ts` —
  it was unused by the façade. Use `CreateDataTableOptions` instead.

### Migration

- `import { EventEmitter, StateActions, createTableState, UndoManager,
TableContainer, FilterBar, ExportDialog, AutoSave, BaseVisualization,
... } from '@jeyabbalas/data-table'`
  → update the specifier to `'@jeyabbalas/data-table/advanced'`.
- Tier-3 symbols are no longer exported. If you relied on one, please file
  an issue describing the use case so it can be re-evaluated.
- `import { getDefaultBridge } from '@jeyabbalas/data-table'` →
  `import { WorkerBridge } from '@jeyabbalas/data-table'; const bridge =
new WorkerBridge(); await bridge.initialize();`. Pass the bridge into
  `createDataTable({ bridge })` if you want to share one across tables.
- `VisualizationFactory.register({ … })` →
  `defaultVisualizationRegistry.register({ … })` for the shared default, or
  construct a per-instance registry and pass it via
  `createDataTable({ visualizationRegistry: new VisualizationRegistry() })`.
- Framework cleanup code relying on post-destroy silent no-ops should call
  `if (!table.isDestroyed()) await table.destroy()` in the unmount handler
  (React `useEffect` return, Vue `onBeforeUnmount`).

## 0.1.0

The initial version, set when the project was created in December 2025. Never
tagged or published.
