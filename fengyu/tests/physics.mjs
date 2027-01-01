const w=await import('../js/world.js');const {Player}=await import('../js/player.js');
const dt=1/60;
function bot(name,x,z,y,goal,secs,opt={}){const p=new Player();p.maxStamina=p.stamina=opt.st||100;p.place(x,y??w.top(x,z)+.1,z);let st='',tr=[],mn=999,t=0,ok=false;
 for(;t<secs;t+=dt){const wob=opt.nowob?0:Math.sin(t*.9)*.45;const dx=goal[0]-p.pos.x,dz=goal[1]-p.pos.z,d=Math.hypot(dx,dz)||1;const ca=Math.cos(wob),sa=Math.sin(wob);const i={x:(dx*ca-dz*sa)/d,z:(dx*sa+dz*ca)/d,f:1,s:0,jump:!!opt.jump?.(p,t),sprint:!!opt.sprint,drop:false};
  p.step(dt,i);mn=Math.min(mn,p.stamina);if(p.state!==st){st=p.state;tr.push(t.toFixed(1)+st+'@'+p.pos.y.toFixed(1))}
  if([p.pos.x,p.pos.y,p.pos.z].some(isNaN)){console.log('NaN');break}
  if(d<1.2&&(!opt.minY||p.pos.y>opt.minY)){ok=true;break}}
 console.log((ok?'OK  ':'FAIL'),name,t.toFixed(1)+'s minSt',mn.toFixed(0),'pos',p.pos.toArray().map(v=>v.toFixed(1)).join(),'|',tr.length>24?tr.slice(0,12).join(' ')+' ... '+tr.slice(-5).join(' ')+' n='+tr.length:tr.join(' '));return p}
for(const t of w.TOWERS)for(const a of [0,1.7,3.6])bot('tower '+t.id+a,t.x+Math.cos(a)*12,t.z+Math.sin(a)*12,undefined,[t.x+.01,t.z],60,{minY:t.y-1});
bot('spawn->A',12,168,undefined,[72,92],90,{minY:37});
bot('A->shrine',60,40,undefined,[w.SHRINE.x,w.SHRINE.z],120,{minY:60});
bot('mesa from south',-128,20,undefined,[-128,-48],90,{minY:55});
bot('swim+climb C',140,-92,undefined,[186,-92],90,{minY:50});
let g=(p,t)=>p.state==='air'&&p.vel.y<0&&p.airT>.3;
bot('glide shrine->C',15,-42,undefined,[186,-92],60,{jump:g,minY:30});
bot('glide r2',-6,2,undefined,[-4,122],60,{jump:g});
w.UPDRAFTS[0].on=true;bot('updraft->sky',-3,-38,undefined,[2.1,-38],3,{});
