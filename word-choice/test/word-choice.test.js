// ximera-word-choice conformance tests. Every row of
// specs/components/ximera-word-choice.md §10 Examples is a test here.

import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';

import { mountFixture, resetKernel, inspect } from '@ximera/core/conformance';
import { dispatch } from '@ximera/core/kernel';

async function loadWordChoice() {
  const url = new URL('../index.js', import.meta.url).href + `?c=${Math.random()}`;
  return import(url);
}

async function setup(html, options) {
  resetKernel();
  const mod = await loadWordChoice();
  const mounted = await mountFixture(html, options);
  return { ...mounted, mod };
}

const ohio = `
  <div class="problem-environment" id="problem-1" role="article">
    What is the capital of Ohio?
    <span class="word-choice" id="wc-1">
      <span class="choice" id="c-a">Cleveland</span>
      <span class="choice correct" id="c-b">Columbus</span>
      <span class="choice" id="c-c">Cincinnati</span>
    </span>
  </div>
`;

// Simulate a user selecting a choice by clicking the option element.
// Works even when the panel is hidden (programmatic click bypasses visibility).
function selectChoice(wcEl, choiceId) {
  const opt = wcEl.querySelector(`.ximera-word-option[data-choice-id="${choiceId}"]`);
  opt.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
}

function getWidget(wcEl) {
  return wcEl.querySelector('.ximera-word-select');
}

function isLocked(wcEl) {
  return getWidget(wcEl)?.getAttribute('aria-disabled') === 'true';
}

// ─── Spec §10 Examples ─────────────────────────────────────────────────────

test('spec example 1: bootstrap with empty pageState', async () => {
  await setup(ohio);
  const { model } = inspect();
  assert.equal(model['problem-1'].available, true);
  assert.equal(model['problem-1'].complete, false);
  assert.equal(model['wc-1'], undefined);

  const wc = document.getElementById('wc-1');
  const widget = getWidget(wc);
  assert.ok(widget, 'custom widget created');

  const opts = wc.querySelectorAll('.ximera-word-option');
  assert.equal(opts.length, 3);
  assert.equal(opts[0].textContent.trim(), 'Cleveland');

  const display = widget.querySelector('.ximera-word-select__display');
  assert.equal(display.textContent, '—');
});

test('the combobox has an accessible name and points at its listbox', async () => {
  await setup(ohio);
  const widget = getWidget(document.getElementById('wc-1'));
  assert.equal(widget.getAttribute('aria-label'), 'Choose an answer');
  const panel = widget.querySelector('[role="listbox"]');
  assert.equal(panel.id, 'wc-1-listbox');
  assert.equal(widget.getAttribute('aria-controls'), panel.id);
});

test('spec example 2: select incorrect option → attempted', async () => {
  const { agent } = await setup(ohio);
  selectChoice(document.getElementById('wc-1'), 'c-a');
  const { model } = inspect();
  assert.equal(model['wc-1'].chosen, 'c-a');
  assert.equal(model['wc-1'].checked, 'c-a');
  assert.equal(model['wc-1'].correct, false);
  assert.equal(model['wc-1'].complete, false);
  assert.equal(document.getElementById('wc-1').dataset.state, 'attempted');
  assert.equal(model['problem-1'].complete, false);
  assert.equal(isLocked(document.getElementById('wc-1')), false);
  assert.equal(agent.lastProgress, 0);
});

test('spec example 3: select correct option → complete + propagation', async () => {
  const { agent } = await setup(ohio);
  selectChoice(document.getElementById('wc-1'), 'c-b');
  const { model } = inspect();
  assert.equal(model['wc-1'].correct, true);
  assert.equal(model['wc-1'].complete, true);
  assert.equal(document.getElementById('wc-1').dataset.state, 'correct');
  assert.equal(isLocked(document.getElementById('wc-1')), true);
  assert.equal(model['problem-1'].complete, true);
  assert.equal(agent.lastProgress, 1);
});

test('spec example 4: change from incorrect to another incorrect keeps enabled', async () => {
  await setup(ohio);
  selectChoice(document.getElementById('wc-1'), 'c-a');
  selectChoice(document.getElementById('wc-1'), 'c-c');
  const { model } = inspect();
  assert.equal(model['wc-1'].chosen, 'c-c');
  assert.equal(model['wc-1'].correct, false);
  assert.equal(isLocked(document.getElementById('wc-1')), false);
});

test('spec example 5: persistence round-trip', async () => {
  const { agent: agent1 } = await setup(ohio);
  selectChoice(document.getElementById('wc-1'), 'c-b');
  const captured = JSON.parse(JSON.stringify(agent1.lastPageState));

  await setup(ohio, { initialPageState: captured });
  const { model } = inspect();
  assert.equal(model['wc-1'].correct, true);
  assert.equal(model['problem-1'].complete, true);
  assert.equal(document.getElementById('wc-1').dataset.state, 'correct');

  const wc = document.getElementById('wc-1');
  assert.equal(getWidget(wc).dataset.chosen, 'c-b');
  assert.equal(isLocked(wc), true);
});

