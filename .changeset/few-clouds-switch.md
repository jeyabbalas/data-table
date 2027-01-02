---
"@jeyabbalas/data-table": patch
---

Validate in the SQL editors no longer gets stuck or drops the keyboard focus, and the completion list writes column names as DuckDB reads them.

**Fixed**

- Typing while Validate runs leaves the button ready for the new text. In New Derived Column and in the edit panel of a derived column it stayed disabled until the page was reloaded.
- Validate, Create, Update, and Copy in the export dialog keep the keyboard focus while they work, and `Escape` still closes the dialog. Focus went to the page with the press.
- Closing New Derived Column while Validate runs throws no error, and an answer that comes late never enables Create for another or an empty expression.
- A screen reader says what Validate found.
- Picking `Order Total` or `order` from the completion list writes `"Order Total"` and `"order"`. It wrote them without quotes, which is a syntax error. A name that needs no quotes, such as `price`, is written as before.
- After an opening `"`, the list offers the columns alone and writes the closing quote too.
- The list stays closed after a number. For `price > 64` it offered `BASE64`, and `Enter` wrote that.
- Names with letters beyond a to z, such as `größe`, complete from their first letters.
- Fifteen descriptions of functions in the list say what DuckDB does. `even` rounds to an even number, `date_sub` counts whole parts between two dates, and `weekday` is 0 on Sunday.

**Changed**

- **Editors of your own with `createSqlExtensions`** get the same list. A completion option of a column that needs quotes has an `apply` with the quoted name; its `label` is the plain name, and `CompletionContext.columns` is as it was. A column whose name starts with a digit is offered after a `"`.
- `DUCKDB_FUNCTIONS` and `DUCKDB_FUNCTION_DETAILS` no longer hold `list_agg`, which DuckDB does not have. Use `list` or `array_agg`.
- **For tests and styles of your own:** a button of these dialogs that is pressed is `aria-disabled="true"` while it works, not `disabled`, as long as it has focus. The line beside Validate has `role="status"`.
- **For an `editorFactory` of your own:** in the dialogs of derived columns too, `setError(null)` is called when the text changes and when a check starts. An error stayed until the next answer.

See [What an entry writes](https://github.com/jeyabbalas/data-table/blob/main/docs/guides/sql-editor-primitives.md#what-an-entry-writes).
