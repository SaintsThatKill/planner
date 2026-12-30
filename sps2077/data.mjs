export const stages=['New','Designing','Proof sent','Printing','Finishing','Shipped','Delivered'];
export function contact(notes=''){
 const field=k=>notes.split(/\r?\n/).find(l=>l.startsWith(k+': '))?.slice(k.length+2).trim()||'';
 const tel=field('Phone').replace(/[^\d+]/g,''),mail=field('Email'),ig=field('Instagram').replace(/^@/,'');
 return {tel:/^\+?\d{10,15}$/.test(tel)?tel:'',mail:/^[\w.+-]+@[\w.-]+\.[A-Za-z]+$/.test(mail)?mail:'',ig:/^[\w.]{1,30}$/.test(ig)?ig:''}
}
export function allowed(id,model){return !String(id).startsWith('lid-')||model==='snack-box'}
export const outcome=o=>o.spsOutcome||'Request';
export const conversion=rows=>({requests:rows.length,quoted:rows.filter(o=>o.quotedAt||o.spsOutcome==='Quoted').length,orders:rows.filter(o=>outcome(o)==='Confirmed').length});

