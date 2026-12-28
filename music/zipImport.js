// Album .zip import (#36, v35 pilot). Unpacks on the phone, one track at a time, with the browser's built-in
// DecompressionStream: nothing is uploaded and no library is added. Only stored (0) and deflate (8) entries; ZIP64 and
// encrypted zips are refused with a clear reason. Only the same audio/video types ＋ Add accepts are imported.
// Zip-bomb guard: each track must unpack to exactly its stated size (checked while streaming) and the stated sizes
// may total at most ZIP_MAX_BYTES. WAV has no compression-ratio rule: quiet or simple WAV audio genuinely compresses 50:1+.
// MP3/M4A/AAC/FLAC/MP4/MOV are already compressed, so one that shrinks over MAX_RATIO:1 is padding, not music (v41).
// A zip whose names climb out of the album (../, /root, C:) is refused whole: an album never needs that (v41).
export const ZIP_MAX_BYTES = 300 * 1024 * 1024, ZIP_MAX_TRACKS = 200, MAX_RATIO = 20;
const TYPES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime' };

export const isZip = (f) => /\.zip$/i.test(f?.name || '') || /^application\/(x-)?zip(-compressed)?$/.test(f?.type || '');

let table;
export function crc32(bytes, crc = 0) {
  table ||= Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  crc ^= 0xffffffff;
  for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

const view = async (blob, start, end) => new DataView(await blob.slice(start, end).arrayBuffer());

// Reads only the zip's directory (end of the file). Returns the tracks to import and what was skipped, or a refusal.
export async function listZip(blob) {
  if (blob.size > ZIP_MAX_BYTES) return { ok: false, reason: `This zip is over ${ZIP_MAX_BYTES / 1048576} MB. Split the album or add the tracks with ＋ Add.` };
  if (blob.size < 22) return { ok: false, reason: "This isn't a readable zip file." };
  const tailStart = Math.max(0, blob.size - 22 - 65535), tail = await view(blob, tailStart, blob.size);
  let eocd = -1;
  for (let i = tail.byteLength - 22; i >= 0; i--) if (tail.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) return { ok: false, reason: "This isn't a readable zip file." };
  const count = tail.getUint16(eocd + 10, true), cdSize = tail.getUint32(eocd + 12, true), cdOff = tail.getUint32(eocd + 16, true);
  if (count === 0xffff || cdOff === 0xffffffff || cdSize === 0xffffffff) return { ok: false, reason: 'This zip uses the large-archive format (ZIP64), which this version cannot open.' };
  if (cdOff + cdSize > blob.size) return { ok: false, reason: 'This zip is damaged or incomplete.' };
  const cd = await view(blob, cdOff, cdOff + cdSize), tracks = [], skipped = [];
  let p = 0, total = 0;
  const dec = new TextDecoder();
  for (let n = 0; n < count; n++) {
    if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== 0x02014b50) return { ok: false, reason: 'This zip is damaged or incomplete.' };
    const flags = cd.getUint16(p + 8, true), method = cd.getUint16(p + 10, true), crc = cd.getUint32(p + 16, true);
    const csize = cd.getUint32(p + 20, true), usize = cd.getUint32(p + 24, true), nl = cd.getUint16(p + 28, true), el = cd.getUint16(p + 30, true), cl = cd.getUint16(p + 32, true);
    const local = cd.getUint32(p + 42, true), path = dec.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nl));
    p += 46 + nl + el + cl;
    if (unsafePath(path)) return { ok: false, reason: 'This zip has unsafe file names (folders outside the album). Nothing was added.' };
    const base = path.split(/[\\/]/).pop(), ext = (base.match(/\.([a-z0-9]{2,4})$/i)?.[1] || '').toLowerCase();
    if (path.endsWith('/') || path.startsWith('__MACOSX/') || base.startsWith('._') || !base) continue;   // folders and Mac extras: silent
    if (!TYPES[ext]) { skipped.push({ name: base, why: 'not music or video' }); continue; }
    if (flags & 1) return { ok: false, reason: 'This zip is password-protected. Unzip it in Files first, then use ＋ Add.' };
    if (method !== 0 && method !== 8) { skipped.push({ name: base, why: 'unsupported compression' }); continue; }
    if (csize === 0xffffffff || usize === 0xffffffff) return { ok: false, reason: 'This zip uses the large-archive format (ZIP64), which this version cannot open.' };
    if (method === 0 && csize !== usize) { skipped.push({ name: base, why: 'damaged entry' }); continue; }
    if (ext !== 'wav' && usize > 1048576 && usize > csize * MAX_RATIO) { skipped.push({ name: base, why: 'unusually compressed, not real audio' }); continue; }
    total += usize;
    if (total > ZIP_MAX_BYTES) return { ok: false, reason: `The tracks in this zip add up to over ${ZIP_MAX_BYTES / 1048576} MB. Split the album or add the tracks with ＋ Add.` };
    tracks.push({ name: base, path, method, crc, csize, usize, local, type: TYPES[ext] });
    if (tracks.length > ZIP_MAX_TRACKS) return { ok: false, reason: `This zip has more than ${ZIP_MAX_TRACKS} tracks. Split it into smaller zips.` };
  }
  if (!tracks.length) return { ok: false, reason: skipped.length ? `No music or video in this zip (${skipped.length} other file${skipped.length === 1 ? '' : 's'}: ${skipped[0].name}${skipped[0].why === 'not music or video' ? '' : ', ' + skipped[0].why}). Nothing was added.` : 'No music or video in this zip. Nothing was added.' };
  return { ok: true, tracks, skipped };
}
// "..", an absolute path, a drive letter or a control character in any entry name.
const unsafePath = (p) => /^[\\/]|^[a-z]:/i.test(p) || p.split(/[\\/]/).includes('..') || /[\x00-\x1f]/.test(p);

