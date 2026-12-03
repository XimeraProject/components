import { getEntry } from './model.js';
import { getAnswerableSelector } from './mounts.js';

// Recursive average of `complete` over the problem-environment tree.
// Returns a value in [0, 1] — pages with nothing to grade return 1.
//
// Only gradable environments are averaged. An environment with no
// answerable anywhere inside it (definition, theorem, proof, a plain
// explanation, …) can never become complete, so it is left out rather
// than counted as a permanent 0.
//
// Kernel calls agent.setProgress(this value) after every dispatch. The
// server-side high-water mark ensures reset (which drops this to 0)
// never lowers the learner's LTI grade (CONTRACT §11).
export function calculateProgress(model) {
  return gradableProgress(model) ?? 1.0;
}

// Same score, but null when the page has nothing gradable — so a caller
// can tell "everything done" from "nothing to do" (the navbar progress
// bar hides itself in the second case).
export function gradableProgress(model) {
  if (typeof document === 'undefined') return null;

  const answerableSelector = getAnswerableSelector();
  if (!answerableSelector) return null;

  const topLevel = [...document.querySelectorAll('.problem-environment')]
    .filter(el => !el.parentElement?.closest('.problem-environment'))
    .filter(el => isGradable(el, answerableSelector));

  if (topLevel.length === 0) return null;

  const total = topLevel.reduce(
    (sum, el) => sum + nodeProgress(el, model, answerableSelector), 0);
  return total / topLevel.length;
}

function nodeProgress(el, model, answerableSelector) {
  const entry = getEntry(model, el.id);
  const children = [...el.querySelectorAll('.problem-environment')]
    .filter(child => child.parentElement?.closest('.problem-environment') === el)
    .filter(child => isGradable(child, answerableSelector));

  const selfValue = entry.complete ? 1 : 0;
  if (children.length === 0) return selfValue;

  const childSum = children.reduce(
    (sum, c) => sum + nodeProgress(c, model, answerableSelector), 0);
  return (childSum + selfValue) / (children.length + 1);
}

function isGradable(el, answerableSelector) {
  return el.querySelector(answerableSelector) !== null;
}
