import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';

import { mountFixture, resetKernel, inspect, createMockAgent } from '../conformance.js';
import { register, registerReducer, registerRender, dispatch, boot } from '../kernel.js';

test('boot dispatches AGENT_READY_OFFLINE on empty pageState', async () => {
  resetKernel();
  await mountFixture(`<div class="problem-environment" id="p-1"></div>`);
  const { model } = inspect();
  assert.equal(model['p-1'].available, true);
});

test('boot dispatches PAGE_STATE_RESTORED when pageState is non-empty', async () => {
  resetKernel();
  await mountFixture(
    `<div class="problem-environment" id="p-1"></div>`,
    { initialPageState: { 'p-1': { available: true, complete: true, experienced: true } } }
  );
  const { model } = inspect();
  assert.equal(model['p-1'].complete, true);
});

test('boot mounts reset control into #ximera-page-controls', async () => {
  resetKernel();
  await mountFixture(`<div class="problem-environment" id="p-1"></div>`);
  const controls = document.getElementById('ximera-page-controls');
  assert.ok(controls, 'ximera-page-controls container created');
  const btn = controls.querySelector('.ximera-reset-btn');
  assert.ok(btn, 'reset button created');
  assert.equal(btn.getAttribute('aria-label'), 'reset work on this page');
});

test('boot reuses an existing #ximera-page-controls container', async () => {
  resetKernel();
  await mountFixture(
    `<div id="ximera-page-controls"></div>
     <div class="problem-environment" id="p-1"></div>`
  );
  const controls = document.querySelectorAll('#ximera-page-controls');
  assert.equal(controls.length, 1);
});

// ─── Status live region ────────────────────────────────────────────────────

test('boot creates the empty status live region before components mount', async () => {
  resetKernel();
  let regionAtMount = null;
  register('.a', () => { regionAtMount = document.getElementById('ximera-status'); },
    { answerable: true });
  await mountFixture(
    `<div class="problem-environment" id="p-1"><span class="a" id="a-1"></span></div>`,
    { initialPageState: {
      'p-1': { available: true, complete: true, experienced: true },
      'a-1': { checked: '17', correct: true, complete: true },
    } }
  );
  const regions = document.querySelectorAll('[role="status"]');
  assert.equal(regions.length, 1);
  assert.equal(regions[0], regionAtMount);
  assert.equal(regions[0].getAttribute('aria-live'), 'polite');
  // Restoring a checked answer is not an event — nothing is announced.
  assert.equal(regions[0].textContent, '');
});

test('reset button click dispatches RESET_WORK after confirmation', async () => {
  resetKernel();
  const { agent } = await mountFixture(
    `<div class="problem-environment" id="p-1"></div>`,
    { initialPageState: { 'p-1': { available: true, complete: true, experienced: true } } }
  );
  const btn = document.querySelector('.ximera-reset-btn');
  agent.progressCalls.length = 0;
  btn.click();
  const { model } = inspect();
  assert.equal(model['p-1'].complete, false);
  assert.equal(agent.lastProgress, 0);
});

test('reset round-trip: reset → cleared state persisted → first-visit equivalence', async () => {
  resetKernel();
  register('.a', () => {}, { answerable: true });
  registerReducer('test-a:COMPLETE', (m, msg) => ({
    ...m, [msg.id]: { ...m[msg.id], complete: true },
  }));

  const html = `
    <div class="problem-environment" id="p-1">
      <span class="a" id="a-1"></span>
    </div>`;
  const ctx = await mountFixture(html);
  dispatch({ type: 'test-a:COMPLETE', id: 'a-1' });
  const { model: completedModel } = inspect();
  assert.equal(completedModel['p-1'].complete, true);
  assert.equal(ctx.agent.lastProgress, 1);

  // Now reset. Progress goes to 0.
  ctx.agent.progressCalls.length = 0;
  dispatch({ type: 'RESET_WORK' });
  const { model: resetModel } = inspect();
  assert.equal(resetModel['p-1'].complete, false);
  assert.equal(resetModel['a-1'], undefined);        // cleared
  assert.equal(ctx.agent.lastProgress, 0);
  assert.deepEqual(ctx.agent.lastPageState, resetModel); // persisted

  // Fresh mount from a hypothetical first visit.
  const ctx2 = await mountFixture(html);
  const { model: freshModel } = inspect();

  // Reset then compare to fresh: models must match structurally.
  // (Note: mountFixture already reset kernel state.)
  assert.deepEqual(resetModel, freshModel);
  void ctx2;
});

test('boot throws when called twice on the same kernel state', async () => {
  resetKernel();
  document.body.innerHTML = '';
  const agent = createMockAgent();
  await boot(agent, { mountResetControl: false });
  await assert.rejects(
    () => boot(agent, { mountResetControl: false }),
    /boot\(\) called twice/
  );
});

