/**
 * RowsFailureNotice - says over the grid's body why its rows could not be
 * loaded, with a button to try again.
 *
 * It goes before `.dt-grid`, not inside: `role="grid"` may own rows only, and
 * the grid's keys would act on the button. It takes no height, and its card
 * hangs under the header, over the body, so that showing it moves no row. It
 * is in the document only while it shows.
 */
import { activeElementOf } from '../core/activeElement';
import { failureReason } from '../core/queryFailure';
import type { Strings } from '../core/Strings';

export class RowsFailureNotice {
  private readonly element = document.createElement('div');
  private readonly text = document.createElement('span');
  private readonly retry = document.createElement('button');

  constructor(
    private readonly grid: HTMLElement,
    private readonly header: HTMLElement,
    classPrefix: string,
    private readonly messages: Strings,
    onRetry: () => void,
  ) {
    const name = `${classPrefix}-rows-failure`;
    this.element.className = name;
    this.text.className = `${name}__text`;
    this.retry.className = `${name}__retry`;
    this.retry.type = 'button';
    // Safari's Tab, in its default setting, passes over a button without one.
    this.retry.tabIndex = 0;
    this.retry.textContent = messages.errors.retryRows;
    this.retry.addEventListener('click', onRetry);
    const card = document.createElement('div');
    card.className = `${name}__card`;
    card.append(this.text, this.retry);
    this.element.append(card);
  }

  /**
   * Show why the rows could not be loaded. The button is left out when
   * `canRetry` is false. Returns the text when nothing was shown before, for
   * the live region: a try that fails again with the notice up is no news.
   */
  show(error: unknown, canRetry: boolean): string | null {
    const message = this.messages.errors.rowsFailed(failureReason(error));
    this.text.textContent = message;
    this.retry.hidden = !canRetry;
    // As tall as its content makes it, which may be more than `headerHeight`.
    this.element.style.top = `${this.header.offsetHeight}px`;
    if (this.element.parentNode) return null;
    this.grid.before(this.element);
    return message;
  }

  /** Take the notice away, its focus going to the grid. */
  hide(): void {
    if (!this.element.parentNode) return;
    const held = this.element.contains(activeElementOf(this.element));
    this.element.remove();
    if (held) this.grid.focus({ preventScroll: true });
  }
}
