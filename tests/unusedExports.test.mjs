/**
 * unusedExports.test.mjs - no export that nothing uses (node:test)
 * ----------------------------------------------------------------------------
 * A builder that a redesign leaves behind still reads as live code, so the
 * next reader studies it for nothing. This lists every name exported from
 * src/ that appears in no other file (src, tests, scripts, the dev pages) and nowhere else
 * in its own. An export its own file uses is fine.
 *
 * It matches words, not imports, so it can miss a dead name that something
 * else shares; it never blames a live one.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const ROOT = new URL('../', import.meta.url);
const WORD = /[\w$]+/g;

/** Every script or page under `dir`, as { path, text }, comments out (a mention is not a use). */
function scripts(dir) {
  return readdirSync(new URL(dir, ROOT), { recursive: true })
    .map((f) => `${dir}${String(f).replaceAll('\\', '/')}`)
    .filter((f) => /\.(m?js|html)$/.test(f))
    .map((path) => ({
      path,
      text: readFileSync(new URL(path, ROOT), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, ''),
    }));
}

test('every export in src is used somewhere', () => {
  const files = ['src/', 'tests/', 'scripts/'].flatMap(scripts);
  const uses = new Map();
  for (const { text } of files) for (const w of text.match(WORD) || []) uses.set(w, (uses.get(w) || 0) + 1);
  const dead = [];
  for (const { path, text } of files.filter((f) => f.path.startsWith('src/'))) {
    for (const [, name] of text.matchAll(/^export\s+(?:async\s+)?(?:function\*?|const|let|class)\s+([\w$]+)/gm)) {
      if (uses.get(name) === 1) dead.push(`${path}: ${name}`);
    }
  }
  assert.deepEqual(dead, []);
});
