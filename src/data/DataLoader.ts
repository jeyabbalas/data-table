/**
 * Unified data loader with format detection
 */

import { LoadError } from '../core/errors';
import type { ProgressCallback } from '../core/Progress';
import type { ColumnSchema } from '../core/types';
import { validateSourceOptions, type LoadWarning, type SourceOptions } from './sourceOptions';
import type { WorkerBridge } from './WorkerBridge';

/** Recognized data formats for {@link createDataTable}'s `source` argument. */
export type DataFormat = 'csv' | 'json' | 'parquet';

/**
 * Outcome of a successful `DataLoader.load`: the DuckDB table name the
 * data landed in, the row count, the column-name list, and the resolved
 * schema. Surfaced on the `loadComplete` event payload.
 */
export interface LoadResult {
  tableName: string;
  rowCount: number;
  columns: string[];
  schema: ColumnSchema[];
}

export interface DataLoaderOptions {
  tableName?: string | undefined;
  format?: DataFormat | undefined; // Override auto-detection
  /** How the source is read, per format; see {@link SourceOptions}. */
  sourceOptions?: SourceOptions | undefined;
  /**
   * Called with each progress message the worker sends as the load runs.
   * The table emits them as `loadProgress`.
   */
  onProgress?: ProgressCallback | undefined;
  /**
   * Called with each thing the app may want to know about a load that
   * succeeded, once the worker has loaded the data. The table emits them as
   * `warning` events.
   */
  onWarning?: ((warning: LoadWarning) => void) | undefined;
  /**
   * Aborts the load, which rejects with a `LoadError` whose code is
   * `LOAD_ABORTED`. A download stops at once; the worker finishes a load that
   * has reached it, and the data is then dropped. Either way the table is
   * left empty, as after a load that failed. A signal aborted before the call
   * leaves the table as it is, and one aborted once the data is in the table
   * does nothing.
   */
  signal?: AbortSignal | undefined;
}

/**
 * Matches strings that should be treated as URLs / paths to fetch. Accepts:
 *   - Absolute URLs:           http://…, https://…, file:…, data:…, blob:…
 *   - Protocol-relative:       //host/path
 *   - Root-relative paths:     /path/to/file
 *   - Dot-prefixed relatives:  ./file or ../file
 * Anything else (including plain `data.csv`) is either inline content or
 * ambiguous and is rejected loudly — see {@link DataLoader.classifyStringSource}.
 */
const URL_LIKE_RE = /^([a-z][a-z0-9+.-]*:|\/\/|\/|\.\.?\/)/i;

/** The `charset` of a `Content-Type` header, `text/csv; charset="windows-1252"`. */
const CHARSET_RE = /;\s*charset\s*=\s*"?([^\s;"]+)/i;

export class DataLoader {
  constructor(private bridge: WorkerBridge) {}

  /**
   * Load data from File, URL, or raw data
   *
   * All metadata (row count, schema) is retrieved in the worker to avoid
   * blocking the main thread with sequential queries.
   *
   * `options.signal` aborts a download only, and the load then rejects with
   * the signal's reason.
   */
  async load(
    source: File | Blob | string | ArrayBuffer,
    options: DataLoaderOptions = {},
  ): Promise<LoadResult> {
    // Before the source is read: a mistake here should not wait on a download.
    validateSourceOptions(options.sourceOptions);

    let data: ArrayBuffer | string | Blob;
    let format: DataFormat;
    let charset: string | undefined;

    // A File, Blob or URL goes to the worker as a Blob, unread. DuckDB reads
    // Parquet from disk as it loads, so that file is never copied into
    // memory, here or in the worker. CSV and JSON are read by the worker, as
    // bytes: a string cannot hold a large file (see textSource.ts).
    if (source instanceof File) {
      // File upload
      format = options.format || this.detectFormatFromFile(source);
      data = source;
    } else if (source instanceof Blob) {
      // Unnamed binary data, like an ArrayBuffer, is taken to be Parquet.
      format = options.format || 'parquet';
      data = source;
    } else if (typeof source === 'string') {
      const kind = this.classifyStringSource(source);
      if (kind === 'url') {
        const resolved = this.resolveUrlSource(source);
        format = options.format || this.detectFormatFromURL(resolved);
        ({ data, charset } = await this.download(resolved, options.signal));
      } else if (kind === 'ambiguous') {
        const preview = source.length > 60 ? `${source.slice(0, 60)}…` : source;
        throw new LoadError(
          `Source string ${JSON.stringify(preview)} is ambiguous — it is neither a recognized URL ` +
            `(must start with "http://", "https://", "//", "/", "./", or "../") nor inline ` +
            `CSV/JSON/Parquet content (multi-line, or starting with "[" / "{"). ` +
            `If this is a path, prefix it with "/" or "./" so it resolves against window.location, ` +
            `or pass an absolute URL. If this is inline data, ensure it has the expected shape.`,
          {
            code: 'SOURCE_AMBIGUOUS',
            details: { source: source.slice(0, 200) },
          },
        );
      } else {
        // inline raw data (multi-line CSV, JSON, etc.)
        format = options.format || this.detectFormatFromContent(source);
        data = source;
      }
    } else {
      // ArrayBuffer (binary inline data, typically Parquet)
      format = options.format || this.detectFormatFromContent(source);
      data = source;
    }

    // Load data and get metadata in a single worker call
    // No more blocking queries on the main thread!
    const loadOptions = {
      format,
      tableName: options.tableName,
      ...options.sourceOptions,
      ...(charset && { charset }),
      own: true,
    };
    const result = await (options.onProgress
      ? this.bridge.loadData(data, loadOptions, options.onProgress)
      : this.bridge.loadData(data, loadOptions));
    for (const warning of result.warnings ?? []) options.onWarning?.(warning);

    return {
      tableName: result.tableName,
      rowCount: result.rowCount,
      columns: result.columns,
      schema: result.schema,
    };
  }

