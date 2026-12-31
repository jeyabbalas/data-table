import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { stripCss } from '../../scripts/strip-css.mjs';

/**
 * What the build does to the published stylesheet. That a browser reads the
 * same rules from it as from the sources is in
 * `tests/browser/self-hosted-bundles.spec.ts`.
 */

const STYLES = resolve(__dirname, '../../src/styles');

describe('stripCss', () => {
  it('drops comments, and the space around braces and semicolons', () => {
    expect(
      stripCss(`
/* A comment; with { marks } */
.dt-a,
.dt-b {
  color: red; /* why */
  margin: 0 auto;
}
`),
    ).toBe('.dt-a, .dt-b{color: red;margin: 0 auto;}');
  });

  it('keeps the spaces that mean something', () => {
    const css = '.dt-a :hover > .dt-b + .dt-c{width: calc(100% - (2px + 1em));}';
    expect(stripCss(css)).toBe(css);
  });

  it('does not join or part two tokens where a comment was', () => {
    // One element with both classes, and two values.
    expect(stripCss('.dt-a/* x */.dt-b{margin: 1px/* y */2px;}')).toBe(
      '.dt-a/**/.dt-b{margin: 1px/**/2px;}',
    );
    expect(stripCss('.dt-a /* x */.dt-b{margin: 1px/* y */ 2px;}')).toBe(
      '.dt-a .dt-b{margin: 1px 2px;}',
    );
  });

  it('copies strings as they are', () => {
    const css = `.dt-a{content: "/*  { ; } */";quotes: '\\'  ' "\\"  ";}`;
    expect(stripCss(css)).toBe(css);
    expect(stripCss(`.dt-a{} /* it's */ .dt-b{} /* isn't */`)).toBe('.dt-a{}.dt-b{}');
  });

  it('has no unquoted url() to read in the sources', () => {
    const files = readdirSync(STYLES).filter((file) => /^\d\d-.+\.css$/.test(file));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const css = stripCss(readFileSync(resolve(STYLES, file), 'utf8'));
      expect(css, file).not.toMatch(/url\(\s*[^"'\s]/i);
    }
  });
});
