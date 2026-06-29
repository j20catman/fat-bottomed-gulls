/* Fat Bottomed Gulls - race dashboard
 * Loads data/race.json, draws the satellite map + 4 charts, and links the
 * map track with the two speed charts via a shared selection index.
 *
 * Data shape (see scripts/build_data.py):
 *   DATA.link = [[lat, lon, nm, hours, knots], ...]   <- shared, indexed series
 * The map track, speed-over-distance, and speed-over-time charts all draw from
 * DATA.link, so selIndex is meaningful across all three.
 */

const NAVY='#16266B', SKY='#3FA9D4', TEAL='#23C4C4', SUN='#FFD23F', CORAL='#FF6B4A', INK='#0c1841';

let DATA = null;
let selIndex = -1;
let units = 'nm';                // 'nm' | 'metric' | 'imperial' -> units for the 5 stat chips
const CHARTS = {};               // id -> { redraw() }

/* ---------- helpers ---------- */
function hd(c){
  const r=c.getBoundingClientRect();
  const dpr=window.devicePixelRatio||1;
  c.width=r.width*dpr; c.height=r.height*dpr;
  const x=c.getContext('2d'); x.scale(dpr,dpr);
  return {x, w:r.width};
}
function roundRectPath(x,rx,ry,rw,rh,r){
  x.beginPath();x.moveTo(rx+r,ry);
  x.arcTo(rx+rw,ry,rx+rw,ry+rh,r);x.arcTo(rx+rw,ry+rh,rx,ry+rh,r);
  x.arcTo(rx,ry+rh,rx,ry,r);x.arcTo(rx,ry,rx+rw,ry,r);x.closePath();
}
function frame(x,w,h,pl,pr,pt,pb){
  x.strokeStyle='#dfe6f2';x.lineWidth=1.5;
  x.beginPath();x.moveTo(pl,pt);x.lineTo(pl,h-pb);x.lineTo(w-pr,h-pb);x.stroke();
}
function spdColor(v){
  const t=Math.max(0,Math.min(1,v/DATA.spdmax));
  const stops=[[0,[63,169,212]],[0.35,[35,196,196]],[0.6,[255,210,63]],[0.8,[255,107,74]],[1,[22,38,107]]];
  for(let i=1;i<stops.length;i++){
    if(t<=stops[i][0]){
      const a=stops[i-1],b=stops[i],f=(t-a[0])/(b[0]-a[0]);
      const c=a[1].map((v,k)=>Math.round(v+(b[1][k]-v)*f));
      return `rgb(${c[0]},${c[1]},${c[2]})`;
    }
  }
  return 'rgb(22,38,107)';
}

/* ---------- selection sync ---------- */
function refreshSelection(){
  drawMap();
  CHARTS.spdD && CHARTS.spdD.redraw();
  CHARTS.spdT && CHARTS.spdT.redraw();
}

/* ================= MAP ================= */
const map=document.getElementById('map');
let view={z:13,cx:0,cy:0,init:false};
let mode={sat:true,spd:true};
let tileCache={};

const lon2wx=(lon,z)=>(lon+180)/360*Math.pow(2,z)*256;
const lat2wy=(lat,z)=>{const r=lat*Math.PI/180;return (1-Math.log(Math.tan(r)+1/Math.cos(r))/Math.PI)/2*Math.pow(2,z)*256;};

