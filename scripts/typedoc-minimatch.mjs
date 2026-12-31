/**
 * typedoc-minimatch.mjs
 *
 * A typedoc plugin that lets typedoc 0.28 run on minimatch 11.
 *
 * typedoc asks for minimatch 10, every version of which has published
 * vulnerabilities, so package.json's `overrides` gives it 11. Version 11
 * made `Minimatch#matchOne` private, and typedoc calls it to decide which
 * folders to search for an entry point. This puts the method back for that
 * one use, through the public `match`, whose second argument asks the same
 * question: could something inside this folder match the pattern?
 *
 * Once typedoc takes minimatch 11 itself
 * (https://github.com/TypeStrong/typedoc/issues/3150), delete this file, its
 * entry in typedoc.json and the `typedoc` override in package.json.
 */

import { Minimatch } from 'minimatch';

export function load() {
  // typedoc calls this for each row of the pattern and asks whether any
  // matches. `match` tries them all, so the row is not needed.
  Minimatch.prototype.matchOne ??= function (pathParts, _row, partial) {
    return this.match(pathParts.join('/'), partial);
  };
}
