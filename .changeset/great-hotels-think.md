---
"@jeyabbalas/data-table": minor
---

CSV and JSON files of any length and encoding load with all their rows and letters, and a download that stalls no longer blocks the table.

**Added**

- `signal`, an `AbortSignal`, in the options of `loadData()` and of `createDataTable()`, aborts a load: it rejects with a `LoadError` whose new code is `LOAD_ABORTED`, and the table is left empty. See [Cancel a load](https://github.com/jeyabbalas/data-table/blob/main/docs/guides/loading-data.md#cancel-a-load).
- `sourceOptions.csv.encoding` and `sourceOptions.json.encoding` name the encoding of a file, such as `'shift_jis'`.
- A `warning` event with the code `LOAD_ENCODING_GUESSED`, when a CSV or JSON file is not UTF-8 and nothing says what it is in. Let the user check the text then.

**Changed**

- A CSV or JSON file that is not UTF-8 is converted: by its byte-order mark, the `encoding` you give, or the charset its server names, else as Windows-1252, which Excel for Windows writes. See [Text in other encodings](https://github.com/jeyabbalas/data-table/blob/main/docs/guides/loading-data.md#text-in-other-encodings).
- A newer `loadData()`, `clearSession()` or `destroy()` stops a download still under way. The promise of the load it replaces resolves without an event, as before, but sooner. With a mock of `fetch` in your tests, expect a second argument, `{ signal }`.
- A download that fails for want of a connection or for CORS rejects with the code `FETCH_FAILED`, as documented. It was `PARSE_FAILED`: change a check for that.
- A gzip or zip file loaded as CSV or JSON, `.xlsx` included, rejects with `LOAD_FORMAT_UNSUPPORTED` and a message that says what it is.
- Files named `.ndjson` and `.jsonl` load as JSON, and `.pq` files as Parquet, without `sourceFormat`. They loaded as CSV.
- JSON text that starts with `{` is read as one object per line, so a file with a single object on one line loads.
- If you self-host the worker script (`bridgeOptions.workerUrl` or `workerFactory`), copy the new worker file when you upgrade: it does the converting.

**Fixed**

- A CSV or JSON file past the longest string a browser can make, 512 MiB in Chrome, loads with all its rows. It loaded as an empty table, without an error. Smaller files load a little faster.
- Accented letters in a Windows-1252 file no longer turn into `�`, and a UTF-16 file loads.
- A download that stalls no longer blocks every later `loadData()` and `clearSession()`, and every one of them settles after `destroy()`.
- Pasted text of several lines is loaded even when it starts like a URL or a path. A list of links was sent, whole, as a request to the first link's server.
- A JSON or Parquet file whose first column name starts with a hidden byte-order mark shows its rows, and a CSV `Blob` or `ArrayBuffer` that starts with one no longer has a quoted first name split in two. The mark is taken off the name in DuckDB too: SQL of yours that writes it has to leave it out.
