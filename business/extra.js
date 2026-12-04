// Saints//Studio extra tabs: Orders (pipeline + invoices), Batch (background / ratio / size for many images), Ads (results + writer).
// Uses the helpers from app.js ($, esc, money, num, today, items, addItem, patchItem, delItem, settings, saveSettings, putFile, studioCall, note).
(function () {
  // ───────────────────────── Orders ─────────────────────────
  const STAGES = ['New', 'Designing', 'Proof sent', 'Printing', 'Finishing', 'Shipped', 'Delivered'];
  let ordShow = 'active', ordOpen = null, ordProofs = [];
  const ordTitle = (o) => o.item || [num(o.quantity) > 0 && `${o.quantity}×`, o.product].filter(Boolean).join(' ') || o.customer || 'Order';
  const invNo = (o) => `INV-${String(o.received || o.createdAt || today()).slice(0, 10).replace(/-/g, '')}-${String(o.id).slice(-4).toUpperCase()}`;
  const isLate = (o) => o.due && o.due < today() && !['Shipped', 'Delivered'].includes(o.status || 'New');

  async function loadOrders() {
    try { [orders, ordProofs] = await Promise.all([items('orders'), items('proofs').catch(() => [])]); } catch (e) { note(`Orders: ${e.message}`); }
    renderOrders();
  }
  function renderOrders() {
    const count = (s) => orders.filter((o) => (o.status || 'New') === s).length;
    const active = orders.filter((o) => (o.status || 'New') !== 'Delivered');
    $('ordChips').innerHTML = [['active', `Active · ${active.length}`], ...STAGES.map((s) => [s, `${s} · ${count(s)}`]), ['all', 'All']]
      .map(([k, l]) => `<button class="${ordShow === k ? 'on' : ''}" data-oshow="${esc(k)}">${esc(l)}</button>`).join('');
    const list = orders.filter((o) => ordShow === 'all' || (ordShow === 'active' ? (o.status || 'New') !== 'Delivered' : (o.status || 'New') === ordShow))
      .sort((a, b) => (isLate(b) - isLate(a)) || String(a.due || '9999').localeCompare(String(b.due || '9999')));
    $('ordList').innerHTML = list.length ? list.slice(0, 80).map((o) => {
      const st = o.status || 'New', i = STAGES.indexOf(st), proof = ordProofs.find((p) => p.orderId === o.id);
      return `<div class="ord ${isLate(o) ? 'late' : ''} ${st === 'Delivered' ? 'done' : ''} ${o.paid ? 'paid' : ''}">
        <div class="top2"><div><b>${esc(ordTitle(o))}</b><div class="t">${esc(o.customer || 'No client')}${o.price ? ` · ${money(o.price)}` : ''}${o.due ? ` · due ${esc(o.due)}${isLate(o) ? ' (late)' : ''}` : ''}<span class="paidtag">PAID</span></div></div>
        <span class="st">${esc(st.toUpperCase())}</span></div>
        ${ordOpen === o.id && o.notes ? `<div class="t" style="white-space:pre-wrap">${esc(o.notes)}</div>` : ''}
        ${proof ? `<div class="t">Proof: ${esc(proof.status || 'sent')}${proof.status === 'approved' ? ' ✓' : ''}</div>` : ''}
        <div class="acts">
          ${i > 0 ? `<button class="ghost" data-omove="${o.id}" data-to="${esc(STAGES[i - 1])}">◀</button>` : ''}
          ${i < STAGES.length - 1 ? `<button class="primary" data-omove="${o.id}" data-to="${esc(STAGES[i + 1])}">▶ ${esc(STAGES[i + 1])}</button>` : ''}
          <button class="ghost" data-oinv="${o.id}">🧾 Invoice</button>
          <button class="ghost" data-opaid="${o.id}">${o.paid ? 'Unpaid' : 'Paid ✓'}</button>
          ${o.notes ? `<button class="ghost" data-onotes="${o.id}">${ordOpen === o.id ? 'Less ▲' : 'Notes ▼'}</button>` : ''}
        </div></div>`;
    }).join('') : '<div class="t">No orders here.</div>';
    const inv = settings.bizInvoice || {};
    $('invName').value = inv.name || ''; $('invContact').value = inv.contact || ''; $('invPay').value = inv.pay || ''; $('invTax').value = inv.tax || '';
  }
  $('ordChips').addEventListener('click', (e) => { const b = e.target.closest('[data-oshow]'); if (b) { ordShow = b.dataset.oshow; renderOrders(); } });
  $('ordList').addEventListener('click', async (e) => {
    const mv = e.target.closest('[data-omove]'), inv = e.target.closest('[data-oinv]'), pd = e.target.closest('[data-opaid]'), nt = e.target.closest('[data-onotes]');
    if (nt) { ordOpen = ordOpen === nt.dataset.onotes ? null : nt.dataset.onotes; renderOrders(); return; }
    if (mv) {
      const o = orders.find((x) => x.id === mv.dataset.omove), to = mv.dataset.to;
      const p = { status: to, ...(to === 'Delivered' ? { completed: today() } : {}) };
      Object.assign(o, p); renderOrders();
      try { await patchItem(o.id, p); note(`${ordTitle(o)} → ${to}`); } catch (err) { note(`Didn't save: ${err.message}`); loadOrders(); }
    }
    if (pd) { const o = orders.find((x) => x.id === pd.dataset.opaid); o.paid = !o.paid; renderOrders(); await patchItem(o.id, { paid: o.paid, paidOn: o.paid ? today() : null }).catch((err) => note(err.message)); }
    if (inv) invoice(orders.find((x) => x.id === inv.dataset.oinv));
  });
  $('noAdd').onclick = async () => {
    const customer = $('noCust').value.trim(), item = $('noItem').value.trim();
    if (!customer && !item) { note('Add a client or an item.'); return; }
    await addItem('orders', { customer, item, product: '', quantity: num($('noQty').value) || '', price: num($('noPrice').value) || '', due: $('noDue').value, status: 'New', received: today(), material: 'None', notes: '' });
    ['noCust', 'noItem', 'noQty', 'noPrice', 'noDue'].forEach((id) => { $(id).value = ''; });
    note('Order added.'); loadOrders();
  };
  $('invSave').onclick = async () => {
    await saveSettings({ bizInvoice: { name: $('invName').value.trim(), contact: $('invContact').value.trim(), pay: $('invPay').value.trim(), tax: num($('invTax').value) } });
    note('Invoice details saved.');
  };
  // A clean printable invoice in a new tab: Print → Save as PDF to send it
  function invoice(o) {
    const inv = settings.bizInvoice || {}, qty = num(o.quantity), total = num(o.price), tax = total * (num(inv.tax) / 100);
    const unit = qty > 0 ? total / qty : total;
    const w = window.open('', '_blank'); if (!w) { note('Allow pop-ups to open the invoice.'); return; }
    w.document.write(`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(invNo(o))}</title>
<style>body{font:15px -apple-system,Helvetica,Arial,sans-serif;color:#111;max-width:720px;margin:32px auto;padding:0 18px}h1{font-size:26px;margin:0}table{width:100%;border-collapse:collapse;margin:22px 0}td,th{padding:9px 6px;border-bottom:1px solid #ddd;text-align:left}th{font-size:12px;text-transform:uppercase;color:#666}.r{text-align:right}.top{display:flex;justify-content:space-between;gap:20px;flex-wrap:wrap}.muted{color:#666}.tot td{font-weight:700;border:0}.paid{color:#0a8f3c;font-weight:700;border:2px solid #0a8f3c;padding:2px 8px;display:inline-block}button{margin-top:18px;padding:10px 16px;font-size:15px}@media print{button{display:none}}</style></head><body>
<div class="top"><div><h1>${esc(inv.name || 'Saints Print Studio')}</h1><div class="muted">${esc(inv.contact || '@saintsprintstudio')}</div></div>
<div class="r"><b>INVOICE</b><br>${esc(invNo(o))}<br><span class="muted">Date: ${esc(today())}${o.due ? `<br>Due: ${esc(o.due)}` : ''}</span></div></div>
<p><span class="muted">Bill to</span><br><b>${esc(o.customer || '')}</b>${o.contactName ? `<br>${esc(o.contactName)}` : ''}${o.email ? `<br>${esc(o.email)}` : ''}${o.phone ? `<br>${esc(o.phone)}` : ''}${o.shipAddress ? `<br>${esc(o.shipAddress)}` : ''}</p>
<table><tr><th>Item</th><th class="r">Qty</th><th class="r">Each</th><th class="r">Amount</th></tr>
<tr><td>${esc(ordTitle(o))}${o.size ? ` · ${esc(o.size)}` : ''}${o.finish ? ` · ${esc(o.finish)}` : ''}</td><td class="r">${qty || 1}</td><td class="r">${money(unit)}</td><td class="r">${money(total)}</td></tr>
${tax ? `<tr><td colspan="3" class="r">Tax (${num(inv.tax)}%)</td><td class="r">${money(tax)}</td></tr>` : ''}
<tr class="tot"><td colspan="3" class="r">Total</td><td class="r">${money(total + tax)}</td></tr></table>
${o.paid ? `<p class="paid">PAID${o.paidOn ? ` ${esc(o.paidOn)}` : ''}</p>` : inv.pay ? `<p><b>How to pay:</b> ${esc(inv.pay)}</p>` : ''}
<p class="muted">Thank you for your business.</p><button onclick="print()">Print / Save as PDF</button></body></html>`);
    w.document.close();
  }

  // ───────────────────────── Batch ─────────────────────────
  let bFiles = [], bResults = [], bPick = 0;
  const loadImg = (blob) => createImageBitmap(blob);
  const canvasOf = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
  const toBlob = (c) => new Promise((r) => c.toBlob(r, 'image/png'));
  const MAX_AREA = 16_000_000; // iPhone canvas limit is ~16.7 MP

  // Free cut-out for designs on a plain background: flood-fill from the edges, removing pixels close to the edge color
  function quickCut(c, tol) {
    const ctx = c.getContext('2d'), { width: w, height: h } = c, img = ctx.getImageData(0, 0, w, h), d = img.data;
    const corner = [[0, 0], [w - 1, 0], [0, h - 1], [w - 1, h - 1]].map(([x, y]) => (y * w + x) * 4);
    const bg = [0, 1, 2].map((k) => corner.reduce((s, i) => s + d[i + k], 0) / 4);
    const t2 = tol * tol * 3, seen = new Uint8Array(w * h), stack = [];
    const near = (i) => { const r = d[i * 4] - bg[0], g = d[i * 4 + 1] - bg[1], b = d[i * 4 + 2] - bg[2]; return d[i * 4 + 3] < 8 || r * r + g * g + b * b <= t2; };
    for (let x = 0; x < w; x++) stack.push(x, (h - 1) * w + x);
    for (let y = 0; y < h; y++) stack.push(y * w, y * w + w - 1);
    while (stack.length) {
      const i = stack.pop(); if (seen[i]) continue; seen[i] = 1;
      if (!near(i)) continue;
      d[i * 4 + 3] = 0;
      const x = i % w, y = (i - x) / w;
      if (x > 0) stack.push(i - 1); if (x < w - 1) stack.push(i + 1); if (y > 0) stack.push(i - w); if (y < h - 1) stack.push(i + w);
    }
    // soften the cut edge one pixel
    for (let i = 0; i < w * h; i++) if (d[i * 4 + 3] && ((i % w > 0 && !d[(i - 1) * 4 + 3]) || (i % w < w - 1 && !d[(i + 1) * 4 + 3]) || (i >= w && !d[(i - w) * 4 + 3]) || (i < w * (h - 1) && !d[(i + w) * 4 + 3]))) d[i * 4 + 3] = Math.min(d[i * 4 + 3], 150);
    ctx.putImageData(img, 0, 0); return c;
  }
  function reRatio(src, ratio, fit, pad) {
    const [rw, rh] = ratio.split(':').map(Number), want = rw / rh, have = src.width / src.height;
    let w, h;
    if (fit === 'crop') { if (have > want) { h = src.height; w = h * want; } else { w = src.width; h = w / want; } }
    else if (have > want) { w = src.width; h = w / want; } else { h = src.height; w = h * want; }
    const c = canvasOf(w, h), ctx = c.getContext('2d');
    if (fit !== 'crop' && pad !== 'clear') { ctx.fillStyle = pad; ctx.fillRect(0, 0, c.width, c.height); }
    ctx.drawImage(src, (c.width - src.width) / 2, (c.height - src.height) / 2);
    return c;
  }
  function enlarge(src, k) {
    const area = src.width * src.height, cap = Math.sqrt(MAX_AREA / area); k = Math.min(k, cap);
    let cur = src;
    while (k > 1.01) {
      const step = Math.min(2, k), c = canvasOf(cur.width * step, cur.height * step), ctx = c.getContext('2d');
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; ctx.drawImage(cur, 0, 0, c.width, c.height); cur = c; k /= step;
    }
    return cur;
  }
  function renderBatchIn() {
    if (bPick >= bFiles.length) bPick = 0;
    $('bIn').innerHTML = bFiles.map((f, i) => `<span class="${i === bPick ? 'picked' : ''}"><img src="${URL.createObjectURL(f)}" alt="" data-bpick="${i}"><b data-brm="${i}">✕</b></span>`).join('');
  }
  // Quick presets: one tap sets the options below (then Preview or Run)
  $('bQuick').addEventListener('click', (e) => {
    const b = e.target.closest('[data-bq]'); if (!b) return;
    const q = b.dataset.bq;
    $('bBg').value = q === 'cut' || q === 'all' ? ($('bBg').value || 'quick') : '';
    $('bUp').value = q === 'up' || q === 'all' ? '2' : '1';
    $('bRatio').value = q === 'mylar' || q === 'all' ? '4:5' : '';
    [...$('bQuick').querySelectorAll('button')].forEach((x) => x.classList.toggle('on', x === b));
    $('bSt').textContent = `${b.textContent.trim()} is set below. ${bFiles.length ? 'Tap Preview to check one, or Run batch.' : 'Add images, then Preview or Run batch.'}`;
  });
  $('bAdd').onclick = () => $('bFile').click();
  $('bFile').onchange = (e) => { bFiles.push(...[...e.target.files].filter((f) => f.type.startsWith('image/'))); e.target.value = ''; renderBatchIn(); $('bSt').textContent = `${bFiles.length} image(s) ready.`; };
  $('bIn').addEventListener('click', (e) => { const b = e.target.closest('[data-brm]'); if (b) { bFiles.splice(+b.dataset.brm, 1); renderBatchIn(); return; } const p = e.target.closest('[data-bpick]'); if (p) { bPick = +p.dataset.bpick; renderBatchIn(); } });
  $('bClear').onclick = () => { bFiles = []; bResults = []; renderBatchIn(); $('bOut').innerHTML = ''; $('bDlRow').hidden = true; $('bSt').textContent = ''; };
  const opts = () => ({ bg: $('bBg').value, ratio: $('bRatio').value, fit: $('bFit').value, pad: $('bPad').value, up: num($('bUp').value, 1), tol: num($('bTol').value, 40) });
  async function processOne(f, o, i = 0) {
    let blob = f;
    if (o.bg === 'ai') {
      const path = await putFile(`batch/in-${Date.now()}-${i}.png`, f);
      const j = await studioCall('/shadow/image-cutout', { path });
      blob = await (await fetch(j.url)).blob();
    }
    const bmp = await loadImg(blob);
    let c = canvasOf(bmp.width, bmp.height); c.getContext('2d').drawImage(bmp, 0, 0);
    if (o.bg === 'quick') c = quickCut(c, o.tol);
    if (o.ratio) c = reRatio(c, o.ratio, o.fit, o.pad);
    if (o.up > 1) c = enlarge(c, o.up);
    const out = await toBlob(c), name = `${f.name.replace(/\.[^.]+$/, '')}${o.bg ? '-cut' : ''}${o.ratio ? `-${o.ratio.replace(':', 'x')}` : ''}${o.up > 1 ? `-${o.up}x` : ''}.png`;
    return { name, blob: new File([out], name, { type: 'image/png' }), w: c.width, h: c.height, src: f };
  }

  // Before / after: drag the slider to compare, then save the PNG
  function compare(r) {
    let m = $('bCmp');
    if (!m) {
      document.body.insertAdjacentHTML('beforeend', `<div id="bCmp" class="cmp"><div class="cmpbox"><div class="cmpbar"><b id="cmpT"></b><button class="ghost" id="cmpX">✕</button></div>
        <div class="chips" id="cmpMode"><button data-cm="slide" class="on">Slider</button><button data-cm="before">Before</button><button data-cm="after">After</button></div>
        <div class="cmpstage" id="cmpStage"><img id="cmpA" alt="before"><img id="cmpB" alt="after"><span class="cmpl">BEFORE</span><span class="cmpr">AFTER</span></div>
        <input type="range" id="cmpR" min="0" max="100" value="50">
        <div class="chips" id="cmpBg"><span class="t">Check it on:</span><button data-cb="check" class="on">Checker</button><button data-cb="#fff">White</button><button data-cb="#000">Black</button><button data-cb="#d24a6c">Color</button></div>
        <div class="t" id="cmpInfo"></div>
        <div class="btns"><button class="primary" id="cmpSave">⬇ Save PNG</button><button class="ghost" id="cmpUse" hidden>Looks good: run the whole batch</button></div>
        <div class="t">On iPhone pick <b>Save to Files</b> in the share sheet to keep the exact transparent PNG (Photos keeps it too, but shows it on a solid background).</div></div></div>`);
      m = $('bCmp');
      const set = (v) => { $('cmpB').style.clipPath = `inset(0 0 0 ${v}%)`; $('cmpA').style.clipPath = `inset(0 ${100 - v}% 0 0)`; $('cmpStage').style.setProperty('--cut', `${v}%`); };
      $('cmpR').oninput = (e) => set(e.target.value);
      $('cmpX').onclick = () => { m.hidden = true; };
      $('cmpMode').onclick = (e) => { const b = e.target.closest('[data-cm]'); if (!b) return; [...$('cmpMode').children].forEach((x) => x.classList.toggle('on', x === b)); const v = { slide: $('cmpR').value, before: 100, after: 0 }[b.dataset.cm]; $('cmpR').hidden = b.dataset.cm !== 'slide'; set(v); };
      $('cmpBg').onclick = (e) => { const b = e.target.closest('[data-cb]'); if (!b) return; [...$('cmpBg').querySelectorAll('button')].forEach((x) => x.classList.toggle('on', x === b)); $('cmpStage').style.background = b.dataset.cb === 'check' ? '' : b.dataset.cb; };
      m.dataset.set = '1'; compare.set = set;
    }
    m.hidden = false;
    $('cmpA').src = URL.createObjectURL(r.src); $('cmpB').src = URL.createObjectURL(r.blob);
    $('cmpT').textContent = r.name; $('cmpR').value = 50; $('cmpR').hidden = false; compare.set(50);
    [...$('cmpMode').children].forEach((x) => x.classList.toggle('on', x.dataset.cm === 'slide'));
    createImageBitmap(r.src).then((b) => { $('cmpInfo').textContent = `Before ${b.width}×${b.height} → after ${r.w}×${r.h} PNG${$('bBg').value ? ' with transparent background' : ''}.`; }).catch(() => {});
    $('cmpSave').onclick = () => window.saveBlob(r.blob, r.name);
    $('cmpUse').hidden = !r.preview; $('cmpUse').onclick = () => { m.hidden = true; $('bGo').click(); };
  }

  $('bPrev').onclick = async () => {
    if (!bFiles.length) { note('Add images first.'); return; }
    const o = opts(); if (!o.bg && !o.ratio && o.up === 1) { note('Pick at least one thing to change.'); return; }
    if (o.bg === 'ai' && !confirm('An AI preview costs about $0.10. Go?')) return;
    const b = $('bPrev'); b.disabled = true; $('bSt').textContent = `Previewing ${bFiles[bPick]?.name || ''}…`;
    try { const r = await processOne(bFiles[bPick] || bFiles[0], o); r.preview = true; compare(r); $('bSt').textContent = 'Preview ready. Happy with it? Run the whole batch.'; }
    catch (err) { $('bSt').textContent = `Preview didn't work: ${err.message}`; }
    b.disabled = false;
  };

  $('bGo').onclick = async () => {
    if (!bFiles.length) { note('Add images first.'); return; }
    const { bg, ratio, up } = opts();
    if (!bg && !ratio && up === 1) { note('Pick at least one thing to change.'); return; }
    if (bg === 'ai' && !confirm(`AI cut-out costs about $0.10 per image on your OpenAI key (${bFiles.length} images ≈ $${(bFiles.length * 0.1).toFixed(2)}). Go?`)) return;
    const go = $('bGo'); go.disabled = true; bResults = []; $('bOut').innerHTML = ''; $('bDlRow').hidden = true;
    for (const [i, f] of bFiles.entries()) {
      $('bSt').textContent = `Working on ${i + 1} of ${bFiles.length}…`;
      try {
        const r = await processOne(f, opts(), i);
        bResults.push(r);
        $('bOut').insertAdjacentHTML('beforeend', `<span class="bres"><img src="${URL.createObjectURL(r.blob)}" alt="" data-bdl="${bResults.length - 1}"><i>${r.w}×${r.h}</i></span>`);
      } catch (err) { $('bOut').insertAdjacentHTML('beforeend', `<span class="t">✕ ${esc(f.name)}: ${esc(err.message)}</span>`); }
    }
    $('bSt').textContent = `Done: ${bResults.length} of ${bFiles.length}. Tap one to compare before/after and save it, or download all.`;
    $('bDlRow').hidden = !bResults.length; go.disabled = false;
  };
  $('bOut').addEventListener('click', (e) => { const im = e.target.closest('[data-bdl]'); if (im) compare(bResults[+im.dataset.bdl]); });
  $('bZip').onclick = async () => { const z = await window.makeZip(bResults.map((r) => ({ name: r.name, blob: r.blob }))); window.saveBlob(z, `batch-${today()}.zip`); };

  // ───────────────────────── Ads ─────────────────────────
  let ads = [];
  async function loadAds() { try { ads = await items('ads'); } catch { ads = []; } renderAds(); }
  function renderAds() {
    const ran = ads.filter((a) => num(a.spend) > 0), spend = ran.reduce((s, a) => s + num(a.spend), 0), msgs = ran.reduce((s, a) => s + num(a.messages), 0);
    const cpm = (a) => (num(a.messages) > 0 ? num(a.spend) / num(a.messages) : null);
    const best = [...ran].filter((a) => cpm(a) !== null).sort((x, y) => cpm(x) - cpm(y))[0];
    $('adStats').innerHTML = `<div class="stat"><b>Spent</b><span>${money(spend)}</span><i>${ran.length} ads</i></div><div class="stat"><b>Messages</b><span>${msgs}</span><i>${msgs ? `${money(spend / msgs)} each` : '—'}</i></div>${best ? `<div class="stat"><b>Best ad</b><span>${money(cpm(best))}</span><i>per message · ${esc((best.headline || best.caption || '').slice(0, 40))}</i></div>` : ''}`;
    $('adList').innerHTML = ads.length ? ads.slice(0, 40).map((a) => `<div class="row2"><span style="min-width:0"><b>${esc(a.headline || (a.caption || 'Ad').slice(0, 50))}</b><div class="t">${esc(a.date || '')} · ${esc(a.where || '')}${a.draft ? ' · DRAFT' : ` · ${money(a.spend)} → ${num(a.messages)} msgs${cpm(a) !== null ? ` (${money(cpm(a))} each)` : ''}${a.reach ? ` · reach ${num(a.reach).toLocaleString()}` : ''}`}</div></span><span class="acts"><button class="ghost" data-addel="${a.id}" title="Delete">🗑</button></span></div>`).join('') : '<div class="t">No ads logged yet.</div>';
  }
  $('adList').addEventListener('click', async (e) => { const b = e.target.closest('[data-addel]'); if (!b) return; if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Tap again'; return; } await delItem(b.dataset.addel); loadAds(); });
  $('adSave').onclick = async () => {
    const caption = $('adCap').value.trim(), headline = $('adHead').value.trim();
    if (!caption && !headline) { note('Add the headline or caption.'); return; }
    await addItem('ads', { date: $('adDate').value || today(), where: $('adWhere').value, spend: num($('adSpend').value), reach: num($('adReach').value), messages: num($('adMsgs').value), headline, caption, notes: $('adNotes').value.trim() });
    ['adSpend', 'adReach', 'adMsgs', 'adHead', 'adCap', 'adNotes'].forEach((id) => { $(id).value = ''; });
    note('Ad saved.'); loadAds();
  };
  let lastAds = [];
  $('awGo').onclick = async () => {
    const b = $('awGo'); b.disabled = true; $('awSt').textContent = 'Writing… (about 20 s)'; $('awOut').innerHTML = '';
    try {
      const j = await studioCall('/shadow/ads-write', { product: $('awProduct').value.trim(), offer: $('awOffer').value.trim(), audience: $('awAud').value.trim() });
      lastAds = j.ads;
      $('awSt').textContent = j.learnedFrom ? `Learned from ${j.learnedFrom} of your past ads.` : 'No past results yet, so these are a starting point. Log results to make the next ones sharper.';
      $('awOut').innerHTML = j.ads.map((a, i) => `<div class="adc"><div class="t">${esc(a.angle || '')}</div><b>${esc(a.headline || '')}</b><p>${esc(a.primary || '')}</p><div class="t">Button: ${esc(a.cta || 'Send message')} · Picture: ${esc(a.image_idea || '')}</div><div class="t">${esc(a.why || '')}</div><div class="btns"><button class="ghost" data-awcopy="${i}">Copy</button><button class="ghost" data-awdraft="${i}">Save as draft</button></div></div>`).join('')
        + (j.tips?.length ? `<div class="t">${j.tips.map((t) => `• ${esc(t)}`).join('<br>')}</div>` : '');
    } catch (err) { $('awSt').textContent = `Didn't work: ${err.message}`; }
    b.disabled = false;
  };
  $('awOut').addEventListener('click', async (e) => {
    const c = e.target.closest('[data-awcopy]'), d = e.target.closest('[data-awdraft]');
    const a = lastAds[+(c || d)?.dataset[c ? 'awcopy' : 'awdraft']]; if (!a) return;
    if (c) { const txt = `${a.headline}\n\n${a.primary}`; (navigator.clipboard?.writeText(txt) || Promise.reject()).then(() => note('Copied.')).catch(() => note(txt)); }
    if (d) { await addItem('ads', { date: today(), where: 'Instagram', spend: 0, messages: 0, headline: a.headline, caption: a.primary, notes: `Picture: ${a.image_idea || ''}`, draft: true }); note('Saved as a draft. Add spend and messages when it has run.'); loadAds(); }
  });

  window.extraLoad = () => { loadOrders(); loadAds(); $('adDate').value = today(); };
})();
