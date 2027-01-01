/**
 * The bytes of a CSV or JSON source, as DuckDB reads them.
 *
 * They are never made into one string: past about 512 MiB, Chromium decodes
 * to `''` and throws nothing, and an empty file is a valid load.
 */

/** Bytes read at a time. */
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

/** UTF-8 bytes of `data`, without the byte-order mark they may start with. */
export function textBytes(data: string | ArrayBuffer): Uint8Array {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data);
  // DuckDB's CSV reader takes the mark for the start of the first field, and
  // then reads the quotes around that field as part of its text.
  return bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? bytes.subarray(3) : bytes;
}
