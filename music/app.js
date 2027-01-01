// Saints//Music — Saint's own offline music + video player.
// Media files live ON THIS PHONE (IndexedDB) so they play with no signal and no Supabase size limits.
// The library list + playlists sync through the planner login (items "music_library"); songs ≤45 MB can be backed up
// to the private "studio" bucket under <uid>/music/. Shadow controls playback by writing items "music_cmd" rows;
// this app polls them and reports what's playing in items "music_state".
const SB = 'https://jqxwcpaupnofrkekytwy.supabase.co', SB_KEY = 'sb_publishable_MLQde35CyY1kRCBNNVFW0g_1FMxO4bg';
const CLOUD_MAX = 45e6;
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const fmtT = (s) => { s = Math.max(0, Math.floor(Number(s) || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = String(s % 60).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${r}` : `${m}:${r}`; };
const fmtB = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : b >= 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1e3))} KB`);
const newId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`);
const say = (el, t, ms = 7000) => { const n = typeof el === 'string' ? $(el) : el; n.textContent = t; clearTimeout(n._t); if (ms) n._t = setTimeout(() => { n.textContent = ''; }, ms); };
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const FILLER = new Set(['my', 'the', 'a', 'some', 'playlist', 'songs', 'song', 'music', 'by', 'from', 'track', 'tracks', 'mix', 'please']);
const normQ = (s) => norm(s).split(' ').filter((w) => w && !FILLER.has(w)).join(' ');

// ── Phone storage (IndexedDB): files = media blobs by track id; kv = library, art, settings ──
let dbp;
function idb() {
  return dbp || (dbp = new Promise((res, rej) => {
    const r = indexedDB.open('saints-music', 1);
    r.onupgradeneeded = () => { const d = r.result; d.createObjectStore('files'); d.createObjectStore('kv'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  }));
}
async function tx(store, mode, fn) {
  const d = await idb();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode), req = fn(t.objectStore(store));
    t.oncomplete = () => res(req ? req.result : undefined);
    t.onerror = () => rej(t.error); t.onabort = () => rej(t.error || new Error('Phone storage is full'));
  });
}
const fileGet = (id) => tx('files', 'readonly', (s) => s.get(id));
const filePut = (id, blob) => tx('files', 'readwrite', (s) => s.put(blob, id));
const fileDel = (id) => tx('files', 'readwrite', (s) => s.delete(id));
const fileKeys = () => tx('files', 'readonly', (s) => s.getAllKeys());
const kvGet = (k) => tx('kv', 'readonly', (s) => s.get(k));
const kvPut = (k, v) => tx('kv', 'readwrite', (s) => s.put(v, k));
const kvDel = (k) => tx('kv', 'readwrite', (s) => s.delete(k));

// ── Library ──
// track: { id, title, artist, album, kind: 'audio'|'video', mime, size, duration, fileName, addedAt, editedAt, cloud, plays, lastPlayed }
// playlist: { id, name, ids: [trackId], editedAt }
let lib = { tracks: [], playlists: [], deleted: [], recent: [] };
let onPhone = new Set();
const arts = new Map();   // track id → JPEG data URL (on the phone; custom covers also go to the backup)
const plArts = new Map(); // playlist id → cover
const byId = (id) => lib.tracks.find((t) => t.id === id);
// v41: other tabs of this address hear about each library save and merge it in, so neither overwrites the other.
const libChannel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('saints-music-lib') : null;
async function saveLib(sync = true) {
  // v43: never save a track this tab added whose file is gone; once saved, its import marker is no longer needed.
  await pruneVanished().catch(() => {});
  const listed = new Set(lib.tracks.map((t) => t.id));
  await kvPut('lib', lib);
  for (const id of [...journaled]) if (listed.has(id)) { journaled.delete(id); kvDel(`pending:${id}`).catch(() => {}); }
  try { libChannel?.postMessage('lib'); } catch { /* closed */ } if (sync) scheduleSync();
}
async function libFromOtherTabs() {
  const disk = await kvGet('lib');
  if (!disk) { onPhone = new Set(await fileKeys()); if (await pruneVanished().catch(() => 0)) render(); return; }
  mergeRemote(disk); onPhone = new Set(await fileKeys()); await pruneVanished().catch(() => {});
  await Promise.all(lib.tracks.filter((t) => !arts.has(t.id)).map(async (t) => { const a = await kvGet(`art:${t.id}`).catch(() => null); if (a) arts.set(t.id, a); }));
  render();
}
if (libChannel) libChannel.onmessage = () => { libFromOtherTabs().catch(() => {}); };

// ── Login (shared with the planner/Studio/Shadow) ──
async function plannerToken() {
  let ses = null;
  try { ses = JSON.parse(localStorage.getItem('planner-session') || 'null'); } catch { /* none */ }
  if (!ses?.refresh_token) return null;
  if (ses.expires_at && ses.expires_at * 1000 > Date.now() + 60e3) return ses.access_token;
  if (!navigator.onLine) return null;
  try {
    const r = await fetch(`${SB}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: ses.refresh_token }) });
    if (!r.ok) return null;
    const j = await r.json();
    const next = { ...ses, access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (j.expires_in || 3600) };
    localStorage.setItem('planner-session', JSON.stringify(next));
    return next.access_token;
  } catch { return null; }
}
const signedIn = () => { try { return !!JSON.parse(localStorage.getItem('planner-session') || 'null')?.refresh_token; } catch { return false; } };
async function sdb(method, path, body, prefer) {
  const token = await plannerToken(); if (!token) throw new Error('Sign in first (⚙ Settings)');
  const r = await fetch(`${SB}/rest/v1/${path}`, { method, headers: { apikey: SB_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || `${method} ${r.status}`);
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
const uidOf = (token) => { try { return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub; } catch { return null; } };
const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
async function putCloud(path, blob, onProgress) {
  const token = await plannerToken(); if (!token) throw new Error('Sign in first');
  const full = `${uidOf(token)}/${path}`;
  // XHR so we can show upload progress
  await new Promise((res, rej) => {
    const x = new XMLHttpRequest();
    x.open('POST', `${SB}/storage/v1/object/studio/${enc(full)}`);
    x.setRequestHeader('apikey', SB_KEY); x.setRequestHeader('Authorization', `Bearer ${token}`);
    x.setRequestHeader('Content-Type', blob.type || 'application/octet-stream'); x.setRequestHeader('x-upsert', 'true');
    x.upload.onprogress = (e) => { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
    x.onload = () => (x.status < 300 ? res() : rej(new Error(`Upload failed (${x.status}) ${(() => { try { return JSON.parse(x.responseText).message || ''; } catch { return ''; } })()}`)));
    x.onerror = () => rej(new Error('Upload failed (network)'));
    x.send(blob);
  });
  return full;
}
async function getCloud(full) {
  const token = await plannerToken(); if (!token) throw new Error('Sign in first');
  const r = await fetch(`${SB}/storage/v1/object/authenticated/studio/${enc(full)}`, { headers: { apikey: SB_KEY, Authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`Download failed (${r.status})`);
  // This request needs a complete object, never a streaming range.
  if (r.status !== 200 || r.headers.has('Content-Range')) throw new Error('Download incomplete. Try again.');
  const blob = await r.blob();
  if (!blob.size) throw new Error('Download empty. Try again.');
  return blob;
}
const delCloud = async (full) => { const token = await plannerToken(); if (!token) return; await fetch(`${SB}/storage/v1/object/studio/${enc(full)}`, { method: 'DELETE', headers: { apikey: SB_KEY, Authorization: `Bearer ${token}` } }).catch(() => {}); };

// ── Sync the library list + playlists (never the media itself) ──
let remoteId = null, syncT = null;
const scheduleSync = () => { clearTimeout(syncT); syncT = setTimeout(() => pushRemote().catch(() => {}), 1500); };
const newer = (a, b) => ((a?.editedAt || 0) >= (b?.editedAt || 0) ? a : b);
function mergeRemote(r) {
  const deleted = [...new Set([...(lib.deleted || []), ...(r.deleted || [])])], gone = new Set(deleted);
  const tr = new Map();
  for (const t of r.tracks || []) if (!gone.has(t.id)) tr.set(t.id, t);
  for (const t of lib.tracks) if (!gone.has(t.id)) { const o = tr.get(t.id); tr.set(t.id, o ? { ...newer(t, o), plays: Math.max(t.plays || 0, o.plays || 0), lastPlayed: Math.max(t.lastPlayed || 0, o.lastPlayed || 0), cloud: t.cloud || o.cloud || null } : t); }
  const pl = new Map();
  for (const p of r.playlists || []) if (!gone.has(p.id)) pl.set(p.id, p);
  for (const p of lib.playlists) if (!gone.has(p.id)) pl.set(p.id, pl.has(p.id) ? newer(p, pl.get(p.id)) : p);
  lib = { ...lib, deleted, tracks: [...tr.values()].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)), playlists: [...pl.values()] };
}
async function pullRemote() {
  if (!signedIn() || !navigator.onLine) return;
  const rows = await sdb('GET', 'items?collection=eq.music_library&select=id,data&order=created_at.asc&limit=1');
  if (rows?.length) { remoteId = rows[0].id; mergeRemote(rows[0].data || {}); await saveLib(false); render(); }
  await pushRemote();
  syncCovers().catch(() => {});
}
async function pushRemote() {
  if (!signedIn() || !navigator.onLine) return;
  const data = { tracks: lib.tracks, playlists: lib.playlists, deleted: [...new Set(lib.deleted)], updatedAt: Date.now() };
  if (remoteId) await sdb('PATCH', `items?id=eq.${remoteId}`, { data }, 'return=minimal');
  else { const rows = await sdb('POST', 'items', { collection: 'music_library', data }, 'return=representation'); remoteId = rows?.[0]?.id || null; }
}

// ── Reading files: tags, cover art, length ──
function syncsafe(b, i) { return ((b[i] & 127) << 21) | ((b[i + 1] & 127) << 14) | ((b[i + 2] & 127) << 7) | (b[i + 3] & 127); }
function be32(b, i) { return ((b[i] << 24) >>> 0) + (b[i + 1] << 16) + (b[i + 2] << 8) + b[i + 3]; }
function decodeText(bytes, e) {
  try {
    if (e === 0) return new TextDecoder('latin1').decode(bytes);
    if (e === 3) return new TextDecoder('utf-8').decode(bytes);
    if (e === 1) { if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2)); return new TextDecoder('utf-16le').decode(bytes[0] === 0xff && bytes[1] === 0xfe ? bytes.subarray(2) : bytes); }
    if (e === 2) return new TextDecoder('utf-16be').decode(bytes);
  } catch { /* odd encoding */ }
  return '';
}
const frameText = (d) => decodeText(d.subarray(1), d[0]).replace(/\0+$/, '').split('\0')[0].trim();
function skipString(d, i, e) {
  if (e === 1 || e === 2) { while (i + 1 < d.length && !(d[i] === 0 && d[i + 1] === 0)) i += 2; return i + 2; }
  while (i < d.length && d[i] !== 0) i++; return i + 1;
}
async function readId3(file) {
  const h = new Uint8Array(await file.slice(0, 10).arrayBuffer());
  if (h[0] !== 0x49 || h[1] !== 0x44 || h[2] !== 0x33) return null;
  const ver = h[3]; if (ver < 3) return null;
  const size = syncsafe(h, 6), b = new Uint8Array(await file.slice(10, 10 + Math.min(size, 12e6)).arrayBuffer());
  let p = 0; const out = {};
  if (h[5] & 0x40) p = ver === 4 ? syncsafe(b, 0) : be32(b, 0) + 4;
  while (p + 10 <= b.length) {
    const id = String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
    if (!/^[A-Z0-9]{4}$/.test(id)) break;
    const fs = ver === 4 ? syncsafe(b, p + 4) : be32(b, p + 4);
    if (fs <= 0 || p + 10 + fs > b.length) break;
    const d = b.subarray(p + 10, p + 10 + fs); p += 10 + fs;
    if (id === 'TIT2') out.title = frameText(d);
    else if (id === 'TPE1') out.artist = frameText(d);
    else if (id === 'TALB') out.album = frameText(d);
    else if (id === 'APIC' && !out.pic) {
      const e = d[0]; let i = 1; while (i < d.length && d[i] !== 0) i++;
      let mime = decodeText(d.subarray(1, i), 0) || 'image/jpeg'; if (!mime.includes('/')) mime = `image/${mime.toLowerCase() === 'jpg' ? 'jpeg' : mime.toLowerCase()}`;
      i = skipString(d, i + 2, e);
      if (i < d.length) out.pic = new Blob([d.slice(i)], { type: mime });
    }
  }
  return out;
}
function squareJpeg(src, w, h, size = 320) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  const s = Math.min(w, h); c.getContext('2d').drawImage(src, (w - s) / 2, (h - s) / 2, s, s, 0, 0, size, size);
  return c.toDataURL('image/jpeg', 0.8);
}
async function shrinkImage(blob, size = 320) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image(); img.src = url; await img.decode();
    return squareJpeg(img, img.naturalWidth, img.naturalHeight, size);
  } finally { URL.revokeObjectURL(url); }
}
// Length (and a still frame for videos), with a timeout so one odd file never blocks the import
function probeMedia(file, kind) {
  return new Promise((resolve) => {
    const el = document.createElement(kind === 'video' ? 'video' : 'audio'), url = URL.createObjectURL(file);
    let done = false, duration = 0;
    const finish = (frame = null) => { if (done) return; done = true; clearTimeout(timer); el.removeAttribute('src'); el.load(); URL.revokeObjectURL(url); resolve({ duration, frame }); };
    const timer = setTimeout(() => finish(), 9000);
    el.preload = 'metadata'; el.muted = true; el.playsInline = true; el.setAttribute('playsinline', '');
    el.onloadedmetadata = () => {
      duration = Number.isFinite(el.duration) ? el.duration : 0;
      if (kind !== 'video') return finish();
      el.onseeked = () => { try { finish(el.videoWidth ? squareJpeg(el, el.videoWidth, el.videoHeight) : null); } catch { finish(); } };
      try { el.currentTime = Math.min(1.5, duration / 3 || 0.1); } catch { finish(); }
    };
    el.onerror = () => finish();
    el.src = url;
  });
}
const isVideo = (f) => /^video\//.test(f.type) || /\.(mp4|mov|m4v|webm)$/i.test(f.name);
const cleanName = (n) => String(n).replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Untitled';

async function storeBlob(id, f) {
  try { await filePut(id, f); }
  catch (err) {   // some iPhones won't store the picked File directly; store a plain copy instead
    if (f.size > 400e6) throw new Error(`not enough phone storage for ${fmtB(f.size)} (${err.message || err.name})`);
    await filePut(id, new Blob([await f.arrayBuffer()], { type: f.type }));
  }
}
async function importFiles(files) { return enqueueImport(files); }
async function enqueueImport(files, cancelled = null) {
  // All four entry points share this tab's library. Keep the duplicate
  // check, blob and final index write together even across slow probes.
  const batch = Array.from(files);
  const next = importTail.then(() => cancelled?.() ? null : withImportLock(() => commitImport(batch)));
  // The caller still receives the failure. Later batches can repair the
  // index without rewriting blobs already present on this phone.
  importTail = next.then(() => {}, () => {});
  return next;
}
let importTail = Promise.resolve();
// Until the index commits, allow a fresh paste to retry the library save.
// commitImport still sees the local blob and will not write it again.
const pendingIndex = new Set();
// v41: a new track's file is written before its library entry. A kv marker "pending:<id>" covers that gap, so a page
// closed in between leaves nothing startup can't clean up (reconcileFiles). Markers go once the library save lands.
const journaled = new Set();
// v43: a marker also names the tab that wrote it, and every tab holds a Web Lock "bd-tab:<its id>" while it is open, so
// startup cleanup can tell a crashed or closed tab's file (no lock: remove it) from a live tab's file whose library save
// failed and may still be retried (lock held: leave it). Needs navigator.locks.query; without it markers carry no owner.
const TAB_ID = crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
const TAB_LOCK = `bd-tab:${TAB_ID}`;
let tabLock = null;
const canOwn = () => !!(navigator.locks?.request && navigator.locks?.query);
function holdTab() {
  if (!canOwn()) return Promise.resolve(false);
  return tabLock || (tabLock = new Promise((granted) => {
    navigator.locks.request(TAB_LOCK, () => { granted(true); return new Promise(() => {}); })
      .catch(() => { tabLock = null; granted(false); });
  }));
}
const heldLocks = async () => new Set(((await navigator.locks.query()).held || []).map((l) => l.name));
// Back from a suspension (Safari may drop a frozen page's locks): take this tab's lock again.
async function retakeTab() {
  if (!tabLock || !canOwn()) return;
  try { if (!(await heldLocks()).has(TAB_LOCK)) { tabLock = null; await holdTab(); } } catch { /* keep going */ }
}
async function journalAdd(id, f) {
  const owner = (await holdTab()) ? TAB_ID : undefined;
  await kvPut(`pending:${id}`, { fileName: f.name, size: f.size, at: Date.now(), owner }); journaled.add(id);
}
// v43: a track this tab added but has not saved yet, whose file is no longer on the phone (removed while this page was
// suspended without its lock, or by an older version's cleanup): stop listing it, so it is never shown or saved fileless.
async function pruneVanished() {
  const ids = [...journaled].filter((id) => pendingIndex.has(id)); if (!ids.length) return 0;
  const have = new Set(await fileKeys()), gone = new Set(ids.filter((id) => !have.has(id)));
  if (!gone.size) return 0;
  for (const id of gone) { journaled.delete(id); pendingIndex.delete(id); onPhone.delete(id); arts.delete(id); kvDel(`pending:${id}`).catch(() => {}); kvDel(`art:${id}`).catch(() => {}); }
  lib = { ...lib, tracks: lib.tracks.filter((t) => !gone.has(t.id) || t.cloud), playlists: lib.playlists.map((p) => ((p.ids || []).some((i) => gone.has(i)) ? { ...p, ids: p.ids.filter((i) => !gone.has(i)) } : p)) };
  return gone.size;
}
async function journalClear() { const ids = [...journaled]; journaled.clear(); await Promise.all(ids.map((id) => kvDel(`pending:${id}`).catch(() => {}))); }
// One import at a time across this address's tabs, starting from the newest saved library; startup cleanup
// skips while another tab holds it.
const withImportLock = (fn) => navigator.locks?.request
  ? navigator.locks.request('bd-import', async () => { await libFromOtherTabs().catch(() => {}); return fn(); })
  : fn();
