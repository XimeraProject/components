// Pure equality-engine tests — spec §10 Example 10. No DOM.
//
// This is the D8 acceptance from PLAN.md: the ported equality engine must
// match the legacy client's answer-checking semantics as recorded in the
// spec's exhaustive-over-format-and-tolerance table.

import test from 'node:test';
import assert from 'node:assert/strict';
import { checkAnswer } from '../index.js';

// Rows from specs/components/ximera-answer.md §10 Example 10.
const rows = [
  ['17', '17', undefined, undefined, true, 'integer literal, expression mode'],
  ['17.0', '17', undefined, undefined, true, 'expression equality across notation'],
  ['seventeen', '17', undefined, undefined, false, 'unparseable / unequal symbol'],
  ['17', '17', 'integer', undefined, true, 'integer format equal'],
  ['17.5', '17', 'integer', undefined, false, 'integer format rejects fractional input'],
  ['1.414', '1.414', 'float', undefined, true, 'float format equal'],
  ['1.42', '1.414', 'float', 0.01, true, 'float format within tolerance'],
  ['1.5', '1.414', 'float', 0.01, false, 'float format beyond tolerance'],
  ['cat', 'CAT', 'string', undefined, true, 'string is case-insensitive'],
  ['dog', 'cat', 'string', undefined, false, 'string mismatch'],
  ['2x', '2*x', undefined, undefined, true, 'implicit multiplication symbolic equality'],
  ['x+x', '2*x', undefined, undefined, true, 'symbolic simplification'],
  ['', '17', undefined, undefined, false, 'empty input'],
  ['   ', '17', undefined, undefined, false, 'whitespace-only input'],
];

for (const [response, correctText, format, tolerance, expected, label] of rows) {
  test(`equality: (${JSON.stringify(response)}, ${JSON.stringify(correctText)}, ${format ?? 'expr'}, ${tolerance ?? '-'}) → ${expected}  // ${label}`, () => {
    assert.equal(checkAnswer(response, correctText, format, tolerance), expected);
  });
}

// ─── LaTeX-style braces after ^ and _ ──────────────────────────────────────
//
// math-expressions' text grammar reads {…} as a set, so "x^{2}" used to
// parse as x raised to the set {2} — on the student side, and on the key
// side whenever the key is read as text (no MathML, or MathML that fromMml
// rejects). Braces that follow ^ or _ are grouping; other braces are a set.

// What MathJax 4's tex2mml returns for e^{2x}, minus the data-semantic-*
// attributes. fromMml throws on the invisible-times <mo>, so this key is
// read from correctText.
const E_2X_MML =
  '<math xmlns="http://www.w3.org/1998/Math/MathML" data-latex="e^{2x}">' +
  '<msup data-latex="e^{2x}"><mi data-latex="e">e</mi>' +
  '<mrow data-mjx-texclass="ORD" data-latex="{2x}">' +
  '<mn data-latex="2">2</mn><mo>&#x2062;</mo><mi data-latex="x">x</mi>' +
  '</mrow></msup></math>';

const braceRows = [
  // [response, correctText, correctMathml, expected, label]
  ['x^{2}', 'x^2', '', true, 'student braces the exponent'],
  ['x^2', 'x^{2}', '', true, 'key braces the exponent'],
  ['x^{2}', 'x^{2}', '', true, 'both brace the exponent'],
  ['e^{2x}', 'e^(2x)', '', true, 'multi-token exponent'],
  ['e^(2x)', 'e^{2x}', E_2X_MML, true, 'key read as text after fromMml throws'],
  ['e^{2x}', 'e^{2x}', E_2X_MML, true, 'student copies the key'],
  ['e^{x^{2}}', 'e^(x^2)', '', true, 'nested braces'],
  ['x^ {2}', 'x^2', '', true, 'space before the brace'],
  ['a_{1}', 'a_1', '', true, 'braced subscript'],
  ['x^{2}+\\sqrt{2}', 'x^2+\\sqrt{2}', '', true, 'input with a backslash still goes to fromLatex'],
  ['x^{3}', 'x^2', '', false, 'wrong exponent stays wrong'],
  ['x^{2}', 'x^{3}', '', false, 'wrong exponent stays wrong against a braced key'],
  ['e^(3x)', 'e^{2x}', E_2X_MML, false, 'wrong exponent stays wrong on the text fallback'],
  ['x^{2', 'x^2', '', false, 'unbalanced brace is unparseable'],
  ['{1,2}', '\\{1,2\\}', '', true, 'braces elsewhere are still a set'],
  ['(1,2)', '\\{1,2\\}', '', false, 'a tuple is not a set'],
];

