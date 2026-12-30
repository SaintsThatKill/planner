// Brain Dance · authorized media importer: decision logic (prepared, NOT loaded by index.html yet).
// Authorized page imports use only the paired private Mac.
// owns or is licensed to download are saved for offline play. Nothing here bypasses a platform's restrictions.
// Pure functions only: no network, storage, upload or ffmpeg here. The page does the I/O after each check passes.

// Platform families: the domain and every subdomain of it, plus their media CDNs. Never downloadable, whatever the path.
const PLATFORM_DOMAINS = {
  youtube: ['youtube.com', 'youtu.be', 'youtube-nocookie.com', 'youtube.googleapis.com', 'ytimg.com', 'googlevideo.com'],
  tiktok: ['tiktok.com', 'tiktokv.com', 'tiktokcdn.com', 'tiktokcdn-us.com', 'byteoversea.com', 'ibytedtos.com', 'muscdn.com'],
  instagram: ['instagram.com', 'instagr.am', 'cdninstagram.com', 'fbcdn.net', 'facebook.com', 'fb.watch'],
};
// Hosts whose links we turn into an official embed. Every other platform host or alias is rejected.
const EMBED_HOSTS = {
  youtube: ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtu.be'],
  tiktok: ['tiktok.com', 'www.tiktok.com', 'm.tiktok.com'],
  instagram: ['instagram.com', 'www.instagram.com'],
};
const MEDIA_EXT = /\.(mp3|m4a|aac|wav|flac|ogg|opus|mp4|m4v|mov|webm|mkv)$/i;
const MEDIA_TYPE = /^(audio|video)\/[\w.+-]+$/i;

// Lowercase, strip trailing dots; reject IP literals, credentials and odd ports (no LAN/private fetches).
export function normalizeHost(u) {
  const host = u.hostname.toLowerCase().replace(/\.+$/, '');
  if (!host || host.startsWith('[') || /^\d+(\.\d+){3}$/.test(host) || !host.includes('.')) return null;
  if (u.username || u.password || (u.port && u.port !== '443')) return null;
  return host;
}
const inDomain = (host, d) => host === d || host.endsWith(`.${d}`);
export function platformOf(host) {
  for (const [platform, domains] of Object.entries(PLATFORM_DOMAINS)) if (domains.some((d) => inDomain(host, d))) return platform;
  return null;
}

function youtubeId(u, host) {
  if (host === 'youtu.be') return u.pathname.slice(1).split('/')[0] || null;
  if (u.pathname === '/watch') return u.searchParams.get('v');
  const m = u.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{6,})/); return m ? m[1] : null;
}
const validId = (id) => typeof id === 'string' && /^[\w-]{6,64}$/.test(id);

// → { action: 'embed' | 'download' | 'reject', platform, embedUrl?, reason, needsConfirm? }
export function classifyLink(raw) {
  let u; try { u = new URL(String(raw).trim()); } catch { return { action: 'reject', reason: 'not a link' }; }
  if (u.protocol !== 'https:') return { action: 'reject', reason: 'only https links' };
  const host = normalizeHost(u);
  if (!host) return { action: 'reject', reason: 'unsupported host' };
  const platform = platformOf(host);
  if (platform) {
    // Never an extension fallback for a platform family: embed from an exact supported host, otherwise reject.
    if (!EMBED_HOSTS[platform].includes(host)) return { action: 'reject', platform, reason: 'unsupported link for this platform (embed only)' };
    let embedUrl = null;
    if (platform === 'youtube') { const id = youtubeId(u, host); embedUrl = validId(id) ? `https://www.youtube-nocookie.com/embed/${id}` : null; }
    if (platform === 'tiktok') { const m = u.pathname.match(/^\/@[\w.-]+\/video\/(\d{6,25})\/?$/); embedUrl = m ? `https://www.tiktok.com/embed/v2/${m[1]}` : null; }
    if (platform === 'instagram') { const m = u.pathname.match(/^\/(p|reel|tv)\/([\w-]{5,64})\/?$/); embedUrl = m ? `https://www.instagram.com/${m[1]}/${m[2]}/embed` : null; }
    return { action: embedUrl ? 'embed' : 'reject', platform, embedUrl,
      reason: embedUrl ? 'official embed only: plays online, no download or audio extraction' : 'unrecognized link for this platform' };
  }
  if (MEDIA_EXT.test(u.pathname)) return { action: 'download', platform: 'direct', reason: 'direct file link: import only if you own it or are licensed to download it', needsConfirm: true };
  return { action: 'reject', platform: 'other', reason: 'not a direct media file or a supported platform link' };
}

