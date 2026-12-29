// Labels and correction arrows use screen units even when the photo is zoomed.
const DollDrawing = (() => {
  'use strict';
  const clamp = (v,lo,hi) => Math.min(Math.max(lo,v),hi);
  const overlap = (a,b) => a.x < b.x+b.w+2 && b.x < a.x+a.w+2 &&
    a.y < b.y+b.h+2 && b.y < a.y+a.h+2;

  function tags(ctx,k,items,area,move) {
    const left = area.x*k+2, top = area.y*k+2;
    const right = (area.x+area.w)*k-2, bottom = (area.y+area.h)*k-2;
    const points = items.map(t => ({...t,x:t.p.x*k,y:t.p.y*k}))
      .filter(t => t.x >= left && t.x <= right && t.y >= top && t.y <= bottom)
      .sort((a,b) => Number(b.active)-Number(a.active));
    const avoid = points.map(t => ({x:t.x-9,y:t.y-9,w:18,h:18}));
    if (move) {
      const a=Math.atan2(move.to.y-move.from.y,move.to.x-move.from.x);
      for (const d of [15,24,31]) avoid.push({
        x:move.from.x*k+d*Math.cos(a)-7, y:move.from.y*k+d*Math.sin(a)-7, w:14,h:14
      });
    }
    const placed = [];
    ctx.save();
    ctx.scale(1/k,1/k);
    ctx.font = '12px -apple-system,"PingFang SC",sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const point of points) {
      const w = Math.min(ctx.measureText(point.name).width+10,125,right-left), h = 19;
      if (w < 10 || bottom-top < h) continue;
      // Move nearby names into separate rows instead of covering a marker.
      let best = null, score = Infinity;
      for (let row = 0; row < 5; row++) {
        for (const dy of [-14-h-row*23,14+row*23]) {
          for (const dx of [0,-w*.55,w*.55,-w,w]) {
            const r = {x:clamp(point.x+dx-w/2,left,right-w),y:clamp(point.y+dy,top,bottom-h),w,h};
            if (avoid.some(other=>overlap(r,other))) continue;
            const cost = Math.hypot(r.x+w/2-point.x,r.y+h/2-point.y) + Math.abs(dx)*.1 + (dy>0?3:0);
            if (cost < score) { score = cost; best = r; }
          }
        }
      }
      if (!best) continue;
      avoid.push(best);
      placed.push({...best,point});
    }
    for (const {x,y,w,h,point} of placed) {
      ctx.strokeStyle = point.active ? '#ffdc67' : '#fffc';
      ctx.lineWidth = 1;
      const u = clamp(point.x,x+4,x+w-4), v = clamp(point.y,y,y+h);
      const d = Math.hypot(u-point.x,v-point.y) || 1;
      ctx.beginPath();
      ctx.moveTo(point.x+8*(u-point.x)/d,point.y+8*(v-point.y)/d);
      ctx.lineTo(u,v); ctx.stroke();
    }
    for (const {x,y,w,h,point} of placed) {
      ctx.fillStyle = point.active ? '#ffdf80' : 'rgba(25,20,33,.84)';
      ctx.beginPath();
      if (ctx.roundRect) ctx.roundRect(x,y,w,h,5); else ctx.rect(x,y,w,h);
      ctx.fill();
      ctx.fillStyle = point.active ? '#291a14' : '#fff';
      ctx.fillText(point.name,x+w/2,y+h/2+.5,w-8);
    }
    ctx.restore();
    return placed.map(({x,y,w,h})=>({x,y,w,h}));
  }

  // The blue circle marks the actual reflected target. The arrow next to
  // the eye indicates direction only, even for a tiny displacement.
  function arrow(ctx,k,from,to) {
    const dx = to.x-from.x, dy = to.y-from.y;
    if (Math.hypot(dx,dy) < .01) return;
    ctx.save();
    ctx.translate(from.x,from.y);
    ctx.scale(1/k,1/k);
    ctx.rotate(Math.atan2(dy,dx));
    ctx.lineCap='round'; ctx.lineJoin='round';
    ctx.beginPath();
    ctx.moveTo(12,0); ctx.lineTo(31,0);
    ctx.moveTo(24,-6); ctx.lineTo(31,0); ctx.lineTo(24,6);
    ctx.strokeStyle='#251e29'; ctx.lineWidth=5; ctx.stroke();
    ctx.strokeStyle='#89e9ff'; ctx.lineWidth=2.5; ctx.stroke();
    ctx.restore();
  }
  // Square grid in image coordinates. The first axis follows the cheeks,
  // the second follows the red guide. Every second stroke is a centimetre
  // when calibrated. Never round the spacing to a whole screen pixel.
  function grid(ctx,k,area,g,center,pitch) {
    if (!Number.isFinite(pitch) || pitch*k<4 || area.w<=0 || area.h<=0) return false;
    const {n,d}=g;
    const u=[], v=[];
    for (const x of [area.x,area.x+area.w]) for (const y of [area.y,area.y+area.h]) {
      u.push((x-center.x)*n.x+(y-center.y)*n.y);
      v.push((x-center.x)*d.x+(y-center.y)*d.y);
    }
    const l=Math.min(...u), r=Math.max(...u), t=Math.min(...v), b=Math.max(...v);
    ctx.save();
    ctx.transform(n.x,n.y,d.x,d.y,center.x,center.y);
    for (const heavy of [false,true]) {
      ctx.beginPath();
      for (let i=Math.ceil(l/pitch); i<=Math.floor(r/pitch); i++) {
        if (!i || (i%2===0)!==heavy) continue;
        ctx.moveTo(i*pitch,t); ctx.lineTo(i*pitch,b);
      }
      for (let j=Math.ceil(t/pitch); j<=Math.floor(b/pitch); j++) {
        if ((j%2===0)!==heavy) continue;
        ctx.moveTo(l,j*pitch); ctx.lineTo(r,j*pitch);
      }
      ctx.strokeStyle=heavy?'rgba(34,98,169,.58)':'rgba(41,114,184,.38)';
      ctx.lineWidth=(heavy?1.22:.9)/k;
      ctx.stroke();
    }
    ctx.restore();
    return true;
  }
  return {tags,arrow,grid};
})();
