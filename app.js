(() => {
'use strict';
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const cv = $('#cv'), ctx = cv.getContext('2d');
const stage = $('#stage');
const MAX_SIDE = 2400;
const PRESETS = ['内眼角', '外眼角', '眼睛最高点', '眼睛最低点', '瞳孔中心', '眉头', '眉尾', '嘴角'];
const STORE = 'dollsym.v1';

let dpr = 1, W = 0, H = 0;
let src = null, tinted = null;
const view = { s: 1, x: 0, y: 0 };
const S = {
  tab: 'photo',
  scan: {kind:'none'},
  diff: false,
  grid: null,
  axis: { a: { x: 0, y: 0 }, b: { x: 0, y: 1 } },
  mirror: { on: true, alpha: 0.75 },
  scale: { method: 'ruler', ruler: { p1: null, p2: null, mm: 40 }, face: { p1: null, p2: null, mm: '' } },
  pairs: [],
  active: -1,
  peek: false,
};

try {
  const o = JSON.parse(localStorage.getItem(STORE) || '{}');
  if (o.mirror) {
    if (typeof o.mirror.on === 'boolean') S.mirror.on = o.mirror.on;
    if (o.mirror.alpha >= .1 && o.mirror.alpha <= 1) S.mirror.alpha = o.mirror.alpha;
  }
  if (['ruler','face'].includes(o.method)) S.scale.method = o.method;
  if (o.rulerMM) S.scale.ruler.mm = o.rulerMM;
  if (o.faceMM) S.scale.face.mm = o.faceMM;
} catch (e) {}
function saveSettings() {
  try {
    localStorage.setItem(STORE, JSON.stringify({
      mirror: S.mirror, method: S.scale.method, rulerMM: S.scale.ruler.mm, faceMM: S.scale.face.mm,
    }));
  } catch (e) {}
}

// ---------- geometry ----------
const add = (p, q) => ({ x: p.x + q.x, y: p.y + q.y });
const sub = (p, q) => ({ x: p.x - q.x, y: p.y - q.y });
const mul = (p, k) => ({ x: p.x * k, y: p.y * k });
const dot = (p, q) => p.x * q.x + p.y * q.y;
const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const toImg = p => ({ x: (p.x - view.x) / view.s, y: (p.y - view.y) / view.s });
const toScr = p => ({ x: p.x * view.s + view.x, y: p.y * view.s + view.y });

// d 沿中线向下，n 指向画面右侧
function axisGeom() {
  const { a, b } = S.axis;
  let dx = b.x - a.x, dy = b.y - a.y;
  const L = Math.hypot(dx, dy) || 1;
  dx /= L; dy /= L;
  if (dy < 0) { dx = -dx; dy = -dy; }
  return { a, d: { x: dx, y: dy }, n: { x: dy, y: -dx } };
}
function local(p, g) { const v = sub(p, g.a); return { x: dot(v, g.n), y: dot(v, g.d) }; }
function reflect(p, g) { const k = dot(sub(p, g.a), g.n); return sub(p, mul(g.n, 2 * k)); }

function mmPerPx() {
  const c = S.scale[S.scale.method];
  const mm = parseFloat(c.mm);
  if (!c.confirmed || !validScale(c)) return null;
  const d = dist(c.p1, c.p2);
  return d > 1 ? mm / d : null;
}
function fmt(px) {
  const k = mmPerPx();
  return k ? (px * k).toFixed(2) + ' mm' : px.toFixed(1) + ' 像素';
}
function threshold() { const k = mmPerPx(); return k ? 0.1 / k : 2; }

// 返回一对点按画面左右分好的结果
function sides(pr, g) {
  if (!pr || !pr.p[0] || !pr.p[1]) return null;
  const u0 = local(pr.p[0], g), u1 = local(pr.p[1], g);
  if (u0.x * u1.x >= 0) return { bad: true };
  return u0.x < u1.x
    ? { L: pr.p[0], R: pr.p[1], lL: u0, lR: u1 }
    : { L: pr.p[1], R: pr.p[0], lL: u1, lR: u0 };
}
function pairText(pr, g) {
  const s = sides(pr, g);
  if (!s) return null;
  if (s.bad) return { bad: true };
  const th = threshold();
  const dy = s.lL.y - s.lR.y;
  const dx = -s.lL.x - s.lR.x;
  const h = Math.abs(dy) < th
    ? { t: pr.auto ? '高度接近' : '高度一致', ok: true }
    : { t: (dy > 0 ? '左边低 ' : '右边低 ') + fmt(Math.abs(dy)), ok: false };
  const c = Math.abs(dx) < th
    ? { t: pr.auto ? '距中线接近' : '离中线一致', ok: true }
    : { t: (dx > 0 ? '左边离中线远 ' : '右边离中线远 ') + fmt(Math.abs(dx)), ok: false };
  return { h, c, dx, dy };
}
function derived(g) {
  const out = [];
  const find = n => S.pairs.find(p => p.name === n);
  const cmp = (label, vL, vR) => {
    const th = threshold();
    const d = vL - vR;
    const tail = Math.abs(d) < th ? '一致' : (d > 0 ? '左边大 ' : '右边大 ') + fmt(Math.abs(d));
    out.push({ t: `${label}：左 ${fmt(vL)} / 右 ${fmt(vR)}，${tail}`, ok: Math.abs(d) < th });
  };
  const inn = sides(find('内眼角'), g), outr = sides(find('外眼角'), g);
  if (inn && outr && !inn.bad && !outr.bad) cmp('眼宽', dist(inn.L, outr.L), dist(inn.R, outr.R));
  const top = sides(find('眼睛最高点'), g), bot = sides(find('眼睛最低点'), g);
  if (top && bot && !top.bad && !bot.bad) cmp('眼高', Math.abs(bot.lL.y - top.lL.y), Math.abs(bot.lR.y - top.lR.y));
  if (inn && !inn.bad) out.push({ t: `两内眼角间距：${fmt(dist(inn.L, inn.R))}`, info: true });
  return out;
}


const EYE_LABEL = '眼部中心';
const currentScale = () => S.scale[S.scale.method];
const eyePair = () => S.pairs.find(p => p.name === EYE_LABEL);
const needsAlignment = () => !['landmarks','manual'].includes(S.scan.kind);
const assisting = () => S.tab === 'align' || S.tab === 'scale';
const inside = p => p && p.x>=0 && p.y>=0 && p.x<=src.width && p.y<=src.height;
const clone = obj => JSON.parse(JSON.stringify(obj));
const esc = s => String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function validScale(c) {
  return c.placed?.every(Boolean) && inside(c.p1) && inside(c.p2) &&
    dist(c.p1,c.p2)>1 && Number.isFinite(+c.mm) && +c.mm>0;
}

// Distances are measured along and across the face axis, never the screen.
// The reference side is always the left side of the photo.
function moves(r) {
  const block = (v,direction,amount) => v.ok ? '<span class="ok">'+v.t+'</span>' :
    '<span class="warn">'+direction+' '+fmt(Math.abs(amount))+'</span>';
  return '<div class="moves">'+block(r.h,r.dy<0?'↑ 上移':'↓ 下移',r.dy)+
    block(r.c,r.dx<0?'← 左移':'→ 右移',r.dx)+'</div>';
}
function correction(pr,g) {
  if (!pr || needsAlignment()) return null;
  const r = pairText(pr,g);
  if (!r || r.bad || (r.c.ok && r.h.ok)) return null;
  const {R,L} = sides(pr,g);
  return {from:R, target:reflect(L,g), to:add(R,add(mul(g.n,r.c.ok?0:r.dx),mul(g.d,r.h.ok?0:r.dy)))};
}

// ---------- drawing ----------
function line(c, p, q) { c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(q.x, q.y); c.stroke(); }

function drawMirror(c) {
  const g = axisGeom(), w = src.width, h = src.height, B = 2 * (w + h);
  c.save();
  const p0 = add(g.a, mul(g.d, -B)), p1 = add(g.a, mul(g.d, B)), off = mul(g.n, B);
  c.beginPath();
  c.moveTo(p0.x, p0.y); c.lineTo(p1.x, p1.y);
  c.lineTo(p1.x + off.x, p1.y + off.y); c.lineTo(p0.x + off.x, p0.y + off.y);
  c.closePath();
  c.clip();
  const n = g.n, an = dot(g.a, n);
  c.transform(1 - 2 * n.x * n.x, -2 * n.x * n.y, -2 * n.x * n.y, 1 - 2 * n.y * n.y, 2 * an * n.x, 2 * an * n.y);
  c.globalCompositeOperation = 'multiply';
  c.globalAlpha = S.mirror.alpha;
  c.drawImage(tinted,0,0);
  c.restore();
}

function label(c, k, p, text, color) {
  c.font = `${12 / k}px -apple-system,"PingFang SC",sans-serif`;
  c.lineWidth = 3 / k; c.strokeStyle = 'rgba(0,0,0,.75)'; c.fillStyle = color;
  c.strokeText(text, p.x, p.y); c.fillText(text, p.x, p.y);
}
function handle(c, k, p, text, color) {
  c.beginPath(); c.arc(p.x, p.y, 11 / k, 0, Math.PI * 2);
  c.fillStyle = color + '33'; c.fill();
  c.lineWidth = 2 / k; c.strokeStyle = color; c.stroke();
  c.beginPath(); c.arc(p.x, p.y, 1.6 / k, 0, Math.PI * 2); c.fillStyle = color; c.fill();
  if (text) label(c, k, { x: p.x + 14 / k, y: p.y - 10 / k }, text, color);
}
function marker(c, k, p, color) {
  c.lineWidth = 1.6 / k; c.strokeStyle = color;
  c.beginPath(); c.arc(p.x, p.y, 6 / k, 0, Math.PI * 2); c.stroke();
  line(c, { x: p.x - 10 / k, y: p.y }, { x: p.x + 10 / k, y: p.y });
  line(c, { x: p.x, y: p.y - 10 / k }, { x: p.x, y: p.y + 10 / k });
}
function ghost(c, k, p) {
  c.lineWidth = 1.6 / k; c.strokeStyle = '#39a0ff'; c.setLineDash([3 / k, 3 / k]);
  c.beginPath(); c.arc(p.x, p.y, 7 / k, 0, Math.PI * 2); c.stroke();
  c.setLineDash([]);
  c.beginPath(); c.arc(p.x, p.y, 1.5 / k, 0, Math.PI * 2); c.fillStyle = '#39a0ff'; c.fill();
}


function eyePoints() {
  const pair = S.pairs.find(p => p.name === EYE_LABEL);
  return pair ? pair.p : needsAlignment() ? S.scan.eyes : null;
}
let overlay = null;
function showDiff() {
  return S.tab === 'axis' && !needsAlignment() && S.diff && eyePoints()?.every(Boolean);
}
function drawDiff(c, g) {
  if (drag && drag.type === 'handle') return;
  const points = eyePoints();
  const key = JSON.stringify([S.axis,points]);
  if (!overlay || overlay.key !== key) {
    overlay = {key, layer:DollSymmetry.differences(src,g,points)};
  }
  if (!overlay.layer) return;
  const {canvas,cx,cy,s,top} = overlay.layer;
  c.save();
  c.transform(g.n.x/s,g.n.y/s,g.d.x/s,g.d.y/s,cx,cy);
  c.drawImage(canvas,-canvas.width/2,-top);
  c.restore();
}


function gridEnabled() {
  return S.tab!=='scale' && (S.grid ?? !!mmPerPx());
}
function gridPitch() {
  const ratio=mmPerPx();
  if (ratio) return 5/ratio;
  const area=S.scan.area;
  return (area ? area[1].x-area[0].x : Math.min(src.width,src.height))/8;
}
$('#gridToggle').onclick=()=>{
  S.grid=!gridEnabled();
  updateInfo(); requestRender();
  if (S.grid) flashHint(mmPerPx() ? '每格 5 毫米，每两格 1 厘米' : '现在是参考格，设好比例尺后每格 5 毫米');
};
function visibleBox() {
  const a = toImg({x:0,y:0}), b = toImg({x:W,y:H});
  const x = Math.max(0,a.x), y = Math.max(0,a.y);
  return {x,y,w:Math.min(src.width,b.x)-x,h:Math.min(src.height,b.y)-y};
}

let tagBounds = [];
function drawPairs(c,k,g,area,loupe) {
  const items = [];
  for (const [i,pr] of S.pairs.entries()) {
    const active = S.active === i;
    for (const point of pr.p) {
      if (!point) continue;
      if (active && !needsAlignment()) {
        const v = mul(g.n,src.width+src.height);
        c.lineWidth = 1/k; c.strokeStyle = '#ffde767d';
        line(c,sub(point,v),add(point,v));
        if (!pr.p[1]) ghost(c,k,reflect(point,g));
      }
      marker(c,k,point,active?'#ffdf65':'#ffffff');
      items.push({p:point,active,name:pr.name});
    }
  }
  if (loupe) return;
  const bounds = DollDrawing.tags(c,k,items,area,correction(S.pairs[S.active],g));
  if (c === ctx) tagBounds = bounds;
}
function drawScene(c,k,area,loupe=false) {
  const w=src.width, h=src.height, g=axisGeom(), v=mul(g.d,2*(w+h));
  c.save();
  c.beginPath(); c.rect(area.x,area.y,area.w,area.h); c.clip();
  c.drawImage(src,0,0);
  if (S.peek) { c.restore(); return; }
  if (S.tab === 'mirror' && S.mirror.on) drawMirror(c);
  // The nasal tip is the zero point of both grid directions.
  if (gridEnabled()) DollDrawing.grid(c,k,area,g,g.a,gridPitch());
  if (showDiff()) drawDiff(c,g);
  if (S.tab !== 'scale') {
    c.strokeStyle = '#ff4268'; c.lineWidth = 1.5/k; c.setLineDash([8/k,5/k]);
    line(c,add(g.a,mul(v,-1)),add(g.a,v)); c.setLineDash([]);
  }
  if (S.tab === 'measure') drawPairs(c,k,g,area,loupe);
  if (S.tab === 'axis') {
    for (const p of eyePoints() || []) if (p) marker(c,k,p,'#ffdf65');
  }
  if (!loupe && (S.tab === 'measure' || S.tab === 'axis')) {
    const move = correction(S.tab === 'measure' ? S.pairs[S.active] : eyePair(),g);
    if (move) {
      ghost(c,k,move.target);
      DollDrawing.arrow(c,k,move.from,move.to);
    }
  }
  c.restore();
  if (S.tab === 'align') {
    handle(c,k,S.axis.a,'鼻尖','#ff486c');
    handle(c,k,S.axis.b,'下巴正中','#ff486c');
  } else if (S.tab === 'scale') {
    const sc = currentScale();
    c.lineWidth = 1.8/k; c.strokeStyle='#47eda0';
    line(c,sc.p1,sc.p2);
    [sc.p1,sc.p2].forEach((p,i)=>handle(c,k,p,String(i+1),sc.placed[i]?'#55ffb3':'#83e4b1'));
    if (validScale(sc)) label(c,k,add(midpt(sc.p1,sc.p2),{x:6/k,y:-9/k}),sc.mm+' mm','#5df6a5');
  }
}
function drawLoupe(p) {
  const R = 62, Z = Math.max(view.s * 3, 1.2);
  const sp = toScr(p);
  const cx = sp.x < W / 2 ? W - R - 10 : R + 10, cy = R + 52;
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.fillStyle = '#000'; ctx.fill(); ctx.clip();
  ctx.setTransform(dpr * Z, 0, 0, dpr * Z, dpr * (cx - p.x * Z), dpr * (cy - p.y * Z));
  drawScene(ctx,Z,{x:0,y:0,w:src.width,h:src.height},true);
  ctx.restore();
  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();
}

function render() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#14131a'; ctx.fillRect(0, 0, cv.width, cv.height);
  if (!src || !W || !H) return;
  if (!flashTimer) updateHint();
  ctx.setTransform(dpr * view.s, 0, 0, dpr * view.s, dpr * view.x, dpr * view.y);
  ctx.imageSmoothingQuality = 'high';
  drawScene(ctx,view.s,visibleBox());
  if (drag && drag.type === 'handle') drawLoupe(drag.p);
}
let raf = 0;
function requestRender() {
  if (raf) return;
  raf = requestAnimationFrame(() => { raf = 0; render(); });
}

function resize() {
  const r = stage.getBoundingClientRect();
  const ratio = Math.min(window.devicePixelRatio || 1, 3);
  if (r.width === W && r.height === H && ratio === dpr) return;
  if (src) { view.x += (r.width-W)/2; view.y += (r.height-H)/2; }
  dpr = ratio;
  W = r.width; H = r.height;
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  requestRender();
}

function fit() {
  if (!src || !W || !H) return;
  const top = 48, room = Math.max(40,H-top-$('#hint').offsetHeight-14);
  const s = Math.min(W/src.width,room/src.height)*.95;
  view.s=s; view.x=(W-src.width*s)/2; view.y=top+(room-src.height*s)/2;
  requestRender();
}
new ResizeObserver(resize).observe(stage);

function focusFace() {
  fit();
  if (!S.scan.area) return;
  const [a,b]=S.scan.area;
  const zoom=Math.min(W/(b.x-a.x),(H-72)/(b.y-a.y))*.88;
  if (zoom <= view.s*1.1) return;
  const center=(space,length,mid)=>{
    const margin=space-length*zoom;
    return margin >= 0 ? margin/2 : clamp(space/2-mid*zoom, margin-10,10);
  };
  view.s=zoom;
  view.x=center(W,src.width,(a.x+b.x)/2);
  view.y=36+center(H-52,src.height,(a.y+b.y)/2);
}

// ---------- image loading ----------
function loadImage(url, revoke) {
  const img = new Image();
  img.onload = () => {
    const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * k), h = Math.round(img.naturalHeight * k);
    src = document.createElement('canvas'); src.width = w; src.height = h;
    src.getContext('2d').drawImage(img, 0, 0, w, h);
    tinted = document.createElement('canvas'); tinted.width = w; tinted.height = h;
    const t = tinted.getContext('2d');
    // 用 screen 把深色线条染成蓝色，浅色皮肤基本不变
    t.drawImage(src, 0, 0);
    t.globalCompositeOperation = 'screen';
    t.fillStyle = 'rgb(0,140,255)'; t.fillRect(0, 0, w, h);

    if (revoke) URL.revokeObjectURL(url);
    resetPoints();
    autoDetect(true);
    setTab('axis');
    focusFace();
    requestRender();
  };
  img.onerror = () => {
    if (revoke) URL.revokeObjectURL(url);
    alert('图片读取失败，换一张试试。');
  };
  img.src=url;
}
function resetPoints() {
  const w=src.width,h=src.height;
  S.axis={a:{x:w/2,y:h*.56},b:{x:w/2,y:h*.82}};
  for (const m of ['ruler','face']) {
    const x = m === 'ruler' ? .3 : .2, y = m === 'ruler' ? .8 : .5;
    Object.assign(S.scale[m],{p1:{x:w*x,y:h*y},p2:{x:w*(1-x),y:h*y},placed:[false,false],confirmed:false});
  }
  S.diff=false; S.peek=false; S.grid=null; overlay=null; edit=null;
  clearTimeout(flashTimer); flashTimer=0;
  S.pairs=[]; S.active=-1;
  lastExport=null; $('#pvImg').removeAttribute('src'); $('#download').removeAttribute('href');
}
['#fileCam', '#fileLib'].forEach(id => {
  $(id).addEventListener('change', e => {
    const f = e.target.files && e.target.files[0];
    if (f) loadImage(URL.createObjectURL(f), true);
    e.target.value = '';
  });
});


