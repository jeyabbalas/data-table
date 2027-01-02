import { activeElementOf } from './activeElement';

/**
 * Take a button out of use, or back into it, without dropping focus.
 *
 * A browser takes focus off a button that is disabled while it has it. In a
 * dialog, the focus trap and `Escape` go with it: both hear only keys
 * pressed inside. So a button that has focus gets `aria-disabled`, which
 * assistive tech reads as disabled, and any other is disabled for real. The
 * button's click handler has to ask {@link isButtonInUse}, as an
 * `aria-disabled` button still clicks.
 */
export function setButtonInUse(button: HTMLButtonElement, inUse: boolean): void {
  const hasFocus = activeElementOf(button) === button;
  button.disabled = !inUse && !hasFocus;
  if (!inUse && hasFocus) button.setAttribute('aria-disabled', 'true');
  else button.removeAttribute('aria-disabled');
}

/** Whether a press of the button should do anything: see {@link setButtonInUse}. */
export function isButtonInUse(button: HTMLButtonElement): boolean {
  return !button.disabled && button.getAttribute('aria-disabled') !== 'true';
}
