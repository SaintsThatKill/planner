// Saves any crash or failed promise in this app to the database (items, collection "app_errors"), so problems
// show up in the planner's "App errors" card without screenshots. Shared by the planner, Shadow and Studio.
(function () {
  if (window.__errReport) return; window.__errReport = true;
  var APP = (document.currentScript && document.currentScript.dataset.app) || 'Planner';
  var SB = 'https://jqxwcpaupnofrkekytwy.supabase.co', KEY = 'sb_publishable_MLQde35CyY1kRCBNNVFW0g_1FMxO4bg';
  var QUEUE = 'error-queue', seen = {}, sent = 0;
  var IGNORE = /ResizeObserver|Script error\.?$|AbortError|The user aborted|Load failed|NetworkError|Failed to fetch|cancelled|play\(\) request was interrupted|NotAllowedError/i;
  function token() { try { return JSON.parse(localStorage.getItem('planner-session') || 'null'); } catch (e) { return null; } }
  function queue() { try { return JSON.parse(localStorage.getItem(QUEUE) || '[]'); } catch (e) { return []; } }
  function save(q) { try { localStorage.setItem(QUEUE, JSON.stringify(q.slice(-20))); } catch (e) { /* full */ } }
  function flush() {
    var s = token(), q = queue();
    if (!s || !s.access_token || !q.length) return;
    if (s.expires_at && s.expires_at * 1000 < Date.now()) return; // the app refreshes the session; try again later
    fetch(SB + '/rest/v1/items', {
      method: 'POST',
      headers: { apikey: KEY, Authorization: 'Bearer ' + s.access_token, 'Content-Type': 'application/json', Prefer: 'return=minimal' },
      body: JSON.stringify(q.map(function (d) { return { collection: 'app_errors', data: d }; })),
    }).then(function (r) { if (r.ok) save([]); }).catch(function () { /* offline: keep the queue */ });
  }
  function report(msg, stack, where) {
    msg = String(msg || 'Unknown error').slice(0, 300);
    if (IGNORE.test(msg) || seen[msg] || sent >= 15) return;
    seen[msg] = 1; sent++;
    var q = queue();
    q.push({ app: APP, message: msg, stack: String(stack || '').split('\n').slice(0, 6).join('\n').slice(0, 900), where: where || location.pathname + location.hash, at: new Date().toISOString(), ua: navigator.userAgent.slice(0, 160), status: 'new' });
    save(q); setTimeout(flush, 1500);
  }
  window.addEventListener('error', function (e) {
    if (e.target && e.target !== window && !/^(SCRIPT|LINK)$/.test(e.target.tagName || '')) return; // broken images etc. aren't crashes
    report(e.message || (e.target && e.target.src ? 'Failed to load ' + e.target.src : ''), e.error && e.error.stack, e.filename ? e.filename.split('/').pop() + ':' + e.lineno : ''); }, true);
  window.addEventListener('unhandledrejection', function (e) { var r = e.reason || {}; report(r.message || r, r.stack, 'promise'); });
  window.reportAppError = function (msg, extra) { report(msg, extra && extra.stack, extra && extra.where); };
  setTimeout(flush, 4000); setInterval(flush, 60000);
})();
