import { normalise, stem } from './words.js';

const STOP = new Set(
  'a an and are as at be but by can do does for from has have how i if in into is it its me my no not of on or our so that the their then there these they this to was we were what when where which while who why will with you your after before just also still cannot cant dont doesnt wont please get got issue bug error fails failing failed when fix fixed fixes flaky test tests failure upgrade cve regression regressed broken works working'.split(' ')
);

const MAX_SENTENCES = 8;
const MIN_LENGTH = 15;
const MAX_LENGTH = 220;

function chunkLong(text) {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  if (clean.length <= MAX_LENGTH) return clean.length >= MIN_LENGTH ? [clean] : [];
  const pieces = [];
  let current = '';
  const flush = () => {
    if (current.length >= MIN_LENGTH) pieces.push(current);
    current = '';
  };
  for (const word of clean.split(' ')) {
    if (word.length > MAX_LENGTH) {
      flush();
      for (let i = 0; i < word.length; i += MAX_LENGTH) {
        const part = word.slice(i, i + MAX_LENGTH);
        if (part.length >= MIN_LENGTH) pieces.push(part);
      }
      continue;
    }
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= MAX_LENGTH) {
      current += ` ${word}`;
    } else {
      flush();
      current = word;
    }
  }
  flush();
  return pieces;
}

const FRAME = /\.\w+\(\w+\.(java|scala|js|ts|py|kt|cs|go|rb):\d+\)/g;
const AT_FRAME = /^at\s+[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)+/;

function looksLikeFrame(text) {
  if (text.includes('$$')) return true;
  const matches = text.match(FRAME);
  if (matches && matches.length >= 2) return true;
  return AT_FRAME.test(text);
}

function enoughLetters(text) {
  let count = 0;
  for (const ch of text) {
    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z') || ch === ' ') count += 1;
  }
  return count * 2 >= text.length;
}

// Sentences or lines between 15 and 220 characters, at most 8. Stack frames
// and code-like lines are dropped. A supplied title is always kept first.
export function sentences(text, options) {
  const found = [];
  const title = typeof options === 'string' ? options : options?.title;
  if (title !== undefined && title !== null) {
    const cleanTitle = String(title).replace(/\s+/g, ' ').trim();
    if (cleanTitle) {
      const titlePieces = cleanTitle.length <= MAX_LENGTH
        ? [cleanTitle]
        : chunkLong(cleanTitle);
      for (const piece of titlePieces) {
        found.push(piece);
        if (found.length >= MAX_SENTENCES) return found;
      }
    }
  }
  const raw = String(text ?? '').replace(/\r\n?/g, '\n');
  for (const line of raw.split(/\n+/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(/(?<=[.!?])\s+/);
    for (const part of parts) {
      if (looksLikeFrame(part)) continue;
      for (const piece of chunkLong(part)) {
        if (looksLikeFrame(piece) || !enoughLetters(piece)) continue;
        found.push(piece);
        if (found.length >= MAX_SENTENCES) return found;
      }
    }
  }
  return found;
}

// Words from a, as written, whose stem also occurs in b, without stop words.
export function sharedWords(a, b) {
  const tokens = String(a ?? '').match(/[A-Za-z0-9]+/g) || [];
  const bStems = new Set(
    normalise(b).split(' ').filter(Boolean).map(stem)
  );
  const out = [];
  const seen = new Set();
  for (const word of tokens) {
    const lower = word.toLowerCase();
    if (STOP.has(lower)) continue;
    const stems = normalise(word).split(' ').filter(Boolean).map(stem);
    if (!stems.some((s) => bStems.has(s))) continue;
    const key = stems.join(' ');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(word);
    if (out.length >= 8) break;
  }
  return out;
}
