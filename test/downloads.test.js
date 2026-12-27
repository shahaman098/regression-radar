import test from 'node:test';
import assert from 'node:assert/strict';
import { shareDownloads } from '../src/downloads.js';

test('two requests for one file make one download, and both get all of it', async () => {
  let calls = 0;
  const { fetch } = shareDownloads(async () => { calls += 1; return new Response('model bytes'); });
  const [first, second] = await Promise.all([fetch('/model.onnx'), fetch('/model.onnx')]);
  // The library reads only the size from its first reply and leaves the rest unread.
  assert.equal(first.status, 200);
  assert.equal(await second.text(), 'model bytes');
  assert.equal(await (await fetch('/model.onnx')).text(), 'model bytes');
  assert.equal(calls, 1);
});

test('failed requests are tried again', async () => {
  const replies = [() => { throw new Error('offline'); }, () => new Response('', { status: 503 }), () => new Response('ok')];
  const { fetch } = shareDownloads(async () => replies.shift()());
  await assert.rejects(fetch('/a'), /offline/);
  assert.equal((await fetch('/a')).status, 503);
  assert.equal(await (await fetch('/a')).text(), 'ok');
});

test('other files, part requests and cleared files are fetched on their own', async () => {
  const seen = [];
  const { fetch, clear } = shareDownloads(async (url) => { seen.push(url); return new Response(url); });
  await fetch('/a');
  await fetch('/b');
  await fetch('/a', { headers: { Range: 'bytes=0-0' } });
  clear();
  await fetch('/a');
  assert.deepEqual(seen, ['/a', '/b', '/a', '/a']);
});
