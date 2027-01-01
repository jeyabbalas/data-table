---
"@jeyabbalas/data-table": minor
---

CSV and JSON files load with the values they hold: no guessed dates, no rounded numbers, no missing rows.

**Added**

- `types` in `sourceOptions.csv` and `sourceOptions.json` sets the DuckDB type of a column: `{ iccid: 'VARCHAR', sex: 'VARCHAR' }` keeps ids of 20 digits, and a column of `F`, which load as `DOUBLE` and as `false` by themselves. See [Setting a column's type](https://github.com/jeyabbalas/data-table/blob/main/docs/guides/loading-data.md#setting-a-columns-type).
- `dateFormat` and `timestampFormat`, in the same two places, say what form the dates of a file have, such as `'%m/%d/%Y'`. See [Dates in other forms](https://github.com/jeyabbalas/data-table/blob/main/docs/guides/loading-data.md#dates-in-other-forms).
- Two `warning` events: `LOAD_ROWS_PADDED`, when rows of a CSV were shorter than the others and got `null` for the fields they lack, and `LOAD_LINES_SKIPPED`, when lines above the table, such as a title, were left out.

**Changed (breaking)**

- A column of dates such as `03/04/2024` loads as text, unless a row of the CSV, such as `03/25/2024`, makes the order of day and month certain. In JSON, such dates are always text. They loaded as dates in an order that DuckDB guessed, often the wrong one. ISO dates load as before.
- The type of a CSV or JSON column follows from every row, not from the first 20,480. In a longer file, a column of whole numbers with `0.4` further down is now `DOUBLE`; the `0.4` loaded as `0`. One with `n/a` further down is text in a CSV and `JSON` in JSON, and a JSON key that first comes there gets its column; both failed the load. Large files take longer: a CSV of 72 MiB took 1.0 s where it took 0.3 s. `sampleSize: 20_480` brings the old way and its speed back.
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
