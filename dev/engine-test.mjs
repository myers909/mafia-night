// Simulates whole games with the engine alone, over fast-forwarded days.
import * as E from '../api/_engine.js';
const H=3600e3;let now=Date.UTC(2026,11,12,0,30); // 7:30pm New York
let wins={},stats={left:0,hostMoves:0,pardons:0,ghostVotes:0,trials:0,noTrialDays:0,bar:0,gos:0,roles:{}};
for(let g=0;g<300;g++){
 const edition=g%2?'clues':'classic';
 const {st}=E.createGame({name:'Host',pk:'dish',pa:'pie',tz:'America/New_York',morning:'08:00',evening:'20:00',settings:{doctor:true,sheriff:true,jester:g%3===0,poll:true,edition}},now);
 for(let i=1;i<7+(g%6);i++)E.addPlayer(st,{name:'P'+i});
 E.startGame(st,now);
 st.players.forEach(p=>stats.roles[p.role]=(stats.roles[p.role]||0)+1);
 if(edition==='clues'){const v=E.view(st,st.players.findIndex(p=>p.role==='mafia'));if(!v.me.bluffs||!v.me.bluffs.length)throw new Error('mafia got no bluffs');
  const dealt=new Set(st.players.map(p=>p.role));if(v.me.bluffs.some(b=>b!=='townsperson'&&dealt.has(b)))throw new Error('bluff is a real role');
  if(st.events[0].roles.length<5)throw new Error('start event should list the whole pool')}
 const flaky=g%4===0?st.players.length-1:-1;   // one player in every fourth game never opens the app
 let t=now,steps=0;
 while(st.status==='live'&&steps++<60){
  const P=st.players,alive=P.map((p,i)=>i).filter(i=>P[i].alive),rnd=a=>a[Math.floor(Math.random()*a.length)];
  const here=i=>i!==flaky&&(E.touch(st,i,t+Math.random()*3600e3),true);
  if(st.phase.kind==='night'){
   const tgt=rnd(alive.filter(i=>P[i].role!=='mafia'));
   P.forEach((p,i)=>{if(!p.alive||!here(i))return;
    const v=E.view(st,i);if(v.mine.info){if(p.role==='bartender'){stats.bar++;if(P[v.mine.info.t].role==='mafia')throw new Error('bartender lied')}else{stats.gos++;const r=[P[v.mine.info.a].role,P[v.mine.info.b].role];if(r.filter(x=>x==='mafia').length!==1)throw new Error('gossip pair wrong')}}
    if(v.players.some((q,j)=>j!==i&&q.role&&st.status==='live'))throw new Error('role leak at night');
    try{if(p.role==='mafia')E.act(st,i,'kill',Math.random()<.8?tgt:rnd(alive.filter(x=>x!==i)),t);
     if(p.role==='doctor'&&Math.random()<.7){const c=alive.filter(x=>x!==st.lastSave);E.act(st,i,'save',rnd(c),t)}
     if(p.role==='sheriff')E.act(st,i,'check',rnd(alive.filter(x=>x!==i)),t);
     E.act(st,i,'sus',rnd(alive.filter(x=>x!==i)),t);}catch(e){if(!e.user)throw e}});
  }else{
   const tgt=rnd(alive);
   // accusations and seconds
   P.forEach((p,i)=>{if(!p.alive||!here(i))return;try{
    if(Math.random()<.3)E.act(st,i,'accuse',rnd(alive.filter(x=>x!==i)),t);
    if(Math.random()<.4){const a=rnd(st.acts.acc);if(a)E.act(st,i,'second',a.t,t)}
    if(Math.random()<.2)E.act(st,i,'claim',0,t,{role:rnd(E.CLAIMABLE),note:'trust me'});
    if(p.role==='mayor'&&Math.random()<.3){const on=st.acts.acc.filter(a=>a.sec!=null&&a.t!==i);if(on.length)E.act(st,i,'pardon',on[0].t,t)}
   }catch(e){if(!e.user)throw e}});
   const onTrial=st.acts.acc.filter(a=>a.sec!=null).map(a=>a.t);
   if(!onTrial.length)stats.noTrialDays++;
   P.forEach((p,i)=>{if(!here(i))return;if(!p.alive&&(p.ghostUsed||Math.random()<.6))return;
    try{E.act(st,i,'vote',onTrial.length&&Math.random()<.85?(onTrial.includes(tgt)?tgt:rnd(onTrial)):-1,t)}catch(e){if(!e.user)throw e}});
   // voting for someone not on trial must fail
   const off=alive.find(i=>!onTrial.includes(i)&&i!==alive[0]);if(off!==undefined&&P[alive[0]].alive){try{E.act(st,alive[0],'vote',off,t);throw new Error('vote off trial accepted')}catch(e){if(!e.user)throw e}}
  }
  const before=st.phase.ends,nEv=st.events.length,host0=st.host;
  t=st.phase.ends+60e3;E.resolveDue(st,t);
  st.events.slice(nEv).forEach(e=>{if(e.left)stats.left+=e.left.length;if(e.host!=null)stats.hostMoves++;if(e.pardon)stats.pardons++;if(e.trials)stats.trials+=e.trials});
  if(st.status==='live'&&st.phase.ends<=before)throw new Error('phase did not advance');
 }
 if(st.status!=='over')throw new Error('game did not finish');
 st.log.forEach(l=>(l.votes||[]).forEach(v=>{if(v.g)stats.ghostVotes++}));
 if(flaky>=0&&st.players[flaky].alive&&st.events.length>4)throw new Error('flaky player never left');
 wins[st.winner]=(wins[st.winner]||0)+1;
 if(g===0){const fmt=ms=>new Date(ms).toLocaleString('en-US',{timeZone:'America/New_York',weekday:'short',hour:'numeric',minute:'2-digit'});console.log('first game timeline:');st.events.forEach(e=>console.log(' ',e.type.padEnd(8),fmt(e.at),e.type==='morning'?'victim '+e.victim:e.type==='verdict'?'out '+e.v:e.winner||'',e.left?'left '+e.left:'',e.host!=null?'host->'+e.host:''));
  const v=E.view(st,0);console.log('final view keys',Object.keys(v).join(','));}
}
console.log('stats',JSON.stringify(stats));
console.log('300 games finished. winners:',wins);
// schedule checks across DST and short gaps
const ny='America/New_York',f=ms=>new Date(ms).toLocaleString('en-US',{timeZone:ny});
console.log('7:30pm -> next 08:00:',f(E.nextAt(ny,'08:00',Date.UTC(2026,11,12,0,30))));
console.log('6:30am (gap<3h) -> next 08:00:',f(E.nextAt(ny,'08:00',Date.UTC(2026,11,12,11,30))));
console.log('DST spring forward, 8pm Mar 7 -> next 08:00:',f(E.nextAt(ny,'08:00',Date.UTC(2027,2,8,1,0))));
console.log('London 21:00 -> next 07:30:',new Date(E.nextAt('Europe/London','07:30',Date.UTC(2026,11,12,21))).toISOString());