function fitView(){
  const r=map.getBoundingClientRect(),W=r.width,H=r.height,b=DATA.bounds,pad=0.14;
  const dla=(b.maxlat-b.minlat)*pad,dlo=(b.maxlon-b.minlon)*pad;
  const minLat=b.minlat-dla,maxLat=b.maxlat+dla,minLon=b.minlon-dlo,maxLon=b.maxlon+dlo;
  let z;
  for(z=16;z>=8;z--){
    if((lon2wx(maxLon,z)-lon2wx(minLon,z))<=W && (lat2wy(minLat,z)-lat2wy(maxLat,z))<=H) break;
  }
  view.z=z;
  view.cx=(lon2wx(minLon,z)+lon2wx(maxLon,z))/2;
  view.cy=(lat2wy(maxLat,z)+lat2wy(minLat,z))/2;
  view.init=true;
}
function project(lat,lon){
  const r=map.getBoundingClientRect();
  return [lon2wx(lon,view.z)-view.cx+r.width/2, lat2wy(lat,view.z)-view.cy+r.height/2];
}
function pxToLatLon(ox,oy){
  const r=map.getBoundingClientRect();
  const wx=view.cx-r.width/2+ox, wy=view.cy-r.height/2+oy, n=Math.pow(2,view.z);
  const lon=wx/256/n*360-180, yy=wy/256/n;
  const lat=Math.atan(Math.sinh(Math.PI*(1-2*yy)))*180/Math.PI;
  return [lat,lon];
}
function drawMap(){
  if(!view.init)fitView();
  const r=map.getBoundingClientRect(),dpr=window.devicePixelRatio||1;
  map.width=r.width*dpr;map.height=r.height*dpr;
  const x=map.getContext('2d');x.scale(dpr,dpr);
  const W=r.width,H=r.height;
  x.fillStyle=NAVY;x.fillRect(0,0,W,H);

  if(mode.sat){
    const z=view.z,left=view.cx-W/2,top=view.cy-H/2,n=Math.pow(2,z);
    const tx0=Math.floor(left/256),tx1=Math.floor((left+W)/256);
    const ty0=Math.floor(top/256),ty1=Math.floor((top+H)/256);
    for(let tx=tx0;tx<=tx1;tx++)for(let ty=ty0;ty<=ty1;ty++){
      if(ty<0||ty>=n)continue;
      const key=z+'/'+ty+'/'+((tx%n+n)%n),px=tx*256-left,py=ty*256-top;
      const img=tileCache[key];
      if(img&&img.complete&&img.naturalWidth){x.drawImage(img,px,py,256,256);}
      else if(!img){
        const im=new Image();im.crossOrigin='anonymous';
        im.onload=()=>requestAnimationFrame(drawMap);im.onerror=()=>{};
        im.src=`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${key}`;
        tileCache[key]=im;
      }
    }
  }

  const T=DATA.link; x.lineJoin='round'; x.lineCap='round';
  if(mode.spd){
    x.strokeStyle='rgba(255,255,255,0.55)';x.lineWidth=6.5;x.beginPath();
    T.forEach((p,i)=>{const q=project(p[0],p[1]);i?x.lineTo(q[0],q[1]):x.moveTo(q[0],q[1]);});x.stroke();
    for(let i=1;i<T.length;i++){
      const a=project(T[i-1][0],T[i-1][1]),b=project(T[i][0],T[i][1]);
      x.strokeStyle=spdColor((T[i][4]+T[i-1][4])/2);x.lineWidth=3.6;
      x.beginPath();x.moveTo(a[0],a[1]);x.lineTo(b[0],b[1]);x.stroke();
    }
  }else{
    x.strokeStyle='rgba(22,38,107,0.6)';x.lineWidth=6.5;x.beginPath();
    T.forEach((p,i)=>{const q=project(p[0],p[1]);i?x.lineTo(q[0],q[1]):x.moveTo(q[0],q[1]);});x.stroke();
    x.strokeStyle=SUN;x.lineWidth=3.4;x.beginPath();
    T.forEach((p,i)=>{const q=project(p[0],p[1]);i?x.lineTo(q[0],q[1]):x.moveTo(q[0],q[1]);});x.stroke();
  }

  const mk=(pt,fill,rad)=>{const q=project(pt[0],pt[1]);x.fillStyle=fill;x.strokeStyle='#fff';x.lineWidth=2.5;x.beginPath();x.arc(q[0],q[1],rad,0,7);x.fill();x.stroke();};
  mk(DATA.start,'#37e0a0',7.5);
  if(DATA.firstbreak)mk(DATA.firstbreak,SUN,7.5);
  mk(DATA.brk,CORAL,8.5);

  if(selIndex>=0&&selIndex<T.length){
    const q=project(T[selIndex][0],T[selIndex][1]);
    x.beginPath();x.arc(q[0],q[1],11,0,7);x.strokeStyle='#fff';x.lineWidth=3;x.stroke();
    x.beginPath();x.arc(q[0],q[1],11,0,7);x.strokeStyle=CORAL;x.lineWidth=2;x.stroke();
    x.fillStyle=CORAL;x.beginPath();x.arc(q[0],q[1],4.5,0,7);x.fill();
    const v=T[selIndex][4].toFixed(1)+' kn';x.font="700 12px 'Baloo 2'";
    const vw=x.measureText(v).width;let bx=q[0]+14,by=q[1]-10;
    if(bx+vw+12>W)bx=q[0]-vw-26;
    roundRectPath(x,bx,by-13,vw+12,18,9);x.fillStyle='#16266B';x.fill();x.strokeStyle='#fff';x.lineWidth=1.5;x.stroke();
    x.fillStyle='#fff';x.fillText(v,bx+6,by);
  }
}