for (const [response, correctText, correctMathml, expected, label] of braceRows) {
  test(`braces: (${JSON.stringify(response)}, ${JSON.stringify(correctText)}${correctMathml ? ', MathML' : ''}) → ${expected}  // ${label}`, () => {
    assert.equal(checkAnswer(response, correctText, undefined, undefined, correctMathml), expected);
  });
}

// ─── \dfrac, \tfrac and the style switches ─────────────────────────────────
//
// fromLatex throws on \dfrac, \tfrac and \displaystyle, and fromMml silently
// drops the <mstyle> MathJax wraps them in — together with its contents.
// The MathML below is MathJax 4's tex2mml output minus the data-semantic-*
// attributes.

const MJ = (body) => `<math xmlns="http://www.w3.org/1998/Math/MathML">${body}</math>`;
const DFRAC_6_2_MML = MJ(
  '<mstyle displaystyle="true" data-latex="\\dfrac {6}{2}">' +
  '<mfrac><mn data-latex="6">6</mn><mn data-latex="2">2</mn></mfrac></mstyle>');
const DFRAC_X_2_PLUS_1_MML = MJ(
  '<mstyle displaystyle="true" data-latex="\\dfrac {x}{2}">' +
  '<mfrac><mi data-latex="x">x</mi><mn data-latex="2">2</mn></mfrac></mstyle>' +
  '<mo data-latex="+">+</mo><mn data-latex="1">1</mn>');
// \displaystyle inside a group: the <mstyle> sits in an <mrow>.
const DISPLAYSTYLE_HALF_MML = MJ(
  '<mrow data-mjx-texclass="ORD"><mstyle displaystyle="true">' +
  '<mfrac data-latex="\\frac {1}{2}"><mn data-latex="1">1</mn><mn data-latex="2">2</mn></mfrac>' +
  '</mstyle></mrow>');
// <mstyle> plus an invisible-times <mo>: fromMml throws, so the key is read
// from correctText and has to survive fromLatex.
const DFRAC_2X_3_MML = MJ(
  '<mstyle displaystyle="true" data-latex="\\dfrac {2x}{3}"><mfrac>' +
  '<mrow data-latex="2x"><mn data-latex="2">2</mn><mo>&#x2062;</mo><mi data-latex="x">x</mi></mrow>' +
  '<mn data-latex="3">3</mn></mfrac></mstyle>');

const styleRows = [
  // [response, correctText, correctMathml, expected, label]
  ['3', '\\dfrac{6}{2}', '', true, '\\dfrac key, TeX source'],
  ['3', '\\dfrac {6}{2}', '', true, '\\dfrac key as tex4ht spaces it'],
  ['6/2', '\\dfrac{6}{2}', '', true, 'unsimplified answer to a \\dfrac key'],
  ['1/2', '\\tfrac{1}{2}', '', true, '\\tfrac key'],
  ['1/2', '\\displaystyle\\frac{1}{2}', '', true, '\\displaystyle key'],
  ['0.5', '\\displaystyle \\frac {1}{2}', '', true, '\\displaystyle key as tex4ht spaces it'],
  ['1/2', '\\textstyle \\frac{1}{2}', '', true, '\\textstyle key'],
  ['x/2+1', '\\dfrac{x}{2}+1', '', true, '\\dfrac inside a longer key'],
  ['\\dfrac{1}{2}', '1/2', '', true, 'student types \\dfrac'],
  ['2', '\\dfrac{6}{2}', '', false, 'wrong answer to a \\dfrac key'],
  ['1/3', '\\tfrac{1}{2}', '', false, 'wrong answer to a \\tfrac key'],
  ['2', '\\displaystyle\\frac{1}{2}', '', false, 'wrong answer to a \\displaystyle key'],
  ['\\dfrac{1}{3}', '1/2', '', false, 'wrong \\dfrac from a student'],
  // correctText is deliberately 99 in the next rows: the MathML is what's read.
  ['3', '99', DFRAC_6_2_MML, true, '<mstyle> key read from MathML'],
  ['2', '99', DFRAC_6_2_MML, false, 'wrong answer to an <mstyle> key'],
  ['99', '99', DFRAC_6_2_MML, false, 'MathML still wins over correctText'],
  ['x/2+1', '99', DFRAC_X_2_PLUS_1_MML, true, '<mstyle> keeps its contents'],
  ['1', '99', DFRAC_X_2_PLUS_1_MML, false, 'the fraction is not dropped'],
  ['1/2', '99', DISPLAYSTYLE_HALF_MML, true, 'nested <mstyle>'],
  ['2x/3', '\\dfrac {2x}{3}', DFRAC_2X_3_MML, true, '\\dfrac key read from TeX after fromMml throws'],
  ['x/3', '\\dfrac {2x}{3}', DFRAC_2X_3_MML, false, 'wrong answer on that fallback'],
];

