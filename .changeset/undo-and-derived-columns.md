---
"@jeyabbalas/data-table": patch
---

An undo, a redo, a reload or an edit no longer loses a derived column, a filter or a column's type, and a derived column can have the name of a function.

**Fixed**

- A derived column edited to read one added after it comes back after a reload, an undo and a redo. It was dropped, with its filter, its sort and its place, and the next save made that permanent. A column lost that way before this version has to be added again.
- A filter, a sort, or a column hidden, pinned, moved or resized while an undo, a redo or `resetToInitial` rebuilds the derived columns stays. It was shown, then lost. It has its own undo step, after the undo: the next `Ctrl+Z` takes it back, and, as after any change, there is nothing to redo. A resize that ended during an undo no longer brings the undone column back later.
- A change made while new data loads, such as a sort, no longer leaves an undo step that blanks the grid. The change stays, and cannot be undone.
- When an edit gives a derived column another type, the columns that read it get their new types too, in their cells, headers, charts and exports. With `due_copy` reading `due`, a `due` made a date showed `1.70e+12` in `due_copy` and exported milliseconds. The filters on those columns that no longer fit are dropped, as the filters on the edited column are, where they stopped the grid. One undo brings them back.
- A derived column can have the name of a function or a word in its own expression, such as `year` for `year(ts)`. Every expression column added after it was refused as circular, and it could not be deleted.
- Deleting or renaming a derived column is refused when another reads it, also when its name has a letter such as the ones in `größe`, or is quoted in another letter case: that went through, and broke the other column. It is no longer refused because another expression has the name in a comment, in quoted text or as a function.

**Added**

- A `warning` event coded `DERIVED_COLUMN_NOT_RESTORED` for each derived column that a reload, an undo or a redo cannot bring back, with `details: { column, reason, code }`. Only the console told. If your app shows every warning to its users, they can see this one.