  /** The body of `url`, and the charset its server names for it. */
  private async download(
    url: string,
    signal: AbortSignal | undefined,
  ): Promise<{ data: Blob; charset: string | undefined }> {
    let response: Response;
    let data: Blob | undefined;
    try {
      response = await (signal ? fetch(url, { signal }) : fetch(url));
      if (response.ok) data = await response.blob();
    } catch (err) {
      if (signal?.aborted) throw signal.reason;
      // "Failed to fetch", "Load failed" or "NetworkError when attempting to
      // fetch resource.": browsers do not say why.
      const reason = (err instanceof Error ? err.message : String(err)).replace(/\.$/, '');
      throw new LoadError(
        `Failed to fetch URL: ${reason}. The connection failed, or the server does not let ` +
          `this page read the file (CORS).`,
        { code: 'FETCH_FAILED', details: { url }, cause: err },
      );
    }
    // Aborted as the last of it came in.
    if (signal?.aborted) throw signal.reason;
    if (!data) {
      throw new LoadError(`Failed to fetch URL: ${response.status} ${response.statusText}`, {
        code: 'FETCH_FAILED',
        details: { status: response.status, statusText: response.statusText, url },
      });
    }
    // The header, as WebKit leaves the charset out of the Blob's type.
    const charset = CHARSET_RE.exec(response.headers.get('content-type') ?? '')?.[1];
    return { data, charset };
  }

  /**
   * Decide whether a string source is a URL/path to fetch, inline data
   * to parse directly, or ambiguous (likely a typoed path that the
   * previous "starts with http" check silently treated as inline content).
   *
   * - **`'url'`** — one line matching {@link URL_LIKE_RE}, or a `data:` URL,
   *   whose data may take several.
   * - **`'inline'`** — multi-line text, even if it starts like a URL, as a
   *   pasted list of links does; or single-line text starting with
   *   a JSON delimiter (`[` / `{`), or any leading whitespace before such.
   * - **`'ambiguous'`** — a single-line string with no URL prefix and no
   *   JSON delimiter (e.g. `"sample.csv"`, `"foo"`). Throws `LoadError`
   *   with code `SOURCE_AMBIGUOUS` rather than letting DuckDB silently
   *   parse the literal text as a CSV header.
   */
  classifyStringSource(s: string): 'url' | 'inline' | 'ambiguous' {
    if (/^data:/i.test(s)) return 'url';
    const trimmed = s.trim();
    if (/[\n\r]/.test(trimmed)) return 'inline';
    if (URL_LIKE_RE.test(s)) return 'url';
    if (/[\n\r]/.test(s)) return 'inline';
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) return 'inline';
    return 'ambiguous';
  }

  /**
   * Resolve a URL-like string to an absolute URL. Absolute URLs (with a
   * scheme) pass through unchanged; protocol-relative, root-relative,
   * and dot-prefixed paths are anchored to `window.location.href` so
   * they behave like every other web API (`<img src>`, `fetch`).
   *
   * In non-browser environments (`window` undefined) we leave the URL
   * untouched — `fetch` itself will produce a clearer error than we can.
   */
  resolveUrlSource(s: string): string {
    // Already absolute (has a scheme like http:/https:/file:/data:/blob:).
    if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return s;
    if (typeof window !== 'undefined' && window.location?.href) {
      return new URL(s, window.location.href).href;
    }
    return s;
  }

  /**
   * Detect format from File
   */
  detectFormatFromFile(file: File): DataFormat {
    const ext = file.name.split('.').pop()?.toLowerCase();
    return this.extToFormat(ext);
  }

  /**
   * Detect format from URL
   */
  detectFormatFromURL(url: string): DataFormat {
    const path = new URL(url).pathname;
    const ext = path.split('.').pop()?.toLowerCase();
    return this.extToFormat(ext);
  }

  /**
   * Detect format from content
   */
  detectFormatFromContent(data: string | ArrayBuffer): DataFormat {
    if (data instanceof ArrayBuffer) {
      return 'parquet'; // Binary data assumed to be parquet
    }
    const trimmed = data.trim();
    if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
      return 'json';
    }
    return 'csv';
  }

  private extToFormat(ext?: string): DataFormat {
    switch (ext) {
      case 'json':
      case 'ndjson':
      case 'jsonl':
        return 'json';
      case 'parquet':
      case 'pq':
        return 'parquet';
      // .csv, .tsv and .txt, and whatever else: DuckDB detects the delimiter.
      default:
        return 'csv';
    }
  }
}