test('spec example 6: RESET_WORK from completed → first-visit', async () => {
  const { agent } = await setup(ohio);
  selectChoice(document.getElementById('wc-1'), 'c-b');
  agent.progressCalls.length = 0;
  dispatch({ type: 'RESET_WORK' });
  const { model } = inspect();
  assert.equal(model['wc-1'], undefined);
  assert.equal(model['problem-1'].complete, false);
  assert.equal(agent.lastProgress, 0);

  const wc = document.getElementById('wc-1');
  assert.equal(isLocked(wc), false);
  assert.equal(getWidget(wc).dataset.chosen, '');
});

test('spec example 7: bootstrap directly with pre-completed state', async () => {
  await setup(ohio, {
    initialPageState: {
      'wc-1': { chosen: 'c-b', checked: 'c-b', correct: true, complete: true },
    },
  });
  const { model } = inspect();
  assert.equal(model['problem-1'].complete, true);

  const wc = document.getElementById('wc-1');
  assert.equal(getWidget(wc).dataset.chosen, 'c-b');
  assert.equal(isLocked(wc), true);
});

test('spec example 8: forward-tolerance — unknown persisted keys are preserved', async () => {
  await setup(ohio, {
    initialPageState: {
      'wc-1': {
        chosen: 'c-b', checked: 'c-b', correct: true, complete: true,
        futureKey: 42,
      },
    },
  });
  const { model } = inspect();
  assert.equal(model['wc-1'].futureKey, 42);
});

// ─── Restore-replay idempotence (CONTRACT §14.4) ───────────────────────────

test('restore-replay: render twice = render once', async () => {
  await setup(ohio);
  selectChoice(document.getElementById('wc-1'), 'c-b');
  const html1 = document.body.innerHTML;
  const { model } = inspect();
  dispatch({
    type: 'PAGE_STATE_RESTORED',
    pageState: JSON.parse(JSON.stringify(model)),
  });
  assert.equal(document.body.innerHTML, html1);
});

// ─── After-correct lockout ─────────────────────────────────────────────────

test('re-selecting after correct is a no-op (locked)', async () => {
  const { agent } = await setup(ohio);
  selectChoice(document.getElementById('wc-1'), 'c-b');
  const before = agent.pageStateCalls.length;
  // Click an option programmatically after locking — reducer must guard.
  const opt = document.querySelector('.ximera-word-option[data-choice-id="c-a"]');
  opt.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.equal(agent.pageStateCalls.length, before, 'no-op after correct');
});

// ─── Custom dropdown structure ─────────────────────────────────────────────

test('options preserve innerHTML of .choice spans (math-safe)', async () => {
  const html = `
    <div class="problem-environment" id="p-math" role="article">
      <span class="word-choice" id="wc-math">
        <span class="choice" id="m-a"><mjx-container>√2</mjx-container></span>
        <span class="choice correct" id="m-b"><mjx-container>√3</mjx-container></span>
      </span>
    </div>
  `;
  await setup(html);
  const opts = document.querySelectorAll('.ximera-word-option');
  assert.ok(opts[0].innerHTML.includes('mjx-container'), 'math HTML preserved in option');
  assert.ok(opts[1].innerHTML.includes('mjx-container'), 'math HTML preserved in option');
});

// ─── MathJax ordering ──────────────────────────────────────────────────────

// A stand-in for MathJax 4 that runs on cue. finishStartup() does what
// MathJax's first pass does to the math it collected when the pass began:
// it renders each \(…\) in the page's .choice spans, and leaves alone any
// copy made after that. Then startup.promise resolves. typesetPromise(els)
// renders whatever \(…\) is still inside `els`. `log` records the order
// and `typesetCalls` the elements each typesetPromise call was given.
// Like MathJax, it replaces the math's text node in place.
function stubMathJax() {
  const log = [];
  const typesetCalls = [];
  let resolveStartup;
  const typesetIn = (root) => {
    for (const node of [...root.childNodes]) {
      const tex = node.nodeType === 3 && node.textContent.match(/^\\\((.*)\\\)$/);
      if (!tex) {
        typesetIn(node);
        continue;
      }
      const out = document.createElement('mjx-container');
      out.textContent = tex[1];
      node.replaceWith(out);
    }
  };
  return {
    log,
    typesetCalls,
    startup: { promise: new Promise((resolve) => { resolveStartup = resolve; }) },
    async typesetPromise(els) {
      log.push('typesetPromise');
      typesetCalls.push(els);
      els.forEach(typesetIn);
    },
    finishStartup() {
      document.querySelectorAll('.choice').forEach(typesetIn);
      log.push('startup done');
      resolveStartup();
    },
  };
}

