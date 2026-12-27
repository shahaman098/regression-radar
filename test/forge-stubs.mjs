// Lets the tests run the real src/jira.js, src/rovo.js and src/index.js against a fake Jira
// and a fake model: resolves extensionless imports and swaps the Forge packages.
import { registerHooks } from 'node:module';

const STUBS = {
  '@forge/api': `
    const req = (who) => ({ requestJira: async (path, options = {}) => {
      const r = await globalThis.fakeJira(path, options, who);
      return { ok: r.status < 400, status: r.status, text: async () => (r.body === undefined ? '' : JSON.stringify(r.body)) };
    } });
    export default { asApp: () => req('app'), asUser: () => req('user') };
    export const route = (s, ...v) => s.reduce((a, t, i) => a + t + (i < v.length ? encodeURIComponent(v[i]) : ''), '');`,
  '@forge/llm': 'export const chat = (p) => globalThis.fakeChat(p);',
  '@forge/resolver': 'export default class { constructor() { this.d = {}; } define(k, f) { this.d[k] = f; } getDefinitions() { return this.d; } }'
};

registerHooks({
  resolve(specifier, context, next) {
    if (STUBS[specifier]) return { url: `data:text/javascript,${encodeURIComponent(STUBS[specifier])}`, shortCircuit: true };
    if (specifier.startsWith('./') && !/\.\w+$/.test(specifier)) return next(`${specifier}.js`, context);
    return next(specifier, context);
  }
});