async function commitImport(files) {
  let ok = 0, skip = 0, fail = 0; const note = $('addNote');
  try { if (navigator.storage?.persist) navigator.storage.persist(); } catch { /* optional */ }
  for (const [i, f] of files.entries()) {
    say(note, `Adding ${i + 1} of ${files.length}: ${f.name} (${fmtB(f.size)})…`, 0);
    const same = lib.tracks.find((t) => t.fileName === f.name && t.size === f.size);
    if (same && onPhone.has(same.id)) { skip++; continue; }
    try {
      const kind = isVideo(f) ? 'video' : 'audio';
      const id = same?.id || newId();
      let title = cleanName(f.name), artist = '', album = '', art = null;
      if (kind === 'audio' && (/mpeg|mp3/.test(f.type) || /\.mp3$/i.test(f.name))) {
        const tag = await readId3(f).catch(() => null);
        if (tag) { title = tag.title || title; artist = tag.artist || ''; album = tag.album || ''; if (tag.pic) art = await shrinkImage(tag.pic, 480).catch(() => null); }
      }
      const probe = await probeMedia(f, kind);
      art = art || probe.frame;
      if (!same) await journalAdd(id, f);
      await storeBlob(id, f);
      pendingIndex.add(id);
      onPhone.add(id);
      if (art) {
        // A failed thumbnail cache write must not orphan the media blob.
        try { await kvPut(`art:${id}`, art); arts.set(id, art); }
        catch { /* keep the track with its default artwork */ }
      }
      // Look the track up again: a sync or another tab may have replaced lib.tracks during the awaits above.
      const live = lib.tracks.find((t) => t.id === id);
      if (live) { if (!live.duration) live.duration = probe.duration; }
      else lib.tracks.unshift({ id, title, artist, album, kind, mime: f.type || '', size: f.size, duration: probe.duration, fileName: f.name, addedAt: Date.now(), editedAt: Date.now(), cloud: null, plays: 0, lastPlayed: 0 });
      ok++;
      if (ok % 5 === 0) {
        // The mandatory final save below confirms the whole batch.
        try { await saveLib(false); pendingIndex.clear(); await journalClear(); } catch { continue; }
        render();
      }
    } catch (err) { fail++; say(note, `Couldn't add ${f.name}: ${err?.message || err || 'this phone could not save it'}`, 0); await new Promise((r) => setTimeout(r, 1200)); }
  }
  await saveLib(); pendingIndex.clear(); await journalClear(); render(); storageMeter();
  say(note, `Added ${ok}${skip ? ` · ${skip} already on this phone` : ''}${fail ? ` · ${fail} failed` : ''}.`, 9000);
  return { saved: ok, existing: skip, saveFailed: fail };
}
$('pick').addEventListener('change', async (e) => {
  const files = [...e.target.files]; e.target.value = '';
  const zips = files.filter((f) => /\.zip$/i.test(f.name) || /zip/.test(f.type)), rest = files.filter((f) => !zips.includes(f));
  if (zips.length && albumJob) {
    say($('addNote'), 'An album import is running. Select these files again when it finishes.', 0);
    return;
  }
  const job = zips.length ? { stopped: false } : null;
  if (job) { albumJob = job; $('zipStop').hidden = false; }
  try {
    if (rest.length) {
      try { await importFiles(rest); }
      catch {
        say($('addNote'), 'Save incomplete. Check free space and select the files again to retry.', 0);
        return;
      }
    }
    for (const z of zips) {
      if (job.stopped) break;
      const more = await importAlbumZip(z, job);
      if (job.unconfirmed) return;
      if (!more) break;
    }
    if (job?.stopped) say($('addNote'), 'Album import stopped. Completed saves were kept.', 9000);
  } finally {
    if (job) { albumJob = null; $('zipStop').hidden = true; }
  }
});
// Album .zip: one cancellation boundary for the whole selection, including
// tracks waiting behind a different importer. Never interrupt a blob/index commit.
let albumJob = null;
async function importAlbumZip(zip, job) {
  const note = $('addNote'), stopped = () => job.stopped;
  let zi; try { zi = await import('./zipImport.js?v=3'); } catch { say(note, "Couldn't load the zip reader. Check the connection once, then try again.", 9000); return false; }
  if (stopped()) return false;
  if (typeof DecompressionStream !== 'function') { say(note, 'This iPhone version cannot unzip here. Unzip it in Files, then use ＋ Add.', 9000); return false; }
  let cancelledInQueue = false;
  try {
    const r = await zi.importZip(zip, { confirmSaves: true, importOne: f => enqueueImport([f], () => {
      cancelledInQueue = stopped();
      return cancelledInQueue;
    }), progress: t => say(note, t, 0), shouldStop: stopped });
    if (r.unconfirmed && !cancelledInQueue) {
      job.unconfirmed = true;
      say(note, zi.zipSummary(r, zip.name), 0);
      return false;
    }
    if (!stopped()) say(note, zi.zipSummary(r, zip.name), 12000);
    return !r.stopped;
  } catch (err) { say(note, `Couldn't read ${zip.name}: ${err.message || err}`, 9000); return true; }
}
$('zipStop').addEventListener('click', () => { if (albumJob) albumJob.stopped = true; });

// Import from link: authorized direct files only, saved through the same importFiles() as ＋ Add.
// YouTube, TikTok and Instagram links are unsupported and get their official route; nothing bypasses a platform's restrictions.
// The flow lives in importer.js (createLinkController) so it can be tested; this only wires the existing sheet and buttons.
// Can this Safari window keep files? Private Browsing refuses Blobs in IndexedDB. Uses its own throwaway database, never the library.
const canKeepFiles = () => new Promise((ok) => {
  let r; try { r = indexedDB.open('bd-link-check', 1); } catch { return ok(false); }
  r.onupgradeneeded = () => r.result.createObjectStore('t');
  r.onerror = () => ok(false);
  r.onsuccess = () => { const db = r.result; let t; try { t = db.transaction('t', 'readwrite'); t.objectStore('t').put(new Blob([new Uint8Array(1)]), 'x'); } catch { db.close(); return ok(false); }
    const end = (v) => { db.close(); try { indexedDB.deleteDatabase('bd-link-check'); } catch { /* ignore */ } ok(v); };
    t.oncomplete = () => end(true); t.onerror = t.onabort = () => end(false); };
});
// Does the downloaded file actually play here, with the track the choice needs? (probeMedia resolves on error, so it can't tell.)
const verifyPlayable = (file, { as, fromVideo }) => new Promise((ok) => {
  const el = document.createElement(as === 'video' || fromVideo ? 'video' : 'audio'), url = URL.createObjectURL(file);
  let done = false; const end = (v) => { if (done) return; done = true; clearTimeout(tm); el.removeAttribute('src'); el.load(); URL.revokeObjectURL(url); ok(v); };
  const tm = setTimeout(() => end({ ok: false, reason: "this file doesn't play on this phone" }), 15000);
  el.preload = 'metadata'; el.muted = true; el.playsInline = true;
  el.onerror = () => end({ ok: false, reason: "this file doesn't play on this phone" });
  el.onloadedmetadata = () => {
    if (!(Number.isFinite(el.duration) && el.duration > 0)) return end({ ok: false, reason: "this file doesn't play on this phone" });
    if (as === 'video' && !el.videoWidth) return end({ ok: false, reason: 'it has no video picture. Choose Song' });
    if (fromVideo && el.audioTracks && el.audioTracks.length === 0) return end({ ok: false, reason: 'this video has no sound' });
    end({ ok: true });
  };
  el.src = url; try { el.load(); } catch { /* some iPhones need an explicit load() to read metadata */ }
});
const libHas = (f) => lib.tracks.some((t) => t.fileName === f.name && t.size === f.size && onPhone.has(t.id) && !pendingIndex.has(t.id));
let linkAs = 'audio', linkLoadCancel = null, linkAttempt = 0, linkCtl = null, linkSession = 0, linkRunning = false;
// A failed dynamic import can be cached by URL. Give manual retries a fresh URL.
// Only the controller is retained. A cancelled or late module cannot start a download.
const linkLoad = async () => {
  const suffix = linkAttempt++ ? '&retry=' + linkAttempt : '';
  let timer;
  const interrupted = new Promise((_, reject) => {
    linkLoadCancel = () => reject(new Error('Import stopped'));
    timer = setTimeout(() => reject(new Error('Importer took too long to load. Try again')), 15000);
  });
  try { return await Promise.race([import('./importer.js?v=58' + suffix), interrupted]); }
  finally { clearTimeout(timer); linkLoadCancel = null; }
};
// Never silent: while the sheet is open, any uncaught error is shown in it.
const linkShowError = (m) => { if (!$('linkSheet').hidden) say($('linkNote'), `Error: ${String(m || 'unknown').slice(0, 140)}`, 0); };
window.addEventListener('error', (e) => linkShowError(e.message));
window.addEventListener('unhandledrejection', (e) => linkShowError(e.reason?.message || e.reason));
const linkSaving = 'Saving to your library… (this step can’t be stopped)';
const linkReset = () => { $('linkRights').checked = false; };
$('linkOpen').onclick = () => { $('linkSheet').hidden = false; };
// Local handoff only on explicit paste. Never put the payload in a field, URL or log.
let stagedMedia = null;
const discardMedia = () => {
  if (stagedMedia || stagedMulti) $('linkUrl').value = '';
  stagedMulti = null;
  stagedMedia = null;
  $('linkMine').hidden = true;
};
$('linkUrl').addEventListener('input', () => { clipGen++; stagedMedia = null; stagedMulti = null; linkReset(); });
$('linkUrl').addEventListener('paste', e => {
  const text = e.clipboardData?.getData('text/plain');
  clipGen++;                             // a manual paste supersedes any 📋 read still pending
  if (!text?.startsWith('BD1|')) return; // normal link paste
  e.preventDefault();
  stageShortcut(text);   // may be async for several files; the single-file path stays synchronous
});
// Shared by the paste above and the 📋 Paste from Shortcut button. Returns true when a file is staged.
let stagedMulti = null;   // v35 pilot: several files from one Shortcut run (one line = old single-file path below)
function stageShortcut(text) {
  if (text.trim().split(/\r\n|\n|\r/).filter((l) => l.trim()).length > 1) return stageMulti(text);
  if (linkRunning) { say($('linkNote'), 'Finish the current import first.', 0); return false; }
  linkReset();
  discardMedia();
  $('linkUrl').value = '';
  const limit = 8 * 1024 * 1024;
  const fail = () => { say($('linkNote'), 'Use ＋ Add for large or invalid files. Shortcut limit is 8 MiB.', 0); return false; };
  const split = text.indexOf('|', 4);
  if (split < 5 || split > 204 || text.length > 205 + 4 * Math.ceil(limit / 3)) return fail();
  const name = text.slice(4, split);
  if (/[\\/\x00-\x1f]/.test(name) || !/\.(mp3|mp4)$/i.test(name)) return fail();
  const data = text.slice(split + 1).trim();
  if (!data || data.length % 4 || data.length > 4 * Math.ceil(limit / 3)) return fail();
  try {
    const raw = atob(data);
    if (!raw.length || raw.length > limit) return fail();
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const video = /\.mp4$/i.test(name);
    stagedMedia = new File([bytes], name, { type: video ? 'video/mp4' : 'audio/mpeg' });
    $('linkUrl').value = name;
    document.querySelector('#linkAs [data-as="' + (video ? 'video' : 'audio') + '"]').click();
    $('linkMine').hidden = false;
    say($('linkNote'), 'File ready. Confirm your rights and tap Import.', 0);
    return true;
  } catch { discardMedia(); return fail(); }
}
async function stageMulti(text) {
  const generation = clipGen;
  if (linkRunning) { say($('linkNote'), 'Finish the current import first.', 0); return false; }
  linkReset(); discardMedia(); $('linkUrl').value = '';
  let sp; try { sp = await import('./shortcutParse.js?v=1'); } catch { if (generation !== clipGen || linkRunning) return false; say($('linkNote'), "Couldn't load the multi-file reader. Try again.", 0); return false; }
  if (generation !== clipGen || linkRunning) return false;
  const r = sp.parseShortcut(text, { has: libHas });
  if (!r.files.length) { say($('linkNote'), r.dupes && !r.errors.length ? `All ${r.dupes} files are already in your library.` : `Nothing to add. ${sp.shortcutSummary(r)}`, 0); return false; }
  stagedMulti = r; $('linkUrl').value = `${r.files.length} files from Shortcut`;
  $('linkMine').hidden = false;
  const bits = [r.errors.length && `${r.errors.length} skipped (line ${r.errors.map((e) => e.line).join(', ')})`, r.dupes && `${r.dupes} already in library`].filter(Boolean).join(' · ');
  say($('linkNote'), `${r.files.length} files ready${bits ? ' · ' + bits : ''}. Confirm your rights and tap Import.`, 0);
  return true;
}
// 📋 Paste from Shortcut: reads the clipboard only on this tap (iOS asks with its own Paste button), never in the
// background. If the owner chose "always" for their own Shortcut's files, the import starts straight away.
let shortcutTrust = false, clipGen = 0;   // clipGen: only the newest 📋 tap may open, stage or import (Codex #36)
kvGet('shortcutTrust').then((v) => { shortcutTrust = v === true; }).catch(() => {});
$('clipPaste').onclick = () => {
  if (linkRunning) return say($('linkNote'), 'Finish the current import first.', 0);
  // A failed or empty new clipboard read must never leave an old batch armed.
  if (stagedMedia || stagedMulti) { discardMedia(); linkReset(); }
  const open = () => { $('linkSheet').hidden = false; };
  if (!navigator.clipboard?.readText) { open(); return say($('linkNote'), 'This browser can’t read the clipboard here. Long-press the box above and tap Paste.', 0); }
  const my = ++clipGen, live = () => my === clipGen;   // a newer tap, a manual paste/typing or closing the sheet wins
  navigator.clipboard.readText().then(async (text) => {
    if (!live()) return;
    open();
    if (!text?.startsWith('BD1|')) return say($('linkNote'), 'No Brain Dance file on the clipboard. Share a song or video to “Add to Brain Dance” first (it stays for 2 minutes).', 0);
    if (!(await stageShortcut(text)) || !live()) return;
    $('linkMineBox').checked = shortcutTrust;
    if (shortcutTrust && live() && !$('linkSheet').hidden) { $('linkRights').checked = true; $('linkGo').click(); }
  }).catch(() => { if (!live()) return; open(); say($('linkNote'), 'Paste wasn’t allowed. Tap 📋 again and choose Paste, or long-press the box above and tap Paste.', 0); });
};
$('linkMineBox').onchange = () => {
  shortcutTrust = $('linkMineBox').checked; kvPut('shortcutTrust', shortcutTrust).catch(() => {});
  if (shortcutTrust && (stagedMedia || stagedMulti)) $('linkRights').checked = true;
};
let linkClassifier;
$('linkClose').onclick = () => { clipGen++; linkSession++; linkLoadCancel?.(); linkCtl?.cancel(); linkReset(); discardMedia(); $('linkSheet').hidden = true; };
$('linkStop').onclick = () => {
  if (linkCtl?.saving()) return say($('linkNote'), linkSaving, 0);
  clipGen++; linkSession++; linkLoadCancel?.(); linkCtl?.cancel(); linkReset(); $('linkStop').hidden = true; say($('linkNote'), 'Cancelled. Nothing was saved.', 0);
};
document.querySelectorAll('#linkAs button').forEach((b) => { b.onclick = () => { linkAs = b.dataset.as; document.querySelectorAll('#linkAs button').forEach((x) => x.classList.toggle('on', x === b)); }; });
// Check each file before committing the batch. Closing or replacing the sheet
// cancels preflight. Once the shared saver starts it must finish its library write.
async function saveShortcutBatch(batch, session) {
  const current = () => session === linkSession && stagedMulti === batch;
  const note = $('linkNote'), ready = [], rejected = [];
  try {
    if (!(await canKeepFiles())) {
      if (current()) say(note, 'Storage unavailable. Use a regular Safari tab and check free space before retrying.', 0);
      return;
    }
    for (const file of batch.files) {
      if (!current()) return;
      say(note, `Checking ${ready.length + rejected.length + 1} of ${batch.files.length}…`, 0);
      // Recheck duplicates in importFiles too, including files added during preflight.
      if (libHas(file)) { ready.push(file); continue; }
      const check = await verifyPlayable(file, { as: file.type === 'video/mp4' ? 'video' : 'audio' });
      (check.ok ? ready : rejected).push(file);
    }
  } catch {
    if (current()) say(note, 'Could not check this batch. Confirm rights and tap Import to retry.', 0);
    return;
  }
  if (!current()) return;
  let result = { saved: 0, existing: 0 };
  if (ready.length) {
    say(note, linkSaving, 0);
    try { result = await importFiles(ready); }
    catch {
      // The final library write can fail after blobs are stored. Keep the
      // batch so a retry can flush the index even when every file exists.
      if (current()) say(note, 'Save incomplete. Some files may be on this phone. Check space, confirm rights and tap Import to retry.', 0);
      return;
    }
  }
  if (!current()) return;
  const failed = ready.filter(file => !libHas(file));
  const retry = new Set([...failed, ...rejected]);
  const parts = [`Added ${result.saved}`];
  if (batch.dupes + result.existing) parts.push(`${batch.dupes + result.existing} duplicates`);
  if (batch.errors.length) parts.push(`skipped lines ${batch.errors.map(e => e.line).join(', ')}`);
  if (rejected.length) parts.push(`${rejected.length} could not play`);
  if (failed.length) parts.push(`${failed.length} failed to save`);
  if (retry.size) {
    stagedMulti = { files: batch.files.filter(file => retry.has(file)), errors: [], dupes: 0 };
    $('linkUrl').value = `${retry.size} remaining from Shortcut`;
    parts.push('Confirm rights and tap Import to retry remaining files');
  } else discardMedia();
  say(note, parts.join(' · ') + '.', 0);
}
$('linkGo').onclick = async () => {
  const note = $('linkNote');
  if (linkCtl?.saving()) return say(note, linkSaving, 0);
  if (linkRunning || linkCtl?.busy()) return say(note, 'Still working on the last import. Tap Cancel to stop it.', 0);   // never a silent tap
  clipGen++; // Explicit submission supersedes any outstanding clipboard read.
  linkRunning = true;                                                   // one import at a time, taken before any await
  const my = ++linkSession, url = $('linkUrl').value.trim(), rights = $('linkRights').checked, as = linkAs;
  let pairingNeeded=false;
  const local = stagedMedia, multi = stagedMulti;
  say(note, 'Starting…', 0); $('linkStop').hidden = false;
  try {
    if (multi) {
      if (!rights) { say(note, 'Confirm you own these files, then tap Import.', 0); return; }
      $('linkStop').hidden = true;
      await saveShortcutBatch(multi, my);
      return;
    }
    const imp = linkCtl ? null : await linkLoad();
    if (my !== linkSession) return;
    linkCtl ||= imp.createLinkController({ fetch: (...a) => fetch(...a), File, canKeepFiles, onSaving: () => { $('linkStop').hidden = true; }, verifyPlayable, importFiles, libHas, status: (t) => say(note, t.replace(/(\d+) bytes( of (\d+))?/, (m, a, b, c) => `${fmtB(+a)}${c ? ` of ${fmtB(+c)}` : ''}`), 0) });
    linkClassifier ||= imp.classifyLink;
    let token;
    if(!local && rights && ['youtube','tiktok','instagram'].includes(linkClassifier(url).platform)){
      say(note,'Checking sign-in…',0);
      pairingNeeded=true;
      token=await plannerToken();
      if(!token)throw Error('Sign in to Brain Dance in Settings to import social links');
      if(my!==linkSession || url!==$('linkUrl').value.trim() || !$('linkRights').checked)return;
      pairingNeeded=false;
    }
    const r=await linkCtl.start({url,as,rights,local,token});
    if (my !== linkSession) return;                                    // sheet was closed meanwhile: never touch a newer link (＋ Add's note shows the save)
    if(token && r.status==="interrupted")pairingNeeded=true;
    say(note, r.message, 0);
    if (r.status === 'imported' && $('linkUrl').value.trim() === url && stagedMedia === local) { discardMedia(); $('linkUrl').value = ''; }
  } catch (e) { if (my === linkSession) say(note, `Something went wrong (${e?.message || e?.name || 'unknown'}). Nothing was saved.`, 0); }
  finally {
    linkRunning = false;
    $('linkStop').hidden = true;
    if (my === linkSession && !pairingNeeded) linkReset();
    else if (note.textContent === linkSaving) say(note, '', 0);
  }
};

// Line icons (follow the theme colors, unlike emoji)
const svg = (d) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const IC = {
  play: svg('<path d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z"/>'),
  pause: svg('<rect x="5.5" y="4" width="4.5" height="16" rx="1.2"/><rect x="14" y="4" width="4.5" height="16" rx="1.2"/>'),
  next: svg('<path d="M4 5.6v12.8a.9.9 0 0 0 1.4.75L15 12.75a.9.9 0 0 0 0-1.5L5.4 4.85A.9.9 0 0 0 4 5.6z"/><rect x="17" y="4.5" width="3" height="15" rx="1"/>'),
  prev: svg('<path d="M20 5.6v12.8a.9.9 0 0 1-1.4.75L9 12.75a.9.9 0 0 1 0-1.5l9.6-6.4A.9.9 0 0 1 20 5.6z"/><rect x="4" y="4.5" width="3" height="15" rx="1"/>'),
  shuf: svg('<path d="M3 7h3.5c2 0 3.2.9 4.3 2.6l2.4 4.8c1.1 1.7 2.3 2.6 4.3 2.6H19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M3 17h3.5c1.4 0 2.4-.45 3.2-1.3M13.3 8.3c.8-.85 1.8-1.3 3.2-1.3H19" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M18 4l3 3-3 3zM18 14l3 3-3 3z"/>'),
  back: svg('<path d="M12 3.2a8.8 8.8 0 1 1-8.3 5.9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M2.6 4.4l1 5.2 5-1.6z"/>'),
  fwd: svg('<path d="M12 3.2a8.8 8.8 0 1 0 8.3 5.9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M21.4 4.4l-1 5.2-5-1.6z"/>'),
  rep: svg('<path d="M4 11V9.5A3.5 3.5 0 0 1 7.5 6H18M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><path d="M16 3l3.5 3L16 9zM8 15l-3.5 3L8 21z"/>'),
};
// ── Crop: each track can have its own start/end (the file itself is never changed) ──
const clipStart = (t) => Math.max(0, Number(t?.trimStart) || 0);
const clipEnd = (t, full) => { const f = full || t?.duration || 0, e = Number(t?.trimEnd) || 0; return e > clipStart(t) ? (f ? Math.min(e, f) : e) : f; };
const clipLen = (t) => Math.max(0, clipEnd(t) - clipStart(t));
const cropped = (t) => !!(Number(t?.trimStart) || Number(t?.trimEnd));
const parseTime = (v) => { v = String(v || '').trim(); if (!v) return 0; const parts = v.split(':').map(Number); if (parts.some((n) => !Number.isFinite(n))) return NaN; return parts.reduce((s, n) => s * 60 + n, 0); };
function startAt(el, s) { if (!s) return; const go = () => { try { el.currentTime = s; } catch { /* not ready */ } }; if (el.readyState >= 1) go(); else el.addEventListener('loadedmetadata', go, { once: true }); }

