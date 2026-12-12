// Simulates whole games with the engine alone, over fast-forwarded days.
import * as E from '../api/_engine.js';
const H=3600e3;let now=Date.UTC(2026,11,12,0,30); // 7:30pm New York
let wins={};
for(let g=0;g<300;g++){
 const {st}=E.createGame({name:'Host',pk:'dish',pa:'pie',tz:'America/New_York',morning:'08:00',evening:'20:00',settings:{doctor:true,sheriff:true,jester:g%3===0,poll:true}},now);
 for(let i=1;i<7+(g%6);i++)E.addPlayer(st,{name:'P'+i});
 E.startGame(st,now);
 let t=now,steps=0;
 while(st.status==='live'&&steps++<60){
  const P=st.players,alive=P.map((p,i)=>i).filter(i=>P[i].alive),rnd=a=>a[Math.floor(Math.random()*a.length)];
  if(st.phase.kind==='night'){
   const tgt=rnd(alive.filter(i=>P[i].role!=='mafia'));
   P.forEach((p,i)=>{if(!p.alive)return;
    try{if(p.role==='mafia')E.act(st,i,'kill',Math.random()<.8?tgt:rnd(alive.filter(x=>x!==i)),t);
     if(p.role==='doctor'){const c=alive.filter(x=>x!==st.lastSave);E.act(st,i,'save',rnd(c),t)}
     if(p.role==='sheriff')E.act(st,i,'check',rnd(alive.filter(x=>x!==i)),t);
     E.act(st,i,'sus',rnd(alive.filter(x=>x!==i)),t);}catch(e){if(!e.user)throw e}});
  }else{
   const tgt=rnd(alive);
   P.forEach((p,i)=>{if(!p.alive)return;try{E.act(st,i,'vote',Math.random()<.6&&tgt!==i?tgt:rnd([-1,...alive.filter(x=>x!==i)]),t)}catch(e){if(!e.user)throw e}});
  }
  const before=st.phase.ends;
  t=st.phase.ends+60e3;E.resolveDue(st,t);
  if(st.status==='live'&&st.phase.ends<=before)throw new Error('phase did not advance');
 }
 if(st.status!=='over')throw new Error('game did not finish');
 wins[st.winner]=(wins[st.winner]||0)+1;
 if(g===0){const fmt=ms=>new Date(ms).toLocaleString('en-US',{timeZone:'America/New_York',weekday:'short',hour:'numeric',minute:'2-digit'});console.log('first game timeline:');st.events.forEach(e=>console.log(' ',e.type.padEnd(8),fmt(e.at),e.type==='morning'?'victim '+e.victim:e.type==='verdict'?'out '+e.v:e.winner||''));
  const v=E.view(st,0);console.log('final view keys',Object.keys(v).join(','));}
}
console.log('300 games finished. winners:',wins);
// schedule checks across DST and short gaps
const ny='America/New_York',f=ms=>new Date(ms).toLocaleString('en-US',{timeZone:ny});
console.log('7:30pm -> next 08:00:',f(E.nextAt(ny,'08:00',Date.UTC(2026,11,12,0,30))));
console.log('6:30am (gap<3h) -> next 08:00:',f(E.nextAt(ny,'08:00',Date.UTC(2026,11,12,11,30))));
console.log('DST spring forward, 8pm Mar 7 -> next 08:00:',f(E.nextAt(ny,'08:00',Date.UTC(2027,2,8,1,0))));
console.log('London 21:00 -> next 07:30:',new Date(E.nextAt('Europe/London','07:30',Date.UTC(2026,11,12,21))).toISOString());
