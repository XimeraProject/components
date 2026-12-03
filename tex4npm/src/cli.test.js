import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'fs/promises';
import os from 'os';
import path from 'path';
import { program, compileBatch } from './cli.js';
import { resolveConfig } from './config.js';

describe('program command structure', () => {
  it('is named tex4npm', () => {
    assert.equal(program.name(), 'tex4npm');
  });

  it('registers build, watch, and clean commands', () => {
    const names = program.commands.map(c => c.name());
    assert.ok(names.includes('build'), 'missing build');
    assert.ok(names.includes('watch'), 'missing watch');
    assert.ok(names.includes('clean'), 'missing clean');
  });

  it('each command has a description', () => {
    for (const cmd of program.commands) {
      assert.ok(cmd.description().length > 0, `${cmd.name()} has no description`);
    }
  });
});

describe('compileBatch error handling', () => {
  let root, outDir, config;

  before(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'tex4npm-cli-'));
    outDir = path.join(root, 'dist');
    await mkdir(outDir, { recursive: true });
    config = resolveConfig({ root, outDir }, root);
  });

  after(() => rm(root, { recursive: true, force: true }));

  it('returns errors instead of throwing when a file fails to compile', async () => {
    // compile() will fail: the tex file does not exist so pdflatex (or execa)
    // will throw. compileBatch must catch it and return the error.
    const errors = await compileBatch([path.join(root, 'ghost.tex')], config);
    assert.ok(errors.length > 0, 'expected at least one error');
    assert.equal(errors[0].file, path.join(root, 'ghost.tex'));
    assert.ok(errors[0].err instanceof Error);
  });

  it('continues compiling remaining files after one fails', async () => {
    const compiled = [];
    // Inject a fake compileBatch-like loop by passing two files;
    // the second will also fail but both should be attempted.
    const errors = await compileBatch(
      [path.join(root, 'a.tex'), path.join(root, 'b.tex')],
      config
    );
    // Both non-existent files should produce errors, not stop at the first.
    assert.equal(errors.length, 2);
  });
});

describe('compileBatch LaTeX error reporting', () => {
  let root, config;

  before(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'tex4npm-cli-latex-'));
    config = resolveConfig({ root, outDir: path.join(root, 'dist') }, root);
  });

  after(() => rm(root, { recursive: true, force: true }));

  // Fake TeX for page.tex: pdflatex exits 1 with an undefined control sequence
  // in page.log, as nonstopmode does, but the later passes still produce the
  // page unless tex4htFails.
  function fakeTex({ tex4htFails = false } = {}) {
    return async (cmd, args, { cwd }) => {
      const file = ext => path.join(cwd, `page.${ext}`);
      if (cmd === 'pdflatex') {
        await writeFile(file('log'), 'page.tex:3: Undefined control sequence.\n');
        return { exitCode: 1 };
      }
      if (cmd === 'latex') await writeFile(file('fls'), `PWD ${cwd}\n`);
      if (cmd === 'tex4ht') {
        if (tex4htFails) throw new Error("tex4ht: Can't find/open file `page.dvi'");
        await writeFile(file('html'), '<html><head></head><body><p>page</p></body></html>');
        await writeFile(file('lg'), 'File: page.html\n');
      }
      return { exitCode: 0 };
    };
  }

  // Run compileBatch with console output captured per stream.
  async function capture(t, texFiles, run) {
    const out = {};
    for (const stream of ['log', 'warn', 'error']) {
      out[stream] = [];
      t.mock.method(console, stream, line => out[stream].push(line));
    }
    const errors = await compileBatch(texFiles, config, [], { run });
    return { errors, out };
  }

  it('prints ⚠ and the LaTeX errors instead of ✓, and still builds the page', async t => {
    const { errors, out } = await capture(t, [path.join(root, 'page.tex')], fakeTex());
    assert.deepEqual(errors, []);
    assert.ok(!out.log.some(line => line.includes('✓')), 'file must not be marked ✓');
    assert.deepEqual(out.warn, [
      '  ⚠ page.tex: built with LaTeX errors',
      `    ⚠ TeX process exited code 1: ${path.join(root, 'page.tex')} (pdflatex, PDF pass)`,
      '    ⚠ page.tex:3: Undefined control sequence.',
    ]);
  });

  it('prints the LaTeX errors under ✗ when no page could be built', async t => {
    const { errors, out } = await capture(
      t, [path.join(root, 'page.tex')], fakeTex({ tex4htFails: true })
    );
    assert.equal(errors.length, 1);
    assert.deepEqual(errors[0].err.latexErrors, ['page.tex:3: Undefined control sequence.']);
    assert.deepEqual(out.error, [
      "  ✗ page.tex: tex4ht: Can't find/open file `page.dvi'",
      `    ⚠ TeX process exited code 1: ${path.join(root, 'page.tex')} (pdflatex, PDF pass)`,
      '    ⚠ page.tex:3: Undefined control sequence.',
    ]);
  });
});
