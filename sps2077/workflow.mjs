export function categories(record){
 const raw=record.categories??record.category??record.cat??[];
 const seen=new Set(),out=[];
 for(const value of Array.isArray(raw)?raw:[raw]){
  if(typeof value!=='string')throw Error('Invalid category');
  const label=value.trim(),key=label.toLowerCase();
  if(label&&!seen.has(key)){seen.add(key);out.push(label)}
 }
 return out
}
export function categoryEditor(a,rows){
 const box=document.createElement('details'),title=document.createElement('summary'),input=document.createElement('input');
 title.textContent='Categories';box.append(title);
 const selected=categories(a),choices=categories({categories:[...selected,...rows.filter(r=>r.group===a.group).flatMap(categories)]});
 for(const value of choices){
  const label=document.createElement('label'),check=document.createElement('input');
  check.type='checkbox';check.value=value;check.checked=selected.includes(value);label.append(check,' '+value);box.append(label)
 }
 const update=()=>{const chosen=Array.from(box.querySelectorAll(':checked'),e=>e.value);title.textContent='Categories · '+(chosen.slice(0,2).join(', ')||'Choose')+(chosen.length>2?' +'+(chosen.length-2):'')};
 box.addEventListener('change',update);update();
 input.placeholder='New categories, separated by commas';box.append(input);
 return {box,values:()=>categories({categories:[...Array.from(box.querySelectorAll(':checked'),e=>e.value),...input.value.split(',')]})}
}
export const views={
 Requests:['Customer inbox','Search requests by customer or reference','No requests yet. New website submissions will appear here.'],
 Quotes:['Quote tracker','Search quotes by customer or item','No quotes yet. Website quote submissions will appear here.'],
 Orders:['Confirmed orders','Search orders by customer or status','No confirmed orders yet. Mark a request Confirmed to move it here.'],
 Artwork:['Confirmed artwork','Search by file name or customer','Confirm an order to collect its artwork here.']
};
export function matches(tab,o){
 if(tab==='Orders')return o.spsOutcome==='Confirmed';
 if(tab==='Artwork')return o.spsOutcome==='Confirmed';
 if(tab==='Quotes')return !!(o.source==='website'&&['mylar','print','quote'].includes(o.kind)||o.kind==='quote'||o.quotedAt||o.price||['Quoted','Confirmed'].includes(o.spsOutcome));
 return true
}
export function draft(o){
 const confirmed=o.spsOutcome==='Confirmed',kind=confirmed?'Invoice':'Quote';
 const ref=String(o.ref||o.id||'').trim(),amount=String(o.price??'').trim();
 if(!ref||!/^\d+(\.\d{1,2})?$/.test(amount)||!Number.isFinite(+amount))throw Error('Save a price and reference first.');
 const cash=Intl.NumberFormat('en-US',{currency:'USD',style:'currency'}).format(+amount);
 const subject='Saints Print Studio · '+kind+' '+ref;
 const body=['Hi'+(o.customer?' '+o.customer:'')+',','',confirmed?'Thank you for your order with Saints Print Studio. Here are your invoice details.':'Thank you for reaching out to Saints Print Studio. Here’s your quote.','',kind+' #'+ref,o.item||o.product,o.quantity?'Quantity: '+o.quantity:'',(confirmed?'Order total: ':'Quoted total: ')+cash,'',confirmed?'Please reply with any questions about your order.':'Please reply to confirm or let me know what you’d like to change.','','Saints Print Studio','Saintsprintstudio@gmail.com','@saintsprintstudio'].filter(s=>s!=null).join('\n');
 return {subject,body,kind}
}
export function compose(o,card,{tel,mail}){
 const trigger=document.createElement('button'),panel=document.createElement('div');
 trigger.type='button';trigger.textContent=o.spsOutcome==='Confirmed'?'Create invoice':'Create quote';
 trigger.onclick=()=>{
  if(panel.childNodes.length){panel.hidden=!panel.hidden;return}
  let d;try{d=draft(o)}catch(e){panel.textContent=e.message;return}
  const input=document.createElement('textarea');input.rows=12;input.value=d.body;input.setAttribute('aria-label','Edit message');
  const links=document.createElement('div');links.className='row';
  function update(){
   links.replaceChildren();const body=encodeURIComponent(input.value);
   const add=(text,url)=>{const a=document.createElement('a');a.textContent=text;a.href=url;links.append(a)};
   if(tel)add('Messages','sms:'+tel+(/iPhone|iPad|iPod/.test(navigator.userAgent)?'&':'?')+'body='+body);
   if(mail)add('Email','mailto:'+encodeURIComponent(mail).replace('%40','@')+'?subject='+encodeURIComponent(d.subject)+'&body='+body)
  }
  input.oninput=update;update();
  const copy=document.createElement('button');copy.type='button';copy.textContent='Copy message';
  copy.onclick=async()=>{try{await navigator.clipboard.writeText(input.value);copy.textContent='Copied'}catch{input.select();copy.textContent='Select Copy'}};
  panel.append('Review before sending',input,links,copy)
 };
 card.append(trigger,panel)
}

