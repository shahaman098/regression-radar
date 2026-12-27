import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const src = new URL('../src/', import.meta.url);

// app.js needs a browser, so the other tests never load it. These catch a page that cannot start.
test('every script in src can be read by the browser', () => {
  for (const name of readdirSync(src).filter((file) => file.endsWith('.js'))) {
    execFileSync(process.execPath, ['--check', fileURLToPath(new URL(name, src))], { stdio: 'pipe' });
  }
});

test('app.js only imports names that the other files export', async () => {
  const code = readFileSync(new URL('app.js', src), 'utf8');
  const imports = [...code.matchAll(/import \{([^}]+)\} from '\.\/([^']+)'/g)];
  assert.ok(imports.length > 4);
  for (const [, names, file] of imports) {
    const module = await import(new URL(file, src));
    for (const name of names.split(',').map((part) => part.trim()).filter(Boolean)) {
      assert.ok(name in module, `${file} does not export ${name}`);
    }
  }
});
