/**
 * @vitest-environment jsdom
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExportError, QueryError } from '@/core/errors';
import { copyToClipboard, copyRowsToClipboard, writeWhenRead } from '@/export/Clipboard';
import { createTableState, initializeColumnsFromSchema } from '@/core/State';
import type { TableState } from '@/core/State';
import type { ColumnSchema } from '@/core/types';

// Mock clipboard
const mockWriteText = vi.fn().mockResolvedValue(undefined);
const mockWrite = vi.fn().mockResolvedValue(undefined);

// Mock ClipboardItem as a class
class MockClipboardItem {
  items: Record<string, Blob | Promise<Blob>>;
  constructor(items: Record<string, Blob | Promise<Blob>>) {
    this.items = items;
  }
}

// Mock WorkerBridge
const mockBridge = {
  query: vi.fn().mockResolvedValue([]),
} as any;

const testSchema: ColumnSchema[] = [
  { name: 'id', type: 'integer', nullable: false, originalType: 'INTEGER' },
  { name: 'name', type: 'string', nullable: true, originalType: 'VARCHAR' },
  { name: 'price', type: 'float', nullable: true, originalType: 'DOUBLE' },
];

describe('copyToClipboard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.assign(navigator, {
      clipboard: {
        writeText: mockWriteText,
        write: mockWrite,
      },
    });
    (globalThis as any).ClipboardItem = MockClipboardItem;
  });

  it('should call writeText for text format', async () => {
    await copyToClipboard('hello world', 'text');
    expect(mockWriteText).toHaveBeenCalledWith('hello world');
    expect(mockWrite).not.toHaveBeenCalled();
  });

  it('should call write with ClipboardItem for html format', async () => {
    await copyToClipboard('<b>bold</b>', 'html');
    expect(mockWrite).toHaveBeenCalledTimes(1);

    const clipboardItems = mockWrite.mock.calls[0][0];
    expect(clipboardItems).toHaveLength(1);
    expect(clipboardItems[0]).toBeInstanceOf(MockClipboardItem);
    expect(clipboardItems[0].items).toHaveProperty('text/html');
    expect(clipboardItems[0].items).toHaveProperty('text/plain');
  });

  it('should handle empty string', async () => {
    await copyToClipboard('', 'text');
    expect(mockWriteText).toHaveBeenCalledWith('');
  });

  it('should propagate errors from writeText', async () => {
    mockWriteText.mockRejectedValueOnce(new Error('Permission denied'));
    await expect(copyToClipboard('data', 'text')).rejects.toThrow('Permission denied');
  });

  it('should propagate errors from write', async () => {
    mockWrite.mockRejectedValueOnce(new Error('Clipboard API error'));
    await expect(copyToClipboard('<p>hi</p>', 'html')).rejects.toThrow('Clipboard API error');
  });

  it('rejects with the documented code, the reason of the browser and its error', async () => {
    // An `Error`, as a browser's `DOMException` is and jsdom's is not.
    const refusal = Object.assign(new Error('The request is not allowed'), {
      name: 'NotAllowedError',
    });
    for (const [format, method] of [
      ['text', mockWriteText],
      ['html', mockWrite],
    ] as const) {
      method.mockRejectedValueOnce(refusal);
      const error = await copyToClipboard('data', format).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ExportError);
      expect(error).toMatchObject({
        code: 'CLIPBOARD_UNAVAILABLE',
        message: 'The request is not allowed',
        cause: refusal,
      });
    }
  });

  it('rejects with the documented code, and no cause, on a page without a clipboard', async () => {
    // As on `http://`, away from localhost.
    Object.assign(navigator, { clipboard: undefined });
    for (const format of ['text', 'html'] as const) {
      const error = await copyToClipboard('data', format).catch((e: unknown) => e);
      expect(error).toBeInstanceOf(ExportError);
      expect(error).toMatchObject({ code: 'CLIPBOARD_UNAVAILABLE' });
      expect((error as ExportError).message).toContain('HTTPS');
      expect((error as ExportError).cause).toBeUndefined();
    }
  });

  // Phase 7: lock the plain-text fallback algorithm — consumers depending
  // on the regex-based tag strip need it to remain stable.
  it('html format produces plain-text fallback by stripping <...> tags', async () => {
    await copyToClipboard('<p>hello <b>world</b></p>', 'html');
    expect(mockWrite).toHaveBeenCalledTimes(1);
    const items = mockWrite.mock.calls[0][0] as Array<{ items: Record<string, Blob> }>;
    expect(items).toHaveLength(1);
    const plainBlob = items[0].items['text/plain'];
    const plainText = await plainBlob.text();
    expect(plainText).toBe('hello world');
  });

  // Phase 7: lock the no-size-precheck behavior — `data.length` is not
  // inspected before the platform call. A future regression that adds
  // pre-validation should bump the API surface and migration guide.
  it('does NOT pre-check data length (browser is the size gatekeeper)', async () => {
    const big = 'x'.repeat(50_000_000); // 50 MB
    await copyToClipboard(big, 'text');
    // The mock accepted it; the real browser would reject — locked here.
    expect(mockWriteText).toHaveBeenCalledWith(big);
    expect(mockWriteText).toHaveBeenCalledTimes(1);
  });

  it("text format treats HTML markup verbatim (no tag-strip on the 'text' path)", async () => {
    // Locks the contract that the 'text' format is byte-for-byte; only
    // the 'html' path computes a plain-text fallback.
    await copyToClipboard('<p>raw markup</p>', 'text');
    expect(mockWriteText).toHaveBeenCalledWith('<p>raw markup</p>');
  });
});

/** A promise to settle from outside. */
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/**
 * Put a clipboard on the page as browsers have it: `write` takes the text
 * when the promise in its `ClipboardItem` settles, and fails as that does.
 * `held` is what a paste would give.
 */
