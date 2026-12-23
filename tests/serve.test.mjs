/**
 * serve.test.mjs - the dev server's path rules (scripts/servePath.mjs) and
 * that one bad request cannot stop it (scripts/serve.mjs).
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { resolveRequest } from '../scripts/servePath.mjs';

const root = path.resolve('/srv/Colonia');

test('a request inside the project resolves, anything else does not', () => {
  assert.equal(resolveRequest(root, '/dist/colonia.html'), path.join(root, 'dist', 'colonia.html'));
  assert.equal(path.resolve(resolveRequest(root, '/')), root);
  assert.equal(resolveRequest(root, '/../etc/passwd'), null);
  assert.equal(resolveRequest(root, '/a/../../x'), null);
});

test('a sibling folder that starts with the same name is outside', () => {
  assert.equal(resolveRequest(root, '/../Colonia-other/secret.txt'), null);
});

test('dot-folders and dot-files are never served', () => {
  assert.equal(resolveRequest(root, '/.git/config'), null);
  assert.equal(resolveRequest(root, '/src/.env'), null);
  assert.equal(resolveRequest(root, '/.claude/settings.json'), null);
  assert.equal(resolveRequest(root, '/a\0b'), null);
});

test('the server survives a folder named index.html and a bad URL', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'colonia-serve-'));
  const sub = path.join(dir, 'scripts');
  fs.mkdirSync(sub);
  for (const f of ['serve.mjs', 'servePath.mjs']) fs.copyFileSync(fileURLToPath(new URL(`../scripts/${f}`, import.meta.url)), path.join(sub, f));
  fs.mkdirSync(path.join(dir, 'd', 'index.html'), { recursive: true });
  const port = 18700 + Math.floor(Math.random() * 200);
  const child = spawn(process.execPath, [path.join(sub, 'serve.mjs'), '--port', String(port)], { stdio: 'ignore' });
  try {
    let up = false;
    for (let i = 0; i < 50 && !up; i++) {
      try { await fetch(`http://127.0.0.1:${port}/`); up = true; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    assert.ok(up, 'the server started');
    assert.equal((await fetch(`http://127.0.0.1:${port}/d/`)).status, 404);
    assert.equal((await fetch(`http://127.0.0.1:${port}/%zz`)).status, 400);
    assert.equal((await fetch(`http://127.0.0.1:${port}/.git/config`)).status, 403);
    assert.equal(child.exitCode, null, 'the server is still running');
  } finally {
    child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
