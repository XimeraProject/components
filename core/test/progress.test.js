import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';

import { calculateProgress, gradableProgress } from '../progress.js';
import { register, _resetMounts } from '../mounts.js';

function almost(a, b, eps = 1e-9) {
  return Math.abs(a - b) < eps;
}

// Progress only counts environments that contain an answerable, so every
// "problem" fixture below carries one (`.a`), as real problems do.
function setBody(html) {
  _resetMounts();
  register('.a', () => {}, { answerable: true });
  document.body.innerHTML = html;
}

test('no problems → 1.0', () => {
  setBody('');
  assert.equal(calculateProgress({}), 1.0);
});

test('single top-level problem, not complete → 0', () => {
  setBody(`<div class="problem-environment" id="p-1"><span class="a" id="a-1"></span></div>`);
  assert.equal(calculateProgress({ 'p-1': { complete: false } }), 0);
});

test('single top-level problem, complete → 1', () => {
  setBody(`<div class="problem-environment" id="p-1"><span class="a" id="a-1"></span></div>`);
  assert.equal(calculateProgress({ 'p-1': { complete: true } }), 1);
});

test('two siblings, one complete → 0.5', () => {
  setBody(`
    <div class="problem-environment" id="p-1"><span class="a" id="a-1"></span></div>
    <div class="problem-environment" id="p-2"><span class="a" id="a-2"></span></div>
  `);
  assert.equal(calculateProgress({ 'p-1': { complete: true }, 'p-2': { complete: false } }), 0.5);
});

test('nested: parent + one child, both incomplete → 0', () => {
  setBody(`
    <div class="problem-environment" id="outer">
      <div class="problem-environment" id="inner"><span class="a" id="a-1"></span></div>
    </div>
  `);
  assert.equal(calculateProgress({}), 0);
});

test('nested: child complete but not parent → 0.5', () => {
  setBody(`
    <div class="problem-environment" id="outer">
      <div class="problem-environment" id="inner"><span class="a" id="a-1"></span></div>
    </div>
  `);
  // outer's nodeProgress = (childSum + selfValue) / (children+1) = (1 + 0) / 2 = 0.5
  const p = calculateProgress({ 'inner': { complete: true }, 'outer': { complete: false } });
  assert.ok(almost(p, 0.5), `expected 0.5, got ${p}`);
});

test('nested: both complete → 1', () => {
  setBody(`
    <div class="problem-environment" id="outer">
      <div class="problem-environment" id="inner"><span class="a" id="a-1"></span></div>
    </div>
  `);
  const p = calculateProgress({ 'inner': { complete: true }, 'outer': { complete: true } });
  assert.ok(almost(p, 1.0), `expected 1.0, got ${p}`);
});

// ─── Environments with nothing to answer are not graded ────────────────────

// The shapes core/latex/src/theorems.dtx and proof/ximera-proof.4ht emit:
// theorem-like environments are .problem-environment too, but hold no
// answerable and so can never become complete.
const READING = `
  <div class="theorem-like problem-environment definition" id="def">A definition.</div>
  <div class="theorem-like problem-environment theorem" id="thm">A theorem.</div>
  <div class="theorem-like problem-environment proof" id="prf">Its proof.</div>`;

test('theorem-like siblings do not dilute a problem: complete → 1', () => {
  setBody(`${READING}
    <div class="problem-environment problem" id="p-1"><span class="a" id="a-1"></span></div>`);
  assert.equal(calculateProgress({ 'p-1': { complete: true } }), 1);
});

test('theorem-like siblings do not dilute a problem: incomplete → 0', () => {
  setBody(`${READING}
    <div class="problem-environment problem" id="p-1"><span class="a" id="a-1"></span></div>`);
  assert.equal(calculateProgress({ 'p-1': { complete: false } }), 0);
});

test('theorem-like siblings: one of two problems complete → 0.5', () => {
  setBody(`${READING}
    <div class="problem-environment problem" id="p-1"><span class="a" id="a-1"></span></div>
    <div class="problem-environment problem" id="p-2"><span class="a" id="a-2"></span></div>`);
  assert.equal(calculateProgress({ 'p-1': { complete: true } }), 0.5);
});

test('problem with a nested explanation: complete → 1', () => {
  setBody(`
    <div class="problem-environment problem" id="p-1">
      <span class="a" id="a-1"></span>
      <div class="theorem-like problem-environment explanation" id="exp">Why.</div>
    </div>`);
  assert.equal(calculateProgress({ 'p-1': { complete: true } }), 1);
});

test('theorem-like wrapper around a problem is still graded', () => {
  setBody(`
    <div class="theorem-like problem-environment example" id="ex">
      <div class="problem-environment problem" id="p-1"><span class="a" id="a-1"></span></div>
      <div class="theorem-like problem-environment explanation" id="exp">Why.</div>
    </div>`);
  assert.equal(calculateProgress({}), 0);
  const half = calculateProgress({ 'p-1': { complete: true } });
  assert.ok(almost(half, 0.5), `expected 0.5, got ${half}`);
  assert.equal(calculateProgress({ 'p-1': { complete: true }, 'ex': { complete: true } }), 1);
});

test('reading-only page (no answerables) → 1.0, like a page with no problems', () => {
  setBody(READING);
  assert.equal(calculateProgress({}), 1.0);
});

test('no answerable component registered → 1.0', () => {
  _resetMounts();
  document.body.innerHTML = `<div class="problem-environment" id="p-1"></div>`;
  assert.equal(calculateProgress({}), 1.0);
});

test('gradableProgress is null when nothing on the page is gradable', () => {
  setBody('');
  assert.equal(gradableProgress({}), null);
  setBody(READING);
  assert.equal(gradableProgress({}), null);
  setBody(`<div class="problem-environment" id="p-1"><span class="a" id="a-1"></span></div>`);
  assert.equal(gradableProgress({}), 0);
  assert.equal(gradableProgress({ 'p-1': { complete: true } }), 1);
});