// Before any fetch: a direct link, Saint's explicit rights statement and a confirmation tap.
export function authorizeFetch(raw, { rights, confirmed } = {}) {
  const c = classifyLink(raw);
  if (c.action !== 'download') return { ok: false, reason: c.action === 'embed' || !['direct', 'other', undefined].includes(c.platform) ? 'platform links are embed-only, never downloaded' : c.reason };
  if (!['own', 'licensed', 'own-or-licensed'].includes(rights)) return { ok: false, reason: 'say whether you own the file or are licensed to download it' };
  if (confirmed !== true) return { ok: false, reason: 'confirm the import' };
  return { ok: true, fetch: { url: String(raw).trim(), redirect: 'follow', credentials: 'omit' }, provenance: { url: String(raw).trim(), rights } };
}

// After the response headers arrive, before reading the body or saving. A redirect is allowed only to another direct https
// file host (e.g. Dropbox dl=1 → dl.dropboxusercontent.com), never to a platform. The type must be audio/video, or a generic
// binary type with a media file extension. A missing size is allowed only because the caller stops reading at maxBytes.
const GENERIC_TYPE = /^(application\/octet-stream|binary\/octet-stream|application\/binary)$/i;
export function checkResponse({ requestedUrl, finalUrl, status, contentType, contentLength }, { maxBytes }) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) throw new TypeError('maxBytes is required');
  if (status !== 200) return { ok: false, reason: `the server answered ${status}` };
  if (finalUrl && finalUrl !== requestedUrl && classifyLink(finalUrl).action !== 'download') return { ok: false, reason: 'the link redirects somewhere that is not a direct file' };
  const type = String(contentType ?? '').split(';')[0].trim();
  let path = ''; try { path = new URL(finalUrl || requestedUrl).pathname; } catch { /* checked above */ }
  if (!MEDIA_TYPE.test(type) && !(GENERIC_TYPE.test(type) && MEDIA_EXT.test(path))) return { ok: false, reason: 'that link is not an audio or video file' };
  if (contentLength == null || contentLength === '') return { ok: true, bytes: null };
  const n = Number(contentLength);
  if (!Number.isSafeInteger(n) || n <= 0) return { ok: false, reason: 'the file size is invalid' };
  if (n > maxBytes) return { ok: false, reason: 'the file is too large for this phone' };
  return { ok: true, bytes: n };
}

