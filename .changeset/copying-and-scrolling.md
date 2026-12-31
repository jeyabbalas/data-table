---
"@jeyabbalas/data-table": patch
---

Copying the selected rows works in Safari and takes the rows, a table with a pinned column scrolls up as far as asked, and a table opens on http pages.

**Fixed**

- `Ctrl`/`Cmd`+`C` and the export dialog's Copy button work in Safari up to 26.4. The key left the old content on the clipboard and said nothing, and the dialog showed the browser's error. A copy that takes DuckDB longer than about five seconds now works in Firefox and newer Safaris too.
- `Ctrl`/`Cmd`+`C` copies the selected rows when text was selected elsewhere before: in a paragraph or a search box of the page, or in a column's header. That text, or an empty line, was copied instead. In Safari, a click that slipped by two pixels selected text in the cell, and that was copied.
- With a pinned column, the arrow keys, the mouse wheel and the scrollbar move the table up as far as they should in Chrome and Edge. The table scrolled back down by a row at a time, so the cursor left the view and the wheel fell short, or did not move the table at all. Tables of about 16 million rows and more did so without a pinned column.
- `createDataTable` works on pages served over plain `http://`, as on an intranet. It failed there with `crypto.randomUUID is not a function`. Copying still needs HTTPS or `localhost`, as browsers give other pages no clipboard.
- When `Ctrl`/`Cmd`+`C` cannot copy, a screen reader hears "Copy failed". The export dialog says so on a page without a clipboard, where it showed a `TypeError`. Both use your `messages.export.copyFailedFallback`.

**Changed**

- `copyToClipboard` and `copyRowsToClipboard` (from `/advanced`) reject with the documented `ExportError` coded `CLIPBOARD_UNAVAILABLE` when the browser refuses. Its message is the browser's, and the browser's error is its `cause`. If your code tests `err.name === 'NotAllowedError'`, test `err.code`, or `err.cause`.
- `copyRowsToClipboard` starts its write before it reads the rows, with `navigator.clipboard.write`, where the browser has `ClipboardItem`. Call it in the click itself, before any `await`. A test that replaces `navigator.clipboard.writeText` has to replace `write` too. Of two copies made in quick succession, the last one is on the clipboard, also when the first takes longer.
- A click on a row drops the text selected on the page, as a click on ordinary text does. `Ctrl`/`Cmd`+`C` still leaves text selected inside the table to the browser.
- In Safari, text in the cells can no longer be selected by dragging, as in the other browsers. If your styles allow it with `user-select: text`, add `-webkit-user-select: text`.
