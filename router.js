/* Роутер «Тільки праворуч»: граф доріг і пошук маршруту без лівих поворотів і розворотів.
   Звичайний скрипт: у браузері дає window.Router, у Node (тести) — module.exports. Без залежностей. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.Router=api})(this,function(){
const SPEED={motorway:90,trunk:70,primary:50,secondary:45,tertiary:40,unclassified:30,residential:25,living_street:10,motorway_link:50,trunk_link:40,primary_link:35,secondary_link:30,tertiary_link:30};
function decodeRegion(z){
  const n=z.lat.length,S=z.scale,lat=new Float64Array(n),lon=new Float64Array(n);let a=0,b=0;
  for(let i=0;i<n;i++){a+=z.lat[i];b+=z.lon[i];lat[i]=a/S;lon[i]=b/S}
  const W=z.ways,ways=[];let p=0,prev=0;
  while(p<W.length){const c=W[p++],f=W[p++],nm=W[p++],k=W[p++],nodes=new Int32Array(k);
    for(let j=0;j<k;j++){prev+=W[p++];nodes[j]=prev}ways.push({c,f,nm,nodes})}
  // sig — вузли зі світлофорами (з v2 файлу; у старих файлах їх нема)
  const sig=new Set();let q=0;for(const x of z.sig||[]){q+=x;sig.add(q)}
  return{bbox:z.bbox,generated:z.generated,classes:z.classes,names:z.names,lat,lon,ways,rest:z.rest||[],sig};
}
// Вирізає з файлу лише дороги в районі маршруту — граф будується швидко і не їсть пам'ять телефона
const subCache=new Map();
function regionSubset(Rg,bb){
  const key=bb.join();if(subCache.has(key))return subCache.get(key);
  const[s,w,n,e]=bb,inb=i=>Rg.lat[i]>=s&&Rg.lat[i]<=n&&Rg.lon[i]>=w&&Rg.lon[i]<=e;
  const els=[],used=new Set();
  Rg.ways.forEach((wy,id)=>{let hit=false;for(const i of wy.nodes)if(inb(i)){hit=true;break}
    if(!hit)return;const tags={highway:Rg.classes[wy.c]};
    if(wy.f&1)tags.oneway='yes';else if(wy.f&2)tags.oneway='-1';if(wy.f&4)tags.junction='roundabout';if(wy.f&8)tags.cobble='yes';if(wy.nm)tags.name=Rg.names[wy.nm-1];
    els.push({type:'way',id,tags,nodes:Array.from(wy.nodes)});for(const i of wy.nodes)used.add(i)});
  for(const i of used){const nd={type:'node',id:i,lat:Rg.lat[i],lon:Rg.lon[i]};if(Rg.sig&&Rg.sig.has(i))nd.sig=true;els.push(nd)}
  const inSub=new Set(els.filter(e=>e.type==='way').map(e=>e.id)),rs=[];
  for(let k=0;k<Rg.rest.length;k+=4)if(inSub.has(Rg.rest[k])&&inSub.has(Rg.rest[k+2]))rs.push(Rg.rest.slice(k,k+4));
  const d={elements:els,restrictions:rs};subCache.clear();subCache.set(key,d);return d;
}
const R=6371000,rad=x=>x*Math.PI/180;
function dist(a,b){const dl=rad(b[0]-a[0]),dn=rad(b[1]-a[1]);const h=Math.sin(dl/2)**2+Math.cos(rad(a[0]))*Math.cos(rad(b[0]))*Math.sin(dn/2)**2;return 2*R*Math.asin(Math.sqrt(h))}
function bear(a,b){const y=Math.sin(rad(b[1]-a[1]))*Math.cos(rad(b[0])),x=Math.cos(rad(a[0]))*Math.sin(rad(b[0]))-Math.sin(rad(a[0]))*Math.cos(rad(b[0]))*Math.cos(rad(b[1]-a[1]));return(Math.atan2(y,x)*180/Math.PI+360)%360}
const norm=d=>((d+540)%360)-180;
function build(d){
  const N=new Map(),SIG=new Set();for(const e of d.elements)if(e.type==='node'){N.set(e.id,[e.lat,e.lon]);if(e.sig)SIG.add(e.id)}
  const E=[],out=new Map(),nb=new Map();
  // bi — напрямок в'їзду в перехрестя, bo — напрямок виїзду; обидва усереднені на ~25 м,
  // щоб короткі шматочки дороги біля перехрестя не "ховали" лівий поворот
  let vmax=0;const add=(u,v,w,len,bi,bo)=>{const sp=SPEED[w.tags.highway]/3.6;if(sp>vmax)vmax=sp;E.push({u,v,w,len,t:len/sp,bi,bo});
    if(!out.has(u))out.set(u,[]);out.get(u).push(E.length-1)};
  const S=25;
  for(const w of d.elements){if(w.type!=='way')continue;const t=w.tags,o=t.oneway;
    const fwdOnly=o==='yes'||o==='1'||o==='true'||t.junction==='roundabout'||t.junction==='circular'||t.highway==='motorway';
    const rev=o==='-1';
    const ids=w.nodes.filter(n=>N.has(n)),P=ids.map(n=>N.get(n));if(P.length<2)continue;
    const C=[0];for(let i=1;i<P.length;i++)C.push(C[i-1]+dist(P[i-1],P[i]));const end=C[C.length-1];
    const at=x=>{x=Math.max(0,Math.min(end,x));let i=1;while(i<C.length-1&&C[i]<x)i++;const k=C[i]-C[i-1]?(x-C[i-1])/(C[i]-C[i-1]):0;
      return[P[i-1][0]+(P[i][0]-P[i-1][0])*k,P[i-1][1]+(P[i][1]-P[i-1][1])*k]};
    for(let i=0;i+1<P.length;i++){const u=ids[i],v=ids[i+1],len=C[i+1]-C[i];
      for(const[x,y]of[[u,v],[v,u]]){if(!nb.has(x))nb.set(x,new Set());nb.get(x).add(y)}
      if(!rev)add(u,v,w,len,bear(at(C[i+1]-S),P[i+1]),bear(P[i],at(C[i]+S)));
      if(!fwdOnly||rev)add(v,u,w,len,bear(at(C[i]+S),P[i]),bear(P[i+1],at(C[i+1]-S)))}}
  const D=new Map();for(const[k,s]of nb)D.set(k,s.size);
  // заборони поворотів: ключ «дорога звідки|вузол» → заборонені (no) або єдино дозволені (only) дороги «куди»
  const RS=new Map();for(const[fr,via,to,only]of d.restrictions||[]){const k=fr+'|'+via;if(!RS.has(k))RS.set(k,{no:new Set(),only:new Set()});RS.get(k)[only?'only':'no'].add(to)}
  // vmax — найбільша швидкість у графі (м/с): точніша оцінка A* для режиму сну
  return{N,E,out,deg:id=>D.get(id)||0,RS,SIG,vmax};
}
function nearestK(g,p,k){const a=[];for(const id of g.out.keys())a.push([dist(p,g.N.get(id)),id]);a.sort((x,y)=>x[0]-y[0]);return a.slice(0,k).map(x=>x[1])}
function nearest(g,p){let best=null,bd=1e18;for(const id of g.out.keys()){const d=dist(p,g.N.get(id));if(d<bd){bd=d;best=id}}return best}
// Їхати далі тією самою дорогою, коли вона на перехресті вигинається ліворуч, — не поворот, а рух прямо.
// Умови: та сама дорога (той самий шлях OSM або та сама назва), вигин не більше 60°,
// і кожен інший варіант з цього вузла (крім розвороту) повертає щонайменше на 20° різкіше.
function follows(g,E1,E2,dl){
  if(dl<-60||!(E1.w===E2.w||(E1.w.tags.name&&E1.w.tags.name===E2.w.tags.name)))return false;
  for(const f of g.out.get(E1.v)||[]){const X=g.E[f];if(X===E2||X.v===E1.u)continue;
    if(Math.abs(norm(X.bo-E1.bi))<Math.abs(dl)+20)return false}
  return true}
// «Дорога для сну»: ціна ребра — час × множник заторів + штрафи (секунди). Штраф — не заборона: до точки на бруківці доїдемо.
const SLEEP_CONST={COBBLE_BASE:300,COBBLE_PER_M:2,SIGNAL:45,MINOR:0.5,CENTER:0.5,CENTER_R:2500};
const COBBLE=new Set(['sett','cobblestone','unhewn_cobblestone']),MINOR=new Set(['residential','living_street','unclassified']),CENTER=[49.8419,24.0315];
const isCobble=tg=>tg.cobble==='yes'||COBBLE.has(tg.surface);
function sleepPen(g,e,sl){const E=g.E[e],tg=E.w.tags,C=SLEEP_CONST;let p=0;
  if(isCobble(tg))p+=C.COBBLE_BASE+C.COBBLE_PER_M*E.len;
  if(g.SIG&&g.SIG.has(E.u))p+=C.SIGNAL;
  if(MINOR.has(tg.highway))p+=C.MINOR*E.t;
  // без даних про корки центр вважаємо заторним
  if(sl&&sl.center&&dist(g.N.get(E.u),CENTER)<C.CENTER_R)p+=C.CENTER*E.t;
  return p}
// s — список вузлів старту або {edge:e}: авто вже на ребрі e, маршрут починається з нього (без розвороту).
// o.sleep={jam,center} — режим сну: без правила лівих, розворот і поворот гостріше 155° на перехресті заборонені.
function route(g,s,t,o={lim:-25,ways:false}){
  const n=g.E.length,cost=new Float64Array(n).fill(Infinity),prev=new Int32Array(n).fill(-1),H=[];
  const push=(c,e)=>{H.push([c,e]);let i=H.length-1;while(i>0){const p=(i-1)>>1;if(H[p][0]<=H[i][0])break;[H[p],H[i]]=[H[i],H[p]];i=p}};
  const pop=()=>{const top=H[0],last=H.pop();if(H.length){H[0]=last;let i=0;for(;;){const l=2*i+1,r=l+1;let m=i;if(l<H.length&&H[l][0]<H[m][0])m=l;if(r<H.length&&H[r][0]<H[m][0])m=r;if(m===i)break;[H[m],H[i]]=[H[i],H[m]];i=m}}return top};
  // A*: оцінка часу до фінішу по прямій на 90 км/год (у режимі сну — на найбільшій швидкості графа) — шукає в бік цілі
  // s і t можуть бути списками найближчих вузлів: один пошук замість перебору всіх пар
  // множник заторів не менше 1, штрафи не від'ємні — оцінка A* лишається чесною
  const sl=o.sleep,HV=sl&&g.vmax?g.vmax:25;
  const TS=new Set([].concat(t)),T=g.N.get([...TS][0]),hc=new Map(),h=v=>{let x=hc.get(v);if(x===undefined){x=dist(g.N.get(v),T)/HV;hc.set(v,x)}return x};
  const jam=sl&&sl.jam,ec=sl?e=>g.E[e].t*Math.max(1,(jam&&jam[e])||1)+sleepPen(g,e,sl):e=>g.E[e].t;
  if(s&&s.edge!==undefined){cost[s.edge]=0;push(h(g.E[s.edge].v),s.edge)}
  else for(const s0 of [].concat(s))for(const e of g.out.get(s0)||[]){const c0=ec(e);if(c0<cost[e]){cost[e]=c0;push(c0+h(g.E[e].v),e)}}
  while(H.length){const[f0,e]=pop();const c=cost[e];if(f0>c+h(g.E[e].v)+1e-9)continue;const E1=g.E[e];
    if(TS.has(E1.v)){const p=[];for(let x=e;x>=0;x=prev[x])p.push(x);return p.reverse()}
    const junction=g.deg(E1.v)>2;
    const rr=g.RS.size?g.RS.get(E1.w.id+'|'+E1.v):null;
    for(const f of g.out.get(E1.v)||[]){const E2=g.E[f];if(E2.v===E1.u)continue;
      if(rr&&(rr.no.has(E2.w.id)||(rr.only.size&&!rr.only.has(E2.w.id))))continue;
      const dl=norm(E2.bo-E1.bi);let pen=0;
      const ring=E1.w.tags.junction==='roundabout'&&E2.w.tags.junction==='roundabout';
      // правило діє на перехрестях і там, де одна дорога переходить в іншу
      // o.left — режим «найменше лівих»: лівий поворот не заборонений, а коштує стільки секунд (більше за будь-який об'їзд)
      if(sl){if(junction&&!ring&&Math.abs(dl)>155)continue}
      else if((junction||(o.ways&&E1.w!==E2.w))&&!ring){if(dl>155)continue;if(dl<o.lim&&!follows(g,E1,E2,dl)){if(!o.left)continue;pen=o.left}else if(dl>35)pen=8}
      const nc=c+ec(f)+pen;if(nc<cost[f]){cost[f]=nc;prev[f]=e;push(nc+h(E2.v),f)}}}
  return null;
}
function describe(g,path,lim=-35){
  const steps=[];let acc=0,total=0,time=0;const nm=w=>w.tags.name||w.tags.ref||'безіменна дорога';
  // at — точка маневру: по тапу на крок мапа наближається до неї
  steps.push({txt:'Рушай по: '+nm(g.E[path[0]].w),at:g.N.get(g.E[path[0]].u)});
  for(let i=0;i<path.length;i++){const e=g.E[path[i]],at=g.N.get(e.v);acc+=e.len;total+=e.len;time+=e.t;
    if(i+1<path.length){const f=g.E[path[i+1]];
      if(g.deg(e.v)>2||e.w!==f.w){const dl=norm(f.bo-e.bi);
        const ring=f.w.tags.junction==='roundabout';
        // лівий — та сама умова, що в route(), тож кількість лівих у кроках збігається з маршрутом
        if(g.deg(e.v)>2&&!(ring&&e.w.tags.junction==='roundabout')&&dl<lim&&!follows(g,e,f,dl)){steps.push({d:acc,txt:'Ліворуч на '+nm(f.w),at,left:true});acc=0}
        else if(ring&&e.w.tags.junction!=='roundabout'){steps.push({d:acc,txt:'На кільце праворуч',at});acc=0}
        else if(!ring&&e.w.tags.junction==='roundabout'){steps.push({d:acc,txt:'З кільця на '+nm(f.w),at});acc=0}
        else if(dl>35&&!ring){steps.push({d:acc,txt:'Праворуч на '+nm(f.w),at});acc=0}
        else if(nm(f.w)!==nm(e.w)&&!ring&&f.w.tags.name&&e.w.tags.name){steps.push({d:acc,txt:'Прямо, далі '+nm(f.w),at});acc=0}}}}
  steps.push({d:acc,txt:'Фініш',at:g.N.get(g.E[path[path.length-1]].v)});
  return{steps,total,time};
}
// Режими правила: спершу найсуворіший; якщо маршруту нема — трохи м'якше (легкі «тримайся лівіше» на розвилках)
// Останній — коли без лівих шляху нема зовсім: маршрут з найменшою кількістю лівих поворотів
const MODES=[{lim:-25,ways:false,n:''},{lim:-35,ways:false,n:' Дозволено легке «тримайся лівіше» до 35°.'},
  {lim:-35,ways:false,left:3600,n:' Без лівих поворотів шляху нема — це маршрут з найменшою кількістю лівих, вони позначені на мапі.'}];
const STRICT=MODES.filter(m=>!m.left),LEFT=MODES.filter(m=>m.left);
// Рамка навколо точок з прив'язкою до сітки 0.02°, щоб кеш спрацьовував для сусідніх точок
function bboxOf(a,b){const G=.02,fl=x=>+(Math.floor(x/G)*G).toFixed(2),ce=x=>+(Math.ceil(x/G)*G).toFixed(2);
  return[fl(Math.min(a[0],b[0])-.012),fl(Math.min(a[1],b[1])-.018),ce(Math.max(a[0],b[0])+.012),ce(Math.max(a[1],b[1])+.018)]}
function solve(g,a,b,modes=MODES){const SS=nearestK(g,a,3),TT=nearestK(g,b,3);
  for(const m of modes){const p=route(g,SS,TT,m);if(p)return{p,mode:m}}return{p:null,mode:MODES[0]}}
// Маршрут по готовому файлу доріг: граф будується лише для рамки навколо точок
const graphs=new WeakMap();const graphOf=d=>{let g=graphs.get(d);if(!g){g=build(d);graphs.set(d,g)}return g};
// Якщо в рамці шляху нема (обрізані краї дають штучні тупики, а об'їзд праворуч буває довгим) — шукаємо на всьому файлі.
let whole=null;
function wholeOf(Rg){if(!whole||whole.Rg!==Rg){const d=regionSubset(Rg,Rg.bbox);whole={Rg,d,g:graphOf(d)}}return whole}
// view — дороги навколо точок для сірої підкладки на мапі (увесь файл малювати на телефоні задорого)
// Порядок: без лівих у рамці → без лівих на всьому файлі → найменше лівих на всьому файлі.
function planRegion(Rg,a,b){const view=regionSubset(Rg,bboxOf(a,b));let d=view,g=graphOf(d),r=solve(g,a,b,STRICT);
  if(!r.p){({d,g}=wholeOf(Rg));r=solve(g,a,b,STRICT);
    if(!r.p)r=solve(g,a,b,LEFT)}
  return{d,g,view,...r}}
// Ребро під авто: найближче до 30 м; з відомим курсом — лише в напрямку руху (±60°)
function edgeNear(g,ll,hd){const kx=Math.cos(rad(ll[0]))*111320,ky=111320;let best=-1,bd=30.0001;
  for(let e=0;e<g.E.length;e++){const E=g.E[e],A=g.N.get(E.u),B=g.N.get(E.v);
    const ax=(A[1]-ll[1])*kx,ay=(A[0]-ll[0])*ky,bx=(B[1]-ll[1])*kx,by=(B[0]-ll[0])*ky;
    if((ax>bd&&bx>bd)||(ax<-bd&&bx<-bd)||(ay>bd&&by>bd)||(ay<-bd&&by<-bd))continue;
    const dx=bx-ax,dy=by-ay,L=dx*dx+dy*dy,k=L?Math.max(0,Math.min(1,-(ax*dx+ay*dy)/L)):0,d=Math.hypot(ax+dx*k,ay+dy*k);
    if(d>=bd)continue;if(hd!=null&&Math.abs(norm(bear(A,B)-hd))>60)continue;best=e;bd=d}
  return best}
return{SPEED,R,rad,dist,bear,norm,decodeRegion,regionSubset,build,nearestK,nearest,route,describe,MODES,bboxOf,solve,graphOf,planRegion,wholeOf,sleepPen,SLEEP_CONST,isCobble,edgeNear};
});
