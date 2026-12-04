// Smoke test for the production entry (../index.js).
//
// Every other test file imports the kernel directly and boots it with the
// mock agent from conformance.js, so nothing else loads index.js or the
// real @modulus-learning/agent. That is how index.js came to import a name
// the published agent does not export: esbuild rejects a missing named
// import ("No matching export"), so no course could bundle, and no test
// noticed. These tests load the real thing.
//
// No network: with no launch parameters in the URL and empty storage the
// agent runs "locally only" and never calls fetch. The fetch stub below
// turns that assumption into a failure if it ever stops being true.

import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

import * as agentModule from '@modulus-learning/agent';
import { inspect } from '../conformance.js';
import { register, registerReducer, dispatch } from '../kernel.js';

const fetchCalls = [];
globalThis.fetch = async (...args) => {
  fetchCalls.push(args);
  throw new Error('index.test.js: unexpected network call');
};

test('every name index.js imports from the agent is exported by the installed agent', async () => {
  const source = await readFile(new URL('../index.js', import.meta.url), 'utf8');
  const match = source.match(/import\s*\{([^}]*)\}\s*from\s*['"]@modulus-learning\/agent['"]/);
  assert.ok(match, 'index.js has a named import from @modulus-learning/agent');
  const names = match[1]
    .split(',')
    .map((s) => s.trim().split(/\s+as\s+/)[0])
    .filter(Boolean);
  assert.ok(names.length > 0, 'index.js imports at least one name from the agent');
  for (const name of names) {
    assert.ok(
      name in agentModule,
      `@modulus-learning/agent has no export named "${name}" ` +
      `(it exports: ${Object.keys(agentModule).join(', ')})`
    );
  }
});

test('index.js loads and boots the kernel against the real agent', { timeout: 5000 }, async () => {
  document.body.innerHTML = `
    <div class="problem-environment" id="p-1">
      <span class="smoke" id="s-1"></span>
    </div>`;

  // Registrations happen before index.js is imported, as they do in a
  // bundle. The mount doubles as the signal that boot reached the mount
  // phase; render and the initial persist follow synchronously.
  const mounted = new Promise((resolve) => {
    register('.smoke', (el) => resolve(el), { answerable: true });
  });
  registerReducer('smoke:DONE', (m, msg) => ({
    ...m, [msg.id]: { ...m[msg.id], complete: true, correct: true },
  }));

  // A missing named export fails right here, with the same error a browser
  // (or esbuild) would give.
  const entry = await import('../index.js');
  assert.equal(entry.register, register, 'index.js re-exports the kernel');

  const el = await mounted;
  assert.equal(el.id, 's-1');

  // The surface boot.js relies on (see ARCHITECTURE.md, "Persistence").
  const { agent } = inspect();
  for (const method of ['onReady', 'pageState', 'setPageState', 'setProgress', 'on']) {
    assert.equal(typeof agent[method], 'function', `agent.${method} is a function`);
  }

  // Boot ran to completion: reset chrome mounted, availability rendered,
  // baseline state handed to the agent.
  assert.ok(document.querySelector('.ximera-reset-btn'), 'reset control mounted');
  assert.equal(inspect().model['p-1'].available, true);
  assert.deepEqual(agent.pageState(), inspect().model);
  assert.equal(agent.progress(), 0);

  // A dispatch persists through the real agent, which echoes
  // `pagestate-changed` synchronously from setPageState.
  dispatch({ type: 'smoke:DONE', id: 's-1' });
  assert.equal(inspect().model['p-1'].complete, true);
  assert.deepEqual(agent.pageState(), inspect().model);
  assert.equal(agent.progress(), 1);

  assert.equal(fetchCalls.length, 0, 'the agent made no network calls');
});
