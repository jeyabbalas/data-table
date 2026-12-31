/**
 * Whether a keydown is an input method's: the Enter that accepts a Japanese
 * or Chinese word, say, which is not one pressed to submit the field. Safari
 * sends that Enter after the composition has ended, so its `isComposing` is
 * false, but every browser gives it the key code 229.
 */
export function isCompositionKey(e: KeyboardEvent): boolean {
  return e.isComposing || e.keyCode === 229;
}