// ---------- automatic alignment ----------
function addEyePair() {
  if (!S.scan.eyes || needsAlignment() || S.pairs.some(p => p.name === EYE_LABEL)) return;
  S.pairs.push({name:EYE_LABEL, p:S.scan.eyes.map(p => ({...p})), auto:true});
}
function autoDetect(initial) {

  const box=initial?{x:0,y:0,w:src.width,h:src.height}:visibleBox();
  let scan;
  try {
    if (box.w >= 48 && box.h >= 48) scan = DollSymmetry.detect(src, box);
  } catch (e) {
    console.warn('自动识别不可用', e);
  }
  if (scan) {
    S.axis = clone(scan.axis);
    S.scan = scan;
    // A user-corrected pair belongs to the user, even on a fresh scan.
    const old = S.pairs.findIndex(p => p.auto);
    if (old >= 0) removePair(old);
    addEyePair();
    S.diff = !!scan.eyes;
  } else if (initial) {
    S.scan = {kind:'none'};
  } else {
    flashHint('未找到完整轮廓，已保留之前的中线。');
  }
}


// Calibration and alignment are reversible until the user confirms.
let edit=null;
function initialAnchors() {
  return needsAlignment() ? {...S.scan.verified} : {a:true,b:true};
}
function beginEdit() {
  edit={from:S.tab,view:{...view,W,H},axis:clone(S.axis),scale:clone(S.scale),anchors:initialAnchors()};
}
function finishEdit(accept) {
  if (!edit) return;
  const {from,view:old,axis,scale}=edit;
  if (!accept) { S.axis=axis; S.scale=scale; }
  else if (S.tab==='align') {
    const pending=needsAlignment();
    S.scan.kind='manual';
    if (pending) addEyePair();
  } else saveSettings();
  edit=null;
  setTab(from);
  view.s=old.s; view.x=old.x+(W-old.W)/2; view.y=old.y+(H-old.H)/2;
  requestRender();
}
function markScale(p) {
  const sc=currentScale();
  sc.placed[p===sc.p1 ? 0 : 1]=true;
  sc.confirmed=false;
}
function syncScaleUI() {
  const method=S.scale.method, sc=currentScale(), ruler=method==='ruler';
  $$('#sMethod button').forEach(b=>b.classList.toggle('on',b.dataset.v===method));
  $('#sLabel').textContent=ruler?'距离':'脸宽';
  if (document.activeElement !== $('#sMM')) $('#sMM').value=sc.mm;
  $('#sMM').placeholder=ruler?'40':'30';
  const n=sc.placed.filter(Boolean).length;
  $('#sInfo').textContent=n<2 ? (ruler?'点选尺片两条刻度':'点选脸部最宽处两端')+'（'+n+'/2）' :
    dist(sc.p1,sc.p2)<=1 ? '请分开两个绿点' : ruler?'填实际间距，4 厘米填 40':'填入实测脸宽，曲面可能有误差';
  $('#applyScale').disabled=!validScale(sc);
}
$('#sMethod').onclick=e=>{
  const b=e.target.closest('[data-v]');
  if (!b) return;
  S.scale.method=b.dataset.v;
  updateInfo(); fit();
};
$('#sMM').oninput=e=>{
  currentScale().mm=e.target.value;
  currentScale().confirmed=false;
  syncScaleUI(); requestRender();
};
$('#applyScale').onclick=()=>{
  const sc=currentScale();
  if (!validScale(sc)) return;
  sc.confirmed=true;
  finishEdit(true);
};
function canConfirmAxis() {
  const {a,b}=S.axis;
  return !!(edit?.anchors.a && edit.anchors.b && inside(a) && inside(b) && b.y-a.y>1);
}
function syncAxisUI() {
  const {a,b}=edit.anchors;
  $('#confirmAxis').disabled=!canConfirmAxis();
  $('#alignHint').textContent=!a && !b ? '依次点鼻尖和下巴正中' :
    !a ? '请点鼻尖，可拖动微调' : !b ? '请点下巴正中' : '拖动红点微调位置';
}
$('#confirmAxis').onclick=()=>{ if (canConfirmAxis()) finishEdit(true); };

