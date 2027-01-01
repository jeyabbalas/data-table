# Migration: v0.11 → v0.12

> `0.12` no longer guesses at dates whose order of day and month is not
> certain, types CSV and JSON columns from every row, and keeps every row of
> an uneven CSV. And it tells the app and the user of what used to fail in
> silence: queries, filters that no longer run, and a browser that keeps no
> sessions. A saved session no longer puts vector columns and annotations on
> rows they were not made for, and exported files hold what the table shows.
> A vector column of integers refuses fractions. And the header charts draw
> bars whose filters keep exactly the rows they show.
> The first three do not affect an app that loads only Parquet files, nor one
> whose files are even, hold ISO dates, and have columns of one kind
> throughout. The next three affect an app that shows or reports every `error`
> or `warning` event, the seventh an app with vector columns or annotations
> whose data changes between visits, the eighth whoever reads the files that
> your users export, the ninth an app that adds vector columns, and the last
> one whoever counts the bars of a header chart, reads their labels, or reads
> the filters they make.

**Released:** with `0.12.0` — see the [CHANGELOG](../../CHANGELOG.md) for the date.
**Affected versions:** from `v0.11.*`
**Migration difficulty:** trivial for most projects; an option to set where
files hold dates such as `03/04/2024`, and a look at what your `error` and
`warning` listeners show.

## Summary

These changes can break an integration:

1. A column of dates such as `03/04/2024` loads as text, unless the CSV itself
   makes the order of day and month certain, or you name it.
2. The type of a CSV or JSON column follows from every row, not from the first
   20,480, so a column can have another type than before. Large files take
   longer to load.
3. A CSV whose rows differ in length keeps them all, and `csv.skip: 0` is
   honored. Such a file can have more rows and columns than before.
4. A query for the rows, or for their count, that fails emits an `error`
   event, and no `filterChange`. The grid says why over its body.
5. A filter that the table cannot run is dropped from a restored session, a
   loaded preset, and after a change of a derived column, with a `warning`.
6. `isPersistenceActive()` returns `false` where the browser gives no
   IndexedDB, and the warnings raised while a table is created reach your
   first `warning` listener.
7. Vector columns, and annotations of rows and cells, do not come back from a
   saved session when the data has changed. A `warning` says so, and they come
   back with the data they belong to.
8. Negative numbers in a CSV, and in copied rows, have no apostrophe. The
   export dialog leaves hidden columns out. `INTERVAL` and
   `TIME WITH TIME ZONE` columns are text in a Parquet file. An export stops
   when the data changes while it runs.
9. An `integer` vector column that is given a fraction, such as `1.5`, is
   refused. It was rounded.
10. Header charts draw other bars, with other labels, and some make other
    filters. A time typed in the filter panel of a `TIMESTAMP WITH TIME ZONE`
    column is read as UTC.

In the first three cases and the last four the table, the file or the chart
held wrong values, too few or too many, without a sign; in the others the table showed no
rows, or saved nothing, without one.
What is stored has the same form as before, with two more fields, which older
versions ignore.

## Breaking changes

### 1. Dates in an uncertain order load as text

**What changed.** DuckDB guesses the order of day, month and year in dates that
are not in ISO form. In a CSV it read `03/04/2024` as April 3 unless one of the
first 2,000 or so rows had a day above 12 in second place, and `14/02/24` as
2014-02-24. In JSON it guessed value by value: in one column, `03-04-2024`
became April 3 and `03-25-2024` March 25.

Now a CSV column loads as dates only if one row at least, such as
`03/25/2024`, can be read in no other order. In JSON, dates in such forms are
always text. `state.schema` says `string` for such a column, its chart counts
values, and it sorts as text.

ISO dates (`2024-03-04`, `2024/03/04`) load as before.

**Who is affected.** Apps whose users load files with dates in a local form.
A saved session can hold a filter on such a column, or a derived column made
from it. The filter compares text now and may match no row until the user
removes it, and a derived column such as `year(due)` is left out with a
`DERIVED_COLUMN_NOT_RESTORED` warning. With the format set, as below, both
work as before.

**Why.** A wrong date looks as good as a right one. In monthly data from the
US, every date was wrong.

**Before**

```ts
await table.loadData(file); // 03/04/2024 → April 3, or March 4
```

**After**

```ts
await table.loadData(file, {
  sourceOptions: { csv: { dateFormat: '%m/%d/%Y', timestampFormat: '%m/%d/%Y %H:%M:%S' } },
});
```

