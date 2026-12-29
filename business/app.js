// Saints//Studio — business app for Saints Print Studio.
// Data lives in the planner's Supabase (same login): items collections models, quotes, proofs,
// plus the planner's own orders and materials.
const SB = 'https://jqxwcpaupnofrkekytwy.supabase.co', SB_KEY = 'sb_publishable_MLQde35CyY1kRCBNNVFW0g_1FMxO4bg';
const API = 'https://the-net-production-5ad6b4b8.up.railway.app';
const $ = (id) => document.getElementById(id);
const esc = (t) => String(t ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const money = (n) => `$${(Number(n) || 0).toFixed(2)}`;
const num = (v, d = 0) => { const n = Number(v); return Number.isFinite(n) ? n : d; };
const today = () => new Date().toLocaleDateString('en-CA');
const note = (t) => { $('note').textContent = t; clearTimeout(note.t); note.t = setTimeout(() => { $('note').textContent = ''; }, 6000); };

// ── Login (shared with the planner) ──
async function plannerToken() {
  let ses = null;
  try { ses = JSON.parse(localStorage.getItem('planner-session') || 'null'); } catch { /* none */ }
  if (!ses?.refresh_token) return null;
  if (ses.expires_at && ses.expires_at * 1000 > Date.now() + 60e3) return ses.access_token;
  try {
    const r = await fetch(`${SB}/auth/v1/token?grant_type=refresh_token`, { method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: ses.refresh_token }) });
    if (!r.ok) return null;
    const j = await r.json();
    const next = { ...ses, access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (j.expires_in || 3600) };
    localStorage.setItem('planner-session', JSON.stringify(next));
    return next.access_token;
  } catch { return null; }
}
async function sdb(method, path, body, prefer) {
  const token = await plannerToken(); if (!token) { $('login').hidden = false; throw new Error('Sign in first'); }
  const r = await fetch(`${SB}/rest/v1/${path}`, { method, headers: { apikey: SB_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', ...(prefer ? { Prefer: prefer } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || `${method} ${r.status}`);
  const t = await r.text(); return t ? JSON.parse(t) : null;
}
const items = async (c, extra = '') => (await sdb('GET', `items?collection=eq.${c}${extra}&select=id,data,created_at&order=created_at.desc&limit=2000`)).map((r) => ({ ...r.data, id: r.id, createdAt: r.created_at }));
const addItem = async (c, data) => (await sdb('POST', 'items', { collection: c, data }, 'return=representation'))[0];
const patchItem = (id, p) => sdb('POST', 'rpc/patch_item', { p_id: id, p_patch: p });
const delItem = (id) => sdb('DELETE', `items?id=eq.${encodeURIComponent(id)}`);
// Private file storage (bucket "studio", files under your user id): artwork originals and model files
const uidOf = (token) => { try { return JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).sub; } catch { return null; } };
const safeName = (n) => String(n || 'file').replace(/[^\w.\- ]+/g, '_').replace(/\s+/g, '_').slice(-80);
async function putFile(path, blob) {   // path without the user folder; returns the full storage path
  const token = await plannerToken(); if (!token) throw new Error('Sign in first');
  const full = `${uidOf(token)}/${path}`;
  const r = await fetch(`${SB}/storage/v1/object/studio/${full.split('/').map(encodeURIComponent).join('/')}`, { method: 'POST', headers: { apikey: SB_KEY, Authorization: `Bearer ${token}`, 'Content-Type': blob.type || 'application/octet-stream', 'x-upsert': 'true' }, body: blob });
  if (!r.ok) throw new Error(`Upload failed (${r.status}): ${(await r.json().catch(() => ({}))).message || ''}`);
  return full;
}
async function getFile(full) {
  const token = await plannerToken(); if (!token) throw new Error('Sign in first');
  const r = await fetch(`${SB}/storage/v1/object/authenticated/studio/${full.split('/').map(encodeURIComponent).join('/')}`, { headers: { apikey: SB_KEY, Authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`Download failed (${r.status})`);
  return r.blob();
}
let settings = {};
const getSettings = async () => { settings = (await sdb('GET', 'settings?select=data'))?.[0]?.data || {}; return settings; };
const saveSettings = (p) => { settings = { ...settings, ...p }; return sdb('POST', 'rpc/patch_settings', { p_patch: p }); };

$('login').addEventListener('submit', async (e) => {
  e.preventDefault(); note('Signing in…');
  try {
    const r = await fetch(`${SB}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: SB_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ email: $('em').value.trim(), password: $('pw').value }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error_description || j.msg || 'sign-in failed');
    localStorage.setItem('planner-session', JSON.stringify({ access_token: j.access_token, refresh_token: j.refresh_token, expires_at: j.expires_at || Math.floor(Date.now() / 1000) + 3600, email: j.user?.email }));
    $('login').hidden = true; $('pw').value = ''; note('Signed in.'); loadAll();
  } catch (err) { note(`Sign-in: ${err.message}`); }
});

// ── Tabs ──
const TABS = ['quote', 'library', 'models', 'supplies', 'proofs', 'ideas', 'names', 'images', 'orders', 'batch', 'ads'];
function show(tab) {
  for (const t of TABS) { $(`tab-${t}`).hidden = t !== tab; document.querySelector(`[data-tab="${t}"]`).classList.toggle('active', t === tab); }
  try { localStorage.setItem('biz-tab', tab); } catch { /* fine */ }
}
document.querySelectorAll('[data-tab]').forEach((b) => { b.onclick = () => show(b.dataset.tab); });

// ── Materials: density (g/cm³) and fallback price per kg ──
const FILAMENTS = { PLA: { density: 1.24, perKg: 20 }, 'PLA+': { density: 1.24, perKg: 22 }, PETG: { density: 1.27, perKg: 22 }, ABS: { density: 1.04, perKg: 22 }, ASA: { density: 1.07, perKg: 28 }, TPU: { density: 1.21, perKg: 35 }, 'PLA-CF': { density: 1.3, perKg: 35 }, Resin: { density: 1.12, perKg: 35 } };
let materials = [], orders = [], models = [], proofs = [];
function unitCostOf(type) { // $ per kg from the planner's purchase log, else the default
  const buys = materials.filter((m) => String(m.type).toLowerCase() === String(type).toLowerCase() && num(m.kg) > 0);
  const kg = buys.reduce((a, m) => a + num(m.kg), 0), spent = buys.reduce((a, m) => a + num(m.cost), 0);
  return kg > 0 && spent > 0 ? { perKg: spent / kg, from: 'your purchases' } : { perKg: FILAMENTS[type]?.perKg ?? 20, from: 'typical price' };
}

// ── STL / OBJ reading ──
function parseMesh(buf, name) {
  const dv = new DataView(buf);
  let tri;
  if (/\.obj$/i.test(name)) {
    const text = new TextDecoder().decode(buf), v = [], out = [];
    for (const line of text.split('\n')) {
      if (line.startsWith('v ')) { const p = line.trim().split(/\s+/); v.push([+p[1], +p[2], +p[3]]); }
      else if (line.startsWith('f ')) {
        const idx = line.trim().split(/\s+/).slice(1).map((t) => { const k = parseInt(t, 10); return k < 0 ? v.length + k : k - 1; });
        for (let i = 1; i + 1 < idx.length; i++) out.push(...v[idx[0]], ...v[idx[i]], ...v[idx[i + 1]]);
      }
    }
    tri = new Float32Array(out);
  } else if (buf.byteLength >= 84 && 84 + dv.getUint32(80, true) * 50 === buf.byteLength) {
    const n = dv.getUint32(80, true); tri = new Float32Array(n * 9);
    for (let i = 0; i < n; i++) { const o = 84 + i * 50 + 12; for (let j = 0; j < 9; j++) tri[i * 9 + j] = dv.getFloat32(o + j * 4, true); }
  } else {
    const text = new TextDecoder().decode(buf), out = [];
    const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g; let m;
    while ((m = re.exec(text))) out.push(+m[1], +m[2], +m[3]);
    tri = new Float32Array(out);
  }
  if (tri.length < 9) throw new Error("Couldn't read any triangles from that file.");
  let vol = 0, area = 0; const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < tri.length; i += 9) {
    const ax = tri[i], ay = tri[i + 1], az = tri[i + 2], bx = tri[i + 3], by = tri[i + 4], bz = tri[i + 5], cx = tri[i + 6], cy = tri[i + 7], cz = tri[i + 8];
    vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    const ux = bx - ax, uy = by - ay, uz = bz - az, wx = cx - ax, wy = cy - ay, wz = cz - az;
    area += Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
    for (let k = 0; k < 9; k++) { const a = k % 3; if (tri[i + k] < lo[a]) lo[a] = tri[i + k]; if (tri[i + k] > hi[a]) hi[a] = tri[i + k]; }
  }
  return { tri, volume: Math.abs(vol), area, size: hi.map((h, i) => h - lo[i]), triangles: tri.length / 9, center: hi.map((h, i) => (h + lo[i]) / 2) };
}
// ── Slicer-style estimate ──
// Cuts the model into layers like Bambu Studio does, measures each layer's outline (perimeter) and filled area,
// then works out walls, top/bottom skins and sparse infill layer by layer. Settings default to the Bambu A1
// 0.20 mm Standard profile (0.42/0.45 mm walls, 2 loops, 5 top / 3 bottom layers, outer 200 / inner 300 mm/s).
const A1 = { bed: 256, prepMin: 6.25, lapseS: 1.3, outer: 200, inner: 300, infill: 270, skin: 200, maxFlow: 21, accel: 0.62, layerS: 0.9, minLayerS: 4, partS: 1.2 };
function layersOf(mesh, h, k) {   // [{ a: filled mm², p: outline mm }] per layer, model scaled by k
  const key = `${h}|${k}`; if (mesh._layers?.key === key) return mesh._layers.v;
  const T = mesh.tri, nt = T.length / 9; let zmin = Infinity, zmax = -Infinity;
  for (let i = 2; i < T.length; i += 3) { if (T[i] < zmin) zmin = T[i]; if (T[i] > zmax) zmax = T[i]; }
  const n = Math.max(1, Math.ceil(((zmax - zmin) * k) / h)), A = new Float64Array(n), P = new Float64Array(n), S = new Float64Array(n), OL = new Float64Array(n), OT = new Float64Array(n);
  for (let t = 0; t < nt; t++) {
    const o = t * 9, x = [T[o] * k, T[o + 3] * k, T[o + 6] * k], y = [T[o + 1] * k, T[o + 4] * k, T[o + 7] * k], z = [(T[o + 2] - zmin) * k, (T[o + 5] - zmin) * k, (T[o + 8] - zmin) * k];
    const nx = (y[1] - y[0]) * (z[2] - z[0]) - (z[1] - z[0]) * (y[2] - y[0]), ny = (z[1] - z[0]) * (x[2] - x[0]) - (x[1] - x[0]) * (z[2] - z[0]);
    const nz = (x[1] - x[0]) * (y[2] - y[0]) - (y[1] - y[0]) * (x[2] - x[0]), side = Math.hypot(nx, ny);
    // Downward-facing surface: each layer sticks out past the one below. Bambu slows walls that overhang 25%+ of a line.
    const over = nz < 0 && side > 0 ? (h * -nz) / side / 0.42 : 0, oSpeed = over < 0.25 ? 0 : over < 0.5 ? 50 : over < 0.75 ? 30 : 10;
    const lo = Math.min(z[0], z[1], z[2]), hi = Math.max(z[0], z[1], z[2]);
    for (let L = Math.max(0, Math.floor(lo / h - 0.5)); L < n && (L + 0.5) * h <= hi; L++) {
      const zc = (L + 0.5) * h; if (zc < lo) continue;
      const pts = [];
      for (let e = 0; e < 3; e++) { const a2 = e, b2 = (e + 1) % 3; if ((z[a2] - zc) * (z[b2] - zc) < 0) { const f = (zc - z[a2]) / (z[b2] - z[a2]); pts.push(x[a2] + (x[b2] - x[a2]) * f, y[a2] + (y[b2] - y[a2]) * f); } }
      if (pts.length < 4) continue;
      let [x1, y1, x2, y2] = pts; if ((x2 - x1) * -ny + (y2 - y1) * nx < 0) { [x1, y1, x2, y2] = [x2, y2, x1, y1]; }   // outline runs counter-clockwise
      A[L] += (x1 * y2 - x2 * y1) / 2; const len = Math.hypot(x2 - x1, y2 - y1); P[L] += len; S[L]++; if (oSpeed) { OL[L] += len; OT[L] += len / oSpeed; }
    }
  }
  const v = Array.from(A, (a, i) => ({ a: Math.abs(a), p: P[i], s: S[i], ol: OL[i], ot: OT[i] }));
  mesh._layers = { key, v }; return v;
}
// Auto supports, the way Bambu Studio adds them: faces tilted less than 30° from flat (threshold angle 30) get held up.
// Calibrated on a real Bambu A1 slice (tree slim: 2.6 g, ~30 min for a figure overhanging at ~36 mm).
const SUPPORTS = {
  none: { label: 'None', fill: 0, layerS: 0 },
  slim: { label: 'Tree slim', fill: 0.113, layerS: 7 },
  strong: { label: 'Tree strong', fill: 0.17, layerS: 8 },
  hybrid: { label: 'Tree hybrid', fill: 0.15, layerS: 7.5 },
  organic: { label: 'Organic', fill: 0.12, layerS: 7 },
  normal: { label: 'Normal (grid)', fill: 0.3, layerS: 5 },
};
function supportOf(mesh, k, h) {   // { area mm² needing support, cm3 of space under it, layers the supports climb }
  const key = `${k}|${h}`; if (mesh._sup?.key === key) return mesh._sup.v;
  const T = mesh.tri; let zmin = Infinity; for (let i = 2; i < T.length; i += 3) if (T[i] < zmin) zmin = T[i];
  let area = 0, under = 0; const zs = [];
  for (let o = 0; o < T.length; o += 9) {
    const ux = T[o + 3] - T[o], uy = T[o + 4] - T[o + 1], uz = T[o + 5] - T[o + 2], wx = T[o + 6] - T[o], wy = T[o + 7] - T[o + 1], wz = T[o + 8] - T[o + 2];
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx, len = Math.hypot(nx, ny, nz); if (!len) continue;
    const z = ((T[o + 2] + T[o + 5] + T[o + 8]) / 3 - zmin) * k; if (z < 0.6 || nz / len > -0.866) continue;
    const pa = (Math.abs(nz) / 2) * k * k; area += pa; under += pa * z; zs.push([z, pa]);
  }
  zs.sort((x, y) => x[0] - y[0]); let c = 0, top = 0; for (const [z, pa] of zs) { c += pa; if (c >= area * 0.9) { top = z; break; } }
  const v = { area, cm3: under / 1000, layers: Math.round(top / h) };
  mesh._sup = { key, v }; return v;
}
function slice(mesh, o) {
  const k = (o.scale / 100) * (o.units === 'in' ? 25.4 : o.units === 'cm' ? 10 : 1), h = o.layer || 0.2;
  const L = layersOf(mesh, h, k), loops = Math.max(1, o.walls), wallW = 0.42 + 0.45 * (loops - 1);
  const top = Math.max(1, Math.round((o.topBottom || 1.0) / h)), bottom = Math.max(1, Math.round(((o.topBottom || 1.0) * 0.6) / h));
  const capped = (v, w) => Math.min(v, A1.maxFlow / (w * h));        // volumetric flow limit of the A1 hotend
  let vol = 0; const perLayerS = [];
  for (let i = 0; i < L.length; i++) {
    const { a, p } = L[i]; if (a < 0.01) { perLayerS.push(0); continue; }
    let lowN = a; for (let j = i - bottom; j <= i + top; j++) { const n2 = j < 0 || j >= L.length ? 0 : L[j].a; if (n2 < lowN) lowN = n2; }
    // Walls are printed as lines with rounded sides (cross-section (w - h)·h + π·h²/4, spaced w - h·(1 - π/4)).
    // Thin walls (cup and jar sides): the loops from both sides share the wall, so only as many lines as fit get printed.
    const prof = (w) => (w - h) * h + (Math.PI * h * h) / 4, gap = (w) => w - h * (1 - Math.PI / 4);
    const thick = (2 * a) / Math.max(p, 1e-6), fullW = gap(0.42) + gap(0.45) * (loops - 1);
    let wallVol, wallLen, rest;
    if (thick < 2 * fullW) {
      const n = Math.max(1, Math.min(2 * loops, Math.floor((thick - 0.42) / gap(0.45)) + 1));
      wallLen = (n * p) / 2; wallVol = Math.min(a * h, wallLen * prof(0.44)); rest = 0;
    } else {
      wallLen = p * loops; wallVol = p * (prof(0.42) + prof(0.45) * (loops - 1)); rest = Math.max(0, a - p * fullW);
    }
    const skinA = rest * Math.min(1, Math.max(0, (a - lowN) / a)), sparseA = (rest - skinA) * (o.infill / 100);
    vol += wallVol + (skinA + sparseA) * h;
    const outerLen = Math.min(p, wallLen);
    // Overhanging stretches of every wall loop print at Bambu's overhang speeds instead of full speed
    const ovF = Math.min(1, L[i].ol / Math.max(p, 1e-6)), ovT = L[i].ol > 0 ? L[i].ot / L[i].ol : 0, loopsN = wallLen / Math.max(p, 1e-6);
    const tOuter = outerLen * ((1 - ovF) / (capped(A1.outer, 0.42) * A1.accel) + ovF * ovT);
    const tInner = Math.max(0, wallLen - outerLen) * ((1 - ovF) / (capped(A1.inner, 0.45) * A1.accel) + ovF * ovT);
    const tSkin = skinA / 0.42 / (capped(A1.skin, 0.42) * A1.accel), tSparse = sparseA / 0.45 / (capped(A1.infill, 0.45) * A1.accel);
    perLayerS.push(tOuter + tInner + tSkin + tSparse + A1.layerS * Math.max(0, p / 400 - 1));
  }
  const st = SUPPORTS[o.supports] || SUPPORTS.none, sp = st.fill ? supportOf(mesh, k, h) : null;
  const supCm3 = sp && sp.area > 20 ? sp.cm3 * st.fill : 0, supS = supCm3 ? (supCm3 * 1000) / 5 + sp.layers * st.layerS * Math.min(1, sp.area / 500) : 0;   // small overhangs mean a few thin branches, not a forest
  return { cm3: (vol / 1000) * (1 + o.extra / 100) + supCm3, supCm3, supS, perLayerS, layers: L.length };
}
function grams(mesh, o) {
  const s = slice(mesh, o), k = (o.scale / 100) * (o.units === 'in' ? 25.4 : o.units === 'cm' ? 10 : 1);
  const raw = s.cm3 * (FILAMENTS[o.material]?.density || 1.24);
  return { grams: raw * (calib().g || 1), supGrams: s.supCm3 * (FILAMENTS[o.material]?.density || 1.24) * (calib().g || 1), rawGrams: raw, solidCm3: (mesh.volume * k ** 3) / 1000, size: mesh.size.map((d) => d * k) };
}
function printTime(mesh, o, n = 1, raw = false) {   // hours for n copies on one plate, prep + timelapse included
  const s = slice(mesh, o);
  let sec = A1.prepMin * 60 + s.supS * n;
  for (const t of s.perLayerS) if (t > 0) sec += Math.max(A1.minLayerS, t * n + A1.layerS + A1.partS * (n - 1)) + (o.timelapse ? A1.lapseS : 0);
  return (sec / 3600) * (raw ? 1 : (calib().t || 1));
}
function perPlate(mesh, o) {
  const k = (o.scale / 100) * (o.units === 'in' ? 25.4 : o.units === 'cm' ? 10 : 1);
  const w = mesh.size[0] * k + 6, d = mesh.size[1] * k + 6;
  return Math.max(1, Math.floor(A1.bed / w) * Math.floor(A1.bed / d));
}
// Your slicer's numbers for one model teach the estimate (stored in your settings, applies to every model)
// "Match my slicer" factors are tied to the estimator version: when the estimator improves, old factors would skew it
const EST_V = 3;
const calib = () => { const c = settings.bizCalib || {}; return c.v === EST_V ? c : {}; };
const hm = (h) => { const m = Math.round(h * 60); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };

// ── Models tab ──
let mesh = null, meshName = '', meshFile = null;
// What one print costs you: filament at your $/kg (from Supplies purchases, else typical) + printer time at your $/hr (Quote tab)
function printCost(gramsEach, hours, material) {
  const u = unitCostOf(material), rate = num(settings.bizQuoteDefaults?.rate, 1.5) || 0;
  const mat = (gramsEach / 1000) * u.perKg, mach = hours * rate;
  return { mat, mach, total: mat, withTime: mat + mach, perKg: u.perKg, from: u.from, rate };   // total = filament only, like Bambu's Cost; printer time is separate
}
const val = (id, d) => { const v = String($(id).value).trim(); const n = Number(v); return v === '' || !Number.isFinite(n) ? d : n; }; // blank = the usual setting
const optsFromForm = () => ({ infill: val('infill', 20), material: $('mat').value || 'PLA', walls: Math.max(1, val('walls', 2)), topBottom: Math.max(0, val('tb', 1.0)), extra: Math.max(0, val('extra', 0)), scale: Math.max(1, val('scale', 100)), units: $('units').value || 'mm', layer: Number($('layer').value) || 0.2, timelapse: $('lapse').checked, supports: $('sup').value || 'none' });
function refreshEstimate() {
  if (!mesh) return;
  const o = optsFromForm(), g = grams(mesh, o);
  if (val('sgr', 0)) g.grams = val('sgr', 0);   // your slicer's number wins for this model
  const one = printTime(mesh, o, 1), fit = perPlate(mesh, o), plate = printTime(mesh, o, fit);
  const hours = val('hrs', 0) || Math.round(one * 100) / 100;
  const c = printCost(g.grams, hours, o.material), cp = printCost(g.grams, plate / fit, o.material);
  $('est').innerHTML = `<div class="big">${g.grams.toFixed(1)} g · ${hm(val('hrs', 0) || one)} · ${money(c.total)}</div>
    <div class="t"><b>Filament cost: ${money(c.mat)}</b> (${money(c.perKg)}/kg ${esc(o.material)}, ${c.from}) · printer time separately: ${money(c.mach)} (${money(c.rate)}/hr)${fit > 1 ? ` · on a full plate ${money(cp.mach)} printer time each` : ''}. Log filament purchases in Supplies to use your real price.</div><div class="t">${o.material} · ${o.infill}% infill · ${o.layer} mm layers · ${g.supGrams ? `${SUPPORTS[o.supports].label.toLowerCase()} supports ${g.supGrams.toFixed(1)} g` : o.supports && o.supports !== 'none' ? 'no supports needed' : 'no supports'} · ${g.size.map((d) => d.toFixed(1)).join(' × ')} mm · ${mesh.triangles.toLocaleString()} triangles</div>
    <div class="t">Bambu A1: 1 piece ≈ ${hm(one)} · a full plate of ${fit} ≈ ${hm(plate)} (${hm(plate / fit)} each). Includes ~6 min prep${o.timelapse ? ' + timelapse' : ''} per plate.${calib().g || calib().t ? ' Tuned to your slicer.' : ''}</div>`;
  $('calRow').hidden = false;
  $('hrs').placeholder = hm(one); $('sgr').placeholder = `${grams(mesh, o).grams.toFixed(1)} (estimate)`;
  $('saveModel').disabled = false; $('bambuSlice').hidden = !meshFile;
}
['infill', 'mat', 'walls', 'tb', 'extra', 'scale', 'units', 'hrs', 'sgr', 'layer', 'lapse', 'sup'].forEach((id) => $(id).addEventListener('input', refreshEstimate));
$('infill').addEventListener('input', () => { $('infillV').textContent = `${$('infill').value}%`; });
$('stl').addEventListener('change', async (e) => {
  const f = e.target.files[0]; if (!f) return;
  $('est').innerHTML = '<div class="t">Reading the model…</div>';
  try {
    const buf = await f.arrayBuffer(); mesh = parseMesh(buf, f.name); meshFile = f; $('sgr').value = ''; $('hrs').value = ''; $('bambuRes').textContent = ''; meshName = f.name.replace(/\.(stl|obj)$/i, '');
    if (!$('mname').value) $('mname').value = meshName;
    drawPreview(); refreshEstimate();
  } catch (err) { mesh = null; $('est').innerHTML = `<div class="t">${esc(err.message)}</div>`; }
});
let spinA = 0, previewPts = null;
function drawPreview() {
  const cv = $('pv'), g = cv.getContext('2d'); if (!mesh) return;
  const r = Math.max(...mesh.size) / 2 || 1, T = mesh.tri, nt = T.length / 9, target = 9000; previewPts = [];
  // spread dots over the surface (area-weighted), so simple shapes still show up
  const stepT = Math.max(1, Math.floor(nt / target));
  for (let i = 0; i < nt; i += stepT) {
    const o = i * 9, ux = T[o + 3] - T[o], uy = T[o + 4] - T[o + 1], uz = T[o + 5] - T[o + 2], wx = T[o + 6] - T[o], wy = T[o + 7] - T[o + 1], wz = T[o + 8] - T[o + 2];
    const a = Math.hypot(uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx) / 2;
    const k = Math.min(400, Math.max(1, Math.round((a / mesh.area) * target * stepT)));
    for (let j = 0; j < k; j++) {
      let p = Math.random(), q = Math.random(); if (p + q > 1) { p = 1 - p; q = 1 - q; }
      previewPts.push([(T[o] + ux * p + wx * q - mesh.center[0]) / r, (T[o + 1] + uy * p + wy * q - mesh.center[1]) / r, (T[o + 2] + uz * p + wz * q - mesh.center[2]) / r]);
    }
  }
  (function loop() {
    if (!previewPts || $('tab-models').hidden) { requestAnimationFrame(loop); return; }
    spinA += 0.012; const c = Math.cos(spinA), s = Math.sin(spinA), W = cv.width, H = cv.height;
    g.clearRect(0, 0, W, H);
    for (const [x, y, z] of previewPts) {            // models are Z-up: spin around Z, look from the front
      const rx = x * c - y * s, ry = x * s + y * c, sx = W / 2 + rx * W * 0.34, sy = H / 2 - (z * 0.9 + ry * 0.35) * H * 0.34, d = (ry + 1) / 2;
      g.fillStyle = `rgba(${Math.round(150 + 90 * d)},${Math.round(110 + 60 * d)},${Math.round(100 + 50 * d)},${0.35 + 0.5 * (1 - d)})`;
      g.fillRect(sx, sy, 1.6, 1.6);
    }
    requestAnimationFrame(loop);
  })();
}
$('calForm').addEventListener('submit', async (e) => {
  e.preventDefault(); if (!mesh) return;
  const o = optsFromForm(), sg = val('calG', 0), sm = parseTime($('calT').value);
  if (!sg && !sm) return note('Enter the grams and/or total time your slicer shows for this model.');
  const raw = grams(mesh, o).rawGrams, rawT = printTime(mesh, o, 1, true);
  const next = { ...calib(), ...(sg ? { g: sg / raw } : {}), ...(sm ? { t: sm / 60 / rawT } : {}), from: $('mname').value || meshName, at: today(), v: EST_V };
  await saveSettings({ bizCalib: next }); note(`Tuned to your slicer: grams ×${(next.g || 1).toFixed(2)}, time ×${(next.t || 1).toFixed(2)}. Every model uses this now.`);
  $('calG').value = ''; $('calT').value = ''; refreshEstimate();
});
function parseTime(t) {   // "53m20s", "1h 6m", "53:20", "0.9" (hours) -> minutes
  t = String(t || '').trim().toLowerCase(); if (!t) return 0;
  const h = /(\d+(?:\.\d+)?)\s*h/.exec(t), m = /(\d+(?:\.\d+)?)\s*m(?!s)/.exec(t), s = /(\d+)\s*s/.exec(t), c = /^(\d+):(\d{1,2})(?::(\d{1,2}))?$/.exec(t);
  if (c) return c[3] ? +c[1] * 60 + +c[2] + +c[3] / 60 : +c[1] + +c[2] / 60;
  if (h || m || s) return (h ? +h[1] * 60 : 0) + (m ? +m[1] : 0) + (s ? +s[1] / 60 : 0);
  return Number(t) ? Number(t) * 60 : 0;
}
$('saveModel').onclick = async () => {
  if (!mesh) return;
  const o = optsFromForm(), g = grams(mesh, o);
  if (val('sgr', 0)) g.grams = val('sgr', 0);
  const fit = perPlate(mesh, o), one = printTime(mesh, o, 1), plate = printTime(mesh, o, fit);
  const hours = val('hrs', 0) || Math.round(one * 100) / 100;
  const c = printCost(g.grams, hours, o.material);
  const data = { name: $('mname').value.trim() || meshName || 'Model', grams: Math.round(g.grams * 10) / 10, hours, costEach: Math.round(c.total * 100) / 100, filamentCost: Math.round(c.mat * 100) / 100, perPlate: fit, plateHours: Math.round(plate * 100) / 100, timeBy: val('hrs', 0) ? 'you' : 'A1 estimate', ...o, size: g.size.map((d) => Math.round(d * 10) / 10), solidCm3: Math.round(g.solidCm3 * 10) / 10, file: meshName, volumeMm3: mesh.volume, areaMm2: mesh.area };
  try {
    if (meshFile) { note('Saving the file…'); try { data.filePath = await putFile(`models/${today()}-${Math.random().toString(36).slice(2, 7)}-${safeName(meshFile.name)}`, meshFile); data.fileName = meshFile.name; } catch (err) { note(`File not stored (${err.message}); saving the numbers.`); } }
    await addItem('models', data); note(`Saved ${data.name}: ${data.grams} g · ${money(data.costEach)} each.`); $('mname').value = ''; await loadModels(); renderQuoteModels(); } catch (err) { note(err.message); }
};
async function loadModels() {
  models = await items('models');
  $('modelList').innerHTML = models.length ? models.map((m) => `<div class="row2"><span><b>${esc(m.name)}</b><div class="t">${m.grams} g · ${hm(m.hours)} · <b>${money(m.filamentCost ?? printCost(m.grams, m.hours, m.material).mat)}</b> filament each${m.hours ? ` + ${money(m.hours * (num(settings.bizQuoteDefaults?.rate, 1.5) || 0))} printer time` : ''}${m.perPlate ? ` · plate of ${m.perPlate} ≈ ${hm(m.plateHours)}` : ''} · ${esc(m.material)} ${m.infill}%${SUPPORTS[m.supports]?.fill ? ` · ${SUPPORTS[m.supports].label.toLowerCase()} supports` : ''} · ${(m.size || []).join(' × ')} mm</div></span>
    <span class="acts"><button data-quote="${m.id}">Quote</button>${m.filePath ? `<button class="ghost" data-dl="${m.id}" title="Download ${esc(m.fileName || 'file')}">⬇</button>` : ''}<button class="ghost" data-del="${m.id}">✕</button></span></div>`).join('')
    : '<div class="t">No models yet. Upload an STL above.</div>';
}
$('modelList').addEventListener('click', async (e) => {
  const dl = e.target.closest('[data-dl]');
  if (dl) { const m = models.find((x) => x.id === dl.dataset.dl); dl.disabled = true; try { await saveBlob(await getFile(m.filePath), m.fileName || `${safeName(m.name)}.stl`); } catch (err) { note(err.message); } finally { dl.disabled = false; } return; }
  const q = e.target.closest('[data-quote]'), d = e.target.closest('[data-del]');
  if (q) { show('quote'); $('qmodel').value = q.dataset.quote; fillFromModel(); calc(); }
  if (d && d.dataset.sure) { await delItem(d.dataset.del); loadModels(); renderQuoteModels(); }
  else if (d) { d.dataset.sure = '1'; d.textContent = 'Sure?'; }
});

// ── Quote tab ──
function renderQuoteModels() {
  const cur = $('qmodel').value;
  $('qmodel').innerHTML = `<option value="">Enter grams by hand</option>${models.map((m) => `<option value="${m.id}">${esc(m.name)} · ${m.grams} g</option>`).join('')}`;
  $('qmodel').value = models.some((m) => m.id === cur) ? cur : '';
}
function fillFromModel() {
  const m = models.find((x) => x.id === $('qmodel').value);
  if (m) { $('qgrams').value = m.grams; $('qhrs').value = m.timeBy === 'you' ? m.hours : ''; $('qmat').value = m.material in FILAMENTS ? m.material : 'PLA'; }
  syncPrice();
}
function syncPrice() { const u = unitCostOf($('qmat').value); $('qkg').placeholder = u.perKg.toFixed(2); $('qkgFrom').textContent = `($/kg from ${u.from})`; }
$('qmodel').addEventListener('change', () => { fillFromModel(); calc(); });
$('qmat').addEventListener('change', () => { syncPrice(); calc(); });
let lastQuote = null;
function calc() {
  const g = val('qgrams', 0), qty = Math.max(1, Math.round(val('qqty', 1))), waste = Math.max(0, val('qwaste', 5));
  const mdl = models.find((x) => x.id === $('qmodel').value);
  // machine time: full plates on the A1 when we know the model, else hours each × pieces
  let hrsTotal;
  if (!val('qhrs', 0) && mdl?.perPlate && mdl.plateHours) { const full = Math.floor(qty / mdl.perPlate), rest = qty % mdl.perPlate; hrsTotal = full * mdl.plateHours + (rest ? mdl.hours + (mdl.plateHours - mdl.hours) * ((rest - 1) / Math.max(1, mdl.perPlate - 1)) : 0); }
  const perKg = val('qkg', 0) || unitCostOf($('qmat').value).perKg, hrs = hrsTotal !== undefined ? hrsTotal / qty : (val('qhrs', 0) || Math.round((g / 22) * 10) / 10), rate = Math.max(0, val('qrate', 1.5));
  const extras = Math.max(0, val('qextra', 0)), markup = Math.max(0, val('qmark', 150)), setup = Math.max(0, val('qsetup', 0));
  if (!g) { $('qout').innerHTML = '<div class="t">Pick a model or enter grams per piece.</div>'; lastQuote = null; return; }
  const totalG = g * qty * (1 + waste / 100), mat = (totalG / 1000) * perKg, mach = hrs * qty * rate, ext = extras * qty;
  const machOn = $('qmachOn').checked, cost = mat + (machOn ? mach : 0) + ext + setup, price = cost * (1 + markup / 100);
  const m = models.find((x) => x.id === $('qmodel').value);
  lastQuote = { model: m?.name || 'Custom part', modelId: m?.id || null, gramsEach: g, qty, totalGrams: Math.round(totalG), material: $('qmat').value, perKg, cost, price, each: price / qty, hours: hrs * qty };
  $('qout').innerHTML = `<div class="grid2">
      <div class="stat"><b>Filament used</b><span>${totalG >= 1000 ? `${(totalG / 1000).toFixed(2)} kg` : `${Math.round(totalG)} g`}</span><i>${g} g × ${qty}${waste ? ` + ${waste}% waste` : ''}</i></div>
      <div class="stat"><b>Material cost</b><span>${money(mat)}</span><i>${money(perKg)}/kg ${esc($('qmat').value)}</i></div>
      <div class="stat"><b>Machine time</b><span>${hm(hrs * qty)}</span><i>${machOn ? '' : 'not in the price · '}${money(mach)} at ${money(rate)}/h${hrsTotal !== undefined ? ` · ${Math.ceil(qty / mdl.perPlate)} plate${Math.ceil(qty / mdl.perPlate) > 1 ? 's' : ''} on the A1` : ''}</i></div>
      <div class="stat"><b>Your cost</b><span>${money(cost)}</span><i>${[machOn ? 'material + printer time' : 'material', ext || setup ? `${money(ext + setup)} extras/setup` : ''].filter(Boolean).join(' + ')}</i></div>
    </div>
    <div class="price"><div><b>Charge</b><span>${money(price)}</span></div><div><b>Per piece</b><span>${money(price / qty)}</span></div><div><b>Profit</b><span>${money(price - cost)}</span></div></div>`;
}
['qgrams', 'qqty', 'qwaste', 'qkg', 'qhrs', 'qrate', 'qextra', 'qmark', 'qsetup'].forEach((id) => $(id).addEventListener('input', () => { calc(); saveDefaults(); }));
$('qmachOn').addEventListener('change', () => { calc(); saveSettings({ bizQuoteDefaults: { ...(settings.bizQuoteDefaults || {}), machOn: $('qmachOn').checked } }).catch(() => {}); });
function saveDefaults() { clearTimeout(saveDefaults.t); saveDefaults.t = setTimeout(() => { saveSettings({ bizQuoteDefaults: { waste: $('qwaste').value, rate: $('qrate').value, markup: $('qmark').value, machOn: $('qmachOn').checked } }).catch(() => {}); }, 1200); }
$('copyQuote').onclick = () => {
  if (!lastQuote) return;
  const q = lastQuote, txt = `Saints Print Studio quote\n${q.qty} × ${q.model} (${q.material})\nTotal: ${money(q.price)} (${money(q.each)} each)\nLead time: ${Math.max(1, Math.ceil(q.hours / 10))} day(s) of printing\nThanks for reaching out!`;
  (navigator.clipboard?.writeText(txt) || Promise.reject()).then(() => note('Quote copied. Paste it in the DM.')).catch(() => note(txt));
};
$('saveQuote').onclick = async () => { if (!lastQuote) return; await addItem('quotes', { ...lastQuote, client: $('qclient').value.trim(), date: today() }); note('Quote saved.'); loadQuotes(); };
$('makeOrder').onclick = async () => {
  if (!lastQuote) return;
  const q = lastQuote;
  await addItem('orders', { product: q.model, quantity: q.qty, item: '', customer: $('qclient').value.trim(), price: Math.round(q.price * 100) / 100, material: q.material, grams: q.totalGrams, status: 'New', received: today(), due: '', notes: `From quote: ${q.gramsEach} g each, ${q.hours.toFixed(1)} h printing`, saleLogged: false, completed: null });
  note(`Order created in the planner: ${q.qty} × ${q.model}.`);
  orders = await items('orders'); renderProofOrders();
};
async function loadQuotes() {
  const qs = (await items('quotes')).slice(0, 8);
  $('quoteList').innerHTML = qs.length ? qs.map((q) => `<div class="row2"><span><b>${q.qty} × ${esc(q.model)}</b>${q.client ? ` · ${esc(q.client)}` : ''}<div class="t">${q.date} · ${money(q.price)} (${money(q.each)} each) · ${q.totalGrams} g</div></span><span class="acts"><button class="ghost" data-qdel="${q.id}" title="Delete quote">🗑</button></span></div>`).join('') : '<div class="t">Saved quotes show here.</div>';
}
$('quoteList').addEventListener('click', async (e) => { const b = e.target.closest('[data-qdel]'); if (!b) return; if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tap again'; return; } await delItem(b.dataset.qdel); loadQuotes(); });

// ── Supplies tab ──
function stock() {
  const s = {};
  for (const m of materials) { const x = (s[m.type] ||= { type: m.type, bought: 0, used: 0, spent: 0, last: null }); x.bought += num(m.kg); x.spent += num(m.cost); if (!x.last || m.date > x.last.date) x.last = m; }
  for (const o of orders) if (o.material && o.material !== 'None') (s[o.material] ||= { type: o.material, bought: 0, used: 0, spent: 0, last: null }).used += num(o.grams) / 1000;
  return Object.values(s).map((x) => ({ ...x, left: x.bought - x.used, pct: x.bought ? Math.max(0, (x.bought - x.used) / x.bought) : 0 })).sort((a, b) => a.pct - b.pct);
}
// Colors and finishes you've bought, per material (e.g. PLA: Blue Gloss 2 kg · Blue Matte 1 kg · Blue Glow 1 kg)
function variantsOf(type) {
  const v = {};
  for (const m of materials) if (m.type === type && (m.color || m.finish)) { const k = [m.color, m.finish].filter(Boolean).join(' '); (v[k] ||= { k, kg: 0 }).kg += num(m.kg); }
  return Object.values(v).sort((x, y) => y.kg - x.kg);
}
function renderSupplies() {
  const sup = settings.bizSuppliers || {}, rows = stock();
  $('supplyList').innerHTML = rows.length ? rows.map((r) => {
    const low = r.bought > 0 && r.pct <= 0.15, unit = /bag|box|label|sticker/i.test(r.type) ? 'pcs' : 'kg';
    return `<div class="row2 ${low ? 'low' : ''}"><span><b>${esc(r.type)}</b> ${low ? '<em>LOW</em>' : ''}
      <div class="bar"><i style="width:${Math.round(r.pct * 100)}%"></i></div>
      <div class="t">${r.left.toFixed(2)} ${unit} left of ${r.bought.toFixed(2)} · used ${r.used.toFixed(2)}${r.last ? ` · last bought ${esc(r.last.date || '')}${r.last.brand ? ` (${esc(r.last.brand)})` : ''} ${money(r.last.cost)}` : ''}</div>
      ${variantsOf(r.type).length ? `<div class="t" style="color:var(--text)">${variantsOf(r.type).map((v) => `${esc(v.k)} ${+v.kg.toFixed(2)} ${unit}`).join(' · ')}</div>` : ''}</span>
      <span class="acts">${sup[r.type] ? `<a class="btn" href="${esc(sup[r.type])}" target="_blank" rel="noopener">Reorder</a>` : ''}<button class="ghost" data-sup="${esc(r.type)}">${sup[r.type] ? 'Link' : 'Add link'}</button></span></div>`;
  }).join('') : '<div class="t">Log material purchases below (or in the planner\'s Eddies → Business).</div>';
}
$('supplyList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-sup]'); if (!b) return;
  const url = prompt(`Supplier link for ${b.dataset.sup} (where you reorder it):`, (settings.bizSuppliers || {})[b.dataset.sup] || 'https://');
  if (url === null) return;
  await saveSettings({ bizSuppliers: { ...(settings.bizSuppliers || {}), [b.dataset.sup]: url.trim() } }); renderSupplies();
});
$('buy').addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = { type: $('btype').value.trim(), brand: $('bbrand').value.trim(), color: $('bcolor').value.trim(), finish: $('bfinish').value, kg: num($('bkg').value), cost: num($('bcost').value), date: today() };
  if (!data.type || !data.kg) return note('Need a material and an amount.');
  await addItem('materials', data); materials = await items('materials'); renderSupplies(); note(`Logged ${data.kg} of ${[data.color, data.finish, data.type].filter(Boolean).join(' ')}.`);
  $('bkg').value = ''; $('bcost').value = ''; $('bcolor').value = ''; $('bfinish').value = '';
});

// ── Proofs tab ──
function renderProofOrders() {
  const open = orders.filter((o) => !['Shipped', 'Delivered'].includes(o.status));
  $('porder').innerHTML = `<option value="">No order</option>${open.map((o) => `<option value="${o.id}">${esc(o.item || [o.quantity && `${o.quantity}×`, o.product].filter(Boolean).join(' ') || 'Order')}${o.customer ? ` · ${esc(o.customer)}` : ''}</option>`).join('')}`;
}
async function shrink(file, max = 1280, q = 0.82) {
  const img = await createImageBitmap(file), k = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', q);
}
const dataUrlBlob = async (u) => (await fetch(u)).blob();
const proofLink = (p) => `${location.origin}${location.pathname.replace(/[^/]*$/, '')}proof.html?id=${p.id}&t=${p.token}`;
// One link for the whole order: every artwork gets a thumbnail, a full-size view and its original file in storage.
// Artwork can come from Photos and Files in one go: both pickers add to the same list
let picked = [];
const showPicked = () => { $('pcount').textContent = picked.length ? `${picked.length} file${picked.length === 1 ? '' : 's'} picked: ${picked.slice(0, 4).map((f) => f.name).join(', ')}${picked.length > 4 ? '…' : ''}` : ''; };
['pimg', 'pimgPhotos'].forEach((id) => $(id).addEventListener('change', (e) => { picked.push(...e.target.files); e.target.value = ''; showPicked(); }));
$('proofForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const st = $('pstatus'), files = [...picked];
  if (!files.length) { st.textContent = 'Add the artwork first: tap 🖼 Photos or 📁 Files.'; return; }
  const btn = $('proofForm').querySelector('button.primary'); btn.disabled = true; st.textContent = `Uploading ${files.length} file${files.length === 1 ? '' : 's'}…`;
  try {
    const token = Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, '0')).join('');
    const folder = `proofs/${today()}-${token.slice(0, 8)}`, arts = new Array(files.length);
    let done = 0;
    const one = async (f, i) => {
      const id = `a${i + 1}`, name = f.name || `artwork-${i + 1}`;
      let thumb = null, view = null;
      try { thumb = await shrink(f, 360, 0.7); view = await putFile(`${folder}/${id}-view.jpg`, await dataUrlBlob(await shrink(f, 1800, 0.85))); } catch { /* PDF, AI, PSD: no preview in the browser, the original still goes */ }
      const file = await putFile(`${folder}/${id}-${safeName(name)}`, f);
      arts[i] = { id, name, type: f.type || '', size: f.size, thumb, view: view || null, file, status: 'sent', comment: '' };
      done++; btn.textContent = `Uploading ${done}/${files.length}…`;
    };
    for (let i = 0; i < files.length; i += 3) await Promise.all(files.slice(i, i + 3).map((f, k) => one(f, i + k)));
    const many = files.length > 1;
    const data = { title: $('ptitle').value.trim() || (many ? `${files.length} artworks` : 'Artwork proof'), client: $('pclient').value.trim(), notes: $('pnotes').value.trim(), token, status: 'sent', orderId: $('porder').value || null, date: today(), folder, arts };
    const row = await addItem('proofs', data);
    if (data.orderId) await patchItem(data.orderId, { status: 'Proof sent' }).catch(() => {});
    const link = proofLink({ id: row.id, token });
    $('proofForm').reset(); picked = []; showPicked();
    // iPhone only opens the share sheet straight from a tap, so the upload finishes first and you tap Send
    st.innerHTML = `✓ Proof ready: ${esc(data.title)}<div class="btns" style="margin-top:6px"><button type="button" class="primary" id="pshare">📤 Send to client</button><button type="button" id="pcopy">Copy link</button></div><div class="path" style="word-break:break-all">${esc(link)}</div>`;
    $('pshare').onclick = () => (navigator.share ? navigator.share({ title: data.title, text: `Your proof from Saints Print Studio: ${data.title}`, url: link }).catch(() => {}) : copyText(link, 'Link copied. Send it to your client.'));
    $('pcopy').onclick = () => copyText(link, 'Link copied.');
    st.scrollIntoView({ behavior: 'smooth', block: 'center' });
    loadProofs();
  } catch (err) { st.textContent = `Couldn't make the proof: ${err.message}`; }
  finally { btn.disabled = false; btn.textContent = 'Make link & send'; }
});
async function loadProofs() {
  proofs = (await sdb('GET', 'items?collection=eq.proofs&select=id,data,created_at&order=created_at.desc&limit=40')).map((r) => ({ id: r.id, ...r.data, image: undefined, arts: (r.data.arts || []).map(({ thumb, ...x }, i) => (i < 8 ? { ...x, thumb } : x)), hasImage: Boolean(r.data.image), createdAt: r.created_at }));
  const badge = { sent: '<em class="s">WAITING</em>', partial: '<em class="s">IN PROGRESS</em>', approved: '<em class="a">APPROVED</em>', changes: '<em>CHANGES</em>' };
  $('proofList').innerHTML = proofs.length ? proofs.map((p) => {
    const n = p.arts.length, ok = p.arts.filter((x) => x.status === 'approved').length, fix = p.arts.filter((x) => x.status === 'changes');
    const strip = n ? `<div class="pstrip">${p.arts.slice(0, 8).map((x, i) => `<button class="pth ${x.status}" data-pv="${p.id}" data-pi="${i}" title="${esc(x.name)}">${x.thumb ? `<img src="${x.thumb}" alt="">` : `<span>${esc((x.name.split('.').pop() || '').toUpperCase())}</span>`}</button>`).join('')}${n > 8 ? `<span class="t">+${n - 8}</span>` : ''}</div>` : '';
    return `<div class="row2" style="flex-wrap:wrap"><span style="flex:1 1 100%">${strip}</span><span><b>${esc(p.title)}</b> ${badge[p.status] || ''}<div class="t">${esc(p.client || '')} · ${p.date || ''}${n > 1 ? ` · ${ok}/${n} approved` : ''}${p.comment && n <= 1 ? ` · "${esc(p.comment)}"` : ''}</div>
      ${fix.length ? `<div class="t" style="color:var(--cyan)">${fix.slice(0, 6).map((x) => `${esc(x.name)}${x.comment ? `: "${esc(x.comment)}"` : ''}`).join('<br>')}${fix.length > 6 ? `<br>+${fix.length - 6} more` : ''}</div>` : ''}</span>
    <span class="acts"><button data-chat="${p.id}">💬 ${(p.thread || []).length || ''}${p.unread ? ' <b class="newdot">NEW</b>' : ''}</button><button data-share="${p.id}">Send</button><button class="ghost" data-pdel="${p.id}" title="Delete this proof and its files">🗑</button>${n || p.hasImage ? `<button class="ghost" data-files="${p.id}">⬇ Files</button>` : ''}</span></div>`;
  }).join('') : '<div class="t">Proofs you send show here with the client\'s answers.</div>';
  if (openChat) { const p = proofs.find((x) => x.id === openChat); if (p) showChat(p); }
}
// ── Write back to the client about their change requests ──
let openChat = null;
const when = (t) => { try { return new Date(t).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }); } catch { return ''; } };
function showChat(p) {
  document.querySelectorAll('.pchat').forEach((x) => x.remove());
  const row = $('proofList').querySelector(`[data-chat="${p.id}"]`)?.closest('.row2'); if (!row) return;
  openChat = p.id;
  const t = p.thread || [];
  const box = document.createElement('div'); box.className = 'pchat';
  box.innerHTML = `<div class="msgs">${t.length ? t.map((m) => `<div class="msg ${m.from === 'studio' ? 'studio' : 'client'}"><small>${m.from === 'studio' ? 'You' : esc(p.client || 'Client')}${m.art ? ` · ${esc(m.art)}` : ''}${m.kind === 'changes' ? ' · change request' : ''} · ${when(m.at)}</small>${esc(m.text)}</div>`).join('') : '<div class="t">No messages yet. Ask them anything about their changes.</div>'}</div>
    ${p.arts.length > 1 ? `<select class="pcArt"><option value="">About the whole proof</option>${p.arts.map((x) => `<option>${esc(x.name)}</option>`).join('')}</select>` : ''}
    <textarea rows="2" class="pcTxt" placeholder="e.g. Do you want the logo bigger or just moved up?"></textarea>
    <div class="row3"><button class="primary pcSend">Send reply</button><button class="ghost pcClose">Close</button></div>
    <div class="t pcSt"></div>`;
  row.appendChild(box);
  const m = box.querySelector('.msgs'); m.scrollTop = m.scrollHeight;
  if (p.unread) { patchItem(p.id, { unread: 0 }).catch(() => {}); p.unread = 0; }
  box.querySelector('.pcClose').onclick = () => { openChat = null; box.remove(); };
  box.querySelector('.pcSend').onclick = async (e) => {
    const btn = e.target, txt = box.querySelector('.pcTxt'), text = txt.value.trim(), st = box.querySelector('.pcSt');
    if (btn.dataset.tell) {   // second tap: text them the link so they see the reply
      const msg = `Hey${p.client ? ` ${p.client}` : ''}, I answered you on your proof: "${btn.dataset.tell}"\n${proofLink(p)}`;
      if (navigator.share) navigator.share({ text: msg }).catch(() => {}); else (navigator.clipboard?.writeText(msg) || Promise.reject()).then(() => { st.textContent = 'Message copied. Paste it in your DM.'; }).catch(() => { st.textContent = msg; });
      return;
    }
    if (!text) { txt.focus(); return; }
    btn.disabled = true; st.textContent = 'Sending…';
    try {
      const fresh = (await sdb('GET', `items?id=eq.${p.id}&select=data`))[0]?.data || {};
      const art = box.querySelector('.pcArt')?.value || '';
      const thread = [...(fresh.thread || []), { from: 'studio', text, art, at: new Date().toISOString() }].slice(-200);
      await patchItem(p.id, { thread, unread: 0 });
      p.thread = thread; txt.value = '';
      showChat(p);
      const b2 = $('proofList').querySelector('.pchat .pcSend');
      b2.dataset.tell = text.slice(0, 160); b2.textContent = '📲 Let them know';
      $('proofList').querySelector('.pchat .pcSt').textContent = 'Saved on their proof page. Tap "Let them know" to text or DM them the link.';
    } catch (err) { st.textContent = `Didn't send: ${err.message}`; btn.disabled = false; }
  };
}
// Tap a thumbnail to see the full artwork
async function viewArt(p, i) {
  const x = p.arts[i]; let src = x.thumb;
  const box = document.createElement('div'); box.className = 'pview'; box.innerHTML = `<div class="pvtop"><span>${i + 1}/${p.arts.length} · ${esc(x.name)} · ${esc(x.status || 'sent')}${x.comment ? `: "${esc(x.comment)}"` : ''}</span><button>✕</button></div><div class="pvbig"><img alt=""></div>`;
  document.body.appendChild(box); box.querySelector('img').src = src || '';
  makeZoom(box.querySelector('.pvbig'), box.querySelector('img'));
  box.querySelector('button').onclick = () => box.remove(); box.onclick = (e) => { if (e.target === box) box.remove(); };
  try { const blob = await getFile(x.view || x.file); if (/image/.test(blob.type) || x.view) box.querySelector('img').src = URL.createObjectURL(blob); } catch { /* keep the thumbnail */ }
}
async function dropFiles(paths) {   // remove files from your private storage
  const token = await plannerToken(); if (!token || !paths.length) return;
  await fetch(`${SB}/storage/v1/object/studio`, { method: 'DELETE', headers: { apikey: SB_KEY, Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ prefixes: paths }) }).catch(() => {});
}
$('proofList').addEventListener('click', async (e) => {
  const ch = e.target.closest('[data-chat]');
  if (ch) { const p = proofs.find((x) => x.id === ch.dataset.chat); if (openChat === p.id) { openChat = null; document.querySelectorAll('.pchat').forEach((x) => x.remove()); } else showChat(p); return; }
  if (e.target.closest('.pchat')) return;
  const del = e.target.closest('[data-pdel]');
  if (del) {
    if (!del.dataset.sure) { del.dataset.sure = '1'; del.textContent = 'Tap again'; return; }
    const p = proofs.find((x) => x.id === del.dataset.pdel); del.disabled = true;
    await delItem(p.id); dropFiles(p.arts.flatMap((x) => [x.file, x.view].filter((s) => s && !String(s).startsWith('data:'))));
    loadProofs(); return;
  }
  const pv = e.target.closest('[data-pv]'); if (pv) { const p = proofs.find((x) => x.id === pv.dataset.pv); if (p.hasImage && !p.arts.length) return; return viewArt(p, +pv.dataset.pi); }
  const f = e.target.closest('[data-files]');
  if (f) {
    const p = proofs.find((x) => x.id === f.dataset.files); f.disabled = true;
    try {
      if (!p.arts.length) {   // old single-image proof: the picture is stored inline
        const r = (await sdb('GET', `items?id=eq.${p.id}&select=data`))[0]; await saveBlob(await dataUrlBlob(r.data.image), `${safeName(p.title)}.jpg`); return;
      }
      const files = [];
      for (let i = 0; i < p.arts.length; i++) { f.textContent = `${i + 1}/${p.arts.length}`; files.push({ name: p.arts[i].name, blob: await getFile(p.arts[i].file) }); }
      if (files.length === 1) await saveBlob(files[0].blob, files[0].name);
      else { f.textContent = 'Zipping'; await saveBlob(await makeZip(files), `${safeName(p.client ? `${p.client}-${p.title}` : p.title)}.zip`); }
    } catch (err) { note(err.message); } finally { f.disabled = false; f.textContent = '⬇ Files'; }
    return;
  }
  const b = e.target.closest('[data-share]'); if (!b) return;
  const p = proofs.find((x) => x.id === b.dataset.share), link = proofLink(p);
  if (navigator.share) navigator.share({ title: p.title, url: link }).catch(() => {}); else (navigator.clipboard?.writeText(link) || Promise.reject()).then(() => note('Link copied.')).catch(() => note(link));
});

// ── Ideas: Shadow pitches new stash jars with mockups ──
let ideas = [];
const svgSrc = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg || '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>')}`;
function renderIdeas() {
  $('ideaList').innerHTML = ideas.map((i) => `<div class="card"><h2>${esc(i.name)} <span>${esc(i.price || '')}</span></h2>
    <div class="idea"><img src="${svgSrc(i.svg)}" ${i.image ? `data-img="${esc(i.image)}"` : ''} alt="Mockup of ${esc(i.name)}" class="${i.image ? 'photo' : ''}"><div>
      <div>${esc(i.pitch || '')}</div>
      <ul>${(i.features || []).map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
      <div class="spec">${esc(i.size || '')}${i.holds ? ` · holds ${esc(i.holds)}` : ''}${i.print ? ` · ${esc(i.print.material || '')} ${esc(i.print.infill || '')} · ${esc(i.print.supports || '')}${i.print.grams ? ` · ~${esc(i.print.grams)} g` : ''}${i.print.hours ? ` · ~${esc(i.print.hours)} h` : ''}` : ''}</div>
      ${i.why ? `<div class="t" style="margin-top:4px">${esc(i.why)}</div>` : ''}
      <div class="btns"><span class="ideafb"><button class="${i.vote === 'yes' ? 'on' : ''}" data-vote="${i.id}" data-v="yes">👍 My style</button><button class="${i.vote === 'no' ? 'on' : ''}" data-vote="${i.id}" data-v="no">👎 Not me</button></span>${i.image ? '' : `<button data-mock="${i.id}" title="${esc(i.imageError || '')}">🎨 Photo mockup</button>`}<button data-meshy="${i.id}">Copy Meshy prompt</button><button data-gig="${i.id}">Make it a gig</button><button class="ghost" data-forget="${i.id}">🗑 Delete</button></div>
    </div></div></div>`).join('') || '<div class="card"><div class="t">No ideas yet. Hit "Pitch me ideas".</div></div>';
}
// Photo mockups live in your private storage; load each one into its card
const imgCache = {};
async function fillIdeaImages() {
  for (const el of document.querySelectorAll('#ideaList img[data-img]')) {
    const p = el.dataset.img;
    try { imgCache[p] ||= URL.createObjectURL(await getFile(p)); el.src = imgCache[p]; } catch { /* keep the sketch */ }
  }
}
async function loadIdeas() {
  ideas = await items('jar_ideas'); renderIdeas(); fillIdeaImages();
  const nopes = ideas.filter((i) => i.vote === 'no').length;
  $('ideaTools').innerHTML = ideas.length ? `<button class="ghost" id="delNopes" ${nopes ? '' : 'disabled'}>🗑 Delete all 👎 (${nopes})</button><button class="ghost" id="delUnrated">🗑 Delete all unrated (${ideas.filter((i) => !i.vote).length})</button>` : '';
}
// Deleted ideas you disliked are still remembered (names only) so Shadow keeps steering away from them
async function forgetIdeas(list) {
  const no = list.filter((i) => i.vote === 'no').map((i) => i.name);
  if (no.length) await saveSettings({ bizIdeaNo: [...new Set([...(settings.bizIdeaNo || []), ...no])].slice(-150) }).catch(() => {});
  for (const i of list) await delItem(i.id);
  note(`Deleted ${list.length} idea${list.length === 1 ? '' : 's'}.`); loadIdeas();
}
$('pitch').onclick = async () => {
  const b = $('pitch'); b.disabled = true; b.textContent = 'Shadow is designing + rendering… (about 1 min)';
  try {
    const token = await plannerToken(); if (!token) throw new Error('Sign in first');
    const r = await fetch(`${API}/shadow/jar-ideas`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ theme: $('itheme').value.trim(), count: Number($('icount').value) }) });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `server ${r.status}`);
    const errs = (j.ideas || []).filter((i) => i.imageError).length;
    note(`${(j.ideas || []).length} new ideas.${errs ? ' Photo mockups didn\'t render: tap 🎨 to retry.' : ''}`); await loadIdeas();
  } catch (err) { note(`Ideas: ${err.message}`); }
  finally { b.disabled = false; b.textContent = 'Pitch me ideas'; }
};
$('ideaTools').addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const list = b.id === 'delNopes' ? ideas.filter((i) => i.vote === 'no') : b.id === 'delUnrated' ? ideas.filter((i) => !i.vote) : [];
  if (!list.length) return;
  if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = `Tap again to delete ${list.length}`; return; }
  b.disabled = true; await forgetIdeas(list);
});
$('ideaList').addEventListener('click', async (e) => {
  const mk = e.target.closest('[data-mock]');
  if (mk) {
    mk.disabled = true; mk.textContent = '🎨 Rendering… (~30 s)';
    try { await studioCall('/shadow/idea-mockup', { id: mk.dataset.mock }); await loadIdeas(); }
    catch (err) { mk.disabled = false; mk.textContent = '🎨 Photo mockup'; mk.insertAdjacentHTML('afterend', `<div class="t" style="color:var(--cyan)">${esc(err.message)}</div>`); }
    return;
  }
  const v = e.target.closest('[data-vote]');
  if (v) { const idea = ideas.find((x) => x.id === v.dataset.vote), vote = idea.vote === v.dataset.v ? null : v.dataset.v; await patchItem(idea.id, { vote }); idea.vote = vote; renderIdeas(); note(vote ? 'Noted. He learns from this next batch.' : 'Cleared.'); return; }
  const m = e.target.closest('[data-meshy]'), g = e.target.closest('[data-gig]'), f = e.target.closest('[data-forget]');
  const idea = ideas.find((x) => x.id === (m || g || f)?.dataset[m ? 'meshy' : g ? 'gig' : 'forget']);
  if (!idea) return;
  if (m) (navigator.clipboard?.writeText(idea.meshy || idea.name) || Promise.reject()).then(() => note('Meshy prompt copied. Paste it in Meshy.')).catch(() => note(idea.meshy));
  if (g) { await addItem('tasks', { title: `Model the ${idea.name}`, category: 'Business', date: today(), estimateMin: 60, elapsedMs: 0, runningSince: null, done: false }); note('Added to your planner gigs.'); }
  if (f) { if (!f.dataset.sure) { f.dataset.sure = '1'; f.textContent = 'Tap again to delete'; return; } await forgetIdeas([idea]); }
});

// ── Real Bambu Studio slice (the slicer service runs Bambu Studio on the server) ──
let slicedPath = null;
$('bambuSlice').onclick = async () => {
  if (!meshFile) return;
  const b = $('bambuSlice'), out = $('bambuRes'), o = optsFromForm(); b.disabled = true;
  try {
    if (!slicedPath || slicedPath.file !== meshFile) { b.textContent = 'Uploading the file…'; slicedPath = { file: meshFile, path: await putFile(`slice/${today()}-${Math.random().toString(36).slice(2, 7)}-${safeName(meshFile.name)}`, meshFile) }; }
    b.textContent = 'Bambu Studio is slicing… (10-60 s)';
    const j = await studioCall('/shadow/slice', { paths: [slicedPath.path], opts: { infill: o.infill, walls: o.walls, layer: o.layer, topBottom: o.topBottom, supports: o.supports || 'none', pattern: 'triangles' } });
    const h = j.seconds / 3600;
    $('sgr').value = j.grams.toFixed(2); $('hrs').value = h.toFixed(3); refreshEstimate();
    out.innerHTML = `<b>Bambu Studio: ${j.grams.toFixed(2)} g · ${hm(h)}</b>${j.plates?.[0]?.support ? ' (supports included)' : ''} · ${o.infill}% triangles, ${o.walls} walls, ${o.layer} mm. Filled in above, so saving and quoting use Bambu's numbers.${j.version ? ` <span style="opacity:.6">(Bambu Studio ${esc(j.version)})</span>` : ''}`;
  } catch (err) { out.textContent = `Bambu slice didn't work: ${err.message}. The estimate above still works.`; }
  finally { b.disabled = false; b.textContent = '🎯 Get Bambu\'s exact numbers'; }
};
// ── Bambu slice import: read the exact grams/time Bambu Studio wrote into a sliced file ──
async function unzipEntries(buf) {   // tiny ZIP reader (stored + deflate) for .3mf files
  const u8 = new Uint8Array(buf), dv = new DataView(buf); let e = u8.length - 22;
  while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--; if (e < 0) throw new Error('Not a zip/3mf file');
  const count = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true); const out = {};
  for (let i = 0; i < count; i++) {
    const method = dv.getUint16(p + 10, true), size = dv.getUint32(p + 20, true), nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nlen)); p += 46 + nlen + xlen + clen;
    out[name] = async () => {
      const lnlen = dv.getUint16(off + 26, true), lxlen = dv.getUint16(off + 28, true), data = u8.subarray(off + 30 + lnlen + lxlen, off + 30 + lnlen + lxlen + size);
      if (method === 0) return new TextDecoder().decode(data);
      const ds = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
      return new Response(ds).text();
    };
  }
  return out;
}
const secOf = (s) => { let t = 0; for (const [, n, u] of String(s).matchAll(/(\d+(?:\.\d+)?)\s*([dhms])/g)) t += n * { d: 86400, h: 3600, m: 60, s: 1 }[u]; return t; };
function fromGcodeHeader(txt) {   // Bambu/Orca G-code header comments
  const head = txt.slice(0, 60000), tail = txt.slice(-60000), all = head + '\n' + tail;
  const g = all.match(/total filament weight \[g\]\s*[:=]\s*([\d.,]+)/i), tt = all.match(/total estimated time:\s*([^;\n]+)/i) || all.match(/estimated printing time[^=:]*[=:]\s*([^;\n]+)/i), mt = all.match(/model printing time:\s*([^;\n]+)/i);
  return { grams: g ? g[1].split(',').reduce((s, x) => s + Number(x || 0), 0) : null, seconds: tt ? secOf(tt[1]) : null, modelSeconds: mt ? secOf(mt[1]) : null, objects: [] };
}
async function readBambu(file) {
  if (/\.gcode$/i.test(file.name)) return [fromGcodeHeader(await file.text())];
  const z = await unzipEntries(await file.arrayBuffer()), plates = [];
  if (z['Metadata/slice_info.config']) {
    const doc = new DOMParser().parseFromString(await z['Metadata/slice_info.config'](), 'text/xml');
    for (const pl of doc.querySelectorAll('plate')) {
      const meta = (k) => pl.querySelector(`metadata[key="${k}"]`)?.getAttribute('value');
      const objs = [...pl.querySelectorAll('object')].map((o) => o.getAttribute('name')).filter(Boolean);
      const fil = [...pl.querySelectorAll('filament')].map((f) => ({ type: f.getAttribute('type'), color: f.getAttribute('color'), g: Number(f.getAttribute('used_g') || 0) }));
      plates.push({ index: meta('index'), seconds: Number(meta('prediction') || 0), grams: Number(meta('weight') || 0) || fil.reduce((s, f) => s + f.g, 0), objects: objs, filament: fil, supports: meta('support_used') === 'true' });
    }
  }
  if (!plates.length) {   // fall back to the G-code inside
    for (const k of Object.keys(z).filter((k) => /plate_\d+\.gcode$/.test(k))) plates.push({ ...fromGcodeHeader(await z[k]()), index: k.match(/plate_(\d+)/)[1] });
  }
  if (!plates.length || !plates.some((p) => p.grams || p.seconds)) throw new Error('No slice results in this file. Slice the plate in Bambu Studio first, then export the plate sliced file (.gcode.3mf).');
  return plates;
}
let bambuPlates = [];
function libGuess(objs) {   // which Library design these objects belong to
  if (!LIB || !objs.length) return null;
  const want = objs.map((o) => o.toLowerCase().replace(/\.(stl|obj|3mf|step)$/g, ''));
  let best = null, bestN = 0;
  for (const d of LIB.designs) { const n = d.parts.filter((p) => want.includes(p.name.toLowerCase()) || want.includes(p.file.toLowerCase().replace(/\.(stl|obj)(\.stl)?$/g, ''))).length; if (n > bestN) { best = d; bestN = n; } }
  return best;
}
$('bambuFile').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  $('bambuOut').innerHTML = '<div class="t">Reading Bambu\'s numbers…</div>';
  try {
    bambuPlates = await readBambu(f);
    $('bambuOut').innerHTML = bambuPlates.map((p, i) => {
      const d = libGuess(p.objects), h = (p.seconds || 0) / 3600;
      return `<div class="row2" style="flex-wrap:wrap"><span><b>Plate ${esc(p.index || i + 1)}: ${p.grams ? `${p.grams.toFixed(2)} g` : '? g'} · ${p.seconds ? hm(h) : '?'}</b>
        <div class="t">${p.objects.length ? esc(p.objects.join(', ')) : esc(f.name)}${p.filament?.length ? ` · ${esc(p.filament.map((x) => `${x.type || ''} ${x.g ? x.g.toFixed(1) + ' g' : ''}`).join(', '))}` : ''}${p.grams && p.seconds ? ` · ${money(printCost(p.grams, h, p.filament?.[0]?.type || 'PLA').total)} to print` : ''}</div>
        ${d ? `<div class="t">Looks like Library › ${esc(d.name)}</div>` : ''}</span>
        <span class="acts"><button data-bsave="${i}">Save as model</button>${d ? `<button class="ghost" data-bmatch="${i}" data-did="${d.id}">Match ${esc(d.name)}</button>` : ''}</span></div>`;
    }).join('') + '<div class="t">Grams include supports if the plate has them. Time is Bambu\'s total (prep + timelapse included).</div>';
  } catch (err) { $('bambuOut').innerHTML = `<div class="t" style="color:var(--cyan)">${esc(err.message)}</div>`; }
});
$('bambuOut').addEventListener('click', async (e) => {
  const s = e.target.closest('[data-bsave]'), m = e.target.closest('[data-bmatch]'); if (!s && !m) return;
  const p = bambuPlates[+(s || m).dataset[s ? 'bsave' : 'bmatch']], h = (p.seconds || 0) / 3600, mat = p.filament?.[0]?.type || 'PLA';
  if (s) {
    const name = prompt('Name for this model', (p.objects[0] || 'Model').replace(/\.(stl|obj|3mf)$/i, '')); if (!name) return;
    await addItem('models', { name, grams: +p.grams.toFixed(2), hours: +h.toFixed(3), costEach: +printCost(p.grams, h, mat).total.toFixed(2), material: mat, timeBy: 'bambu', gramsBy: 'bambu', perPlate: 1, file: p.objects.join(' + '), supports: p.supports ? 'yes' : 'none' });
    s.textContent = 'Saved ✓'; await loadModels(); renderQuoteModels(); return;
  }
  const d = LIB.designs.find((x) => x.id === m.dataset.did);
  const want = p.objects.map((o) => o.toLowerCase().replace(/\.(stl|obj|3mf|step)$/g, ''));
  const parts = d.parts.filter((q) => want.includes(q.name.toLowerCase()) || want.includes(q.file.toLowerCase().replace(/\.(stl|obj)(\.stl)?$/g, '')));
  const use = parts.length ? parts : d.parts.slice(0, 1);
  const lay = use.map((q) => q.layers || Math.round(q.size[2] / 0.2));
  const rawG = use.reduce((t, q) => t + (p.supports ? q.slim.g : q.est['20'].g), 0);
  const rawH = Math.max(0.05, use.reduce((t, q) => t + (p.supports ? q.slim.min : q.est['20'].min), 0) / 60 - ((use.length - 1) * A1.prepMin) / 60 - ((lay.reduce((t, x) => t + x, 0) - Math.max(...lay)) * A1.lapseS) / 3600);
  await saveSettings({ bizLibMatch: { ...(settings.bizLibMatch || {}), [d.id]: { g: +p.grams.toFixed(2), h, rawG, rawH, at: today(), from: 'bambu file' } } });
  m.textContent = 'Matched ✓';
});