test('pagestate-changed re-enters via PAGE_STATE_RESTORED', async () => {
  resetKernel();
  const { agent } = await mountFixture(
    `<div class="problem-environment" id="p-1"></div>`
  );
  agent.triggerPageStateChanged({
    'p-1': { available: true, complete: true, experienced: true },
  });
  const { model } = inspect();
  assert.equal(model['p-1'].complete, true);
});

// Real @modulus-learning/agent synchronously emits 'pagestate-changed' on
// every setPageState. Without the echo-suppression guard, dispatch →
// setPageState → emit → dispatch loops until the stack overflows. This
// test uses the mock's echoOnSetPageState mode to reproduce that path.
test('setPageState echo does not re-enter dispatch (no infinite loop)', async () => {
  resetKernel();
  registerReducer('test:BUMP', (m, msg) => ({
    ...m,
    [msg.id]: { ...(m[msg.id] ?? {}), n: (m[msg.id]?.n ?? 0) + 1 },
  }));
  const { agent } = await mountFixture(
    `<div class="problem-environment" id="p-1"></div>`,
    { echoOnSetPageState: true }
  );
  const callsBefore = agent.pageStateCalls.length;
  dispatch({ type: 'test:BUMP', id: 'p-1' });
  const { model } = inspect();
  assert.equal(model['p-1'].n, 1);
  // Exactly one setPageState per dispatch — the echo must not trigger another.
  assert.equal(agent.pageStateCalls.length, callsBefore + 1);
});

// A mount that throws must not abort boot. The real agent swallows
// exceptions thrown by its ready listener, so without a guard around each
// mount one broken component silently skips every later mount, the first
// render and the initial persist — and every problem with answerables
// stays hidden (data-blocking stamped, data-state never set).
//
// This test calls boot() directly rather than through mountFixture, which
// deliberately rethrows mount errors (see the next test).
test('a throwing mount is logged and the rest of boot still runs', { timeout: 5000 }, async () => {
  resetKernel();
  const mounted = [];
  register('.widget', (el) => {
    if (el.id === 'w-1') throw new Error('widget bug');
    mounted.push(el.id);
  });
  register('.a', (el) => mounted.push(el.id), { answerable: true });
  document.body.innerHTML = `
    <div class="widget" id="w-1"></div>
    <div class="widget" id="w-2"></div>
    <div class="problem-environment" id="p-1">
      <span class="a" id="a-1"></span>
    </div>`;

  const logged = [];
  const originalError = console.error;
  console.error = (...args) => logged.push(args);
  const agent = createMockAgent();
  try {
    await boot(agent, { mountResetControl: false });
  } finally {
    console.error = originalError;
  }

  // Reported once, naming the selector and the element, with the error.
  assert.equal(logged.length, 1);
  assert.match(logged[0][0], /mount for selector "\.widget" threw on #w-1/);
  assert.equal(logged[0][1].message, 'widget bug');

  // The next element of the same selector and the next selector still mount.
  assert.deepEqual(mounted, ['w-2', 'a-1']);

  // The first render ran: the problem is available, not left hidden behind
  // data-blocking with no data-state.
  const problem = document.getElementById('p-1');
  assert.equal(problem.hasAttribute('data-blocking'), true);
  assert.equal(inspect().model['p-1'].available, true);
  assert.equal(problem.dataset.state, 'available experienced');

  // The initial persist ran.
  assert.equal(agent.pageStateCalls.length, 1);
  assert.deepEqual(agent.progressCalls, [0]);

  // boot() resolved and went on to install the pagestate-changed listener.
  agent.triggerPageStateChanged({
    'p-1': { available: true, complete: true, experienced: true },
  });
  assert.equal(inspect().model['p-1'].complete, true);
  assert.equal(problem.dataset.state, 'available complete experienced');
});

// Surviving a bad mount is for production pages. Under test a throwing
// mount should still fail loudly, so mountFixture rethrows it once boot
// has finished.
test('mountFixture rejects with the error a mount threw', { timeout: 5000 }, async () => {
  resetKernel();
  register('.widget', () => { throw new Error('widget bug'); });

  const originalError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(
      () => mountFixture(`<div class="widget" id="w-1"></div>`),
      /widget bug/
    );
  } finally {
    console.error = originalError;
  }

  // The failure does not leak into the next fixture.
  resetKernel();
  await mountFixture(`<div class="problem-environment" id="p-1"></div>`);
  assert.equal(inspect().model['p-1'].available, true);
});

