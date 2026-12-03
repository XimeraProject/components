import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { parseDeps } from './deps.js';

describe('parseDeps', () => {
  it('finds \\input with .tex extension', () => {
    assert.deepEqual(parseDeps('\\input{chapter1.tex}'), ['chapter1.tex']);
  });

  it('adds .tex when missing', () => {
    assert.deepEqual(parseDeps('\\input{chapter1}'), ['chapter1.tex']);
  });

  it('finds \\activity', () => {
    assert.deepEqual(parseDeps('\\activity{exercises/hw1}'), ['exercises/hw1.tex']);
  });

  it('finds \\practice', () => {
    assert.deepEqual(parseDeps('\\practice{exercises/drill1}'), ['exercises/drill1.tex']);
  });

  it('finds \\activity and \\practice with an optional argument', () => {
    assert.deepEqual(
      parseDeps('\\activity[nonewpage]{chapter1/intro}\n\\practice[title=Drill]{chapter1/drill.tex}'),
      ['chapter1/intro.tex', 'chapter1/drill.tex']
    );
  });

  it('allows whitespace around the optional argument', () => {
    assert.deepEqual(
      parseDeps('\\activity [a=1, b=2]\n  {chapter1/intro}\n\\practice []{chapter1/drill}'),
      ['chapter1/intro.tex', 'chapter1/drill.tex']
    );
  });

  it('does not match other macros or the definitions of \\activity and \\practice', () => {
    assert.deepEqual(
      parseDeps(
        '\\activitystyle{chapter}\n' +
        '\\practiceproblems{set1}\n' +
        '\\renewcommand\\practice[2][]{}\n' +
        '\\newcommand{\\activity}[2][]{\\otherinput{#2}}'
      ),
      []
    );
  });

  it('finds \\include and \\includeonly', () => {
    assert.deepEqual(
      parseDeps('\\include{a}\n\\includeonly{b}'),
      ['a.tex', 'b.tex']
    );
  });

  it('ignores commented-out commands', () => {
    assert.deepEqual(parseDeps('% \\input{hidden}\n\\input{visible}'), ['visible.tex']);
  });

  it('handles multiple deps', () => {
    assert.deepEqual(
      parseDeps('\\input{a}\n\\activity{b}\n\\input{c.tex}'),
      ['a.tex', 'b.tex', 'c.tex']
    );
  });

  it('returns empty array for no deps', () => {
    assert.deepEqual(parseDeps('\\begin{document}hello\\end{document}'), []);
  });
});
