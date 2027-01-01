# Migration: v0.11 → v0.12

> `0.12` no longer guesses at dates whose order of day and month is not
> certain, types CSV and JSON columns from every row, and keeps every row of
> an uneven CSV.
> An app that loads only Parquet files is not affected, nor is one whose
> files are even, hold ISO dates, and have columns of one kind throughout.

**Released:** with `0.12.0` — see the [CHANGELOG](../../CHANGELOG.md) for the date.
**Affected versions:** from `v0.11.*`
**Migration difficulty:** trivial for most projects; an option to set where
files hold dates such as `03/04/2024`.

## Summary

These changes can break an integration:

1. A column of dates such as `03/04/2024` loads as text, unless the CSV itself
   makes the order of day and month certain, or you name it.
2. The type of a CSV or JSON column follows from every row, not from the first
   20,480, so a column can have another type than before. Large files take
   longer to load.
3. A CSV whose rows differ in length keeps them all, and `csv.skip: 0` is
   honored. Such a file can have more rows and columns than before.

In each case the table held wrong values or too few, without a sign. Nothing
changes in what is stored.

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

## Non-breaking but recommended

- **Name the types a guess gets wrong.** A column of `F` still loads as
  `false`, and ids of 20 digits as `DOUBLE`, which cannot hold them. The new
  option `types` sets a column's type: `sourceOptions: { csv: { types: { iccid: 'VARCHAR' } } }`.
  See [Setting a column's type](../guides/loading-data.md#setting-a-columns-type).

## Verification checklist

- [ ] `npm install @jeyabbalas/data-table@0.12` in the target project.
- [ ] If you self-host the worker script (`bridgeOptions.workerUrl` or
      `workerFactory`), copy the new file: the worker does all of this.
- [ ] `dateFormat` or `timestampFormat` set where files hold dates in a local
      form.
- [ ] `csv.skip: 0` removed where title lines should still be found.
- [ ] `npm run build` passes.
- [ ] Manual smoke test: load a file of each kind your users load, and compare
      the column types and the number of rows.

## See also

- [CHANGELOG entry for v0.12](../../CHANGELOG.md)
- [Loading data](../guides/loading-data.md)
- [Migration guides index](./README.md)