// ── Player ──
const au = $('au'), vid = $('vid');
let curBlob = null;
let queue = [], qi = -1, curUrl = null, curId = null, ctxName = '', watching = false, unlocked = false;
let listenOnly = false, videoFx = false, songFx = true, speed = 1;   // songFx: hit glitches on the song visualizer (was always on)
let hideNames = (() => { try { return localStorage.getItem('music-hide-names') === '1'; } catch { return false; } })();
const savePrefs = () => kvPut('prefs', { shuffle, repeat, listenOnly, videoFx, songFx, speed }).catch(() => {});
let shuffle = false, repeat = 'off', sleepAt = 0, sleepEnd = false;
// Sound always comes from <audio> (keeps playing when the app is closed or the phone is locked); a video is a muted picture kept in step with it
const act = () => au;
vid.muted = true; vid.setAttribute('muted', '');
const cur = () => byId(curId);
async function blobFor(t, note) {
  let b = onPhone.has(t.id) ? await fileGet(t.id) : null;
  if (!b && onPhone.has(t.id)) { onPhone.delete(t.id); if (await pruneVanished().catch(() => 0)) render(); }   // v43: its file went
  if (!b && t.cloud && navigator.onLine && signedIn()) {
    say(note, `Downloading "${t.title}" from your backup…`, 0);
    b = await getCloud(t.cloud); await storeBlob(t.id, b); onPhone.add(t.id); say(note, '', 1);
  }
  return b || null;
}
function shuffled(a) { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
let baseOrder = [];
function playList(ids, start = 0, name = '') {
  ids = ids.filter((id) => byId(id)); if (!ids.length) return say('addNote', 'Nothing to play here yet.');
  baseOrder = ids; ctxName = name;
  if (shuffle) { const first = ids[start] ?? ids[0]; queue = [first, ...shuffled(ids.filter((x) => x !== first))]; return playIndex(0); }
  queue = [...ids]; return playIndex(Math.max(0, Math.min(start, ids.length - 1)));
}
// ── Exact seeking for MP3s Safari can't seek ──
// Some MP3s (VBR without a seek table) make Safari guess their length; a jump then lands by guess, or not at all.
// mp3Probe reads the frames (fast, no decode) for the true length. On the first jump in such a song, the song is
// decoded once into plain PCM (WAV) in memory and the jump plays from that copy, where every second is exact.
// Normal playback, the stored file, the library and offline storage are untouched.
const mp3Info = new Map();   // track id → { needsExact, seconds }
function mp3Probe(buf) {
  const d = new Uint8Array(buf), n = d.length;
  let i = 0;
  if (d[0] === 0x49 && d[1] === 0x44 && d[2] === 0x33) i = 10 + ((d[6] & 127) << 21 | (d[7] & 127) << 14 | (d[8] & 127) << 7 | (d[9] & 127)) + (d[5] & 0x10 ? 10 : 0);
  const BR1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], BR2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], SR = [44100, 48000, 32000];
  const head = (p) => {
    if (p + 4 > n || d[p] !== 0xFF || (d[p + 1] & 0xE0) !== 0xE0) return null;
    const ver = (d[p + 1] >> 3) & 3, layer = (d[p + 1] >> 1) & 3, bi = d[p + 2] >> 4, si = (d[p + 2] >> 2) & 3;
    if (ver === 1 || layer !== 1 || bi === 0 || bi === 15 || si === 3) return null;
    const v1 = ver === 3, sr = SR[si] / (v1 ? 1 : ver === 2 ? 2 : 4), br = (v1 ? BR1 : BR2)[bi] * 1000;
    return { size: Math.floor((v1 ? 144 : 72) * br / sr) + ((d[p + 2] >> 1) & 1), br, sr, spf: v1 ? 1152 : 576, mono: (d[p + 3] >> 6) === 3, v1 };
  };
  let start = -1;
  for (let p = i, lim = Math.min(n, i + 65536); p < lim; p++) { const h = head(p); if (h && head(p + h.size)) { start = p; break; } }
  if (start < 0) return null;
  const f0 = head(start), side = f0.v1 ? (f0.mono ? 17 : 32) : (f0.mono ? 9 : 17);
  const tag = String.fromCharCode(...d.subarray(start + 4 + side, start + 8 + side));
  if (tag === 'Xing' || String.fromCharCode(...d.subarray(start + 36, start + 40)) === 'VBRI') return { needsExact: false };
  let frames = 0; const rates = new Set();
  for (let p = tag === 'Info' ? start + f0.size : start; p < n;) { const h = head(p); if (!h) break; frames++; rates.add(h.br); p += h.size; }
  return { needsExact: frames > 10 && rates.size > 1, seconds: frames * f0.spf / f0.sr };
}
// Decoded PCM copy as a WAV blob (16-bit). Kept to about 64 MB so long songs fit in the phone's memory:
// full quality (44.1 kHz stereo) up to about 6 minutes, then a lower rate, then mono for very long files.
function wavPlan(seconds) {
  const fits = (rate, ch) => !(seconds > 0) || seconds * rate * ch * 2 <= 64e6;
  for (const [rate, ch] of [[44100, 2], [32000, 2], [22050, 2], [22050, 1], [16000, 1]]) if (fits(rate, ch)) return { rate, ch };
  return null;   // longer than ~33 minutes: too big to copy, jump the old way
}
async function toWav(blob, seconds) {
  const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext, plan = wavPlan(seconds);
  if (!plan) throw new Error('too long');
  const ab = await blob.arrayBuffer(), oc = new OAC(2, 1, plan.rate);
  const buf = await new Promise((res, rej) => { const p = oc.decodeAudioData(ab, res, rej); if (p && p.then) p.then(res, rej); });
  const ch = Math.min(plan.ch, buf.numberOfChannels), mono = ch === 1 && buf.numberOfChannels > 1, len = buf.length;
  // The estimate can be short (Codex #36): check the real size before allocating, never past the 64 MB plan.
  if (len * ch * 2 > 64e6) throw new Error('too long');
  const out = new DataView(new ArrayBuffer(44 + len * ch * 2)), sr = buf.sampleRate;
  const w = (o, s) => { for (let k = 0; k < s.length; k++) out.setUint8(o + k, s.charCodeAt(k)); };
  w(0, 'RIFF'); out.setUint32(4, 36 + len * ch * 2, true); w(8, 'WAVEfmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, sr, true); out.setUint32(28, sr * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); w(36, 'data'); out.setUint32(40, len * ch * 2, true);
  const R = mono ? buf.getChannelData(1) : null, data = mono ? [buf.getChannelData(0).map((v, i2) => (v + R[i2]) / 2)] : [...Array(ch)].map((_, c) => buf.getChannelData(c));
  for (let i2 = 0, o = 44; i2 < len; i2++) for (let c = 0; c < ch; c++, o += 2) { const v = Math.max(-1, Math.min(1, data[c][i2])); out.setInt16(o, v < 0 ? v * 0x8000 : v * 0x7FFF, true); }
  return new Blob([out.buffer], { type: 'audio/wav' });
}
const noExact = new WeakSet();     // song files that can't be decoded here (permanent): don't decode again on every drag
let pcmFor = null, exact = null;   // pcmFor: track id now playing from its exact copy; exact: one preparation at a time
let skipping = 0, sourceRequest = 0;
// Claim playback only when actually playing. Recover only an OS interruption,
 // never an explicit media pause, end of track, or a different track.
let interruptedTrack=null;
au.addEventListener('playing',()=>{
 try{if(navigator.audioSession)navigator.audioSession.type='playback'}catch{}
});
try{
 const session=navigator.audioSession;
 session?.addEventListener('statechange',()=>{
   if(session.state==='interrupted'){
     interruptedTrack=!au.paused?au.currentSrc:null;
     checkpoint(true);
   }else if(session.state==='active'&&interruptedTrack){
     const src=interruptedTrack;interruptedTrack=null;
     if(src===au.currentSrc&&au.paused&&!au.ended&&!au.error)au.play().catch(()=>say('playerNote','Tap play to resume.'));
   }
 });
}catch{}

au.addEventListener('stalled', () => {
  const src = au.src;
  setTimeout(() => {
    if (src === au.src && !au.paused && au.readyState < 3)
      say('playerNote', 'Audio stalled. Waiting for data.');
  }, 3000);
});
// Device-only recovery. Never fetch media or start playback on launch.
function resumeKey() {
  const session = JSON.parse(localStorage.getItem('planner-session') || 'null');
  if (session && !session.user?.id) return null;
  return 'bd-resume-v1:' + (session?.user?.id || 'offline');
}
let checkpointAt = -Infinity, playbackOwner = null;
function checkpoint(force = false) {
  try {
    if (!curId || queue[qi] !== curId || au.seeking || !au.readyState || au.currentSrc !== curUrl) return;
    if (!force && performance.now() - checkpointAt < 5000) return;
    const key = resumeKey();
    if (!key || key !== playbackOwner) return;
    const pos = au.currentTime;
    if (au.ended) { localStorage.removeItem(key); return; }
    if (!Number.isFinite(pos) || pos < 1) return;
    localStorage.setItem(key, JSON.stringify({id:curId, pos, queue, baseOrder, qi, ctxName}));
    checkpointAt = performance.now();
  } catch { /* private storage unavailable */ }
}
function recovery() {
  try {
    const key = resumeKey(), saved = key && JSON.parse(localStorage.getItem(key));
    if (!saved || !Number.isFinite(saved.pos) || saved.pos < 1 || !Array.isArray(saved.queue)
        || !Number.isInteger(saved.qi) || saved.queue[saved.qi] !== saved.id
        || !byId(saved.id) || !onPhone.has(saved.id)) return null;
    const ids = new Set(lib.tracks.map(t => t.id));
    return {queue:saved.queue.filter(id => ids.has(id)), index:saved.queue.slice(0,saved.qi).filter(id => ids.has(id)).length,
      base:(Array.isArray(saved.baseOrder) ? saved.baseOrder : saved.queue).filter(id => ids.has(id)),
      name:typeof saved.ctxName === 'string' ? saved.ctxName : '', pos:saved.pos};
  } catch { return null; }
}
au.addEventListener('timeupdate', () => checkpoint());
for (const event of ['pause','ended','seeked']) au.addEventListener(event, () => checkpoint(true));
window.addEventListener('pagehide', () => checkpoint(true));
document.addEventListener('visibilitychange', () => { if (document.hidden) checkpoint(true); });
async function playIndex(i, autoplay = true, resumePos = 0) {
  let owner = null;
  try { owner = resumeKey(); } catch { /* storage disabled */ }
  const t = byId(queue[i]); if (!t) return;
  const request = ++sourceRequest;
  qi = i;
  let blob = null;
  try { blob = await blobFor(t, 'playerNote'); } catch (err) { say('playerNote', err.message); }
  if (request !== sourceRequest || queue[i] !== t.id) return;
  if (!blob) {
    say('addNote', `"${t.title}" isn't on this phone${t.cloud ? '' : ' (add the file here, or back it up from the phone that has it)'}. Skipping.`);
    if (++skipping < queue.length && i + 1 < queue.length) return playIndex(i + 1, autoplay);
    skipping = 0; return;
  }
  skipping = 0;
  const mime = blob.type || t.mime || (/\.mp3$/i.test(t.fileName || '') ? 'audio/mpeg' : /\.m4a$/i.test(t.fileName || '') ? 'audio/mp4' : /\.mov$/i.test(t.fileName || '') ? 'video/quicktime' : t.kind === 'video' ? 'video/mp4' : 'audio/mpeg');
  if (blob.type !== mime) blob = blob.slice(0, blob.size, mime);
  if (curUrl) URL.revokeObjectURL(curUrl);
  curBlob = blob; curUrl = URL.createObjectURL(blob); curId = t.id; pcmFor = null; seekGen++;
  if (mime === 'audio/mpeg' && t.kind !== 'video' && !mp3Info.has(t.id)) blob.arrayBuffer().then((ab) => { mp3Info.set(t.id, mp3Probe(ab)); if (curId === t.id) tick(); }).catch(() => {});
  // Videos show as video (their own shape) unless he picked "Listen only"; songs get the sound strip
  const wantWatch = t.kind === 'video' && !listenOnly && !document.hidden;
  if (watching !== wantWatch) { vid.pause(); watching = wantWatch; vid.hidden = !watching; $('bigArt').hidden = watching; }
  au.src = curUrl; au.playbackRate = speed;
  if (watching) { vid.src = curUrl; vid.playbackRate = speed; } else if (vid.getAttribute('src')) { vid.removeAttribute('src'); vid.load(); }
  playbackOwner = owner;
  checkpointAt = -Infinity;
  if (resumePos) {
    const restore = () => {
      if (request !== sourceRequest || curId !== t.id || au.currentSrc !== curUrl) return;
      const end = clipEnd(t, au.duration);
      startAt(au, end && resumePos >= end - 0.2 ? clipStart(t) : Math.max(clipStart(t), resumePos));
    };
    if (au.readyState >= 1) restore(); else au.addEventListener('loadedmetadata', restore, {once:true});
  } else startAt(act(), clipStart(t));
  t.plays = (t.plays || 0) + 1; t.lastPlayed = Date.now();
  lib.recent = [t.id, ...(lib.recent || []).filter((x) => x !== t.id)].slice(0, 60);
  saveLib();
  setSession(t); renderNow(); render();
  if (autoplay) await playNow();
  sendState();
}
async function playNow() {
  try { await act().play(); unlocked = true; } catch (err) { say('playerNote', err.name === 'NotAllowedError' ? 'Tap ▶ to start.' : `Can't play this file: ${err.message || err.name}`); renderNow(); }
}
function togglePlay() {
  if (!curId && !sourceRequest) {
    const saved = recovery();
    if (saved) {
      queue = saved.queue; baseOrder = saved.base; ctxName = saved.name;
      return playIndex(saved.index, true, saved.pos);
    }
  }
  if (!curId) { const ids = visibleIds(); if (ids.length) playList(ids, 0, tabName()); return; }
  if (act().paused) playNow(); else act().pause();
}
function next(auto = false) {
  if (!queue.length) return;
  if (qi + 1 < queue.length) return playIndex(qi + 1);
  if (repeat === 'all') { if (shuffle) queue = shuffled(baseOrder); return playIndex(0); }
  if (auto) { act().pause(); act().currentTime = clipStart(cur()); renderNow(); sendState(); }
}
function prev() {
  const s0 = clipStart(cur()), into = act().currentTime - s0;
  if (into > 3 || qi <= 0) { if (qi <= 0 && repeat === 'all' && into <= 3 && queue.length > 1) return playIndex(queue.length - 1); act().currentTime = s0; return; }
  playIndex(qi - 1);
}
function setShuffle(on) {
  shuffle = on;
  if (curId && baseOrder.length) queue = on ? [curId, ...shuffled(baseOrder.filter((x) => x !== curId))] : [...baseOrder];
  if (curId) qi = queue.indexOf(curId);
  savePrefs(); renderNow();
}
function setRepeat(r) { repeat = r; savePrefs(); renderNow(); }
// Watch mode: show the picture (muted <video>) in step with the sound
function setWatching(on) {
  const t = cur(); if (on && t?.kind !== 'video') return;
  watching = on;
  if (on) { if (vid.src !== curUrl) vid.src = curUrl; vid.playbackRate = speed; startAt(vid, au.currentTime); vid.hidden = false; $('bigArt').hidden = true; if (!au.paused) vid.play().catch(() => {}); }
  else { vid.pause(); vid.hidden = true; $('bigArt').hidden = false; vid.removeAttribute('src'); vid.load(); setTimeout(vizStart, 50); }
  renderNow();
}
function syncVid(force) {
  if (!watching || !vid.getAttribute('src')) return;
  if (force || Math.abs(vid.currentTime - au.currentTime) > 0.3) { try { vid.currentTime = au.currentTime; } catch { /* not ready */ } }
  if (au.paused && !vid.paused) vid.pause(); else if (!au.paused && vid.paused && !document.hidden) vid.play().catch(() => {});
}
au.addEventListener('play', () => syncVid(true)); au.addEventListener('pause', () => syncVid()); au.addEventListener('seeked', () => syncVid(true));
au.addEventListener('timeupdate', () => syncVid());
au.addEventListener('ratechange', () => { vid.playbackRate = au.playbackRate; });
// Back in the app: picture catches up with the sound
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) { pollShadow(); if (cur()?.kind === 'video' && !watching && !listenOnly && curUrl) setWatching(true); else syncVid(true); renderNow(); }
});
let ending = false;
function clipDone(el) {
  if (ending) return; ending = true; setTimeout(() => { ending = false; }, 600);
  if (sleepEnd) { sleepEnd = false; el.pause(); say('playerNote', 'Sleep timer: stopped.'); renderNow(); sendState(); return; }
  if (repeat === 'one') { el.currentTime = clipStart(cur()); el.play().catch(() => {}); } else next(true);
}
for (const el of [au]) {
  el.addEventListener('ended', () => { if (el === act()) clipDone(el); });
  el.addEventListener('play', () => { if (el === act()) { renderNow(); sendState(); vizStart(); fxStart(); } });
  el.addEventListener('pause', () => { if (el === act()) { renderNow(); sendState(); } });
  el.addEventListener('timeupdate', () => { if (el === act()) tick(); });
  el.addEventListener('loadedmetadata', () => { const t = cur(); if (t && el === act() && !envs.get(t.id)?.dur && Number.isFinite(el.duration) && Math.abs((t.duration || 0) - el.duration) > 1) { t.duration = el.duration; saveLib(false); } });
}