// ── My STL library: every design from the SPS STL folder, pre-sliced for the Bambu A1 ──
// Numbers per part at 10-40% infill (+ tree slim supports at 20%), from the same slicer as "Add a model".
let LIB = null, libGroup = 'All';
const INF = ['10', '15', '20', '25', '40'];
async function loadLibrary() {
  try {
    const token = await plannerToken(); if (!token) return;
    const r = await fetch(`${API}/shadow/library`, { headers: { Authorization: `Bearer ${token}` } });
    LIB = r.ok ? await r.json() : { designs: [] };
  } catch { LIB = { designs: [] }; }
  const groups = ['All', ...new Set(LIB.designs.map((d) => d.group))];
  $('libGroups').innerHTML = groups.map((g) => `<button class="${g === libGroup ? 'on' : ''}" data-lg="${esc(g)}">${esc(g)}</button>`).join('');
  $('libInfo').textContent = LIB.designs.length ? `${LIB.designs.length} designs · ${LIB.designs.reduce((n, d) => n + d.parts.length, 0)} parts from your ${LIB.source || 'STL folder'}. ${LIB.settings || ''}` : 'Library not loaded yet.';
  renderLibrary();
}
function partNums(p, inf, sup) { const e = sup ? { g: p.slim.g * (p.est[inf].g / p.est['20'].g || 1), min: p.slim.min + (p.est[inf].min - p.est['20'].min) } : p.est[inf]; return { g: e.g, h: e.min / 60 }; }
function renderLibrary() {
  if (!LIB) return;
  const q = $('libQ').value.trim().toLowerCase(), words = q.split(/\s+/).filter(Boolean);
  const list = LIB.designs.filter((d) => (libGroup === 'All' || d.group === libGroup) && words.every((w) => `${d.name} ${d.group} ${d.parts.map((p) => p.name).join(' ')}`.toLowerCase().includes(w)));
  $('libList').innerHTML = list.slice(0, 40).map((d) => {
    const p0 = d.parts[0], dp = defaultPick(d.parts), use = d.parts.filter((_, i) => dp[i]);
    let g20 = use.reduce((s, p) => s + p.est['20'].g, 0), m20 = use.reduce((s, p) => s + p.est['20'].min, 0) - (use.length - 1) * A1.prepMin;
    const mt = (settings.bizLibMatch || {})[d.id], lr = libRatio();
    if (mt?.rawG && mt?.rawH) { g20 *= mt.g / mt.rawG; m20 *= mt.h / mt.rawH; } else if (lr) { g20 *= lr.g; m20 *= lr.h; }
    return `<div class="lib" data-lid="${d.id}"><div class="hd"><img src="${p0.thumb}" alt="" loading="lazy"><span><b>${esc(d.name)}</b><small>${esc(d.group)} · ${d.parts.length} part${d.parts.length > 1 ? 's' : ''} · ~${g20.toFixed(0)} g · ${hm(m20 / 60)} · ${money(printCost(g20, m20 / 60, 'PLA').total)} at 20%${mt?.from === 'bambu slicer' ? ' · 🎯 Bambu' : mt ? ' · ✓ matched' : ''}</small></span></div>
      <div class="body" hidden></div></div>`;
  }).join('') + (list.length > 40 ? `<div class="t">${list.length - 40} more. Search to narrow it down.</div>` : '') || '<div class="t">Nothing matches. New designs show up after the next library scan.</div>';
}
// Folders often hold several versions of the same piece (Ver 2, Ver 4, Left/Right...).
// Start with one top + one bottom when the names say so, otherwise just the first file; tick more yourself.
function defaultPick(parts) {
  const top = parts.findIndex((p) => /\b(top|lid|cap|hat)\b/i.test(p.name)), bot = parts.findIndex((p) => /\b(bottom|base|body|cup|jar|container|pot|can)\b/i.test(p.name));
  const pick = parts.map(() => false);
  if (top >= 0) pick[top] = true; if (bot >= 0 && bot !== top) pick[bot] = true;
  if (!pick.some(Boolean)) pick[0] = true;
  return pick;
}
function libBody(d, box) {
  const st = box._st || (box._st = { inf: '20', sup: false, mat: 'PLA', pick: defaultPick(d.parts) });
  const sel = d.parts.filter((_, i) => st.pick[i]), k = (FILAMENTS[st.mat]?.density || 1.24) / 1.24;   // library numbers are PLA; other filaments weigh more or less
  const tot = sel.reduce((a2, p) => { const n = partNums(p, st.inf, st.sup); return { g: a2.g + n.g * k, h: a2.h + n.h }; }, { g: 0, h: 0 });
  if (sel.length > 1) {   // parts on one plate share one warm-up, and the timelapse photo is taken once per layer, not per part
    const lay = sel.map((p) => p.layers || Math.round(p.size[2] / 0.2)), tall = Math.max(...lay);
    tot.h = Math.max(0.05, tot.h - ((sel.length - 1) * A1.prepMin) / 60 - ((lay.reduce((s, x) => s + x, 0) - tall) * A1.lapseS) / 3600);
  }
  const mt = (settings.bizLibMatch || {})[d.id], raw = { ...tot }, lr = libRatio();
  if (mt && mt.rawG && mt.rawH) { tot.g *= mt.g / mt.rawG; tot.h *= mt.h / mt.rawH; }   // you matched this design to Bambu once
  else if (lr) { tot.g *= lr.g; tot.h *= lr.h; }   // not matched yet: learn from every design you have matched
  const c = printCost(tot.g, tot.h, st.mat), plate = Math.min(...sel.map((p) => p.perPlate || 1));
  const threads = d.parts.flatMap((p) => (p.threads || []).map((t) => `${p.name}: ${t.side} thread Ø${t.majorD}/${t.minorD} mm`));
  box.querySelector('.body').innerHTML = `
    <div class="parts">${d.parts.map((p, i) => { const n = partNums(p, st.inf, st.sup); return `<div class="part ${st.pick[i] ? '' : 'off'}"><img src="${p.thumb}" alt="" loading="lazy"><label><input type="checkbox" data-pick="${i}" ${st.pick[i] ? 'checked' : ''}><span><b>${esc(p.name)}</b><br>${(n.g * k).toFixed(1)} g · ${hm(n.h)}<br>${p.size.map((x) => Math.round(x)).join('×')} mm</span></label></div>`; }).join('')}</div>
    ${d.parts.length > 2 ? '<div class="t" style="margin:6px 0">Tick the files you actually print together (some are alternate versions).</div>' : ''}
    <div class="opts">Infill <select data-opt="inf">${INF.map((x) => `<option ${x === st.inf ? 'selected' : ''}>${x}</option>`).join('')}</select>%
      <select data-opt="mat">${Object.keys(FILAMENTS).map((m) => `<option ${m === st.mat ? 'selected' : ''}>${m}</option>`).join('')}</select>
      <label style="display:flex;gap:6px;align-items:center;text-transform:none"><input type="checkbox" data-opt="sup" ${st.sup ? 'checked' : ''}> tree slim supports</label></div>
    <div class="tot">${sel.length ? `${tot.g.toFixed(1)} g · ${hm(tot.h)} · ${money(c.mat)} filament` : 'Pick at least one part'}</div>
    ${sel.length ? `<div class="t">Printer time separately: ${money(c.mach)} (${hm(tot.h)} at ${money(c.rate)}/hr) · a plate fits ~${plate} sets</div>` : ''}
    ${threads.length ? `<div class="t">${threads.map(esc).join('<br>')}</div>` : ''}
    <div class="t" style="margin-top:6px">${mt ? `✓ ${mt.from === 'bambu slicer' ? 'Sliced in Bambu Studio' : 'Matched to Bambu'} on ${esc(mt.at || '')} (${mt.g} g · ${hm(mt.h)} for that set).` : (lr ? `≈ Adjusted using your ${lr.n} Bambu-matched design${lr.n > 1 ? 's' : ''} (Studio's raw guess ×${lr.g.toFixed(2)} grams). Tap 🎯 for this design's exact numbers.` : 'Off from Bambu? Tap 🎯 for exact numbers, or slice there and enter its total:')}</div>
    <div class="opts"><input data-mg placeholder="Bambu grams" inputmode="decimal" style="width:110px"><input data-mt placeholder="time e.g. 1h16m" style="width:130px"><button class="ghost" data-lmatch="1">${mt ? 'Re-match' : 'Match'}</button>${mt ? '<button class="ghost" data-lunmatch="1">Clear</button>' : ''}</div>
    <div class="opts"><button data-lbambu="1">🎯 Bambu exact numbers</button><input type="file" data-lfile multiple accept=".stl,.3mf,.obj" hidden><span class="t" data-lbst>Pick this design's STL files and Bambu Studio slices them for real.</span></div>
    <div class="btns" style="margin-top:6px"><button class="primary" data-lquote="1">Quote this</button><button data-lsave="1">Save to my models</button><button data-lpath="1">Copy file location</button></div>
    <div class="path">${d.parts.filter((_, i) => st.pick[i]).map((p) => esc(p.path)).join('<br>')}</div>`;
  box._tot = { ...tot, raw, sel, st };
}
// Whole library at once: pick the SPS STL folder on the Mac; each design's usual parts get sliced in Bambu Studio
let libRun = null;
$('libAllBambu').onclick = () => { if (libRun) { libRun.stop = true; $('libAllBambu').textContent = 'Stopping…'; return; } $('libDir').click(); };
$('libDir').onchange = async (e) => {
  const all = [...e.target.files].filter((f) => /\.(stl|obj|3mf)$/i.test(f.name)); e.target.value = '';
  if (!all.length || !LIB) return;
  const key = (s) => s.toLowerCase().replace(/^.*?sps stl\//, '');
  const byPath = new Map(all.map((f) => [key(f.webkitRelativePath || f.name), f]));
  const done = settings.bizLibMatch || {};
  const todo = LIB.designs.filter((d) => !(done[d.id]?.from === 'bambu slicer'));
  libRun = { stop: false }; $('libAllBambu').textContent = '■ Stop';
  let ok = 0, miss = 0, fail = 0;
  for (let i = 0; i < todo.length && !libRun.stop; i++) {
    const d = todo[i], st = { inf: '20', sup: false, mat: 'PLA', pick: defaultPick(d.parts) };
    const files = d.parts.filter((_, k) => st.pick[k]).map((p) => byPath.get(key(p.path))).filter(Boolean);
    if (!files.length) { miss++; continue; }
    try { await bambuLib(d, files, st, (t) => { $('libAllSt').textContent = `${i + 1}/${todo.length} · ${d.name}: ${t}`; }); ok++; }
    catch (err) { fail++; if (/not set up|unreachable|slicer/i.test(err.message) && fail > 2) { $('libAllSt').textContent = `Stopped: ${err.message}`; break; } }
  }
  $('libAllSt').textContent = `Done: ${ok} designs sliced in Bambu Studio${miss ? `, ${miss} not found in that folder` : ''}${fail ? `, ${fail} failed` : ''}. You can run it again to pick up the rest.`;
  libRun = null; $('libAllBambu').textContent = '🎯 Check my whole library with Bambu (on the Mac)'; renderLibrary();
};
$('libQ').addEventListener('input', () => { clearTimeout(renderLibrary.t); renderLibrary.t = setTimeout(renderLibrary, 150); });
$('libGroups').addEventListener('click', (e) => { const b = e.target.closest('[data-lg]'); if (!b) return; libGroup = b.dataset.lg; $('libGroups').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); renderLibrary(); });
$('libList').addEventListener('click', async (e) => {
  const box = e.target.closest('.lib'); if (!box) return;
  const d = LIB.designs.find((x) => x.id === box.dataset.lid);
  if (e.target.closest('.hd')) { const b = box.querySelector('.body'); b.hidden = !b.hidden; if (!b.hidden) libBody(d, box); return; }
  const t = box._tot;
  if (e.target.closest('[data-lquote]')) {
    show('quote'); $('qmodel').value = ''; $('qgrams').value = t.g.toFixed(1); $('qhrs').value = t.h.toFixed(2); $('qmat').value = t.st.mat; syncPrice(); calc();
    note(`${d.name}: ${t.g.toFixed(1)} g, ${hm(t.h)} per set. Set the quantity.`);
  }
  if (e.target.closest('[data-lsave]')) {
    const fit = Math.min(...t.sel.map((p) => p.perPlate || 1));
    await addItem('models', { name: d.name, grams: +t.g.toFixed(1), hours: +t.h.toFixed(2), costEach: +printCost(t.g, t.h, t.st.mat).total.toFixed(2), perPlate: fit, material: t.st.mat, infill: +t.st.inf, supports: t.st.sup ? 'slim' : 'none', walls: 2, layer: 0.2, size: t.sel[0].size, timeBy: 'library', file: t.sel.map((p) => p.file).join(' + '), fromLibrary: d.id });
    note(`Saved ${d.name} to your models.`); await loadModels(); renderQuoteModels();
  }
  if (e.target.closest('[data-lmatch]')) {
    const g = num(box.querySelector('[data-mg]').value), h = parseTime(box.querySelector('[data-mt]').value) / 60;
    if (!g || !h) { (g ? box.querySelector('[data-mt]') : box.querySelector('[data-mg]')).focus(); note('Enter both Bambu grams and time (e.g. 1h2m).'); return; }
    await saveSettings({ bizLibMatch: { ...(settings.bizLibMatch || {}), [d.id]: { g, h, rawG: t.raw.g, rawH: t.raw.h, at: today(), sup: t.st.sup, inf: t.st.inf } } });
    libBody(d, box);
    const ok = box.querySelector('.tot'); if (ok) ok.insertAdjacentHTML('afterend', `<div class="t" style="color:var(--cyan)">✓ Matched: ${g} g · ${hm(h)} saved for ${esc(d.name)}. Other designs now adjust from it too.</div>`);
    return;
  }
  if (e.target.closest('[data-lunmatch]')) { const m = { ...(settings.bizLibMatch || {}) }; delete m[d.id]; await saveSettings({ bizLibMatch: m }); libBody(d, box); return; }
  if (e.target.closest('[data-lbambu]')) { box.querySelector('[data-lfile]').click(); return; }
  if (e.target.closest('[data-lpath]')) copyText(t.sel.map((p) => p.path).join('\n'), 'File location copied (Downloads › SPS STL on your Mac).');
});
// Real Bambu Studio numbers for a library design: upload its STLs, slice on the server, remember the result
async function bambuLib(d, files, st, say) {
  // tick the parts whose files were picked, so the numbers line up
  const names = files.map((f) => f.name.toLowerCase());
  const hit = d.parts.map((p) => names.includes(p.file.toLowerCase()));
  if (hit.some(Boolean)) st.pick = hit;
  const sel = d.parts.filter((_, i) => st.pick[i]);
  const raw = sel.reduce((a2, p) => { const n = partNums(p, st.inf, st.sup); return { g: a2.g + n.g, h: a2.h + n.h }; }, { g: 0, h: 0 });
  if (sel.length > 1) { const lay = sel.map((p) => p.layers || Math.round(p.size[2] / 0.2)); raw.h = Math.max(0.05, raw.h - ((sel.length - 1) * A1.prepMin) / 60 - ((lay.reduce((s, x) => s + x, 0) - Math.max(...lay)) * A1.lapseS) / 3600); }
  const paths = [];
  try {
    for (let i = 0; i < files.length; i++) { say(`Uploading ${i + 1}/${files.length}…`); paths.push(await putFile(`slice/lib-${Math.random().toString(36).slice(2, 7)}-${safeName(files[i].name)}`, files[i])); }
    say('Bambu Studio is slicing… (10-90 s)');
    const j = await studioCall('/shadow/slice', { paths, opts: { infill: +st.inf, walls: 2, layer: 0.2, supports: st.sup ? 'slim' : 'none', pattern: 'triangles' } });
    const m = { g: +j.grams.toFixed(2), h: +(j.seconds / 3600).toFixed(3), rawG: raw.g, rawH: raw.h, at: today(), from: 'bambu slicer', inf: st.inf, sup: st.sup };
    settings.bizLibMatch = { ...(settings.bizLibMatch || {}), [d.id]: m };
    await saveSettings({ bizLibMatch: settings.bizLibMatch });
    return m;
  } finally { dropFiles(paths); }
}
$('libList').addEventListener('change', async (e) => {
  const box = e.target.closest('.lib'); if (!box || !box._st) return; const d = LIB.designs.find((x) => x.id === box.dataset.lid);
  if (e.target.matches('[data-lfile]')) {
    const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
    const st = box.querySelector('[data-lbst]'), b = box.querySelector('[data-lbambu]'); b.disabled = true;
    try { const m = await bambuLib(d, files, box._st, (t) => { st.textContent = t; }); libBody(d, box); box.querySelector('[data-lbst]').textContent = `Bambu Studio: ${m.g} g · ${hm(m.h)}. Saved for this design.`; }
    catch (err) { st.textContent = `Didn't work: ${err.message}`; b.disabled = false; }
    return;
  }
  if (e.target.matches('[data-mg], [data-mt]')) return;   // typing Bambu's numbers must not redraw (that wiped them)
  if (e.target.dataset.pick !== undefined) box._st.pick[+e.target.dataset.pick] = e.target.checked;
  if (e.target.dataset.opt === 'inf') box._st.inf = e.target.value;
  if (e.target.dataset.opt === 'mat') box._st.mat = e.target.value;
  if (e.target.dataset.opt === 'sup') box._st.sup = e.target.checked;
  libBody(d, box);
});

// ── Your style: Shadow studies your own jars (STL renders + photos) before pitching ──
// Renders a model to a shaded picture in the browser (z-buffer), so Claude can look at the shape.
function renderView(mesh, yawDeg, pitchDeg, size = 512) {
  const T = mesh.tri, nt = T.length / 9, cy = Math.cos(yawDeg * Math.PI / 180), sy = Math.sin(yawDeg * Math.PI / 180), cp = Math.cos(pitchDeg * Math.PI / 180), sp = Math.sin(pitchDeg * Math.PI / 180);
  let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < T.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], T[i + k]); mx[k] = Math.max(mx[k], T[i + k]); }
  const c = mn.map((v, k) => (v + mx[k]) / 2);
  const P = new Float32Array(T.length);   // projected: sx, sy, depth
  let r = 0;
  for (let i = 0; i < T.length; i += 3) {
    const x = T[i] - c[0], y = T[i + 1] - c[1], z = T[i + 2] - c[2];
    const x1 = x * cy - y * sy, y1 = x * sy + y * cy;            // turn around the vertical axis
    const y2 = y1 * cp - z * sp, z2 = y1 * sp + z * cp;           // tip toward the camera
    P[i] = x1; P[i + 1] = -z2; P[i + 2] = y2; r = Math.max(r, Math.hypot(x1, z2));
  }
  const s = (size * 0.45) / (r || 1), h = size / 2, W = size;
  const zb = new Float32Array(W * W).fill(Infinity), img = new ImageData(W, W), d = img.data;
  for (let i = 0; i < d.length; i += 4) { d[i] = 12; d[i + 1] = 8; d[i + 2] = 9; d[i + 3] = 255; }
  for (let t = 0; t < nt; t++) {
    const o = t * 9;
    const ax = P[o] * s + h, ay = P[o + 1] * s + h, az = P[o + 2], bx = P[o + 3] * s + h, by = P[o + 4] * s + h, bz = P[o + 5], qx = P[o + 6] * s + h, qy = P[o + 7] * s + h, qz = P[o + 8];
    const area = (bx - ax) * (qy - ay) - (by - ay) * (qx - ax); if (!area) continue;
    // shade from the triangle's real normal (light from the upper left, front)
    const ux = P[o + 3] - P[o], uy = P[o + 4] - P[o + 1], uz = P[o + 5] - P[o + 2], vx = P[o + 6] - P[o], vy = P[o + 7] - P[o + 1], vz = P[o + 8] - P[o + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const nl = Math.hypot(nx, ny, nz) || 1; nx /= nl; ny /= nl; nz /= nl;
    const lit = Math.min(1, 0.22 + 0.78 * Math.abs(nx * -0.45 + ny * -0.55 + nz * -0.7));
    const R = 232 * lit, G = 165 * lit, B = 152 * lit;
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx, qx))), x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, qx))), y0 = Math.max(0, Math.floor(Math.min(ay, by, qy))), y1 = Math.min(W - 1, Math.ceil(Math.max(ay, by, qy)));
    for (let py = y0; py <= y1; py++) for (let px = x0; px <= x1; px++) {
      const w0 = ((bx - px) * (qy - py) - (by - py) * (qx - px)) / area, w1 = ((qx - px) * (ay - py) - (qy - py) * (ax - px)) / area, w2 = 1 - w0 - w1;
      if (w0 < -1e-6 || w1 < -1e-6 || w2 < -1e-6) continue;
      const z = w0 * az + w1 * bz + w2 * qz, k = py * W + px; if (z >= zb[k]) continue;
      zb[k] = z; d[k * 4] = R; d[k * 4 + 1] = G; d[k * 4 + 2] = B;
    }
  }
  const cv = document.createElement('canvas'); cv.width = cv.height = W; cv.getContext('2d').putImageData(img, 0, 0);
  return cv.toDataURL('image/jpeg', 0.85);
}
// Finds screw threads on the outside (jar necks) and inside (lids, cups): rings of wall whose radius goes up and
// down around the circle, and how far the thread climbs per turn (the lead). Approximate, but enough to match your spec.
function threadsOf(mesh, step = 0.25) {
  const T = mesh.tri; let mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < T.length; i += 3) for (let k = 0; k < 3; k++) { mn[k] = Math.min(mn[k], T[i + k]); mx[k] = Math.max(mx[k], T[i + k]); }
  const cx = (mn[0] + mx[0]) / 2, cyy = (mn[1] + mx[1]) / 2, n = Math.floor((mx[2] - mn[2]) / step), BINS = 90;
  if (n < 8 || n > 4000) return [];
  const outer = Array.from({ length: n }, () => new Float32Array(BINS)), inner = Array.from({ length: n }, () => new Float32Array(BINS).fill(Infinity));
  for (let o = 0; o < T.length; o += 9) {
    const lo = Math.min(T[o + 2], T[o + 5], T[o + 8]), hi = Math.max(T[o + 2], T[o + 5], T[o + 8]);
    for (let L = Math.max(0, Math.ceil((lo - mn[2]) / step)); L < n && mn[2] + L * step <= hi; L++) {
      const z = mn[2] + L * step;
      for (let e = 0; e < 3; e++) { const a = e * 3, b = ((e + 1) % 3) * 3; const za = T[o + a + 2], zb2 = T[o + b + 2]; if ((za - z) * (zb2 - z) > 0 || za === zb2) continue;
        const f = (z - za) / (zb2 - za), x = T[o + a] + (T[o + b] - T[o + a]) * f - cx, y = T[o + a + 1] + (T[o + b + 1] - T[o + a + 1]) * f - cyy;
        const r = Math.hypot(x, y), k = Math.floor(((Math.atan2(y, x) + Math.PI) / (2 * Math.PI)) * BINS) % BINS;
        if (r > outer[L][k]) outer[L][k] = r; if (r > 2 && r < inner[L][k]) inner[L][k] = r; }
    }
  }
  const scan = (bins, side) => {
    const rows = bins.map((b, L) => { let full = 0, hi = 0, lo = Infinity, at = 0;
      for (let k = 0; k < BINS; k++) { const r = b[k]; if (!(r > 0) || r === Infinity) continue; full++;
        const tip = side === 'outside' ? r > hi : r < lo;   // the thread's tip points out on a neck, in on a lid
        if (r > hi) hi = r; if (r < lo) lo = r; if (tip) at = k; }
      return { z: L * step, ok: full > BINS * 0.8 && hi - lo > 0.45 && hi - lo < 3.5, hi, lo, at }; });
    const zones = []; let cur = null;
    for (const r of rows) { if (r.ok) { if (!cur) zones.push(cur = []); cur.push(r); } else cur = null; }
    return zones.filter((zn) => zn.length * step >= 4).map((zn) => {
      const hiZ = Math.max(...zn.map((r) => r.hi)), loZ = Math.min(...zn.map((r) => r.lo)); if (hiZ - loZ > 3.5 || loZ < hiZ * 0.8) return null;   // a real thread is shallow and round
      const hi = Math.max(...zn.map((r) => r.hi)), lo = Math.min(...zn.map((r) => r.lo));
      const turns = []; for (let i = 1; i < zn.length; i++) { let dk = zn[i].at - zn[i - 1].at; if (dk > BINS / 2) dk -= BINS; if (dk < -BINS / 2) dk += BINS; if (Math.abs(dk) <= 6) turns.push(dk); }
      turns.sort((x, y) => x - y); const med = turns[Math.floor(turns.length / 2)] || 0, lead = med ? Math.abs((BINS / med) * step) : null;
      return { side, from: +zn[0].z.toFixed(1), to: +zn.at(-1).z.toFixed(1), majorD: +(hi * 2).toFixed(1), minorD: +(lo * 2).toFixed(1), depth: +(hi - lo).toFixed(2), lead: lead && lead < 15 ? +lead.toFixed(1) : null };
    }).filter(Boolean);
  };
  return [...scan(outer, 'outside'), ...scan(inner, 'inside')];
}
let styleRefs = [];
async function loadStyle() {
  styleRefs = (await items('style_refs')).filter((r) => !r.hidden);
  const showAll = $('styleRefs').dataset.all === '1', shown = showAll ? styleRefs : styleRefs.slice(0, 8);
  $('styleRefs').innerHTML = shown.map((r) => `<div class="ref"><img src="${r.thumb || ''}" alt=""><span title="${esc(r.group || '')}">${r.kind === 'model' ? '🧊' : '🖼'} ${esc(r.name)}</span><button data-sdel="${r.id}">✕</button></div>`).join('') + (styleRefs.length > 8 ? `<button class="ghost" id="styleMore" style="grid-column:1/-1">${showAll ? 'Show less' : `Show all ${styleRefs.length}`}</button>` : '');
  const st = settings.bizStyle;
  $('styleOut').innerHTML = st?.profile ? `<div class="h3" style="margin-top:12px">What Shadow thinks your style is</div><textarea id="styleText" rows="9" style="width:100%">${esc(st.profile)}</textarea>
    <div class="t">Fix anything he got wrong, then save. ${st.at ? `Learned ${new Date(st.at).toLocaleDateString()} from ${st.refs} pieces.` : ''}</div><button id="styleSave" style="margin-top:6px">Save my edits</button>` : '';
  // pieces from his SPS STL folder (rendered on his Mac) are added by the server on the first "Learn my style"
  $('learnStyle').textContent = styleRefs.some((r) => r.bundled) ? `Learn my style (${styleRefs.length} pieces)` : `Learn my style (your SPS STL library${styleRefs.length ? ` + ${styleRefs.length} uploads` : ''})`;
  $('learnStyle').disabled = false;
}
async function addStyleFiles(files, kind) {
  let done = 0;
  for (const f of files) {
    $('styleProg').textContent = `Adding ${++done}/${files.length}: ${f.name}…`;
    try {
      const id = Math.random().toString(36).slice(2, 8), name = f.name.replace(/\.(stl|obj|png|jpe?g|heic|webp)$/i, '');
      const data = { kind, name, file: f.name, at: today() };
      if (kind === 'model') {
        const m = parseMesh(await f.arrayBuffer(), f.name); await new Promise((r) => setTimeout(r, 30));
        const views = [renderView(m, -30, 20), renderView(m, 0, 0), renderView(m, 0, 80)];   // 3/4, front, from above
        data.views = []; for (let i = 0; i < views.length; i++) data.views.push(await putFile(`style/${id}-v${i}.jpg`, await dataUrlBlob(views[i])));
        data.thumb = await shrink(await dataUrlBlob(views[0]), 220, 0.7);
        data.size = m.size.map((d2) => +d2.toFixed(1)); data.volumeCm3 = +(m.volume / 1000).toFixed(1);
        data.threads = threadsOf(m);
        data.filePath = await putFile(`style/${id}-${safeName(f.name)}`, f).catch(() => null);
      } else {
        data.views = [await putFile(`style/${id}.jpg`, await dataUrlBlob(await shrink(f, 1400, 0.85)))];
        data.thumb = await shrink(f, 220, 0.7);
      }
      await addItem('style_refs', data);
    } catch (err) { note(`${f.name}: ${err.message}`); }
  }
  $('styleProg').textContent = ''; loadStyle();
}
$('styleModels').addEventListener('change', (e) => { const fs = [...e.target.files]; e.target.value = ''; addStyleFiles(fs, 'model'); });
$('stylePhotos').addEventListener('change', (e) => { const fs = [...e.target.files]; e.target.value = ''; addStyleFiles(fs, 'photo'); });
$('styleRefs').addEventListener('click', async (e) => {
  if (e.target.id === 'styleMore') { $('styleRefs').dataset.all = $('styleRefs').dataset.all === '1' ? '' : '1'; loadStyle(); return; }
  const b = e.target.closest('[data-sdel]'); if (!b) return; if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = '?'; return; }
  const r = styleRefs.find((x) => x.id === b.dataset.sdel);
  // Pieces from your STL folder are hidden, not deleted, so they don't come back on the next "Learn my style".
  // The Library tab is separate and never changes.
  if (r?.bundled) await patchItem(r.id, { hidden: true }); else await delItem(b.dataset.sdel);
  loadStyle();
});
$('styleOut').addEventListener('click', async (e) => {
  const b = e.target.closest('#styleSave'); if (!b) return;
  b.disabled = true; b.textContent = 'Saving…';
  try { await saveSettings({ bizStyle: { ...(settings.bizStyle || {}), profile: $('styleText').value.trim(), edited: true } }); b.textContent = 'Saved ✓ New ideas will follow it'; }
  catch (err) { b.textContent = `Didn't save: ${err.message}. Tap to retry`; }
  finally { b.disabled = false; setTimeout(() => { if (b.isConnected) b.textContent = 'Save my edits'; }, 4000); }
});
async function studioCall(path, body) {
  const token = await plannerToken(); if (!token) throw new Error('Sign in first');
  const r = await fetch(`${API}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body || {}) });
  const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `server ${r.status}`); return j;
}
$('learnStyle').onclick = async () => {
  const b = $('learnStyle'); b.disabled = true; b.textContent = 'Shadow is studying your work… (about 40 s)';
  try { const j = await studioCall('/shadow/style-learn'); settings.bizStyle = j.style; note('Got it. Check what he learned below.'); }
  catch (err) { note(`Style: ${err.message}`); }
  finally { loadStyle(); }
};
// ── Flavor names for Mylar drops ──
let fnNames = [], fnKept = [], fnVotes = [];
async function loadFlavors() { [fnKept, fnVotes] = await Promise.all([items('flavor_names'), items('flavor_votes')]); if (settings.bizFlavorExamples?.length && !$('fnEx').value) $('fnEx').value = settings.bizFlavorExamples.join('\n'); renderFlavors(); }
function renderFlavors() {
  const kept = new Set(fnKept.map((k) => k.name.toLowerCase()));
  const vote = (n) => fnVotes.find((v) => v.name.toLowerCase() === n.toLowerCase())?.vote;
  $('fnList').innerHTML = fnNames.map((n, i) => `<div class="fn"><span><b>${esc(n.name)}</b><small>${esc([n.combo, n.note].filter(Boolean).join(' · '))}</small></span><span style="display:flex;gap:6px"><button class="${vote(n.name) === 'up' ? 'on' : ''}" data-fvote="${i}" data-v="up" title="More like this">👍</button><button class="${vote(n.name) === 'down' ? 'on' : ''}" data-fvote="${i}" data-v="down" title="Less like this">👎</button><button data-fimg="${esc(n.name)}" title="Make art for this name">🎨</button><button data-fcopy="${i}">⧉</button><button class="${kept.has(n.name.toLowerCase()) ? 'on' : ''}" data-fkeep="${i}">${kept.has(n.name.toLowerCase()) ? '★' : '☆'}</button></span></div>`).join('');
  $('fnListTools').innerHTML = fnNames.length ? `<button class="ghost" id="fnKeepUp">☆ Keep all 👍 (${fnNames.filter((n) => vote(n.name) === 'up').length})</button><button class="ghost" id="fnClear">🧹 Clear this list</button>` : '';
  renderNameLib();
}
// ── Name library: kept + your own names, by category (the generator studies it) ──
let nlCat = 'New';   // New = your 12 newest names (default); All = the whole library
const catOf = (k) => k.category || String(k.combo || '').split('+').slice(1).join('+').trim() || 'Uncategorized';
function renderNameLib() {
  const cats = [...new Set(fnKept.map(catOf))].sort();
  if (!['New', 'All'].includes(nlCat) && !cats.includes(nlCat)) nlCat = 'New';
  const count = (c) => (c === 'New' ? Math.min(12, fnKept.length) : c === 'All' ? fnKept.length : fnKept.filter((k) => catOf(k) === c).length);
  $('nlCats').innerHTML = ['New', 'All', ...cats].map((c) => `<button class="${c === nlCat ? 'on' : ''}" data-nlc="${esc(c)}">${esc(c)} ${count(c)}</button>`).join('');
  $('nlCatList').innerHTML = cats.map((c) => `<option value="${esc(c)}">`).join('');
  const q = $('nlQ').value.trim().toLowerCase();
  const all = fnKept.filter((k) => (nlCat === 'All' || nlCat === 'New' || catOf(k) === nlCat) && (!q || `${k.name} ${catOf(k)} ${k.note || ''}`.toLowerCase().includes(q)));
  const list = nlCat === 'New' && !q ? all.slice(0, 12) : all;   // newest first; search looks through everything
  $('fnSaved').innerHTML = list.length ? list.map((k) => `<div class="fn"><span><b>${esc(k.name)}</b><small>${esc(catOf(k))}${k.source === 'mine' ? ' · yours' : ''}${k.note ? ` · ${esc(k.note)}` : ''}</small></span><span style="display:flex;gap:6px"><button data-fimg="${esc(k.name)}" title="Make art for this name">🎨</button><button data-fcopyk="${k.id}">⧉</button><button data-fcat="${k.id}" title="Change category">🏷</button><button data-funkeep="${k.id}">✕</button></span></div>`).join('')
    + (nlCat === "New" && !q && all.length > 12 ? `<div class="t" style="margin-top:6px">Your 12 newest of ${all.length}. Tap All or a category for the rest.</div>` : '')
    + `<button id="fnCopyAll" style="margin-top:8px">Copy ${list.length} name${list.length === 1 ? '' : 's'}</button>` : '<div class="t">No names here yet.</div>';
}
$('nlQ').addEventListener('input', renderNameLib);
$('nlCats').addEventListener('click', (e) => { const b = e.target.closest('[data-nlc]'); if (!b) return; nlCat = b.dataset.nlc; renderNameLib(); });
$('nlAdd').onclick = async () => {
  const names = $('nlNew').value.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean), cat = $('nlCat').value.trim() || 'Uncategorized';
  if (!names.length) return;
  const have = new Set(fnKept.map((k) => k.name.toLowerCase())), add = names.filter((n) => !have.has(n.toLowerCase()));
  for (const n of add) await addItem('flavor_names', { name: n, category: cat, source: 'mine', at: today() });
  $('nlNew').value = ''; fnKept = await items('flavor_names'); nlCat = 'New'; renderNameLib();
  $('nlAdd').textContent = `Added ${add.length}${names.length > add.length ? ` (${names.length - add.length} already there)` : ''} ✓`; setTimeout(() => { $('nlAdd').textContent = 'Add to library'; }, 3000);
};
// Your own names teach him your taste (saved in settings, sent with every batch)
const fnExamples = () => $('fnEx').value.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean).slice(0, 60);
$('fnExSave').onclick = async () => { const b = $('fnExSave'); try { await saveSettings({ bizFlavorExamples: fnExamples() }); b.textContent = `Saved ✓ (${fnExamples().length})`; } catch (err) { b.textContent = `Didn't save: ${err.message}`; } setTimeout(() => { b.textContent = 'Save my examples'; }, 3500); };
$('fnGo').onclick = async () => {
  const b = $('fnGo'), st = $('fnStatus'); b.disabled = true; b.textContent = 'Cooking up names…'; st.textContent = 'Shadow is mashing them up (about 10-20 s)…';
  const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 70000);
  try {
    const token = await plannerToken(); if (!token) throw new Error('Sign in first (top of the page)');
    const r = await fetch(`${API}/shadow/flavor-names`, { method: 'POST', signal: ctl.signal, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ a: $('fnA').value.trim() || 'strain names', b: $('fnB').value.trim() || "90's TV shows", n: Number($('fnN').value), extra: $('fnX').value.trim(), examples: fnExamples() }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `server said ${r.status}`);
    fnNames = j.names || []; renderFlavors();
    st.textContent = fnNames.length ? `${fnNames.length} names. Tap ☆ on the ones you'd use.` : `He came back empty${j.said ? `. He said: "${j.said.slice(0, 200)}"` : ''}. Try again or change the mix.`;
    if (fnNames.length) $('fnList').scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (err) { st.textContent = `Couldn't get names: ${err.name === 'AbortError' ? 'took too long, try again' : err.message}`; }
  finally { clearTimeout(timer); b.disabled = false; b.textContent = 'Give me names'; }
};
const copyText = (t, msg = 'Copied.') => (navigator.clipboard?.writeText(t) || Promise.reject()).then(() => note(msg)).catch(() => note(t));
$('tab-names').addEventListener('click', async (e) => {
  const t = e.target.closest('button'); if (!t || t.closest('#nlCats')) return;
  if (t.dataset.fvote) {   // 👍/👎 teach him your taste; ☆ is just for names you want to keep
    const n = fnNames[+t.dataset.fvote], have = fnVotes.find((v) => v.name.toLowerCase() === n.name.toLowerCase());
    if (have) await delItem(have.id);
    if (!have || have.vote !== t.dataset.v) await addItem('flavor_votes', { name: n.name, vote: t.dataset.v, combo: n.combo || '', at: today() });
    fnVotes = await items('flavor_votes'); renderFlavors(); return;
  }
  if (t.dataset.fcopy) copyText(fnNames[+t.dataset.fcopy].name);
  if (t.dataset.fcopyk) copyText(fnKept.find((k) => k.id === t.dataset.fcopyk)?.name || '');
  if (t.id === 'fnCopyAll') copyText([...$('fnSaved').querySelectorAll('.fn b')].map((b) => b.textContent).join('\n'), 'Names copied.');
  if (t.id === 'fnClear') { if (!t.dataset.sure) { t.dataset.sure = '1'; t.textContent = 'Tap again to clear'; return; } fnNames = []; renderFlavors(); $('fnStatus').textContent = 'Cleared. Your 👍/👎 and kept names are saved.'; return; }
  if (t.id === 'fnKeepUp') {
    const have = new Set(fnKept.map((k) => k.name.toLowerCase())), ups = fnNames.filter((n) => fnVotes.some((v) => v.vote === 'up' && v.name.toLowerCase() === n.name.toLowerCase()) && !have.has(n.name.toLowerCase()));
    for (const n of ups) await addItem('flavor_names', { name: n.name, combo: n.combo || '', category: $('fnB').value.trim() || "90's TV shows", note: n.note || '', source: 'kept', at: today() });
    fnKept = await items('flavor_names'); renderFlavors(); return;
  }
  if (t.dataset.fcat) {
    const k = fnKept.find((x) => x.id === t.dataset.fcat), c = prompt('Category for this name', catOf(k));
    if (c && c.trim()) { await patchItem(k.id, { category: c.trim() }); fnKept = await items('flavor_names'); renderNameLib(); } return;
  }
  if (t.dataset.fkeep) {
    const n = fnNames[+t.dataset.fkeep], have = fnKept.find((k) => k.name.toLowerCase() === n.name.toLowerCase());
    if (have) await delItem(have.id); else await addItem('flavor_names', { name: n.name, combo: n.combo || '', category: $('fnB').value.trim() || "90's TV shows", note: n.note || '', source: 'kept', at: today() });
    loadFlavors();
  }
  if (t.dataset.funkeep) { await delItem(t.dataset.funkeep); loadFlavors(); }
});

// ── Start ──
async function loadAll() {
  try {
    await getSettings();
    const d = settings.bizQuoteDefaults || {};
    if (d.waste) $('qwaste').value = d.waste; if (d.rate) $('qrate').value = d.rate; if (d.markup) $('qmark').value = d.markup; $('qmachOn').checked = Boolean(d.machOn);
    [materials, orders] = await Promise.all([items('materials'), items('orders')]);
    await loadModels(); renderQuoteModels(); syncPrice(); calc(); renderSupplies(); renderProofOrders();
    loadQuotes(); loadProofs(); loadIdeas(); loadStyle(); loadFlavors().then(renderImNames).catch(() => {}); loadLibrary(); loadImages().catch(() => {});
    const low = stock().filter((r) => r.bought > 0 && r.pct <= 0.15);
    if (low.length) note(`Running low: ${low.map((r) => r.type).join(', ')}. Check Supplies.`);
  } catch (err) { note(err.message); }
  window.bizReady && window.bizReady();
  window.extraLoad && window.extraLoad();
}
$('mat').innerHTML = $('qmat').innerHTML = Object.keys(FILAMENTS).map((k) => `<option>${k}</option>`).join('');
show((() => { try { return localStorage.getItem('biz-tab') || 'quote'; } catch { return 'quote'; } })());
loadAll();

// ── Studio's own notifications (so proof approvals show up as Studio, not the planner) ──
const b64ToBytes = (s) => { const p = '='.repeat((4 - (s.length % 4)) % 4), raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };
async function notifState() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return 'unsupported';
  try { const reg = await navigator.serviceWorker.ready; return (await reg.pushManager.getSubscription()) ? 'on' : 'off'; } catch { return 'off'; }
}
(async () => {
  const st = await notifState();
  if (st === 'off' && localStorage.getItem('studio-notif-x') !== '1') $('notifBar').hidden = false;
})();
$('notifX').onclick = () => { localStorage.setItem('studio-notif-x', '1'); $('notifBar').hidden = true; };
$('notifOn').onclick = async () => {
  const b = $('notifOn'); b.disabled = true; b.textContent = 'Turning on…';
  try {
    if (await Notification.requestPermission() !== 'granted') throw new Error('Notifications are blocked. Allow them in Settings › Notifications › Studio.');
    const key = (await sdb('GET', 'net_status?id=eq.9&select=data'))?.[0]?.data?.vapid_public; if (!key) throw new Error('Server key missing');
    const reg = await navigator.serviceWorker.ready, sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) }), json = sub.toJSON();
    await sdb('POST', 'push_subs?on_conflict=endpoint', { endpoint: json.endpoint, sub: json, device: navigator.userAgent.slice(0, 120), app: 'studio' }, 'resolution=merge-duplicates,return=minimal');
    $('notifBar').innerHTML = '<span>🔔 Studio notifications are on.</span>'; setTimeout(() => { $('notifBar').hidden = true; }, 2500);
  } catch (err) { b.disabled = false; b.textContent = 'Turn on'; $('notifBar').querySelector('span').textContent = err.message; }
};
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => r.update()).catch(() => {});
// update myself when a new version is published
(() => {
  const hash = (t) => { let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return h; };
  const latest = async () => {
    try {
      const parts = await Promise.all(['./?check=', './app.js?check='].map(async (u,i) => {
        const r = await fetch(u + Date.now(), { cache:'no-store' });
        if (!r.ok || r.redirected || !(i ? /javascript/i : /text\/html/i).test(r.headers.get('content-type') || '')) return null;
        return (await r.text()).trim() || null;
      }));
      return parts.every(Boolean) ? hash(JSON.stringify(parts)) : null;
    } catch { return null; }
  };
  let mine = null, checking = false;
  async function check() {
    if (checking || document.visibilityState !== 'visible') return;
    checking = true;
    try {
      const current = await latest();
      if (current === null) return;
      if (mine === null) mine = current;
      else if (current !== mine && document.visibilityState === 'visible') location.reload();
    } finally { checking = false; }
  }
  check();
  document.addEventListener('visibilitychange', check);
})();

