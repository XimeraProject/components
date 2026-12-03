import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, rm } from 'fs/promises';
import { execa } from 'execa';
import os from 'os';
import path from 'path';
import { tex4htArg, makeTexInputs, compile, parseLogErrors } from './compile.js';

// Records all calls made through the fake runner.
function makeRecorder() {
  const calls = [];
  const run = async (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    return { stdout: '', stderr: '' };
  };
  return { calls, run };
}

const BASE_CONFIG = {
  tex4npmTexmf: '/project/.tex4npm/texmf',
  passes: 2,
};

describe('tex4htArg', () => {
  it('contains the tex4ht preamble', () => {
    assert.ok(tex4htArg('stem').includes('\\RequirePackage'));
    assert.ok(tex4htArg('stem').includes('tex4ht'));
  });

  it('ends with the config string and \\input STEM', () => {
    const arg = tex4htArg('mystem');
    assert.ok(arg.includes('ximera,charset=utf-8,-css.a.b.c.'));
    assert.ok(arg.endsWith('\\input{mystem}'));
  });

  it('works correctly with a plain basename stem', () => {
    const arg = tex4htArg('section');
    assert.ok(arg.endsWith('\\input{section}'));
  });
});

describe('TeX4ht startup', () => {
  it('retains the bootstrap but loads TeX4ht outside the class hook', () => {
    const arg = tex4htArg('stem');
    assert.ok(arg.includes('\\def\\HCode{\\futurelet\\HCode\\HChar}'));
    assert.ok(arg.includes('\\let\\HCode\\documentstyle'));
    assert.ok(arg.includes('\\RequirePackage[#1,html]{tex4ht}'));
    assert.ok(!arg.includes('@documentclasshook'));
    assert.ok(arg.endsWith('ximera,charset=utf-8,-css.a.b.c.\\input{stem}'));
  });
});

describe('makeTexInputs', () => {
  it('prepends the texmf path with recursive // suffix', () => {
    const result = makeTexInputs('/project/.tex4npm/texmf');
    assert.ok(result.startsWith('/project/.tex4npm/texmf//'));
  });

  it('includes a trailing path delimiter to preserve default TeX paths', () => {
    const orig = process.env.TEXINPUTS;
    delete process.env.TEXINPUTS;
    try {
      assert.ok(makeTexInputs('/p').endsWith(path.delimiter));
    } finally {
      if (orig !== undefined) process.env.TEXINPUTS = orig;
    }
  });

  it('appends an existing TEXINPUTS value', () => {
    const orig = process.env.TEXINPUTS;
    process.env.TEXINPUTS = '/existing';
    try {
      assert.ok(makeTexInputs('/p').includes('/existing'));
    } finally {
      if (orig !== undefined) process.env.TEXINPUTS = orig;
      else delete process.env.TEXINPUTS;
    }
  });

  it('separates entries with ":" on POSIX and ";" on Windows', () => {
    const orig = process.env.TEXINPUTS;
    try {
      delete process.env.TEXINPUTS;
      assert.equal(
        makeTexInputs('/project/.tex4npm/texmf', path.posix.delimiter),
        '/project/.tex4npm/texmf//:'
      );
      assert.equal(
        makeTexInputs('C:\\project\\.tex4npm\\texmf', path.win32.delimiter),
        'C:\\project\\.tex4npm\\texmf//;'
      );

      process.env.TEXINPUTS = 'C:\\existing';
      assert.equal(
        makeTexInputs('C:\\project\\.tex4npm\\texmf', path.win32.delimiter),
        'C:\\project\\.tex4npm\\texmf//;C:\\existing'
      );
    } finally {
      if (orig !== undefined) process.env.TEXINPUTS = orig;
      else delete process.env.TEXINPUTS;
    }
  });
});