// Length of the current file: Safari sometimes reports NaN/Infinity for files played from phone storage
// Songs: the visualizer's full decode gives the exact length (Safari can misreport some MP3s), so it wins when known.
// A length shorter than the play position is wrong: return 0 so the times show as unknown instead of a full bar.
function fullLen(el = act()) {
  const t = cur(), mi = t && mp3Info.get(t.id);
  if (mi?.needsExact && pcmFor !== t.id && mi.seconds > 0) return mi.seconds;
  const dec = t && t.kind !== 'video' ? envs.get(t.id)?.dur : 0;
  if (Number.isFinite(dec) && dec > 0) { if (Math.abs((t.duration || 0) - dec) > 1) { t.duration = dec; saveLib(false); } return dec; }
  const ok = (v) => Number.isFinite(v) && v > 0 && (el.currentTime || 0) <= v + 1;
  if (ok(el.duration)) return el.duration;
  try { if (el.seekable?.length) { const e = el.seekable.end(el.seekable.length - 1); if (ok(e)) return e; } } catch { /* none yet */ }
  return ok(t?.duration) ? t.duration : 0;
}
// Jump to a spot (seconds into the file). Problem MP3s jump on their exact copy (above). Otherwise as before; if
// Safari ignores the jump, reload the same file starting there. Every pending retry belongs to one track and source,
// and a newer jump or a new song cancels it.
let seekGen = 0;
function seekTo(sec, manual = false) {
  const el = act(), t = cur(); if (!t || !Number.isFinite(sec)) return;
  sec = Math.max(0, Math.min(sec, Math.max(0, fullLen(el) - 0.3)));
  const gen = ++seekGen, mi = mp3Info.get(t.id);
  // Manual song seeks can report success even while a compressed source plays the wrong passage.
  const duration = fullLen(el);
  const manualAudio = manual && t.kind !== 'video' && curBlob && duration > 0 &&
    duration <= 360 && /^(audio\/(mpeg|mp3|mp4|x-m4a|aac))(;|$)/i.test(curBlob.type);
  if ((manualAudio || mi?.needsExact || exact?.blob === curBlob && exact?.id === t.id) && pcmFor !== t.id && el === au && !noExact.has(curBlob)) return seekExact(t, sec, gen);
  if (el === au && pcmFor === t.id) {             // on the exact copy: a drag while its metadata is still loading must win
    exactTarget = sec;                             // (Codex #36: the pending loadedmetadata reads exactTarget)
    if (el.readyState < 1) { tick(true); return; }
  }
  try { el.currentTime = sec; } catch { /* checked below */ }
  tick(true);
  const src = curUrl;
  setTimeout(() => {
    if (gen !== seekGen || curId !== t.id || curUrl !== src || el.seeking || Math.abs(el.currentTime - sec) < 1.5) return;
    const playing = !el.paused;
    el.addEventListener('loadedmetadata', () => { if (gen !== seekGen || curId !== t.id) return; try { el.currentTime = sec; } catch { /* */ } if (playing) el.play().catch(() => {}); tick(true); }, { once: true });
    el.src = `${src}#t=${sec.toFixed(2)}`; el.load();
    setTimeout(() => { if (gen === seekGen && curId === t.id && Math.abs(el.currentTime - sec) > 1.5) say('playerNote', `This file won't jump (stuck at ${fmtT(el.currentTime - clipStart(t))}). Tell Claude which song.`, 0); }, 2500);
  }, 1200);
}
function seekExact(t, sec, gen) {
  const el = au;
  exactTarget = sec; tick(true);
  if (exact?.id === t.id && exact.blob === curBlob) return;                      // already preparing: it will use the newest target
  say('playerNote', 'Getting exact seeking ready for this song…');
  const blob = curBlob, job = exact = { id: t.id, blob };
  const stale = () => curId !== t.id || curBlob !== blob;   // another song, or the same song reloaded
  toWav(blob, mp3Info.get(t.id)?.seconds || fullLen(el)).then((wav) => {
    if (exact === job) exact = null;
    if (stale()) return;
    // Play/pause intent is read now (not when the drag started): pausing during the decode keeps it paused,
    // and extra drags only move the target (Codex #36). Taps during the short source load are followed too.
    let playAfter = !el.paused;
    const onPlay = () => { playAfter = true; }, onPause = () => { playAfter = false; };
    const old = curUrl, url = URL.createObjectURL(wav), want = () => exactTarget;
    curUrl = url; pcmFor = t.id;
    el.addEventListener('loadstart', () => { el.addEventListener('play', onPlay); el.addEventListener('pause', onPause); }, { once: true });
    el.addEventListener('loadedmetadata', () => {
      el.removeEventListener('play', onPlay); el.removeEventListener('pause', onPause);
      if (stale() || curUrl !== url) return;
      try { el.currentTime = want(); } catch { /* */ }
      if (playAfter && el.paused) el.play().catch(() => {});
      tick(true); URL.revokeObjectURL(old); say('playerNote', '');
    }, { once: true });
    if (playAfter) el.pause();                         // our own pause before the swap, so it isn't read as a tap
    el.src = url; el.load();
  }).catch((err) => {                                  // can't decode here: jump the old way (by Safari's guess)
    if (exact === job) exact = null;
    // A file Safari can't decode, or one too long for the copy, stays that way: remember it for this file only.
    if (!err || err.name === 'EncodingError' || err.message === 'too long') noExact.add(blob);
    if (stale()) return;
    mp3Info.set(t.id, { needsExact: false }); try { el.currentTime = exactTarget; } catch { /* */ } tick(true);
    say('playerNote', "This song can't jump exactly on this phone; it jumps close by.", 0);
  });
}
let exactTarget = 0;

// ── Lock screen / Control Center ──
// Default art is derived, never saved as a user cover or synced to the cloud.
const shard = new Image();
let activeShard;
const shardGlyph={
A:'M0 100L21 0H55L76 100H54L51 81H24L20 100ZM28 62H47L38 15Z',
B:'M0 0H63L74 11V40L63 49L75 58V92L62 100H0ZM21 19V40H53V19ZM21 59V81H54V59Z',
D:'M0 0H57L75 18V85L60 100H0ZM21 19V81H54V26L47 19Z',
E:'M0 0H82L64 19H22V40H62L48 59H22V81H73L61 100H0Z',
F:'M0 0H82L65 20H22V43H66L49 62H22V95L0 114Z',
G:'M15 0H76L59 20H22V80H54V60H34L45 42H75V86L61 100H0V16Z',
K:'M0 0H22V40L56 0H80L42 47L84 112L53 96L24 58H22V100H0Z',
L:'M0 0H22V80H80L61 100H0Z',
N:'M0 100V0H21L55 60V0H75V100H55L20 40V100Z',
O:'M16 0H76V85L60 100H0V16ZM22 25V80H49L54 75V20H27Z',
P:'M0 0H63L75 12V55L61 69H22V100H0ZM22 20V49H53V20Z',
R:'M0 0H63L75 12V51L60 65H51L78 104L50 98L28 65H21V100H0ZM21 20V46H53V20Z',
S:'M15 0H79L62 19H22V37L75 48V85L60 100H-6L12 81H53V64L0 53V15Z',
T:'M0 0H79L68 20H48V95L26 108V20H0Z',
U:'M0 0H21V80H53V0H75V86L61 100H12L0 88Z',
W:'M0 0H19L23 62L33 26H44L54 62L57 0H76L67 100H48L38 68L29 100H9Z',
Y:'M-3 0H21L38 40L55 0H81L49 62V95L27 112V62Z'}
Object.assign(shardGlyph,{
C:'M15 0H78L61 20H22V80H77L60 100H0V15Z',
H:'M0 0H21V40H54V0H75V100H54V60H21V100H0Z',
I:'M10 0H75L64 17H48V83H73L62 100H4L13 83H27V17H10Z',
J:'M9 0H75V85L60 100H0V64H21V80H54V20H9Z',
M:'M0 100V0H20L38 45L56 0H76V100H57V42L38 83L19 42V100Z',
Q:'M16 0H76V83L66 92L76 108L51 100H0V16ZM22 20V80H41L32 61H50L55 69V20Z',
V:'M0 0H22L38 71L54 0H76L51 100H24Z',
X:'M0 0H24L38 31L54 0H78L51 49L78 100H54L38 68L22 100H-2L25 49Z',
Z:'M0 0H76V18L28 80H80L66 100H0V82L48 20H0Z'
});
const shardPresets = [
[['GO',152,143,183,99],['EASY',147,249,330,114],['(NIGHTCORE SPED UP)',126,390,323,42]],
[['OUTLAWS',132,157,343,80],['GET NO',170,249,301,85],['ENTRY',139,347,291,95]],
[['LA',156,153,192,127],['ESPADA',146,292,329,130]],
[['FREAK',148,162,339,123],['ON',212,297,234,127]],
[['BLOW',150,166,331,160],['(SPED UP)',139,345,295,76]]
];
function shardLayout(title) {
  const name=String(title||'Music').trim().toUpperCase().replace(/\s+/g,' ')||'MUSIC';
  const preset=shardPresets.find(rows=>rows.map(r=>r[0]).join(' ')===name);
  if(preset) return preset;
  const sub=name.match(/ (\([^()]+\))$/)?.[1];
  const words=(sub?name.slice(0,-sub.length-1):name).split(' ');
  const limit=Math.max(7,Math.ceil(Math.sqrt(name.length*2.7)));
  const lines=[];
  for(const word of words){
    const prev=lines.at(-1);
    if(prev && !(words.length===2 && !sub) && prev.length+word.length+1<=limit) lines[lines.length-1]+=' '+word;
    else lines.push(word);
  }
  const step=Math.min(180,(sub?214:285)/lines.length);
  const rows=lines.map((line,i)=>{
    const w=Math.min(337,Math.max(140,line.length*step*.85));
    const h=Math.min(step*.87,740/line.length);
    const x=150+(337-w)*(lines.length===1?.5:i%2?.84:.08);
    return [line,x,292-(sub?35:0)+(i-(lines.length-1)/2)*step-h/2,w,h];
  });
  if(sub) rows.push([sub,141,378,305,Math.min(53,800/sub.length)]);
  return rows;
}
// The same geometry drives miniature SVGs and full-size canvas artwork.
function shardShapes(title,draw){
  for(const [line,x,y,w,h] of shardLayout(title)){
    if(line.startsWith('(')||/[^A-Z ]/.test(line)){
      draw(null,line,x,y,w,h);continue;
    }
    const scale=w/(line.length*92-12);
    let offset=0;
    for(const c of line){
      if(c===' '){offset+=34;continue}
      draw(shardGlyph[c],null,x+offset*scale,y,scale,h/100);
      offset+=92;
    }
  }
}
function shardHtml(t){
  let body='';
  shardShapes(t.title,(path,label,x,y,w,h)=>{
    const tr='translate('+x+' '+y+') skewX(-13)';
    body+=path?'<path transform="'+tr+' scale('+w+' '+h+')" d="'+path+'"/>':
      '<text transform="'+tr+'" y="'+h+'" font-size="'+h*1.52+'" textLength="'+w+'" lengthAdjust="spacingAndGlyphs">'+esc(label)+'</text>';
  });
  return '<svg aria-hidden="true" viewBox="0 0 600 600" width="100%" height="100%"><image href="./shard.webp" width="600" height="600"/><g class="shardTitle" fill="#ffaba3" fill-rule="evenodd" style="filter:drop-shadow(0 1px 2px #f21)" font-family="Rajdhani,sans-serif" font-weight="700">'+body+'</g></svg>';
}
function songArt(t) {
  if (arts.has(t.id) || t.kind === 'video') return arts.get(t.id);
  if (!shard.naturalWidth) return null;
  const title = hideNames ? '' : t.title || 'Music';
  if (activeShard?.title === title) return activeShard.url;
  const cv = document.createElement('canvas'); cv.width = cv.height = 600;
  const ctx = cv.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(shard,0,0,600,600);

  if(title) shardShapes(title,(path,label,x,y,w,h)=>{
    ctx.save(); ctx.translate(x,y); ctx.transform(1,0,-.231,1,0,0);
    ctx.fillStyle='#ffaba3'; ctx.shadowColor='#ff0019';
    const shape=path && new Path2D(path);
    if(shape) ctx.scale(w,h);
    else {
      ctx.font='700 '+h*1.52+'px Rajdhani,sans-serif';
      ctx.scale(w/Math.max(1,ctx.measureText(label).width),1);
    }
    for(const blur of [24,9,3]){
      ctx.shadowBlur=blur;
      if(shape) ctx.fill(shape,'evenodd'); else ctx.fillText(label,0,h);
    }
    ctx.restore();
  });
  activeShard = {title,url:cv.toDataURL('image/jpeg',.93)};
  return activeShard.url;
}
shard.onload = async () => {
  await document.fonts?.load('700 48px Rajdhani').catch(() => {});
  activeShard = null;
  const t = cur();
  if (t && !arts.has(t.id) && t.kind !== 'video') { vizSet(t); setSession(t); }
};
shard.src = './shard.webp';

function setSession(t) {
  if (!('mediaSession' in navigator)) return;
  const art = t.kind === 'video' || hideNames ? null : songArt(t);
  const icon = [{ src: new URL('icon-512.png?v=4', location.href).href, sizes: '512x512', type: 'image/png' }];
  let artwork = icon;
  if (art) {   // a picture blob URL works on the lock screen more reliably than a long data URL
    try { if (setSession.u) URL.revokeObjectURL(setSession.u); const bin = atob(art.split(',')[1]), buf = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);
      setSession.u = URL.createObjectURL(new Blob([buf], { type: 'image/jpeg' })); const px = !arts.has(t.id) || art.length > 60000 ? '600x600' : '320x320';
      artwork = [{ src: setSession.u, sizes: px, type: 'image/jpeg' }, ...icon]; } catch { /* use the icon */ }
  }
  // names hidden: the lock screen shows no title, artist or cover either
  const md = hideNames ? { title: 'Playing', artist: 'Saints//Music', album: '', artwork } : { title: t.title, artist: t.artist || 'Saints//Music', album: ctxName || t.album || '', artwork };
  try { navigator.mediaSession.metadata = new MediaMetadata(md); } catch { /* old browser */ }
}
if ('mediaSession' in navigator) {
  const h = (a, f) => { try { navigator.mediaSession.setActionHandler(a, f); } catch { /* unsupported */ } };
  h('play', () => playNow()); h('pause', () => {interruptedTrack=null;act().pause()});
  h('previoustrack', () => prev()); h('nexttrack', () => next());
  h('seekto', (e) => seekTo(clipStart(cur()) + e.seekTime));
  h('stop', () => {interruptedTrack=null;act().pause()});
}
let lastPos = 0;
function tick(force) {
  const el = act(), t = cur(), full = fullLen(el), s = clipStart(t), e = clipEnd(t, full), d = Math.max(0, e - s), p = Math.max(0, (el.currentTime || 0) - s);
  if (t && Number(t.trimEnd) && !el.paused && el.currentTime >= e - 0.12) { clipDone(el); return; }
  if (!seeking) { drawSeek(d ? Math.min(p, d) / d : 0); $('tNow').textContent = fmtT(p); $('tLeft').textContent = rightTime(t, d, p); }
  $('miniProg').style.width = d ? `${Math.min(100, (p / d) * 100)}%` : '0';
  if (sleepAt && Date.now() >= sleepAt) { sleepAt = 0; el.pause(); say('playerNote', 'Sleep timer: stopped.'); }
  if ('mediaSession' in navigator && navigator.mediaSession.setPositionState && d && (force || Date.now() - lastPos > 4000)) {
    lastPos = Date.now(); try { navigator.mediaSession.setPositionState({ duration: d, position: Math.min(p, d), playbackRate: el.playbackRate || 1 }); } catch { /* ok */ }
  }
}
let seeking = false;
const clipD = () => { const t = cur(); return Math.max(0, clipEnd(t, fullLen()) - clipStart(t)); };
// Custom scrubber: tap anywhere to jump, or drag from anywhere on the bar
const seekEl = $('seek');
let seekFrac = 0;
function drawSeek(f) {
  seekFrac = Math.max(0, Math.min(1, f || 0));
  $('seekFill').style.width = `${seekFrac * 100}%`; $('seekKnob').style.left = `${seekFrac * 100}%`;
  seekEl.setAttribute('aria-valuenow', String(Math.round(seekFrac * 100)));
}
const fracAt = (x) => { const r = seekEl.querySelector('.rail').getBoundingClientRect(); return r.width ? (x - r.left) / r.width : 0; };
function seekPreview(x) { drawSeek(fracAt(x)); const d = clipD(); $('tNow').textContent = fmtT(d * seekFrac); $('tLeft').textContent = rightTime(cur(), d, d * seekFrac); }
function rightTime(t, d, p) { return !d ? '--:--' : t?.kind === 'video' ? `-${fmtT(Math.max(0, d - p))}` : fmtT(d); }
function seekCommit(e) { if (!seeking) return; seeking = false; seekEl.classList.remove('drag'); const d = clipD(); if (d) seekTo(clipStart(cur()) + d * Math.min(seekFrac, 0.999), true); }
if (window.PointerEvent) {
  seekEl.addEventListener('pointerdown', (e) => { e.preventDefault(); seeking = true; seekEl.classList.add('drag'); try { seekEl.setPointerCapture(e.pointerId); } catch { /* fine */ } seekPreview(e.clientX); });
  seekEl.addEventListener('pointermove', (e) => { if (seeking) seekPreview(e.clientX); });
  seekEl.addEventListener('pointerup', seekCommit); seekEl.addEventListener('pointercancel', seekCommit); seekEl.addEventListener('lostpointercapture', seekCommit);
} else {
  seekEl.addEventListener('touchstart', (e) => { seeking = true; seekEl.classList.add('drag'); seekPreview(e.touches[0].clientX); }, { passive: true });
  seekEl.addEventListener('touchmove', (e) => { if (seeking) { e.preventDefault(); seekPreview(e.touches[0].clientX); } }, { passive: false });
  seekEl.addEventListener('touchend', () => seekCommit()); seekEl.addEventListener('touchcancel', seekCommit);
}
seekEl.addEventListener('keydown', (e) => { const step = e.key === 'ArrowRight' ? 10 : e.key === 'ArrowLeft' ? -10 : 0; if (step) { e.preventDefault(); jump(step); } });
setInterval(() => { if (sleepAt && Date.now() >= sleepAt) tick(); }, 15000);

