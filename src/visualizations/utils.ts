/**
 * Shared utility functions for visualizations
 */

import { graphemeSegmenter } from '../core/graphemes';

/**
 * Format count with thousands separator
 */
export function formatCount(count: number): string {
  return count.toLocaleString();
}

/**
 * Format percentage from ratio
 */
export function formatPercent(ratio: number): string {
  return (ratio * 100).toFixed(1) + '%';
}

/**
 * Escape HTML special characters to prevent XSS when interpolating
 * user-derived strings (e.g. column values) into innerHTML.
 */
export function escapeHTML(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Map an x-coordinate to the index of the slot (bar/segment) that owns it,
 * filling inter-slot gaps at their midpoints so hover/click never dead-zones.
 * Slots must be ordered left-to-right. Returns null if x is outside [min, max].
 */
export function findSlotAtX(
  slots: readonly { x: number; width: number }[],
  x: number,
  min: number,
  max: number,
): number | null {
  if (slots.length === 0 || x < min || x > max) return null;
  for (let i = 0; i < slots.length; i++) {
    const next = slots[i + 1];
    const boundary = next ? (slots[i]!.x + slots[i]!.width + next.x) / 2 : max;
    if (x <= boundary) return i;
  }
  return slots.length - 1;
}

/**
 * Fill one segment of a horizontal stacked bar: a rectangle whose left
 * corners are rounded when it starts the bar (`roundLeft`), and whose right
 * corners are rounded when it ends it (`roundRight`). The value counts' and
 * the nested summary's bars are drawn of these.
 */
export function drawSegmentRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  fill: string,
  roundLeft: boolean,
  roundRight: boolean,
  radius = 2,
): void {
  ctx.fillStyle = fill;
  ctx.beginPath();

  if (roundLeft && roundRight) {
    // Both corners rounded
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
  } else if (roundLeft) {
    // Only left corners rounded
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + width, y);
    ctx.lineTo(x + width, y + height);
    ctx.lineTo(x + radius, y + height);
    ctx.quadraticCurveTo(x, y + height, x, y + height - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
  } else if (roundRight) {
    // Only right corners rounded
    ctx.moveTo(x, y);
    ctx.lineTo(x + width - radius, y);
    ctx.quadraticCurveTo(x + width, y, x + width, y + radius);
    ctx.lineTo(x + width, y + height - radius);
    ctx.quadraticCurveTo(x + width, y + height, x + width - radius, y + height);
    ctx.lineTo(x, y + height);
    ctx.lineTo(x, y);
  } else {
    // No rounded corners
    ctx.rect(x, y, width, height);
  }

  ctx.closePath();
  ctx.fill();
}

/**
 * Where each character of `text` ends, in UTF-16 units, first to last, read
 * as far as the caller asks. Characters are graphemes where the runtime has
 * `Intl.Segmenter`, so an emoji sequence, a flag or a letter with its accent
 * is one character, else code points, as the filter chips cut their values.
 */
function* characterEnds(text: string): Generator<number, void> {
  const segmenter = graphemeSegmenter();
  if (segmenter) {
    for (const { index, segment } of segmenter.segment(text)) yield index + segment.length;
  } else {
    let end = 0;
    for (const point of text) yield (end += point.length);
  }
}

/**
 * `count` of `total` as a whole percentage, never 0 for some of them nor 100
 * for fewer than all.
 */
export function wholePercent(count: number, total: number): number {
  let percent = Math.round((count / total) * 100);
  if (count < total) percent = Math.min(percent, 99);
  if (count > 0) percent = Math.max(percent, 1);
  return percent;
}

/** How many characters `truncateText` looks at first: about what a label holds. */
const FIRST_LOOK = 32;

/**
 * Truncate text to fit within maxWidth, appending ellipsis (…) if needed.
 * Returns empty string if nothing fits.
 *
 * The cut falls between characters, never inside one: an emoji sequence, a
 * flag or a letter with its combining accent is kept whole or dropped
 * whole. Cutting UTF-16 units could end the text on half a surrogate pair,
 * which a canvas draws as the replacement character, U+FFFD.
 *
 * Its cost goes with `maxWidth`, not with the text: a cell can hold a whole
 * document, and a chart draws its labels again on every hover.
 */
export function truncateText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string {
  if (maxWidth <= 0) return '';
  const fits = (candidate: string): boolean => ctx.measureText(candidate).width <= maxWidth;

  // Look at twice as many characters each time, until they no longer fit or
  // are the whole text. A text that starts too wide is too wide.
  const characters = characterEnds(text);
  const ends: number[] = [];
  for (let look = FIRST_LOOK; ; look *= 2) {
    while (ends.length < look) {
      const next = characters.next();
      if (next.done) break;
      ends.push(next.value);
    }
    const end = ends[ends.length - 1] ?? 0;
    if (!fits(text.slice(0, end))) break;
    if (end === text.length) return text;
  }

  // The most of those characters that fit with the ellipsis: some, not all.
  const cut = (count: number): string => text.slice(0, ends[count - 1]) + '\u2026';
  let most = 0;
  let tooMany = ends.length;
  while (tooMany - most > 1) {
    const middle = (most + tooMany) >> 1;
    if (fits(cut(middle))) most = middle;
    else tooMany = middle;
  }
  return most > 0 ? cut(most) : '';
}
