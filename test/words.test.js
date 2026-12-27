import test from 'node:test';
import assert from 'node:assert/strict';
import { normalise, stem } from '../src/words.js';

test('normalise splits camel case and lowercases', () => {
  assert.equal(normalise('PasswordObfuscator fails!'), 'passwordobfuscator fails password obfuscator');
});

test('stem meets related suffixes at the same stem', () => {
  assert.equal(stem('obfuscate'), 'obfusc');
  assert.equal(stem('obfuscated'), 'obfusc');
  assert.equal(stem('obfuscation'), 'obfusc');
  assert.equal(stem('obfuscator'), 'obfusc');
  assert.equal(stem('password'), 'password');
});

