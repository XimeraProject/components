// Tests for the conformance kit itself. runConformance registers its
// checks through the `test` function it is handed, so collecting them
// lets each check run against a toy component with a known bug and be
// asserted to fail.

import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';

import { runConformance, resetKernel } from '../conformance.js';
import { register, registerReducer } from '../kernel.js';

// check name (without the "<name>: " prefix) → the check's function.
function conformanceChecks(spec) {
  const checks = new Map();
  runConformance((name, fn) => checks.set(name.slice(spec.name.length + 2), fn), spec);
  return checks;
}

// A toy counter: each click adds one to its entry. `onMount` is a message
// type its mount dispatches, standing in for a component that rewrites
// restored state when it mounts.
//
// The toys register as answerable so the problem around them counts
// toward progress: the kit's reset check expects progress 0 after a reset.
function counterChecks(onMount) {
  resetKernel();
  registerReducer('toy-counter:BUMP', (m, msg) => ({
    ...m, [msg.id]: { count: (m[msg.id]?.count ?? 0) + 1, by: 'click' },
  }));
  // Starts over even when a saved count was restored: after a reload the
  // entry is still there, with different values.
  registerReducer('toy-counter:FORGET', (m, msg) => ({
    ...m, [msg.id]: { count: 0, by: 'mount' },
  }));
  // Rewrites a restored entry with the same values, keys in another order.
  registerReducer('toy-counter:REORDER', (m, msg) => (m[msg.id]
    ? { ...m, [msg.id]: { by: m[msg.id].by, count: m[msg.id].count } }
    : m));
  register('.toy-counter', (el, dispatch) => {
    if (onMount) dispatch({ type: onMount, id: el.id });
    el.addEventListener('click', () => dispatch({ type: 'toy-counter:BUMP', id: el.id }));
  }, { answerable: true });
  return conformanceChecks({
    name: 'toy-counter',
    fixture: `
      <div class="problem-environment" id="p-1">
        <span class="toy-counter" id="c-1"></span>
      </div>`,
    interact: async () => { document.getElementById('c-1').click(); },
    expectCompleted: (model) => assert.equal(model['c-1'].count, 1),
  });
}

test('a component that passes every check still passes', async () => {
  for (const [name, check] of counterChecks()) {
    await assert.doesNotReject(async () => check(), name);
  }
});

test('persistence round-trip fails when restored values differ', async () => {
  const checks = counterChecks('toy-counter:FORGET');
  await assert.rejects(checks.get('persistence round-trip'), (err) => {
    assert.match(err.message, /models differ/);
    assert.match(err.message, /"count":0/);
    assert.match(err.message, /"count":1/);
    return true;
  });
});

test('persistence round-trip ignores key order', async () => {
  const checks = counterChecks('toy-counter:REORDER');
  await checks.get('persistence round-trip')();
});

test('reset → first-visit fails when a reset page differs from a fresh one only in values', async () => {
  resetKernel();
  // Marks its problem as seen when it mounts. A reset clears the mark and
  // nothing sets it again, so a reset page is not a first visit.
  registerReducer('toy-seen:SEEN', (m, msg) => ({
    ...m, [msg.id]: { ...m[msg.id], seen: true },
  }));
  register('.toy-seen', (el, dispatch) => {
    dispatch({ type: 'toy-seen:SEEN', id: el.closest('.problem-environment').id });
  }, { answerable: true });
  const checks = conformanceChecks({
    name: 'toy-seen',
    fixture: `
      <div class="problem-environment" id="p-1">
        <span class="toy-seen" id="s-1"></span>
      </div>`,
    interact: async () => {},
    expectCompleted: () => {},
  });
  await assert.rejects(checks.get('reset → cleared state → first-visit'), /models differ/);
});
