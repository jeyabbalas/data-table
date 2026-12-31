/**
 * strip-css.mjs
 *
 * What the build does to the stylesheet it publishes. The sources in
 * `src/styles/` explain themselves at length, and those comments were more
 * than half of what a page downloaded.
 */

/** A quoted string, which is copied as it is, with whatever it holds. */
const STRING = /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/;
const COMMENT = /\/\*[\s\S]*?\*\//;

const COMMENTS = new RegExp(`(${STRING.source})|(\\s*)${COMMENT.source}(\\s*)`, 'g');
const SPACES = new RegExp(`(${STRING.source})|\\s*([{};])\\s*|\\s+`, 'g');

/**
 * The stylesheet without its comments, and with no more space between two
 * tokens than one, or than none around `{`, `}` and `;`. Nothing else
 * changes: each rule, each declaration and each value stays as written. A
 * full minifier saves 0.06 kB more (brotli), and would rewrite the values of
 * the `--dt-*` variables, which an app may read.
 *
 * A comment is no space: `.dt-a/* … *\/.dt-b` is one element with both
 * classes, and `1px/* … *\/2px` two values. One with no space on either side
 * stays, emptied.
 *
 * It does not know unquoted `url()`s, which may hold a `;` or a `/*`. The
 * sources have none, and `tests/styles/stripCss.test.ts` sees to that.
 *
 * @param {string} css
 * @returns {string}
 */
export function stripCss(css) {
  return css
    .replace(COMMENTS, (_, string, before, after) => string ?? (before || after ? ' ' : '/**/'))
    .replace(SPACES, (_, string, mark) => string ?? mark ?? ' ')
    .trim();
}
