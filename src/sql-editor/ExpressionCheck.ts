/**
 * The Validate button of a dialog that holds a SQL editor: the SQL filter,
 * New Derived Column, and the edit panel of a derived column.
 */
import { isButtonInUse, setButtonInUse } from '../core/buttonInUse';
import type { ExpressionEditor } from '../derived/ExpressionEditorTypes';

/** What both kinds of check answer: whether the SQL can be used, or why not. */
interface CheckResult {
  valid: boolean;
  error?: string | undefined;
}

export interface ExpressionCheckOptions<R extends CheckResult> {
  /** The Validate button. */
  button: HTMLButtonElement;
  /** Where the result is shown. Made a live region, so it is spoken too. */
  output: HTMLElement;
  /** What the button says: at rest, and while a check runs. */
  labels: { validate: string; validating: string };
  /** Said of an empty editor. Left out, Validate does nothing there. */
  emptyMessage?: string;
  /** Said of SQL that is refused without a reason. */
  failedMessage: string;
  /** The colour of a good result. An empty string is the stylesheet's. */
  validColor: string;
  /**
   * Check `sql`, which is trimmed and not empty. The signal is aborted once
   * the answer is not wanted any more.
   */
  check: (sql: string, signal: AbortSignal) => Promise<R>;
  /** What to say of SQL that can be used. */
  describe: (result: R) => string;
  /** Called when {@link ExpressionCheck.valid} may have changed. */
  onChange: () => void;
}

/**
 * Checks the SQL of an editor when its button is pressed, and holds the
 * result until the text changes.
 *
 * One check runs at a time. It answers for the text it was sent: once that
 * changes, or the editor is taken away, the answer is dropped and the button
 * is back in use, however long DuckDB still takes. The button keeps focus
 * while a check runs (see {@link setButtonInUse}).
 */
export class ExpressionCheck<R extends CheckResult> {
  private editor: ExpressionEditor | null = null;
  /** The check under way. An answer to any other is dropped. */
  private running: AbortController | null = null;
  private found = false;
  /** The message that comes back with the next frame: see {@link show}. */
  private repeated: string | null = null;
  private readonly onInput = (): void => this.reset();

  constructor(private readonly options: ExpressionCheckOptions<R>) {
    options.output.setAttribute('role', 'status');
    options.button.addEventListener('click', () => void this.run());
  }

  /** Whether the text in the editor has been checked and can be used. */
  get valid(): boolean {
    return this.found;
  }

  /** Check this editor from now on, in place of any other. */
  attach(editor: ExpressionEditor): void {
    this.detach();
    this.editor = editor;
    editor.element.addEventListener('input', this.onInput);
  }

  /** Let go of the editor, and of a check of its text. */
  detach(): void {
    this.editor?.element.removeEventListener('input', this.onInput);
    this.editor = null;
    this.reset();
  }

  /** Forget the last result, and drop the answer of a check under way. */
  reset(): void {
    this.stop();
    this.found = false;
    this.editor?.setError(null);
    this.show('', '');
    this.options.onChange();
  }

  /** Say what went wrong where the results go, such as a failed update. */
  showError(message: string): void {
    this.show(message, 'var(--dt-error)');
  }

  private async run(): Promise<void> {
    const { button, labels, emptyMessage, validColor } = this.options;
    const editor = this.editor;
    if (!editor || !isButtonInUse(button)) return;

    const sql = editor.getValue().trim();
    if (!sql) {
      if (emptyMessage === undefined) return;
      // Said where Validate reports everything else. The editor's own message
      // line stays hidden by the stylesheet, as it would repeat it.
      this.showError(emptyMessage);
      editor.setError(emptyMessage);
      return;
    }

    const running = new AbortController();
    this.running = running;
    setButtonInUse(button, false);
    button.textContent = labels.validating;
    editor.setError(null);

    /** What to say, and why the SQL cannot be used, if it cannot. */
    let said = '';
    let error: string | null = null;
    try {
      const result = await this.options.check(sql, running.signal);
      if (result.valid) said = this.options.describe(result);
      else error = result.error ?? this.options.failedMessage;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    }
    if (this.running !== running) return;

    this.stop();
    this.found = error === null;
    editor.setError(error);
    if (error === null) this.show(said, validColor);
    else this.showError(error);
    this.options.onChange();
  }

  /** End the check under way, if any, and put the button back in use. */
  private stop(): void {
    this.running?.abort();
    this.running = null;
    setButtonInUse(this.options.button, true);
    this.options.button.textContent = this.options.labels.validate;
  }

  /**
   * Show `message`. One that is there already goes for a frame and comes
   * back: a screen reader passes over a live region whose text does not
   * change.
   */
  private show(message: string, color: string): void {
    const { output } = this.options;
    const again = message !== '' && output.textContent === message;
    this.repeated = again ? message : null;
    output.style.color = color;
    output.textContent = again ? '' : message;
    if (!again) return;
    requestAnimationFrame(() => {
      if (this.repeated === message) output.textContent = message;
    });
  }
}