/* map interactions (drag to pan, wheel/buttons to zoom, click to select) */
let drag=null,dragMoved=0;
map.addEventListener('mousedown',e=>{drag={x:e.clientX,y:e.clientY};dragMoved=0;});
window.addEventListener('mousemove',e=>{if(!drag)return;const dx=e.clientX-drag.x,dy=e.clientY-drag.y;dragMoved+=Math.abs(dx)+Math.abs(dy);view.cx-=dx;view.cy-=dy;drag={x:e.clientX,y:e.clientY};drawMap();});
window.addEventListener('mouseup',()=>drag=null);
map.addEventListener('click',e=>{if(dragMoved<=6)mapClick(e);});
map.addEventListener('wheel',e=>{e.preventDefault();zoomAt(e.deltaY<0?1:-1,e.offsetX,e.offsetY);},{passive:false});
map.addEventListener('touchstart',e=>{if(e.touches.length===1){drag={x:e.touches[0].clientX,y:e.touches[0].clientY};dragMoved=0;}},{passive:true});
map.addEventListener('touchmove',e=>{if(drag&&e.touches.length===1){const dx=e.touches[0].clientX-drag.x,dy=e.touches[0].clientY-drag.y;dragMoved+=Math.abs(dx)+Math.abs(dy);view.cx-=dx;view.cy-=dy;drag={x:e.touches[0].clientX,y:e.touches[0].clientY};drawMap();e.preventDefault();}},{passive:false});
map.addEventListener('touchend',e=>{if(drag&&dragMoved<=6&&e.changedTouches.length)mapClick(e.changedTouches[0]);drag=null;});

function zoomAt(step,ox,oy){
  const r=map.getBoundingClientRect();
  ox=(ox==null)?r.width/2:ox;oy=(oy==null)?r.height/2:oy;
  const nz=Math.max(10,Math.min(17,view.z+step));if(nz===view.z)return;
  const [lat,lon]=pxToLatLon(ox,oy);
  view.z=nz;
  view.cx=lon2wx(lon,nz)-(ox-r.width/2);
  view.cy=lat2wy(lat,nz)-(oy-r.height/2);
  drawMap();
}
function mapClick(ev){
  const r=map.getBoundingClientRect(),mx=ev.clientX-r.left,my=ev.clientY-r.top;
  const T=DATA.link;let best=-1,bd=1e9;
  for(let i=0;i<T.length;i++){const q=project(T[i][0],T[i][1]);const dd=(q[0]-mx)**2+(q[1]-my)**2;if(dd<bd){bd=dd;best=i;}}
  if(best>=0&&Math.sqrt(bd)<30){selIndex=best;refreshSelection();}
}

