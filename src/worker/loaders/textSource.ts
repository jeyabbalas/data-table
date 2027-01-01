/**
 * The bytes of a CSV or JSON source, as DuckDB reads them: UTF-8.
 *
 * They are never made into one string: past about 512 MiB, Chromium decodes
 * to `''` and throws nothing, and an empty file is a valid load.
 */

import type { LoadWarning } from '../../data/sourceOptions';

/** Bytes read, checked or decoded at a time. */
const PIECE_BYTES = 32 * 1024 * 1024;

/**
 * The bytes of `blob`, read a piece at a time: WebKit fails to read more
 * than about 256 MiB of one at once ("The I/O read operation failed").
 */
export async function readBlob(blob: Blob): Promise<ArrayBuffer> {
  if (blob.size <= PIECE_BYTES) return blob.arrayBuffer();
  const bytes = new Uint8Array(blob.size);
  for (let at = 0; at < blob.size; at += PIECE_BYTES) {
    bytes.set(new Uint8Array(await blob.slice(at, at + PIECE_BYTES).arrayBuffer()), at);
  }
  return bytes.buffer;
}

const startsWith = (bytes: Uint8Array, start: readonly number[]): boolean =>
  start.every((byte, i) => bytes[i] === byte);

/** Turn away compressed bytes, which hold no text in any encoding. */
function rejectCompressed(bytes: Uint8Array): void {
  let message: string;
  if (startsWith(bytes, [0x1f, 0x8b])) {
    message = 'The source is compressed with gzip. Decompress it, then load what it holds.';
  } else if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    // All four bytes: a CSV header can start with "PK".
    message =
      'The source is a zip file, as an Excel workbook is. Save the sheet as CSV, or unzip the file, and load that.';
  } else {
    return;
  }
  throw Object.assign(new Error(message), { code: 'LOAD_FORMAT_UNSUPPORTED' });
}

/** The encoding a byte-order mark at the start of `bytes` names, if there is one. */
function markedEncoding(bytes: Uint8Array): string | undefined {
  if (startsWith(bytes, [0xef, 0xbb, 0xbf])) return 'utf-8';
  if (startsWith(bytes, [0xff, 0xfe])) return 'utf-16le';
  if (startsWith(bytes, [0xfe, 0xff])) return 'utf-16be';
  return undefined;
}

const withoutMark = (utf8: Uint8Array): Uint8Array =>
  markedEncoding(utf8) === 'utf-8' ? utf8.subarray(3) : utf8;

/**
 * The text of `bytes`, a piece at a time.
 *
 * @throws TypeError - When `fatal` and `bytes` are not in `encoding`.
 * @throws RangeError - When there is no such `encoding`.
 */
function* decode(bytes: Uint8Array, encoding: string, fatal = false): Generator<string> {
  const decoder = new TextDecoder(encoding, { fatal });
  for (let at = 0; at < bytes.length; at += PIECE_BYTES) {
    yield decoder.decode(bytes.subarray(at, at + PIECE_BYTES), { stream: true });
  }
  yield decoder.decode(); // a character cut short at the end
}

/** Whether `bytes` can be read as `encoding`, with no byte left over. */
function isIn(bytes: Uint8Array, encoding: string): boolean {
  try {
    const pieces = decode(bytes, encoding, true);
    while (!pieces.next().done);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether `bytes`, which are not all UTF-8, hold UTF-8 with some of it
 * damaged, such as a character cut in two: more of their characters past
 * ASCII read as UTF-8 than do not. In text of another encoding hardly any
 * do. Judged by the first 10,000.
 */
function isDamagedUtf8(bytes: Uint8Array): boolean {
  let read = 0;
  let unread = 0;
  for (let at = 0; at < bytes.length && read + unread < 10_000; at++) {
    const byte = bytes[at]!;
    if (byte < 0x80) continue;
    const more = byte < 0xc2 || byte > 0xf4 ? 0 : byte < 0xe0 ? 1 : byte < 0xf0 ? 2 : 3;
    let found = 0;
    while (found < more && (bytes[at + 1 + found]! & 0xc0) === 0x80) found++;
    if (more > 0 && found === more) {
      read++;
      at += more;
    } else {
      unread++;
    }
  }
  return read > unread;
}

/** `bytes`, text in `encoding`, as UTF-8; what does not read becomes U+FFFD. */
function toUtf8(bytes: Uint8Array, encoding: string): Uint8Array {
  const encoder = new TextEncoder();
  const pieces: Uint8Array[] = [];
  let length = 0;
  for (const text of decode(bytes, encoding)) {
    const piece = encoder.encode(text);
    pieces.push(piece);
    length += piece.length;
  }
  const whole = new Uint8Array(length);
  let at = 0;
  for (const piece of pieces) {
    whole.set(piece, at);
    at += piece.length;
  }
  return whole;
}

/** What is known of a text source's encoding before its bytes are looked at. */
export interface TextEncodingHints {
  /** The app's word for it; see `CSVSourceOptions.encoding`. */
  encoding?: string | undefined;
  /** The `charset` its server named, which is often a default and wrong. */
  charset?: string | undefined;
}

/**
 * `data` as UTF-8 bytes without a byte-order mark, which DuckDB's CSV reader
 * would take for the start of the first field, and the quotes around that
 * field for part of its text.
 *
 * Bytes are read as what their byte-order mark says, else as `encoding`,
 * else as UTF-8 if they all are. Otherwise the encoding has to be guessed,
 * and DuckDB would refuse the file: UTF-8 if most of it is, then the
 * server's `charset`, then Windows-1252, which Excel writes on Windows and
 * any byte can be read as. A guess the server did not make comes with a
 * `LOAD_ENCODING_GUESSED` warning.
 *
 * @throws Error - With code `LOAD_FORMAT_UNSUPPORTED` for a gzip or zip file.
 */
export function textBytes(
  data: string | ArrayBuffer,
  format: 'csv' | 'json',
  { encoding, charset }: TextEncodingHints = {},
): { bytes: Uint8Array; warnings: LoadWarning[] } {
  if (typeof data === 'string') {
    return { bytes: withoutMark(new TextEncoder().encode(data)), warnings: [] };
  }
  const bytes = new Uint8Array(data);
  rejectCompressed(bytes);

  const known = markedEncoding(bytes) ?? encoding;
  if ((!known || new TextDecoder(known).encoding === 'utf-8') && isIn(bytes, 'utf-8')) {
    return { bytes: withoutMark(bytes), warnings: [] };
  }
  if (known) return { bytes: toUtf8(bytes, known), warnings: [] };

  const damaged = isDamagedUtf8(bytes);
  if (!damaged && charset && isIn(bytes, charset)) {
    return { bytes: toUtf8(bytes, charset), warnings: [] };
  }
  const guess = damaged ? 'utf-8' : 'windows-1252';
  const warning: LoadWarning = {
    code: 'LOAD_ENCODING_GUESSED',
    message:
      (damaged
        ? 'Some of the source is not UTF-8 text, though most of it is: what could not be read shows as "\ufffd".'
        : 'The source is not UTF-8 text, and was read as windows-1252: accented letters are wrong if it is in another encoding.') +
      ` Name the encoding it is in with sourceOptions.${format}.encoding.`,
    details: { encoding: guess },
  };
  return { bytes: toUtf8(bytes, guess), warnings: [warning] };
}