function useClipboard(): { held: string } {
  const clipboard = { held: 'before' };
  mockWriteText.mockImplementation(async (text: string) => {
    clipboard.held = text;
  });
  mockWrite.mockImplementation(async ([item]: MockClipboardItem[]) => {
    clipboard.held = await (await item!.items['text/plain']!).text();
  });
  Object.assign(navigator, { clipboard: { writeText: mockWriteText, write: mockWrite } });
  vi.stubGlobal('ClipboardItem', MockClipboardItem);
  return clipboard;
}

function resetClipboard(): void {
  vi.unstubAllGlobals();
  mockWriteText.mockReset().mockResolvedValue(undefined);
  mockWrite.mockReset().mockResolvedValue(undefined);
}

describe('writeWhenRead', () => {
  let clipboard: { held: string };
  beforeEach(() => {
    vi.clearAllMocks();
    clipboard = useClipboard();
  });
  afterEach(resetClipboard);

  it('starts the write at once, and writes the text when it comes', async () => {
    const text = deferred<string>();
    const written = writeWhenRead(text.promise);
    // Safari refuses a write that starts any later than this.
    expect(mockWrite).toHaveBeenCalledTimes(1);
    text.resolve('the text');
    await written;
    expect(clipboard.held).toBe('the text');
    expect(mockWriteText).not.toHaveBeenCalled();
  });

  it('writes the text once it is read where a ClipboardItem takes no promise', async () => {
    vi.stubGlobal('ClipboardItem', function refusePromises() {
      throw new TypeError("Failed to convert value to 'Blob'");
    });
    await writeWhenRead(Promise.resolve('the text'));
    expect(mockWrite).not.toHaveBeenCalled();
    expect(clipboard.held).toBe('the text');
  });

  it('writes the text once it is read where there is no ClipboardItem', async () => {
    vi.stubGlobal('ClipboardItem', undefined);
    await writeWhenRead(Promise.resolve('the text'));
    expect(clipboard.held).toBe('the text');
  });

  it("fails with the read's own reason, and leaves the clipboard as it is", async () => {
    const text = deferred<string>();
    const written = writeWhenRead(text.promise);
    text.reject(new Error('DuckDB failed'));
    await expect(written).rejects.toThrow('DuckDB failed');
    expect(clipboard.held).toBe('before');
    expect(mockWriteText).not.toHaveBeenCalled();
  });

  it('gives way to a newer copy that is read sooner', async () => {
    const [older, newer] = [deferred<string>(), deferred<string>()];
    const writes = [writeWhenRead(older.promise), writeWhenRead(newer.promise)];
    newer.resolve('newer');
    await writes[1];
    older.resolve('older');
    await writes[0];
    expect(clipboard.held).toBe('newer');
  });

  it('gives way to a newer copy that is read later, where a second write cancels the first', async () => {
    // As Firefox and Safari do. Writing the older text again would cancel the
    // newer write in turn.
    let cancel: ((reason: unknown) => void) | undefined;
    const write = mockWrite.getMockImplementation()!;
    mockWrite.mockImplementation((items: MockClipboardItem[]) => {
      cancel?.(new DOMException('Cancelled', 'NotAllowedError'));
      const cancelled = deferred<void>();
      cancel = cancelled.reject;
      return Promise.race([cancelled.promise, write(items)]);
    });
    const [older, newer] = [deferred<string>(), deferred<string>()];
    const writes = [writeWhenRead(older.promise), writeWhenRead(newer.promise)];
    older.resolve('older');
    await writes[0];
    expect(clipboard.held).toBe('before');
    expect(mockWriteText).not.toHaveBeenCalled();
    newer.resolve('newer');
    await writes[1];
    expect(clipboard.held).toBe('newer');
  });
});