// ── Now-playing UI ──
const artHtml = (id, fallback, t = byId(id)) => arts.get(id) ? `<img src="${arts.get(id)}" alt="">` : t && t.kind !== "video" ? shardHtml(t) : fallback;
function renderNow() {
  const t = cur(), playing = !!t && !act().paused;
  const saved = !t && !sourceRequest && recovery();
  $('miniNext').hidden = !!saved;
  $('mini').hidden = !t && !saved;
  if (saved) {
    const item = byId(saved.queue[saved.index]);
    $('miniArt').innerHTML = artHtml(item.id, item.kind === 'video' ? '🎬' : '♪');
    $('miniT').textContent = item.title;
    $('miniA').textContent = 'Resume · ' + fmtT(saved.pos);
    $('miniPP').innerHTML = IC.play;
  }
  if (!t) return;
  $('miniArt').innerHTML = artHtml(t.id, t.kind === 'video' ? '🎬' : '♪', t);
  $('miniT').textContent = t.title; $('miniA').textContent = t.artist || (t.kind === 'video' ? 'Video' : '');
  $('miniPP').innerHTML = playing ? IC.pause : IC.play; $('pp').innerHTML = playing ? IC.pause : IC.play;
  if (vizFor !== t.id) vizSet(t);
  vizStart(); fxShow();
  { const vfx = t.kind === 'video' && watching, on = vfx ? videoFx : songFx; $('fxBtn').hidden = t.kind === 'video' && !watching; $('fxBtn').classList.toggle('on', on); $('fxBtn').textContent = on ? '⚡ Glitch FX on' : '⚡ Glitch FX'; }
  $('pT').textContent = t.title; $('pA').textContent = [t.artist, t.album].filter(Boolean).join(' · ') || (t.kind === 'video' ? 'Video' : 'Unknown artist');
  $('ctx').textContent = `${ctxName || 'Library'} · ${qi + 1}/${queue.length}`;
  $('player').querySelector('.card').classList.toggle('playing', playing);
  $('shuf').classList.toggle('on', shuffle);
  $('rep').classList.toggle('on', repeat !== 'off'); $('rep').innerHTML = IC.rep + (repeat === 'one' ? '<small>1</small>' : '');
  $('watch').hidden = t.kind !== 'video'; $('watch').textContent = watching ? '🎧 Listen only' : '🎬 Watch video'; $('watch').classList.toggle('on', watching);
  $('loop').classList.toggle('on', repeat === 'one'); $('loop').textContent = repeat === 'one' ? '🔂 Looping' : '🔂 Loop song';
  $('speed').textContent = `⏩ ${speed}×`; $('speed').classList.toggle('on', speed !== 1);
  $('sleep').classList.toggle('on', !!(sleepAt || sleepEnd));
  $('sleep').textContent = sleepAt ? `☾ ${Math.max(1, Math.round((sleepAt - Date.now()) / 60000))} min` : sleepEnd ? '☾ End of song' : '☾ Sleep timer';
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  tick();
}
$('miniPP').onclick = (e) => { e.stopPropagation(); togglePlay(); };
$('miniNext').onclick = (e) => { e.stopPropagation(); next(); };
$('mini').onclick = () => { if (!curId) return togglePlay(); $('player').hidden = false; renderNow(); vizStart(); };
$('closePlayer').onclick = () => { $('player').hidden = true; };
// ±10 s, kept inside the song's crop
function jump(sec) { const t = cur(); if (!t) return; const s = clipStart(t), e = clipEnd(t, fullLen()); seekTo(Math.max(s, Math.min(act().currentTime + sec, (e || Infinity) - 0.5))); }
// Speed (pitch stays natural)
const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
function setSpeed(v) { speed = v; for (const el of [au, vid]) { el.defaultPlaybackRate = v; el.playbackRate = v; try { el.preservesPitch = true; el.webkitPreservesPitch = true; } catch { /* */ } } savePrefs(); renderNow(); tick(true); }
// Hold the speed button to snap back to 1×
let speedHold = null, speedHeld = false;
const holdStart = () => { speedHeld = false; clearTimeout(speedHold); speedHold = setTimeout(() => { speedHeld = true; setSpeed(1); say('playerNote', 'Back to normal speed.'); try { navigator.vibrate?.(15); } catch { /* */ } }, 550); };
const holdEnd = () => clearTimeout(speedHold);
$('speed').addEventListener('pointerdown', holdStart); $('speed').addEventListener('pointerup', holdEnd); $('speed').addEventListener('pointerleave', holdEnd); $('speed').addEventListener('pointercancel', holdEnd);
$('speed').addEventListener('contextmenu', (e) => e.preventDefault());
$('speed').onclick = () => { if (speedHeld) { speedHeld = false; return; } setSpeed(SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length] || 1); say('playerNote', speed === 1 ? 'Normal speed.' : `Speed ${speed}× (hold to reset).`); };
$('back10').onclick = () => jump(-10); $('fwd10').onclick = () => jump(10);
$('pp').onclick = togglePlay; $('next').onclick = () => next(); $('prev').onclick = prev;
$('shuf').onclick = () => setShuffle(!shuffle);
const repWords = { off: 'Repeat off', all: 'Repeating the list', one: 'Looping this song over and over' };
$('rep').onclick = () => { setRepeat(repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off'); say('playerNote', repWords[repeat]); };
$('loop').onclick = () => { setRepeat(repeat === 'one' ? 'off' : 'one'); say('playerNote', repWords[repeat]); };
$('watch').onclick = () => { listenOnly = watching; savePrefs(); setWatching(!watching); };
vid.addEventListener('click', togglePlay);
$('plMore').onclick = () => { if (curId) openTrack(curId); };
$('addToPl').onclick = () => { if (curId) openTrack(curId, true); };
$('sleep').onclick = () => { $('sleepSheet').hidden = false; };
$('sleepClose').onclick = () => { $('sleepSheet').hidden = true; };
$('sleepBtns').onclick = (e) => {
  const m = e.target.closest('button')?.dataset.m; if (!m) return;
  sleepAt = 0; sleepEnd = false;
  if (m === 'track') { sleepEnd = true; say('sleepNote', 'Stops when this song ends.'); }
  else if (m !== 'off') { sleepAt = Date.now() + Number(m) * 60000; say('sleepNote', `Stops at ${new Date(sleepAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.`); }
  else say('sleepNote', 'Sleep timer off.');
  renderNow();
};

// ── Library views ──
let tab = 'songs', openPl = null;
try { tab = localStorage.getItem('music-tab') || 'songs'; } catch { /* fine */ }
const tabName = () => ({ songs: 'Songs', videos: 'Videos', recent: 'Recently played' }[tab] || 'Library');
function matchQ(t, q) { if (!q) return true; const s = norm(`${t.title} ${t.artist} ${t.album}`); return norm(q).split(' ').every((w) => s.includes(w)); }
function listFor(which) {
  const q = $('q').value;
  if (which === 'videos') return lib.tracks.filter((t) => t.kind === 'video' && matchQ(t, q));
  if (which === 'recent') return (lib.recent || []).map(byId).filter((t) => t && matchQ(t, q));
  return lib.tracks.filter((t) => t.kind !== 'video' && matchQ(t, q));
}
function visibleIds() { if (tab === 'playlists' && openPl) return (lib.playlists.find((p) => p.id === openPl)?.ids || []); return listFor(tab).map((t) => t.id); }
function rowHtml(t, extra = '') {
  const here = onPhone.has(t.id);
  const sub = [t.artist || (t.kind === 'video' ? 'Video' : 'Unknown artist'), t.duration ? `${cropped(t) ? '✂ ' : ''}${fmtT(clipLen(t))}` : '', here ? '' : t.cloud ? '☁ in backup' : '📲 on another device', t.cloud && here ? '☁' : ''].filter(Boolean).join(' · ');
  return `<div class="row${t.id === curId ? ' cur' : ''}${here || t.cloud ? '' : ' missing'}" data-id="${t.id}">
    <div class="art">${artHtml(t.id, t.kind === 'video' ? '🎬' : '♪', t)}</div>
    <div class="meta"><div class="t1">${esc(t.title)}</div><div class="t2">${esc(sub)}</div></div>
    ${extra}<button class="more" data-more="${t.id}" aria-label="Options">⋯</button></div>`;
}
function render() {
  document.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab));
  const songs = lib.tracks.filter((t) => t.kind !== 'video').length, vids = lib.tracks.length - songs;
  $('countLine').textContent = `${songs} SONG${songs === 1 ? '' : 'S'} · ${vids} VIDEO${vids === 1 ? '' : 'S'} · ${lib.playlists.length} PLAYLIST${lib.playlists.length === 1 ? '' : 'S'}`;
  $('q').hidden = tab === 'playlists' && !openPl;
  const v = $('view');
  if (tab === 'playlists') return renderPlaylists(v);
  const list = listFor(tab);
  if (!list.length) {
    v.innerHTML = `<div class="empty">${$('q').value ? 'Nothing matches that search.' : tab === 'recent' ? 'Songs you play show up here.' : tab === 'videos' ? 'Add MP4 / MOV videos from Photos or Files with the button above. Videos play with sound on the lock screen too; tap 🎬 Watch to see them.' : 'Add MP3s, M4As or videos from Files or Photos with the button above.<br><br>They\'re saved on this phone, so they play with no signal.'}</div>`;
    return;
  }
  v.innerHTML = `<div class="playbar"><button class="primary" data-playall="0">▶ Play</button><button data-playall="1">🔀 Shuffle</button></div><div class="list">${list.map((t) => rowHtml(t)).join('')}</div>`;
}
function renderPlaylists(v) {
  const p = openPl && lib.playlists.find((x) => x.id === openPl);
  if (p) {
    const tracks = p.ids.map(byId).filter((t) => t && matchQ(t, $('q').value));
    const total = p.ids.map(byId).filter(Boolean).reduce((s, t) => s + (t.duration || 0), 0);
    v.innerHTML = `<button class="ghost back" data-back>‹ Playlists</button>
      <div class="plhead"><div class="art big">${plArts.get(p.id) ? `<img src="${plArts.get(p.id)}" alt="">` : '♫'}</div><div><div class="h2">${esc(p.name)}</div><div class="btns" style="margin:4px 0"><button id="plCoverBtn">🖼 ${plArts.get(p.id) ? 'Change' : 'Add'} cover</button>${plArts.get(p.id) ? '<button class="ghost" id="plCoverDel">Remove</button>' : ''}</div><div class="note" id="plCoverNote" role="status"></div></div></div><div class="small">${p.ids.length} item${p.ids.length === 1 ? '' : 's'} · ${fmtT(total)}</div>
      <div class="playbar"><button class="primary" data-playall="0">▶ Play</button><button data-playall="1">🔀 Shuffle</button></div>
      <div class="list">${tracks.map((t) => rowHtml(t, `<span style="display:flex;gap:2px"><button class="more" data-up="${t.id}" aria-label="Move up">↑</button></span>`)).join('') || '<div class="empty">Empty. Tap ⋯ on any song → Add to playlist.</div>'}</div>
      <div class="frow" style="margin-top:14px"><input type="text" id="plRename" value="${esc(p.name)}" maxlength="40"><button id="plRenameBtn">Rename</button></div>
      <div class="btns"><button class="danger" id="plDelete">Delete playlist</button></div><div class="note" id="plNote" role="status"></div>`;
    return;
  }
  v.innerHTML = `<form class="frow" id="newPl"><input type="text" id="newPlName" placeholder="New playlist name (e.g. Gym)" maxlength="40"><button class="primary">Create</button></form><div class="note" id="newPlNote" role="status"></div>
    ${lib.playlists.length ? lib.playlists.map((pl) => { const first = pl.ids.find((id) => arts.get(id)), cov = plArts.get(pl.id) || (first && arts.get(first)); const dur = pl.ids.map(byId).filter(Boolean).reduce((s, t) => s + (t.duration || 0), 0);
      return `<div class="pl" data-pl="${pl.id}"><div class="art">${cov ? `<img src="${cov}" alt="">` : '♫'}</div><div class="meta"><div class="t1">${esc(pl.name)}</div><div class="t2">${pl.ids.length} · ${fmtT(dur)}</div></div><button class="more" data-playpl="${pl.id}" aria-label="Play">▶</button></div>`; }).join('')
      : '<div class="empty">No playlists yet. Make one above, then tap ⋯ on songs to add them.</div>'}`;
}
$('tabs').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; tab = b.dataset.tab; openPl = null; try { localStorage.setItem('music-tab', tab); } catch { /* fine */ } render(); window.scrollTo({ top: 0 }); };
$('q').addEventListener('input', () => render());
$('view').addEventListener('click', async (e) => {
  const more = e.target.closest('[data-more]'); if (more) return openTrack(more.dataset.more);
  const up = e.target.closest('[data-up]');
  if (up) { const p = lib.playlists.find((x) => x.id === openPl), i = p.ids.indexOf(up.dataset.up); if (i > 0) { [p.ids[i - 1], p.ids[i]] = [p.ids[i], p.ids[i - 1]]; p.editedAt = Date.now(); await saveLib(); render(); } return; }
  const all = e.target.closest('[data-playall]');
  if (all) { const ids = visibleIds(); if (all.dataset.playall === '1') setShuffle(true); else if (shuffle) setShuffle(false); return playList(ids, all.dataset.playall === '1' ? Math.floor(Math.random() * ids.length) : 0, openPl ? lib.playlists.find((x) => x.id === openPl)?.name : tabName()); }
  if (e.target.closest('[data-back]')) { openPl = null; $('q').value = ''; return render(); }
  const ppl = e.target.closest('[data-playpl]');
  if (ppl) { const p = lib.playlists.find((x) => x.id === ppl.dataset.playpl); return playList(p.ids, 0, p.name); }
  const pl = e.target.closest('[data-pl]'); if (pl) { openPl = pl.dataset.pl; $('q').value = ''; render(); window.scrollTo({ top: 0 }); return; }
  if (e.target.id === 'plCoverBtn') { $('plCoverPick').click(); return; }
  if (e.target.id === 'plCoverDel') { const p = lib.playlists.find((x) => x.id === openPl); plArts.delete(p.id); kvDel(`plart:${p.id}`).catch(() => {}); if (p.coverPath) delCloud(p.coverPath); p.coverPath = null; p.editedAt = Date.now(); await saveLib(); render(); return; }
  if (e.target.id === 'plRenameBtn') { const p = lib.playlists.find((x) => x.id === openPl), n = $('plRename').value.trim(); if (!n) return; p.name = n; p.editedAt = Date.now(); await saveLib(); render(); say('plNote', 'Renamed.'); return; }
  if (e.target.id === 'plDelete') {
    if (e.target.dataset.sure !== '1') { e.target.dataset.sure = '1'; e.target.textContent = 'Tap again to delete'; say('plNote', 'Songs stay in your library.'); return; }
    lib.deleted.push(openPl); lib.playlists = lib.playlists.filter((x) => x.id !== openPl); openPl = null; await saveLib(); render(); return;
  }
  const row = e.target.closest('.row[data-id]');
  if (row) { if (byId(row.dataset.id)?.kind === 'video') { $('player').hidden = false; } const ids = visibleIds(); playList(ids, ids.indexOf(row.dataset.id), openPl ? lib.playlists.find((x) => x.id === openPl)?.name : tabName()); }
});
$('view').addEventListener('submit', async (e) => {
  if (e.target.id !== 'newPl') return; e.preventDefault();
  const name = $('newPlName').value.trim(); if (!name) return say('newPlNote', 'Give it a name first.');
  if (lib.playlists.some((p) => norm(p.name) === norm(name))) return say('newPlNote', 'You already have a playlist with that name.');
  lib.playlists.push({ id: newId(), name, ids: [], editedAt: Date.now() }); await saveLib(); render(); say('newPlNote', `Made "${name}". Tap ⋯ on songs to add them.`);
});

// ── Song options sheet ──
let tsId = null;
function openTrack(id, focusPl = false) {
  const t = byId(id); if (!t) return; tsId = id;
  $('tsHead').textContent = t.kind === 'video' ? 'Video' : 'Song';
  $('tsCover').innerHTML = artHtml(id, t.kind === 'video' ? '🎬' : '♪'); $('tsCoverDel').hidden = !arts.get(id); $('tsCoverBtn').textContent = arts.get(id) ? '🖼 Change cover' : '🖼 Add cover'; say('tsCoverNote', '', 1);
  $('tsTitle').value = t.title; $('tsArtist').value = t.artist || '';
  $('tsPl').innerHTML = lib.playlists.length ? lib.playlists.map((p) => `<option value="${p.id}">${esc(p.name)}${p.ids.includes(id) ? ' ✓' : ''}</option>`).join('') + '<option value="__new">＋ New playlist…</option>' : '<option value="__new">＋ New playlist…</option>';
  const here = onPhone.has(id);
  $('tsInfo').textContent = `${t.fileName || ''} · ${fmtB(t.size || 0)}${t.duration ? ` · ${fmtT(t.duration)}` : ''} · ${here ? 'on this phone' : 'not on this phone'}${t.cloud ? ' · backed up ☁' : ''} · played ${t.plays || 0}×`;
  $('tsWhere').textContent = here ? (t.size > CLOUD_MAX && !t.cloud ? `Too big for the cloud backup (${fmtB(t.size)}). To get it on another phone or iPad: 📤 Send / save a copy → AirDrop it, or Save to Files → iCloud Drive → SPS MUSIC. Then on the other device add it with ＋ Add music & videos and it links up automatically (same file name).` : '')
    : `This one's on your other device${t.cloud ? ' and in your backup: tap ⬇ to download it' : ''}. ${t.cloud ? 'Or' : 'To get it here'}: on that device tap ⋯ → 📤 Send / save a copy (AirDrop, or Save to Files → iCloud Drive → SPS MUSIC), then tap 📎 below and pick it.`;
  $('cropStart').value = Number(t.trimStart) ? fmtT(t.trimStart) : ''; $('cropEnd').value = Number(t.trimEnd) ? fmtT(t.trimEnd) : '';
  $('cropStart').placeholder = '0:00'; $('cropEnd').placeholder = t.duration ? fmtT(t.duration) : 'end';
  $('cropNowS').hidden = $('cropNowE').hidden = id !== curId; $('cropReset').hidden = !cropped(t);
  say('cropNote', '', 1);
  const inPl = openPl && lib.playlists.find((p) => p.id === openPl)?.ids.includes(id);
  $('tsActions').innerHTML = [
    !t.cloud && here && t.size <= CLOUD_MAX ? '<button data-a="backup">☁ Back up</button>' : '',
    here ? '<button data-a="send">📤 Send / save a copy</button>' : '',
    !here ? '<button data-a="link">📎 Add the file on this device</button>' : '',
    !here && t.cloud ? '<button data-a="download">⬇ Download to phone</button>' : '',
    inPl ? '<button data-a="unlist">Remove from this playlist</button>' : '',
    here ? '<button data-a="offphone">Remove from this phone</button>' : '',
    '<button class="danger" data-a="delete">Delete everywhere</button>',
  ].join('');
  say('tsNote', '', 1); say('tsPlNote', '', 1); say('tsNameNote', '', 1);
  $('trackSheet').hidden = false;
  if (focusPl) $('tsPl').focus();
}
$('tsClose').onclick = () => { $('trackSheet').hidden = true; };
$('tsSave').onclick = async () => {
  if (!$('tsTitle').value.trim()) return say('tsNameNote', 'Give it a name first.');
  const t = byId(tsId); t.title = $('tsTitle').value.trim() || t.title; t.artist = $('tsArtist').value.trim(); t.editedAt = Date.now();
  await saveLib(); render(); $('tsCover').innerHTML = artHtml(t.id, '🎬'); renderNow(); if (tsId === curId) { setSession(t); vizSet(t); } say('tsNameNote', 'Saved.');
};
$('tsAdd').onclick = async () => {
  let pid = $('tsPl').value;
  if (pid === '__new') {
    const name = (prompt('New playlist name') || '').trim(); if (!name) return;
    pid = newId(); lib.playlists.push({ id: pid, name, ids: [], editedAt: Date.now() });
  }
  const p = lib.playlists.find((x) => x.id === pid); if (!p) return;
  if (p.ids.includes(tsId)) return say('tsPlNote', `Already in "${p.name}".`);
  p.ids.push(tsId); p.editedAt = Date.now(); await saveLib(); render(); openTrack(tsId); say('tsPlNote', `Added to "${p.name}".`);
};
$('tsActions').onclick = async (e) => {
  const b = e.target.closest('button[data-a]'); if (!b) return; const t = byId(tsId), a = b.dataset.a;
  try {
    if (a === 'backup') { b.disabled = true; await backupOne(t, (f) => say('tsNote', `Uploading… ${Math.round(f * 100)}%`, 0)); say('tsNote', 'Backed up ☁'); openTrack(tsId); say('tsNote', 'Backed up ☁'); }
    if (a === 'download') { b.disabled = true; if (!await blobFor(t, 'tsNote')) throw new Error('File unavailable. Reconnect and try again.'); render(); openTrack(tsId); say('tsNote', 'On this phone now.'); storageMeter(); }
    if (a === 'send') {
      if (!b._file) {   // tap 1: get the file ready; tap 2 opens the share sheet (iPhone only allows Share straight from a tap)
        const blob = await fileGet(t.id); if (!blob) throw new Error('Not on this phone.');
        b._file = new File([blob], t.fileName || `${t.title}${t.kind === 'video' ? '.mp4' : '.mp3'}`, { type: blob.type || t.mime || 'application/octet-stream' });
        b.textContent = '📤 Tap again to send'; say('tsNote', `Ready (${fmtB(t.size)}). Tap again, then pick AirDrop or Save to Files → iCloud Drive → SPS MUSIC.`, 0); return;
      }
      const f = b._file;
      if (navigator.canShare?.({ files: [f] })) { try { await navigator.share({ files: [f], title: t.title }); say('tsNote', 'Sent. On the other device, add it with ＋ Add music & videos.', 0); } catch (err) { if (err.name !== 'AbortError') throw err; } }
      else { const u = URL.createObjectURL(f), l = document.createElement('a'); l.href = u; l.download = f.name; document.body.appendChild(l); l.click(); l.remove(); setTimeout(() => URL.revokeObjectURL(u), 60e3); say('tsNote', 'Downloading a copy.', 0); }
      return;
    }
    if (a === 'link') { $('linkPick').click(); return; }
    if (a === 'unlist') { const p = lib.playlists.find((x) => x.id === openPl); p.ids = p.ids.filter((x) => x !== tsId); p.editedAt = Date.now(); await saveLib(); render(); $('trackSheet').hidden = true; }
    if (a === 'offphone') {
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to remove'; say('tsNote', t.cloud ? 'It stays in your backup and library.' : 'Not backed up: you\'d need the file again to play it here.', 0); return; }
      if (tsId === curId) { act().pause(); }
      await fileDel(tsId); onPhone.delete(tsId); render(); openTrack(tsId); say('tsNote', 'Removed from this phone.'); storageMeter();
    }
    if (a === 'delete') {
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'Tap again to delete'; say('tsNote', 'Removes it from the library, every playlist and the backup.', 0); return; }
      if (tsId === curId) { act().pause(); curId = null; renderNow(); }
      await fileDel(tsId).catch(() => {}); onPhone.delete(tsId); arts.delete(tsId); kvDel(`art:${tsId}`).catch(() => {});
      if (t.cloud) delCloud(t.cloud);
      lib.tracks = lib.tracks.filter((x) => x.id !== tsId); lib.deleted.push(tsId);
      for (const p of lib.playlists) if (p.ids.includes(tsId)) { p.ids = p.ids.filter((x) => x !== tsId); p.editedAt = Date.now(); }
      lib.recent = (lib.recent || []).filter((x) => x !== tsId);
      await saveLib(); render(); $('trackSheet').hidden = true; storageMeter();
    }
  } catch (err) { b.disabled = false; say('tsNote', err.message || String(err), 0); }
};
async function backupOne(t, onProgress) {
  if (!signedIn()) throw new Error('Sign in first (⚙ Settings).');
  if (t.size > CLOUD_MAX) throw new Error(`Too big for the free plan (${fmtB(t.size)}; max 45 MB).`);
  const blob = await fileGet(t.id); if (!blob) throw new Error('Not on this phone.');
  const ext = (t.fileName || '').match(/\.[a-z0-9]{1,5}$/i)?.[0] || (t.kind === 'video' ? '.mp4' : '.mp3');
  t.cloud = await putCloud(`music/${t.id}${ext.toLowerCase()}`, blob, onProgress); t.editedAt = Date.now();
  await saveLib(); render();
}
$('linkPick').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; const t = byId(tsId); if (!f || !t) return;
  try {
    say('tsNote', `Saving ${f.name} (${fmtB(f.size)}) to this phone…`, 0);
    await storeBlob(t.id, f); onPhone.add(t.id);
    if (!arts.get(t.id)) { const pr = await probeMedia(f, t.kind); if (pr.frame) { arts.set(t.id, pr.frame); kvPut(`art:${t.id}`, pr.frame); } }
    if (f.size !== t.size) { t.size = f.size; t.editedAt = Date.now(); await saveLib(); }
    render(); openTrack(t.id); say('tsNote', 'On this phone now.'); storageMeter();
  } catch (err) { say('tsNote', err.message || String(err), 0); }
});
const cropHere = (which) => { const p = act().currentTime || 0; $(which).value = fmtT(p); say('cropNote', `${which === 'cropStart' ? 'Start' : 'End'} set to ${fmtT(p)}. Tap ✂ Save crop.`, 0); };
$('cropNowS').onclick = () => cropHere('cropStart'); $('cropNowE').onclick = () => cropHere('cropEnd');
$('cropSave').onclick = async () => {
  const t = byId(tsId), s = parseTime($('cropStart').value), e = $('cropEnd').value.trim() ? parseTime($('cropEnd').value) : 0;
  if (!Number.isFinite(s) || !Number.isFinite(e)) return say('cropNote', 'Use minutes:seconds, like 0:45 or 3:10.');
  if (t.duration && s >= t.duration) return say('cropNote', `Start is past the end (${fmtT(t.duration)}).`);
  if (e && e <= s + 1) return say('cropNote', 'End has to be after the start.');
  t.trimStart = s || 0; t.trimEnd = e && (!t.duration || e < t.duration - 0.5) ? e : 0; t.editedAt = Date.now();
  await saveLib(); render(); openTrack(t.id);
  if (t.id === curId) { const el = act(); if (el.currentTime < clipStart(t) || (t.trimEnd && el.currentTime > t.trimEnd)) el.currentTime = clipStart(t); tick(true); }
  say('cropNote', cropped(t) ? `Cropped: plays ${fmtT(clipStart(t))} → ${fmtT(clipEnd(t))} (${fmtT(clipLen(t))}). The original file isn't touched.` : 'Plays the whole thing.', 0);
};
$('cropReset').onclick = async () => { const t = byId(tsId); t.trimStart = 0; t.trimEnd = 0; t.editedAt = Date.now(); await saveLib(); render(); openTrack(t.id); say('cropNote', 'Crop removed: plays the whole thing.'); };
$('cropTry').onclick = async () => {
  const t = byId(tsId), s = parseTime($('cropStart').value) || 0;
  if (curId !== t.id) { const ids = visibleIds(); await playList(ids.includes(t.id) ? ids : [t.id], ids.includes(t.id) ? ids.indexOf(t.id) : 0, openPl ? lib.playlists.find((x) => x.id === openPl)?.name : tabName()); }
  seekTo(s); playNow(); say('cropNote', `Playing from ${fmtT(s)}.`);
};