/* ================= SPEED CHARTS ================= */
/* xkind: 'nm' uses link[i][2], 'hr' uses link[i][3]; y uses link[i][4] (knots) */
function makeSpeedChart(id,xkind,xmax,xticks,xfmt,xunit){
  const xi=(xkind==='nm')?2:3;
  function redraw(){
    const cv=document.getElementById(id);cv.style.height='186px';
    const {x,w}=hd(cv);
    const H=186,pl=34,pr=16,pt=16,pb=30,ymax=8;
    const X=v=>pl+v/xmax*(w-pl-pr),Y=v=>pt+(1-v/ymax)*(H-pt-pb);
    const L=DATA.link;
    cv._geo={X,xi,w,pl,pr};                    // for hit-testing

    x.strokeStyle='#eef2f9';x.lineWidth=1;x.font="600 10px 'Fredoka'";x.fillStyle='#9aa3bd';
    for(let s=0;s<=8;s+=2){const yy=Y(s);x.beginPath();x.moveTo(pl,yy);x.lineTo(w-pr,yy);x.stroke();x.fillText(s,8,yy+3);}
    x.textAlign='center';
    xticks.forEach(t=>x.fillText(xfmt(t),X(t),H-16));
    x.fillText(xunit,pl+(w-pl-pr)/2,H-3);
    x.textAlign='left';x.fillText('knots',6,11);

    const g=x.createLinearGradient(0,pt,0,H-pb);
    g.addColorStop(0,'rgba(63,169,212,0.34)');g.addColorStop(1,'rgba(63,169,212,0.02)');
    x.beginPath();x.moveTo(X(L[0][xi]),Y(0));L.forEach(p=>x.lineTo(X(p[xi]),Y(p[4])));x.lineTo(X(L[L.length-1][xi]),Y(0));x.closePath();x.fillStyle=g;x.fill();
    x.beginPath();L.forEach((p,i)=>{const xx=X(p[xi]),yy=Y(p[4]);i?x.lineTo(xx,yy):x.moveTo(xx,yy);});x.strokeStyle=SKY;x.lineWidth=2.4;x.stroke();

    const ay=Y(DATA.avgmov);
    x.strokeStyle=CORAL;x.setLineDash([6,4]);x.lineWidth=2;x.beginPath();x.moveTo(pl,ay);x.lineTo(w-pr,ay);x.stroke();x.setLineDash([]);
    x.fillStyle=CORAL;x.font="700 11px 'Baloo 2'";
    const lbl='avg moving '+DATA.avgmov.toFixed(1)+' kn',tw=x.measureText(lbl).width;
    roundRectPath(x,w-pr-tw-12,ay-18,tw+10,15,7);x.fillStyle='#fff';x.fill();x.strokeStyle=CORAL;x.lineWidth=1;x.stroke();
    x.fillStyle=CORAL;x.fillText(lbl,w-pr-tw-7,ay-7);

    if(selIndex>=0&&selIndex<L.length){
      const px=X(L[selIndex][xi]),py=Y(L[selIndex][4]);
      x.strokeStyle='#16266B';x.setLineDash([3,3]);x.lineWidth=1;x.beginPath();x.moveTo(px,pt);x.lineTo(px,H-pb);x.stroke();x.setLineDash([]);
      x.fillStyle=CORAL;x.strokeStyle='#fff';x.lineWidth=2.5;x.beginPath();x.arc(px,py,6,0,7);x.fill();x.stroke();
      const v=L[selIndex][4].toFixed(1)+' kn';x.font="700 11px 'Baloo 2'";const vw=x.measureText(v).width;
      let bx=px+8;if(bx+vw+10>w-pr)bx=px-vw-18;
      roundRectPath(x,bx,py-22,vw+12,16,8);x.fillStyle='#16266B';x.fill();x.fillStyle='#fff';x.fillText(v,bx+6,py-10);
    }
    frame(x,w,H,pl,pr,pt,pb);
  }
  const cv=document.getElementById(id);
  cv.style.cursor='crosshair';
  cv.addEventListener('click',e=>{
    const g=cv._geo;if(!g)return;
    const r=cv.getBoundingClientRect(),mx=e.clientX-r.left;
    const L=DATA.link;let best=-1,bd=1e9;
    for(let i=0;i<L.length;i++){const px=g.X(L[i][g.xi]);const dd=Math.abs(px-mx);if(dd<bd){bd=dd;best=i;}}
    if(best>=0){selIndex=best;refreshSelection();}
  });
  CHARTS[id]={redraw};
  return redraw;
}