// ── Image Studio: ChatGPT-style image chats on your OpenAI key ──
let imChats = [], imCur = null, imPrompts = [], imArt = [], imRefs = [], imEditOf = null, ipEditing = null;
const imUrl = new Map();   // storage path -> object URL (the bucket is private)
async function imSrc(path) { if (!imUrl.has(path)) imUrl.set(path, getFile(path).then((b) => URL.createObjectURL(b)).catch(() => '')); return imUrl.get(path); }
// Shrink photos before upload (faster, and the style reader has a size limit)
async function shrink(blob, max = 1600) {
  try {
    const bmp = await createImageBitmap(blob); const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise((r) => c.toBlob(r, 'image/png'));
  } catch { return blob; }
}
// A .procreate file is a zip with a preview picture inside (QuickLook/Thumbnail.png)
async function procreatePreview(file) {
  const buf = await file.arrayBuffer(), u8 = new Uint8Array(buf), dv = new DataView(buf);
  let e = u8.length - 22; while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error('not a Procreate file');
  let p = dv.getUint32(e + 16, true); const count = dv.getUint16(e + 10, true);
  for (let i = 0; i < count; i++) {
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nlen = dv.getUint16(p + 28, true), xlen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(u8.subarray(p + 46, p + 46 + nlen)); p += 46 + nlen + xlen + clen;
    if (!/QuickLook\/Thumbnail\.(png|jpe?g)$/i.test(name)) continue;
    const lnl = dv.getUint16(off + 26, true), lxl = dv.getUint16(off + 28, true), data = u8.slice(off + 30 + lnl + lxl, off + 30 + lnl + lxl + csize);
    if (method === 0) return new Blob([data], { type: 'image/png' });
    return new Response(new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob().then((b) => new Blob([b], { type: 'image/png' }));
  }
  throw new Error('no preview inside');
}
const asImage = async (f) => (/\.procreate$/i.test(f.name) ? procreatePreview(f) : f);

async function loadImages() {
  try { const c = await fetch(`${API}/shadow/image-config`, { headers: { Authorization: `Bearer ${await plannerToken()}` } }).then((r) => r.json()); if (!c.on) $('imSt').textContent = 'Add OPENAI_API_KEY in Railway Variables to turn this on.'; } catch { /* offline */ }
  [imChats, imPrompts, imArt] = await Promise.all([items('image_chats'), items('image_prompts'), items('art_refs')]);
  imChats.sort((x, y) => String(y.updated || y.createdAt).localeCompare(String(x.updated || x.createdAt)));
  renderImChats(); renderImPrompts(); renderArt(); renderImNames();
  if (settings.bizImSize) $('imSize').value = settings.bizImSize;
}
function renderImNames() { $('imNames').innerHTML = [...new Set((fnKept || []).map((n) => n.name))].map((n) => `<option value="${esc(n)}">`).join(''); }
function renderImChats() {
  $('imChat').innerHTML = `<option value="">New chat</option>${imChats.map((c) => `<option value="${c.id}" ${c.id === imCur ? 'selected' : ''}>${esc(c.title || 'Untitled')}</option>`).join('')}`;
  renderImThread();
}
async function renderImThread() {
  const c = imChats.find((x) => x.id === imCur), box = $('imThread');
  if (!c) { box.innerHTML = '<div class="t">New chat. Describe a logo or a 4×5 design. Pick a strain name and one of your saved prompts, and it writes the full prompt in your style. Tap a result to zoom, ✏️ to change it.</div>'; return; }
  box.innerHTML = (c.msgs || []).map((m, i) => (m.role === 'user'
    ? `<div class="imu"><small>You${m.name ? ` · ${esc(m.name)}` : ''}${m.editOf ? ' · editing' : ''}${m.refs?.length ? ` · ${m.refs.length} ref` : ''}</small>${esc(m.text)}</div>`
    : `<div class="ima">${m.collection ? `<small>Collection · ${esc(m.series || '').slice(0, 160)}</small>` : ''}<div class="imgs ${m.images.length === 1 ? 'one' : ''}">${m.images.map((p, j) => `<div class="imcell">${m.titles?.[j] ? `<small style="padding:3px 5px">${esc(m.titles[j])}</small>` : ''}<img class="r${m.size}" data-imv="${esc(p)}" data-size="${m.size}" alt=""><div class="acts2"><button data-imedit="${esc(p)}">✏️ Edit</button><button data-imref="${esc(p)}">📎 Ref</button><button data-imsave="${esc(p)}" data-size="${m.size}">⬇</button><button data-improof="${esc(p)}" title="Send as a proof">📨</button></div></div>`).join('')}</div>
       <button class="ghost" data-imshow="${i}" style="margin-top:4px;font-size:.72rem">Show prompt</button><div class="imprompt" hidden data-impr="${i}">${esc(m.prompt || '')}</div></div>`)).join('');
  for (const img of box.querySelectorAll('img[data-imv]')) imSrc(img.dataset.imv).then((u) => { img.src = u; });
  box.scrollTop = box.scrollHeight;
}
function renderImAttach() {
  $('imAttach').innerHTML = [imEditOf ? `<span><img data-ath="${esc(imEditOf)}"><b data-imx="edit">✕</b></span><em>✏️ editing this one</em>` : '', ...imRefs.map((p, i) => `<span><img data-ath="${esc(p)}"><b data-imx="${i}">✕</b></span>`)].join('');
  for (const img of $('imAttach').querySelectorAll('img[data-ath]')) imSrc(img.dataset.ath).then((u) => { img.src = u; });
}
function renderImPrompts() {
  const cur = $('imPrompt').value;
  $('imPrompt').innerHTML = `<option value="">No saved prompt</option>${imPrompts.map((p) => `<option value="${p.id}">${esc(p.title)}</option>`).join('')}`;
  $('imPrompt').value = imPrompts.some((p) => p.id === cur) ? cur : (imPrompts.find((p) => p.id === settings.bizImPrompt) ? settings.bizImPrompt : '');
  $('ipList').innerHTML = imPrompts.length ? imPrompts.map((p) => `<div class="ipitem"><span><b>${esc(p.title)}</b><small>${esc(p.text)}</small></span><span style="display:flex;gap:4px"><button class="ghost" data-ipedit="${p.id}">Edit</button><button class="ghost" data-ipdel="${p.id}">🗑</button></span></div>`).join('') : '<div class="t">No saved prompts yet.</div>';
}
function renderArt() {
  $('artGrid').innerHTML = imArt.map((a) => `<span><img data-ath="${esc(a.view)}" alt="${esc(a.name || '')}"><b data-artdel="${a.id}">✕</b></span>`).join('');
  for (const img of $('artGrid').querySelectorAll('img[data-ath]')) imSrc(img.dataset.ath).then((u) => { img.src = u; });
  const s = settings.bizArtStyle;
  $('artProfile').textContent = s?.profile ? `Your style (from ${s.pieces} pieces):\n${s.profile}` : '';
  $('artSt').textContent = imArt.length ? `${imArt.length} piece${imArt.length > 1 ? 's' : ''} added.` : '';
}
// Download: 4×5 is cut from the tall image so the file is exactly 4:5
async function imDownload(path, size) {
  let blob = await getFile(path);
  if (size === '4x5') {
    const bmp = await createImageBitmap(blob), h = Math.round(bmp.width * 1.25), c = document.createElement('canvas');
    c.width = bmp.width; c.height = h; c.getContext('2d').drawImage(bmp, 0, Math.round((bmp.height - h) / 2), bmp.width, h, 0, 0, bmp.width, h);
    blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  }
  await saveBlob(blob, `${safeName($('imName').value || 'design')}-${size}.png`);
}
function imView(path) {
  const box = document.createElement('div'); box.className = 'pview';
  box.innerHTML = '<div class="pvtop"><span>Pinch or use the buttons to zoom</span><button>✕</button></div><div class="pvbig"><img alt=""></div>';
  document.body.appendChild(box); box.querySelector('button').onclick = () => box.remove();
  const img = box.querySelector('img'); imSrc(path).then((u) => { img.src = u; }); makeZoom(box.querySelector('.pvbig'), img);
}

$('imChat').onchange = () => { imCur = $('imChat').value || null; imEditOf = null; renderImAttach(); renderImThread(); };
$('imNew').onclick = () => { imCur = null; imEditOf = null; imRefs = []; $('imChat').value = ''; renderImAttach(); renderImThread(); $('imText').focus(); };
$('imDelChat').onclick = async (e) => {
  if (!imCur) return; const b = e.target;
  if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tap again'; setTimeout(() => { b.dataset.sure = ''; b.textContent = '🗑'; }, 3000); return; }
  const c = imChats.find((x) => x.id === imCur);
  await delItem(imCur); dropFiles((c?.msgs || []).flatMap((m) => m.images || []));
  imChats = imChats.filter((x) => x.id !== imCur); imCur = null; b.dataset.sure = ''; b.textContent = '🗑'; renderImChats();
};
$('imAdd').onclick = () => $('imFile').click();
$('imFile').onchange = async (e) => {
  const files = [...e.target.files]; e.target.value = '';
  for (const f of files) {
    try { $('imSt').textContent = `Adding ${f.name}…`; imRefs.push(await putFile(`images/refs/${Date.now()}-${safeName(f.name.replace(/\.procreate$/i, '.png'))}`, await shrink(await asImage(f)))); }
    catch (err) { $('imSt').textContent = `${f.name}: ${err.message}`; }
  }
  if (!/:/.test($('imSt').textContent)) $('imSt').textContent = ''; renderImAttach();
};
$('imAttach').onclick = (e) => { const x = e.target.closest('[data-imx]'); if (!x) return; if (x.dataset.imx === 'edit') imEditOf = null; else imRefs.splice(+x.dataset.imx, 1); renderImAttach(); };
$('imPrompt').onchange = () => { saveSettings({ bizImPrompt: $('imPrompt').value }).catch(() => {}); };
$('imThread').onclick = async (e) => {
  const t = e.target;
  if (t.dataset.imv) return imView(t.dataset.imv);
  if (t.dataset.imedit) { imEditOf = t.dataset.imedit; renderImAttach(); $('imText').placeholder = 'What should change? e.g. make the letters gold, remove the smoke'; $('imText').focus(); return; }
  if (t.dataset.imref) { if (!imRefs.includes(t.dataset.imref)) imRefs.push(t.dataset.imref); renderImAttach(); return; }
  if (t.dataset.imsave) { t.disabled = true; try { await imDownload(t.dataset.imsave, t.dataset.size); } catch (err) { $('imSt').textContent = err.message; } t.disabled = false; return; }
  if (t.dataset.improof) {
    t.disabled = true;
    try { const blob = await getFile(t.dataset.improof); picked.push(new File([blob], `${safeName($('imName').value || 'design')}.png`, { type: 'image/png' })); showPicked(); show('proofs'); note('Added to a new proof: fill in the client and tap Make link.'); }
    catch (err) { $('imSt').textContent = err.message; } finally { t.disabled = false; }
    return;
  }
  if (t.dataset.imshow) { const pr = $('imThread').querySelector(`[data-impr="${t.dataset.imshow}"]`); pr.hidden = !pr.hidden; t.textContent = pr.hidden ? 'Show prompt' : 'Hide prompt'; }
};
let imSet = false;
const imMode = (set) => { imSet = set; $('imModeOne').classList.toggle('on', !set); $('imModeSet').classList.toggle('on', set); $('imSetOpts').hidden = !set; $('imGo').textContent = set ? 'Create collection' : 'Create'; $('imN').hidden = set; $('imText').placeholder = set ? 'Describe the collection, e.g. "Cartoon Ice Cream drop for Frost Co: drippy 90s cartoon style, pastel colors, each character holding a cone"' : 'e.g. logo with chrome letters, purple smoke, cartoon frog mascot'; };
$('imModeOne').onclick = () => imMode(false); $('imModeSet').onclick = () => imMode(true);
$('imSize').value = settings.bizImSize || '4x5';
$('imSize').onchange = () => saveSettings({ bizImSize: $('imSize').value }).catch(() => {});
async function imCollection() {
  const text = $('imText').value.trim(); if (!text) { $('imText').focus(); return; }
  const b = $('imGo'), st = $('imSt'), n = +$('imSetN').value; b.disabled = true;
  st.textContent = `Planning the set, then drawing ${n} designs… (1–3 min)`;
  try {
    const j = await studioCall('/shadow/image-collection', { prompt: text, count: n, names: $('imSetNames').value, size: $('imSize').value, quality: $('imQ').value, promptId: $('imPrompt').value || null, useStyle: $('imStyle').checked, styleRefs: $('imStyleRefs').checked, refs: imRefs });
    imCur = j.chatId; $('imText').value = ''; imRefs = []; renderImAttach();
    imChats = await items('image_chats'); imChats.sort((x, y) => String(y.updated || y.createdAt).localeCompare(String(x.updated || x.createdAt)));
    renderImChats(); st.textContent = j.failed ? `${j.failed} design${j.failed > 1 ? 's' : ''} didn't come out. Tap Show prompt for why.` : '';
  } catch (err) { st.textContent = `Didn't work: ${err.message}`; }
  finally { b.disabled = false; }
}
$('imGo').onclick = async () => {
  if (imSet) return imCollection();
  const text = $('imText').value.trim(); if (!text) { $('imText').focus(); return; }
  const b = $('imGo'), st = $('imSt'); b.disabled = true;
  const n = +$('imN').value; st.textContent = `Writing the prompt and drawing ${n > 1 ? `${n} images` : 'it'}… (30–90 s)`;
  try {
    const j = await studioCall('/shadow/image', { chatId: imCur, prompt: text, size: $('imSize').value, n, quality: $('imQ').value, name: $('imName').value.trim(), promptId: $('imPrompt').value || null, useStyle: $('imStyle').checked, styleRefs: $('imStyleRefs').checked, raw: $('imRaw').checked, refs: imRefs, editOf: imEditOf });
    imCur = j.chatId; $('imText').value = ''; imRefs = []; imEditOf = null; $('imText').placeholder = 'What next? e.g. try it in green, or make 3 more'; renderImAttach();
    imChats = await items('image_chats'); imChats.sort((x, y) => String(y.updated || y.createdAt).localeCompare(String(x.updated || x.createdAt)));
    renderImChats(); st.textContent = '';
  } catch (err) { st.textContent = `Didn't work: ${err.message}`; }
  finally { b.disabled = false; }
};
// Saved prompts
$('ipSave').onclick = async () => {
  const title = $('ipTitle').value.trim(), text = $('ipText').value.trim(); if (!text) { $('ipText').focus(); return; }
  if (ipEditing) await patchItem(ipEditing, { title: title || 'My prompt', text }); else await addItem('image_prompts', { title: title || 'My prompt', text });
  ipEditing = null; $('ipTitle').value = ''; $('ipText').value = ''; $('ipCancel').hidden = true; $('ipSave').textContent = 'Save prompt';
  imPrompts = await items('image_prompts'); renderImPrompts();
};
$('ipCancel').onclick = () => { ipEditing = null; $('ipTitle').value = ''; $('ipText').value = ''; $('ipCancel').hidden = true; $('ipSave').textContent = 'Save prompt'; };
$('ipList').onclick = async (e) => {
  const ed = e.target.closest('[data-ipedit]'), del = e.target.closest('[data-ipdel]');
  if (ed) { const p = imPrompts.find((x) => x.id === ed.dataset.ipedit); ipEditing = p.id; $('ipTitle').value = p.title; $('ipText').value = p.text; $('ipCancel').hidden = false; $('ipSave').textContent = 'Save changes'; $('ipText').focus(); }
  if (del) { if (!del.dataset.sure) { del.dataset.sure = '1'; del.textContent = 'Tap again'; return; } await delItem(del.dataset.ipdel); imPrompts = await items('image_prompts'); renderImPrompts(); }
};
// Your art (style)
$('artAdd').onclick = () => $('artFile').click();
$('artFile').onchange = async (e) => {
  const files = [...e.target.files]; e.target.value = ''; let ok = 0, bad = [];
  for (const [i, f] of files.entries()) {
    $('artSt').textContent = `Adding ${i + 1}/${files.length}: ${f.name}`;
    try { const view = await putFile(`art/${Date.now()}-${safeName(f.name.replace(/\.procreate$/i, '.png'))}`, await shrink(await asImage(f), 1400)); await addItem('art_refs', { name: f.name, view, at: today() }); ok++; }
    catch (err) { bad.push(`${f.name} (${err.message})`); }
  }
  imArt = await items('art_refs'); renderArt();
  $('artSt').textContent = `Added ${ok}.${bad.length ? ` Skipped: ${bad.join(', ')}` : ''} Tap Learn my style when you've added a good batch.`;
};
$('artGrid').onclick = async (e) => {
  const d = e.target.closest('[data-artdel]'); if (!d) return;
  const a = imArt.find((x) => x.id === d.dataset.artdel); await delItem(a.id); dropFiles([a.view]); imArt = imArt.filter((x) => x.id !== a.id); renderArt();
};
$('artLearn').onclick = async () => {
  const b = $('artLearn'); b.disabled = true; $('artSt').textContent = 'Studying your art… (about 30 s)';
  try { const j = await studioCall('/shadow/art-style'); settings.bizArtStyle = { profile: j.profile, pieces: j.pieces }; renderArt(); $('artSt').textContent = 'Learned. New images will follow this.'; }
  catch (err) { $('artSt').textContent = `Didn't work: ${err.message}`; }
  finally { b.disabled = false; }
};

// 🎨 on any strain name: jump to Image Studio with the name filled in, ready for a saved prompt or your own words
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-fimg]'); if (!b) return;
  e.stopPropagation();
  show('images'); imMode(false); imCur = null; imEditOf = null; imRefs = []; renderImAttach(); renderImThread();
  $('imName').value = b.dataset.fimg;
  if (!$('imPrompt').value && imPrompts.length) $('imPrompt').value = settings.bizImPrompt && imPrompts.some((p) => p.id === settings.bizImPrompt) ? settings.bizImPrompt : imPrompts[0].id;
  $('imSt').textContent = `“${b.dataset.fimg}” is ready. Pick a saved prompt (or "No saved prompt" to write your own), type the details, tap Create.`;
  $('imText').scrollIntoView({ behavior: 'smooth', block: 'center' }); setTimeout(() => $('imText').focus(), 400);
}, true);

// What Bambu usually says vs Studio's own estimate, learned from every design you've matched (median, so one odd part can't skew it)
function libRatio() {
  const ms = Object.values(settings.bizLibMatch || {}).filter((m) => m.rawG > 0 && m.rawH > 0 && m.g > 0 && m.h > 0);
  if (!ms.length) return null;
  const med = (xs) => { const s = [...xs].sort((x, y) => x - y), i = Math.floor(s.length / 2); return s.length % 2 ? s[i] : (s[i - 1] + s[i]) / 2; };
  return { g: med(ms.map((m) => m.g / m.rawG)), h: med(ms.map((m) => m.h / m.rawH)), n: ms.length };
}
