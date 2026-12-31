const $=id=>document.getElementById(id),auth=$('auth'),note=t=>$('msg').textContent=t;
let authGeneration=0;
const cloud={url:'https://jqxwcpaupnofrkekytwy.supabase.co',key:'sb_publishable_MLQde35CyY1kRCBNNVFW0g_1FMxO4bg',owner:''};
const config=cloud;
const storageKey='sps2077.auth.v5';
async function sessionRequest({action,email,password}){
 const epoch=authGeneration,headers={apikey:config.key,'Content-Type':'application/json'};
 if(action==='logout'){
  localStorage.removeItem(storageKey);
  return
 }
 const login=action==='login',refresh_token=localStorage.getItem(storageKey);
 if(!login&&!refresh_token)return null;
 const r=await fetch(config.url+'/auth/v1/token?grant_type='+(login?'password':'refresh_token'),{method:'POST',headers,cache:'no-store',body:JSON.stringify(login?{email:email.trim(),password}:{refresh_token})});
 if(!r.ok)throw Error('Unable to sign in. Check your Print Studio credentials.');
 const data=await r.json();
 if(epoch!==authGeneration||!data.access_token||!data.refresh_token||!data.user?.id||Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data.user.id))),n=>n.toString(16).padStart(2,'0')).join('')!=='6cc3166c79368ada5c01f4fd806906c74d216b64d931d97f2ffe34e0e5c92908')throw Error('Studio owner account required.');
 if(epoch!==authGeneration)throw Error("Sign-in cancelled");cloud.owner=data.user.id;
 localStorage.setItem(storageKey,data.refresh_token);
 return data
}

let active=false,access;
async function openStudio(login=false){
 if(active)return;
 active=true;$('retry').hidden=true;auth.querySelector('button').disabled=true;
 try{
  if(login||!access){
   const session=await sessionRequest(login?{...Object.fromEntries(new FormData(auth)),action:'login'}:{action:'resume'});
   if(!session)return;
   auth.reset();access=session.access_token;
  }
  $('loginBox').hidden=true;note('Opening your studio…');
  const r=await fetch('https://the-net-production-5ad6b4b8.up.railway.app/blackwall/demo/music-host',{headers:{Authorization:'Bearer '+access},credentials:'omit',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)});
  if([401,403].includes(r.status)){access=null;throw Error()}
  if(!r.ok)throw Error();
  const {host}=await r.json();
  if(typeof host!=='string'||!/^[a-z0-9-]+\.[a-z0-9-]+\.ts\.net$/i.test(host))throw Error();
  location.replace('https://'+host+':8875/owner/');
 }catch{
  $('loginBox').hidden=!!access;$('retry').hidden=false;
  note(access?'Studio address unavailable. Retry shortly.':'Check your connection or sign in again.')
 }finally{active=false;auth.querySelector('button').disabled=false}
}
auth.onsubmit=e=>{e.preventDefault();openStudio(true)};
$('retry').onclick=()=>openStudio();
// Dec 31 2026 (The-Net #41): SPS 2077 runs on Railway over HTTPS with its own owner sign-in (server-side Supabase token check),
// so the launcher opens it directly: no Tailscale, no Mac address lookup. Rollback: ?via=mac keeps the previous Mac route.
const PRODUCTION='https://sps-2077-production.up.railway.app/owner/';
if(new URLSearchParams(location.search).get('via')==='mac')openStudio();
else{$('loginBox').hidden=true;note('Opening SPS 2077…');location.replace(PRODUCTION)}
