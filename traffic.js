/* Затори TomTom для «Дороги для сну»: векторні плитки потоку (MVT) → множники часу для ребер графа.
   Звичайний скрипт: у браузері дає window.Traffic, у Node (тести) — module.exports. Без залежностей.
   Без ключа, без мережі, після ліміту чи тайм-ауту fetchJams дає null — тоді їдемо без даних про корки. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.Traffic=api})(this,function(){
const ZOOM=12,ROAD_TYPES='[0,1,2,3,4,5]';
// Плитки сітки Web Mercator, що покривають рамку [пд, зх, пн, сх]
function tilesFor(bb,z){const n=2**z,cl=v=>Math.max(0,Math.min(n-1,v));
  const tx=lon=>cl(Math.floor((lon+180)/360*n)),ty=lat=>{const r=lat*Math.PI/180;return cl(Math.floor((1-Math.log(Math.tan(r)+1/Math.cos(r))/Math.PI)/2*n))};
  const out=[];for(let x=tx(bb[1]);x<=tx(bb[3]);x++)for(let y=ty(bb[2]);y<=ty(bb[0]);y++)out.push({z,x,y});return out}
function toLL(z,x,y,px,py,extent=4096){const n=2**z,X=x+px/extent,Y=y+py/extent;
  return[Math.atan(Math.sinh(Math.PI*(1-2*Y/n)))*180/Math.PI,X/n*360-180]}
// ── Мінімальний читач protobuf: лише те, що треба для MVT ──
function reader(b){let p=0;const td=new TextDecoder();
  const varint=()=>{let v=0,m=1,x;do{x=b[p++];v+=(x&127)*m;m*=128}while(x>=128);return v};
  const r={get pos(){return p},end:b.length,varint,
    key(){const k=varint();return[Math.floor(k/8),k&7]},
    bytes(){const l=varint(),s=b.subarray(p,p+l);p+=l;return s},
    str(){return td.decode(r.bytes())},
    f64(){const v=new DataView(b.buffer,b.byteOffset+p,8).getFloat64(0,true);p+=8;return v},
    f32(){const v=new DataView(b.buffer,b.byteOffset+p,4).getFloat32(0,true);p+=4;return v},
    skip(w){if(w===0)varint();else if(w===1)p+=8;else if(w===2)p+=varint();else if(w===5)p+=4;else throw new Error('wire '+w)},
    // упаковані (або поодинокі) цілі
    ints(w,a){if(w===2){const s=reader(r.bytes());while(s.pos<s.end)a.push(s.varint())}else a.push(varint())}};
  return r}
const unzz=v=>v%2?-(v+1)/2:v/2;
function value(b){const r=reader(b);let v=null;while(r.pos<r.end){const[f,w]=r.key();
  if(f===1)v=r.str();else if(f===2)v=r.f32();else if(f===3)v=r.f64();else if(f===4||f===5)v=r.varint();else if(f===6)v=unzz(r.varint());else if(f===7)v=!!r.varint();else r.skip(w)}
  return v}
// Геометрія ліній: MoveTo починає нову лінію, LineTo додає точки, ClosePath (полігони) ігноруємо
function lines(cmds){const out=[];let x=0,y=0,cur=null,i=0;
  while(i<cmds.length){const c=cmds[i++],id=c&7,n=c>>3;
    if(id===7)continue;
    for(let k=0;k<n;k++){x+=unzz(cmds[i++]);y+=unzz(cmds[i++]);if(id===1){cur=[[x,y]];out.push(cur)}else if(cur)cur.push([x,y])}}
  return out.filter(l=>l.length>1)}
function decodeTile(buf){const r=reader(buf),out=[];
  while(r.pos<r.end){const[f,w]=r.key();if(f!==3){r.skip(w);continue}
    const L=reader(r.bytes());let name='',extent=4096;const keys=[],vals=[],raw=[];
    while(L.pos<L.end){const[g,v]=L.key();
      if(g===1)name=L.str();else if(g===2)raw.push(L.bytes());else if(g===3)keys.push(L.str());else if(g===4)vals.push(value(L.bytes()));else if(g===5)extent=L.varint();else L.skip(v)}
    if(name!=='Traffic flow')continue;
    for(const fb of raw){const F=reader(fb),tags=[],geom=[];let type=0;
      while(F.pos<F.end){const[g,v]=F.key();if(g===2)F.ints(v,tags);else if(g===3)type=F.varint();else if(g===4)F.ints(v,geom);else F.skip(v)}
      if(type!==2)continue;const props={};for(let k=0;k+1<tags.length;k+=2)props[keys[tags[k]]]=vals[tags[k+1]];
      out.push({props,lines:lines(geom),extent})}}
  return out}
// ── Множники для ребер графа ──
// Середина ребра ближче 15 м до лінії потоку → 1/max(level, 0.15) (найбільший з усіх ліній), перекрито → 20.
// Напрямок не перевіряємо: обережно штрафуємо обидва боки дороги.
const NEAR=15,CELL=60;
function jamFactors(g,feats){const n=g.E.length,j=new Float32Array(n).fill(1);if(!feats||!feats.length)return j;
  const lat0=feats[0].line[0][0],kx=Math.cos(lat0*Math.PI/180)*111320,ky=111320,P=ll=>[ll[1]*kx,ll[0]*ky];
  const grid=new Map(),segs=[],cell=(a,b)=>a+':'+b;
  for(const ft of feats){const m=ft.closed?20:1/Math.max(ft.level,.15);
    for(let i=0;i+1<ft.line.length;i++){const A=P(ft.line[i]),B=P(ft.line[i+1]),s=segs.push([A,B,m])-1;
      const x0=Math.floor((Math.min(A[0],B[0])-NEAR)/CELL),x1=Math.floor((Math.max(A[0],B[0])+NEAR)/CELL),
        y0=Math.floor((Math.min(A[1],B[1])-NEAR)/CELL),y1=Math.floor((Math.max(A[1],B[1])+NEAR)/CELL);
      if((x1-x0+1)*(y1-y0+1)>4000)continue;
      for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){const k=cell(x,y);let a=grid.get(k);if(!a)grid.set(k,a=[]);a.push(s)}}}
  for(let e=0;e<n;e++){const E=g.E[e],u=g.N.get(E.u),v=g.N.get(E.v),[mx,my]=P([(u[0]+v[0])/2,(u[1]+v[1])/2]);
    const a=grid.get(cell(Math.floor(mx/CELL),Math.floor(my/CELL)));if(!a)continue;
    for(const s of a){const[[ax,ay],[bx,by],m]=segs[s];if(m<=j[e])continue;
      const dx=bx-ax,dy=by-ay,L=dx*dx+dy*dy,k=L?Math.max(0,Math.min(1,((mx-ax)*dx+(my-ay)*dy)/L)):0;
      if(Math.hypot(ax+dx*k-mx,ay+dy*k-my)<=NEAR)j[e]=m}}
  return j}
// ── Завантаження ──
const tileUrl=(key,t)=>`https://api.tomtom.com/traffic/map/4/tile/flow/relative/${t.z}/${t.x}/${t.y}.pbf?key=${encodeURIComponent(key)}&roadTypes=${encodeURIComponent(ROAD_TYPES)}`;
// Плитки качаємо по 8 одночасно; будь-яка помилка (401/403/429/мережа) чи тайм-аут — null для всієї рамки
async function fetchJams(key,bbox,{timeout=6000,fetch:F=globalThis.fetch}={}){
  if(!key||!F)return null;
  const ac=typeof AbortController==='function'?new AbortController():null;let timer;
  const work=(async()=>{const tiles=tilesFor(bbox,ZOOM),out=[];let i=0;
    const one=async()=>{while(i<tiles.length){const t=tiles[i++];
      const res=await F(tileUrl(key,t),ac?{signal:ac.signal}:undefined);if(!res.ok)throw new Error('TomTom '+res.status);
      if(res.status===204)continue;
      for(const f of decodeTile(new Uint8Array(await res.arrayBuffer()))){
        // relative_speed — назва того самого поля в новому API TomTom Orbis
        const level=f.props.traffic_level??f.props.relative_speed??1,closed=f.props.road_closure===true;
        for(const l of f.lines)out.push({level,closed,line:l.map(([x,y])=>toLL(t.z,t.x,t.y,x,y,f.extent))})}}};
    await Promise.all(Array.from({length:Math.min(8,tiles.length)},one));return out})();
  const late=new Promise(res=>{timer=setTimeout(()=>res(null),timeout)});
  try{return await Promise.race([work,late])}catch(e){return null}
  finally{clearTimeout(timer);if(ac)ac.abort();work.catch(()=>{})}}
return{tilesFor,toLL,decodeTile,jamFactors,fetchJams,ZOOM};
});