/* ================= HISTOGRAM (time at speed) ================= */
function drawHist(){
  const cv=document.getElementById('hist');cv.style.height='196px';
  const {x,w}=hd(cv);
  const H=196,d=DATA.hist.filter(p=>p[1]>=0.5),tot=d.reduce((a,p)=>a+p[1],0);
  const labW=52,valW=92,pt=28,pb=6;
  x.fillStyle='#aab3cc';x.font="600 10px 'Fredoka'";x.textBaseline='alphabetic';x.textAlign='left';
  x.fillText('speed (kn)',6,11);x.fillText('time at speed',w-valW+6,11);
  x.strokeStyle='#eef2f9';x.lineWidth=1;x.beginPath();x.moveTo(6,17);x.lineTo(w-6,17);x.stroke();
  const rowH=(H-pt-pb)/d.length,xmax=Math.max(...d.map(p=>p[1]));
  const X=v=>labW+(v/xmax)*(w-labW-valW);
  d.forEach((p,i)=>{
    const cy=pt+i*rowH,bh=Math.min(rowH-7,20),by=cy+(rowH-bh)/2,peak=p[0]===5||p[0]===6;
    x.fillStyle='#eef2f9';roundRectPath(x,labW,by,w-labW-valW,bh,bh/2);x.fill();
    const bw=Math.max(bh,X(p[1])-labW);
    x.fillStyle=peak?SKY:'#bfe2f0';roundRectPath(x,labW,by,bw,bh,bh/2);x.fill();
    x.fillStyle=NAVY;x.font="700 13px 'Baloo 2'";x.textBaseline='middle';x.fillText(p[0]+'\u2013'+(p[0]+1),6,cy+rowH/2);
    const share=Math.round(p[1]/tot*100);
    x.fillStyle=peak?NAVY:'#8a93b3';x.font="700 12px 'Baloo 2'";x.fillText(Math.round(p[1])+' min \u00b7 '+share+'%',w-valW+6,cy+rowH/2);
  });
  x.textBaseline='alphabetic';
}

/* ================= PER-NM PACE ================= */
function drawSplits(){
  const cv=document.getElementById('splits');cv.style.height='196px';
  const {x,w}=hd(cv);
  const H=196,pl=30,pr=10,pt=14,pb=34,ymax=8,d=DATA.splits_nm,bw=(w-pl-pr)/d.length;
  x.strokeStyle='#eef2f9';x.lineWidth=1;x.font="600 10px 'Fredoka'";x.fillStyle='#9aa3bd';
  for(let s=0;s<=8;s+=2){const yy=pt+(1-s/ymax)*(H-pt-pb);x.beginPath();x.moveTo(pl,yy);x.lineTo(w-pr,yy);x.stroke();x.fillText(s,8,yy+3);}
  const ay=pt+(1-DATA.avgmov/ymax)*(H-pt-pb);
  d.forEach((p,i)=>{const bh=(p[1]/ymax)*(H-pt-pb),bx=pl+i*bw+1.5,by=H-pb-bh;
    x.fillStyle=p[1]<DATA.avgmov-0.6?SUN:SKY;roundRectPath(x,bx,by,bw-3,bh,3);x.fill();});
  x.strokeStyle=CORAL;x.setLineDash([5,3]);x.lineWidth=1.8;x.beginPath();x.moveTo(pl,ay);x.lineTo(w-pr,ay);x.stroke();x.setLineDash([]);
  x.fillStyle=CORAL;x.font="700 10px 'Baloo 2'";x.fillText('avg moving '+DATA.avgmov.toFixed(1)+' kn',w-pr-118,ay-4);
  x.fillStyle='#9aa3bd';x.font="600 10px 'Fredoka'";x.textAlign='center';
  for(let m=0;m<d.length;m+=5){x.fillText(d[m][0],pl+m*bw+(bw-3)/2,H-20);}
  x.fillText('nautical mile',pl+(w-pl-pr)/2,H-6);x.textAlign='left';
  x.fillText('knots',6,11);
  frame(x,w,H,pl,pr,pt,pb);
}

/* ================= BOOT ================= */
let drawSpdD,drawSpdT;
function renderAll(){
  drawMap();
  drawSpdD();drawSpdT();drawHist();drawSplits();
}

