---
"@jeyabbalas/data-table": minor
---

A saved session no longer puts vector columns and annotations on the wrong rows when the data has changed since it was saved.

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