// Unpacks one entry into a File, checking its stated size and checksum. Never holds more than this one track.
export async function extractTrack(blob, t) {
  const lh = await view(blob, t.local, t.local + 30);
  if (lh.getUint32(0, true) !== 0x04034b50) throw Error('damaged entry');
  const start = t.local + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
  if (start + t.csize > blob.size) throw Error('damaged entry');
  let stream = blob.slice(start, start + t.csize).stream();
  if (t.method === 8) stream = stream.pipeThrough(new DecompressionStream('deflate-raw'));
  const parts = []; let got = 0, crc = 0;
  const reader = stream.getReader();
  for (;;) {
    const { done, value } = await reader.read(); if (done) break;
    got += value.length;
    if (got > t.usize) { await reader.cancel(); throw Error('larger than it says'); }
    crc = crc32(value, crc); parts.push(value);
  }
  if (got !== t.usize) throw Error('incomplete');
  if (crc !== t.crc) throw Error('checksum does not match');
  return new File(parts, t.name, { type: t.type });
}

// Drives a whole zip: list, then unpack and save each track through the app's normal importFiles().
// Returns a summary; stops early (keeping what was saved) when shouldStop() turns true.
export async function importZip(blob, { importOne, confirmSaves = false, progress = () => {}, shouldStop = () => false }) {
  const list = await listZip(blob);
  if (!list.ok) return { ok: false, reason: list.reason, added: 0 };
  const result = { ok: true, added: 0, failed: [], skipped: list.skipped, total: list.tracks.length };
  if (confirmSaves) Object.assign(result, { existing: 0, saveFailed: 0 });
  for (const [i, t] of list.tracks.entries()) {
    if (shouldStop()) return { ...result, stopped: true };
    progress(`Track ${i + 1} of ${list.tracks.length} · ${t.name}`);
    let file;
    try { file = await extractTrack(blob, t); } catch (e) { result.failed.push({ name: t.name, why: e.message }); continue; }
    if (shouldStop()) return { ...result, stopped: true };
    if (!confirmSaves) {
      await importOne(file);
      result.added++;
      continue;
    }
    // importFiles resolves even for duplicates and per-track failures.
    // A rejected library commit leaves the last track's status uncertain.
    let counts;
    try { counts = await importOne(file); } catch { counts = null; }
    if (counts?.saved === 1) result.added++;
    else if (counts?.existing === 1) result.existing++;
    else if (counts?.saveFailed === 1) result.saveFailed++;
    else return { ...result, stopped: true, unconfirmed: t.name };
  }
  return { ...result, names: list.tracks.map(t => t.name) };
}

export function zipSummary(r, zipName) {
  if (!r.ok) return r.reason;
  const bits = [`${r.stopped ? 'Stopped. ' : ''}Unpacked ${r.added} of ${r.total} track${r.total === 1 ? '' : 's'} from ${zipName}`];
  if (r.existing != null) {
    bits[0] = `${r.stopped ? 'Stopped. ' : ''}${zipName} · ${r.added} saved`;
    if (r.existing) bits.push(`${r.existing} already on this phone`);
    if (r.saveFailed) bits.push(`${r.saveFailed} failed to save`);
    if (r.unconfirmed) bits.push(`Save unconfirmed for ${r.unconfirmed}. Check storage and retry the album`);
  }
  if (r.failed?.length) bits.push(`${r.failed.length} couldn't be read (${r.failed[0].name}: ${r.failed[0].why})`);
  if (r.skipped?.length) bits.push(`${r.skipped.length} other file${r.skipped.length === 1 ? '' : 's'} skipped`);
  return bits.join(' · ') + '.';
}