for (const [response, correctText, correctMathml, expected, label] of styleRows) {
  test(`style: (${JSON.stringify(response)}, ${JSON.stringify(correctText)}${correctMathml ? ', MathML' : ''}) → ${expected}  // ${label}`, () => {
    assert.equal(checkAnswer(response, correctText, undefined, undefined, correctMathml), expected);
  });
}

// ─── Tolerance on a symbolic key ───────────────────────────────────────────
//
// With a tolerance both sides are compared as numbers. A key with a free
// variable has no numeric value, so an exact symbolic match has to be
// accepted before the numeric comparison. The numeric rows pin down that
// nothing else about tolerance changed.

const toleranceRows = [
  // [response, correctText, format, tolerance, expected, label]
  ['2x', '2x', undefined, 0.01, true, 'the key itself'],
  ['2x', '2x', 'expression', '0.01', true, 'explicit expression format, tolerance as a string'],
  ['x+x', '2x', undefined, 0.01, true, 'symbolically equal to the key'],
  ['x^2-1', '(x-1)(x+1)', undefined, 0.001, true, 'symbolically equal after expanding'],
  ['3x', '2x', undefined, 0.01, false, 'different symbolic answer'],
  ['2.001x', '2x', undefined, 0.01, false, 'near miss with a free variable is still wrong'],
  ['2', '2x', undefined, 0.01, false, 'number against a symbolic key'],
  ['3.14', '\\pi', undefined, 0.01, true, 'numeric key within tolerance'],
  ['3.2', '\\pi', undefined, 0.01, false, 'numeric key beyond tolerance'],
  ['1.42', '1.414', undefined, 0.01, true, 'decimal key within tolerance'],
  ['1.5', '1.414', undefined, 0.01, false, 'decimal key beyond tolerance'],
];

for (const [response, correctText, format, tolerance, expected, label] of toleranceRows) {
  test(`tolerance: (${JSON.stringify(response)}, ${JSON.stringify(correctText)}, ${format ?? 'expr'}, ${tolerance}) → ${expected}  // ${label}`, () => {
    assert.equal(checkAnswer(response, correctText, format, tolerance), expected);
  });
}

// ─── Number spellings in format=float / format=integer ─────────────────────
//
// Both sides go through the same strict parse. It takes the whole-string
// spellings the legacy parseFloat / parseInt took (sign, "3.", exponent) and
// keeps rejecting what they silently truncated ("1.5abc", "17.5" as integer).

const numberRows = [
  // [response, correctText, format, tolerance, expected, label]
  ['3.', '3', 'float', undefined, true, 'trailing decimal point'],
  ['+2.5', '2.5', 'float', undefined, true, 'leading plus'],
  ['.5', '0.5', 'float', undefined, true, 'leading decimal point'],
  ['-.5', '-0.5', 'float', undefined, true, 'negative with a leading decimal point'],
  ['1e-3', '0.001', 'float', undefined, true, 'student writes an exponent'],
  ['1.5E3', '1500', 'float', undefined, true, 'capital E exponent'],
  ['0.0015', '1.5e-3', 'float', undefined, true, 'key written with an exponent'],
  ['-1e-3', '-0.001', 'float', undefined, true, 'negative with an exponent'],
  ['1e-3', '0.0011', 'float', 0.001, true, 'exponent form within tolerance'],
  ['1e-2', '0.001', 'float', undefined, false, 'wrong exponent'],
  ['1.5abc', '1.5', 'float', undefined, false, 'trailing junk'],
  ['1e', '1', 'float', undefined, false, 'exponent without digits'],
  ['e3', '1000', 'float', undefined, false, 'exponent without a mantissa'],
  ['.', '0', 'float', undefined, false, 'lone decimal point'],
  ['+', '0', 'float', undefined, false, 'lone sign'],
  ['1.2.3', '1.2', 'float', undefined, false, 'two decimal points'],
  ['1,5', '1.5', 'float', undefined, false, 'decimal comma'],
  ['+5', '5', 'integer', undefined, true, 'integer with a leading plus'],
  ['5', '+5', 'integer', undefined, true, 'integer key with a leading plus'],
  ['+5', '6', 'integer', undefined, false, 'wrong integer with a leading plus'],
  ['5.0', '5', 'integer', undefined, false, 'integer format rejects a decimal point'],
  ['1e3', '1000', 'integer', undefined, false, 'integer format rejects an exponent'],
  ['+ 5', '5', 'integer', undefined, false, 'space after the sign'],
];

