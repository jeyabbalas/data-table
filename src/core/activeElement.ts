/**
 * The focused element as `node`'s own root sees it: inside a shadow root,
 * `document.activeElement` is the shadow root's host. `null` for a node in
 * no document.
 *
 * @example
 * ```ts
 * const inside = panel.contains(activeElementOf(panel));
 * ```
 */
export function activeElementOf(node: Node): Element | null {
  const root = node.getRootNode();
  return 'activeElement' in root ? (root as Document | ShadowRoot).activeElement : null;
}