// ── Covers you pick (songs + playlists). Kept on the phone, and copied to your backup when signed in so other devices get them ──
const dataUrlBlob = async (u) => (await fetch(u)).blob();
const blobDataUrl = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsDataURL(b); });
async function uploadCover(path, art) { if (!signedIn() || !navigator.onLine) return null; try { return await putCloud(path, await dataUrlBlob(art)); } catch { return null; } }
$('tsCoverBtn').onclick = () => $('coverPick').click();
$('coverPick').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; const t = byId(tsId); if (!f || !t) return;
  try {
    say('tsCoverNote', 'Setting cover…', 0);
    const art = await shrinkImage(f, 600); arts.set(t.id, art); await kvPut(`art:${t.id}`, art);
    t.coverPath = (await uploadCover(`music/covers/${t.id}.jpg`, art)) || t.coverPath || null; t.editedAt = Date.now();
    await saveLib(); render(); if (t.id === curId) { setSession(t); vizSet(t); renderNow(); }
    openTrack(t.id); say('tsCoverNote', t.coverPath ? 'Cover set (and saved for your other devices).' : 'Cover set on this phone.');
  } catch (err) { say('tsCoverNote', `Couldn't use that picture: ${err.message || err}`, 0); }
});
$('tsCoverDel').onclick = async () => {
  const t = byId(tsId); arts.delete(t.id); await kvDel(`art:${t.id}`).catch(() => {}); if (t.coverPath) delCloud(t.coverPath); t.coverPath = null; t.editedAt = Date.now();
  await saveLib(); render(); if (t.id === curId) { setSession(t); vizSet(t); renderNow(); } openTrack(t.id); say('tsCoverNote', 'Cover removed: the sound strip shows instead.');
};
$('plCoverPick').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; const p = lib.playlists.find((x) => x.id === openPl); if (!f || !p) return;
  try {
    const art = await shrinkImage(f, 600); plArts.set(p.id, art); await kvPut(`plart:${p.id}`, art);
    p.coverPath = (await uploadCover(`music/covers/pl-${p.id}.jpg`, art)) || p.coverPath || null; p.editedAt = Date.now(); await saveLib(); render(); say('plCoverNote', 'Cover set.');
  } catch (err) { say('plCoverNote', `Couldn't use that picture: ${err.message || err}`, 0); }
});
// Covers set on another device: fetch the ones this phone doesn't have yet
let coverSyncing = false;
async function syncCovers() {
  if (coverSyncing || !signedIn() || !navigator.onLine) return; coverSyncing = true;
  try {
    for (const t of lib.tracks) if (t.coverPath && !arts.has(t.id)) { try { const u = await blobDataUrl(await getCloud(t.coverPath)); arts.set(t.id, u); await kvPut(`art:${t.id}`, u); } catch { /* try next time */ } }
    for (const p of lib.playlists) if (p.coverPath && !plArts.has(p.id)) { try { const u = await blobDataUrl(await getCloud(p.coverPath)); plArts.set(p.id, u); await kvPut(`plart:${p.id}`, u); } catch { /* */ } }
    render(); renderNow();
  } finally { coverSyncing = false; }
}

// ── Now-playing visual: a glitching sound strip that follows the song ──
// The song's loudness over time is read once from the file (no live audio routing, so lock-screen play is never affected),
// stored on the phone, and drawn in sync with the playhead. With a cover: cover faded underneath, strip in the cover's colors.
const vizC = document.createElement('canvas'); vizC.className = 'viz'; vizC.setAttribute('aria-hidden', 'true');
const vctx = vizC.getContext('2d');
$('bigArt').innerHTML = ''; $('bigArt').appendChild(vizC);
const envs = new Map();
let vizImg = null, vizPal = null, vizFor = null, vizRaf = 0, tpCache = null, avgE = 0.3, lastSpike = 0, envBusy = false;
function themePal() {
  if (tpCache) return tpCache;
  const cs = getComputedStyle(document.documentElement);
  return (tpCache = ['--red', '--cyan', '--yellow'].map((k) => hexToRgb(cs.getPropertyValue(k).trim() || '#ff3a46')));
}
function paletteOf(src) {
  return new Promise((res) => {
    const im = new Image();
    im.onload = () => {
      const c = document.createElement('canvas'); c.width = c.height = 32; const x = c.getContext('2d'); x.drawImage(im, 0, 0, 32, 32);
      const d = x.getImageData(0, 0, 32, 32).data, bins = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
      for (let i = 0; i < d.length; i += 4) {
        const [h, s, l] = rgbToHsl([d[i], d[i + 1], d[i + 2]]); if (s < 28 || l < 15 || l > 88) continue;
        const w = s * (1 - Math.abs(l - 55) / 70), bn = bins[Math.floor(h / 30) % 12]; bn.w += w; bn.r += d[i] * w; bn.g += d[i + 1] * w; bn.b += d[i + 2] * w;
      }
      const top = bins.filter((b) => b.w > 0).sort((p, q) => q.w - p.w).slice(0, 3)
        .map((b) => { const [h, s, l] = rgbToHsl([b.r / b.w, b.g / b.w, b.b / b.w]); return hsl(h, Math.max(s, 70), Math.min(Math.max(l, 50), 66)); });
      const tp = themePal(); while (top.length < 3) top.push(tp[top.length]);
      res(top);
    };
    im.onerror = () => res(null); im.src = src;
  });
}
async function buildEnv(t, blob) {
  if (envBusy || envs.has(t.id) || !blob || blob.size > 90e6) return;
  envBusy = true;
  try {
    const saved = await kvGet(`env:${t.id}`).catch(() => null); if (saved?.v === 2) { envs.set(t.id, saved); return; }
    const OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext; if (!OAC) return;
    let oc = null; for (const sr of [8000, 22050, 44100]) { try { oc = new OAC(1, 1, sr); break; } catch { /* next */ } }
    if (!oc) return;
    const ab = await blob.arrayBuffer();
    const buf = await new Promise((res, rej) => { const p = oc.decodeAudioData(ab, res, rej); if (p && p.then) p.then(res, rej); });
    const fps = 25, win = Math.max(1, Math.floor(buf.sampleRate / fps)), n = Math.floor(buf.length / win), chs = [];
    for (let c = 0; c < buf.numberOfChannels; c++) chs.push(buf.getChannelData(c));
    const E = new Float32Array(n), Hf = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0, hd = 0, prev = 0;
      for (let j = i * win, end = j + win; j < end; j++) { let v = 0; for (const ch of chs) v += ch[j]; v /= chs.length; s += v * v; hd += Math.abs(v - prev); prev = v; }
      E[i] = Math.sqrt(s / win); Hf[i] = hd / win;
    }
    const norm = (A) => { const srt = Float32Array.from(A).sort(), top = srt[Math.floor(srt.length * 0.98)] || 1; return Uint8Array.from(A, (v) => Math.min(255, Math.round((v / top) * 255))); };
    // 7 pitch bands (bass → highs) so each bar of the meter moves on its own
    const sr = buf.sampleRate, mono = new Float32Array(n * win);
    for (let j = 0; j < mono.length; j++) { let v = 0; for (const ch of chs) v += ch[j]; mono[j] = v / chs.length; }
    const B = new Float32Array(n * NB);
    for (let k = 0; k < NB; k++) {
      const f0 = Math.min(BANDS[k], sr * 0.45), w0 = 2 * Math.PI * f0 / sr, al = Math.sin(w0) / (2 * 1.2), a0 = 1 + al;
      const b0 = al / a0, b2 = -al / a0, a1 = -2 * Math.cos(w0) / a0, a2 = (1 - al) / a0;
      let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
      for (let i = 0; i < n; i++) {
        let s = 0;
        for (let j = i * win, end = j + win; j < end; j++) { const x0 = mono[j], y0 = b0 * x0 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x0; y2 = y1; y1 = y0; s += y0 * y0; }
        B[i * NB + k] = Math.sqrt(s / win);
      }
      await new Promise((r) => setTimeout(r, 0));   // let the page breathe between bands
    }
    const bands = new Uint8Array(n * NB);
    for (let k = 0; k < NB; k++) { const col = new Float32Array(n); for (let i = 0; i < n; i++) col[i] = B[i * NB + k]; const nk = norm(col); for (let i = 0; i < n; i++) bands[i * NB + k] = nk[i]; }
    const env = { v: 2, fps, e: norm(E), h: norm(Hf), b: bands, dur: buf.duration };
    envs.set(t.id, env); kvPut(`env:${t.id}`, env).catch(() => {});
  } catch { envs.set(t.id, null); } finally { envBusy = false; }
}
const envAt = (env, sec, k = 'e') => { const arr = env[k], i = sec * env.fps; if (i < 0 || i >= arr.length - 1) return 0; const f = Math.floor(i), r = i - f; return (arr[f] * (1 - r) + arr[f + 1] * r) / 255; };
const hashN = (n) => { const s = Math.sin(n * 127.1) * 43758.5453; return s - Math.floor(s); };
const synth = (sec) => { const i = Math.floor(sec * 8), f = sec * 8 - i, a = hashN(i), b = hashN(i + 1); return 0.2 + 0.65 * (a + (b - a) * (f * f * (3 - 2 * f))); };
// Live meter: every bar follows the sound right now (flat when quiet or paused), quick up, slower fall
const NB = 7, BANDS = [60, 120, 250, 500, 1000, 1800, 3000];
const meters = new Map();
const bandAt = (env, k, sec) => { const i = Math.floor(sec * env.fps); if (i < 0 || (i + 1) * NB > env.b.length) return 0; return env.b[i * NB + k] / 255; };
function meterLevels(key, N, env, pos, playing, active) {
  let st = meters.get(key); if (!st || st.length !== N) { st = new Float32Array(N); meters.set(key, st); }
  const tick8 = Math.floor(pos * 9);
  for (let i = 0; i < N; i++) {
    let target = 0;
    if (playing && active) {
      const d = Math.abs(i - (N - 1) / 2) / ((N - 1) / 2), wob = 0.78 + 0.44 * hashN(i * 13.7 + tick8);
      if (env?.b) { const bf = d * (NB - 1), lo = Math.floor(bf), hi = Math.min(NB - 1, lo + 1), r = bf - lo; target = (bandAt(env, lo, pos) * (1 - r) + bandAt(env, hi, pos) * r) * wob; }
      else if (env) target = envAt(env, pos) * (1 - d * 0.35) * wob;
      else target = synth(pos + i * 0.013) * (1 - d * 0.35);
    }
    st[i] = target > st[i] ? st[i] + (target - st[i]) * 0.55 : st[i] + (target - st[i]) * 0.14;
  }
  return st;
}
let artSerial = 0;
function vizSet(t) {
  const serial = ++artSerial;
  vizFor = t.id; vizImg = null; vizPal = null; avgE = 0.3;
  const art = songArt(t);
  if (art) { const im = new Image(); im.onload = () => { if (serial === artSerial) vizImg = im; }; im.src = art; paletteOf(art).then((p) => { if (serial === artSerial) vizPal = p; }); }
  if (!envs.has(t.id)) kvGet(`env:${t.id}`).then((e) => { if (e?.v === 2) envs.set(t.id, e); else setTimeout(() => { if (curId === t.id && curBlob) buildEnv(t, curBlob); }, 1500); }).catch(() => {});
}
function vizStart() { if (!vizRaf && !$('player').hidden && !watching) vizRaf = requestAnimationFrame(vizFrame); }
function vizFrame(ts) {
  vizRaf = 0;
  const t = cur(); if (!t || $('player').hidden || document.hidden || watching) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1), size = Math.max(200, Math.min(900, Math.round((vizC.clientWidth || 300) * dpr)));
  if (vizC.width !== size) { vizC.width = size; vizC.height = size; }
  const W = size, H = size, x = vctx, el = act(), playing = !el.paused, pos = el.currentTime || 0, env = envs.get(t.id);
  const light = document.documentElement.dataset.mode === 'light', pal = (vizImg && vizPal) || [themePal()[0],themePal()[1], [255,217,222]];
  const s0 = clipStart(t), e0 = clipEnd(t, fullLen(el)) || Infinity;
  const val = (s) => (s < s0 || s > e0 ? 0 : Math.max(0, Math.min(1, env ? envAt(env, s) : synth(s))));
  const nowE = val(pos); avgE = avgE * 0.94 + nowE * 0.06;
  if (playing && nowE > avgE * 1.3 + 0.07) lastSpike = ts;
  const g = playing && songFx ? Math.max(0, 1 - (ts - lastSpike) / 280) : 0;       // glitch strength, kicks on hits
  x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1;
  x.fillStyle = light ? '#f3eded' : '#050203'; x.fillRect(0, 0, W, H);
  const generated = !arts.has(t.id) && t.kind !== "video";
  if (vizImg) {
    x.globalAlpha = generated ? 1 : playing ? 0.34 : 0.55; x.drawImage(vizImg, 0, 0, W, H); x.globalAlpha = 1;
    const gr = x.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, light ? 'rgba(255,255,255,.1)' : 'rgba(0,0,0,.15)'); gr.addColorStop(0.5, 'rgba(0,0,0,0)'); gr.addColorStop(1, light ? 'rgba(255,255,255,.25)' : 'rgba(0,0,0,.4)'); x.fillStyle = gr; x.fillRect(0, 0, W, H);
  } else {
    const [r, gg, b] = pal[0], gr = x.createRadialGradient(W / 2, H / 2, 0, W / 2, H / 2, W * 0.72);
    gr.addColorStop(0, `rgba(${r},${gg},${b},${light ? 0.16 : 0.24})`); gr.addColorStop(1, 'rgba(0,0,0,0)'); x.fillStyle = gr; x.fillRect(0, 0, W, H);
  }
  // the strip: a live meter, flat until the sound comes in, then every bar jumps with it
  const N = 40, bw = W / N, mid = generated ? H * .765 : H / 2, amp = H * (generated ? .105 : .5);
  const lv = meterLevels('song', N, env, pos, playing, pos >= s0 && pos <= e0);
  x.globalCompositeOperation = light ? 'multiply' : 'lighter';
  [[pal[0], -1, 0.75], [pal[1], 1, 0.7], [pal[2], 0, 0.9]].forEach(([c, dir, alpha], pi) => {
    const off = dir * (1.5 * dpr + g * 14 * dpr);
    x.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
    for (let i = 0; i < N; i++) { const h = Math.max(2 * dpr, amp * Math.min(1, lv[i]) * (pi === 2 ? 0.82 : 1)); x.fillRect(i * bw + off + bw * 0.16, mid - h / 2, bw * 0.68, h); }
  });
  x.globalCompositeOperation = 'source-over';
  // glitch: torn slices on hits
  if (g > 0.05) {
    const n = 1 + Math.floor(g * 5);
    for (let k = 0; k < n; k++) { const y = Math.random() * H, hS = (4 + Math.random() * 28) * dpr, dx = (Math.random() - 0.5) * 44 * g * dpr; x.drawImage(vizC, 0, y, W, hS, dx, y, W, hS); }

  }
  x.fillStyle = light ? 'rgba(0,0,0,0.04)' : 'rgba(0,0,0,0.22)';
  for (let y = 0; y < H; y += 3 * dpr) x.fillRect(0, y, W, dpr);
  if (playing || meters.get('song')?.some((v) => v > 0.01)) vizRaf = requestAnimationFrame(vizFrame);
}