describe('copyRowsToClipboard', () => {
  let state: TableState;
  let clipboard: { held: string };

  beforeEach(() => {
    vi.clearAllMocks();
    clipboard = useClipboard();

    state = createTableState();
    initializeColumnsFromSchema(state, testSchema);
    state.tableName.set('test_table');
    state.totalRows.set(100);
    state.filteredRows.set(100);
  });
  afterEach(resetClipboard);

  it('starts the write before the rows are read', async () => {
    const rows = deferred<Record<string, unknown>[]>();
    mockBridge.query.mockReturnValueOnce(rows.promise);
    const copied = copyRowsToClipboard([0], state, mockBridge);
    expect(mockWrite).toHaveBeenCalledTimes(1);
    rows.resolve([{ id: 1, name: 'Alice', price: 9.99 }]);
    await copied;
    expect(clipboard.held).toBe('id\tname\tprice\n1\tAlice\t9.99');
  });

  it("fails with DuckDB's reason, leaving the clipboard alone, when the rows cannot be read", async () => {
    mockBridge.query.mockRejectedValueOnce(new Error('DuckDB failed'));
    await expect(copyRowsToClipboard([0], state, mockBridge)).rejects.toThrow('DuckDB failed');
    expect(clipboard.held).toBe('before');
  });

  it('should return immediately for empty rows array', async () => {
    await copyRowsToClipboard([], state, mockBridge);
    expect(mockBridge.query).not.toHaveBeenCalled();
    expect(mockWrite).not.toHaveBeenCalled();
    expect(clipboard.held).toBe('before');
  });

  it('should throw when no table is loaded', async () => {
    state.tableName.set(null);
    await expect(copyRowsToClipboard([0], state, mockBridge)).rejects.toThrow('No table loaded');
  });

  it('tells a clipboard that refuses from rows that cannot be read', async () => {
    const refusal = new DOMException('Not allowed', 'NotAllowedError');
    mockWrite.mockRejectedValue(refusal);
    mockWriteText.mockRejectedValue(refusal);
    mockBridge.query.mockResolvedValueOnce([{ id: 1, name: 'Alice', price: 9.99 }]);
    await expect(copyRowsToClipboard([0], state, mockBridge)).rejects.toMatchObject({
      code: 'CLIPBOARD_UNAVAILABLE',
      cause: refusal,
    });

    const failure = new QueryError('Out of Memory Error', { code: 'QUERY_RUNTIME' });
    mockBridge.query.mockRejectedValueOnce(failure);
    await expect(copyRowsToClipboard([0], state, mockBridge)).rejects.toBe(failure);
  });

  it('should produce TSV with headers and tab delimiter', async () => {
    mockBridge.query.mockResolvedValueOnce([
      { id: 1, name: 'Alice', price: 9.99 },
      { id: 2, name: 'Bob', price: 19.99 },
    ]);

    await copyRowsToClipboard([0, 1], state, mockBridge);

    expect(mockWrite).toHaveBeenCalledTimes(1);
    const tsv = clipboard.held;

    // Should have headers
    const lines = tsv.split('\n');
    expect(lines[0]).toBe('id\tname\tprice');
    expect(lines[1]).toBe('1\tAlice\t9.99');
    expect(lines[2]).toBe('2\tBob\t19.99');
  });

  it('copies the visible columns in display order', async () => {
    // `name` hidden, and `price` moved first: what the grid shows.
    state.columnOrder.set(['price', 'id', 'name']);
    state.visibleColumns.set(['price', 'id']);
    mockBridge.query.mockResolvedValueOnce([{ price: 9.99, id: 1 }]);

    await copyRowsToClipboard([0], state, mockBridge);

    const sql = mockBridge.query.mock.calls[0][0] as string;
    expect(sql).toContain('SELECT "price", "id" FROM');
    expect(sql).not.toContain('"name"');
    const tsv = clipboard.held;
    expect(tsv.split('\n')).toEqual(['price\tid', '9.99\t1']);
  });

  it('copies nothing, leaving the clipboard alone, when no column is shown', async () => {
    // Removing a derived column that was the only one shown leaves none.
    state.visibleColumns.set([]);

    await copyRowsToClipboard([0], state, mockBridge);

    expect(mockBridge.query).not.toHaveBeenCalled();
    expect(mockWrite).not.toHaveBeenCalled();
    expect(clipboard.held).toBe('before');
  });

  it('copies nothing when no visible name is one the schema has', async () => {
    // Between a schema write and the visibleColumns write after it.
    state.visibleColumns.set(['renamed_away']);

    await copyRowsToClipboard([0], state, mockBridge);

    expect(mockBridge.query).not.toHaveBeenCalled();
    expect(mockWrite).not.toHaveBeenCalled();
    expect(clipboard.held).toBe('before');
  });

  it('copies nothing, not the header alone, when no row named is in the view', async () => {
    // A filter change has left the selection past the view's last row. The
    // header, a name with a tab quoted, is all exportToCSV writes.
    initializeColumnsFromSchema(state, [
      ...testSchema,
      { name: 'tab\there', type: 'string', nullable: true, originalType: 'VARCHAR' },
    ]);
    mockBridge.query.mockResolvedValueOnce([]);

    await copyRowsToClipboard([50, 51], state, mockBridge);

    expect(mockBridge.query).toHaveBeenCalledTimes(1);
    expect(mockWriteText).not.toHaveBeenCalled();
    expect(clipboard.held).toBe('before');
  });

  it('copies __rowid__ when it is shown, and only then', async () => {
    const withRowId: ColumnSchema[] = [
      { name: '__rowid__', type: 'integer', nullable: false, originalType: 'BIGINT', system: true },
      ...testSchema,
    ];
    initializeColumnsFromSchema(state, withRowId);
    mockBridge.query.mockResolvedValueOnce([{ id: 1, name: 'Alice', price: 9.99 }]);
    await copyRowsToClipboard([0], state, mockBridge);
    expect(clipboard.held.split('\n')[0]).toBe('id\tname\tprice');

    state.visibleColumns.set(['__rowid__', 'id', 'name', 'price']);
    mockBridge.query.mockResolvedValueOnce([{ __rowid__: 0, id: 1, name: 'Alice', price: 9.99 }]);
    await copyRowsToClipboard([0], state, mockBridge);
    expect(clipboard.held.split('\n')).toEqual(['__rowid__\tid\tname\tprice', '0\t1\tAlice\t9.99']);
  });

  it('should handle null values as empty strings', async () => {
    mockBridge.query.mockResolvedValueOnce([{ id: 1, name: null, price: null }]);

    await copyRowsToClipboard([0], state, mockBridge);

    const tsv = clipboard.held;
    const dataLine = tsv.split('\n')[1];
    expect(dataLine).toBe('1\t\t');
  });

  it('should pass selected rows in the query', async () => {
    mockBridge.query.mockResolvedValueOnce([{ id: 5, name: 'Eve', price: 50 }]);

    await copyRowsToClipboard([4], state, mockBridge);

    // Verify the query uses LIMIT/OFFSET for contiguous range
    const sql = mockBridge.query.mock.calls[0][0] as string;
    expect(sql).toContain('LIMIT');
    expect(sql).toContain('OFFSET');
  });

  it('should handle non-contiguous row indices', async () => {
    mockBridge.query.mockResolvedValueOnce([
      { id: 1, name: 'Alice', price: 10 },
      { id: 4, name: 'Dan', price: 40 },
    ]);

    await copyRowsToClipboard([0, 3], state, mockBridge);

    expect(mockWrite).toHaveBeenCalledTimes(1);
    const tsv = clipboard.held;
    expect(tsv.split('\n').length).toBe(3); // header + 2 rows
  });

  it('should escape fields containing tabs', async () => {
    mockBridge.query.mockResolvedValueOnce([{ id: 1, name: 'has\ttab', price: 10 }]);

    await copyRowsToClipboard([0], state, mockBridge);

    const tsv = clipboard.held;
    // Field with tab should be wrapped in quotes
    expect(tsv).toContain('"has\ttab"');
  });

  it('copies nested values as standard JSON', async () => {
    // A nested column is read as its exact JSON text, as in a CSV export,
    // and written as standard JSON: NaN and ±Infinity become null, strings
    // and digits stay as they are.
    const nestedSchema: ColumnSchema[] = [
      { name: 'id', type: 'integer', nullable: false, originalType: 'INTEGER' },
      { name: 'tags', type: 'nested', nullable: true, originalType: 'VARCHAR[]' },
      {
        name: 'point',
        type: 'nested',
        nullable: true,
        originalType: 'STRUCT(x DOUBLE, tier VARCHAR)',
      },
      { name: 'big', type: 'nested', nullable: true, originalType: 'HUGEINT[]' },
    ];
    initializeColumnsFromSchema(state, nestedSchema);
    mockBridge.query.mockResolvedValueOnce([
      {
        id: 1,
        tags: '["a\\tb","NaN"]',
        point: '{"x":NaN,"tier":"gold"}',
        big: '[170141183460469231731687303715884105727]',
      },
      { id: 4, tags: null, point: '{"x":-Infinity,"tier":null}', big: '[]' },
    ]);

    await copyRowsToClipboard([0, 3], state, mockBridge);

    const sql = mockBridge.query.mock.calls[0][0] as string;
    expect(sql).toContain('SELECT "id", CAST(to_json("tags") AS VARCHAR) AS "tags"');
    const tsv = clipboard.held;
    expect(tsv.split('\n')).toEqual([
      'id\ttags\tpoint\tbig',
      '1\t"[""a\\tb"",""NaN""]"\t"{""x"":null,""tier"":""gold""}"\t[170141183460469231731687303715884105727]',
      '4\t\t"{""x"":null,""tier"":null}"\t[]',
    ]);
  });

  it('copies dates and times as a spreadsheet reads them', async () => {
    // Read as DuckDB's text, a TIMESTAMP WITH TIME ZONE in UTC with `Z`, as
    // in a CSV export: a space between date and time, and `-infinity` behind
    // the formula guard's `'`.
    const temporalSchema: ColumnSchema[] = [
      { name: 'id', type: 'integer', nullable: false, originalType: 'INTEGER' },
      { name: 'day', type: 'date', nullable: true, originalType: 'DATE' },
      { name: 'ts', type: 'timestamp', nullable: true, originalType: 'TIMESTAMP' },
      { name: 'at', type: 'timestamp', nullable: true, originalType: 'TIMESTAMPTZ' },
    ];
    initializeColumnsFromSchema(state, temporalSchema);
    mockBridge.query.mockResolvedValueOnce([
      { id: 1, day: '2024-01-02', ts: '2024-01-02 03:04:05.123456', at: '2024-07-01 06:30:00Z' },
      { id: 4, day: 'infinity', ts: null, at: '-infinity' },
    ]);

    await copyRowsToClipboard([0, 3], state, mockBridge);

    const sql = mockBridge.query.mock.calls[0][0] as string;
    expect(sql).toContain(
      'SELECT "id", CAST("day" AS VARCHAR) AS "day", CAST("ts" AS VARCHAR) AS "ts", ' +
        'CASE WHEN isfinite("at") THEN CAST(make_timestamp(epoch_us("at")) AS VARCHAR) || \'Z\' ' +
        'ELSE CAST("at" AS VARCHAR) END AS "at" FROM "test_table" WHERE "test_table"."__rowid__" IN (',
    );
    const tsv = clipboard.held;
    expect(tsv.split('\n')).toEqual([
      'id\tday\tts\tat',
      '1\t2024-01-02\t2024-01-02 03:04:05.123456\t2024-07-01 06:30:00Z',
      "4\tinfinity\t\t'-infinity",
    ]);
  });
});