// ---------- pointer interaction ----------
const ptrs = new Map();
let drag = null, pinch = null, tap = null;
const pos = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
const midpt = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });


function handlesForTab() {
  if (S.tab==='align') return [S.axis.a,S.axis.b];
  if (S.tab==='scale') return [currentScale().p1,currentScale().p2];
  if (S.tab!=='measure') return [];
  // When placing a point, never let a different pair steal the tap.
  const active=S.pairs[S.active];
  if (active?.p.includes(null)) return active.p.filter(Boolean);
  return S.pairs.flatMap(pr=>pr.p.filter(Boolean));
}
function hit(p) {
  let best = null, bd = S.tab === 'measure' ? 17 : 24;
  for (const q of handlesForTab()) {
    const s = toScr(q), d = Math.hypot(s.x - p.x, s.y - p.y);
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}

cv.addEventListener('pointerdown', e => {
  if (!src) return;
  cv.setPointerCapture(e.pointerId);
  const p = pos(e);
  ptrs.set(e.pointerId, p);
  if (ptrs.size === 1) {
    const h = hit(p);
    drag = h ? { type: 'handle', p: h, last: p } : { type: 'pan', last: p };
    tap = { x: p.x, y: p.y, t: performance.now(), id: e.pointerId, handle: h };
  } else if (ptrs.size === 2) {
    const [a, b] = [...ptrs.values()];
    pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, m: midpt(a, b), s: view.s, x: view.x, y: view.y };
    drag = null; tap = null;
  }
  requestRender();
});
cv.addEventListener('pointermove', e => {
  if (!ptrs.has(e.pointerId)) return;
  const p = pos(e);
  ptrs.set(e.pointerId, p);
  if (pinch && ptrs.size >= 2) {
    const [a, b] = [...ptrs.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y) || 1, m = midpt(a, b);
    const s = clamp(pinch.s * d / pinch.d, 0.02, 60);
    const ix = (pinch.m.x - pinch.x) / pinch.s, iy = (pinch.m.y - pinch.y) / pinch.s;
    view.s = s; view.x = m.x - ix * s; view.y = m.y - iy * s;
  } else if (drag) {

    const slop=S.tab==='align' && drag.type==='handle' ? .5 : 3;
    if (tap && Math.hypot(p.x-tap.x,p.y-tap.y)<slop) return;
    tap=null;
    const dx=p.x-drag.last.x, dy=p.y-drag.last.y;
    drag.last=p;
    if (drag.type==='handle') {
      const q=drag.p;
      q.x=clamp(q.x+dx/view.s,0,src.width);
      q.y=clamp(q.y+dy/view.s,0,src.height);
      if (S.tab==='align') {
        edit.anchors[q===S.axis.a?'a':'b']=true;
        syncAxisUI();
      }
      if (S.tab==='scale') markScale(q);
      if (S.tab==='measure') {
        const i=S.pairs.findIndex(pr=>pr.p.includes(q));
        if (i>=0) { S.active=i; S.pairs[i].auto=false; }
      }
    } else { view.x+=dx; view.y+=dy; }
  }
  requestRender();
});
function endPointer(e, cancelled) {
  if (!ptrs.has(e.pointerId)) return;
  ptrs.delete(e.pointerId);
  if (!cancelled && tap && tap.id === e.pointerId && performance.now() - tap.t < 500) onTap(tap);
  tap = null;
  if (ptrs.size < 2) pinch = null;
  if (ptrs.size === 1) drag = { type: 'pan', last: [...ptrs.values()][0] };
  else if (ptrs.size === 0) drag = null;
  updateInfo();
  requestRender();
}
cv.addEventListener('pointerup', e => endPointer(e, false));
cv.addEventListener('pointercancel', e => endPointer(e, true));
cv.addEventListener('wheel', e => {
  if (!src) return;
  e.preventDefault();
  const p = pos(e);
  const s = clamp(view.s * Math.exp(-e.deltaY * 0.0015), 0.02, 60);
  const ix = (p.x - view.x) / view.s, iy = (p.y - view.y) / view.s;
  view.s = s; view.x = p.x - ix * s; view.y = p.y - iy * s;
  requestRender();
}, { passive: false });