// ── Glitch FX for videos (optional, ⚡ button): a sound strip under the video + the video tears/splits on hits ──
const fxO = $('fxOver'), fxS = $('fxStrip'), fxo = fxO.getContext('2d'), fxs = fxS.getContext('2d');
let fxRaf = 0, fxAvg = 0.3, fxSpike = 0;
function fxShow() {
  const on = watching && videoFx && cur()?.kind === 'video';
  fxO.hidden = !on; fxS.hidden = !on; $('player').querySelector('.card').classList.toggle('fxon', on);
  if (on) fxStart(); else { fxo.clearRect(0, 0, fxO.width, fxO.height); }
}
// Strip colors follow what's on screen: sample the video every ~0.6 s and ease toward its colors
let fxPal = null, fxTarget = null, fxLast = 0;
const fxSample = document.createElement('canvas'); fxSample.width = fxSample.height = 32; const fxSc = fxSample.getContext('2d', { willReadFrequently: true });
function paletteFromPixels(d) {
  const bins = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
  for (let i = 0; i < d.length; i += 4) { const [h, s, l] = rgbToHsl([d[i], d[i + 1], d[i + 2]]); if (s < 25 || l < 12 || l > 90) continue; const w = s * (1 - Math.abs(l - 55) / 70), bn = bins[Math.floor(h / 30) % 12]; bn.w += w; bn.r += d[i] * w; bn.g += d[i + 1] * w; bn.b += d[i + 2] * w; }
  const top = bins.filter((b) => b.w > 0).sort((p, q) => q.w - p.w).slice(0, 3).map((b) => { const [h, s, l] = rgbToHsl([b.r / b.w, b.g / b.w, b.b / b.w]); return hsl(h, Math.max(s, 70), Math.min(Math.max(l, 50), 66)); });
  const tp = themePal(); while (top.length < 3) top.push(top[0] || tp[top.length]); return top;
}
function fxColors(ts) {
  if (vid.videoWidth && ts - fxLast > 600) { fxLast = ts; try { fxSc.drawImage(vid, 0, 0, 32, 32); fxTarget = paletteFromPixels(fxSc.getImageData(0, 0, 32, 32).data); } catch { /* not ready */ } }
  if (!fxTarget) return; if (!fxPal) fxPal = fxTarget.map((c) => [...c]);
  fxPal = fxPal.map((c, i) => c.map((v, j) => Math.round(v + (fxTarget[i][j] - v) * 0.08)));
}
function fxStart() { if (!fxRaf && watching && videoFx && !$('player').hidden) fxRaf = requestAnimationFrame(fxFrame); }
function fxFrame(ts) {
  fxRaf = 0;
  const t = cur(); if (!t || !watching || !videoFx || $('player').hidden || document.hidden) return;
  const dpr = Math.min(2, window.devicePixelRatio || 1), env = envs.get(t.id), pos = au.currentTime || 0, playing = !au.paused;
  const light = document.documentElement.dataset.mode === 'light'; fxColors(ts); const pal = fxPal || themePal();
  const val = (s) => Math.max(0, Math.min(1, env ? envAt(env, s) : synth(s)));
  const nowE = val(pos); fxAvg = fxAvg * 0.94 + nowE * 0.06;
  if (playing && nowE > fxAvg * 1.3 + 0.07) fxSpike = ts;
  const g = playing ? Math.max(0, 1 - (ts - fxSpike) / 280) : 0;
  // over the video: no tint; on hits the real picture tears and shifts, only around the edges (middle stays clean)
  const r = vid.getBoundingClientRect(), W = Math.max(1, Math.round(r.width * dpr)), H = Math.max(1, Math.round(r.height * dpr));
  if (fxO.width !== W || fxO.height !== H) { fxO.width = W; fxO.height = H; }
  fxo.clearRect(0, 0, W, H);
  const vw = vid.videoWidth, vh = vid.videoHeight;
  if (g > 0.05 && vw) {
    const ex = W * 0.17, ey = H * 0.11;
    fxo.save();
    const edge = new Path2D(); edge.rect(0, 0, W, H); edge.rect(ex, ey, W - 2 * ex, H - 2 * ey);
    fxo.clip(edge, 'evenodd');
    const n = 1 + Math.floor(g * 5);   // same tears as the songs' strip: rows of the picture slide sideways
    for (let k = 0; k < n; k++) {
      const y = Math.random() * H, hS = (4 + Math.random() * 28) * dpr, dx = (Math.random() - 0.5) * 44 * g * dpr;
      try { fxo.drawImage(vid, 0, (y / H) * vh, vw, (hS / H) * vh, dx, y, W, hS); } catch { /* frame not ready */ }
    }
    fxo.restore();
  }
  // the strip under the video
  const SW = Math.max(1, Math.round(fxS.clientWidth * dpr)), SH = Math.max(1, Math.round(64 * dpr));
  if (fxS.width !== SW || fxS.height !== SH) { fxS.width = SW; fxS.height = SH; }
  fxs.globalCompositeOperation = 'source-over'; fxs.clearRect(0, 0, SW, SH);   // no background box: just the bars
  const N = 56, bw = SW / N, mid = SH / 2, amp = SH * 0.8;
  const lv = meterLevels('video', N, env, pos, playing, true);
  fxs.globalCompositeOperation = light ? 'source-over' : 'lighter';
  [[pal[0], -1, 0.75], [pal[1], 1, 0.7], [pal[2], 0, 0.9]].forEach(([c, dir, alpha], pi) => {
    const off = dir * (1 * dpr + g * 9 * dpr); fxs.fillStyle = `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
    for (let i = 0; i < N; i++) { const hh = Math.max(2 * dpr, amp * Math.min(1, lv[i]) * (pi === 2 ? 0.82 : 1)); fxs.fillRect(i * bw + off + bw * 0.16, mid - hh / 2, bw * 0.68, hh); }
  });
  fxs.globalCompositeOperation = 'source-over';
  if (g > 0.05) { fxs.fillStyle = `rgba(${pal[1].join(',')},${0.4 * g})`; fxs.fillRect(0, Math.random() * SH, SW, 2 * dpr); }
  if (g > 0.05) for (let k = 0; k < 2; k++) { const y = Math.random() * SH, hS = (3 + Math.random() * 10) * dpr; fxs.drawImage(fxS, 0, y, SW, hS, (Math.random() - 0.5) * 30 * g * dpr, y, SW, hS); }
  if (playing || meters.get('video')?.some((v) => v > 0.01)) fxRaf = requestAnimationFrame(fxFrame);
}
$('fxBtn').onclick = () => { if (!(cur()?.kind === 'video' && watching)) { songFx = !songFx; savePrefs(); $('fxBtn').classList.toggle('on', songFx); $('fxBtn').textContent = songFx ? '⚡ Glitch FX on' : '⚡ Glitch FX'; vizStart(); return; } videoFx = !videoFx; savePrefs(); fxShow(); renderNow(); say('playerNote', videoFx ? `Glitch FX on${envs.get(curId) || (cur()?.size || 0) <= 90e6 ? '' : ' (this video is too big to read its sound, so the strip is just for show)'}.` : 'Glitch FX off.'); };

$('backupAll').onclick = async () => {
  const todo = lib.tracks.filter((t) => !t.cloud && onPhone.has(t.id) && t.size <= CLOUD_MAX);
  if (!signedIn()) return say('cloudNote', 'Sign in first.');
  const large = lib.tracks.filter(t => !t.cloud && onPhone.has(t.id) && t.size > CLOUD_MAX).length;
  const skipped = large ? `${large} file(s) over 45 MB remain on this device only.` : '';
  if (!todo.length) return say('cloudNote', skipped || 'No eligible files need backup.', 0);
  if (!navigator.onLine) return say('cloudNote', 'Offline. Your files are still on this device.', 0);
  const total = todo.reduce((s, t) => s + t.size, 0); let n = 0;
  for (const t of todo) { try { await backupOne(t, (f) => say('cloudNote', `Backing up ${n + 1} of ${todo.length} (${fmtB(total)} total): ${t.title} ${Math.round(f * 100)}%`, 0)); n++; } catch (err) { say('cloudNote', `${t.title}: ${err.message}`, 0); return; } }
  say('cloudNote', `Backed up ${n} file${n === 1 ? '' : 's'} (${fmtB(total)}). ${skipped}`, 0);
};
$('restoreAll').onclick = async () => {
  // Another tab may have added or removed files since startup.
  try { onPhone = new Set(await fileKeys()); }
  catch { return say('cloudNote', 'Could not check device storage. Try again.', 0); }
  const todo = lib.tracks.filter((t) => !onPhone.has(t.id) && t.cloud);
  if (!todo.length) return say('cloudNote', 'Nothing to download: every backed-up file is already here.');
  if (!signedIn() || !navigator.onLine) return say('cloudNote', 'Sign in and connect to download your files.', 0);
  let n = 0;
  for (const t of todo) { try { say('cloudNote', `Downloading ${n + 1} of ${todo.length}: ${t.title}`, 0); if (!await blobFor(t, 'cloudNote')) throw new Error('File unavailable. Reconnect and try again.'); n++; } catch (err) { say('cloudNote', `${t.title}: ${err.message}`, 0); return; } }
  render(); storageMeter(); say('cloudNote', `Downloaded ${n}.`, 0);
};

// ── Settings: storage + account ──
async function storageMeter() {
  let used = 0; for (const t of lib.tracks) if (onPhone.has(t.id)) used += t.size || 0;
  let line = `Music on this phone: ${fmtB(used)}`;
  try {
    const est = await navigator.storage?.estimate?.();
    if (est?.quota) { line += ` · room for about ${fmtB(Math.max(0, est.quota - est.usage))} more`; $('storeBar').style.width = `${Math.min(100, (est.usage / est.quota) * 100)}%`; }
    const p = await navigator.storage?.persisted?.();
    $('persistBtn').textContent = p ? '🔒 Music is kept safe' : '🔒 Keep my music safe';
  } catch { /* not supported */ }
  $('storeLine').textContent = line;
}
$('persistBtn').onclick = async () => {
  try { const ok = await navigator.storage.persist(); say('persistNote', ok ? 'Done: the phone won\'t clear your music to free space.' : 'The phone said no for now. Add the app to your Home Screen and use it a bit, then try again.', 0); storageMeter(); }
  catch { say('persistNote', 'This browser can\'t lock storage. Keep the app on your Home Screen.'); }
};
function renderAcct() {
  let ses = null; try { ses = JSON.parse(localStorage.getItem('planner-session') || 'null'); } catch { /* none */ }
  const inn = !!ses?.refresh_token;
  $('acctLine').textContent = inn ? `Signed in${ses.email ? ` as ${ses.email}` : ''}. Library + playlists sync.` : 'Not signed in: everything still works on this phone.';
  $('login').hidden = inn;
  $('acctBtns').innerHTML = inn ? '<button id="syncNow">⟳ Sync now</button><button class="ghost" id="signOut">Sign out</button>' : '';
}
$('openSettings').onclick = () => { $('settings').hidden = false; renderAcct(); storageMeter(); renderShadowLine(); };
$('setClose').onclick = () => { $('settings').hidden = true; };
$('acctBtns').onclick = async (e) => {
  if (e.target.id === 'signOut') { localStorage.removeItem('planner-session'); remoteId = null; renderAcct(); say('acctNote', 'Signed out. Your music stays on this phone.'); }
  if (e.target.id === 'syncNow') { say('acctNote', 'Syncing…', 0); try { await pullRemote(); say('acctNote', 'Synced.'); } catch (err) { say('acctNote', err.message, 0); } }
};
$('login').addEventListener('submit', async (e) => {
  e.preventDefault(); say('acctNote', 'Signing in…', 0);
  try {
    const r = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: $('em').value.trim(), password: $('pw').value }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error_description || j.msg || 'sign-in failed');
    localStorage.setItem('planner-session', JSON.stringify({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: j.expires_at || Math.floor(Date.now() / 1000) + 3600, email: j.user?.email }));
    $('pw').value = ''; renderAcct(); say('acctNote', 'Signed in. Syncing your library…', 0);
    await pullRemote(); say('acctNote', 'Signed in and synced.'); loadTheme();
  } catch (err) { say('acctNote', `Sign-in: ${err.message}`, 0); }
});

// ── Shadow remote control ──
// Shadow's `music` tool writes items "music_cmd" rows; we run the fresh ones and delete them.
function findTarget(query, kind = 'any') {
  const q = normQ(query) || norm(query); if (!q) return null;
  const score = (s) => { s = norm(s); if (!s) return 0; if (s === q) return 4; if (s.startsWith(q)) return 3; if (s.includes(q)) return 2; if (` ${q} `.includes(` ${s} `)) return 2; return q.split(' ').every((w) => s.includes(w)) ? 1 : 0; };
  const best = (arr, f) => arr.map((x) => [x, score(f(x))]).filter(([, s]) => s).sort((a, b) => b[1] - a[1])[0];
  if (kind === 'any' || kind === 'playlist') { const p = best(lib.playlists, (x) => x.name); if (p && (kind === 'playlist' || p[1] >= 2)) return { name: p[0].name, ids: p[0].ids }; }
  if (kind === 'any' || kind === 'song') { const s = best(lib.tracks, (x) => x.title); if (s && (kind === 'song' || s[1] >= 2)) return { name: s[0].title, ids: [s[0].id], song: true }; }
  if (kind === 'any' || kind === 'artist') { const ids = lib.tracks.filter((t) => score(t.artist) >= 2).map((t) => t.id); if (ids.length) return { name: lib.tracks.find((t) => t.id === ids[0]).artist, ids }; }
  if (kind === 'any') { const p = best(lib.playlists, (x) => x.name) || null; if (p) return { name: p[0].name, ids: p[0].ids }; const s = best(lib.tracks, (x) => `${x.title} ${x.artist}`); if (s) return { name: s[0].title, ids: [s[0].id], song: true }; }
  return null;
}
async function runCommand(c) {
  const a = c.action;
  if (a === 'pause') { act().pause(); return 'Paused'; }
  if (a === 'resume') { if (!curId) return runCommand({ action: 'play' }); await playNow(); return 'Resumed'; }
  if (a === 'next') { next(); return 'Skipped'; }
  if (a === 'previous') { prev(); return 'Went back'; }
  if (a === 'shuffle_on' || a === 'shuffle_off') { setShuffle(a === 'shuffle_on'); return `Shuffle ${shuffle ? 'on' : 'off'}`; }
  if (a.startsWith('repeat_')) { setRepeat(a.slice(7)); return `Repeat ${repeat}`; }
  if (a === 'play') {
    if (!c.query) { const ids = lib.tracks.filter((t) => t.kind !== 'video').map((t) => t.id); setShuffle(true); await playList(ids, Math.floor(Math.random() * ids.length), 'Everything'); return 'Shuffling everything'; }
    const hit = findTarget(c.query, c.kind || 'any');
    if (!hit) return `Nothing called "${c.query}"`;
    if (c.shuffle) setShuffle(true);
    await playList(hit.ids, shuffle && !hit.song ? Math.floor(Math.random() * hit.ids.length) : 0, hit.song ? ctxName || 'Library' : hit.name);
    return `Playing ${hit.name}`;
  }
  return `Unknown command ${a}`;
}
const handledCommands = new Map();
let polling = false, lastSeen = 0, stateRowId = null;
async function pollShadow() {
  if (polling || !signedIn() || !navigator.onLine) return; polling = true;
  try {
    const rows = await sdb('GET', 'items?collection=eq.music_cmd&select=id,data,created_at&order=created_at.asc&limit=20');
    for (const r of rows || []) {
      await sdb('DELETE', `items?id=eq.${r.id}`).catch(() => {});
      if (Date.now() - new Date(r.created_at).getTime() > 10 * 60e3) continue;   // stale: don't surprise him later
      for (const [id,time] of handledCommands) if (Date.now()-time > 600000) handledCommands.delete(id);
      if (handledCommands.has(r.id)) continue;
      handledCommands.set(r.id,Date.now());
      const res = await runCommand(r.data || {}).catch((err) => `Failed: ${err.message}`);
      say('addNote', `Shadow: ${res}.`); say('playerNote', `Shadow: ${res}.`);
    }
    if (Date.now() - lastSeen > 60e3) sendState(true);
  } catch { /* offline or signed out */ } finally { polling = false; }
}
let stateT = null;
function sendState(now = false) {
  if (!signedIn()) return;
  clearTimeout(stateT);
  stateT = setTimeout(async () => {
    const t = cur();
    const data = { playing: !!t && !act().paused, title: t?.title || null, artist: t?.artist || null, kind: t?.kind || null, context: ctxName || null, shuffle, repeat, seenAt: Date.now() };
    try {
      if (!stateRowId) { const rows = await sdb('GET', 'items?collection=eq.music_state&select=id&limit=1'); stateRowId = rows?.[0]?.id || null; }
      if (stateRowId) await sdb('PATCH', `items?id=eq.${stateRowId}`, { data }, 'return=minimal');
      else { const rows = await sdb('POST', 'items', { collection: 'music_state', data }, 'return=representation'); stateRowId = rows?.[0]?.id || null; }
      lastSeen = Date.now();
    } catch { /* offline */ }
  }, now ? 0 : 1200);
}
function renderShadowLine() { $('shadowLine').textContent = signedIn() ? (lastSeen ? `Listening for Shadow · last check-in ${new Date(lastSeen).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Listening for Shadow.') : 'Sign in above so Shadow can reach this app.'; }
// Every 4 s while open or playing (a playing app keeps running on the iPhone lock screen)
setInterval(() => { if (!document.hidden || !act().paused) pollShadow(); }, 4000);

// ── Colors: the planner's own colors. Same default (Arasaka red/cyan/yellow), same presets, and the same saved
// settings (settings.theme + settings.themePresets), so a change in the planner or here shows in both. ──
const DEFAULT_THEME = { mode: 'dark', main: '#ff3a46', accent: '#5ef2ff', highlight: '#f4e600' };
const BUILT_IN = [
  { name: 'Arasaka', ...DEFAULT_THEME },
  { name: 'Netwatch', mode: 'dark', main: '#2f7bff', accent: '#5ef2ff', highlight: '#ffffff' },
  { name: 'Militech', mode: 'dark', main: '#39d353', accent: '#c6ff3a', highlight: '#f4e600' },
  { name: 'Ultraviolet', mode: 'dark', main: '#b14bff', accent: '#ff4fd8', highlight: '#5ef2ff' },
  { name: 'Afterlife', mode: 'dark', main: '#ff8a1f', accent: '#ffd23a', highlight: '#ff3a46' },
  { name: 'Corpo Day', mode: 'light', main: '#e2303c', accent: '#0a8fa3', highlight: '#f4e600' },
  { name: 'Clean Room', mode: 'light', main: '#2d6cdf', accent: '#0aa39a', highlight: '#ffb800' },
];
const hexToRgb = (h) => { h = String(h).replace('#', ''); if (h.length === 3) h = h.split('').map((c) => c + c).join(''); const n = parseInt(h, 16) || 0; return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; };
const rgbToHsl = ([r, g, b]) => { r /= 255; g /= 255; b /= 255; const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2; if (mx === mn) return [0, 0, l * 100]; const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn); const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; return [h * 60, s * 100, l * 100]; };
const hsl = (h, s, l) => { s /= 100; l /= 100; const k = (n) => (n + h / 30) % 12, a = s * Math.min(l, 1 - l); const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)); return [f(0), f(8), f(4)].map((v) => Math.round(v * 255)); };
const hx = (rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`, trip = (rgb) => rgb.join(', ');
const capL = (rgb, max) => { const [h, s, l] = rgbToHsl(rgb); return l > max ? hsl(h, s, max) : rgb; };
const shiftL = (rgb, dl) => { const [h, s, l] = rgbToHsl(rgb); return hsl(h, s, Math.max(0, Math.min(100, l + dl))); };
// Copied from the planner's app/src/theme.js (themeVars) so the shades match exactly
function themeVars(t) {
  const light = t.mode === 'light';
  let main = hexToRgb(t.main), accent = hexToRgb(t.accent), hi = hexToRgb(t.highlight);
  if (light) { main = capL(main, 50); accent = capL(accent, 38); hi = capL(hi, 52); }
  const [h, sRaw] = rgbToHsl(main), s = Math.min(sRaw, 70);
  const v = light ? { bg: hsl(h, s * .35, 94), surface: hsl(h, s * .3, 98.5), surface2: hsl(h, s * .3, 92), border: hsl(h, s * .35, 76), text: hsl(h, s * .4, 12), muted: hsl(h, s * .2, 40), muted2: hsl(h, s * .2, 58), panel: hsl(h, s * .3, 97.5), panelHi: hsl(h, s * .3, 99.5), glow: hsl(h, s * .6, 86), mid: hsl(h, s * .4, 92), shade: hsl(h, s * .3, 62), hiRgb: [0, 0, 0], ink: hsl(h, s * .7, 8), inkMuted: hsl(h, s * .6, 22) }
    : { bg: hsl(h, s * .85, 3), surface: hsl(h, s * .8, 6), surface2: hsl(h, s * .8, 8.5), border: hsl(h, s * .7, 19), text: hsl(h, s * .45, 92), muted: hsl(h, s * .2, 55), muted2: hsl(h, s * .25, 37), panel: hsl(h, s * .85, 4.5), panelHi: hsl(h, s * .8, 8.5), glow: hsl(h, s * .9, 13), mid: hsl(h, s * .85, 6), shade: [0, 0, 0], hiRgb: [255, 255, 255], ink: hsl(h, s, 6), inkMuted: hsl(h, s * .9, 17) };
  return { '--bg': hx(v.bg), '--surface': hx(v.surface), '--surface-2': hx(v.surface2), '--border': hx(v.border), '--inset': `rgba(${trip(v.shade)}, ${light ? .14 : .35})`,
    '--text': hx(v.text), '--muted': hx(v.muted), '--muted-2': hx(v.muted2),
    '--red': hx(main), '--red-rgb': trip(main), '--red-2': hx(shiftL(main, -8)), '--red-dim': hx(shiftL(main, light ? 12 : -25)), '--red-glow': `rgba(${trip(main)}, ${light ? .22 : .35})`, '--red-hi': hx(shiftL(main, 16)),
    '--cyan': hx(accent), '--cyan-rgb': trip(accent), '--yellow': hx(hi), '--yellow-rgb': trip(hi), '--yellow-text': light ? hx(capL(hi, 34)) : hx(hi),
    '--on-hi': rgbToHsl(hi)[2] < 55 ? '#f6ecea' : '#140808',
    '--shade-rgb': trip(v.shade), '--panel-rgb': trip(v.panel), '--panel-hi-rgb': trip(v.panelHi), '--ink': hx(v.ink), '--ink-muted': hx(v.inkMuted), '--bg-glow': hx(v.glow), '--bg-mid': hx(v.mid), 'color-scheme': light ? 'light' : 'dark' };
}
const sameTheme = (a, b) => ['mode', 'main', 'accent', 'highlight'].every((k) => String(a?.[k]).toLowerCase() === String(b?.[k]).toLowerCase());
let settingsCache = null;
const getSettings = async () => { if (!settingsCache) settingsCache = (await sdb('GET', 'settings?select=data'))?.[0]?.data || {}; return settingsCache; };
const saveSettings = (p) => { settingsCache = { ...(settingsCache || {}), ...p }; return sdb('POST', 'rpc/patch_settings', { p_patch: p }); };
let theme = (() => { try { return JSON.parse(localStorage.getItem('planner-theme')) || DEFAULT_THEME; } catch { return DEFAULT_THEME; } })();
function applyTheme(t, save = true) {
  tpCache = null;
  theme = { mode: 'dark', ...DEFAULT_THEME, ...t }; theme = { mode: theme.mode, main: theme.main, accent: theme.accent, highlight: theme.highlight };
  const root = document.documentElement, vars = themeVars(theme), isDef = sameTheme(theme, DEFAULT_THEME);
  for (const [k, val] of Object.entries(vars)) { if (isDef) root.style.removeProperty(k); else root.style.setProperty(k, val); }
  root.dataset.mode = theme.mode;
  try { localStorage.setItem('planner-theme', JSON.stringify(theme)); if (isDef) localStorage.removeItem('music-theme-vars'); else localStorage.setItem('music-theme-vars', JSON.stringify(vars)); } catch { /* full */ }
  document.querySelector('meta[name="theme-color"]').setAttribute('content', isDef ? '#0b0406' : vars['--bg']);
  if (save && signedIn()) { clearTimeout(applyTheme.t); applyTheme.t = setTimeout(() => saveSettings({ theme }).catch(() => {}), 600); }
  renderColors();
}
const SLOTS = [['main', 'Main', 'Title bars, tabs, borders'], ['accent', 'Accent', 'Shuffle/repeat on, glow'], ['highlight', 'Highlight', 'Buttons, selected items']];
const swatch = (t) => `<span class="sw"><i style="background:${t.main}"></i><i style="background:${t.accent}"></i><i style="background:${t.highlight}"></i></span>`;
function renderColors() {
  const panel = $('colorsPanel'); if (panel.hidden) return;
  panel.querySelectorAll('.seg button').forEach((b) => b.classList.toggle('active', b.dataset.mode === theme.mode));
  const slots = $('slots');
  if (!slots.children.length) {
    slots.innerHTML = SLOTS.map(([k, label, hint]) => `<label class="slot"><input type="color" data-k="${k}" aria-label="${label} color"><span><b>${label}</b><small>${hint}</small></span><span class="small" data-hex="${k}"></span></label>`).join('');
    slots.querySelectorAll('input').forEach((inp) => inp.addEventListener('input', () => applyTheme({ ...theme, [inp.dataset.k]: inp.value })));
  }
  slots.querySelectorAll('input').forEach((inp) => { if (document.activeElement !== inp) inp.value = theme[inp.dataset.k]; });
  slots.querySelectorAll('[data-hex]').forEach((el) => { el.textContent = theme[el.dataset.hex].toUpperCase(); });
  const mine = settingsCache?.themePresets || [];
  $('presets').innerHTML = [...BUILT_IN.map((p, i) => ({ ...p, i, built: true })), ...mine.map((p, i) => ({ ...p, i }))].map((p) =>
    `<button class="${sameTheme(p, theme) ? 'active' : ''}" data-p="${p.built ? 'b' : 'm'}${p.i}">${swatch(p)}${esc(p.name)}${p.built && p.i === 0 ? ' <small>default</small>' : ''}${p.built ? '' : ` <span data-del="${p.i}">×</span>`}</button>`).join('');
  $('resetColors').hidden = sameTheme(theme, DEFAULT_THEME);
}
$('openColors').onclick = async () => { $('colorsPanel').hidden = false; renderColors(); try { await getSettings(); renderColors(); } catch { /* signed out */ } };
$('closeColors').onclick = () => { $('colorsPanel').hidden = true; };
document.querySelectorAll('#colorsPanel .seg button').forEach((b) => { b.onclick = () => applyTheme({ ...theme, mode: b.dataset.mode }); });
$('presets').addEventListener('click', async (e) => {
  const del = e.target.closest('[data-del]');
  if (del) { e.stopPropagation(); const list = (settingsCache?.themePresets || []).filter((_, i) => i !== Number(del.dataset.del)); await saveSettings({ themePresets: list }).catch(() => {}); renderColors(); return; }
  const b = e.target.closest('button[data-p]'); if (!b) return;
  const id = b.dataset.p, p = id[0] === 'b' ? BUILT_IN[Number(id.slice(1))] : (settingsCache?.themePresets || [])[Number(id.slice(1))];
  if (p) applyTheme(p);
});
$('savePreset').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { await getSettings(); } catch { say('colorNote', 'Sign in (⚙ Settings) to save presets.'); return; }
  const list = settingsCache.themePresets || [], name = $('presetName').value.trim() || `Preset ${list.length + 1}`;
  await saveSettings({ themePresets: [...list.filter((p) => p.name !== name), { name, mode: theme.mode, main: theme.main, accent: theme.accent, highlight: theme.highlight }] }).catch(() => {});
  $('presetName').value = ''; renderColors(); say('colorNote', `Saved "${name}" (shows in the planner too).`);
});
$('resetColors').onclick = () => applyTheme(DEFAULT_THEME);
// Follow the planner's colors across devices
async function loadTheme() { try { settingsCache = null; const st = await getSettings(); if (st.theme && !sameTheme(st.theme, theme)) applyTheme(st.theme, false); } catch { /* signed out */ } }
document.addEventListener('visibilitychange', () => { if (!document.hidden && signedIn()) loadTheme(); });
applyTheme(theme, false);

// Tap outside a sheet to close it
for (const id of ['trackSheet', 'sleepSheet', 'settings', 'colorsPanel']) $(id).addEventListener('click', (e) => { if (e.target.id === id) e.target.hidden = true; });

// ── Hide song names (eye on the main screen and next to the title in the player) ──
const EYE = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="12" r="3.2"/></svg>';
const EYE_OFF = '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-6.5 10-6.5c2 0 3.7.6 5.1 1.5M22 12s-3.6 6.5-10 6.5c-2 0-3.7-.6-5.1-1.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M4 20L20 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';
function drawEyes() {
  document.documentElement.classList.toggle('hidenames', hideNames);
  for (const id of ['hideNames', 'hideNames2']) { const b = $(id); b.innerHTML = hideNames ? EYE_OFF : EYE; b.classList.toggle('on', hideNames); b.setAttribute('aria-label', hideNames ? 'Show song names' : 'Hide song names'); b.title = b.getAttribute('aria-label'); }
}
function setHideNames(on) {
  hideNames = on; try { localStorage.setItem('music-hide-names', on ? '1' : '0'); } catch { /* */ }
  drawEyes(); if (cur()) { setSession(cur()); vizSet(cur()); }
  say(tab && !$('player').hidden ? 'playerNote' : 'addNote', on ? 'Song names hidden (lock screen too). Tap the eye to show them.' : 'Song names showing.');
}
$('hideNames').onclick = () => setHideNames(!hideNames);
$('hideNames2').onclick = (e) => { e.stopPropagation(); setHideNames(!hideNames); };
drawEyes();

// v41: media files the library never got. A file with an import marker (page closed mid-import) or of a track deleted
// on another device is removed. An unmarked one from before v41 is put back in the library when it still has its file
// name, else removed (nothing can ever reach it). Runs only when no tab of this address is importing.
async function reconcileFiles() {
  if (!navigator.locks?.request) return;
  await navigator.locks.request('bd-import', { ifAvailable: true }, async (lock) => {
    if (!lock) return;
    // v41 audit: decide from the newest SAVED library, not the copy read at startup. Another tab can save between the
    // two; without this its tracks looked unlisted here and were re-added from their file names (losing titles, artists,
    // plays) and the save below overwrote its playlists.
    const disk = await kvGet('lib');
    if (disk && (JSON.stringify(disk.tracks || []) !== JSON.stringify(lib.tracks) || JSON.stringify(disk.playlists || []) !== JSON.stringify(lib.playlists))) mergeRemote(disk);
    onPhone = new Set(await fileKeys());
    const ids = new Set([...lib.tracks.map((t) => t.id), ...lib.playlists.flatMap((p) => p.ids || [])]), gone = new Set(lib.deleted || []);
    const marks = (await tx('kv', 'readonly', (s) => s.getAllKeys())).map(String).filter((k) => k.startsWith('pending:'));
    const marked = new Set(marks.map((k) => k.slice(8)));
    // v43: a marker owned by a tab that is still open (its "bd-tab:" lock is held) is that tab's unsaved import: leave
    // the file and the marker. If the open tabs can't be checked, leave every owned marker. Markers of closed or crashed
    // tabs are removed as before.
    // v44: a marker with no owner was written by a v41/v42 tab, which holds no tab lock. Keep it while a window of an
    // older version is open (more open windows than tab locks), and otherwise for a grace period (that tab may only be
    // in the back/forward cache, or the open windows can't be counted yet); after that it is a crashed import's.
    const owner = new Map(), unowned = new Map();
    for (const k of marks) {
      const m = await kvGet(k).catch(() => null);
      if (m?.owner) { if (m.owner !== TAB_ID) owner.set(k.slice(8), m.owner); } else unowned.set(k.slice(8), Number(m?.at) || 0);
    }
    let live = null;
    if (owner.size || unowned.size) try { live = navigator.locks.query ? await heldLocks() : null; } catch { live = null; }
    const older = unowned.size ? await olderWindows() : 0, now = Date.now();
    const keepUnowned = (id) => unowned.has(id) && (older > 0 || now - unowned.get(id) < (older === null ? UNOWNED_UNKNOWN_MS : UNOWNED_GRACE_MS));
    const liveOwned = (id) => (owner.has(id) && (!live || live.has(`bd-tab:${owner.get(id)}`))) || keepUnowned(id);
    let adopted = 0, dropped = 0;
    for (const id of [...onPhone]) {
      if (ids.has(id) || liveOwned(id)) continue;
      let drop = marked.has(id) || gone.has(id);
      if (!drop) {
        const f = await fileGet(id), name = typeof f?.name === 'string' ? f.name : '';
        if (!(f instanceof Blob) || !name || lib.tracks.some((t) => t.fileName === name && t.size === f.size && onPhone.has(t.id))) drop = true;
        else {
          const kind = isVideo(f) ? 'video' : 'audio', probe = await probeMedia(f, kind);
          lib.tracks.unshift({ id, title: cleanName(name), artist: '', album: '', kind, mime: f.type || '', size: f.size, duration: probe.duration, fileName: name, addedAt: Date.now(), editedAt: 0, cloud: null, plays: 0, lastPlayed: 0 });   // editedAt 0: any synced details for this id win
          adopted++;
        }
      }
      if (drop) { await fileDel(id); onPhone.delete(id); await kvDel(`art:${id}`).catch(() => {}); dropped++; }
    }
    for (const k of marks) if (!liveOwned(k.slice(8))) await kvDel(k).catch(() => {});
    if (adopted) await saveLib();
    else if (dropped) try { libChannel?.postMessage('files'); } catch { /* closed */ }   // open tabs re-check their files
  });
}

// v44: windows of this app open in an older version (v41/v42/v43 tabs hold no tab lock before importing): this
// version's service worker counts the open windows, minus the tab locks held. null when that can't be told (an older
// worker still in charge, no worker, no Web Locks query).
const UNOWNED_GRACE_MS = 30 * 60e3, UNOWNED_UNKNOWN_MS = 24 * 3600e3;
function openWindows() {
  return new Promise((done) => {
    let tm = null, ch = null;
    const end = (v) => { clearTimeout(tm); try { ch?.port1.close(); } catch { /* closed */ } done(v); };
    navigator.serviceWorker?.getRegistration?.().then((reg) => {
      const sw = reg?.active; if (!sw || typeof MessageChannel !== 'function') return end(null);
      ch = new MessageChannel(); tm = setTimeout(() => end(null), 1500);
      ch.port1.onmessage = (e) => end(Number.isInteger(e.data?.windows) ? e.data.windows : null);
      sw.postMessage({ bd: 'windows' }, [ch.port2]);
    }, () => end(null)) ?? end(null);
  });
}
async function olderWindows() {
  try {
    if (!(await holdTab())) return null;
    const n = await openWindows(), locks = await heldLocks();
    if (n === null) return null;
    const older = Math.max(0, n - [...locks].filter((x) => x.startsWith('bd-tab:')).length);
    if (older) say('addNote', 'Brain Dance is also open in another window from an older version. Close that window (swipe it away) so songs added there are kept.', 0);
    return older;
  } catch { return null; }
}

// ── Start ──
// v43: back from Safari's back/forward cache, or into view again: hold this tab's lock again and drop any unsaved track
// whose file another tab's cleanup removed meanwhile.
window.addEventListener('pageshow', (e) => { if (e.persisted) retakeTab().then(() => libFromOtherTabs()).catch(() => {}); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && journaled.size) retakeTab().then(() => libFromOtherTabs()).catch(() => {}); });
$('miniPP').innerHTML = IC.play; $('miniNext').innerHTML = IC.next; $('pp').innerHTML = IC.play; $('next').innerHTML = IC.next; $('prev').innerHTML = IC.prev; $('shuf').innerHTML = IC.shuf; $('back10').innerHTML = `${IC.back}<small>10</small>`; $('fwd10').innerHTML = `${IC.fwd}<small>10</small>`; $('rep').innerHTML = IC.rep;
(async () => {
  try {
    holdTab();   // v44: this tab's lock from the start, so other tabs can count which windows run this version
    lib = { ...lib, ...((await kvGet('lib')) || {}) };
    onPhone = new Set(await fileKeys());
    await reconcileFiles().catch(() => {});
    const prefs = (await kvGet('prefs')) || {}; shuffle = !!prefs.shuffle; repeat = prefs.repeat || 'off'; listenOnly = !!prefs.listenOnly; videoFx = !!prefs.videoFx; songFx = prefs.songFx !== false; speed = Number(prefs.speed) || 1; au.defaultPlaybackRate = vid.defaultPlaybackRate = speed;
    await Promise.all(lib.tracks.map(async (t) => { const a = await kvGet(`art:${t.id}`); if (a) arts.set(t.id, a); }));
    await Promise.all(lib.playlists.map(async (p) => { const a = await kvGet(`plart:${p.id}`); if (a) plArts.set(p.id, a); }));
  } catch (err) { say('addNote', `Phone storage problem: ${err.message || err}`, 0); }
  render(); renderNow();
  if (signedIn()) { pullRemote().catch(() => {}); loadTheme(); pollShadow(); }
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
window.addEventListener('online', () => { if (signedIn()) pullRemote().catch(() => {}); });
// Test builds only: show the sound-check link when that page is served next to the app (never on the live site).
fetch('seekcheck.html', { method: 'HEAD', cache: 'no-store' }).then((r) => { if (r.ok) $('soundCheckLine').hidden = false; }).catch(() => {});

// SPS MUSIC: compare file contents locally. A share is not proof of a save.
{
 const btn=$('driveSongs'), note=$('driveStatus'), reset=$('driveReset'), scan=$('driveScan'), pick=$('driveFiles'), folder=$('driveFolder'), dir=$('driveDirectory'), confirm=$('driveConfirm'), retry=$('driveRetry');
 const key='sps-music-saved-v1';
 let queue=[], batch=[], pending=false, busy=false, skipped=0, checked=false;
 const sayDrive=s=>note.textContent=s;
 const hash=async f=>{
   const bytes=await crypto.subtle.digest('SHA-256',await f.arrayBuffer());
   return Array.from(new Uint8Array(bytes),x=>x.toString(16).padStart(2,'0')).join('');
 };
 const saved=async()=>new Set(await kvGet(key)||[]);
 async function remember(values,replace=false){
   const seen=replace?new Set():await saved();
   values.forEach(v=>seen.add(v));
   await kvPut(key,[...seen]);
 }
 function renderDrive(){
   const active=queue.length>0;
   for(const b of [btn,reset,scan,folder,confirm,retry])b.disabled=busy;
   scan.hidden=active;folder.hidden=active||!('webkitdirectory' in dir);
   confirm.hidden=retry.hidden=!pending;
   btn.hidden=pending;reset.hidden=!active||pending;
   btn.textContent=batch.length?(navigator.canShare?.({files:batch})?'Share ':'Download ')+batch.length+(batch.length===1?' song':' songs'):active?'Prepare next songs':'Export missing songs';
 }
 async function work(fn){
   if(busy)return;
   busy=true;renderDrive();
   try{await fn()}catch(e){sayDrive(e.name==='AbortError'?'Cancelled. Nothing marked saved.':e.message||'Could not read files. Try again.')}
   finally{busy=false;renderDrive()}
 }
 function clearQueue(){queue=[];batch=[];pending=false;skipped=0}
 reset.onclick=()=>{if(!busy){clearQueue();sayDrive('Saved songs are still remembered.')}};
 scan.onclick=()=>pick.click();folder.onclick=()=>dir.click();
 for(const input of [pick,dir])input.onchange=()=>work(async()=>{
   const files=Array.from(input.files);input.value='';
   if(!files.length)return;
   if(input===dir && files.some(f=>f.webkitRelativePath.split('/')[0].toUpperCase()!=='SPS MUSIC'))throw Error('Choose the SPS MUSIC folder.');
   const marks=[];
   for(const f of files){
     sayDrive('Checking existing files · '+(marks.length+1)+' / '+files.length);
     marks.push(await hash(f));
   }
   await remember(marks,input===dir);
   checked=true;
   sayDrive('Checked '+marks.length+' files. Tap Export missing songs.');
 });
 confirm.onclick=()=>work(async()=>{
   if(!pending)return;
   await remember(queue.slice(0,batch.length).map(x=>x.digest));
   queue.splice(0,batch.length);batch=[];pending=false;
   sayDrive(queue.length?queue.length+' songs left.':'Finished. Already saved songs will be skipped.');
 });
 retry.onclick=()=>{if(!busy){pending=false;batch=[];sayDrive('Nothing marked saved. Reset to check Files again, or prepare the same songs.');renderDrive()}};
 btn.onclick=()=>work(async()=>{
   if(batch.length){
     if(navigator.canShare?.({files:batch}))await navigator.share({files:batch});
     else{
       if(batch.length!==1)throw Error('Reset and prepare again for single downloads.');
       const url=URL.createObjectURL(batch[0]),a=document.createElement('a');
       a.href=url;a.download=batch[0].name;document.body.append(a);a.click();a.remove();
       setTimeout(()=>URL.revokeObjectURL(url),60000);
     }
     pending=true;sayDrive('Did all '+batch.length+' files save to SPS MUSIC? Confirm only after checking Files.');return;
   }
   if(!queue.length){
     const seen=await saved();
     if(!checked&&!seen.size){
       if(!window.confirm('If SPS MUSIC already has songs, cancel and check the folder or select existing files first. Continue with an empty folder?'))return;
       checked=true;
     }
     const songs=lib.tracks.filter(t=>t.kind!=='video'&&onPhone.has(t.id));
     if(!songs.length)return sayDrive('Download songs to this phone first.');
     const next=[];skipped=0;
     for(const [i,t] of songs.entries()){
       sayDrive('Checking songs · '+(i+1)+' / '+songs.length);
       const blob=await fileGet(t.id);
       if(!blob)throw Error('Library changed. Check again.');
       const digest=await hash(blob);
       if(seen.has(digest)){skipped++;continue}
       seen.add(digest);next.push({id:t.id,digest});
     }
     queue=next;
     if(!queue.length)return sayDrive('All songs already accounted for. No downloads needed.');
   }
   let size=0;
   const ready=[];
   for(const item of queue){
     const t=byId(item.id),blob=t&&await fileGet(t.id);
     if(!blob||await hash(blob)!==item.digest)throw Error('Library changed. Reset and try again.');
     if(ready.length&&size+blob.size>80000000)break;
     const mime=blob.type||t.mime||'audio/mpeg';
     const ext=({'audio/mp4':'m4a','audio/wav':'wav','audio/flac':'flac','audio/aac':'aac','audio/ogg':'ogg'})[mime]||'mp3';
     const name=(t.fileName||(t.title||'Song')+'.'+ext).replace(/[\\/:*?"<>|]/g,'_');
     const file=new File([blob],item.digest.slice(0,10)+' - '+name,{type:mime});
     if(ready.length&&!navigator.canShare?.({files:[...ready,file]}))break;
     ready.push(file);size+=file.size;
     if(ready.length===10)break;
   }
   batch=ready;
   sayDrive(skipped+' already saved or repeated · '+queue.length+' remaining. Save to Files → iCloud Drive → SPS MUSIC.');
 });
 renderDrive();
}