`'%d/%m/%Y'` gives the dates that a CSV load guessed at most. See
[Dates in other forms](../guides/loading-data.md#dates-in-other-forms).

**Automated migration.** N/A — only you know the form of your files' dates.

### 2. Column types follow from every row

**What changed.** A CSV or JSON column got its type from the first 20,480 rows,
and a later value was converted to it: `0.4` among whole numbers loaded as `0`,
the ZIP code `02139` as `2139`, and a date with a time as the date. A value that
did not convert, or a JSON key that first came later, failed the load. Now each
column gets a type that holds all its values, which for a JSON column of numbers
and text is `JSON`. And a CSV timestamp column is `TIMESTAMP WITH TIME ZONE`
wherever its first offset stands; one after the first 2,000 or so rows was
dropped, which changed the time.

**Who is affected.** Apps that load files of more than 20,480 rows, or CSV
timestamps with offsets. A column
that was `integer` can be `float` or `string`, and a JSON table can have one
more column. Loads take longer: a CSV of 72 MiB and 10 columns took 1.1 s
where it took 0.3 s, one of 67 MiB and 200 columns 1.0 s where it took 0.8 s.

**Why.** The values were changed without a sign.

**Before**

```ts
await table.loadData(file); // types from the first 20,480 rows
await table.loadData(file, { sourceOptions: { csv: { sampleSize: -1 } } }); // every row
```

**After**

```ts
await table.loadData(file); // every row; `sampleSize: -1` says the same
// Files you know to be uniform can load as fast as before:
await table.loadData(file, { sourceOptions: { csv: { sampleSize: 20_480 } } });
```

**Automated migration.** None needed — remove `sampleSize: -1` if you like.

### 3. An uneven CSV keeps all its rows

**What changed.** DuckDB dropped the rows above a longer one, or put the whole
file into a single text column. Now all the rows load, with `null` for the
fields that a short one lacks, and a column that the header does not name is
`column2`, `column3`, …. A row longer than all of the first 2,000 or so still
fails the load, with its line in the message. A file that mixes Windows and Unix
line ends loads; it was refused.

`sourceOptions.csv.skip: 0` was ignored, and lines that looked like titles were
left out all the same. Now `0` means none. Leave the option out to have title
lines detected, as before.

Two new `warning` events say what was done: `LOAD_ROWS_PADDED`, and
`LOAD_LINES_SKIPPED` for lines above the table that were left out.

**Who is affected.** Apps that load hand-made or broken CSV files, that pass
`skip: 0`, or that treat every `warning` event as a failure.

**Why.** Rows went missing without a sign.

**Before**

```ts
await table.loadData(file, { sourceOptions: { csv: { skip: 0 } } }); // as without it
```

**After**

```ts
await table.loadData(file); // title lines are found, and a warning says so
```

**Automated migration.** N/A — search for `skip: 0`.

### 4. A query that fails is an `error` event

**What changed.** When DuckDB refused the query for the rows, the grid stayed on
"Loading row 1…", and only the console said why. Now the table emits one
`error` with `source: 'query'`, and the grid says "Could not load the rows: …"
over its body, with a Retry button.

When the query that counts the filtered rows failed, the count of the filters
before stayed, and `filterChange` gave it for the new ones. Now
`state.filteredRows` is 0, and no `filterChange` fires for those filters: the
`error` comes instead.

**Who is affected.** Apps that show or report every `error` event: they will see
more of them, such as for a raw SQL filter that your code adds with a mistake
in it. The user reads the reason in the grid already, so your app need not show
it again. And apps that wait for a `filterChange` after each change of the
filters.

**Why.** The user waited for rows that were not coming.

**Before**

```ts
table.on('error', ({ error }) => showToast(error.message));
```

**After**

```ts
table.on('error', ({ error, source }) => {
  // The grid says why its rows are missing. Still worth a report.
  if (source === 'query') reportToSentry(error);
  else showToast(error.message);
});
```

The two texts are `messages.errors.rowsFailed` and `messages.errors.retryRows`:
translate them if you pass `messages`. See
[Events](../guides/events.md#error--any-recoverable-typed-error).

**Automated migration.** N/A — search for `on('error'`.

### 5. Filters that the table cannot run are dropped

**What changed.** A raw SQL filter stayed in force after the derived column it
names was renamed, edited, replaced or removed, and a saved session or a preset
could bring back a filter on a column that is gone or has another type. Every
query failed then. Now DuckDB tests such filters, and those that fail are
dropped, in the same undo entry as the change, with one `warning` coded
`FILTERS_DROPPED`. A preset's sorts on missing columns are left out too.

**Who is affected.** Apps that restore sessions over data whose columns change,
share presets between tables, or let users write raw SQL filters beside derived
columns. After `actions.loadFilterPreset(filters)`, `state.filters` can hold
fewer filters than you passed: those on missing columns are left out at once,
and others that cannot run a few milliseconds later. A dropped filter is not in
the next saved session.

**Why.** The table showed no rows until the user found the filter and removed it.

**Before**

```ts
table.actions.loadFilterPreset(preset.filters);
table.state.filters.get(); // all of them, whether or not they run
```

**After**

```ts
table.on('warning', ({ code, details }) => {
  if (code === 'FILTERS_DROPPED') console.log(details?.filters); // { filter, reason }[]
});
table.actions.loadFilterPreset(preset.filters);
```

See [Filters the table cannot run](../guides/filter-presets.md#filters-the-table-cannot-run).

**Automated migration.** N/A.

### 6. No IndexedDB is a `warning`, and early warnings are heard

**What changed.** Without IndexedDB, as in some private windows and embedded
frames, `isPersistenceActive()` returned `true` and the documented
`PERSISTENCE_UNAVAILABLE` warning never came. Both are right now. Where another
tab blocks the database, `createDataTable()` waited until that tab was closed;
it now goes on without persistence after 5 seconds.

Warnings raised before `createDataTable()` resolved reached nobody. They are now
replayed to the first `warning` listener: `STYLESHEET_MISSING`,
`PERSISTENCE_UNAVAILABLE`, and those of the initial load. A warning that nobody
listens for goes to the console.

**Who is affected.** Apps with a `warning` listener, which hear these for the
first time, and tests that run without the stylesheet or IndexedDB and expect no
warning.

**Why.** A user lost their filters at each reload, and nobody could know.

**Before**

```ts
table.isPersistenceActive(); // true, and nothing was saved
```

**After**

```ts
if (!table.isPersistenceActive()) showBanner('Your filters will not be saved.');
```

**Automated migration.** N/A.

### 7. Vector columns and annotations wait for their rows

**What changed.** A vector column and an annotation of a row or a cell go by row
number. Restored over data in another order, or with other rows, each stood on
another row than it was made for. A session that has any is now saved with a
fingerprint of the data, and when the data loaded under its `tableName` is not
that data, they are held back, with the columns that read them. The rest of the session is restored. A `warning` coded
`PERSISTENCE_DATA_CHANGED` names the columns and counts the annotations.

They are not deleted: the browser keeps the earlier session beside the table's,
and gives them back when that data is loaded again.

A vector column with another number of values than the data has rows is held
back in the same way. It came as a `DERIVED_COLUMN_NOT_RESTORED` warning with
the code `VECTOR_LENGTH_MISMATCH`, and the next save dropped it for good.

**Who is affected.** Apps that save sessions with vector columns or annotations,
and load data that changes under one `tableName`. Annotations stay where they
are when rows are only added at the end. A session saved by an earlier version
is restored as before at the first visit, and compared from then on.

**Why.** The annotation "check this amount" was on another order the next day,
and nothing said so.

**Before**

```ts
// At every start. On changed data: `Column name "score" already exists`,
// and the table went on with the earlier data's values.
await table.actions.addDerivedColumn({
  kind: 'vector',
  name: 'score',
  vectorType: 'float',
  values,
});
```

**After**

```ts
const score = { kind: 'vector', name: 'score', vectorType: 'float', values } as const;
const restored = table.state.derivedColumns.get().some(({ name }) => name === 'score');
if (restored) await table.actions.replaceDerivedColumn('score', score);
else await table.actions.addDerivedColumn(score);

table.on('warning', ({ code, details }) => {
  if (code === 'PERSISTENCE_DATA_CHANGED')
    showBanner('The data has changed since your last visit.', details);
});
```

See [When the data has changed](../guides/session-persistence.md#when-the-data-has-changed).

**Automated migration.** N/A.

### 8. Exported files hold what the table shows

**What changed.**

- **Numbers.** CSV files, and rows copied with `Ctrl`/`Cmd` + `C`, the dialog
  or `copyRowsToClipboard`, held `'-16.5` for `-16.5`. The apostrophe keeps a
  spreadsheet from running a cell as a formula, which a number is not. Numbers
  have none now, nor has the `nullValue` you choose. Text that starts with `=`,
  `+`, `-` or `@` keeps it, and so do values written as text: `'-5 days`,
  `'-Infinity`.
- **Hidden columns.** The export dialog wrote them to every file and copy. It
  writes the columns the grid shows now. Users who want the others tick
  **Include hidden columns**, which the dialog offers while there are any.
- **Parquet.** An `INTERVAL` or `TIME WITH TIME ZONE` column is text in the
  file. One negative interval made the whole export fail, and a time lost its
  offset.
- **Data that changes meanwhile.** A CSV or JSON export, or a copy, that new
  data or a changed derived column overtakes rejects with an `ExportError`
  coded `EXPORT_DATA_CHANGED`. It put old and new rows in one file.
- **Failures.** A download or a copy of the dialog that fails is an `error`
  event with `source: 'export'` too. Cancel is no failure: it showed
  "Operation aborted".

**Who is affected.** Whoever reads the files: a script that removes the
apostrophe from numbers, as the notes of `0.3.0` advised, has none to remove; one
that expects a hidden column in a file from the dialog needs the box ticked; and
one that reads an interval from a Parquet file has to cast it. An app that
writes files itself, with `exportFromState` and its siblings, gets the hidden
columns as before (`columns: 'all'`).

**Why.** Every reader took such numbers for text, this library's own loader
included. A user who hides a column with personal data, and sends the file on,
does not see that it is in there.

**Before**

```ts
const csv = await exportFromState(table.state, table.bridge);
const amount = Number(cell.replace(/^'/, '')); // "'-16.5"
```

**After**

```ts
try {
  const csv = await exportFromState(table.state, table.bridge);
} catch (error) {
  // New data arrived while the rows were being read: export again.
  if (!(error instanceof ExportError && error.code === 'EXPORT_DATA_CHANGED')) throw error;
}
const amount = Number(cell); // "-16.5"
```

In SQL, `CAST(duration AS INTERVAL)` and `CAST(opens_at AS TIMETZ)` read the two
types back from a Parquet file.

See [Exporting](../guides/loading-data.md#exporting).

**Automated migration.** N/A.

### 9. An integer vector refuses fractions

**What changed.** `addDerivedColumn`, `updateDerivedColumn` and
`replaceDerivedColumn` resolve `{ success: false }` when a column with
`vectorType: 'integer'` is given a fraction, as a number (`1.5`) or as text
(`'1.5'`). The message names the first one: `Vector column "score" is an integer
column, but values[1] is 1.5. Round the values, or give the column vectorType
'float'`. DuckDB rounded it to 2. Nothing else is refused: `2.0`, `'1e3'` and
`NaN` (a missing value) are stored as before.

**Who is affected.** An app that computes values which may have a fraction and
calls them integers. A column that is in a saved session comes back as it was,
rounded, and can be renamed.

**Why.** The column held other numbers than the app gave it, without a sign. The
form in the "Add column" dialog refused such values already.

**Before**

```ts
await table.actions.addDerivedColumn({
  kind: 'vector',
  name: 'score',
  vectorType: 'integer',
  values: [0.4, 1.5, 2.6], // stored as 0, 2, 3
});
```

**After**

```ts
const result = await table.actions.addDerivedColumn({
  kind: 'vector',
  name: 'score',
  vectorType: 'float', // or keep 'integer', with values.map(Math.round)
  values: [0.4, 1.5, 2.6],
});
if (!result.success) console.warn(result.error);
```

See [Vector columns](../guides/derived-columns.md#vector-columns).

**Automated migration.** N/A.

### 10. Header charts draw other bars

**What changed.** A bar and the filter that a click on it makes were worked out
apart, one in SQL and one in JavaScript, and differed at the edges. Now both
use the same bounds. So that the bounds are exact, and the chart shows what is
in the data, these charts look different:

- **Whole numbers.** Each bar holds as many numbers as the others, and up to 15
  numbers get a bar each. The label names them, "2 – 3". Only the last bar,
  which ends at the column's maximum, can hold fewer.
- **Short times.** A day is in bars of 2 hours, 20 minutes are in bars of 2
  minutes, where each was one bar. A chart of dates or times takes several
  seconds, minutes or hours, or two days, where a unit would leave fewer than
  five bars.
- **Gaps.** A period without rows is a bar of height 0.
- **Time zones.** With `sourceOptions.timezone` set, the months, days and hours
  of a `TIMESTAMP WITH TIME ZONE` column are those of that zone, and are named
  so.

These bars make other filters:

- A bar of whole numbers names the first and the last number it holds, with
  `maxInclusive: true`, and a bar of one number is a `point` filter.
- A number that a JavaScript number would round, such as an id of 19 digits, is
  text. A filter from the filter panel has held such numbers as text since
  `0.10.2`.

And a time typed in the filter panel of a `TIMESTAMP WITH TIME ZONE` column is
written with a `Z`, `'2024-01-05T12:00:00Z'`, as the cells show UTC.

**Who is affected.** Apps and tests that count bars, click on a bar by its
position, read a label, or read `state.filters` after a click. Filters in saved
sessions and presets stay valid and keep the rows they kept. One that was typed
in the panel on a `TIMESTAMP WITH TIME ZONE` column has no `Z`, and DuckDB
still reads it in the time zone of the session.

**Why.** A click could keep other rows than the bar showed, or none. The hours 0
to 23, each as often, were drawn with every other bar twice as high, and an
outage of six days could not be seen.

**Before**

```ts
// A click on the second bar of a column of hours, 0 to 23:
table.state.filters.get();
// [{ type: 'range', column: 'hour', min: 1.5333333333333334, max: 3.066666666666667 }]
```

**After**

```ts
table.state.filters.get();
// [{ type: 'range', column: 'hour', min: 2, max: 3, maxInclusive: true }]
```

See [What a bar's filter keeps](../guides/visualizations.md#what-a-bars-filter-keeps).

**Automated migration.** N/A.

## Non-breaking but recommended

- **Name the types a guess gets wrong.** A column of `F` still loads as
  `false`, and ids of 20 digits as `DOUBLE`, which cannot hold them. The new
  option `types` sets a column's type: `sourceOptions: { csv: { types: { iccid: 'VARCHAR' } } }`.
  See [Setting a column's type](../guides/loading-data.md#setting-a-columns-type).

- **Leave out `clearQueryCache()` after your own SQL.** A statement through
  `bridge.query()` that is not a query now empties the cache by itself. Call it
  still once a file changed that your own `SELECT` reads from a URL.
- **Hide many columns in one call.** `actions.hideColumns(names)` and
  `showColumns(names)` draw the table once and are one undo entry, where a loop
  over `hideColumn` takes seconds on a table of 1,000 columns.

## Verification checklist

- [ ] `npm install @jeyabbalas/data-table@0.12` in the target project.
- [ ] If you self-host the worker script (`bridgeOptions.workerUrl` or
      `workerFactory`), copy the new file: the worker does all of this.
- [ ] `dateFormat` or `timestampFormat` set where files hold dates in a local
      form.
- [ ] `csv.skip: 0` removed where title lines should still be found.
- [ ] `error` listeners do not show `source: 'query'` twice, now that the grid
      says it.
- [ ] `warning` listeners handle `FILTERS_DROPPED`, `PERSISTENCE_UNAVAILABLE`
      and `PERSISTENCE_DATA_CHANGED`, or leave them.
- [ ] A vector column that your app adds at every start is replaced when the
      session brought it back.
- [ ] A session store of your own keeps a second session, whose `tableName`
      starts with `__dt_held_back_`, beside the table's.
- [ ] `messages.errors.rowsFailed` and `retryRows`, and
      `messages.export.includeHiddenColumnsLabel` and `dataChanged`,
      translated, if you pass `messages`.
- [ ] Scripts that read exported files handle numbers without an apostrophe,
      and intervals as text in Parquet.
- [ ] Values given to an `integer` vector column are whole, and the result of the
      call is looked at.
- [ ] Tests that count the bars of header charts or read their labels updated,
      and code that reads a bar's filter takes a `string` for a bound of a long
      id.
- [ ] `npm run build` passes.
- [ ] Manual smoke test: load a file of each kind your users load, and compare
      the column types and the number of rows.

## See also

- [CHANGELOG entry for v0.12](../../CHANGELOG.md)
- [Loading data](../guides/loading-data.md)
- [Events](../guides/events.md)
- [Session persistence](../guides/session-persistence.md)
- [Migration guides index](./README.md)