function onTap(t) {
  const p=toImg(t);
  // Resolve the tap in the original viewport before the calibration panel resizes it.
  if (S.tab==='axis' && needsAlignment() && inside(p)) setTab('align');
  if (S.tab==='align' && inside(p)) {
    const key=!edit.anchors.a?'a':!edit.anchors.b?'b':null;
    if (key) {
      Object.assign(S.axis[key],p);
      edit.anchors[key]=true;
    }
    return;
  }
  if (S.tab==='scale' && inside(p)) {
    const sc=currentScale(), next=sc.placed.indexOf(false);
    if (next<0) return;
    const q=next===0?sc.p1:sc.p2;
    Object.assign(q,p); markScale(q);
    return;
  }
  if (S.tab!=='measure') return;
  if (t.handle) {
    S.active=S.pairs.findIndex(pr=>pr.p.includes(t.handle));
    return;
  }
  if (!inside(p)) { flashHint('请点在照片内'); return; }
  const pr=S.pairs[S.active];
  if (!pr) { flashHint('先选一个部位'); return; }
  const slot=pr.p.indexOf(null);
  if (slot<0) { flashHint('这组点已放好，拖动微调或在全部结果里重放'); return; }
  pr.p[slot]=p;
}

// ---------- workspace ----------
function setTab(tab) {
  if (tab==='align' || tab==='scale') beginEdit();
  S.tab=tab;
  S.peek=false;
  $('#home').hidden=tab!=='photo';
  $('#editor').hidden=tab==='photo';
  $('#tabs').hidden=assisting();
  $('#save').disabled=assisting();
  $('#axisOpen').hidden=$('#scaleOpen').hidden=assisting() || tab==='mirror';
  $$('#tabs button').forEach(b=>{
    const current=b.dataset.tab===tab;
    b.classList.toggle('on',current);
    b.setAttribute('aria-pressed',String(current));
  });
  $$('.pane').forEach(p=>p.classList.toggle('show',p.dataset.pane===tab));
  if (tab==='measure' && S.active<0 && S.pairs.length) S.active=0;
  clearTimeout(flashTimer); flashTimer=0;
  updateInfo(); resize();
  if (tab==='scale') fit();
  if (tab==='align') {
    const visible=p=>{
      const q=toScr(p);
      return q.x>10 && q.x<W-10 && q.y>24 && q.y<H-40;
    };
    if (![S.axis.a,S.axis.b].every(visible)) fit();
  }
  requestRender();
}
$('#tabs').onclick=e=>{
  const b=e.target.closest('[data-tab]');
  if (b) setTab(b.dataset.tab);
};
$('#axisOpen').onclick=()=>setTab('align');
$('#scaleOpen').onclick=()=>setTab('scale');

