/**
 * Put `el` in an open shadow root of its own at the end of the body, as a
 * host app does to keep its styles from the table's, and return the root.
 * `document.activeElement` is then the root's host for any focus inside it.
 */
export function intoShadowRoot(el: Element): ShadowRoot {
  const host = document.createElement('div');
  document.body.appendChild(host);
  const shadow = host.attachShadow({ mode: 'open' });
  shadow.appendChild(el);
  return shadow;
}
