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

// A renderer that throws must not take the page down either. boot() runs
// the first render before its initial persist and before it resolves, and
// dispatch() renders before it persists, so without a guard around each
// renderer one broken component stops every later renderer in the pass
// and skips setPageState / setProgress: boot() never settles, and a
// learner's change (or a reset) is drawn half-way and not saved.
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
      { mountResetControl: false });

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