function syncMirrorUI() {
  $('#mOn').setAttribute('aria-checked',String(S.mirror.on));
  $('#mAlpha').value=S.mirror.alpha;
  $('#opacity').textContent=Math.round(100*S.mirror.alpha)+'%';
}
$('#mOn').onclick=()=>{ S.mirror.on=!S.mirror.on; syncMirrorUI(); saveSettings(); requestRender(); };
$('#mAlpha').oninput=e=>{ S.mirror.alpha=+e.target.value; syncMirrorUI(); saveSettings(); requestRender(); };

function selectPair(name) {
  let i = S.pairs.findIndex(p => p.name === name);
  if (i < 0) { S.pairs.push({ name, p: [null, null] }); i = S.pairs.length - 1; }
  S.active = i;
  updateInfo(); updateHint(); requestRender();
}

function removePair(i) {
  S.pairs.splice(i, 1);
  if (S.active === i) S.active = -1; else if (S.active > i) S.active--;
}

function closeDialog() { document.querySelector('dialog[open]')?.close(); }
document.addEventListener('click',e=>{
  const b=e.target.closest('button');
  if (!b) return;
  if (b.hasAttribute('data-close')) { closeDialog(); return; }
  if (b.dataset.dialog) {
    $('#'+b.dataset.dialog).showModal();
    return;
  }
  if (b.dataset.name || b.dataset.custom) {
    const name=b.dataset.name || (prompt('要测的部位叫什么？')||'').trim();
    if (name) { closeDialog(); selectPair(name); }
    return;
  }
  const act=b.dataset.act;
  if (!act) return;
  switch (act) {
    case 'cam': case 'lib':
      closeDialog(); $(act==='cam'?'#fileCam':'#fileLib').click(); return;
    case 'cancel': finishEdit(false); return;
    case 'pixels':
      S.scale=edit.scale;
      currentScale().confirmed=false;
      finishEdit(true); return;
    case 'resolve': setTab('align'); return;
    case 'reviewEyes': selectPair(EYE_LABEL); setTab('measure'); return;
    case 'draft': S.mirror.on=true; syncMirrorUI(); setTab('mirror'); return;
    case 'scan': autoDetect(false); break;
    case 'diff': S.diff=!S.diff; break;
    case 'axisVertical': {
      // Straightening is optional. Keep the nose fixed and never treat
      // this operation as evidence for a missing landmark.
      if (needsAlignment() && S.axis.b.x!==S.axis.a.x) edit.anchors.b=false;
      S.axis.b.x=S.axis.a.x;
      break;
    }
    case 'axisReset':
      S.axis=clone(edit.axis); edit.anchors=initialAnchors(); focusFace(); break;
    case 'clearPairs':
      if (S.pairs.length && confirm('清空所有测量点？')) {
        S.pairs=[]; S.active=-1; closeDialog();
      }
      break;
  }
  updateInfo(); requestRender();
});
$('#results').onclick=e=>{
  const del=e.target.closest('[data-del]'), redo=e.target.closest('[data-redo]'), row=e.target.closest('.res');
  if (del) {
    removePair(+del.dataset.del);
    if (S.active<0 && S.pairs.length) S.active=0;
    if (!S.pairs.length) closeDialog();
  } else if (row) {
    S.active=+row.dataset.i;
    if (redo) { S.pairs[S.active].auto=false; S.pairs[S.active].p=[null,null]; }
    closeDialog();
  } else return;
  updateInfo(); requestRender();
};

