import {categories,categoryEditor,views,compose,matches} from './workflow.mjs';

import {stages,contact,conversion,outcome} from './data.mjs';
const $=id=>document.getElementById(id),main=document.querySelector('main'),list=$('list'),auth=$('auth');
const node=(tag,text)=>{const e=document.createElement(tag);e.textContent=text;return e};
const note=t=>$('msg').textContent=t;
let token='',config,tab='Requests',orders=[],art=[],seq=0;
function clear(){for(const id of ['req','qt','cn','amt'])$(id).textContent='—';filter.replaceChildren();$('stats').textContent='';seq++;loaded=catalogReady=false;pending=null;purgeArt();token='';orders=[];art=[];$('wall').replaceChildren();art=[];$('stats').hidden=true;main.hidden=true;auth.hidden=false;$('loginBox').hidden=false;list.replaceChildren();auth.reset();$('find').value='';note('Signed out')}
async function read(url,opts={}){
 const r=await fetch(url,{cache:'no-store',...opts});
 if(!r.ok)throw Error(r.status===403?'Owner access required. Check your sign-in.':'Request failed ('+r.status+'). Check access and try again.');
 return r.status===204?null:r.json()
}
const sb=(path,data)=>read(config.url+path,{method:data?'POST':'GET',headers:{apikey:config.key,Authorization:'Bearer '+(token||config.key),'Content-Type':'application/json'},body:data?JSON.stringify(data):undefined});
function button(label,fn){const b=node('button',label);b.onclick=async()=>{b.disabled=true;try{await fn()}catch(e){note(e.message)}finally{b.disabled=false}};return b}
const lib='Premade library',filter=$('filter'),find=$('find');
const stagesOf=o=>o.status||'New',payment=o=>o.paymentStatus||'Unpaid';
const money=n=>Number(n||0).toLocaleString('en-US',{style:'currency',currency:'USD'});
const age=o=>{
 const date=Date.parse(o.confirmedAt);
 if(!Number.isFinite(date))return 'Confirmation date unknown';
 const days=Math.max(0,Math.floor((Date.now()-date)/86400000));
 return days+' day'+(days===1?'':'s')+' since confirmation'
};
function fold(parent,title,load,open=false){
 const d=node('details',''),h=node('summary',title);d.append(h);parent.append(d);
 let built=false;d.ontoggle=()=>{if(d.open&&!built){built=true;load(d,h)}};d.open=open;return d
}
function select(values,current){
 const s=node('select','');for(const v of values)s.add(new Option(v,v));s.value=current;return s
}
function field(parent,label,control){control.setAttribute('aria-label',label);const l=node('label',label);l.append(control);parent.append(l)}
function cash(value){const i=node('input','');i.type='text';i.inputMode='decimal';i.value=value??'';return i}
function valid(value){return /^\d{1,8}(\.\d{1,2})?$/.test(value)}