for (const [response, correctText, format, tolerance, expected, label] of numberRows) {
  test(`number: (${JSON.stringify(response)}, ${JSON.stringify(correctText)}, ${format}, ${tolerance ?? '-'}) → ${expected}  // ${label}`, () => {
    assert.equal(checkAnswer(response, correctText, format, tolerance), expected);
  });
}

// ─── Keys that fall back to their TeX source ───────────────────────────────
//
// MathJax 4's tex2mml writes implied multiplication as <mo>&#x2062;</mo>
// (INVISIBLE TIMES). fromMml throws on it, so any key with a product in it
// is read from correctText — and that is TeX, so it has to go through the
// LaTeX grammar first. The MathML below is tex2mml's output for each key,
// minus the data-semantic-* attributes.

const N_X_N_MINUS_1_MML = MJ(
  '<mi data-latex="n">n</mi><mo>&#x2062;</mo><msup data-latex="x^{n-1}"><mi data-latex="x">x</mi>' +
  '<mrow data-mjx-texclass="ORD" data-latex="{n-1}">' +
  '<mi data-latex="n">n</mi><mo data-latex="-">&#x2212;</mo><mn data-latex="1">1</mn></mrow></msup>');
const THREE_X_2_PLUS_1_MML = MJ(
  '<mrow><mn data-latex="3">3</mn><mo>&#x2062;</mo><msup data-latex="x^{2}"><mi data-latex="x">x</mi>' +
  '<mrow data-mjx-texclass="ORD" data-latex="{2}"><mn data-latex="2">2</mn></mrow></msup></mrow>' +
  '<mo data-latex="+">+</mo><mn data-latex="1">1</mn>');
const R_E_RX_MML = MJ(
  '<mi data-latex="r">r</mi><mo>&#x2062;</mo><msup data-latex="e^{r x}"><mi data-latex="e">e</mi>' +
  '<mrow data-mjx-texclass="ORD" data-latex="{r x}">' +
  '<mi data-latex="r">r</mi><mo>&#x2062;</mo><mi data-latex="x">x</mi></mrow></msup>');
const X7 =
  '<mo data-latex="(" stretchy="false">(</mo>' +
  '<mrow><mi data-latex="x">x</mi><mo data-latex="+">+</mo><mn data-latex="7">7</mn></mrow>' +
  '<mo data-latex=")" stretchy="false">)</mo>';
const GROUPED_SQUARE_MML = MJ(
  '<mrow data-mjx-texclass="ORD" data-latex="{{(x+7)}^{2}}"><msup data-latex="{(x+7)}^{2}">' +
  `<mrow data-mjx-texclass="ORD" data-latex="{(x+7)}">${X7}</mrow>` +
  '<mrow data-mjx-texclass="ORD" data-latex="{2}"><mn data-latex="2">2</mn></mrow></msup></mrow>' +
  `<mo data-latex="+">+</mo><mrow><mn data-latex="5">5</mn><mo>&#x2062;</mo><mrow>${X7}</mrow></mrow>` +
  '<mo data-latex="+">+</mo><mn data-latex="4">4</mn>');
const GROUPED_SQUARE = '{{(x+7)}^{2}}+5(x+7)+4';