function updateScan() {
  const kind=S.scan.kind, pending=needsAlignment(), pair=eyePair();
  const r=!pending && pair && pairText(pair,axisGeom());
  const valid=r && !r.bad;
  const note=(title,detail)=>'<b>'+title+'</b><div class="note">'+detail+'</div>';
  const info=$('#scanInfo');
  if (pending) {
    const text={
      pending:['中线待校正',S.scan.verified?.b ? '鼻尖不清晰，请点一下鼻尖。' :
        S.scan.verified?.a ? '请核对下巴正中，没拍全时请重拍。' : '请点选鼻尖和下巴正中。'],
      none:['未找到清晰的定位点','请点选鼻尖和下巴正中，或放大再识别。']
    };
    info.innerHTML=note(...text[kind]);
  } else if (valid) {
    info.innerHTML='<b>右眼怎么调<small>以左眼为准 · '+(pair.auto?'中心估算':'中心测量')+'</small></b>'+moves(r);
  } else if (pair) {
    info.innerHTML=note('请核对眼部测点',r?.bad?'把两个点放在中线两侧。':'还需要补齐眼部中心。');
  } else {
    info.innerHTML=note(kind==='manual'?'已校正中线':'已按鼻尖和下巴估出中线',S.scan.eyes?'可重新识别或手动测量。':'只有一侧线稿时，可用镜像起稿。');
  }
  $('[data-act="reviewEyes"]').hidden=pending || !pair;
  $('[data-act="resolve"]').hidden=!pending;
  $('[data-act="draft"]').hidden=pending || !!pair;
  const diff=$('[data-act="diff"]');
  diff.hidden=!valid;
  diff.setAttribute('aria-pressed',String(!!valid && S.diff));
  $('#diffNote').textContent=valid?(S.diff?'橙色为轮廓差异':'已隐藏轮廓差异'):pending?'校正后再比较偏差':'识别当前画面';
}

