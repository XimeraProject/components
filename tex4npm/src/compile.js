import { execa } from 'execa';
import { readFile } from 'fs/promises';
import path from 'path';
import { parseLgFile } from './artifacts.js';

const TEX_CONFIG = 'ximera,charset=utf-8,-css';
const TEX4HT_OPTIONS = ['-cunihtf', '-utf8'];
const LATEX_FLAGS = [
  '-recorder',
  '-interaction=nonstopmode',
  '-shell-escape',
  '-file-line-error',
];

// Modern make4ht startup: load tex4ht before the document class so its
// package hooks apply to packages loaded by the class as well.
const TEX4HT_PREAMBLE =
  '\\makeatletter\\def\\HCode{\\futurelet\\HCode\\HChar}' +
  '\\def\\HChar{\\ifx"\\HCode\\def\\HCode"##1"{\\Link##1}\\expandafter\\HCode\\else\\expandafter\\Link\\fi}' +
  '\\def\\Link#1.a.b.c.{\\let\\HCode\\documentstyle\\def\\documentstyle{\\let\\documentstyle\\HCode\\expandafter' +
  '\\def\\csname tex4ht\\endcsname{#1,html}\\def\\HCode####1{\\documentstyle[tex4ht,}' +
  '\\@ifnextchar[{\\HCode}{\\documentstyle[tex4ht]}}\\RequirePackage[#1,html]{tex4ht}}\\makeatother\\HCode ';

// Build the single latex argument that injects tex4ht.sty and inputs the file.
export function tex4htArg(stem) {
  return `${TEX4HT_PREAMBLE}${TEX_CONFIG}.a.b.c.\\input{${stem}}`;
}

// Build the TEXINPUTS value that prepends the staged .sty files.
// kpathsea separates search-path entries with the platform's path delimiter:
// ':' on POSIX, ';' on Windows.
export function makeTexInputs(tex4npmTexmf, delimiter = path.delimiter) {
  const existing = process.env.TEXINPUTS ?? '';
  return `${tex4npmTexmf}//${delimiter}${existing}`;
}


// Compile a single .tex file through the full pipeline:
//   pdflatex → latex×passes → tex4ht → t4ht
//
// Returns artifacts and structured recoverable TeX diagnostics.
//
// run: injectable subprocess executor (defaults to execa). Tests pass a
// recording fake to verify the call sequence without spawning real processes.
export async function compile(texPath, config, { run = execa } = {}) {
  const dir = path.dirname(texPath);
  const stem = path.basename(texPath, '.tex');

  // Only latex/pdflatex need the augmented TEXINPUTS to find staged .sty files.
  // tex4ht and t4ht use their own search paths and must not get a modified env.
  const latexEnv = { ...process.env, TEXINPUTS: makeTexInputs(config.tex4npmTexmf) };
  // Avoid wrapping long staged package paths across multiple diagnostic lines.
  if (!latexEnv.max_print_line) latexEnv.max_print_line = '1000';
  // latex may exit nonzero on recoverable errors under -interaction=nonstopmode; reject:false
  // lets us continue. If no .dvi is produced, tex4ht will fail with a real error.
  const latexOpts = { cwd: dir, env: latexEnv, reject: false };
  const tex4htOpts = { cwd: dir };

  // Collect each failing pass's log before the next pass overwrites it.
  // Keep unique error lines, but retain which passes failed.
  const latexErrors = new Set();
  const latexPassFailures = [];
  const diagnostics = () => ({ latexErrors: [...latexErrors], latexPassFailures });
  async function runLatex(command, args, pass) {
    const result = await run(command, args, latexOpts);
    const output = [result.stdout, result.stderr].filter(Boolean).join('\n');
    if (process.env.XM_TEX_DIAGNOSTICS === 'full') {
      console.log('TeX transcript: ' + texPath + ' (' + command + ', ' + pass + ')\n' + output);
    }
    if (!result.exitCode && !result.signal && !result.failed) return result;
    const status = result.signal ? 'signal ' + result.signal : 'code ' + result.exitCode;
    latexPassFailures.push('TeX process exited ' + status + ': ' + texPath + ' (' + command + ', ' + pass + ')');
    const width = Number(latexEnv.max_print_line) || 79;
    const errors = await readLogErrors(path.join(dir, stem + '.log'), width);
    // Child TeX errors may appear in stdout without appearing in the parent log.
    const combined = [...errors, ...parseLogErrors(output, width)];
    if (combined.length === 0) combined.push(command + ' exited with ' + status);
    for (const error of combined) latexErrors.add(error);
    return result;
  }

  const pdflatexArg =
    `\\PassOptionsToClass{tikzexport}{ximera}` +
    `\\PassOptionsToClass{xake}{ximera}` +
    `\\PassOptionsToClass{xake}{xourse}` +
    `\\nonstopmode\\input{${stem}}`;

  try {
    // Keep the verified startup and author-selected jobname.
    await runLatex('pdflatex', [...LATEX_FLAGS, pdflatexArg], 'PDF pass');
    const htmlFlags = [...LATEX_FLAGS, '-jobname=' + stem];
    for (let i = 0; i < config.passes; i++) {
      await runLatex('latex', [...htmlFlags, tex4htArg(stem)], 'HTML pass ' + (i + 1));
    }
    await run('tex4ht', ['-f/' + stem, ...TEX4HT_OPTIONS], tex4htOpts);
    const files = await parseLgFile(path.join(dir, stem + '.lg'), dir);
    await run('t4ht', ['-f/' + stem], tex4htOpts);
    return { files, ...diagnostics() };
  } catch (err) {
    Object.assign(err, diagnostics());
    throw err;
  }

}

// TeX wraps log lines at max_print_line, 79 columns by default in both
// TeX Live and MiKTeX.
const LOG_WRAP_LENGTH = 79;

// Extract error messages from a .log written with -file-line-error: lines of
// the form "file:line: message" and "! message" (the "! " is dropped).
export function parseLogErrors(log, wrapLength = LOG_WRAP_LENGTH) {
  // Rejoin wrapped lines first, so long paths and messages are matched whole.
  const lines = [];
  let wrapped = false;
  for (const line of log.split(/\r?\n/)) {
    if (wrapped && !/^.+:\d+: |^! /.test(line)) lines[lines.length - 1] += line;
    else lines.push(line);
    wrapped = line.length === wrapLength;
  }

  return lines
    .filter(line => /^.+:\d+: |^! /.test(line))
    // pdfTeX's "==> Fatal error occurred" only restates the error before it.
    .filter(line => !line.includes('==> Fatal error occurred'))
    .map(line => line.replace(/^! /, '').trim());
}

async function readLogErrors(logPath, wrapLength) {
  try {
    return parseLogErrors(await readFile(logPath, 'utf8'), wrapLength);
  } catch {
    return [];
  }
}