describe('compile call sequence', () => {
  let dir;
  before(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'tex4npm-compile-'));
    // compile() reads stem.lg after tex4ht runs; pre-create it for the recorder tests
    await writeFile(path.join(dir, 'stem.lg'), 'File: stem.html\n');
  });
  after(() => rm(dir, { recursive: true, force: true }));

  const makeTexPath = () => path.join(dir, 'stem.tex');

  it('calls pdflatex, then latex×passes, then tex4ht, then t4ht', async () => {
    const { calls, run } = makeRecorder();
    await compile(makeTexPath(), { ...BASE_CONFIG, passes: 2 }, { run });

    assert.equal(calls[0].cmd, 'pdflatex');
    assert.equal(calls[1].cmd, 'latex');
    assert.equal(calls[2].cmd, 'latex');
    assert.equal(calls[3].cmd, 'tex4ht');
    assert.equal(calls[4].cmd, 't4ht');
    assert.equal(calls.length, 5);
  });

  it('runs latex three times when passes: 3', async () => {
    const { calls, run } = makeRecorder();
    await compile(makeTexPath(), { ...BASE_CONFIG, passes: 3 }, { run });
    assert.equal(calls.filter(c => c.cmd === 'latex').length, 3);
  });

  it('passes -recorder flag to pdflatex and latex', async () => {
    const { calls, run } = makeRecorder();
    await compile(makeTexPath(), BASE_CONFIG, { run });
    const latexCalls = calls.filter(c => c.cmd === 'pdflatex' || c.cmd === 'latex');
    assert.ok(latexCalls.every(c => c.args.includes('-recorder')));
  });

  it('pins the author-selected jobname for every HTML pass', async () => {
    const { calls, run } = makeRecorder();
    await compile(makeTexPath(), BASE_CONFIG, { run });
    const htmlCalls = calls.filter(c => c.cmd === 'latex');
    assert.equal(htmlCalls.length, 2);
    assert.ok(htmlCalls.every(c => c.args.includes('-jobname=stem')));
    assert.ok(htmlCalls.every(c => c.args.at(-1) === tex4htArg('stem')));
  });

  it('passes -f/stem to tex4ht and t4ht', async () => {
    const { calls, run } = makeRecorder();
    await compile(makeTexPath(), BASE_CONFIG, { run });
    assert.ok(calls.find(c => c.cmd === 'tex4ht').args.includes('-f/stem'));
    assert.ok(calls.find(c => c.cmd === 't4ht').args.includes('-f/stem'));
  });

  it('passes the staged texmf in TEXINPUTS to pdflatex and latex', async () => {
    const { calls, run } = makeRecorder();
    await compile(makeTexPath(), BASE_CONFIG, { run });
    const latexCalls = calls.filter(c => c.cmd === 'pdflatex' || c.cmd === 'latex');
    const expected = `${BASE_CONFIG.tex4npmTexmf}//${path.delimiter}`;
    assert.ok(latexCalls.every(c => c.opts.env.TEXINPUTS.startsWith(expected)));
  });

  it('does not pass modified TEXINPUTS to tex4ht or t4ht', async () => {
    const { calls, run } = makeRecorder();
    await compile(makeTexPath(), BASE_CONFIG, { run });
    const tex4htCall = calls.find(c => c.cmd === 'tex4ht');
    const t4htCall = calls.find(c => c.cmd === 't4ht');
    assert.ok(!tex4htCall.opts?.env?.TEXINPUTS);
    assert.ok(!t4htCall.opts?.env?.TEXINPUTS);
  });

  it('reports nonzero TeX passes without aborting recoverable builds', async () => {
    const { calls, run } = makeRecorder();
    const failingRun = async (cmd, args, opts) => {
      const result = await run(cmd, args, opts);
      return cmd === 'pdflatex'
        ? { ...result, exitCode: 1, stdout: '! Undefined control sequence.' }
        : { ...result, exitCode: 0 };
    };
    const { files, latexErrors, latexPassFailures } = await compile(makeTexPath(), BASE_CONFIG, { run: failingRun });
    assert.equal(calls.length, 5);
    assert.deepEqual(latexErrors, ['Undefined control sequence.']);
    assert.equal(latexPassFailures.length, 1);
    assert.match(latexPassFailures[0], /TeX process exited code 1/);
    assert.match(latexPassFailures[0], /PDF pass/);
    assert.ok(files.some(f => f.endsWith('stem.html')));
  });

  it('does not report errors on successful TeX passes', async () => {
    const { run } = makeRecorder();
    const { latexErrors, latexPassFailures } = await compile(makeTexPath(), BASE_CONFIG, {
      run: async (...args) => ({ ...await run(...args), exitCode: 0 }),
    });
    assert.deepEqual(latexErrors, []);
    assert.deepEqual(latexPassFailures, []);
  });

  it('returns files listed in stem.lg', async () => {
    const { run } = makeRecorder();
    const { files } = await compile(makeTexPath(), BASE_CONFIG, { run });
    assert.ok(files.some(f => f.endsWith('stem.html')));
  });
});

