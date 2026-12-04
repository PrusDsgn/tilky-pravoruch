// Імітація поїздок для логіки навігації: 20 випадкових маршрутів Львова, шум GPS ±10 і ±15 м, курс ±15°.
// node tests/nav-bench.mjs — похибка прогресу, хибні зʼїзди, неозвучені маневри.
import fs from 'node:fs';
import Router from '../router.js';
import Nav from '../nav.js';
const Rg=Router.decodeRegion(JSON.parse(fs.readFileSync(new URL('../data/roads-lviv.json',import.meta.url))));
let seed=99;const rnd=()=>(seed=(seed*16807)%2147483647)/2147483647;
let routes=0,km=0,worst=0,falseOff=0,missed=0,turns=0;const bad=[];
while(routes<20){const a=[49.805+rnd()*.06,23.97+rnd()*.12],b=[49.805+rnd()*.06,23.97+rnd()*.12];if(Router.dist(a,b)<1500)continue;
  const r=Router.planRegion(Rg,a,b);if(!r.p)continue;routes++;const g=r.g;
  const pts=[g.N.get(g.E[r.p[0]].u),...r.p.map(e=>g.N.get(g.E[e].v))];const rt=Nav.prep(pts,Router.describe(g,r.p,r.mode.lim).steps);km+=rt.total/1000;
  const posAt=s=>{let i=1;while(i<pts.length-1&&rt.cum[i]<s)i++;const k=(s-rt.cum[i-1])/((rt.cum[i]-rt.cum[i-1])||1);return[pts[i-1][0]+(pts[i][0]-pts[i-1][0])*k,pts[i-1][1]+(pts[i][1]-pts[i-1][1])*k]};
  for(const noise of[10,15]){let ns=routes*7+noise;const rn=()=>((ns=(ns*16807)%2147483647)/2147483647-.5)*2*noise;
    let s=null,st={n:0};const said=new Set(),spoken=new Set();
    for(let t=0;t<=rt.total;t+=14){const[la,lo]=posAt(t),ll=[la+rn()/111320,lo+rn()/71700];const[la2,lo2]=posAt(t+5);
      const heading=(Math.atan2((lo2-lo)*71700,(la2-la)*111320)*180/Math.PI+360+rn()*1.5)%360;
      const f=Nav.snap(rt,{ll,acc:noise,heading,speed:14},s);const e=Math.abs(f.s-t);if(e>worst)worst=e;if(e>40)bad.push(`маршрут ${routes}, шум ${noise}: ${t.toFixed(0)} м → ${f.s.toFixed(0)}`);s=f.s;
      st=Nav.offRoute(st,{off:f.off,acc:noise});if(st.out){falseOff++;st={n:0}}
      const n=Nav.next(rt,s);if(Nav.say(n.i,n.step,n.dist,14,said,n.then)){spoken.add(n.i);for(const x of n.then)spoken.add(x.i)}}
    rt.steps.forEach((x,i)=>{if(!/^(Рушай|Прямо)/.test(x.txt)){turns++;if(!spoken.has(i)){missed++;console.log("пропущено:",rt.steps.slice(Math.max(0,i-2),i+2).map(y=>Math.round(y.s)+" "+y.txt).join(" | "))}}})}}
console.log(`маршрутів ${routes}, ${km.toFixed(0)} км ×2 шуми · найбільша похибка прогресу ${worst.toFixed(0)} м · хибних з'їздів ${falseOff} · неозвучених маневрів ${missed}/${turns}`);
console.log(bad.slice(0,8).join('\n'));
