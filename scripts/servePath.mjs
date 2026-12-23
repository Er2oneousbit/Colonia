/**
 * servePath.mjs - where a dev-server request may read from.
 * ----------------------------------------------------------------------------
 * Kept apart from serve.mjs so the tests can call it without starting a
 * server. A request maps to a file only when the result is inside the project
 * folder (compared with a path separator, so a sibling folder that merely
 * starts with the same name is outside) and no part of the path starts with a
 * dot (.git, .claude, .env and friends are never served).
 * ----------------------------------------------------------------------------
 */

import path from 'node:path';

/**
 * @param {string} root     absolute project folder
 * @param {string} urlPath  decoded URL path, e.g. "/dist/colonia.html"
 * @returns {string|null}   the absolute file path, or null when it is not allowed
 */
export function resolveRequest(root, urlPath) {
  if (urlPath.includes('\0')) return null;
  const file = path.normalize(path.join(root, urlPath));
  const rel = path.relative(root, file);
  if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
  if (rel.split(path.sep).some((part) => part.startsWith('.'))) return null;
  return file;
}
