// "PasswordObfuscator" also counts as "password" and "obfuscator".
function splitCamel(raw) {
  return (raw.match(/\b[A-Za-z]*[a-z][A-Z][A-Za-z]*\b/g) || []).map((t) => t.replace(/([a-z])([A-Z])/g, '$1 $2')).join(' ');
}

export function normalise(text) {
  const raw = String(text || '');
  return `${raw} ${splitCamel(raw)}`.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

// Light suffix stripping so "obfuscate", "obfuscated", "obfuscation" and
// "obfuscator" all meet at "obfusc".
const SUFFIXES = ['ations', 'ation', 'ators', 'ator', 'ated', 'ates', 'ate', 'ing', 'ed', 'es', 's'];
export function stem(w) {
  for (const suf of SUFFIXES) {
    if (w.endsWith(suf) && w.length - suf.length >= 4 && !(suf === 's' && w.endsWith('ss'))) return w.slice(0, -suf.length);
  }
  return w;
}