// Option A (no converter): what Brain Dance can save from a direct link, and how. Song = sound only; video = the file as-is.
const AUDIO_TYPES = { mp3: 'audio/mpeg', m4a: 'audio/mp4', aac: 'audio/aac', wav: 'audio/wav', flac: 'audio/flac' };
const VIDEO_TYPES = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime' };
export function linkFile(urlStr, as) {
  let seg = 'download'; try { seg = decodeURIComponent(new URL(urlStr).pathname.split('/').pop() || 'download'); } catch { /* fallback */ }
  const m = seg.match(/^(.*?)\.([a-z0-9]{2,4})$/i); const stem = (m ? m[1] : seg).replace(/[^\w .()&'-]+/g, ' ').trim().slice(0, 80) || 'Imported', ext = (m?.[2] || '').toLowerCase();
  if (!AUDIO_TYPES[ext] && !VIDEO_TYPES[ext]) return { ok: false, reason: `.${ext || '?'} files can't play on iPhone without converting, which this version doesn't do` };
  if (as === 'video') return VIDEO_TYPES[ext] ? { ok: true, name: `${stem}.${ext}`, type: VIDEO_TYPES[ext] } : { ok: false, reason: "that's an audio file: choose Song" };
  // Song from a video file: same bytes saved as a song (iPhone plays the sound of MP4/MOV), no conversion.
  return AUDIO_TYPES[ext] ? { ok: true, name: `${stem}.${ext}`, type: AUDIO_TYPES[ext] } : { ok: true, name: `${stem}.m4a`, type: 'audio/mp4', fromVideo: true };
}

// Page links never use the generic file fetch. Private helper imports require explicit rights.
// file for a pasted link (#32, ROADMAP §13); these are fallback instructions only, never counted as an import.
export const PLATFORM_HELP = {


  instagram: "Instagram links can't be imported here: Brain Dance has no official way to download a file from an Instagram link. For your own posts, Instagram's Download your information gives you the files; then use ＋ Add.",
};
export const LINK_MAX_BYTES = 500 * 1024 * 1024;

/**
 * One import at a time from a direct link. Browser parts are injected so the whole async flow is testable.
 * Cancel or close at any point before saving leaves the library unchanged; saving goes through importFiles([file]) once.
 * @param {{fetch: Function, File: Function, canKeepFiles: () => Promise<boolean>, verifyPlayable: (file: File, o: object) => Promise<{ok: boolean, reason?: string}>,
 *   importFiles: (files: File[]) => Promise<void>, libHas: (file: File) => boolean, status?: (text: string) => void}} d
 */
export function createLinkController(d) {
  let run = null, saving = false;
  // Any step can stall on a phone (storage check, media probe). Cancel ends the wait at once; a stalled step times out.
  const guard = (p, signal, ms, onTimeout) => new Promise((resolve, reject) => {
    const t = setTimeout(() => resolve(onTimeout), ms);
    const stop = () => { clearTimeout(t); reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })); };
    if (signal.aborted) return stop();
    signal.addEventListener('abort', stop, { once: true });
    Promise.resolve(p).then((v) => { clearTimeout(t); signal.removeEventListener('abort', stop); resolve(v); },
      (e) => { clearTimeout(t); signal.removeEventListener('abort', stop); reject(e); });
  });
  const say = d.status || (() => {});
  const out = (status, message) => ({ status, message });
  const CANCELLED = out('cancelled', 'Cancelled. Nothing was saved.');
  async function start({ url, as, rights, local, mac }) {
    if (run) return out('busy', 'An import is already running.');
    const ctl = new AbortController(); run = ctl;               // taken before the first await
    const stopped = () => ctl.signal.aborted;
    try {
      let f, auth, file;
      const platform=local ? null : classifyLink(url).platform;
      if (platform==='youtube'||platform==='tiktok'||platform==='instagram') {
        if(rights!==true)return out('needs-confirm','Confirm you own this video or have permission to download it.');
        if(!mac) return out('unsupported','Connect your Mac once below. Your link will stay here.');
        if(!/^https:\/\/[a-z0-9-]+\.[a-z0-9-]+\.ts\.net:8879(?:\/music)?\/?$/i.test(mac))
          return out('rejected','Use the private https address ending in .ts.net:8879/music/');
        say('Preparing your file on the private Mac helper…');
        const primary=new URL(mac).origin+'/music/yt-import';
        let endpoint=primary,mime='application/json',ready=false;
        if(globalThis.location?.origin==='https://saintsthatkill.github.io'){
          // Resolve transport before sending any user URL. Never replay a POST.
          async function health(target){
            const probe=new AbortController(),timer=setTimeout(()=>probe.abort(),3500);
            const cancel=()=>probe.abort();
            ctl.signal.addEventListener('abort',cancel);
            try{
              const r=await d.fetch(target,{method:'GET',redirect:'error',credentials:'omit',signal:probe.signal});
              if(r.status===403)return 'denied';
              return r.ok && ['BD56','BD57'].includes((await r.text()).trim())?'ready':'legacy'
            }catch{return 'offline'}
            finally{clearTimeout(timer);ctl.signal.removeEventListener('abort',cancel)}
          }
          let status=await health(primary);
          if(stopped())return CANCELLED;
          if(status==='offline'){
            const backup=new URL(primary);backup.port='8889';
            const second=await health(backup.href);
            if(stopped())return CANCELLED;
            if(second==='ready'){endpoint=backup.href;status=second}
            else if(second==='offline')status=await health(primary);
          }
          if(stopped())return CANCELLED;
          if(status==='denied')return out('rejected','Mac declined this device. Check the signed-in Tailscale account.');
          ready=status==='ready';
          if(ready)mime='text/plain';
        }
        let response; try { response=await d.fetch(endpoint,{method:'POST',redirect:'error',credentials:'omit',headers:{'Content-Type':mime},body:JSON.stringify({url,as,rights:true}),signal:ctl.signal}); } catch {
          return stopped()? CANCELLED : out('interrupted',ready?'The Mac connected but the transfer stopped. Your link is saved.':'The phone could not connect to the private importer. Your link is saved.');
        }
        if(stopped())return CANCELLED;
        const size=Number(response.headers.get('content-length')),audio=as==='audio',type=audio?'audio/mpeg':'video/mp4';
        if(!response.ok||response.headers.get('content-type')!==type||!(size>0&&size<=200*1024**2))
          return out('rejected',response.status===429?'Wait for the current import to finish.':response.status===400?(platform==='instagram'?'Use a single Reel or video post and update the Mac helper for Instagram.':'Paste a single video URL.'):response.status===502?'Video unavailable. Check your permission and Mac helper.':'Check your Mac helper and Tailscale sign-in.');
        const blob=await response.blob();
        if(stopped())return CANCELLED;
        if(blob.size!==size)return out('rejected','Incomplete transfer. Try again.');
        const title=decodeURIComponent(response.headers.get('x-media-title')||'Import').replace(/[\\/\x00-\x1f]/g,' ').trim().slice(0,150)||'Import';
        file=new d.File([blob],title+(audio?'.mp3':'.mp4'),{type});
        f={fromVideo:false};
      } else if (local) {
        if (!(local instanceof d.File) || !local.size || local.size > 8 * 1024 * 1024 ||
            !/\.(mp3|mp4)$/i.test(local.name)) return out('rejected', 'Use ＋ Add for this file.');
        if (rights !== true) return out('needs-confirm', 'Confirm you own this file or have permission to save it.');
        if (as !== (local.type === 'video/mp4' ? 'video' : 'audio')) return out('rejected', 'Select the original file format. The shortcut does not convert files.');
        f = { fromVideo: false };
        file = local;
      } else {
        const c = classifyLink(url);
        if (PLATFORM_HELP[c.platform]) return out('unsupported', PLATFORM_HELP[c.platform]);
        if (c.action !== 'download') return out('rejected', `Can't import this link: ${c.reason}.`);
        f = linkFile(url, as);
        if (!f.ok) return out('rejected', `Can't import: ${f.reason}.`);
        auth = authorizeFetch(url, { rights: rights === true ? 'own-or-licensed' : null, confirmed: rights === true });
        if (!auth.ok) return out('needs-confirm', 'Tick the box to confirm you own this file or are licensed to download it.');
      }
      say('Checking this phone can save files…');
      const canKeep = await guard(d.canKeepFiles(), ctl.signal, d.checkMs ?? 4000, 'unknown');   // a stalled check doesn't block the import
      if (stopped()) return CANCELLED;
      if (canKeep === false) return out('no-storage', "This Safari window can't save files (Private Browsing, or storage is off). Open Brain Dance in a normal tab or from the Home Screen and try again.");
      if (!local && !file) {
        say('Connecting…');
        // Bound each wait independently. Large downloads may continue while bytes arrive.
        const idle = Symbol('idle');
        const waitForNetwork = pending => guard(pending, ctl.signal, d.idleMs ?? 60000, idle);
        const timedOut = () => {
          ctl.abort();
          return out('timeout', 'The connection stalled. Nothing was saved. Check your connection and try again.');
        };
        let r;
        try { r = await waitForNetwork(d.fetch(auth.fetch.url, { redirect: 'follow', credentials: 'omit', referrerPolicy: 'no-referrer', signal: ctl.signal })); }
        catch { return stopped() ? CANCELLED : out('unreachable', "Couldn't download from that link. The site may not allow app downloads, or the connection failed. You can open it in Safari, download it, then use ＋ Add."); }
        if (stopped()) return CANCELLED;
        if (r === idle) return timedOut();
        const chk = checkResponse({ requestedUrl: auth.fetch.url, finalUrl: r.url, status: r.status, contentType: r.headers.get('content-type'), contentLength: r.headers.get('content-length') }, { maxBytes: LINK_MAX_BYTES });
        if (!chk.ok) { ctl.abort(); return out('rejected', `Couldn't import: ${chk.reason}.`); }
        const parts = []; let got = 0;
        try {
          const rd = r.body?.getReader();
          while (rd) {
            const chunk = await waitForNetwork(rd.read());
            if (stopped()) return CANCELLED;
            if (chunk === idle) return timedOut();
            if (chunk.done) break;
            const value = chunk.value;
            got += value.length;
            if (got > LINK_MAX_BYTES) { ctl.abort(); return out('rejected', "Couldn't import: the file is over 500 MB."); }
            parts.push(value); say(`Downloading ${got} bytes${chk.bytes ? ` of ${chk.bytes}` : ''}…`);
          }
        } catch { return stopped() ? CANCELLED : out('interrupted', 'The download stopped before it finished. Nothing was saved; you can try again.'); }
        if (stopped()) return CANCELLED;
        if (got === 0) return out('rejected', "Couldn't import: the file is empty.");
        if (chk.bytes && got !== chk.bytes) return out('rejected', "Couldn't import: the download was cut off.");
        file = new d.File(parts, f.name, { type: f.type });
      }
      if (d.libHas(file)) return out('already', 'That file is already in your library.');
      say('Checking the file plays on this phone…');
      const play = await guard(d.verifyPlayable(file, { as, fromVideo: !!f.fromVideo }), ctl.signal, d.probeMs ?? 20000, { ok: false, reason: "this phone couldn't read the file" });
      if (stopped()) return CANCELLED;
      if (!play?.ok) return out('rejected', `Couldn't import: ${play?.reason || "this file doesn't play on this phone"}.`);
      if (stopped()) return CANCELLED;                          // last point where cancel applies; saving is not interrupted
      saving = true; d.onSaving?.();                           // from here cancel is ignored; the guard holds until the save settles
      say('Saving to your library… (this step can’t be stopped)');
      try { await d.importFiles([file]); } catch { return out('save-failed', "Brain Dance couldn't save it on this phone (storage full or blocked). Nothing was added."); }
      if (!d.libHas(file)) return out('save-failed', "Brain Dance couldn't save it on this phone (storage full or blocked). Nothing was added.");
      return out('imported', f.fromVideo ? "Added as a song. It plays this video's sound only, and keeps the video's file size (nothing is converted)." : 'Added to your library.');
    } catch (e) {
      if (e?.name === 'AbortError' || stopped()) return CANCELLED;
      return out('error', `Something went wrong (${e?.message || e?.name || 'unknown'}). Nothing was saved.`);
    } finally { run = null; saving = false; }
  }
  return { start, cancel: () => { if (run && !saving) { run.abort(); return true; } return false; }, busy: () => !!run, saving: () => saving };
}