// Excerpts of real .log files from MiKTeX 24.1 runs of the commands compile()
// issues. Lines are verbatim, including TeX's 79-column wrapping; unrelated
// lines are left out.

// pdflatex on a page using an undefined macro, $\RR$, on line 9.
const UNDEFINED_LOG = [
  'LaTeX Warning: No \\author given.',
  '',
  'undefined.tex:9: Undefined control sequence.',
  '<recently read> \\RR ',
  '                    ',
  'l.9 The reals are $\\RR',
  '                      $.',
  'The control sequence at the end of the top line',
  "of your error message was never \\def'ed. If you have",
  "misspelled it (e.g., `\\hobx'), type `I' and the correct",
  "spelling (e.g., `I\\hbox'). Otherwise just continue,",
  "and I'll forget about whatever was undefined.",
  '',
].join('\n');

// pdflatex on a page whose line 9 is \input{no-such-file}: a fatal error.
const MISSING_INPUT_LOG = [
  'LaTeX Warning: No \\author given.',
  '',
  '',
  "! LaTeX Error: File `no-such-file.tex' not found.",
  '',
  'Type X to quit or <RETURN> to proceed,',
  'or enter new name. (Default extension: tex)',
  '',
  'Enter file name: ',
  'missing.tex:9: Emergency stop.',
  '<read *> ',
  '         ',
  'l.9 \\input{no-such-file}',
  '                        ^^M',
  '*** (cannot \\read from terminal in nonstop modes)',
  '',
  ' ',
  "Here is how much of TeX's memory you used:",
  ' 1141 hyphenation exceptions out of 8191',
  'missing.tex:9:  ==> Fatal error occurred, no output PDF file produced!',
  '',
].join('\n');

// pdflatex on a page whose \includegraphics names a missing file. Both the
// warning and the error are wrapped at column 79.
const MISSING_FIGURE_LOG = [
  'LaTeX Warning: File `a-figure-with-a-rather-long-file-name-that-is-not-there.pn',
  "g' not found on input line 9.",
  '',
  '',
  'figure.tex:9: Package pdftex.def Error: File `a-figure-with-a-rather-long-file-',
  "name-that-is-not-there.png' not found: using draft setting.",
  '',
  'See the pdftex.def package documentation for explanation.',
  'Type  H <return>  for immediate help.',
  '',
].join('\n');

describe('parseLogErrors', () => {
  it('extracts a file:line error', () => {
    assert.deepEqual(parseLogErrors(UNDEFINED_LOG), [
      'undefined.tex:9: Undefined control sequence.',
    ]);
  });

  it('extracts "! " errors without the "! " prefix', () => {
    assert.deepEqual(parseLogErrors(MISSING_INPUT_LOG), [
      "LaTeX Error: File `no-such-file.tex' not found.",
      'missing.tex:9: Emergency stop.',
    ]);
  });

  it('rejoins an error wrapped at column 79 and ignores warnings', () => {
    assert.deepEqual(parseLogErrors(MISSING_FIGURE_LOG), [
      'figure.tex:9: Package pdftex.def Error: File ' +
        "`a-figure-with-a-rather-long-file-name-that-is-not-there.png' not found: " +
        'using draft setting.',
    ]);
  });

  it('rejoins a file:line prefix that fills the whole first line', () => {
    const prefix = 'C:\\Users\\alice\\AppData\\Local\\Programs\\MiKTeX\\tex/latex/sagetex\\sagetex.sty:78: ';
    assert.equal(prefix.length, 79);
    assert.deepEqual(parseLogErrors(`${prefix}\nEmergency stop.\n`), [
      `${prefix}Emergency stop.`,
    ]);
  });

  it('accepts the ./file.tex:N: form TeX Live prints', () => {
    assert.deepEqual(
      parseLogErrors('./sub/page.tex:12: Missing $ inserted.\n'),
      ['./sub/page.tex:12: Missing $ inserted.']
    );
  });

  it('handles CRLF line endings', () => {
    assert.deepEqual(parseLogErrors(UNDEFINED_LOG.replace(/\n/g, '\r\n')), [
      'undefined.tex:9: Undefined control sequence.',
    ]);
  });

  it('returns nothing for a log without errors', () => {
    assert.deepEqual(parseLogErrors('LaTeX Warning: No \\author given.\n\nOutput written on page.dvi (1 page).\n'), []);
  });
});

