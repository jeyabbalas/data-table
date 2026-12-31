/**
 * Safari knows `user-select` only as `-webkit-user-select`. With the standard
 * name alone, a click on a row that slipped by two pixels selected text in
 * the cell there, and the copy key copied that text instead of the row. The
 * browser suite runs in Chromium, which takes either name, so the pair is
 * asserted against the CSS source.
 */
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const STYLES = resolve(__dirname, '..', '..', 'src', 'styles');

describe('user-select', () => {
  it("is declared by Safari's name too, with the same value and before the standard one", () => {
    const declared: string[] = [];
    const unpaired: string[] = [];
    for (const file of readdirSync(STYLES).filter((f) => f.endsWith('.css'))) {
      const css = readFileSync(resolve(STYLES, file), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
      for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        const value = /(?<![-\w])user-select:\s*([^;]+);/.exec(body!)?.[1];
        if (value === undefined) continue;
        const rule = `${file}: ${selector!.trim()}`;
        declared.push(rule);
        const pair = new RegExp(`-webkit-user-select:\\s*${value};\\s*user-select:\\s*${value};`);
        if (!pair.test(body!)) unpaired.push(rule);
      }
    }
    expect(declared).toContain('05-data-grid.css: .dt-row');
    expect(unpaired).toEqual([]);
  });
});
