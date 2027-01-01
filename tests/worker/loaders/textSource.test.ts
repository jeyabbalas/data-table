/**
 * What DuckDB gets of a CSV or JSON source: UTF-8 bytes without a byte-order
 * mark, whatever the file is in, and a warning when its encoding was guessed.
 */
import { describe, expect, it } from 'vitest';

import { textBytes, type TextEncodingHints } from '@/worker/loaders/textSource';

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
/** One byte a character: ISO-8859-1, which Windows-1252 agrees with from U+00A0. */
const latin1 = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0));
const utf16 = (text: string, littleEndian: boolean): Uint8Array => {
  const view = new DataView(new ArrayBuffer(text.length * 2));
  for (let i = 0; i < text.length; i++) view.setUint16(i * 2, text.charCodeAt(i), littleEndian);
  return new Uint8Array(view.buffer);
};

function read(data: string | Uint8Array, hints?: TextEncodingHints) {
  const source = typeof data === 'string' ? data : data.slice().buffer;
  const { bytes, warnings } = textBytes(source, 'csv', hints);
  return {
    // `ignoreBOM` keeps a mark in the text, where the test would see it.
    text: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes),
    guessed: warnings.map((w) => [w.code, w.details['encoding']]),
  };
}

const GUESSED_1252 = [['LOAD_ENCODING_GUESSED', 'windows-1252']];

describe('textBytes', () => {
  it.each([
    ['UTF-8', utf8('né,東京,😀\n')],
    ['UTF-8 with a byte-order mark', utf8('\ufeffné,東京,😀\n')],
    ['UTF-16LE with a byte-order mark', utf16('\ufeffné,東京,😀\n', true)],
    ['UTF-16BE with a byte-order mark', utf16('\ufeffné,東京,😀\n', false)],
    ['a string', 'né,東京,😀\n'],
    ['a string with a byte-order mark', '\ufeffné,東京,😀\n'],
  ])('reads %s', (_name, data) => {
    expect(read(data)).toEqual({ text: 'né,東京,😀\n', guessed: [] });
  });

  it('hands UTF-8 on as it is, not copied', () => {
    const data = utf8('\ufeffné').buffer as ArrayBuffer;
    expect(textBytes(data, 'csv').bytes.buffer).toBe(data);
  });

  it('reads other bytes as Windows-1252, and says so', () => {
    // 0x80 is the euro sign there, and nothing in ISO-8859-1.
    const data = new Uint8Array([...latin1('André,'), 0x80, 0x35]);
    expect(read(data)).toEqual({ text: 'André,€5', guessed: GUESSED_1252 });

    const { warnings } = textBytes(data.buffer, 'json');
    expect(warnings[0]!.message).toContain('windows-1252');
    expect(warnings[0]!.message).toContain('sourceOptions.json.encoding');
  });

  it('reads the encoding it is told', () => {
    const tokyo = new Uint8Array([0x93, 0x8c, 0x8b, 0x9e]);
    expect(read(tokyo, { encoding: 'shift_jis' })).toEqual({ text: '東京', guessed: [] });
    expect(read(utf16('né', true), { encoding: 'utf-16le' })).toEqual({ text: 'né', guessed: [] });
    expect(read(utf8('né'), { encoding: 'UTF8' })).toEqual({ text: 'né', guessed: [] });
    // Told UTF-8, what is not is replaced, and nothing was guessed.
    expect(read(latin1('né'), { encoding: 'utf-8' })).toEqual({ text: 'n\ufffd', guessed: [] });
    // Bytes that also read as UTF-8 are in the encoding named all the same.
    expect(read(utf8('é'), { encoding: 'windows-1252' })).toEqual({ text: 'Ã©', guessed: [] });
  });

  it('believes a byte-order mark before the encoding it is told', () => {
    const data = utf16('\ufeffné', true);
    expect(read(data, { encoding: 'windows-1252' })).toEqual({ text: 'né', guessed: [] });
  });

  it("reads bytes that are not UTF-8 in the server's charset", () => {
    const tokyo = new Uint8Array([0x93, 0x8c, 0x8b, 0x9e]);
    expect(read(tokyo, { charset: 'Shift_JIS' })).toEqual({ text: '東京', guessed: [] });
    expect(read(latin1('né'), { charset: 'iso-8859-1' })).toEqual({ text: 'né', guessed: [] });
    expect(read(tokyo, { charset: 'shift_jis', encoding: 'euc-jp' }).text).not.toBe('東京');
  });

  it("does not believe a server's charset the bytes are not in", () => {
    expect(read(utf8('né'), { charset: 'iso-8859-1' })).toEqual({ text: 'né', guessed: [] });
    for (const charset of ['utf-8', 'shift_jis', 'no-such-charset']) {
      expect(read(latin1('né,é\n'), { charset })).toEqual({
        text: 'né,é\n',
        guessed: GUESSED_1252,
      });
    }
  });

  it('keeps reading as UTF-8 a file with a damaged character', () => {
    // A field cut at a number of bytes, in the middle of its last character.
    const cut = utf8('René').subarray(0, -1);
    const data = new Uint8Array([...utf8('é,東京,'), ...cut, ...utf8(',ok\n')]);
    for (const charset of [undefined, 'iso-8859-1']) {
      expect(read(data, { charset })).toEqual({
        text: 'é,東京,Ren\ufffd,ok\n',
        guessed: [['LOAD_ENCODING_GUESSED', 'utf-8']],
      });
    }
    // Cut short at the very end.
    expect(read(utf8('é,ü,ñ').subarray(0, -1)).text).toBe('é,ü,\ufffd');
  });

  it('reads characters that two pieces share', () => {
    const PIECE = 32 * 1024 * 1024;
    const head = 'x'.repeat(PIECE - 1);
    expect(read(utf8(`${head}é`)).text === `${head}é`).toBe(true);

    const half = `\ufeff${'x'.repeat(PIECE / 2 - 2)}`;
    expect(read(utf16(`${half}😀y`, true)).text === `${half.slice(1)}😀y`).toBe(true);
  });

  it.each([
    ['gzip', [0x1f, 0x8b, 0x08, 0x00], /gzip/],
    ['zip', [0x50, 0x4b, 0x03, 0x04, 0x14], /zip file.*Excel/],
  ])('turns away a %s file', (_name, start, message) => {
    for (const hints of [{}, { encoding: 'windows-1252' }]) {
      const load = () => textBytes(new Uint8Array(start).buffer, 'csv', hints);
      expect(load).toThrow(message);
      expect(load).toThrow(expect.objectContaining({ code: 'LOAD_FORMAT_UNSUPPORTED' }));
    }
  });

  it('reads a CSV whose first column is called PK', () => {
    expect(read(utf8('PK,name\n1,a\n')).text).toBe('PK,name\n1,a\n');
  });

  it('reads nothing at all', () => {
    expect(read(new Uint8Array())).toEqual({ text: '', guessed: [] });
    expect(read(utf8('\ufeff'))).toEqual({ text: '', guessed: [] });
  });
});
