---
"@jeyabbalas/data-table": patch
---

The table works inside a page's dialogs and shadow roots, its dialogs keep the keyboard in Safari, and the page's text styles stop at the table.

**Fixed**

- In a dialog of your page (`role="dialog"`) the grid takes its keys: the arrows, `Enter`, `F2`, undo and copy did nothing there.
- In a `<dialog>` opened with `showModal()`, the derived-column editor, the SQL filter editor, the export dialog and the tooltips open over your dialog and can be used. They opened under it. An `Escape` that closes one of the table's panels leaves your dialog open.
- In a shadow root, the buttons of the filter, preset, extract and edit panels work with the mouse. The panels closed instead. `Enter` on a button in a header or a chip presses it, and focus stays in the row when a chip is removed.
- Picking a completion with the mouse no longer closes the derived-column edit panel, on any page.
- In Safari, `Tab` stays in the table's dialogs and reaches their buttons. It left for the page after a few presses, and `Escape` then no longer closed the dialog. In every browser, `Shift`+`Tab` after a click on a dialog's title stays in it too.
- One `Escape` clears one chart's filter. With several tables on a page it cleared one in each. With focus in a table it is that table's, and otherwise the most recent on the page. The table leaves alone an `Escape` that your page has used with `preventDefault()`, or that is meant for a dialog the table is not in.
- In a table with a forced `colorScheme`, the tints and the hover colors of annotated cells follow it. In dark mode under a light system, or the reverse, the text of a hovered annotated cell could hardly be read.
- A page that centers its text, as the starter templates of Vite do, no longer centers the table's. The page's `text-transform`, `letter-spacing`, `word-spacing`, `white-space` and `font-style` stop at the table too.
- In Safari, the rows of filter and hidden-column chips stay where they were scrolled to when a chip is added or removed. In Firefox, they are no tab stops of their own any more, so a table has five, as in the other browsers.

**Changed**

- Without a `portalTarget`, a table in a modal `<dialog>` puts its dialogs and tooltips into that dialog, and no longer into `<body>`. If a stylesheet or a test of yours looks for them as children of `<body>`, look in the dialog. Other tables are as before.
- In a dialog of your page, the grid uses the `Escape` that takes its cursor away. The next one closes your dialog.
- If your page aligned, spaced or slanted the table's text on purpose from an element around it, set that on the table, in a stylesheet that loads after the library's: `.dt-root { text-align: center; }`.
- If your styles set a mixed token, such as `--dt-primary-alpha-20` or `--dt-annotation-error-bg-hover`, only on `:root`, a table with a forced `colorScheme` now mixes its own there. Set the token on `[data-dt-color-scheme]` as well.
- `new InteractionManager(root)` (from `/advanced`) takes the element that holds your table, and answers only the `Escape`s meant for that table. Without it, a manager answers each `Escape` that no table with focus takes.
