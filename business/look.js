// Part of the Dec 27 2026 look, loaded by every app. Source: style/look/look.js in The-Net (run style/look/build.mjs after a change).
// Turns each app's own tab buttons into the bottom bar (same buttons, same clicks) and gives them icons.
(() => {
  const I = { gigs: 'M4 5h16v15H4zM8 3v4M16 3v4M8 13l3 3 5-6', chrome: 'M3 9v6M6 6v12M18 6v12M21 9v6M6 12h12', grub: 'M7 3v18M4 3v5a3 3 0 0 0 6 0V3M17 21v-7M17 14c-3-1-3-9 0-11z', eddies: 'M12 3v18M16.500 7.500C15.500 6 14 5.500 12 5.500c-6 0-6 6 0 6.500s6 6.500 0 6.500c-2 0-3.500-.500-4.500-2', net: 'M3 17l5-6 4 3 8-9M15 5h5v5',
    home: 'M4 11l8-7 8 7v9H4zM10 20v-6h4v6', exchange: 'M4 8h15l-4-4M20 16H5l4 4', session: 'M7 4l12 8-12 8z', history: 'M12 7v5l3 3M4 12a8 8 0 1 0 3-6L4 8M4 4v4h4',
    quote: 'M5 3h14v18H5zM8 7h8M8 12h2M14 12h2M8 16h2M14 16h2', library: 'M12 3l8 4.500v9L12 21l-8-4.500v-9zM4 7.500l8 4.500 8-4.500M12 12v9', models: 'M4 14h16v6H4zM8 14V9h8v5M12 9V4', supplies: 'M4 8h16v12H4zM3 4h18v4H3zM9 12h6', proofs: 'M5 13l4 4L19 7M4 21h16', ideas: 'M9 18h6M10 21h4M8 15a6 6 0 1 1 8 0z', names: 'M4 5h9l7 7-8 8-8-8zM8.500 9h.01', images: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15 9h.01', orders: 'M6 8h12l1 12H5zM9 8a3 3 0 0 1 6 0', batch: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z', ads: 'M4 10v4h4l8 5V5l-8 5zM19 9v6' };
  const pic = (p) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='#000' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'><path d='${p}'/></svg>`)}")`;
  const app = document.documentElement.dataset.look, key = (b) => (b.dataset.tab || b.dataset.v || b.lastChild?.textContent || '').trim().toLowerCase().replace('the net', 'net');
  // Shadow: tap a card's title to minimize or open it. The choice is remembered.
  if (app === 'shadow') {
    let shut; try { shut = JSON.parse(localStorage.getItem('shadow-shut-cards')) || {}; } catch { shut = {}; }
    document.querySelectorAll('.grid .card').forEach((card) => { const h = card.querySelector('h2'); if (!h || h.classList.contains('fold')) return; const name = h.firstChild.textContent.trim(), nm = document.createElement('span'), c = document.createElement('button'); nm.className = 'nm'; nm.textContent = name; h.firstChild.replaceWith(nm); c.className = 'chev'; c.type = 'button'; h.append(c); h.classList.add('fold');
      const set = (v) => { card.classList.toggle('shut', v); c.setAttribute('aria-expanded', String(!v)); c.setAttribute('aria-label', `${v ? 'Open' : 'Minimize'} ${name}`); }; set(!!shut[name]);
      h.addEventListener('click', (e) => { if (e.target.closest('button,a,input') && !e.target.closest('.chev')) return; shut[name] = !shut[name]; set(shut[name]); try { localStorage.setItem('shadow-shut-cards', JSON.stringify(shut)); } catch { /* full */ } }); });
  }
  if (app === 'brain-dance' || app === 'shadow' || /chart|intel/.test(document.documentElement.dataset.page)) return;
  const bar = () => document.querySelector(app === 'black-wall' ? 'nav#tabs' : app === 'planner' ? 'nav.tabs' : '.tabs');
  const dress = () => { const t = bar(); if (!t || t.classList.contains('look-dock')) return; t.classList.add('look-dock'); t.querySelectorAll('button').forEach((b) => { b.style.setProperty('--ic', pic(I[key(b)] || I.home)); });
    if (app === 'print-studio') { const mid = (b, s) => b && t.scrollTo({ left: b.offsetLeft - t.clientWidth / 2 + b.offsetWidth / 2, behavior: s }); t.addEventListener('click', (e) => mid(e.target.closest('button'), 'smooth')); setTimeout(() => mid(t.querySelector('.active'), 'auto'), 300); } };
  dress(); new MutationObserver(dress).observe(document.body, { childList: true, subtree: true });
})();
