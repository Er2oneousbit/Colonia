/**
 * nodeVersion.test.mjs - the launch scripts ask for the Node version that
 * package.json says the project needs (they once said 18 while `npm test`
 * needs 22).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const need = Number(/>=\s*(\d+)/.exec(JSON.parse(read('package.json')).engines.node)[1]);

test('run.sh refuses a Node older than package.json asks for', () => {
  const m = /major < (\d+)/.exec(read('scripts/run.sh'));
  assert.equal(Number(m[1]), need);
});

test('run.ps1 refuses a Node older than package.json asks for', () => {
  const m = /Split\('\.'\)\[0\]\) -lt (\d+)\)/.exec(read('scripts/run.ps1'));
  assert.equal(Number(m[1]), need);
});

test('no launch script or message still names another Node version', () => {
  for (const f of ['scripts/run.sh', 'scripts/run.ps1']) {
    const text = read(f);
    for (const m of text.matchAll(/Node(?:\.js)? (\d+)\+?/g)) assert.equal(Number(m[1]), need, `${f}: ${m[0]}`);
  }
});
