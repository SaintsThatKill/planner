// Zoom an image inside a box: pinch with two fingers, drag in any direction,
// double-tap to zoom in/out, mouse wheel, and − / + / Fit buttons.
// Usage: const z = makeZoom(boxElement, imgElement); z.reset();
function makeZoom(box, el) {
  const MIN = 1, MAX = 8;
  let s = 1, x = 0, y = 0, start = null, lastTap = { t: 0, x: 0, y: 0 }, moved = false;
  const pts = new Map();
  box.classList.add('zbox');
  el.classList.add('zimg');
  el.draggable = false;

  const ctl = document.createElement('div');
  ctl.className = 'zctl';
  ctl.innerHTML = '<button type="button" data-z="out" aria-label="Zoom out">−</button><span class="zpct">100%</span><button type="button" data-z="in" aria-label="Zoom in">+</button><button type="button" data-z="fit" aria-label="Fit to screen">Fit</button>';
  box.appendChild(ctl);
  const pct = ctl.querySelector('.zpct');

  const rel = (e) => { const r = box.getBoundingClientRect(); return { x: e.clientX - (r.left + r.width / 2), y: e.clientY - (r.top + r.height / 2) }; };
  const clamp = () => {
    if (s <= 1) { x = 0; y = 0; return; }
    const r = box.getBoundingClientRect();
    const mx = Math.max(0, (el.offsetWidth * s - r.width) / 2) + 40, my = Math.max(0, (el.offsetHeight * s - r.height) / 2) + 40;
    x = Math.min(mx, Math.max(-mx, x)); y = Math.min(my, Math.max(-my, y));
  };
  const apply = (smooth) => {
    clamp();
    el.style.transition = smooth ? 'transform .18s ease-out' : 'none';
    el.style.transform = `translate(${x}px, ${y}px) scale(${s})`;
    pct.textContent = `${Math.round(s * 100)}%`;
    box.classList.toggle('zoomed', s > 1.01);
  };
  // zoom to a new scale while keeping the point (px, py) under the finger
  const zoomAt = (ns, px = 0, py = 0, smooth) => {
    ns = Math.min(MAX, Math.max(MIN, ns));
    x = px - (px - x) * (ns / s); y = py - (py - y) * (ns / s); s = ns;
    apply(smooth);
  };
  const reset = () => { s = 1; x = 0; y = 0; apply(); };

  ctl.addEventListener('click', (e) => {
    const b = e.target.closest('[data-z]'); if (!b) return;
    e.stopPropagation();
    if (b.dataset.z === 'in') zoomAt(s * 1.5, 0, 0, true);
    else if (b.dataset.z === 'out') zoomAt(s / 1.5, 0, 0, true);
    else { s = 1; x = 0; y = 0; apply(true); }
  });
  ctl.addEventListener('pointerdown', (e) => e.stopPropagation());

  const begin = () => {
    const p = [...pts.values()];
    if (p.length >= 2) {
      const mid = { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 };
      start = { pinch: true, d: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) || 1, s, x, y, mid };
    } else if (p.length === 1) start = { pinch: false, px: p[0].x, py: p[0].y, x, y };
    else start = null;
  };
  box.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    box.setPointerCapture?.(e.pointerId);
    pts.set(e.pointerId, rel(e)); moved = false; begin();
  });
  box.addEventListener('pointermove', (e) => {
    if (!pts.has(e.pointerId) || !start) return;
    pts.set(e.pointerId, rel(e));
    const p = [...pts.values()];
    if (start.pinch && p.length >= 2) {
      const d = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y), mid = { x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 };
      const ns = Math.min(MAX, Math.max(MIN, start.s * (d / start.d)));
      // keep the spot between the fingers under the fingers, and follow them as they slide
      x = mid.x - (start.mid.x - start.x) * (ns / start.s); y = mid.y - (start.mid.y - start.y) * (ns / start.s); s = ns;
      moved = true; apply();
    } else if (!start.pinch && s > 1) {
      const dx = p[0].x - start.px, dy = p[0].y - start.py;
      if (Math.abs(dx) + Math.abs(dy) > 3) moved = true;
      x = start.x + dx; y = start.y + dy; apply();
    }
  });
  const end = (e) => {
    if (!pts.has(e.pointerId)) return;
    const here = pts.get(e.pointerId); pts.delete(e.pointerId);
    if (!pts.size && !moved && e.type === 'pointerup') {   // double-tap: zoom in there, or back out
      const now = Date.now();
      if (now - lastTap.t < 320 && Math.hypot(here.x - lastTap.x, here.y - lastTap.y) < 30) { s > 1.01 ? zoomAt(1, 0, 0, true) : zoomAt(2.5, here.x, here.y, true); lastTap.t = 0; }
      else lastTap = { t: now, x: here.x, y: here.y };
    }
    begin();
  };
  box.addEventListener('pointerup', end);
  box.addEventListener('pointercancel', end);
  box.addEventListener('wheel', (e) => { e.preventDefault(); const p = rel(e); zoomAt(s * Math.exp(-e.deltaY / 300), p.x, p.y); }, { passive: false });
  ['gesturestart', 'gesturechange'].forEach((t) => box.addEventListener(t, (e) => e.preventDefault()));
  el.addEventListener('load', reset);
  apply();
  return { reset, zoomIn: () => zoomAt(s * 1.5, 0, 0, true), zoomOut: () => zoomAt(s / 1.5, 0, 0, true), get scale() { return s; } };
}
