// Sync: keeps one binder on every device, stored in a secret gist on your own GitHub.
// Each device remembers the last version it shared (base), so it can tell "added here" from "removed there".
// Loaded after the main script and uses its variables. The key stays in this browser and only goes to api.github.com.
(()=>{
const FILE='card-binder.json',GH='https://api.github.com/gists';
const KEY='https://github.com/settings/personal-access-tokens/new?name=Card+binder+sync&description=Lets+the+card+app+save+your+binder+to+a+gist&expires_in=366&gists=write';
let S=load('cas.sync',null),state='off',note='',busyNow=false,again=false,last='',stale=false,dlg=null;
const J=JSON.stringify,eq=(a,b)=>J(a)===J(b);
const snap=()=>({v:1,saved:saved.map(c=>c.id),seen:[...seen],pages:pages.map(p=>[...p]),later:later.map(p=>[...p]),
  lists:Object.fromEntries(Object.entries(lists).map(([k,l])=>[k,{ids:[...l.ids],yes:[...l.yes],no:[...l.no]}])),suggested:load('cas.suggested',[]),votes:load('cas.votes',[])});
// Same content in any order counts as the same.
const canon=s=>J([[...s.saved].sort(),[...s.seen].sort(),s.pages,s.later,Object.keys(s.lists).sort().map(k=>[k,s.lists[k].ids,[...s.lists[k].yes].sort(),[...s.lists[k].no].sort()]),s.suggested.map(x=>x.t).sort(),[...s.votes].sort()]);
const set3=(b,l,r)=>{const B=new Set(b),L=new Set(l),R=new Set(r);return[...new Set([...r.filter(x=>L.has(x)||!B.has(x)),...l.filter(x=>!R.has(x)&&!B.has(x))])]};
const binderOf=s=>({pages:s.pages,later:s.later}),filled=s=>[...s.pages,...s.later].some(p=>p.some(Boolean));
function both(r,l){
  const used=new Set([...r.pages,...r.later].flat().filter(Boolean));
  const add=to=>to.map(p=>p.map(id=>id&&!used.has(id)?(used.add(id),id):'')).filter(p=>p.some(Boolean));
  return{pages:[...r.pages,...add(l.pages)],later:[...r.later,...add(l.later)]};
}
// Three-way merge. Returns null in .binder when both sides rearranged pages and you need to choose.
function merge(b,l,r,choice){
  const m={v:1,saved:set3(b?.saved||[],l.saved,r.saved),seen:set3(b?.seen||[],l.seen,r.seen),lists:{}};
  for(const k of new Set([...Object.keys(r.lists),...Object.keys(l.lists)])){
    const x=l.lists[k],y=r.lists[k],z=b?.lists[k];if(!x||!y){m.lists[k]=x||y;continue}
    const yes=set3(z?.yes||[],x.yes,y.yes),no=set3(z?.no||[],x.no,y.no).filter(id=>!yes.includes(id));
    m.lists[k]={ids:z&&eq(x.ids,z.ids)?y.ids:x.ids,yes,no};
  }
  const t=new Set(r.suggested.map(x=>x.t));m.suggested=[...r.suggested,...l.suggested.filter(x=>!t.has(x.t))];
  // Versus picks only ever add up, so a device still on an older version can't wipe them.
  m.votes=[...new Set([...r.votes,...l.votes])];
  const bl=binderOf(l),br=binderOf(r),bb=b&&binderOf(b);
  const pick=eq(bl,br)||(bb&&eq(bl,bb))||(!bb&&!filled(l))?br:(bb&&eq(br,bb))||(!bb&&!filled(r))?bl
    :choice==='here'?bl:choice==='there'?br:choice==='both'?both(br,bl):null;
  m.binder=pick;if(pick){m.pages=pick.pages;m.later=pick.later}
  return m;
}
async function gh(url,opt={}){
  const stop=new AbortController(),t=setTimeout(()=>stop.abort(),20000);let r;
  try{r=await fetch(url,{...opt,cache:'no-store',signal:stop.signal,headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+S.token,...(opt.body?{'Content-Type':'application/json'}:{})}})}
  catch{throw Error('offline')}finally{clearTimeout(t)}
  if(r.status===401)throw Error('key');if(r.status===404)throw Error('gone');if(r.status===403||r.status===429)throw Error(r.headers.get('x-ratelimit-remaining')==='0'||r.status===429?'busy':'permission');
  if(!r.ok)throw Error('github');return r.json();
}
const body=m=>{const{binder,...d}=m;return J({description:'Card binder (made by the card art app)',files:{[FILE]:{content:J(d)}}})};
async function read(g){
  const f=g.files?.[FILE];if(!f)throw Error('gone');
  const d=JSON.parse(f.truncated?await(await fetch(f.raw_url)).text():f.content);
  if(!Array.isArray(d.saved)||!Array.isArray(d.pages))throw Error('data');
  return{seen:[],later:[],lists:{},suggested:[],votes:[],...d};
}
const find=async()=>(await gh(GH+'?per_page=100')).filter(g=>g.files?.[FILE]).sort((a,b)=>a.created_at.localeCompare(b.created_at))[0];
const keep=()=>store('cas.sync',S);
// Cards saved from the Artists tab on another device aren't in cards.json, so look them up first.
async function lookUp(ids){
  await Promise.all(ids.filter(id=>!known(id)&&!byId(id)).map(async id=>{
    const d=await info(id);extra.set(id,d?fromInfo(d):{id,name:id,number:'',artist:'Unknown artist',set:'',promo:false,small:'',large:'',url:''})}));
}
function apply(m,l){
  m=JSON.parse(J(m)); // a copy, so later edits here can't change the remembered base
  const moved=!eq(binderOf(l),{pages:m.pages,later:m.later}),slot=gSlot;
  saved=m.saved.map(id=>byId(id)||known(id)).filter(Boolean);seen=new Set(m.seen);pages=m.pages;later=m.later;
  Object.keys(m.lists).forEach(k=>{lists[k]=m.lists[k]});store('cas.suggested',m.suggested);store('cas.votes',m.votes);persist();
  // Take cards you already swiped somewhere else out of the ones still to come.
  const cur=deck[pos],own=new Set(m.saved),go=list&&lists[list]?new Set(todo(list)):null;
  deck=[...deck.slice(0,pos),...deck.slice(pos).filter(c=>go?go.has(c.id):!seen.has(c.id)&&!own.has(c.id))];
  if(cur&&deck[pos]!==cur)draw();else{$('tabSaved').textContent=`Saved (${saved.length})`;if(cur)$('aPos').textContent=`Card ${pos+1} of ${deck.length}`+(list?`, by ${cur.artist}`:'')}
  if(moved){sel=null;if(slot)tab('binder')}
  if(!$('saved').hidden)drawSaved();if(!$('binder').hidden)drawBinder();
  saved.filter(c=>c.price===undefined).forEach(c=>getPrice(c));
}
const show=(s,n)=>{state=s;note=n||'';paint()};
async function run(){
  if(!S)return;if(busyNow){again=true;return}
  busyNow=true;show('working');
  try{
    let g;
    if(!S.gist){const f=await find();if(f){S.gist=f.id;keep()}}
    if(S.gist)try{g=await gh(`${GH}/${S.gist}`)}catch(e){if(e.message!=='gone')throw e;S.gist='';S.base=null;keep();const f=await find();if(f){S.gist=f.id;keep();g=await gh(`${GH}/${f.id}`)}}
    if(!g){
      const m=snap();g=await gh(GH,{method:'POST',body:J({...JSON.parse(body(m)),public:false})});
      S.gist=g.id;S.base=m;S.at=Date.now();keep();last=canon(m);
      if(!(await find()))throw Error('hidden');
    }else{
      let r=await read(g),ver=g.history?.[0]?.version;await lookUp(r.saved);
      while(busy)await new Promise(k=>setTimeout(k,100));
      let l=snap(),m=merge(S.base,l,r);
      if(!m.binder){
        const c=await ask(l,r);if(!c){show('paused','Choose which binder to keep, then it can sync.');return}
        store('cas.beforeSync',{here:binderOf(l),there:binderOf(r)});l=snap();m=merge(S.base,l,r,c);
      }
      if(canon(m)!==canon(l))apply(m,l);
      S.base=r;keep();
      for(let n=0;n<3&&canon(m)!==canon(r);n++){
        const w=await gh(`${GH}/${S.gist}`,{method:'PATCH',body:body(m)}),h=w.history||[];
        const mid=h[1]&&ver&&h[1].version!==ver?h[1].version:'';ver=h[0]?.version;
        if(!mid){r=m;break}
        // Another device saved in between. Fold that version in and save again.
        const r2=await read(await gh(`${GH}/${S.gist}/${mid}`));await lookUp(r2.saved);const now=snap();
        const m2=merge(S.base,now,r2,'there');apply(m2,now);S.base=r2;keep();r=m;m=m2;
      }
      const {binder,...done}=m;S.base=done;S.at=Date.now();keep();last=canon(done);
    }
    show('ok');
  }catch(e){
    const t={offline:"You're offline, or GitHub can't be reached. It will try again.",key:'This key no longer works. Disconnect, then connect with a new one.',
      permission:"This key can't save gists. Make a new one with the link here.",busy:'GitHub asked for a short break. It will try again.',hidden:"This key can't find its own file. Make a new one with the link here.",data:"The shared copy can't be read, so nothing was changed."};
    show(e.message==='offline'||e.message==='busy'?'wait':'error',t[e.message]||'Something went wrong. It will try again.');
    if(!t[e.message])console.error(e);
  }finally{busyNow=false;if(again){again=false;setTimeout(run,500)}}
}
// Both sides changed the binder: let the person choose.
function ask(l,r){return new Promise(ok=>{
  const d=el('dialog','zoom'),n=s=>`${s.pages.length} ${s.pages.length===1?'page':'pages'}, ${s.pages.flat().filter(Boolean).length} cards`;let c='';
  const b=(t,v)=>{const x=btn(t,()=>{c=v;d.close()});x.style.marginTop='8px';return x};
  d.append(el('b','','Which binder do you want to keep?'),el('p','','The pages here and in the shared copy are different. Saved cards and skips are combined either way.'),
    b(`This device (${n(l)})`,'here'),b(`Shared copy (${n(r)})`,'there'),b('Keep both, without repeats','both'),b('Decide later',''));
  d.onclose=()=>{d.remove();ok(c)};document.body.append(d);d.showModal();
})}
const ago=t=>{const s=(Date.now()-t)/1000;return s<60?'just now':s<3600?`${Math.floor(s/60)} min ago`:new Date(t).toLocaleString([],{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})};
const icon=btn('Sync',open_);icon.id='sync';document.querySelector('header').append(icon);
document.head.append(el('style','','#sync{flex:0 0 auto;padding:0 10px}#sync::before{content:"";display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:6px;background:var(--dim)}#sync[data-s=ok]::before{background:#5fbf77}#sync[data-s=working]::before{background:var(--accent)}#sync[data-s=error]::before,#sync[data-s=paused]::before,#sync[data-s=wait]::before{background:#e0705a}.syncbox{text-align:left}.syncbox button{margin-top:8px}.syncbox a{color:var(--accent)}@media(max-width:430px){header{gap:5px;padding:10px 8px}header button{font-size:14px;padding:0 4px}#sync{padding:0 6px}#sync::before{margin-right:4px}}'));
function paint(){
  icon.dataset.s=S?state:'off';icon.setAttribute('aria-label',!S?'Sync: off':{ok:'Sync: up to date',working:'Sync: working'}[state]||'Sync: needs attention');
  if(dlg)fill();
}
function fill(){
  if(!S){
    const f=el('form'),i=el('input'),a=el('a','','Make a key on GitHub'),e=el('p','dim',note);
    i.type='password';i.placeholder='Paste your key';i.autocomplete='off';i.setAttribute('aria-label','GitHub key');a.href=KEY;a.target='_blank';a.rel='noopener';
    const p1=el('p','','1. '),go=btn('Connect',null);p1.append(a,', then press Generate token and copy it.');go.type='submit';
    f.onsubmit=x=>{x.preventDefault();const t=i.value.trim();if(!t)return;S={token:t,gist:'',base:null,at:0};keep();note='';run()};
    f.append(p1,el('p','','2. Paste it here.'),i,go);
    dlg.replaceChildren(el('b','','Sync your binder'),el('p','','Keeps the same saves and pages on every device, in a secret file on your GitHub.'),f,e,btn('Close',()=>dlg.close()));return;
  }
  const t={ok:`Synced ${ago(S.at)}.`,working:'Syncing...'}[state]||note||'Not synced yet.';
  const copy=btn('Copy key for another device',async()=>{try{await navigator.clipboard.writeText(S.token);copy.textContent='Copied. Paste it in Sync on the other device'}catch{copy.textContent="Couldn't copy. Use the key you saved"}});
  dlg.replaceChildren(el('b','','Sync is on'),el('p','',t),el('p','dim',`${saved.length} saved cards, ${pages.length} pages. Changes are shared a few seconds after you make them.`),
    btn('Sync now',run),copy,btn('Disconnect this device',()=>{S=null;localStorage.removeItem('cas.sync');note='Disconnected. Your cards are still on this device.';show('off',note)}),btn('Close',()=>dlg.close()));
}
function open_(){dlg=el('dialog','zoom syncbox');dlg.onclose=()=>{dlg.remove();dlg=null};fill();document.body.append(dlg);dlg.showModal()}
paint();
const idle=()=>document.visibilityState==='visible'&&S&&!busyNow&&state!=='paused'&&!(state==='error'&&/key/.test(note));
// Another tab of the app changed things, so this one is out of date.
addEventListener('storage',e=>{if(/^cas\.(saved|seen|pages|later|lists|sync)$/.test(e.key||''))stale=true});
const wake=()=>{if(document.visibilityState!=='visible')return;if(stale)return location.reload();if(S&&ready_)run()};
let ready_=false,beat=0;
document.addEventListener('visibilitychange',wake);addEventListener('online',wake);
const wait=setInterval(()=>{if(!pool.size||$('next').disabled)return;clearInterval(wait);ready_=true;if(S)run();
  setInterval(()=>{if(!idle())return;if(++beat%15===0||state==='ok'&&canon(snap())!==last)run()},4000)},200);
})();
