import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = f => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('the page preloads exactly the modules it starts with', () => {
  const seen = new Set();
  const walk = f => {
    if (seen.has(f)) return;
    seen.add(f);
    for (const [, next] of read(`js/${f}`).matchAll(/^(?:import|export)(?:[^;]*?from)? '\.\/([\w-]+\.js)'/gm)) walk(next);
  };
  walk('main.js');
  const listed = [...read('index.html').matchAll(/rel="modulepreload" href="js\/([\w-]+\.js)"/g)].map(m => m[1]);
  assert.deepEqual(listed.sort(), [...seen].sort());
});