const mathChoices = `
  <div class="problem-environment" id="problem-m" role="article">
    <span class="word-choice" id="wc-m">
      <span class="choice" id="m-a">\\(x^2\\)</span>
      <span class="choice correct" id="m-b">\\(2x\\)</span>
    </span>
  </div>
`;

test('choices copied before MathJax has typeset the page are typeset after it has', async () => {
  const mj = stubMathJax();
  window.MathJax = mj;
  try {
    // A saved choice, so the display is filled at boot too.
    const { mod } = await setup(mathChoices, {
      initialPageState: { 'wc-m': { chosen: 'm-b', checked: 'm-b', correct: true, complete: true } },
    });
    const wc = document.getElementById('wc-m');
    const panel = wc.querySelector('.ximera-word-select__panel');
    const display = wc.querySelector('.ximera-word-select__display');
    const opts = [...panel.querySelectorAll('.ximera-word-option')];

    // The agent was ready before MathJax finished: the copies are raw TeX,
    // and nothing has been sent to MathJax yet.
    assert.equal(opts[0].innerHTML, '\\(x^2\\)');
    assert.equal(display.innerHTML, '\\(2x\\)');
    assert.deepEqual(mj.log, []);

    mj.finishStartup();
    await mod.mountReady();

    // Typeset once, after MathJax's own pass, on exactly the copies.
    // (Elements are compared with ok(), not deepEqual(): a failing
    // deepEqual would try to print the whole happy-dom window.)
    assert.deepEqual(mj.log, ['startup done', 'typesetPromise']);
    const [els] = mj.typesetCalls;
    assert.ok(els.length === 2 && els[0] === panel && els[1] === display,
      'typesetPromise was given the panel and the display');
    assert.equal(opts[0].innerHTML, '<mjx-container>x^2</mjx-container>');
    assert.equal(opts[1].innerHTML, '<mjx-container>2x</mjx-container>');
    assert.equal(display.innerHTML, '<mjx-container>2x</mjx-container>');
  } finally {
    delete window.MathJax;
  }
});

test('waits for the MathJax script to replace the page\'s MathJax config', async () => {
  // Until MathJax's script runs, window.MathJax is the page's config object.
  window.MathJax = { tex: { packages: { '[+]': ['html'] } } };
  try {
    const { mod } = await setup(mathChoices);
    const opt = document.querySelector('.ximera-word-option');
    assert.equal(opt.innerHTML, '\\(x^2\\)');

    const mj = stubMathJax();
    window.MathJax = mj;
    mj.finishStartup();
    await mod.mountReady();

    assert.deepEqual(mj.log, ['startup done', 'typesetPromise']);
    assert.equal(opt.innerHTML, '<mjx-container>x^2</mjx-container>');
  } finally {
    delete window.MathJax;
  }
});

test('a page without MathJax does not wait for it', async () => {
  const { mod } = await setup(ohio);
  const outcome = await Promise.race([
    mod.mountReady().then(() => 'settled'),
    new Promise((resolve) => setTimeout(() => resolve('still waiting'), 20)),
  ]);
  assert.equal(outcome, 'settled');
  assert.equal(document.querySelector('.ximera-word-option').innerHTML, 'Cleveland');
});

test('panel is hidden by default; clicking trigger opens it', async () => {
  await setup(ohio);
  const widget = document.querySelector('.ximera-word-select');
  const panel = widget.querySelector('.ximera-word-select__panel');
  assert.equal(panel.hidden, true);
  assert.equal(widget.getAttribute('aria-expanded'), 'false');

  widget.dispatchEvent(new window.MouseEvent('click', { bubbles: true }));
  assert.equal(panel.hidden, false);
  assert.equal(widget.getAttribute('aria-expanded'), 'true');
});

// ─── Screen-reader announcements (WCAG 4.1.3 Status Messages) ──────────────

const spoken = () => document.getElementById('ximera-status').textContent;

test('announce: selecting announces the result; opening and restoring do not', async () => {
  await setup(ohio);
  const wc = document.getElementById('wc-1');
  assert.equal(spoken(), '');
  getWidget(wc).click();             // open the panel — no selection yet
  assert.equal(spoken(), '');
  selectChoice(wc, 'c-a');
  assert.equal(spoken(), 'Incorrect, try again');
  selectChoice(wc, 'c-b');
  assert.equal(spoken(), 'Correct');

  const saved = JSON.parse(JSON.stringify(inspect().model));
  await setup(ohio, { initialPageState: saved });
  assert.equal(inspect().model['wc-1'].correct, true);
  assert.equal(spoken(), '');
});
