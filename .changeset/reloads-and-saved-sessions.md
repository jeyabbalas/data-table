---
"@jeyabbalas/data-table": patch
---

A reload, an overlapping load or a closed page no longer loses a table, a preset or the last change, and saved sessions stop growing from visit to visit.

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
