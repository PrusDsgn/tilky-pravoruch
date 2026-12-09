/* «Дорога для сну»: петля на заданий час з фінішем у точці зупинки і правило «пора до точки».
   Чисті функції без DOM. Звичайний скрипт: у браузері дає window.Sleep (потрібен window.Router), у Node — module.exports. */
(function(root,factory){const api=factory(typeof require==='function'?require('./router.js'):root.Router);if(typeof module==='object'&&module.exports)module.exports=api;else root.Sleep=api})(this,function(RT){
const{dist,bear,rad,route,nearestK,isCobble}=RT;
// SEC_PER_KM — скільки секунд триває петля через 6 точок кола на кожен км радіуса (медіана на дорогах Львова, розкид ±15%)
const SEC_PER_KM=800,FAR=500,MAJOR=new Set(['trunk','primary','secondary','tertiary']);
// Реальний час у дорозі (без штрафів): час ребра × множник заторів
function travelTime(g,p,jam){let s=0;for(const e of p)s+=g.E[e].t*Math.max(1,(jam&&jam[e])||1);return s}
function stats(g,p,jam){let cobbleM=0,signals=0,jamDelay=0;
  for(const e of p){const E=g.E[e];if(isCobble(E.w.tags))cobbleM+=E.len;if(g.SIG&&g.SIG.has(E.u))signals++;jamDelay+=E.t*(Math.max(1,(jam&&jam[e])||1)-1)}
  return{cobbleM,signals,jamDelay}}
const unrest=s=>s.cobbleM*2+s.signals*45+s.jamDelay;
// Пора до точки: якщо поїхати зараз, приїдемо не раніше середини вікна
function headHome(nowMs,startMs,win,ttdSec){return nowMs+ttdSec*1000>=startMs+(win.min+win.max)/2*1000}
// Точки петлі: коло навколо середини між стартом і точкою; перша — з боку старту.
// Два радіуси: петля ~1.2 і ~1.0 кінця вікна; два повороти кола × два напрямки обходу = 8 кандидатів.
function offset(c,m,b){return[c[0]+m*Math.cos(rad(b))/111320,c[1]+m*Math.sin(rad(b))/(111320*Math.cos(rad(c[0])))]}
function loopPoints(a,b,win,bbox){const c=[(a[0]+b[0])/2,(a[1]+b[1])/2],R0=1.2*win.max/SEC_PER_KM*1000,base=dist(a,c)>200?bear(c,a):0,out=[];
  // біля краю файлу доріг дороги обрізані — точки тримаємо щонайменше за ~2 км від краю
  const cl=p=>bbox?[Math.min(bbox[2]-.02,Math.max(bbox[0]+.02,p[0])),Math.min(bbox[3]-.02,Math.max(bbox[1]+.02,p[1]))]:p;
  for(const R of[R0,R0/1.2])for(const rot of[0,30])for(const dir of[1,-1]){const pts=[];for(let k=0;k<6;k++)pts.push(cl(offset(c,R,base+rot+dir*k*60)));out.push({R,rot,dir,pts})}
  return out}
// Проміжна точка — перехрестя на великій дорозі (ступінь > 2): з простого вузла дороги в тупик не виїхати без розвороту
const majors=new WeakMap();
function majorNodes(g){let a=majors.get(g);if(!a){const s=new Set();for(const E of g.E)if(MAJOR.has(E.w.tags.highway)&&g.deg(E.u)>2)s.add(E.u);a=[...s];majors.set(g,a)}return a}
function snapMajor(g,ll){let best=null,bd=Infinity;const k=Math.cos(rad(ll[0]));
  for(const id of majorNodes(g)){const p=g.N.get(id),dy=p[0]-ll[0],dx=(p[1]-ll[1])*k,d=dx*dx+dy*dy;if(d<bd){bd=d;best=id}}return best}
// Вузли біля точки: найближчий і ті, що не далі за нього більш ніж на 60 м
function near(g,ll){const K=nearestK(g,ll,3);if(!K.length)return K;const d0=dist(ll,g.N.get(K[0]));return K.filter(id=>dist(ll,g.N.get(id))<=d0+60)}
const mins=s=>Math.round(s/60);
// Частини старт → W1 → … → W6 → точка; кожна наступна стартує з останнього ребра попередньої (без розвороту).
// Якщо з проміжної точки далі не виїхати (пастка), переробляємо попередню частину одразу до наступної точки, минаючи пастку.
function legs(g,S,W,o){const L=[];
  const from=()=>L.length?{edge:L[L.length-1][L[L.length-1].length-1]}:S;
  for(let i=0;i<W.length;i++){let leg=route(g,from(),W[i],o);
    if(!leg&&L.length){L.pop();leg=route(g,from(),W[i],o)}
    if(!leg)return null;L.push(leg)}
  let p=L[0];for(let i=1;i<L.length;i++)p=p.concat(L[i].slice(1));return p}
function plan(g,start,dest,win,opts={}){
  const sl={jam:opts.jam||null,center:!!opts.center},o={sleep:sl},none=msg=>({p:null,time:0,kind:'none',stats:null,msg});
  const fromEdge=start&&start.edge!==undefined,S=fromEdge?start:near(g,start),T=near(g,dest);
  if(!fromEdge&&(!S.length||dist(start,g.N.get(S[0]))>FAR))return none('Старт поза картою доріг.');
  if(!T.length||dist(dest,g.N.get(T[0]))>FAR)return none('Точка зупинки поза картою доріг.');
  const sLL=fromEdge?g.N.get(g.E[start.edge].v):start;
  const res=(p,kind,msg='')=>{const time=travelTime(g,p,sl.jam);return{p,time,kind,stats:stats(g,p,sl.jam),msg}};
  const direct=route(g,S,T,o);
  if(!direct)return none('Від старту до точки зупинки дороги не знайшлося.');
  const dt=travelTime(g,direct,sl.jam);
  if(dt>=win.max)return res(direct,'direct',`Навіть прямий шлях до точки — ~${mins(dt)} хв, довше за ${mins(win.max)} хв. Їдь просто до точки.`);
  const C=[];
  for(const cand of loopPoints(sLL,dest,win,opts.bbox)){const p=legs(g,S,[...cand.pts.map(x=>[snapMajor(g,x)]),T],o);
    if(p){const t=travelTime(g,p,sl.jam),s=stats(g,p,sl.jam);C.push({p,t,s,u:unrest(s)})}}
  if(!C.length)return res(direct,'direct','Петлі не знайшлося — веду прямо до точки.');
  // з тих, що не коротші за вікно, — найспокійніша, якщо не довша за 1.25 вікна; інакше найкоротша з довгих; інакше найдовша
  const ok=C.filter(c=>c.t>=win.max),band=ok.filter(c=>c.t<=1.25*win.max);
  const best=band.length?band.reduce((a,b)=>b.u<a.u?b:a):ok.length?ok.reduce((a,b)=>b.t<a.t?b:a):C.reduce((a,b)=>b.t>a.t?b:a);
  return res(best.p,'loop',best.t<win.max?`Найдовша петля — ~${mins(best.t)} хв; продовжимо в дорозі.`:'')}
return{plan,travelTime,headHome,loopPoints,stats,legs};
});
