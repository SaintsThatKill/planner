// Shadow lock-screen / home-screen widget for the free Scriptable app.
// 1. Install "Scriptable" from the App Store.  2. New script → paste this.  3. Put your Shadow key below.
// 4. Long-press the lock screen → Customize → Lock Screen → add a Scriptable widget → pick this script.
//    (Home screen works too: add a small or medium Scriptable widget.)
const KEY = 'PASTE_YOUR_SHADOW_KEY_HERE';
const API = 'https://the-net-production-5ad6b4b8.up.railway.app/shadow/widget';

const req = new Request(API);
req.headers = { 'X-Shadow-Key': KEY };
let d = null;
try { d = await req.loadJSON(); } catch (e) { d = null; }

const w = new ListWidget();
const lock = config.widgetFamily && config.widgetFamily.startsWith('accessory');
const rose = new Color('#e8a598'), red = new Color('#ff3a46'), dim = new Color('#a8918c');
if (!lock) { w.backgroundColor = new Color('#030202'); w.setPadding(12, 12, 12, 12); }
w.refreshAfterDate = new Date(Date.now() + 15 * 60 * 1000);

if (!d || d.error) {
  const t = w.addText(d && d.error ? 'Shadow: bad key' : 'Shadow: offline');
  t.font = Font.mediumSystemFont(12);
} else if (config.widgetFamily === 'accessoryInline') {
  w.addText(`💧${d.water}/${d.goal} · 🤖 ${d.bots >= 0 ? '+' : ''}$${d.bots}`);
} else if (config.widgetFamily === 'accessoryCircular') {
  const t = w.addText(`💧\n${Math.round((d.water / d.goal) * 100)}%`); t.font = Font.boldSystemFont(13); t.centerAlignText();
} else {
  const head = w.addText(lock ? 'SHADOW' : `SHADOW · ${d.mood}`); head.font = Font.boldMonospacedSystemFont(lock ? 10 : 11); if (!lock) head.textColor = rose;
  const water = w.addText(`💧 ${d.water}/${d.goal} oz${d.streaks ? ` · 🔥${d.streaks.water}` : ''}`); water.font = Font.mediumSystemFont(lock ? 11 : 13); if (!lock) water.textColor = Color.white();
  const gig = w.addText(`📌 ${d.nextGig || 'No gigs due'}${d.late ? ` (${d.late} late)` : ''}`); gig.font = Font.systemFont(lock ? 11 : 12); gig.lineLimit = 1; if (!lock) gig.textColor = d.late ? red : Color.white();
  const bots = w.addText(`🤖 ${d.bots >= 0 ? '+' : '-'}$${Math.abs(d.bots).toFixed(2)} paper · 24h`); bots.font = Font.systemFont(lock ? 11 : 12); if (!lock) bots.textColor = dim;
}
w.url = 'https://saintsthatkill.github.io/planner/shadow/';
Script.setWidget(w);
if (!config.runsInWidget) await w.presentMedium();
Script.complete();
