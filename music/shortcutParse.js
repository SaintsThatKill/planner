// Multi-line "Add to Brain Dance" Shortcut payload parser (v35 pilot). One line per file: BD1|name.ext|base64.
// A single line behaves exactly like v34. Pure logic (no DOM) so it can be tested.
export const LINE_LIMIT = 8 * 1024 * 1024;      // per file
export const TOTAL_CAP = 24 * 1024 * 1024;      // per paste

function parseLine(line, limit) {
  const split = line.indexOf('|', 4);
  if (split < 5 || split > 204) return { reason: 'invalid line' };
  if (line.length > 205 + 4 * Math.ceil(limit / 3)) return { reason: 'over 8 MiB' };
  const name = line.slice(4, split);
  if (/[\\/\x00-\x1f]/.test(name) || !/\.(mp3|mp4)$/i.test(name)) return { reason: 'not an mp3 or mp4' };
  const data = line.slice(split + 1).trim();
  if (!data || data.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) return { reason: 'invalid data' };
  if (data.length > 4 * Math.ceil(limit / 3)) return { reason: 'over 8 MiB' };
  let raw; try { raw = atob(data); } catch { return { reason: 'invalid data' }; }
  if (!raw.length) return { reason: 'empty file' };
  if (raw.length > limit) return { reason: 'over 8 MiB' };
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  const video = /\.mp4$/i.test(name);
  return { name, bytes, video };
}

// opts: { has(file) -> already in library, limit, totalCap, makeFile(bytes, name, type) }
export function parseShortcut(text, opts = {}) {
  const limit = opts.limit ?? LINE_LIMIT, cap = opts.totalCap ?? TOTAL_CAP;
  const make = opts.makeFile || ((b, n, t) => new File([b], n, { type: t }));
  const has = opts.has || (() => false);
  const files = [], errors = [], seen = new Set(); let total = 0, dupes = 0, n = 0;
  for (const raw of String(text).split(/\r\n|\n|\r/)) {
    const line = raw.trim(); if (!line) continue;
    n++;
    if (!line.startsWith('BD1|')) { errors.push({ line: n, reason: 'not a Brain Dance line' }); continue; }
    const p = parseLine(line, limit);
    if (p.reason) { errors.push({ line: n, reason: p.reason }); continue; }
    if (total + p.bytes.length > cap) { errors.push({ line: n, reason: 'over the 24 MiB total' }); continue; }
    const key = p.name + '\0' + p.bytes.length;
    const f = make(p.bytes, p.name, p.video ? 'video/mp4' : 'audio/mpeg');
    if (seen.has(key) || has(f)) { dupes++; continue; }
    seen.add(key); total += p.bytes.length; files.push(f);
  }
  return { files, errors, dupes, lines: n };
}

export function shortcutSummary(r) {
  const bad = r.errors.length, parts = [`Added ${r.files.length} of ${r.lines}`];
  const why = {}; r.errors.forEach((e) => { why[e.reason] = (why[e.reason] || 0) + 1; });
  Object.entries(why).forEach(([k, v]) => parts.push(`${v} ${k}`));
  if (r.dupes) parts.push(`${r.dupes} already in library`);
  return parts.join(' · ') + (bad ? ` (line ${r.errors.map((e) => e.line).join(', ')})` : '');
}
