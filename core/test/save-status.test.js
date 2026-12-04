import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { saveProblem, watchSaveStatus } from '../save-status.js';

function mock(auth = 'authenticated', loaded = true) {
  const listeners = new Map();
  const state = { auth, loaded, lost: false, retryCalls: 0, reloadCalls: 0 };
  const agent = {
    authStatus: () => ({ status: state.auth }),
    isInitialStateLoaded: () => state.loaded,
    isConnectionLost: () => state.lost,
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, []);
      listeners.get(event).push(fn);
    },
    onReady(fn) { this.on('ready', fn); },
    emit(event) { for (const fn of listeners.get(event) ?? []) fn(); },
    retry() { state.retryCalls++; },
    reloadInitialState() { state.reloadCalls++; },
  };
  return { agent, state };
}

function start(auth, loaded) {
  document.body.innerHTML = '';
  const ctx = mock(auth, loaded);
  watchSaveStatus(ctx.agent);
  return { ...ctx, box: document.getElementById('ximera-save-status') };
}

test('standalone or healthy session has empty live region', () => {
  for (const auth of ['none', 'authenticated']) {
    const { agent, box } = start(auth);
    agent.emit('ready');
    assert.equal(box.hasAttribute('data-state'), false);
    assert.equal(box.querySelector('[role=status]').textContent, '');
  }
});

test('loading is not failure before ready; failed load warns at ready', () => {
  const { agent, box } = start('authenticated', false);
  assert.equal(box.hasAttribute('data-state'), false);
  agent.emit('ready');
  assert.equal(box.dataset.state, 'load-failed');
  assert.match(box.textContent, /couldn't be loaded/);
});

test('loss and restoration warn without assuming saving or calling recovery', () => {
  const { agent, state, box } = start();
  agent.emit('ready');
  state.lost = true;
  agent.emit('connection-lost');
  assert.equal(box.dataset.state, 'connection-lost');
  assert.match(box.textContent, /may not have been saved/);
  state.lost = false;
  agent.emit('connection-restored');
  assert.equal(box.dataset.state, 'unconfirmed');
  assert.match(box.textContent, /earlier work may not have been saved/);
  assert.equal(box.querySelector('button'), null);
  assert.equal(state.retryCalls, 0);
  assert.equal(state.reloadCalls, 0);
});

test('expired or failed authentication warns', () => {
  const { agent, state, box } = start('failed');
  assert.equal(box.dataset.state, 'not-connected');
  state.auth = 'expired';
  agent.emit('session-expired');
  assert.equal(box.dataset.state, 'session-expired');
});

test('older mock agents remain supported', () => {
  document.body.innerHTML = '';
  assert.doesNotThrow(() => watchSaveStatus({}));
  assert.equal(document.getElementById('ximera-save-status'), null);
});

test('saveProblem prioritizes authentication over load and connection', () => {
  const { agent, state } = mock('expired', false);
  state.lost = true;
  assert.equal(saveProblem(agent), 'session-expired');
  state.auth = 'authenticated';
  assert.equal(saveProblem(agent), 'load-failed');
  state.loaded = true;
  assert.equal(saveProblem(agent), 'connection-lost');
});