describe('compile LaTeX error reporting', () => {
  let dir;
  before(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'tex4npm-latex-errors-'));
    await writeFile(path.join(dir, 'stem.lg'), 'File: stem.html\n');
  });
  after(() => rm(dir, { recursive: true, force: true }));

  const texPath = () => path.join(dir, 'stem.tex');

  // Fake TeX: the Nth pdflatex/latex pass exits with exitCodes[N] and, as
  // under nonstopmode, writes logs[N] to stem.log. tex4ht and t4ht succeed.
  function fakeLatex(exitCodes, logs = []) {
    let pass = 0;
    return async cmd => {
      if (cmd !== 'pdflatex' && cmd !== 'latex') return { exitCode: 0 };
      const i = pass++;
      if (logs[i] !== undefined) await writeFile(path.join(dir, 'stem.log'), logs[i]);
      return { exitCode: exitCodes[i] ?? 0 };
    };
  }

  it('returns no errors when every pass exits 0, whatever stem.log says', async () => {
    await writeFile(path.join(dir, 'stem.log'), UNDEFINED_LOG);
    const { latexErrors } = await compile(texPath(), BASE_CONFIG, { run: fakeLatex([0, 0, 0]) });
    assert.deepEqual(latexErrors, []);
  });

  it('returns the errors in stem.log when a pass exits non-zero', async () => {
    const run = fakeLatex([1, 0, 0], [UNDEFINED_LOG, 'clean\n', 'clean\n']);
    const { latexErrors } = await compile(texPath(), BASE_CONFIG, { run });
    assert.deepEqual(latexErrors, ['undefined.tex:9: Undefined control sequence.']);
  });

  it('reports an error repeated by several passes once', async () => {
    const run = fakeLatex([1, 1, 1], [MISSING_INPUT_LOG, MISSING_INPUT_LOG, MISSING_INPUT_LOG]);
    const { latexErrors } = await compile(texPath(), BASE_CONFIG, { run });
    assert.deepEqual(latexErrors, [
      "LaTeX Error: File `no-such-file.tex' not found.",
      'missing.tex:9: Emergency stop.',
    ]);
  });

  it('falls back to the exit code when stem.log has no error lines', async () => {
    const run = fakeLatex([0, 1, 0], ['clean\n', 'clean\n', 'clean\n']);
    const { latexErrors } = await compile(texPath(), BASE_CONFIG, { run });
    assert.deepEqual(latexErrors, ['latex exited with code 1']);
  });

  it('attaches the LaTeX errors to the error thrown when tex4ht fails', async () => {
    const latex = fakeLatex([1, 1, 1], [MISSING_INPUT_LOG, MISSING_INPUT_LOG, MISSING_INPUT_LOG]);
    const run = async (cmd, ...rest) => {
      if (cmd === 'tex4ht') throw new Error("tex4ht: Can't find/open file `stem.dvi'");
      return latex(cmd, ...rest);
    };
    await assert.rejects(compile(texPath(), BASE_CONFIG, { run }), err => {
      assert.match(err.message, /stem\.dvi/);
      assert.deepEqual(err.latexErrors, [
        "LaTeX Error: File `no-such-file.tex' not found.",
        'missing.tex:9: Emergency stop.',
      ]);
      return true;
    });
  });
});

describe('compile with a real pdflatex', () => {
  let dir;
  before(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), 'tex4npm-real-latex-'));
    await writeFile(
      path.join(dir, 'undefined.tex'),
      '\\documentclass{article}\n\\begin{document}\nThe reals are $\\RR$.\n\\end{document}\n'
    );
  });
  after(() => rm(dir, { recursive: true, force: true }));

  // Only pdflatex runs for real (skipped without a TeX installation); the
  // tex4ht latex passes and tex4ht itself are faked.
  it('reports an undefined control sequence from the real .log', async t => {
    const probe = await execa('pdflatex', ['--version'], { reject: false });
    if (probe.failed || probe.exitCode !== 0) return t.skip('pdflatex is not installed');

    const run = async (cmd, args, opts) => {
      if (cmd === 'pdflatex') return execa(cmd, args, opts);
      if (cmd === 'tex4ht') await writeFile(path.join(dir, 'undefined.lg'), 'File: undefined.html\n');
      return { exitCode: 0 };
    };
    const { latexErrors } = await compile(path.join(dir, 'undefined.tex'), BASE_CONFIG, { run });
    assert.equal(latexErrors.length, 1);
    assert.match(latexErrors[0], /^(\.\/)?undefined\.tex:3: Undefined control sequence\.$/);
  });
});
