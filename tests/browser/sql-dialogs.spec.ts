/**
 * The dialogs with a SQL editor, used from the keyboard: the SQL filter, New
 * Derived Column, and the edit panel of a derived column. And Copy in the
 * export dialog, which waits for DuckDB as Validate does.
 *
 * A browser takes focus off a button that is disabled while it has it, and
 * with focus went `Escape` and the focus trap, which hear only keys pressed
 * inside the dialog. jsdom leaves focus where it is.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { settle } from './helpers/demo';
import { frames } from './helpers/inspector';
import { HOST_ID, type TestWindow, mountTable } from './helpers/table';

type HeldWindow = TestWindow & { __release: () => void };

/**
 * From now on, each check waits until {@link release} before it is sent, and
 * so does adding or changing a derived column, which then fails.
 */
async function holdChecks(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as HeldWindow;
    const { actions } = w.__dt;
    const held: (() => void)[] = [];
    w.__release = () => held.splice(0).forEach((go) => go());
    const hold = <A extends unknown[], R>(call: (...args: A) => Promise<R>) => {
      const sent = call.bind(actions);
      return async (...args: A): Promise<R> => {
        await new Promise<void>((resolve) => held.push(resolve));
        return sent(...args);
      };
    };
    actions.validateExpression = hold(actions.validateExpression);
    actions.validateSQLFilter = hold(actions.validateSQLFilter);
    const refuse = () => Promise.resolve({ success: false as const, error: 'refused' });
    actions.addDerivedColumn = hold(refuse);
    actions.updateDerivedColumn = hold(refuse);
  });
}

const release = (page: Page) => page.evaluate(() => (window as unknown as HeldWindow).__release());

interface Dialog {
  name: string;
  /** What opens it, pressed with Enter. */
  opener: string;
  /** The dialog while it is open. */
  root: string;
  validate: string;
  output: string;
  submit: string;
}

const DIALOGS: Dialog[] = [
  {
    name: 'SQL filter',
    opener: '.dt-filter-expression-btn',
    root: '.dt-sql-filter-modal-backdrop--open',
    validate: '.dt-sql-filter-modal-validate',
    output: '.dt-sql-filter-modal-preview',
    submit: '.dt-sql-filter-modal-apply',
  },
  {
    name: 'New Derived Column',
    opener: '.dt-add-column-btn',
    root: '.dt-derived-modal-backdrop--open',
    validate: '.dt-derived-modal-validate',
    output: '.dt-derived-modal-type-preview',
    submit: '.dt-derived-modal-create',
  },
  {
    name: 'edit panel',
    opener: '.dt-col-header[data-column="twice"] .dt-derived-icon-btn',
    root: '.dt-derived-edit-panel',
    validate: '.dt-derived-edit-validate',
    output: '.dt-derived-edit-type-preview',
    submit: '.dt-derived-edit-update',
  },
];

/** Mount a table with a derived column `twice`, and open the dialog with Enter. */
async function open(page: Page, { opener, root, name }: Dialog): Promise<Locator> {
  await mountTable(page, { columns: 6, rows: 50 });
  await page.evaluate(() =>
    (window as unknown as TestWindow).__dt.actions.addDerivedColumn({
      kind: 'expression',
      name: 'twice',
      expression: 'c0 * 2',
    }),
  );
  await settle(page);
  await holdChecks(page);
  await page.locator(`#${HOST_ID} ${opener}`).focus();
  await page.keyboard.press('Enter');
  const dialog = page.locator(root);
  await expect(dialog).toBeVisible();
  await expect(dialog.locator(':focus')).toHaveCount(1);
  if (name === 'New Derived Column') await page.keyboard.type('fresh');
  return dialog;
}

