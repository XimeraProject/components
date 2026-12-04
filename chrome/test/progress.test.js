import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { Window } from 'happy-dom';
import { renderHeader } from '../postprocess.js';

// index.js hydrates the navbar bar as a side effect of being imported, so
// each case builds a fresh document and imports a fresh copy of the module.
let n = 0;
async function loadChrome(bodyHtml, published) {
  const w = new Window({ url: 'http://localhost/' });
  globalThis.window = w;
  globalThis.document = w.document;
  globalThis.MutationObserver = w.MutationObserver;
  w.document.body.innerHTML = renderHeader() + bodyHtml;
  if (published !== undefined) publish(published);
  await import(`../index.js?case=${++n}`);
  return w.document.getElementById('ximera-progress');
}

// What @ximera/core does after every render (core/boot.js).
function publish(value) {
  document.documentElement.setAttribute('data-ximera-progress', value);
}

// MutationObserver callbacks are delivered asynchronously.
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

function shown(bar) {
  return {
    hidden: bar.style.display === 'none',
    width: bar.querySelector('.ximera-progress-fill').style.width,
    text: bar.querySelector('.ximera-progress-value').textContent,
    now: bar.getAttribute('aria-valuenow'),
  };
}

const PROBLEM = '<div class="problem-environment problem" id="p-1"></div>';
const THEOREM = '<div class="theorem-like problem-environment theorem" id="t-1"></div>';

describe('navbar progress bar', () => {
  it('shows the progress ximera-core published', async () => {
    const bar = await loadChrome(PROBLEM, '0.5');
    assert.deepEqual(shown(bar), { hidden: false, width: '50%', text: '50%', now: '50' });
  });

  it('follows the published value as it changes', async () => {
    const bar = await loadChrome(PROBLEM, '0');
    assert.equal(shown(bar).text, '0%');
    publish('0.3333333333333333');
    await settle();
    assert.deepEqual(shown(bar), { hidden: false, width: '33%', text: '33%', now: '33' });
    publish('1');
    await settle();
    assert.deepEqual(shown(bar), { hidden: false, width: '100%', text: '100%', now: '100' });
  });

  it('does not re-derive progress from data-state', async () => {
    // The published value wins even if projected DOM state disagrees.
    const bar = await loadChrome(
      THEOREM + '<div class="problem-environment problem" id="p-1" data-state="available complete"></div>',
      '1');
    assert.equal(shown(bar).text, '100%');
  });

  it('hides the bar when core publishes an empty value', async () => {
    const bar = await loadChrome('<p>Just text.</p>', '');
    assert.equal(shown(bar).hidden, true);
  });

  it('keeps the 0% placeholder until core has booted, then updates', async () => {
    const bar = await loadChrome(PROBLEM);
    assert.deepEqual(shown(bar), { hidden: false, width: '', text: '0%', now: '0' });
    publish('1');
    await settle();
    assert.equal(shown(bar).text, '100%');
  });

  it('keeps a theorem-only page visible under the existing progress policy', async () => {
    const bar = await loadChrome(THEOREM);
    assert.equal(shown(bar).hidden, false);
    publish('0');
    await settle();
    assert.deepEqual(shown(bar), { hidden: false, width: '0%', text: '0%', now: '0' });
  });

  it('hides the bar at once on a page with no problem environments', async () => {
    const bar = await loadChrome('<p>Just text.</p>');
    assert.equal(shown(bar).hidden, true);
  });
});
