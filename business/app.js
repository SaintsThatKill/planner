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
const TABS = ['quote', 'models', 'supplies', 'proofs', 'ideas'];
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
// Grams for an FDM print: solid outer shell (walls + top/bottom) plus infill inside, at the material's density.
function grams(mesh, o) {
  const s = o.scale / 100, s3 = s * s * s, s2 = s * s, unit = o.units === 'in' ? 25.4 : o.units === 'cm' ? 10 : 1;
  const vol = mesh.volume * s3 * unit ** 3, area = mesh.area * s2 * unit ** 2;          // mm³, mm²
  const shellT = (o.walls * 0.42 + o.topBottom) / 2;                                     // average skin thickness, mm
  const shell = Math.min(vol, area * shellT), inner = Math.max(0, vol - shell);
  const cm3 = (shell + inner * (o.infill / 100)) / 1000;
  return { grams: cm3 * (FILAMENTS[o.material]?.density || 1.24) * (1 + o.extra / 100), solidCm3: vol / 1000, size: mesh.size.map((d) => d * s * unit) };
}

// ── Print time on a Bambu Lab A1 (0.4 mm nozzle, PLA, Standard profile) ──
// Walls/skins print slower than sparse infill; every layer costs travel + retraction time; tiny layers
// wait for the minimum layer time; each plate starts with heating + auto-leveling.
const A1 = { bed: 256, startMin: 4.5, wallFlow: 9, infillFlow: 15, layerS: 3.2, perPartLayerS: 1.4, minLayerS: 8 };
function printTime(mesh, o, n = 1) {
  const s = o.scale / 100, unit = o.units === 'in' ? 25.4 : o.units === 'cm' ? 10 : 1;
  const vol = mesh.volume * (s * unit) ** 3, area = mesh.area * (s * unit) ** 2, h = mesh.size[2] * s * unit;
  const shellT = (o.walls * 0.42 + o.topBottom) / 2, shell = Math.min(vol, area * shellT), infill = Math.max(0, vol - shell) * (o.infill / 100);
  const layers = Math.max(1, Math.ceil(h / (o.layer || 0.2)));
  const flowFactor = 0.2 / (o.layer || 0.2) * 0.35 + 0.65;           // thinner layers = more moves for the same plastic
  const extrudeS = (shell / A1.wallFlow + infill / A1.infillFlow) * flowFactor * (1 + o.extra / 100);
  const perLayer = Math.max(A1.minLayerS, (extrudeS * n) / layers + A1.layerS + A1.perPartLayerS * (n - 1));
  return (A1.startMin * 60 + perLayer * layers) / 3600;                 // hours for n copies on one plate
}
function perPlate(mesh, o) {
  const s = o.scale / 100, unit = o.units === 'in' ? 25.4 : o.units === 'cm' ? 10 : 1;
  const w = mesh.size[0] * s * unit + 6, d = mesh.size[1] * s * unit + 6;
  return Math.max(1, Math.floor(A1.bed / w) * Math.floor(A1.bed / d));
}
const hm = (h) => { const m = Math.round(h * 60); return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; };