/** Put `sql` in the editor, and go on to Validate with Tab. */
async function writeAndTab(page: Page, dialog: Locator, sql: string): Promise<void> {
  await dialog.locator('.cm-content').focus();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(sql);
  // The completion list would take the next key.
  await page.keyboard.press('Space');
  await expect(page.locator('.cm-tooltip-autocomplete')).toHaveCount(0);
  await page.keyboard.press('Tab');
}

for (const dialog of DIALOGS) {
  test(`${dialog.name}: Validate keeps focus, and Escape closes the dialog`, async ({ page }) => {
    const root = await open(page, dialog);
    const validate = root.locator(dialog.validate);
    const output = root.getByRole('status');
    for (const [sql, says] of [
      ['c0 > 10', /rows match|boolean/],
      ['c0 >', /syntax error/],
    ] as const) {
      await writeAndTab(page, root, sql);
      await expect(validate).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(validate).toHaveText('Validating…');
      await expect(validate).toBeDisabled();
      await expect(validate).toHaveCSS('opacity', '0.5');
      await frames(page);
      await expect(validate).toBeFocused();

      await release(page);
      await expect(output).toHaveText(says);
      await expect(validate).toHaveText('Validate');
      await expect(validate).toBeEnabled();
      await frames(page);
      await expect(validate).toBeFocused();
    }

    // And while one runs.
    await page.keyboard.press('Enter');
    await expect(validate).toHaveText('Validating…');
    await frames(page);
    await page.keyboard.press('Escape');
    await expect(root).toBeHidden();
    await expect(page.locator(`#${HOST_ID} ${dialog.opener}`)).toBeFocused();
    await release(page);
  });

  test(`${dialog.name}: a key typed while Validate runs leaves it usable`, async ({ page }) => {
    const root = await open(page, dialog);
    const validate = root.locator(dialog.validate);
    await writeAndTab(page, root, 'c0 > 10');
    await page.keyboard.press('Enter');
    await expect(validate).toBeDisabled();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.type('+ 1 ');
    await expect(validate).toHaveText('Validate');
    await expect(validate).toBeEnabled();
    await release(page);

    await page.keyboard.press('Tab');
    await expect(validate).toBeFocused();
    await page.keyboard.press('Enter');
    await release(page);
    await expect(root.locator(dialog.output)).toHaveText(/rows match|boolean/);
    await expect(root.locator(dialog.submit)).toBeEnabled();
  });
}

for (const dialog of DIALOGS.filter((d) => d.name !== 'SQL filter')) {
  test(`${dialog.name}: a press that fails keeps focus, and can be tried again`, async ({
    page,
  }) => {
    const root = await open(page, dialog);
    const submit = root.locator(dialog.submit);
    await writeAndTab(page, root, 'c0 > 10');
    await page.keyboard.press('Enter');
    await release(page);
    await expect(submit).toBeEnabled();

    await submit.focus();
    await page.keyboard.press('Enter');
    await expect(submit).toBeDisabled();
    await frames(page);
    await expect(submit).toBeFocused();
    await release(page);
    await expect(root.getByText('refused')).toBeVisible();
    await expect(submit).toBeEnabled();
    await frames(page);
    await expect(submit).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(root).toBeHidden();
  });
}

test('the filter and the column are made with the keyboard alone', async ({ page }) => {
  await mountTable(page, { columns: 6, rows: 50 });
  const make = async ({ opener, root, validate, output, submit, name }: Dialog, sql: string) => {
    await page.locator(`#${HOST_ID} ${opener}`).focus();
    await page.keyboard.press('Enter');
    const dialog = page.locator(root);
    await expect(dialog.locator(':focus')).toHaveCount(1);
    if (name === 'New Derived Column') await page.keyboard.type('twice');
    await writeAndTab(page, dialog, sql);
    await expect(dialog.locator(validate)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog.locator(output)).toHaveText(/rows match|DOUBLE/);
    for (let i = 0; i < 4; i++) {
      if (await dialog.locator(submit).evaluate((el) => el === document.activeElement)) break;
      await page.keyboard.press('Tab');
    }
    await expect(dialog.locator(submit)).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog).toBeHidden();
    await settle(page);
  };
  const [filter, create, edit] = DIALOGS as [Dialog, Dialog, Dialog];
  await make(create, 'c0 * 2');
  await make(edit, 'c0 * 3');
  await make(filter, 'twice > 30');
  const made = await page.evaluate(() => {
    const { state } = (window as unknown as TestWindow).__dt;
    return { columns: state.derivedColumns.get(), filters: state.filters.get() };
  });
  expect(made.columns).toMatchObject([{ name: 'twice', expression: 'c0 * 3' }]);
  expect(made.filters).toMatchObject([{ type: 'raw-sql', sql: 'twice > 30' }]);
});