function setChip(id,val,unit){document.getElementById(id).innerHTML=val+'<small>'+unit+'</small>';}

/* The five unit-bearing chips (distance, fuel economy, three speeds) reskin to
 * the selected system. Speeds convert from knots; distance from nm; fuel economy
 * picks the matching pre-computed metric. Time (Total/Moving) is unit-free. */
function applyUnits(){
  const s=DATA.stats;
  let dist,distU,mul,spdU,fuel,fuelU;
  if(units==='metric'){       dist=s.dist_nm*1.852;     distU='km'; mul=1.852;    spdU='km/h'; fuel=s.fuel_nm_l;   fuelU='nm/L'; }
  else if(units==='imperial'){ dist=s.dist_nm*1.150779; distU='mi'; mul=1.150779; spdU='mph';  fuel=s.fuel_mpg;    fuelU='mpg'; }
  else {                       dist=s.dist_nm;          distU='nm'; mul=1;        spdU='kn';   fuel=s.fuel_nm_gal; fuelU='nm/gal'; }
  setChip('cDist',   dist.toFixed(2),            distU);
  setChip('cFuel',   fuel.toFixed(1),            fuelU);
  setChip('cAvg',    (DATA.avg*mul).toFixed(1),  spdU);
  setChip('cAvgMov', (DATA.avgmov*mul).toFixed(1), spdU);
  setChip('cMax',    (s.max*mul).toFixed(1),     spdU);
}

function fillChips(){
  const s=DATA.stats;
  document.getElementById('cTotal').textContent = s.total;
  document.getElementById('cMoving').textContent = s.moving;
  document.getElementById('spdFast').textContent='fast '+DATA.spdmax.toFixed(1)+'kn';
  applyUnits();
}

fetch('data/race.json')
  .then(r=>r.json())
  .then(d=>{
    DATA=d;
    fillChips();
    // reflect the initial map colour mode in the legend (speed scale on by default)
    document.getElementById('spdscale').style.display=mode.spd?'inline-flex':'none';
    document.getElementById('legTrack').style.display=mode.spd?'none':'inline-flex';
    drawSpdD=makeSpeedChart('spdD','nm',DATA.link_max_nm,[0,5,10,15,20],t=>t,'distance (nautical miles)');
    drawSpdT=makeSpeedChart('spdT','hr',DATA.link_max_hr,[0,1,2,3,4,5],t=>t+'h','elapsed time (hours)');
    renderAll();
    // Canvas text doesn't wait for web fonts; repaint once they're ready so every
    // chart (esp. the histogram, which only paints on load) uses the right fonts.
    if(document.fonts&&document.fonts.ready)document.fonts.ready.then(()=>{if(DATA)renderAll();});
  })
  .catch(err=>{
    console.error('Failed to load race data:',err);
    document.getElementById('map').insertAdjacentHTML('afterend',
      '<div class="hint" style="color:#a23b1e">Could not load data/race.json - run a local server (see README).</div>');
  });

/* units toggle (Nautical / Metric / Imperial) -> reskin the 5 stat chips */
document.querySelectorAll('.ubtn').forEach(b=>b.addEventListener('click',function(){
  units=this.dataset.u;
  document.querySelectorAll('.ubtn').forEach(x=>x.classList.toggle('on',x===this));
  if(DATA)applyUnits();
}));

/* map control buttons */
document.getElementById('zin').onclick=()=>zoomAt(1);
document.getElementById('zout').onclick=()=>zoomAt(-1);
document.getElementById('zfit').onclick=()=>{fitView();drawMap();};
document.getElementById('btnSat').onclick=function(){mode.sat=!mode.sat;this.classList.toggle('on',mode.sat);drawMap();};
document.getElementById('btnSpd').onclick=function(){
  mode.spd=!mode.spd;this.classList.toggle('on',mode.spd);
  document.getElementById('spdscale').style.display=mode.spd?'inline-flex':'none';
  document.getElementById('legTrack').style.display=mode.spd?'none':'inline-flex';
  drawMap();
};

let rt;window.addEventListener('resize',()=>{clearTimeout(rt);rt=setTimeout(()=>{view.init=false;if(DATA)renderAll();},200);});
