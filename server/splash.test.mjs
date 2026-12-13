import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const block = (file) => {
  const text = fs.readFileSync(path.join(root, file), 'utf8');
  const start = text.indexOf('<!-- splash:start');
  const end = text.indexOf('<!-- splash:end -->');
  assert.ok(start >= 0 && end > start, `${file} has no splash block`);
  return text.slice(start, end);
};

test('the app window splash and the page splash are the same', () => {
  assert.equal(block('electron/splash.html'), block('index.html'));
});