let lastChip='';
function syncChips() {
  const names=[...new Set([...(eyePair() ? [EYE_LABEL] : []),...PRESETS,...S.pairs.map(p=>p.name)])];
  const active=S.pairs[S.active]?.name;
  const html=names.map(n=>{
    const pr=S.pairs.find(p=>p.name===n);
    const cls=(active===n?'on ':'')+(pr?.p.every(Boolean)?'done':'');
    return '<button class="'+cls+'" data-name="'+esc(n)+'">'+esc(n)+'</button>';
  }).join('')+'<button data-custom="1">＋自定义</button>';
  const chips=$('#chips');
  if (chips.innerHTML!==html) { chips.innerHTML=html; $('#parts').innerHTML=html; }
  const selected=chips.querySelector('.on');
  if (selected && active!==lastChip && S.tab==='measure') {
    const a=chips.getBoundingClientRect(), b=selected.getBoundingClientRect();
    if (b.left<a.left || b.right>a.right) chips.scrollLeft+=(b.left+b.right-a.left-a.right)/2;
  }
  if (S.tab==='measure') lastChip=active;
}
function updateMeasure() {
  syncChips();
  const g=axisGeom(), pr=S.pairs[S.active], r=pairText(pr,g);
  const msg = text=>'<div class="note">'+text+'</div>';
  let status;
  if (!pr) status=msg('左右滑动选部位，或点右侧方格');
  else if (!r) status=msg(pr.p[0]?'再点另一侧，蓝圈是参考位置':'依次点两侧的对应位置');
  else if (needsAlignment()) status=msg('先调整中线，再比较两侧偏差');
  else if (r.bad) status=msg('两个点应分别位于中线两侧');
  else status=moves(r);
  $('#activeResult').innerHTML='<b>'+esc(pr?.name||'选择部位')+
    (r && !r.bad && !needsAlignment()?'<small>调整右侧 · 左侧为准</small>':'')+'</b>'+status;
  $('#allResults').disabled=!S.pairs.length;
  const rows = S.pairs.map((pr, i) => {
    const r = pairText(pr, g);
    let body;
    if (!r) body = `<div class="mute">还差 ${pr.p.filter(p => !p).length} 个点</div>`;
    else if (needsAlignment()) body = '<div class="warn">请先校正中线</div>';
    else if (r.bad) body = '<div class="warn">两个点在中线同一侧，请把其中一个拖到另一侧</div>';
    else body = [r.h, r.c].map(x => `<div class="${x.ok ? 'ok' : 'warn'}">${x.ok ? '✓ ' : ''}${x.t}</div>`).join('');
    return `<div class="res ${i === S.active ? 'sel' : ''}" data-i="${i}"><div class="row"><b>${esc(pr.name)}${pr.auto ? ' · 自动估算' : ''}</b>`
      + `<button data-redo="${i}">重放</button><button data-del="${i}">删除</button></div>${body}</div>`;
  });
  const d = needsAlignment() ? [] : derived(g);
  if (d.length) rows.push('<div class="sum">' + d.map(x => `<div class="${x.info ? '' : x.ok ? 'ok' : 'warn'}">${x.t}</div>`).join('') + '</div>');
  $('#results').innerHTML = rows.join('');
}

