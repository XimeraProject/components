import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'fs/promises';
import os from 'os';
import path from 'path';
import { PutObjectCommand, ListObjectsV2Command, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { deploy, s3Key } from './deploy.js';

// In-memory stand-in for S3Client that records every request. It reproduces
// the S3 behaviour deploy() depends on: ListObjectsV2 treats Prefix as a plain
// string prefix (not a path segment) and paginates its results.
function makeFakeS3(existingKeys = [], { pageSize = 1000 } = {}) {
  const objects = new Set(existingKeys);
  const puts = [];
  const lists = [];
  const deleteBatches = [];

  const send = async command => {
    const input = command.input;
    if (command instanceof PutObjectCommand) {
      puts.push(input);
      objects.add(input.Key);
      return {};
    }
    if (command instanceof ListObjectsV2Command) {
      lists.push(input);
      const matching = [...objects].filter(k => k.startsWith(input.Prefix ?? '')).sort();
      const start = Number(input.ContinuationToken ?? 0);
      const end = start + pageSize;
      return {
        Contents: matching.slice(start, end).map(Key => ({ Key })),
        IsTruncated: end < matching.length,
        NextContinuationToken: end < matching.length ? String(end) : undefined,
      };
    }
    if (command instanceof DeleteObjectsCommand) {
      const keys = input.Delete.Objects.map(o => o.Key);
      deleteBatches.push(keys);
      for (const key of keys) objects.delete(key);
      return {};
    }
    throw new Error(`unexpected command ${command.constructor.name}`);
  };

  return {
    send,
    objects,
    puts,
    lists,
    deleteBatches,
    get putKeys() { return puts.map(p => p.Key).sort(); },
    get deleted() { return deleteBatches.flat().sort(); },
  };
}

describe('s3Key', () => {
  it('joins the prefix and the relative path with "/"', () => {
    assert.equal(s3Key('calc', 'index.html'), 'calc/index.html');
  });

  it('returns the relative path unchanged when there is no prefix', () => {
    assert.equal(s3Key('', 'index.html'), 'index.html');
  });

  it('converts Windows path separators to "/"', () => {
    assert.equal(s3Key('calc', 'ch1\\img\\fig.svg', path.win32.sep), 'calc/ch1/img/fig.svg');
    assert.equal(s3Key('', 'ch1\\sec1.html', path.win32.sep), 'ch1/sec1.html');
  });

  it('keeps POSIX relative paths as they are', () => {
    assert.equal(s3Key('calc', 'ch1/sec1.html', path.posix.sep), 'calc/ch1/sec1.html');
  });
});

describe('deploy', () => {
  let outDir;
  const LOCAL_FILES = ['ch1/img/fig.svg', 'ch1/sec1.html', 'index.html'];

  before(async () => {
    outDir = await mkdtemp(path.join(os.tmpdir(), 'tex4npm-deploy-'));
    await mkdir(path.join(outDir, 'ch1', 'img'), { recursive: true });
    await writeFile(path.join(outDir, 'index.html'), '<html></html>');
    await writeFile(path.join(outDir, 'ch1', 'sec1.html'), '<html></html>');
    await writeFile(path.join(outDir, 'ch1', 'img', 'fig.svg'), '<svg/>');
  });
  after(() => rm(outDir, { recursive: true, force: true }));

  describe('uploads', () => {
    it('uses "/"-separated keys for nested files', async () => {
      const s3 = makeFakeS3();
      await deploy(outDir, 'bucket', { client: s3 });
      assert.deepEqual(s3.putKeys, LOCAL_FILES);
    });

    it('puts every key under the prefix', async () => {
      const s3 = makeFakeS3();
      await deploy(outDir, 'bucket', { prefix: 'calc', client: s3 });
      assert.deepEqual(s3.putKeys, LOCAL_FILES.map(f => `calc/${f}`));
    });

    it('accepts a multi-segment prefix', async () => {
      const s3 = makeFakeS3();
      await deploy(outDir, 'bucket', { prefix: 'courses/calc', client: s3 });
      assert.deepEqual(s3.putKeys, LOCAL_FILES.map(f => `courses/calc/${f}`));
    });

    it('ignores trailing slashes on the prefix', async () => {
      for (const prefix of ['calc/', 'calc//']) {
        const s3 = makeFakeS3();
        await deploy(outDir, 'bucket', { prefix, client: s3 });
        assert.deepEqual(s3.putKeys, LOCAL_FILES.map(f => `calc/${f}`));
      }
    });

    it('sends the bucket and a content type with each upload', async () => {
      const s3 = makeFakeS3();
      await deploy(outDir, 'my-bucket', { client: s3 });
      assert.ok(s3.puts.every(p => p.Bucket === 'my-bucket'));
      const byKey = Object.fromEntries(s3.puts.map(p => [p.Key, p.ContentType]));
      assert.equal(byKey['index.html'], 'text/html; charset=utf-8');
      assert.equal(byKey['ch1/img/fig.svg'], 'image/svg+xml');
    });

    it('reports each uploaded key and returns the counts', async () => {
      const s3 = makeFakeS3();
      const reported = [];
      const result = await deploy(outDir, 'bucket', {
        prefix: 'calc',
        client: s3,
        onUpload: key => reported.push(key),
      });
      assert.deepEqual(reported.sort(), LOCAL_FILES.map(f => `calc/${f}`));
      assert.deepEqual(result, { uploaded: 3, deleted: 0 });
    });

    it('rejects a prefix made only of slashes without sending anything', async () => {
      const s3 = makeFakeS3(['other/index.html']);
      await assert.rejects(
        deploy(outDir, 'bucket', { prefix: '/', delete: true, client: s3 }),
        /Invalid prefix/
      );
      assert.equal(s3.puts.length, 0);
      assert.equal(s3.lists.length, 0);
      assert.deepEqual(s3.deleted, []);
    });

    it('throws when outDir does not exist', async () => {
      const s3 = makeFakeS3();
      await assert.rejects(
        deploy(path.join(outDir, 'missing'), 'bucket', { client: s3 }),
        /does not exist/
      );
      assert.equal(s3.puts.length, 0);
    });
  });

  describe('delete: true', () => {
    it('does not list or delete anything unless delete is set', async () => {
      const s3 = makeFakeS3(['calc/old.html']);
      await deploy(outDir, 'bucket', { prefix: 'calc', client: s3 });
      assert.equal(s3.lists.length, 0);
      assert.deepEqual(s3.deleted, []);
      assert.ok(s3.objects.has('calc/old.html'));
    });

    it('removes stale objects under the prefix and keeps the uploaded ones', async () => {
      const s3 = makeFakeS3(['calc/old.html', 'calc/ch1/removed.html', 'calc/index.html']);
      const result = await deploy(outDir, 'bucket', { prefix: 'calc', delete: true, client: s3 });
      assert.deepEqual(s3.deleted, ['calc/ch1/removed.html', 'calc/old.html']);
      assert.deepEqual([...s3.objects].sort(), LOCAL_FILES.map(f => `calc/${f}`));
      assert.deepEqual(result, { uploaded: 3, deleted: 2 });
    });

    it('leaves other deployments whose names start with the prefix alone', async () => {
      const neighbours = [
        'calc',
        'calc.html',
        'calc2/ch1/sec1.html',
        'calc2/index.html',
        'calculus/index.html',
      ];
      const s3 = makeFakeS3(['calc/old.html', ...neighbours]);
      await deploy(outDir, 'bucket', { prefix: 'calc', delete: true, client: s3 });

      assert.deepEqual(s3.lists.map(l => l.Prefix), ['calc/']);
      assert.deepEqual(s3.deleted, ['calc/old.html']);
      for (const key of neighbours) assert.ok(s3.objects.has(key), `${key} was deleted`);
    });

    it('scopes deletion the same way when the prefix has a trailing slash', async () => {
      const s3 = makeFakeS3(['calc/old.html', 'calc2/index.html']);
      await deploy(outDir, 'bucket', { prefix: 'calc/', delete: true, client: s3 });
      assert.deepEqual(s3.lists.map(l => l.Prefix), ['calc/']);
      assert.deepEqual(s3.deleted, ['calc/old.html']);
      assert.ok(s3.objects.has('calc2/index.html'));
    });

    it('scopes deletion to the last segment of a multi-segment prefix', async () => {
      const neighbours = ['courses/calc2/index.html', 'courses/index.html', 'calc/index.html'];
      const s3 = makeFakeS3(['courses/calc/old.html', ...neighbours]);
      await deploy(outDir, 'bucket', { prefix: 'courses/calc', delete: true, client: s3 });
      assert.deepEqual(s3.deleted, ['courses/calc/old.html']);
      for (const key of neighbours) assert.ok(s3.objects.has(key), `${key} was deleted`);
    });

    it('removes backslash keys left behind under the prefix', async () => {
      const s3 = makeFakeS3(['calc/ch1\\sec1.html']);
      await deploy(outDir, 'bucket', { prefix: 'calc', delete: true, client: s3 });
      assert.deepEqual(s3.deleted, ['calc/ch1\\sec1.html']);
      assert.ok(s3.objects.has('calc/ch1/sec1.html'));
    });

    it('syncs the whole bucket when no prefix is given', async () => {
      const s3 = makeFakeS3(['old.html', 'ch1/removed.html']);
      await deploy(outDir, 'bucket', { delete: true, client: s3 });
      assert.deepEqual(s3.lists.map(l => l.Prefix), [undefined]);
      assert.deepEqual(s3.deleted, ['ch1/removed.html', 'old.html']);
      assert.deepEqual([...s3.objects].sort(), LOCAL_FILES);
    });

    it('follows pagination and deletes in batches of at most 1000', async () => {
      const stale = Array.from({ length: 2500 }, (_, i) => `calc/stale/${String(i).padStart(4, '0')}.html`);
      const neighbours = Array.from({ length: 1500 }, (_, i) => `calc2/page${i}.html`);
      const s3 = makeFakeS3([...stale, ...neighbours]);
      const result = await deploy(outDir, 'bucket', { prefix: 'calc', delete: true, client: s3 });

      assert.equal(s3.lists.length, 3);
      assert.ok(s3.lists.every(l => l.Prefix === 'calc/'));
      assert.deepEqual(s3.deleteBatches.map(b => b.length), [1000, 1000, 500]);
      assert.deepEqual(s3.deleted, stale);
      assert.equal(result.deleted, 2500);
      for (const key of neighbours) assert.ok(s3.objects.has(key), `${key} was deleted`);
    });
  });
});
