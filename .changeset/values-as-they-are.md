---
'@jeyabbalas/data-table': patch
---

Values are read, stored and shown as they are, where some lost digits, changed rows, moved under another header or never appeared, and an expression filter opened from its chip is ready to type in.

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
