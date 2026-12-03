// The save-status notice (save-status.js): what the learner sees, and what
// a screen reader hears, when the agent reports that their work isn't
// being saved. Uses the conformance mock agent created with `authStatus`,
// whose trigger* controls emit what the real @modulus-learning/agent
// emits for each failure.

import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';

import { createMockAgent, mountFixture, resetKernel } from '../conformance.js';
import { boot } from '../kernel.js';
import { saveProblem } from '../save-status.js';

const AUTHENTICATED = {
  status: 'authenticated', user: { id: 'u-1', full_name: 'A Learner' },
  scope_id: 's-1', scope_name: null,
};

async function bootWith(agentOptions = {}) {
  resetKernel();
  document.body.innerHTML = '<div class="problem-environment" id="p-1"></div>';
  const agent = createMockAgent({ authStatus: AUTHENTICATED, ...agentOptions });
  await boot(agent, { mountResetControl: false });
  return agent;
}

const notice = () => document.getElementById('ximera-save-status');
const region = () => notice().querySelector('[role="status"]');
const spoken = () => region().textContent;
const retryButton = () => notice().querySelector('button');
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test('saveProblem: the agent states in which work is not being saved', () => {
  const agent = (status, { loaded = true, lost = false } = {}) => ({
    authStatus: () => ({ status }),
    isInitialStateLoaded: () => loaded,
    isConnectionLost: () => lost,
  });
  assert.equal(saveProblem(agent('authenticated')), null);
  assert.equal(saveProblem(agent('authenticated', { loaded: false })), 'load-failed');
  assert.equal(saveProblem(agent('authenticated', { lost: true })), 'connection-lost');
  assert.equal(saveProblem(agent('authenticated', { loaded: false, lost: true })), 'load-failed');
  assert.equal(saveProblem(agent('expired')), 'session-expired');
  assert.equal(saveProblem(agent('failed')), 'not-connected');
  // Not opened from a course: nothing is meant to be saved.
  assert.equal(saveProblem(agent('none')), null);
});

test('no notice with an agent that cannot report its connection', async () => {
  resetKernel();
  await mountFixture('<div class="problem-environment" id="p-1"></div>');
  assert.equal(notice(), null);
});

test('a page that is saving, or has nothing to save, shows nothing', async () => {
  for (const authStatus of [AUTHENTICATED, { status: 'none' }]) {
    await bootWith({ authStatus });
    assert.equal(notice().hasAttribute('data-state'), false);
    assert.equal(region().getAttribute('aria-live'), 'polite');
    assert.equal(spoken(), '');
    assert.equal(retryButton(), null);
  }
});

test('failed initial load: notice with a Retry that reloads the saved work', async () => {
  resetKernel();
  document.body.innerHTML = '<div class="problem-environment" id="p-1"></div>';
  const agent = createMockAgent({ authStatus: AUTHENTICATED, autoReady: false });
  const booted = boot(agent, { mountResetControl: false });
  // The live region is in the page, empty, before the agent reports anything.
  assert.equal(spoken(), '');
  // As with the real agent, the failed load is reported before `ready`.
  agent.triggerInitialStateChanged(false);
  agent._fireReady();
  await booted;

  assert.equal(notice().dataset.state, 'load-failed');
  assert.match(spoken(), /saved work couldn't be loaded/);
  assert.equal(retryButton().textContent, 'Retry');
  assert.equal(retryButton().getAttribute('aria-describedby'), region().id);

  retryButton().click();
  assert.equal(agent.reloadCalls, 1);
  agent.triggerInitialStateChanged(true);
  await settle();

  assert.equal(notice().hasAttribute('data-state'), false);
  assert.equal(retryButton(), null);
  assert.equal(spoken(), 'Your work is being saved again.');
});

test('Retry is busy until the agent is done, and a retry that fails says so again', async () => {
  const agent = await bootWith();
  agent.triggerConnectionLost();
  let finish;
  let calls = 0;
  agent.retry = () => {
    calls += 1;
    return new Promise((resolve) => { finish = resolve; });
  };
  const said = region().firstChild;

  retryButton().click();
  retryButton().click();
  assert.equal(calls, 1);
  assert.equal(retryButton().getAttribute('aria-disabled'), 'true');
  assert.equal(retryButton().textContent, 'Retrying…');

  // The agent gives up without reconnecting.
  finish();
  await settle();
  assert.equal(notice().dataset.state, 'connection-lost');
  assert.equal(retryButton().hasAttribute('aria-disabled'), false);
  assert.equal(retryButton().textContent, 'Retry');
  assert.notEqual(region().firstChild, said, 'the message is put in again');
  assert.equal(region().firstChild.textContent, said.textContent);
});

test('lost connection: notice with a Retry that resends; reconnecting clears it', async () => {
  const agent = await bootWith();
  agent.triggerConnectionLost();
  assert.equal(notice().dataset.state, 'connection-lost');
  assert.match(spoken(), /connection to the server was lost/);

  retryButton().click();
  assert.equal(agent.retryCalls, 1);
  agent.triggerConnectionRestored();
  await settle();

  assert.equal(notice().hasAttribute('data-state'), false);
  assert.equal(retryButton(), null);
  assert.equal(spoken(), 'Your work is being saved again.');
});

test('expired session: notice without Retry, pointing back to the course', async () => {
  const agent = await bootWith();
  agent.triggerSessionExpired();
  assert.equal(notice().dataset.state, 'session-expired');
  assert.match(spoken(), /session has ended/);
  assert.match(spoken(), /from your course/);
  assert.equal(retryButton(), null);
});

test('a launch that could not connect: notice without Retry, shown at ready', async () => {
  await bootWith({ authStatus: { status: 'failed', error: 'invalid_issuer' } });
  assert.equal(notice().dataset.state, 'not-connected');
  assert.match(spoken(), /couldn't connect to your course/);
  assert.equal(retryButton(), null);
});