function updateInfo() {
  if (!src || S.tab==='photo') return;
  const mm=mmPerPx();
  $('#scaleOpen span').textContent=mm?'已校准':'设比例尺';
  $('#gridToggle').hidden=S.tab==='scale';
  $('#gridToggle').setAttribute('aria-pressed',String(gridEnabled()));
  $('#gridToggle span').textContent=gridEnabled()?(mm?'5 mm/格':'参考格'):'网格';
  $('#scaleOpen').classList.toggle('calibrated',!!mm);
  $('#axisOpen').hidden=assisting() || S.tab==='mirror' || (S.tab==='axis' && needsAlignment());
  if (S.tab==='align') syncAxisUI();
  if (S.tab==='scale') syncScaleUI();
  if (S.tab==='axis') updateScan();
  if (S.tab==='measure') updateMeasure();
  updateHint();
}
let flashTimer=0;
function hintText() {
  if (src && gridEnabled() && gridPitch()*view.s<4) return '当前网格太密，请双指放大查看';
  if (S.tab==='align') return edit?.anchors.a && edit.anchors.b && !canConfirmAxis() ?
    '请把鼻尖点放在下巴点上方' : '';
  if (S.tab==='scale') return currentScale().placed.every(Boolean)?'可拖绿点微调，双指放大':'点两端放置绿点，也可拖动绿点';
  if (S.tab==='axis' && showDiff()) return '橙色也可能来自光影'+(correction(eyePair(),axisGeom())?' · 蓝箭头指调整方向':'');
  if (S.tab==='measure' && needsAlignment()) return '中线待校正，点上方「调整中线」';
  if (S.tab==='mirror' && needsAlignment()) return '参考中线待校正，可回「自动检查」调整';
  return '';
}
function updateHint() { if (!flashTimer) $('#hint').textContent = hintText(); }
function flashHint(t) {
  clearTimeout(flashTimer);
  $('#hint').textContent = t;
  flashTimer = setTimeout(() => { flashTimer = 0; updateHint(); }, 2200);
}

// ---------- top bar ----------
$('#fit').addEventListener('click', fit);
const peekOn = e => { e.preventDefault(); S.peek = true; requestRender(); };
const peekOff = () => { S.peek = false; requestRender(); };
$('#peek').addEventListener('pointerdown', peekOn);
['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => $('#peek').addEventListener(ev, peekOff));
$('#peek').addEventListener('contextmenu', e => e.preventDefault());


function summaryLines() {
  const g = axisGeom();
  const out = [];
  if (needsAlignment()) return out;
  S.pairs.forEach(pr => {
    const r = pairText(pr, g);
    if (r && !r.bad) out.push(`${pr.name}${pr.auto ? '（估算）' : ''}：${r.h.t}；${r.c.t}`);
  });
  derived(g).forEach(x => out.push(x.t));
  if (out.length) out.push(mmPerPx() ? `比例尺：${S.scale.method === 'ruler' ? '尺片' : '脸宽'}（左右指画面左右）` : '未设比例尺，单位为像素（左右指画面左右）');
  return out;
}
let lastExport = null;


// Keep the photo at its source resolution and exclude all controls.
function exportImage(full=false) {
  if (!src || assisting()) return;
  const box=full ? {x:0,y:0,w:src.width,h:src.height} : visibleBox();
  if (box.w<1 || box.h<1) { flashHint('照片已移出画面，请点右上角恢复全图'); return; }
  const w=Math.round(box.w), h=Math.round(box.h);
  const lines=summaryLines();
  const k=full ? 600/Math.max(w,h) : view.s;
  if (gridEnabled() && gridPitch()*k>=4) lines.push(mmPerPx()?'蓝色网格每格 5 毫米，粗线间隔 1 厘米':'蓝色为参考网格，未校准实际尺寸');
  if (needsAlignment()) lines.push('中线待校正，镜像仅供参考');
  if (showDiff()) lines.push('橙色为眼周轮廓差异，光影也可能影响结果');
  const c=document.createElement('canvas');
  const x=c.getContext('2d');
  const fs=Math.max(1,Math.round(w/32)),lh=Math.ceil(fs*1.55);
  const font=fs+'px -apple-system,"PingFang SC",sans-serif';
  x.font=font;
  const rows=[];
  for (const line of lines) {
    let part='';
    for (const ch of line) {
      if (part && x.measureText(part+ch).width>w-2*fs) { rows.push(part); part=''; }
      part+=ch;
    }
    rows.push(part);
  }
  c.width=w; c.height=h+(rows.length?rows.length*lh+fs:0);
  x.fillStyle='#18171f'; x.fillRect(0,0,w,c.height);
  x.save(); x.translate(-box.x,-box.y);
  drawScene(x,k,box);
  x.restore();
  x.fillStyle='#fff'; x.font=font; x.textBaseline='top';
  rows.forEach((line,i)=>x.fillText(line,fs, h+fs*.5+i*lh));
  const data=c.toDataURL('image/jpeg',.93);
  if (data==='data:,') { flashHint('图片过大，请放大到需要保存的区域后再试'); return; }
  $('#pvImg').src=$('#download').href=data;
  $('#currentView').classList.toggle('on',!full);
  $('#fullImage').classList.toggle('on',full);
  lastExport=c;
  $('#pvShare').hidden=!(navigator.canShare && window.isSecureContext);
  $('#preview').classList.add('show');
  if (!$('#preview').open) $('#preview').showModal();
}
$('#save').onclick=()=>exportImage();
$('#currentView').onclick=()=>exportImage();
$('#fullImage').onclick=()=>exportImage(true);
$('#preview').onclose=()=>{
  $('#preview').classList.remove('show');
  lastExport=null;
  $('#pvImg').removeAttribute('src');
  $('#download').removeAttribute('href');
};
$('#pvShare').onclick=()=>{
  if (!lastExport) return;
  lastExport.toBlob(blob=>{
    if (!blob) return;
    const files=[new File([blob],'对称检查.jpg',{type:'image/jpeg'})];
    if (navigator.canShare({files})) navigator.share({files}).catch(()=>{});
    else alert('当前浏览器不支持分享图片，请先保存。');
  },'image/jpeg',.93);
};

syncMirrorUI();
setTab('photo');
window.__dollsym={S,view,render,loadImage,setTab,updateInfo,summaryLines,exportImage,toScr,toImg,tagBounds:()=>tagBounds};
})();