test('a throwing renderer is logged and boot and dispatch still render the rest and persist', { timeout: 5000 }, async () => {
  resetKernel();
  register('.b', () => {}, { answerable: true });
  register('.a', () => {}, { answerable: true });
  // .b's renderer is broken. It is registered first, so it runs first in
  // every render pass.
  registerRender('.b', () => { throw new Error('b bug'); });
  registerRender('.a', (el, entry) => { el.dataset.state = entry.complete ? 'correct' : 'fresh'; });
  registerReducer('test:COMPLETE', (m, msg) => ({
    ...m, [msg.id]: { ...m[msg.id], complete: true },
  }));

  const logged = [];
  const originalError = console.error;
  console.error = (...args) => logged.push(args);
  try {
    const { agent } = await mountFixture(`
      <div class="problem-environment" id="p-1"><span class="b" id="b-1"></span></div>
      <div class="problem-environment" id="p-2"><span class="a" id="a-1"></span></div>`,
      { mountResetControl: false, allowRenderErrors: true });

    // Boot finished: the first render logged .b's failure and still drew
    // .a, and the initial state was persisted.
    assert.equal(logged.length, 1);
    assert.match(logged[0][0], /render for selector "\.b" threw on #b-1/);
    assert.equal(logged[0][1].message, 'b bug');
    assert.equal(document.getElementById('a-1').dataset.state, 'fresh');
    assert.equal(agent.pageStateCalls.length, 1);

    dispatch({ type: 'test:COMPLETE', id: 'a-1' });
    assert.equal(document.getElementById('a-1').dataset.state, 'correct');

    // Completing b-1 re-renders it, and it throws again. The change still
    // propagates, renders and is saved.
    dispatch({ type: 'test:COMPLETE', id: 'b-1' });
    assert.equal(logged.length, 2);
    assert.equal(document.getElementById('p-1').dataset.state, 'available complete experienced');
    assert.deepEqual(agent.lastPageState, inspect().model);
    assert.equal(agent.lastProgress, 1);

    // A reset re-renders every entry it clears, b-1 first. a-1 still goes
    // back to its fresh state and the reset is saved.
    dispatch({ type: 'RESET_WORK' });
    assert.equal(logged.length, 3);
    assert.equal(document.getElementById('a-1').dataset.state, 'fresh');
    assert.deepEqual(agent.lastPageState, inspect().model);
    assert.equal(agent.lastProgress, 0);
  } finally {
    console.error = originalError;
  }
});

test('mountFixture fails on renderer errors at boot and during dispatch', async () => {
  resetKernel();
  register('.a', () => {}, { answerable: true });
  registerRender('.a', () => { throw new Error('initial renderer bug'); });
  const originalError = console.error;
  console.error = () => {};
  try {
    await assert.rejects(
      mountFixture('<div class="problem-environment" id="p"><span class="a" id="a"></span></div>'),
      /initial renderer bug/
    );
    resetKernel();
    register('.a', () => {}, { answerable: true });
    registerReducer('test:COMPLETE', (m, msg) => ({
      ...m, [msg.id]: { ...m[msg.id], complete: true },
    }));
    registerRender('.a', (el, entry) => {
      if (entry.complete) throw new Error('later renderer bug');
    });
    await mountFixture('<div class="problem-environment" id="p"><span class="a" id="a"></span></div>');
    assert.throws(() => dispatch({ type: 'test:COMPLETE', id: 'a' }), /later renderer bug/);
  } finally {
    console.error = originalError;
    resetKernel();
  }
});

test('published progress follows the unchanged grade calculation on boot, update and reset', async () => {
  resetKernel();
  register('.a', () => {}, { answerable: true });
  registerReducer('test-a:COMPLETE', (m, msg) => ({
    ...m, [msg.id]: { ...m[msg.id], complete: true },
  }));
  const { agent } = await mountFixture(
    '<div class="theorem-like problem-environment theorem" id="t-1"></div>' +
    '<div class="problem-environment" id="p-1"><span class="a" id="a-1"></span></div>'
  );
  assert.equal(agent.lastProgress, 0);
  assert.equal(document.documentElement.dataset.ximeraProgress, '0');
  dispatch({ type: 'test-a:COMPLETE', id: 'a-1' });
  // Theorem exclusion is deliberately not implemented by this refactor.
  assert.equal(agent.lastProgress, 0.5);
  assert.equal(document.documentElement.dataset.ximeraProgress, '0.5');
  dispatch({ type: 'RESET_WORK' });
  assert.equal(agent.lastProgress, 0);
  assert.equal(document.documentElement.dataset.ximeraProgress, '0');
});

test('published progress distinguishes no environments from a theorem-only page without changing grades', async () => {
  resetKernel();
  let { agent } = await mountFixture('<p>Just text.</p>');
  assert.equal(agent.lastProgress, 1);
  assert.equal(document.documentElement.dataset.ximeraProgress, '');
  ({ agent } = await mountFixture('<div class="theorem-like problem-environment theorem" id="t-1"></div>'));
  assert.equal(agent.lastProgress, 0);
  assert.equal(document.documentElement.dataset.ximeraProgress, '0');
});
