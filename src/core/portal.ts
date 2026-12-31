/**
 * Where the table mounts what it shows over the page: its modals, its export
 * dialog and its popovers.
 */

/**
 * The element to mount them in for a table that holds `el`: the closest modal
 * `<dialog>` around it, or else `document.body`. While a page's `<dialog>` is
 * open with `showModal()`, it lies above everything outside it, whatever the
 * `z-index`, and nothing outside it can be clicked or focused.
 */
export function portalTargetFor(el: Element): HTMLElement {
  for (let node: Element | null = el; node;) {
    const dialog: HTMLDialogElement | null = node.closest('dialog');
    if (dialog && isModalDialog(dialog)) return dialog;
    // On from the dialog's parent, or out of the shadow root `node` is in.
    const top: Element = dialog ?? node;
    const root = top.getRootNode();
    node = dialog?.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
  }
  return document.body;
}

/**
 * Mount `layer` over the page for a table that holds `el`: in `target`, or
 * else where {@link portalTargetFor} says. Called at every opening, as the
 * page may have moved the table since the last, or opened its dialog. A layer
 * that is there already stays put: moving it would drop its focus and scroll
 * position.
 */
export function mountOver(el: Element, layer: HTMLElement, target?: HTMLElement): void {
  const to = target ?? portalTargetFor(el);
  if (layer.parentNode !== to) to.appendChild(layer);
}

/** Whether `dialog` is open with `showModal()`. */
export function isModalDialog(dialog: HTMLDialogElement): boolean {
  try {
    return dialog.matches(':modal');
  } catch {
    // A browser without `:modal` throws on it.
    return dialog.open;
  }
}