// ── Models tab ──
let mesh = null, meshName = '';
const val = (id, d) => { const v = String($(id).value).trim(); const n = Number(v); return v === '' || !Number.isFinite(n) ? d : n; }; // blank = the usual setting
const optsFromForm = () => ({ infill: val('infill', 20), material: $('mat').value || 'PLA', walls: Math.max(1, val('walls', 2)), topBottom: Math.max(0, val('tb', 0.8)), extra: Math.max(0, val('extra', 3)), scale: Math.max(1, val('scale', 100)), units: $('units').value || 'mm', layer: Number($('layer').value) || 0.2 });
function refreshEstimate() {
  if (!mesh) return;
  const o = optsFromForm(), g = grams(mesh, o);
  const one = printTime(mesh, o, 1), fit = perPlate(mesh, o), plate = printTime(mesh, o, fit);
  const hours = val('hrs', 0) || Math.round(one * 100) / 100;
  $('est').innerHTML = `<div class="big">${g.grams.toFixed(1)} g · ${hm(val('hrs', 0) || one)}</div><div class="t">${o.material} · ${o.infill}% infill · ${o.layer} mm layers · ${g.size.map((d) => d.toFixed(1)).join(' × ')} mm · ${mesh.triangles.toLocaleString()} triangles</div>
    <div class="t">Bambu A1: 1 piece ≈ ${hm(one)} · a full plate of ${fit} ≈ ${hm(plate)} (${hm(plate / fit)} each). Includes ~${A1.startMin} min heat-up and leveling per plate.</div>`;
  $('hrs').placeholder = hm(one);
  $('saveModel').disabled = false;
}
['infill', 'mat', 'walls', 'tb', 'extra', 'scale', 'units', 'hrs', 'layer'].forEach((id) => $(id).addEventListener('input', refreshEstimate));
$('infill').addEventListener('input', () => { $('infillV').textContent = `${$('infill').value}%`; });
$('stl').addEventListener('change', async (e) => {
  const f = e.target.files[0]; if (!f) return;
  $('est').innerHTML = '<div class="t">Reading the model…</div>';
  try {
    const buf = await f.arrayBuffer(); mesh = parseMesh(buf, f.name); meshName = f.name.replace(/\.(stl|obj)$/i, '');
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
$('saveModel').onclick = async () => {
  if (!mesh) return;
  const o = optsFromForm(), g = grams(mesh, o);
  const fit = perPlate(mesh, o), one = printTime(mesh, o, 1), plate = printTime(mesh, o, fit);
  const hours = val('hrs', 0) || Math.round(one * 100) / 100;
  const data = { name: $('mname').value.trim() || meshName || 'Model', grams: Math.round(g.grams * 10) / 10, hours, perPlate: fit, plateHours: Math.round(plate * 100) / 100, timeBy: val('hrs', 0) ? 'you' : 'A1 estimate', ...o, size: g.size.map((d) => Math.round(d * 10) / 10), solidCm3: Math.round(g.solidCm3 * 10) / 10, file: meshName, volumeMm3: mesh.volume, areaMm2: mesh.area };
  try { await addItem('models', data); note(`Saved ${data.name}: ${data.grams} g.`); $('mname').value = ''; await loadModels(); renderQuoteModels(); } catch (err) { note(err.message); }
};
async function loadModels() {
  models = await items('models');
  $('modelList').innerHTML = models.length ? models.map((m) => `<div class="row2"><span><b>${esc(m.name)}</b><div class="t">${m.grams} g · ${hm(m.hours)} each${m.perPlate ? ` · plate of ${m.perPlate} ≈ ${hm(m.plateHours)}` : ''} · ${esc(m.material)} ${m.infill}% · ${(m.size || []).join(' × ')} mm</div></span>
    <span class="acts"><button data-quote="${m.id}">Quote</button><button class="ghost" data-del="${m.id}">✕</button></span></div>`).join('')
    : '<div class="t">No models yet. Upload an STL above.</div>';
}
$('modelList').addEventListener('click', async (e) => {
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
  const cost = mat + mach + ext + setup, price = cost * (1 + markup / 100);
  const m = models.find((x) => x.id === $('qmodel').value);
  lastQuote = { model: m?.name || 'Custom part', modelId: m?.id || null, gramsEach: g, qty, totalGrams: Math.round(totalG), material: $('qmat').value, perKg, cost, price, each: price / qty, hours: hrs * qty };
  $('qout').innerHTML = `<div class="grid2">
      <div class="stat"><b>Filament used</b><span>${totalG >= 1000 ? `${(totalG / 1000).toFixed(2)} kg` : `${Math.round(totalG)} g`}</span><i>${g} g × ${qty}${waste ? ` + ${waste}% waste` : ''}</i></div>
      <div class="stat"><b>Material cost</b><span>${money(mat)}</span><i>${money(perKg)}/kg ${esc($('qmat').value)}</i></div>
      <div class="stat"><b>Machine time</b><span>${hm(hrs * qty)}</span><i>${money(mach)} at ${money(rate)}/h${hrsTotal !== undefined ? ` · ${Math.ceil(qty / mdl.perPlate)} plate${Math.ceil(qty / mdl.perPlate) > 1 ? 's' : ''} on the A1` : ''}</i></div>
      <div class="stat"><b>Your cost</b><span>${money(cost)}</span><i>${ext || setup ? `incl. ${money(ext + setup)} extras/setup` : 'material + machine'}</i></div>
    </div>
    <div class="price"><div><b>Charge</b><span>${money(price)}</span></div><div><b>Per piece</b><span>${money(price / qty)}</span></div><div><b>Profit</b><span>${money(price - cost)}</span></div></div>`;
}
['qgrams', 'qqty', 'qwaste', 'qkg', 'qhrs', 'qrate', 'qextra', 'qmark', 'qsetup'].forEach((id) => $(id).addEventListener('input', () => { calc(); saveDefaults(); }));
function saveDefaults() { clearTimeout(saveDefaults.t); saveDefaults.t = setTimeout(() => { saveSettings({ bizQuoteDefaults: { waste: $('qwaste').value, rate: $('qrate').value, markup: $('qmark').value } }).catch(() => {}); }, 1200); }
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
  $('quoteList').innerHTML = qs.length ? qs.map((q) => `<div class="row2"><span><b>${q.qty} × ${esc(q.model)}</b>${q.client ? ` · ${esc(q.client)}` : ''}<div class="t">${q.date} · ${money(q.price)} (${money(q.each)} each) · ${q.totalGrams} g</div></span></div>`).join('') : '<div class="t">Saved quotes show here.</div>';
}

// ── Supplies tab ──
function stock() {
  const s = {};
  for (const m of materials) { const x = (s[m.type] ||= { type: m.type, bought: 0, used: 0, spent: 0, last: null }); x.bought += num(m.kg); x.spent += num(m.cost); if (!x.last || m.date > x.last.date) x.last = m; }
  for (const o of orders) if (o.material && o.material !== 'None') (s[o.material] ||= { type: o.material, bought: 0, used: 0, spent: 0, last: null }).used += num(o.grams) / 1000;
  return Object.values(s).map((x) => ({ ...x, left: x.bought - x.used, pct: x.bought ? Math.max(0, (x.bought - x.used) / x.bought) : 0 })).sort((a, b) => a.pct - b.pct);
}
function renderSupplies() {
  const sup = settings.bizSuppliers || {}, rows = stock();
  $('supplyList').innerHTML = rows.length ? rows.map((r) => {
    const low = r.bought > 0 && r.pct <= 0.15, unit = /bag|box|label|sticker/i.test(r.type) ? 'pcs' : 'kg';
    return `<div class="row2 ${low ? 'low' : ''}"><span><b>${esc(r.type)}</b> ${low ? '<em>LOW</em>' : ''}
      <div class="bar"><i style="width:${Math.round(r.pct * 100)}%"></i></div>
      <div class="t">${r.left.toFixed(2)} ${unit} left of ${r.bought.toFixed(2)} · used ${r.used.toFixed(2)}${r.last ? ` · last bought ${esc(r.last.date || '')}${r.last.brand ? ` (${esc(r.last.brand)})` : ''} ${money(r.last.cost)}` : ''}</div></span>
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
  const data = { type: $('btype').value.trim(), brand: $('bbrand').value.trim(), color: '', kg: num($('bkg').value), cost: num($('bcost').value), date: today() };
  if (!data.type || !data.kg) return note('Need a material and an amount.');
  await addItem('materials', data); materials = await items('materials'); renderSupplies(); note(`Logged ${data.kg} of ${data.type}.`);
  $('bkg').value = ''; $('bcost').value = '';
});

// ── Proofs tab ──
function renderProofOrders() {
  const open = orders.filter((o) => !['Shipped', 'Delivered'].includes(o.status));
  $('porder').innerHTML = `<option value="">No order</option>${open.map((o) => `<option value="${o.id}">${esc(o.item || [o.quantity && `${o.quantity}×`, o.product].filter(Boolean).join(' ') || 'Order')}${o.customer ? ` · ${esc(o.customer)}` : ''}</option>`).join('')}`;
}
async function shrink(file) {
  const img = await createImageBitmap(file), k = Math.min(1, 1280 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', 0.82);
}
const proofLink = (p) => `${location.origin}${location.pathname.replace(/[^/]*$/, '')}proof.html?id=${p.id}&t=${p.token}`;
$('proofForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = $('pimg').files[0]; if (!f) return note('Add the artwork image.');
  note('Making the proof…');
  try {
    const token = Array.from(crypto.getRandomValues(new Uint8Array(18)), (b) => b.toString(16).padStart(2, '0')).join('');
    const data = { title: $('ptitle').value.trim() || 'Artwork proof', client: $('pclient').value.trim(), notes: $('pnotes').value.trim(), image: await shrink(f), token, status: 'sent', orderId: $('porder').value || null, date: today() };
    const row = await addItem('proofs', data);
    if (data.orderId) await patchItem(data.orderId, { status: 'Proof sent' }).catch(() => {});
    const link = proofLink({ id: row.id, token });
    $('proofForm').reset();
    if (navigator.share) navigator.share({ title: data.title, text: `Your proof from Saints Print Studio: ${data.title}`, url: link }).catch(() => {});
    else (navigator.clipboard?.writeText(link) || Promise.reject()).then(() => note('Link copied. Send it to your client.')).catch(() => note(link));
    loadProofs();
  } catch (err) { note(err.message); }
});
async function loadProofs() {
  proofs = (await sdb('GET', 'items?collection=eq.proofs&select=id,data,created_at&order=created_at.desc&limit=30')).map((r) => ({ id: r.id, ...r.data, image: undefined, createdAt: r.created_at }));
  const badge = { sent: '<em class="s">WAITING</em>', approved: '<em class="a">APPROVED</em>', changes: '<em>CHANGES</em>' };
  $('proofList').innerHTML = proofs.length ? proofs.map((p) => `<div class="row2"><span><b>${esc(p.title)}</b> ${badge[p.status] || ''}<div class="t">${esc(p.client || '')} · ${p.date || ''}${p.comment ? ` · "${esc(p.comment)}"` : ''}</div></span>
    <span class="acts"><button data-share="${p.id}">Send</button></span></div>`).join('') : '<div class="t">Proofs you send show here with the client\'s answer.</div>';
}
$('proofList').addEventListener('click', (e) => {
  const b = e.target.closest('[data-share]'); if (!b) return;
  const p = proofs.find((x) => x.id === b.dataset.share), link = proofLink(p);
  if (navigator.share) navigator.share({ title: p.title, url: link }).catch(() => {}); else (navigator.clipboard?.writeText(link) || Promise.reject()).then(() => note('Link copied.')).catch(() => note(link));
});

// ── Ideas: Shadow pitches new stash jars with mockups ──
let ideas = [];
const svgSrc = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg || '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"/>')}`;
function renderIdeas() {
  $('ideaList').innerHTML = ideas.map((i) => `<div class="card"><h2>${esc(i.name)} <span>${esc(i.price || '')}</span></h2>
    <div class="idea"><img src="${svgSrc(i.svg)}" alt="Mockup of ${esc(i.name)}"><div>
      <div>${esc(i.pitch || '')}</div>
      <ul>${(i.features || []).map((f) => `<li>${esc(f)}</li>`).join('')}</ul>
      <div class="spec">${esc(i.size || '')}${i.holds ? ` · holds ${esc(i.holds)}` : ''}${i.print ? ` · ${esc(i.print.material || '')} ${esc(i.print.infill || '')} · ${esc(i.print.supports || '')}${i.print.grams ? ` · ~${esc(i.print.grams)} g` : ''}${i.print.hours ? ` · ~${esc(i.print.hours)} h` : ''}` : ''}</div>
      ${i.why ? `<div class="t" style="margin-top:4px">${esc(i.why)}</div>` : ''}
      <div class="btns"><button data-meshy="${i.id}">Copy Meshy prompt</button><button data-gig="${i.id}">Make it a gig</button><button class="ghost" data-forget="${i.id}">✕</button></div>
    </div></div></div>`).join('') || '<div class="card"><div class="t">No ideas yet. Hit "Pitch me ideas".</div></div>';
}
async function loadIdeas() { ideas = await items('jar_ideas'); renderIdeas(); }
$('pitch').onclick = async () => {
  const b = $('pitch'); b.disabled = true; b.textContent = 'Shadow is sketching… (about 30 s)';
  try {
    const token = await plannerToken(); if (!token) throw new Error('Sign in first');
    const r = await fetch(`${API}/shadow/jar-ideas`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ theme: $('itheme').value.trim(), count: Number($('icount').value) }) });
    const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `server ${r.status}`);
    note(`${(j.ideas || []).length} new ideas.`); await loadIdeas();
  } catch (err) { note(`Ideas: ${err.message}`); }
  finally { b.disabled = false; b.textContent = 'Pitch me ideas'; }
};
$('ideaList').addEventListener('click', async (e) => {
  const m = e.target.closest('[data-meshy]'), g = e.target.closest('[data-gig]'), f = e.target.closest('[data-forget]');
  const idea = ideas.find((x) => x.id === (m || g || f)?.dataset[m ? 'meshy' : g ? 'gig' : 'forget']);
  if (!idea) return;
  if (m) (navigator.clipboard?.writeText(idea.meshy || idea.name) || Promise.reject()).then(() => note('Meshy prompt copied. Paste it in Meshy.')).catch(() => note(idea.meshy));
  if (g) { await addItem('tasks', { title: `Model the ${idea.name}`, category: 'Business', date: today(), estimateMin: 60, elapsedMs: 0, runningSince: null, done: false }); note('Added to your planner gigs.'); }
  if (f) { if (!f.dataset.sure) { f.dataset.sure = '1'; f.textContent = 'Sure?'; return; } await delItem(idea.id); loadIdeas(); }
});

// ── Start ──
async function loadAll() {
  try {
    await getSettings();
    const d = settings.bizQuoteDefaults || {};
    if (d.waste) $('qwaste').value = d.waste; if (d.rate) $('qrate').value = d.rate; if (d.markup) $('qmark').value = d.markup;
    [materials, orders] = await Promise.all([items('materials'), items('orders')]);
    await loadModels(); renderQuoteModels(); syncPrice(); calc(); renderSupplies(); renderProofOrders();
    loadQuotes(); loadProofs(); loadIdeas();
    const low = stock().filter((r) => r.bought > 0 && r.pct <= 0.15);
    if (low.length) note(`Running low: ${low.map((r) => r.type).join(', ')}. Check Supplies.`);
  } catch (err) { note(err.message); }
  window.bizReady && window.bizReady();
}
$('mat').innerHTML = $('qmat').innerHTML = Object.keys(FILAMENTS).map((k) => `<option>${k}</option>`).join('');
show((() => { try { return localStorage.getItem('biz-tab') || 'quote'; } catch { return 'quote'; } })());
loadAll();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then((r) => r.update()).catch(() => {});
// update myself when a new version is published
(() => {
  const hash = (t) => { let h = 0; for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return h; };
  const latest = () => Promise.all(['./?check=', './app.js?check='].map((u) => fetch(u + Date.now(), { cache: 'no-store' }).then((r) => r.text()).catch(() => ''))).then((ts) => hash(ts.join('')));
  let mine = null; latest().then((h) => { mine = h; });
  document.addEventListener('visibilitychange', async () => { if (document.visibilityState !== 'visible' || mine === null) return; const now = await latest(); if (now !== mine) location.reload(); });
})();