const texKeyRows = [
  // [response, correctText, correctMathml, expected, label]
  ['n x^(n-1)', 'n x^{n-1}', N_X_N_MINUS_1_MML, true, 'power rule key'],
  ['nx^(n-1)', 'n x^{n-1}', N_X_N_MINUS_1_MML, true, 'same answer without the space'],
  ['n x^{n-1}', 'n x^{n-1}', N_X_N_MINUS_1_MML, true, 'student copies the key'],
  ['n x^n', 'n x^{n-1}', N_X_N_MINUS_1_MML, false, 'wrong exponent'],
  ['e^(2x)', 'e^{2x}', E_2X_MML, true, 'exponential key'],
  ['e^2x', 'e^{2x}', E_2X_MML, false, 'e^2 times x is not e^(2x)'],
  ['3x^2+1', '3x^{2}+1', THREE_X_2_PLUS_1_MML, true, 'polynomial key'],
  ['3x^2', '3x^{2}+1', THREE_X_2_PLUS_1_MML, false, 'missing term'],
  ['r e^(r x)', 're^{rx}', R_E_RX_MML, true, 'key the text grammar reads as the function re'],
  ['e^(r x)', 're^{rx}', R_E_RX_MML, false, 'missing factor'],
  ['(x+7)^2+5(x+7)+4', GROUPED_SQUARE, GROUPED_SQUARE_MML, true, 'key with grouping braces'],
  ['x^2+19x+88', GROUPED_SQUARE, GROUPED_SQUARE_MML, true, 'same key, expanded answer'],
  ['(x+7)^2', GROUPED_SQUARE, GROUPED_SQUARE_MML, false, 'missing terms'],
  ['(x+7)^2+5(x+7)+4', GROUPED_SQUARE, '', true, 'grouping braces without MathML'],
  ['r e^(r x)', 're^{rx}', '', true, 're^{rx} without MathML'],
];

for (const [response, correctText, correctMathml, expected, label] of texKeyRows) {
  test(`tex key: (${JSON.stringify(response)}, ${JSON.stringify(correctText)}${correctMathml ? ', MathML' : ''}) → ${expected}  // ${label}`, () => {
    assert.equal(checkAnswer(response, correctText, undefined, undefined, correctMathml), expected);
  });
}

// ─── MathML path ───────────────────────────────────────────────────────────
//
// When MathJax has parsed the authored correct-LaTeX at mount time, the
// resulting MathML is what checkAnswer should treat as the correct side —
// math-expressions.fromMml handles constructs its own fromLatex mishandles
// (e.g. \sqrt{2}).

const SQRT2_MML = '<math><msqrt><mn>2</mn></msqrt></math>';
const FRAC_1_SQRT2_MML =
  '<math><mfrac><mn>1</mn><msqrt><mn>2</mn></msqrt></mfrac></math>';

test('MathML: student \\sqrt{2} matches MathML-derived correct answer', () => {
  assert.equal(
    checkAnswer('\\sqrt{2}', '\\sqrt{2}', undefined, undefined, SQRT2_MML),
    true,
  );
});

test('MathML: student sqrt(2) matches MathML-derived correct answer', () => {
  assert.equal(
    checkAnswer('sqrt(2)', '\\sqrt{2}', undefined, undefined, SQRT2_MML),
    true,
  );
});

test('MathML: nested \\frac{1}{\\sqrt{2}} matches equivalent text 1/sqrt(2)', () => {
  assert.equal(
    checkAnswer('1/sqrt(2)', '\\frac{1}{\\sqrt{2}}', undefined, undefined, FRAC_1_SQRT2_MML),
    true,
  );
});

test('MathML: wrong student answer still rejected', () => {
  assert.equal(
    checkAnswer('sqrt(3)', '\\sqrt{2}', undefined, undefined, SQRT2_MML),
    false,
  );
});

test('MathML: honored only in expression mode — float format ignores MathML', () => {
  // In float mode the correct side is a Number, not an Expression. Passing a
  // MathML string must not derail that path.
  assert.equal(
    checkAnswer('1.414', '1.414', 'float', undefined, SQRT2_MML),
    true,
  );
});

test('MathML: empty correctMathml falls back to LaTeX path', () => {
  // \sqrt{2} through fromLatex; equivalent student input via text.
  assert.equal(
    checkAnswer('sqrt(2)', '\\sqrt{2}', undefined, undefined, ''),
    true,
  );
});

test('MathML: garbage MathML falls through to LaTeX path (no throw)', () => {
  assert.equal(
    checkAnswer('sqrt(2)', '\\sqrt{2}', undefined, undefined, '<not-mathml>'),
    true,
  );
});

test('parseCorrect: prefers MathML over correctText when both usable', () => {
  // Deliberately mismatched correctText and MathML to prove MathML wins:
  // correctText parses as 99, MathML parses as sqrt(2). Student "sqrt(2)"
  // must match — i.e. the MathML side is what was consulted.
  assert.equal(
    checkAnswer('sqrt(2)', '99', undefined, undefined, SQRT2_MML),
    true,
  );
  assert.equal(
    checkAnswer('99', '99', undefined, undefined, SQRT2_MML),
    false,
  );
});
