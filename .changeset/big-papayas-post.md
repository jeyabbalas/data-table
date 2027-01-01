---
"@jeyabbalas/data-table": patch
---

Selecting other bars on a header histogram gives the range the user picked, and a click inside a range typed by hand leaves it as it was typed.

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
