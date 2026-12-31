# Security policy

## Reporting a vulnerability

Please report a vulnerability in private, not in a public issue or pull request:
open the [Security tab](https://github.com/jeyabbalas/data-table/security) of
this repository and click **Report a vulnerability**. If the button is not
there, open an issue that asks for a private way to reach the maintainer, and
leave the details out of it.

Say which version you use, what someone can do with the problem, and how to see
it happen: a small page or a file that shows it is ideal. Please give the fix
time to reach a release before you publish the details.

## Supported versions

Fixes go into the latest release on npm. Older versions do not get them.

## What counts

The library runs in the browser of the person using the table, on data that
stays there. Something that breaks that is a vulnerability, for example:

- data, a file or a filter preset someone else wrote that runs script or SQL in
  the user's browser, or sends data out of it, with the library's default
  options;
- text from a data source, an annotation or a column tooltip that is rendered
  as HTML.

Some things run code by design, and are safe only with input you trust:

- raw SQL filters, derived columns' expressions and `bridge.query()`;
- presets imported with `allowRawSQL: true`
  ([Presets from other people](./docs/guides/filter-presets.md#presets-from-other-people));
- saved sessions and snapshots, which hold such SQL
  ([Snapshots from elsewhere](./docs/guides/session-persistence.md#snapshots-from-elsewhere)).
