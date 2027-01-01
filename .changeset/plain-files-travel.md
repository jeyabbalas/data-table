---
"@jeyabbalas/data-table": minor
---

Exported files hold what the table shows, in a form other tools can read: negative numbers are numbers, and hidden columns stay out.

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