test('Copy in the export dialog keeps focus, and Escape closes the dialog', async ({ page }) => {
  await mountTable(page, { columns: 4, rows: 40 });
  await page.evaluate(() => {
    const w = window as unknown as HeldWindow;
    // The rows are read when they are let go; what the clipboard takes is not at stake.
    const read = w.__dt.bridge.query.bind(w.__dt.bridge) as (...args: unknown[]) => unknown;
    const held: (() => void)[] = [];
    w.__release = () => held.splice(0).forEach((go) => go());
    w.__dt.openExportDialog();
    w.__dt.bridge.query = (async (...args: unknown[]) => {
      await new Promise<void>((resolve) => held.push(resolve));
      return read(...args);
    }) as typeof w.__dt.bridge.query;
  });
  const dialog = page.locator('.dt-export-dialog');
  const copy = dialog.locator('.dt-export-copy-btn');
  await copy.focus();
  await page.keyboard.press('Enter');
  await expect(copy).toBeDisabled();
  await expect(copy).toHaveCSS('opacity', '0.5');
  await frames(page);
  await expect(copy).toBeFocused();
  await release(page);
  await expect(copy).toBeEnabled();
  await frames(page);
  await expect(copy).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(copy).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('the completion list writes a name as DuckDB reads it, and nothing after a number', async ({
  page,
}) => {
  await mountTable(page, { columns: 2, rows: 5 });
  await page.evaluate(async () => {
    const csv = ['Order Total,order,2024,größe', '100,1,7,180', '50,2,8,170', '80,1,8,190'];
    const file = new File([csv.join('\n')], 'names.csv', { type: 'text/csv' });
    await (window as unknown as TestWindow).__dt.loadData(file);
  });
  await settle(page);
  await page.locator(`#${HOST_ID} .dt-filter-expression-btn`).focus();
  await page.keyboard.press('Enter');
  const dialog = page.locator('.dt-sql-filter-modal-backdrop--open');
  const text = dialog.locator('.cm-content');
  await expect(dialog.locator(':focus')).toHaveCount(1);
  await text.focus();

  const list = page.locator('.cm-tooltip-autocomplete');
  const pick = async (typed: string, label: string) => {
    await page.keyboard.type(typed);
    await expect(list.locator('[aria-selected]')).toHaveText(new RegExp(`^${label}`));
    // The list takes no key for its first 75 ms, as that is meant for the text.
    await page.waitForTimeout(200);
    await page.keyboard.press('Enter');
    await expect(list).toHaveCount(0);
  };
  await pick('Ord', 'Order Total');
  await page.keyboard.type(' > 64');
  // Time for a list to open, which would take the next Enter.
  await page.waitForTimeout(300);
  await expect(list).toHaveCount(0);
  await page.keyboard.press('Enter');
  await pick('AND "20', '2024');
  await page.keyboard.type(' = 8 AND ');
  await pick('grö', 'größe');
  await page.keyboard.type(' > 180 ');
  await expect(text).toHaveText('"Order Total" > 64AND "2024" = 8 AND größe > 180 ');

  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
  await expect(dialog.getByRole('status')).toHaveText('1 rows match');
});