function productSummary(o,card){
 const parts=new Map(),files=o.files||[];
 const make=(i,title)=>{const p={title,rows:[],files:[]};parts.set(i,p);return p};
 const raw=String(o.notes||'');
 const headers=[...raw.matchAll(/^(?:PRODUCT|Item)\s+(\d+)(?:\s+of\s+\d+)?\s*[:·]\s*(.+)$/gmi)];
 if(!headers.length)headers.push({index:0,1:'1',2:[o.quantity,o.item||o.product||'Artwork'].filter(Boolean).join(' × ')});
 for(const [i,h] of headers.entries()){
  const p=make(h[1],h[2].trim());
  const body=raw.slice(h.index,headers[i+1]?.index??raw.length);
  let variant='';
  for(const line of body.split(/\r?\n/)){
   const m=line.trim().match(/^(?:(front|back|lid|wrap|label):\s*)?(library art|premade|their upload|your file|upload|customer upload|logo|strain label|info label|QR(?: code)?|text)\b\s*:?\s*(.*)$/i);
   const v=line.trim().match(/^(Design|Version) (\d+):\s*(\d+\s*(?:bags|pieces))/i);
   if(v){variant=v[0];continue}
   if(!m)continue;
   const side=[variant,m[1]].filter(Boolean).join(' · ');
   const type=m[2].toLowerCase(),value=m[3].trim();
   const add=(k,val)=>{if(val)p.rows.push({side,k,val})};
   if(/library|premade/.test(type))add('Premade',value.replace(/ \(color set \d+\)$/i,''));
   else if(/file|upload|logo/.test(type))add('Customer upload',value.replace(/\.[a-z0-9]{2,5}$/i,''));
   else if(type==='text')add('Text',value.match(/^"(.*)"(?:\s*\(.*\))?$/)?.[1]||value.replace(/\s+\([^)]*#[^)]*\)$/,''));
   else if(type.startsWith('qr'))add('QR',value.split(/\s+·\s+/)[0]);
   else {
    const bits=value.split(/\s+·\s+/);
    add('Strain label',bits.shift());
    for(const bit of bits){
     if(/^(potency |THC |CBD )/i.test(bit))add('Potency',bit.replace(/^potency /i,''));
     if(/^warning/i.test(bit))add('Warning',bit.replace(/^warning/i,'').replace(/^\s*:\s*/,''));
    }
   }
  }
 }
 files.forEach((f,index)=>{
   const n=f.name||'',id=n.match(/^item-(\d+)-/i)?.[1];
   let p=id?parts.get(id):parts.size===1?[...parts.values()][0]:null;
   if(!id&&!p){
    const slug=t=>t.toLowerCase().replace(/[^a-z0-9]/g,'');
    const key=slug(n.replace(/^FULL-ART-/i,'').replace(/\.[^.]+$/,''));
    const matches=[...parts.values()].filter(x=>x.rows.some(r=>['Premade','Customer upload'].includes(r.k)&&key&&slug(r.val)===key));
    if(matches.length===1)p=matches[0];
   }
   (p||parts.get('extra')||make('extra','Other artwork')).files.push(index);
 });
 for(const p of parts.values())fold(card,p.title,area=>{
  let prev='';
  for(const {side,k,val} of p.rows){
   if(side&&side!==prev)area.append(node('strong',side));
   prev=side;
   const line=node('div','');line.style.cssText='font-size:15px;line-height:1.4;overflow-wrap:anywhere;margin:4px 0';
   line.append(node('b',k+' · '),document.createTextNode(val));
   if(k==='Warning')fold(area,'Label warning',a=>a.append(line));else area.append(line);
  }
  if(!p.rows.length&&p.title!=='Other artwork')area.append(node('small','Artwork source unspecified'));
  if(p.files.length)fileList(o,area,p.files);
 });
}
function fileList(o,card,indices){
 const grid=node('div','');grid.style.cssText='display:grid;grid-template-columns:repeat(auto-fill,minmax(min(104px,100%),1fr));gap:8px';card.append(grid);
 const files=o.files||[];
 const groups=new Map();
 files.forEach((f,index)=>{
 if(!indices.includes(index))return;
 if((typeof f.path!=='string'||f.path.includes('..')||(!f.path.startsWith(config.owner+'/shop/'+o.id+'/')&&!f.path.startsWith(config.owner+'/shop-art/'))))return;
 const name=f.name||'Attachment', item=name.match(/^item-(\d+)-/i)?.[1];
 const base=name.replace(/-(preview|print)\.\w+$/i,'').replace(/^item-\d+-/i,'').replace(/^FULL-ART-/i,'').replace(/[-_]+/g,' ');
 const key=item?item+' '+base:'source '+index;
 if(!groups.has(key))groups.set(key,{title:(item?'Item '+item+' · ':'')+base,files:[]});
 groups.get(key).files.push({f,index,name});
 });
 for(const group of groups.values()){
 const tile=node('section','');tile.style.cssText='min-width:0;overflow-wrap:anywhere;display:grid;gap:6px;align-content:start';grid.append(tile);
 const photo=group.files.find(v=>/preview.*\.(png|webp|jpe?g)$/i.test(v.name))||group.files.find(v=>/\.(png|webp|jpe?g)$/i.test(v.name));
 const epoch=seq,session=token;
 async function fetchFile({f,index,name}){
 const response=await (fetch(config.url+'/storage/v1/object/authenticated/studio/'+f.path.split('/').map(encodeURIComponent).join('/'),{headers:{apikey:config.key,Authorization:'Bearer '+session},cache:'no-store'}));
 if(!response.ok)throw Error('File unavailable. Try again.');
 const blob=await response.blob();
 if(!blob.size||!tile.isConnected||epoch!==seq||session!==token)throw Error('Reopen this item.');
 return new File([blob],name,{type:blob.type});
 }
 if(photo){
 const img=node('img','');img.alt=group.title;img.style.cssText='width:100%;height:94px;object-fit:contain;border-radius:12px';
 const open=button('',()=>{const dialog=node('dialog',''),large=img.cloneNode();large.style.height='auto';large.style.maxHeight='74vh';large.style.width='min(78vw,650px)';dialog.style.cssText='max-width:94vw;background:#160d22';dialog.append(button('Close',()=>dialog.close()),large);dialog.onclose=()=>dialog.remove();tile.append(dialog);dialog.showModal()});
 open.disabled=true;open.style.cssText='padding:4px;min-width:0';open.setAttribute('aria-label','Preview '+group.title);open.append(img);tile.append(open);
 const show=async()=>{try{
 const file=await fetchFile(photo);const url=URL.createObjectURL(file);
 img.onload=()=>open.disabled=false;img.src=url;const observer=new MutationObserver(()=>{if(!tile.isConnected){observer.disconnect();URL.revokeObjectURL(url)}});observer.observe(list,{childList:true,subtree:true});
 }catch{open.textContent='Preview unavailable';open.disabled=true}};
 if('IntersectionObserver' in window){const io=new IntersectionObserver(entries=>{if(entries.some(e=>e.isIntersecting)){io.disconnect();show()}});io.observe(img)}else show()
 }
 const title=node('strong',group.title.replace(/^Item (\d+) · /,'#$1 · ').replace(/design (\d+)/i,'D$1').replace(/\.(png|webp|jpe?g)$/i,'').replace(/^lid [a-f0-9]{12,}$/i,'Lid artwork'));
 title.title=group.title;title.style.cssText='font-size:13px;line-height:1.25;overflow:hidden;white-space:nowrap;text-overflow:ellipsis';
 const actions=node('details','');actions.append(node('summary','Save ▾'));actions.style.cssText='font-size:14px;margin:0;padding:0';actions.firstChild.style.cssText='font-size:14px;min-height:40px;display:flex;align-items:center;justify-content:center';
 tile.append(title,actions);
 for(const entry of group.files){
 let prepared;
 const b=button(/preview/i.test(entry.name)?'Preview file':/print/i.test(entry.name)?'Print file':'Original',async()=>{
 if(!prepared){prepared=await fetchFile(entry);if(navigator.canShare?.({files:[prepared]})){b.textContent='Save to Files…';return}}
 if(navigator.canShare?.({files:[prepared]})){try{await navigator.share({files:[prepared]})}catch(e){if(e.name!=='AbortError')throw e}return}
 const a=node('a','');a.download=entry.name;a.href=URL.createObjectURL(prepared);document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
 });b.style.cssText="font-size:13px;padding:6px;width:100%";actions.append(b)
 }
 }
 if(!groups.size)card.append(node('p','No downloadable files attached yet.'))
}
function controls(o,card,section){
 const stage=select([...new Set([...stages,stagesOf(o)])],stagesOf(o));
 const price=cash(o.price),memo=node('textarea','');memo.value=o.ownerMemo||'';
 const result=select(['Request','Quoted','Confirmed','Declined'],outcome(o));
 const pay=select(['Unpaid','Deposit','Paid in full'],payment(o)),deposit=cash(o.paymentStatus==='Deposit'?o.amountPaid:'');
 if(section==='Orders'){
 field(card,'Production status',stage);field(card,'Payment',pay);field(card,'Deposit received ($)',deposit);
 pay.onchange=()=>{deposit.parentElement.hidden=pay.value!=='Deposit'};pay.onchange();
 if(o.price)card.append(node('p','Balance due · '+money(Math.max(0,+o.price-(+o.amountPaid||0)))))
 }else if(outcome(o)!=='Confirmed')field(card,section==='Quotes'?'Quote status':'Request status',result);
 field(card,'Total ($)',price);field(card,'Internal notes',memo);
 card.append(button('Save '+({Orders:'order',Quotes:'quote',Requests:'request'})[section],async()=>{
 if(price.value&&!valid(price.value))throw Error('Enter a valid amount with up to two decimal places.');
 const now=new Date().toISOString(),next=outcome(o)==='Confirmed'?'Confirmed':result.value;
 const patch={spsOutcome:next,quotedAt:o.quotedAt||(['Quoted','Confirmed'].includes(next)||price.value?now:null),price:price.value,ownerMemo:memo.value};
 if(next==='Confirmed'&&outcome(o)!=='Confirmed')patch.confirmedAt=now;
 if(section==='Orders'){
 if(pay.value!=='Unpaid'&&!(+price.value>0))throw Error('Enter the order total first.');
 if(pay.value==='Deposit'&&(!valid(deposit.value)||+deposit.value<=0||+deposit.value>=+price.value))throw Error('Deposit must be greater than zero and below the total.');
 Object.assign(patch,{status:stage.value,paymentStatus:pay.value,amountPaid:pay.value==='Deposit'?+deposit.value:pay.value==='Paid in full'?+price.value:0})
 }else if(outcome(o)==='Confirmed'&&price.value!==String(o.price??''))throw Error('Change confirmed totals under Orders.');
 const session=token;await sb('/rest/v1/rpc/patch_item',{p_id:o.id,p_patch:patch});
 if(session!==token)return;
 Object.assign(o,patch);note('Saved');if(tab===section)draw()
 }))
}
function record(o,section){
 const customer=o.customer||o.contact?.name||'Customer',ref=o.ref||o.id;
 const title={Requests:[customer,outcome(o),o.received],Quotes:[customer,o.price?money(o.price):'Price pending',outcome(o)],Orders:[customer,stagesOf(o),payment(o),age(o)],Artwork:[customer,(o.files?.length||0)+' files']}[section];
 fold(list,[ref,...title].filter(Boolean).join(' · '),card=>{

 if(section==='Artwork'){productSummary(o,card);return}
 const {tel,mail,ig}=contact(o.notes);
 const row=node('div','');row.className='row';card.append(row);
 for(const [label,href] of [['Text',tel&&'sms:'+tel],['Email',mail&&'mailto:'+mail],['Instagram',ig&&'https://www.instagram.com/'+ig+'/']])if(href){
 const a=node('a',label);a.href=href;a.style.cssText='padding:12px;border:1px solid #ff91e0;color:inherit;border-radius:12px';row.append(a)}
 fold(card,'Artwork & details',area=>productSummary(o,area));
 const info=String(o.notes||'').split(/\r?\n/).filter(t=>/^(Contact name|Phone|Email|Instagram|Reach by):/i.test(t));
 if(info.length||tel)fold(card,'Contact',area=>{for(const line of info)area.append(node('div',line));if(tel){const call=node('a','Call');call.href='tel:'+tel;area.append(call)}});
 if(section!=='Requests')compose(o,card,{tel,mail});
 controls(o,card,section)
 }).firstChild.append(node('small',o.item||o.product||''))
}
function library(query){
 for(const group of ['Bags','Lunchables']){
 const rows=art.filter(a=>a.group===group&&(a.name+' '+a.id+' '+categories(a).join(' ')).toLowerCase().includes(query));
 fold(list,(group==='Bags'?'Mylar bags':group)+' · '+rows.length,box=>{
 if(!rows.length)box.append(node('p','No matching designs.'));
 for(const a of rows){
 const entry=fold(box,a.name,(el,heading)=>{
 const input=node('input','');input.value=a.name;input.maxLength=90;input.setAttribute('aria-label','Design name');
 const picker=categoryEditor(a,art);
 const preview=node('img','');preview.alt=a.name;preview.dataset.design=a.id;preview.src=a.thumb;preview.style.cssText='width:100%;height:auto;max-height:42vh;object-fit:contain';el.append(preview,input,picker.box,button('Save changes',async()=>{
 const name=input.value.trim(),labels=picker.values();if(!name)throw Error('Enter a name');
 await manage('edit',{id:a.id,name,categories:labels});
 Object.assign(a,{name,categories:labels,category:labels[0]||''});heading.lastChild.textContent=name;note('Name and categories saved')
 }),button(a.hidden?'Show':'Hide',async()=>{await manage('visibility',{id:a.id,hidden:!a.hidden});await refresh()}),
 button('Delete',async()=>{if(confirm('Remove '+a.name+' from this library? Existing orders retain their files.')){await manage('delete',{id:a.id});await refresh()}}))
 });
 const img=node('img','');img.loading='lazy';img.alt='';img.dataset.design=a.id;img.src=a.thumb;entry.firstChild.prepend(img)
 }
 },!!query)
 }
}
function draw(){
 const confirmed=orders.filter(o=>outcome(o)==='Confirmed');
 $('req').textContent=loaded?orders.length:'—';
 $('qt').textContent=loaded?orders.filter(o=>o.quotedAt||['Quoted','Confirmed'].includes(outcome(o))).length:'—';
 $('cn').textContent=loaded?confirmed.length:'—';
 $('amt').textContent=loaded?money(confirmed.reduce((s,o)=>s+(Number(o.price)||0),0)):'—';
 list.replaceChildren();const section=tab,query=find.value.trim().toLowerCase(),isLib=section===lib;
 $('uploadBox').hidden=!isLib;$('stats').hidden=isLib;filter.hidden=isLib;
 find.placeholder=views[tab]?.[1]||'Search names and categories';
 for(const b of $('tabs').children)b.setAttribute('aria-pressed',String(b.textContent===tab));
 list.append(node('h2',views[tab]?.[0]||lib));
 if(isLib){library(query);loadArt(art,token);return}
 const rows=orders.filter(o=>matches(tab,o));
 const label=o=>tab==='Orders'||tab==='Artwork'?stagesOf(o):outcome(o);
 const selected=filter.value;
 filter.replaceChildren(new Option('All statuses',''));
 for(const v of new Set(rows.map(label)))filter.add(new Option(v,v));
 if(tab==='Orders')for(const v of ['Unpaid','Deposit','Paid in full'])filter.add(new Option('Payment · '+v,'paid/'+v));
 filter.value=selected;if(filter.selectedIndex<0)filter.selectedIndex=0;
 const subset=rows.filter(o=>(!filter.value||label(o)===filter.value||'paid/'+payment(o)===filter.value)&&[o.ref,o.customer,o.item,o.notes,o.status,...(o.files||[]).map(f=>f.name)].join(' ').toLowerCase().includes(query));
 $('stats').textContent=subset.length+' of '+rows.length+' · '+tab+(tab==='Orders'?' · '+money(subset.reduce((s,o)=>s+(+o.price||0),0)):'');
 for(const o of subset)record(o,section);
 if(!subset.length)list.append(node('p',query||filter.value?'No matches.':views[tab][2]))
}
let pending=null,loaded=false,catalogReady=false;
async function refresh(background=false){
 const session=token,epoch=seq;
 if(tab===lib){
 const rows=await catalog(session);if(epoch!==seq)return;art=rows;catalogReady=true;if(tab===lib)draw();return
 }

 if(pending)return pending;
 const task=(async()=>{
 const all=[];
 const local=[];
 if(epoch!==seq)return;
 if(!session)return;
 if(session)for(let offset=0;;){
 const rows=await sb('/rest/v1/items?collection=eq.orders&user_id=eq.'+encodeURIComponent(config.owner)+'&select=id,data&order=created_at.desc,id.desc&limit=500&offset='+offset);
 if(epoch!==seq||token!==session)return;
 all.push(...rows.map(r=>({...r.data,id:r.id,local:false})));if(rows.length<500)break;offset+=rows.length
 }
 if(background&&(list.querySelector('details[open]')||document.activeElement?.matches('input,textarea,select')))return;
 const refs=new Set(all.map(r=>r.ref).filter(Boolean));
 orders=all.concat((local||[]).filter(o=>!o.ref||!refs.has(o.ref)));loaded=true;
 if(tab!==lib){draw();note('Updated '+new Date().toLocaleTimeString())}
 })();
 pending=task;try{await task}finally{if(task===pending)pending=null}
}
function switchTab(next){
 if(!token)return;if(tab===next&&!main.hidden&&next!==lib&&loaded)return;

 tab=next;main.hidden=false;auth.hidden=!!token;$('loginBox').hidden=!!token;find.value='';filter.value='';draw();
 if(tab===lib?!catalogReady:!loaded){list.replaceChildren(node('p','Loading…'));refresh().catch(e=>note(e.message))}
}
for(const [idx,t] of ['Requests','Quotes','Orders','Artwork',lib].entries()){
 const b=button(t,()=>switchTab(t));b.dataset.symbol=['✉','$','✓','✎','▦'][idx];$('tabs').append(b)
}
filter.onchange=draw;find.oninput=draw;
$('fold').onclick=()=>main.querySelectorAll('details').forEach(d=>d.open=false);
$('refresh').onclick=()=>refresh().catch(e=>note(e.message));let renewal,authGeneration=0;
const cloud={url:'https://jqxwcpaupnofrkekytwy.supabase.co',key:'sb_publishable_MLQde35CyY1kRCBNNVFW0g_1FMxO4bg',owner:''};
config=cloud;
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
const urls=new Map();
function purgeArt(){for(const url of urls.values())URL.revokeObjectURL(url);urls.clear()}
function asset(path){return config.url+'/storage/v1/object/'+path}
async function cloudFetch(url,method='GET',body,type='application/json'){
 const session=token;if(!session)throw Error('Sign in first.');
 const r=await fetch(url,{method,body,headers:{Authorization:'Bearer '+session,apikey:config.key,'Content-Type':type,Prefer:'return=minimal'},cache:'no-store'});
 if(!r.ok||session!==token)throw Error('Request failed. Refresh and try again.');
 return r
}
async function catalog(session){
 const rows=[];
 for(let start=0;;start+=100){
  const batch=await sb('/rest/v1/items?collection=eq.sps_catalog&user_id=eq.'+cloud.owner+'&select=id,data&order=created_at.desc,id.desc&limit=100&offset='+start);
  rows.push(...batch);if(batch.length<100)break
 }
 return rows.map(({id,data})=>({...data,id,thumb:urls.get(id)||'./icon-yellow-v5-180.png'}))
}
async function loadArt(rows,session){
 for(const a of rows){
  if(!session||session!==token)return;
  if(urls.has(a.id)||a.path!==cloud.owner+'/sps_catalog/'+a.id)continue;
  try{
   const r=await cloudFetch(asset('authenticated/studio/'+a.path)),blob=await r.blob();
   if(token!==session)return;
   if(!/^image\/(jpeg|webp|png)$/.test(blob.type))continue;
   a.thumb=URL.createObjectURL(blob);urls.set(a.id,a.thumb);
   for(const img of list.querySelectorAll('img[data-design]'))if(img.dataset.design===a.id)img.src=a.thumb;
   if(a.group==='Bags'&&!a.hidden&&$('wall').childElementCount<15){const el=new Image();el.src=a.thumb;$('wall').append(el)}
  }catch{}
 }
}
async function wall(){try{const session=token,rows=await catalog(session);if(token===session){await loadArt(rows.filter(a=>a.group==='Bags'&&!a.hidden).slice(0,15),session)}}catch{}}
async function manage(action,{id,name,categories,hidden}){
 const entry=art.find(a=>a.id===id);if(!entry||!/^[a-f0-9-]{36}$/i.test(id))throw Error('Refresh first.');
 const url=config.url+'/rest/v1/items?collection=eq.sps_catalog&user_id=eq.'+cloud.owner+'&id=eq.'+id;
 if(action==='delete')return cloudFetch(url,'DELETE');
 return sb('/rest/v1/rpc/patch_item',{p_id:id,p_patch:action==='edit'?{name,categories}:{hidden}})
}
async function upload(group,refresh){
 const f=$('file').files[0],name=$('title').value.trim(),categories=$('category').value.split(',').map(x=>x.trim()).filter(Boolean);
 if(!name||!f||!/^image\/(png|jpeg|webp)$/.test(f.type)||f.size>16*1024*1024)throw Error('Choose a PNG, JPEG or WebP under 16 MB and give it a name.');
 const id=crypto.randomUUID(),path=cloud.owner+'/sps_catalog/'+id;
 await cloudFetch(asset('studio/'+path),'POST',f,f.type);
 await cloudFetch(config.url+'/rest/v1/items','POST',JSON.stringify({id,user_id:cloud.owner,collection:'sps_catalog',data:{path,name,categories,group}}));
 await refresh()
}

function acceptSession(data){
 token=data.access_token;clearTimeout(renewal);
 renewal=setTimeout(restoreOwner,Math.max(30,(data.expires_in||3600)-120)*1000)
}
async function restoreOwner(){
 const version=authGeneration;
 try{
 const session=await sessionRequest({action:'resume'});
 if(!session||version!==authGeneration)return;
 const settings=cloud;
 if(version!==authGeneration||settings.owner!==session.user?.id||!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(settings.url))return;
 const restoring=!token;config=settings;acceptSession(session);
 if(restoring){wall();seq++;loaded=false;pending=null;switchTab(tab)}
 }catch{if(version===authGeneration){clear();note('Check your connection or sign in again.')}}
}
$('logout').onclick=async()=>{authGeneration++;clearTimeout(renewal);const old=token;clear();try{await sessionRequest({action:'logout'});if(old)await fetch(config.url+'/auth/v1/logout?scope=local',{method:'POST',headers:{apikey:config.key,Authorization:'Bearer '+old}})}catch{note('Local view closed. Reconnect to finish signing out.')}};
auth.onsubmit=async e=>{
 authGeneration++;const loginEpoch=authGeneration;
 e.preventDefault();note('Checking owner access…');auth.querySelector('button').disabled=true;
 try{
 config=cloud;
 if(!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(config.url))throw Error('Check private setup');
 const session=await sessionRequest({...Object.fromEntries(new FormData(auth)),action:'login'});if(loginEpoch!==authGeneration)return;auth.reset();
 if(!config.owner||session.user?.id!==config.owner)throw Error('Owner account required');
 seq++;pending=null;loaded=false;acceptSession(session);wall();switchTab('Requests')
 }catch(err){note(err.message)}finally{auth.querySelector('button').disabled=false}
};



$('add').onclick=async()=>{const b=$('add');b.disabled=true;try{await upload($('target').value,refresh);for(const id of ['file','title','category'])$(id).value='';note('Design uploaded')}catch(e){note(e.message)}finally{b.disabled=false}};
const sync=()=>{if(!document.hidden&&!main.hidden&&tab!==lib&&!pending&&!list.querySelector('details[open]')&&!document.activeElement?.matches('input,select,textarea'))refresh(true).catch(e=>note(e.message))};
document.addEventListener('visibilitychange',sync);
setInterval(sync,90000);
restoreOwner();
