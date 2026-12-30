---
'@jeyabbalas/data-table': patch
---

The charts and numbers in the column headers agree with the rows, and a click on a chart filters on what you clicked.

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
