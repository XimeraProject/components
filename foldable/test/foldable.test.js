// ximera-foldable: the toggle button its mount puts before each .foldable.

import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';

import { mountFixture, resetKernel } from '@ximera/core/conformance';

async function setup(html, options) {
  resetKernel();
  const url = new URL('../index.js', import.meta.url).href + `?c=${Math.random()}`;
  await import(url);
  return mountFixture(html, options);
}

test('the toggle button has an accessible name', async () => {
  await setup('<div id="foldable1" class="foldable">Aside text.</div>');
  const button = document.querySelector('.foldable-toggle');
  assert.equal(button.getAttribute('aria-label'), 'Show or hide section');
  assert.equal(button.getAttribute('aria-controls'), 'foldable1');
  assert.equal(button.getAttribute('aria-expanded'), 'true');

  button.click();
  assert.equal(button.getAttribute('aria-expanded'), 'false');
  assert.equal(button.getAttribute('aria-label'), 'Show or hide section');
});
