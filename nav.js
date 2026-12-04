/* Логіка навігації «Тільки праворуч»: прив'язка до маршруту, наступний маневр, з'їзд, фрази для голосу.
   Чисті функції без DOM. Звичайний скрипт: у браузері дає window.Nav, у Node (тести) — module.exports. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.Nav=api})(this,function(){
const K=111320,rad=x=>x*Math.PI/180;
function dist(a,b){const dl=rad(b[0]-a[0]),dn=rad(b[1]-a[1]);const h=Math.sin(dl/2)**2+Math.cos(rad(a[0]))*Math.cos(rad(b[0]))*Math.sin(dn/2)**2;return 2*6371000*Math.asin(Math.sqrt(h))}

// Маршрут для навігації: точки, накопичена відстань (м) і кроки з позицією s на маршруті.
// d у кроках — відстань від попереднього кроку (як дає describe()).
function prep(pts,steps){
  const cum=[0];for(let i=1;i<pts.length;i++)cum.push(cum[i-1]+dist(pts[i-1],pts[i]));
  let s=0;return{pts,cum,total:cum[cum.length-1],steps:steps.map(x=>({...x,s:s+=x.d||0}))}}

const ACC=30,AHEAD=250,BACK=30,FAR=40;
// Прив'язка точки GPS до маршруту. prev — попередній прогрес (м) або null.
// Шукаємо лише трохи назад і вперед від prev: маршрут може проходити ту саму вулицю двічі в різні боки.
// Точність гірша за 30 м — не прив'язуємо.
function snap(rt,fix,prev){
  if(!(fix.acc<=ACC))return{ok:false,off:Infinity};
  const[la,lo]=fix.ll,c=Math.cos(rad(la)),P=rt.pts,C=rt.cum;
  const xy=p=>[(p[1]-lo)*K*c,(p[0]-la)*K];
  const useHead=fix.heading!=null&&!(fix.speed<2);
  // Кандидати по відрізках. Правдоподібні — до +15 м від найближчого. Беремо найраніший правдоподібний прохід
  // (петля навколо кварталу може повернутись майже в ту саму точку, але авто не пропустить петлю, не проїхавши її),
  // а в ньому (60 м по маршруту) — найближчий відрізок, щоб на поворотах не відставати.
  const best=(from,to,head)=>{const all=[];
    for(let i=0;i+1<P.length;i++){if(C[i+1]<from||C[i]>to)continue;
      const[ax,ay]=xy(P[i]),[bx,by]=xy(P[i+1]),dx=bx-ax,dy=by-ay,L2=dx*dx+dy*dy;
      if(head){const br=(Math.atan2(dx,dy)*180/Math.PI+360)%360,df=Math.abs(((br-fix.heading+540)%360)-180);if(df>90)continue}
      const t=L2?Math.max(0,Math.min(1,-(ax*dx+ay*dy)/L2)):0,px=ax+dx*t,py=ay+dy*t,off=Math.hypot(px,py);
      all.push({off,s:C[i]+(C[i+1]-C[i])*t,seg:i,ll:[la+py/K,lo+px/(K*c)]})}
    if(!all.length)return null;const m=Math.min(...all.map(x=>x.off)),ok=all.filter(x=>x.off<=m+15);
    return ok.filter(x=>x.s<=ok[0].s+60).reduce((a,b)=>b.off<a.off?b:a)};
  // Курс руху (якщо GPS його дає) відкидає відрізки, що йдуть у інший бік: «шпилька», та сама вулиця туди й назад
  const pick=(from,to)=>(useHead&&best(from,to,true))||best(from,to,false);
  let r;
  if(prev==null)r=pick(0,rt.total);
  else{r=pick(prev-BACK,prev+AHEAD);
    // після провалу GPS авто могло проїхати далі вікна — шукаємо далі вперед
    if(!r||r.off>FAR){const r2=pick(prev-BACK,rt.total);if(r2&&(!r||r2.off<r.off))r=r2}}
  return r?{ok:true,...r}:{ok:false,off:Infinity}}

// Наступний маневр після прогресу s. «Рушай» і «Прямо, далі…» — не маневри.
// then — маневри одразу за ним, кожен ближче 50 м до попереднього: їх озвучуємо разом,
// бо авто може проскочити кілька маневрів між двома зчитуваннями GPS.
const isTurn=x=>!/^(Рушай|Прямо)/.test(x.txt);
function next(rt,s){const S=rt.steps;let i=S.findIndex(x=>x.s>s&&isTurn(x));if(i<0)i=S.length-1;
  const then=[];for(let k=i+1,last=S[i].s;k<S.length&&then.length<3;k++){if(!isTurn(S[k]))continue;if(S[k].s-last>50)break;then.push({i:k,step:S[k]});last=S[k].s}
  return{i,step:S[i],dist:S[i].s-s,then}}

// З'їзд: N зчитувань поспіль далі OFF м від маршруту. Зчитування з точністю гіршою за ACC не рахуються й не скидають.
const OFF=35,N=3;
function offRoute(st,fix){if(!(fix.acc<=ACC))return{n:st.n||0,out:(st.n||0)>=N};
  const n=fix.off>OFF?(st.n||0)+1:0;return{n,out:n>=N}}

// Фраза для голосу: за ~300 м і перед самим поворотом (≈6 с їзди, не менше 40 м), кожна один раз.
// said — множина вже сказаного; функція сама її доповнює.
const round=d=>d>=100?Math.round(d/50)*50:Math.max(10,Math.round(d/10)*10);
const spoken=t=>(t[0].toLowerCase()+t.slice(1)).replace(/ на (вулиця|площа|алея|набережна) /,(m,w)=>' на '+{вулиця:'вулицю',площа:'площу',алея:'алею',набережна:'набережну'}[w]+' ');
function say(i,step,dist,speed,said,then=[]){
  const fin=/^Фініш/.test(step.txt);let body=fin?'фініш':spoken(step.txt),prev=step.txt;
  for(const x of then){if(x.step.txt!==prev)body+=', далі '+spoken(x.step.txt);prev=x.step.txt}// однакові підряд — один раз
  const mark=k=>{said.add(i+k);for(const x of then)said.add(x.i+k)};
  if(dist<=Math.max(40,(speed||0)*6)){if(said.has(i+':near'))return null;mark(':near');mark(':far');
    return fin?'Ви на місці':body[0].toUpperCase()+body.slice(1)}
  if(dist<=300){if(said.has(i+':far'))return null;mark(':far');return'Через '+round(dist)+' метрів '+body}
  return null}

// ── Напрямок камери ──
function bear(a,b){const y=Math.sin(rad(b[1]-a[1]))*Math.cos(rad(b[0])),x=Math.cos(rad(a[0]))*Math.sin(rad(b[0]))-Math.sin(rad(a[0]))*Math.cos(rad(b[0]))*Math.cos(rad(b[1]-a[1]));return(Math.atan2(y,x)*180/Math.PI+360)%360}
function pointAt(rt,s){const P=rt.pts,C=rt.cum;s=Math.max(0,Math.min(rt.total,s));let i=1;while(i<P.length-1&&C[i]<s)i++;
  const k=(s-C[i-1])/((C[i]-C[i-1])||1);return[P[i-1][0]+(P[i][0]-P[i-1][0])*k,P[i-1][1]+(P[i][1]-P[i-1][1])*k]}
// Куди дивиться камера: на ходу (> 2 м/с) — курс GPS; повільно — напрямок маршруту на 30 м уперед
// (перед поворотом камера вже дивиться за нього); без прив'язки — напрямок останнього руху (від 8 м);
// стоїмо — попередній. last — {deg, ll} з минулого разу.
function course(rt,f,fix,last){
  if(fix.heading!=null&&fix.speed>2)return fix.heading;
  if(f&&f.ok)return bear(pointAt(rt,f.s),pointAt(rt,f.s+30));
  if(last&&fix.ll&&dist(last.ll,fix.ll)>=8)return bear(last.ll,fix.ll);
  return last?last.deg:0}
// Плавний поворот: частка k шляху від a до b найкоротшою дугою (через 0°, а не через 180°)
function turnToward(a,b,k){return(a+(((b-a+540)%360)-180)*k+360)%360}

return{prep,snap,next,offRoute,say,course,turnToward,pointAt,dist};
});