// Phone limit: a PROPOSAL until the on-device test measures it. The page must pass the measured device.maxBytes.
export const PHONE_WASM_MAX_BYTES_PROPOSED = 200 * 1024 * 1024;
export const PHONE_LIMIT_VERIFIED = false;
const AAC_COPY_OK = ['aac'];                 // audio codecs an .m4a can hold by stream copy and iPhone plays
const VIDEO_COPY_OK = ['h264', 'hevc'];      // iPhone-native video codecs
const IOS_CONTAINER = ['mp4', 'mov', 'm4a', 'm4v'];

/**
 * Plan a conversion from the probed file (ffprobe result), never from its name.
 * @param {object} p
 * @param {number} p.bytes                         finite positive file size
 * @param {'audio'|'video'} p.want
 * @param {{container: string, audio?: {codec: string}, video?: {codec: string}}} p.probe
 * @param {{kind: 'iphone'|'mac', wasm: boolean, maxBytes: number}} p.device   measured capability
 * @param {string} p.jobId                          generated id for isolated file names
 */
export function planConversion({ bytes, want, probe, device, jobId }) {
  if (!['audio', 'video'].includes(want)) throw new TypeError('want must be audio or video');
  if (!Number.isSafeInteger(bytes) || bytes <= 0) return { where: 'reject', reason: 'invalid file size' };
  if (!probe || typeof probe.container !== 'string') return { where: 'reject', reason: 'probe the file first' };
  if (!/^[a-z0-9]{8,32}$/.test(String(jobId))) throw new TypeError('jobId must be a generated id');
  if (!device || !['iphone', 'mac'].includes(device.kind) || !Number.isSafeInteger(device.maxBytes) || device.maxBytes <= 0) {
    return { where: 'reject', reason: 'unknown device capability' };
  }
  const container = probe.container.toLowerCase(), a = probe.audio?.codec?.toLowerCase(), v = probe.video?.codec?.toLowerCase();
  if (!/^[a-z0-9]{2,8}$/.test(container)) return { where: 'reject', reason: 'unknown container' };
  if (want === 'audio' && !a) return { where: 'reject', reason: 'this file has no audio track' };
  if (want === 'video' && !v) return { where: 'reject', reason: 'this file has no video track (it is audio-only)' };
  if (want === 'video' && IOS_CONTAINER.includes(container) && VIDEO_COPY_OK.includes(v) && (!a || AAC_COPY_OK.includes(a))) {
    return { where: 'none', reason: 'already plays on iPhone' };
  }
  const input = `in-${jobId}.${container}`, output = `out-${jobId}.${want === 'audio' ? 'm4a' : 'mp4'}`;
  const args = want === 'audio'
    ? ['-i', input, '-vn', ...(AAC_COPY_OK.includes(a) ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '192k']), output]
    : ['-i', input, '-c:v', VIDEO_COPY_OK.includes(v) ? 'copy' : 'libx264', ...(VIDEO_COPY_OK.includes(v) ? [] : ['-preset', 'ultrafast', '-pix_fmt', 'yuv420p']),
      ...(a ? ['-c:a', AAC_COPY_OK.includes(a) ? 'copy' : 'aac'] : []), '-movflags', '+faststart', output];
  if (device.kind === 'iphone') {
    if (!device.wasm) return { where: 'reject', reason: 'this phone cannot run the converter' };
    // Never uploaded automatically: Saint chooses to AirDrop/move it to the Mac himself.
    if (bytes > device.maxBytes) return { where: 'manual-mac', reason: 'too large for the phone: move it to the Mac and convert there', args };
  }
  return { where: device.kind === 'iphone' ? 'phone-wasm' : 'mac', input, output, args, limits: { maxBytes: device.maxBytes, cancellable: true } };
}
