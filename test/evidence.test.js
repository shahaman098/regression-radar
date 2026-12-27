import test from 'node:test';
import assert from 'node:assert/strict';
import { sentences, sharedWords } from '../src/evidence.js';

test('sentences drops short fragments and keeps lines and sentences', () => {
  const text = 'Too short.\nThis line is long enough to keep.\nAnother line with enough words here!';
  assert.deepEqual(sentences(text), [
    'This line is long enough to keep.',
    'Another line with enough words here!',
  ]);
});

test('sentences returns at most 8 items', () => {
  const line = 'This is one complete sentence with plenty of words.';
  const list = sentences(Array.from({ length: 20 }, () => line).join(' '));
  assert.equal(list.length, 8);
  for (const item of list) assert.ok(item.length >= 15 && item.length <= 220);
});

test('sentences splits long text into pieces no longer than 220 characters', () => {
  const long = Array.from({ length: 80 }, (_, i) => `word${i}`).join(' ') + '.';
  assert.ok(long.length > 220);
  const list = sentences(long);
  assert.ok(list.length > 1);
  assert.ok(list.length <= 8);
  for (const item of list) assert.ok(item.length >= 15 && item.length <= 220);
});

test('sharedWords keeps words from a as written, drops stop words, and caps at 8', () => {
  const words = sharedWords(
    'The Login fails after PasswordObfuscator update.',
    'password changed during login, and the update failed'
  );
  assert.ok(words.includes('Login'));
  assert.ok(words.includes('PasswordObfuscator'));
  assert.ok(words.includes('update'));
  assert.ok(!words.includes('The'));
  assert.ok(!words.includes('after'));
  assert.ok(words.length <= 8);

  const many = sharedWords(
    'alpha beta gamma delta epsilon zeta eta theta iota kappa',
    'alpha beta gamma delta epsilon zeta eta theta iota kappa'
  );
  assert.equal(many.length, 8);
});

test('sentences drops stack trace lines and code-like lines', () => {
  const text = [
    'The fetcher fails when the offset moves past the log end.',
    'at kafka.server.AbstractFetcherThread.processFetchRequest(AbstractFetcherThread.scala:335)',
    'at org.apache.Foo.bar',
    'org.foo.Bar$$anonfun$apply$1.apply(Bar.scala:10)',
    'Failed in com.foo.Bar.baz(Bar.java:12) and com.foo.Bar.qux(Bar.java:13).',
    'if(x){return(x+1);} // ???',
  ].join('\n');
  assert.deepEqual(sentences(text), [
    'The fetcher fails when the offset moves past the log end.',
  ]);
});

test('sentences keeps the title as a candidate even when it looks like code or is short', () => {
  assert.deepEqual(sentences('', { title: 'Tiny' }), ['Tiny']);
  const list = sentences('if(x){return(x+1);} // ???\nThe real body sentence is long enough.', {
    title: 'at com.foo.Bar.baz(Bar.java:10)',
  });
  assert.deepEqual(list, [
    'at com.foo.Bar.baz(Bar.java:10)',
    'The real body sentence is long enough.',
  ]);
});
