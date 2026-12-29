// All detection runs on a reduced, unmarked copy of the original photo.
const DollSymmetry = (() => {
  'use strict';
  const rad = Math.PI / 180;

  function sample(src, box) {
    const k = Math.min(1, 900 / Math.max(box.w, box.h));
    const w = Math.round(box.w * k), h = Math.round(box.h * k);
    if (Math.min(w, h) < 48) return null;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
    ctx.drawImage(src, box.x, box.y, box.w, box.h, 0, 0, w, h);
    const data = ctx.getImageData(0, 0, w, h).data;
    const gray = new Uint8Array(w * h), warm = new Uint8Array(w * h);
    const hist = new Uint32Array(256);
    for (let i = 0; i < gray.length; i++) {
      const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
      gray[i] = (77 * r + 150 * g + 29 * b) >> 8;
      hist[gray[i]]++;
      warm[i] = r > 95 && g > 65 && b > 43 && r - b > 12 && r >= g && g + 10 >= b && r - g < 82;
    }
    const point = (x, y) => ({x:box.x + x * box.w / w, y:box.y + y * box.h / h});
    return {w, h, gray, warm, hist, point, queue:new Int32Array(w * h)};
  }

  // Visit each connected region once. The visitor can use the first size
  // indices in queue until it returns, including on a large uniform background.
  function regions(im, mask, minWidth, visit) {
    const {w, h, queue} = im;
    for (let i = 0; i < mask.length; i++) {
      if (!mask[i]) continue;
      let l = w, t = h, r = 0, b = 0, size = 1;
      queue[0] = i; mask[i] = 0;
      for (let head = 0; head < size; head++) {
        const p = queue[head], x = p % w, y = (p / w) | 0;
        if (x < l) l = x;
        if (x > r) r = x;
        if (y < t) t = y;
        if (y > b) b = y;
        for (let row = Math.max(y - 1, 0); row <= Math.min(h - 1, y + 1); row++) {
          const end = row * w + Math.min(x + 1, w - 1);
          for (let j = row * w + Math.max(x - 1, 0); j <= end; j++) {
            if (mask[j]) { mask[j] = 0; queue[size++] = j; }
          }
        }
      }
      const width = r - l + 1, height = b - t + 1;
      if (width < minWidth || height < minWidth * 0.4) continue;
      visit({l,t,r,b,width,height,size,fill:size / (width * height)});
    }
  }

  // Keep only the outer contour. Moving a painted eye inside the silhouette
  // must not rotate the reference line or move it toward that eye.
  function outline({queue,w}, box) {
    const {width,height,l,t,size} = box;
    const left = new Int32Array(height).fill(width), right = new Int32Array(height);
    const top = new Int32Array(width).fill(height), bottom = new Int32Array(width);
    for (let i = 0; i < size; i++) {
      const p = queue[i], x = p % w - l, y = ((p / w) | 0) - t;
      left[y] = Math.min(left[y], x); right[y] = Math.max(right[y], x);
      top[x] = Math.min(top[x], y); bottom[x] = Math.max(bottom[x], y);
    }
    const rim = [];
    for (let i = 0; i < height; i++) rim.push(left[i],i,right[i],i);
    for (let i = 0; i < width; i++) rim.push(i,top[i],i,bottom[i]);
    return rim;
  }

  // Project the silhouette onto each trial axis and minimise the horizontal
  // spread of the midpoints of the cross-sections. Ignore the very tips.
  function fitOutline(im, box) {
    const rim = outline(im, box), {width,height,l,t} = box;
    const length = width + height;
    const left = new Float32Array(length * 2), right = new Float32Array(length * 2);
    function fit(angle) {
      const cos = Math.cos(angle * rad), sin = Math.sin(angle * rad);
      left.fill(Infinity); right.fill(-Infinity);
      let start = left.length, end = 0;
      for (let i = 0; i < rim.length; i += 2) {
        const x = rim[i] - (width - 1) / 2, y = rim[i+1] - (height - 1) / 2;
        const u = x * cos + y * sin, v = Math.round(y * cos - x * sin) + length;
        if (u < left[v]) left[v] = u;
        if (u > right[v]) right[v] = u;
        if (v < start) start = v;
        if (v > end) end = v;
      }
      const span = end - start + 1, mid = [];
      for (let i = start + Math.ceil(span * .08); i <= end - Math.ceil(span * .08); i++) {
        if (right[i] - left[i] > width * .36) mid.push((left[i] + right[i]) / 2);
      }
      if (mid.length < span * .62) return {error: Infinity};
      mid.sort((a,b) => a - b);
      const center = mid[mid.length >> 1];
      let sum = 0;
      for (const m of mid) sum += Math.min(Math.abs(m - center), width * .06);
      const error = sum / (mid.length * width);
      const x = l + width / 2 + center * cos, y = t + height / 2 + center * sin;
      const point = f => im.point(x - sin * f * span, y + cos * f * span);
      return {angle, error, axis:{a:point(-.25),b:point(.34)}};
    }
    const trials = [];
    let best = {error:Infinity};
    for (let a = -22; a <= 22; a += 2) {
      const trial = fit(a);
      trials.push(trial);
      if (trial.error < best.error) best = trial;
    }
    if (best.error > .022) return null;
    const near = best.angle;
    for (let a = near - 1.75; a < near + 2; a += .25) {
      const trial = fit(a);
      if (trial.error < best.error) best = trial;
    }
    // A round outline alone gives little information about tilt.
    const weak = trials.some(t => Math.abs(t.angle - best.angle) >= 8 && t.error < best.error + .002);
    if (weak) best = fit(0);
    return best.axis ? {...best, weak, box} : null;
  }

  function faces(im) {
    const {w,h,warm,gray,hist} = im;
    const found = [];
    function consider(b) {
      if (!b.l || !b.t || b.r === w-1 || b.b === h-1) return;
      const aspect = b.width / b.height;
      if (b.fill < .44 || b.fill > .92 || aspect < .62 || aspect > 1.76) return;
      if (found.some(f => ['l','t','r','b'].every(k => Math.abs(f.box[k]-b[k]) < 3))) return;
      const fit = fitOutline(im, b);
      if (fit) found.push(fit);
    }
    const min = Math.max(42, Math.min(w,h) * .17);
    regions(im, warm, min, consider);
    // Separate a light or dark face from a contrasting background, including
    // monochrome photographs, with Otsu's between-class variance.
    let sum = 0, n = 0, total = 0, max = 0, cut = 0;
    for (let i = 0; i < 256; i++) total += i * hist[i];
    for (let i = 0; i < 255; i++) {
      n += hist[i]; sum += i * hist[i];
      const m = gray.length - n;
      if (!n || !m) continue;
      const score = n * m * (sum / n - (total - sum) / m) ** 2;
      if (score > max) { max = score; cut = i; }
    }
    if (max) {
      regions(im, gray.map(v => v > cut), min, consider);
      regions(im, gray.map(v => v <= cut), min, consider);
    }
    return found.sort((a,b) => b.box.size - a.box.size);
  }

  // For a dark socket with a thin pencil line touching it, use the central
  // 80% of its dark pixels along each axis. For hollow outlines use the box.
  function socketCenter(im, b, limit) {
    const xs = new Uint16Array(b.width), ys = new Uint16Array(b.height);
    let count = 0;
    for (let i = 0; i < b.size; i++) {
      const p = im.queue[i];
      if (im.gray[p] > limit) continue;
      xs[p % im.w - b.l]++;
      ys[((p / im.w) | 0) - b.t]++;
      count++;
    }
    function middle(bins) {
      let l = 0, r = bins.length-1, low = count*.1, high = low;
      while (l < r && bins[l] <= low) low -= bins[l++];
      while (r > l && bins[r] <= high) high -= bins[r--];
      // Interpolate within the boundary bins before averaging the two quantiles.
      return (l + low/bins[l] + r+1 - high/bins[r])/2;
    }
    return {x:b.l+middle(xs), y:b.t+middle(ys)};
  }

  // Look for compact dark areas or pencil outlines that contrast with the
  // skin around them. Local means allow the two sides to be lit differently.
  function eyeCandidates(im) {
    const {w,h,gray,queue} = im, side = Math.min(w,h);
    const integral = new Uint32Array((w+1) * (h+1)), stride = w+1;
    for (let y = 0; y < h; y++) {
      let row = 0;
      for (let x = 0; x < w; x++) {
        row += gray[y*w+x];
        integral[(y+1)*stride+x+1] = integral[y*stride+x+1] + row;
      }
    }
    const radius = Math.round(side * .15), dark = new Uint8Array(gray.length);
    for (let y = 0; y < h; y++) {
      const t = Math.max(0,y-radius), b = Math.min(h,y+radius+1);
      for (let x = 0; x < w; x++) {
        const l = Math.max(0,x-radius), r = Math.min(w,x+radius+1);
        const sum = integral[b*stride+r] - integral[t*stride+r] - integral[b*stride+l] + integral[t*stride+l];
        const mean = sum / ((r-l)*(b-t));
        dark[y*w+x] = gray[y*w+x] < mean - Math.max(10,mean * .075);
      }
    }
    const eyes = [];
    regions(im, dark, Math.max(6,side*.023), b => {
      const {width,height,size,fill} = b;
      if (width > side*.42 || height > side*.36 || height > width*1.5 ||
          height < width*.28 || fill < .05 || fill > .94 || size < 12) return;
      let ink = 0;
      for (let j = 0; j < size; j++) ink += gray[queue[j]];
      ink /= size;
      const x = (b.l+b.r+1)/2, y = (b.t+b.b+1)/2;
      let n = 0, light = 0, surround = 0;
      for (let i = 0; i < 24; i++) {
        const a = i * Math.PI / 12;
        const u = Math.floor(x+width*.69*Math.cos(a)), v = Math.floor(y+height*.79*Math.sin(a));
        if (u < 0 || v < 0 || u >= w || v >= h) continue;
        const value = gray[v*w+u];
        surround += value; n++;
        if (value > ink+12) light++;
      }
      if (n < 14 || light < n*.67 || surround/n - ink < 16) return;
      const quality = light/n * Math.min(1,(surround/n - ink)/65) * Math.min(1, fill/.2);
      const center = fill > .3 ? socketCenter(im,b,ink + (surround/n - ink)*.43) : {x,y};
      eyes.push({...center,width,height,quality,skin:surround/n});
    });
    return eyes.sort((a,b) => b.width*b.quality - a.width*a.quality).slice(0,48);
  }

  function eyePairs(im) {
    const eyes = eyeCandidates(im).sort((a,b) => a.x-b.x), pairs = [];
    const ratio = (a,b) => Math.min(a,b)/Math.max(a,b);
    for (let i = 0; i < eyes.length; i++) {
      for (let j = i+1; j < eyes.length; j++) {
        const a = eyes[i], b = eyes[j], dx = b.x-a.x, dy = b.y-a.y;
        const width = (a.width+b.width)/2, height = (a.height+b.height)/2;
        if (dx < width*1.28 || dx > width*5.2 || Math.abs(dy) > dx*.52 ||
            dx < Math.min(im.w,im.h)*.095 || Math.abs(a.skin-b.skin) > 72) continue;
        const rw = ratio(a.width,b.width), rh = ratio(a.height,b.height);
        if (rw < .54 || rh < .48) continue;
        const quality = Math.sqrt(a.quality*b.quality*rw*rh);
        const score = quality * Math.sqrt(width*height) / (1+Math.abs(dx/width-2.3)*.25);
        pairs.push({a,b,score,quality});
      }
    }
    return pairs.sort((a,b) => b.score-a.score);
  }

  function onFace({box,angle}, {a,b}) {
    const {l,t,width,height} = box;
    const cos = Math.cos(angle*rad), sin = Math.sin(angle*rad);
    function local(p,side) {
      const x = p.x-l-width/2, y = p.y-t-height/2;
      const u = side*(x*cos+y*sin)/width, v = (y*cos-x*sin)/height;
      return u > .075 && u < .38 && v > -.19 && v < .29 &&
        p.width > width*.055 && p.width < width*.36 && p.height < height*.36;
    }
    return local(a,-1) && local(b,1);
  }

  function detect(src, box) {
    const im = sample(src, box);
    if (!im) return null;
    const candidates = faces(im), pairs = eyePairs(im);
    const points = p => [im.point(p.a.x,p.a.y),im.point(p.b.x,p.b.y)];
    let face = candidates[0], pair;
    for (const f of candidates) {
      pair = pairs.find(p => onFace(f,p));
      if (pair) { face = f; break; }
    }
    if (face && (pair || !pairs.length)) {
      const b = face.box;
      return {axis:face.axis, kind:face.weak ? 'round' : 'outline',
        eyes:pair && points(pair), area:[im.point(b.l,b.t), im.point(b.r+1,b.b+1)]};
    }
    // With a cropped head, the perpendicular bisector of two sockets is a
    // useful drawing guide only. Measuring those same eyes against it would
    // always give zero error, so the caller must wait for manual alignment.
    const guess = pairs.find(p => p.quality >= .48);
    if (!guess) return null;
    const {a,b} = guess, x = (a.x+b.x)/2, y = (a.y+b.y)/2;
    const dx = b.x-a.x, dy = b.y-a.y, d = Math.hypot(dx,dy);
    const point = f => im.point(x-dy*f, y+dx*f);
    return {kind:'eyes', axis:{a:point(-.55), b:point(.65)}, eyes:points(guess),
      area:[im.point(x-1.22*d,y-1.15*d),im.point(x+1.22*d,y+.95*d)]};
  }
  // Rectify just the eye band so the opposite location is on the same row.
  // Compare local dark edges, not skin colour. Tolerate one or two pixels of
  // antialiasing and skip areas where either side is outside the photo.
  function differences(src, {a,n,d}, [p,q]) {
    const separation = Math.abs((q.x-p.x)*n.x + (q.y-p.y)*n.y);
    if (separation < 16) return null;
    const v = ((p.x+q.x)/2-a.x)*d.x + ((p.y+q.y)/2-a.y)*d.y;
    const cx = a.x + d.x*v, cy = a.y + d.y*v;
    const s = Math.min(1, 260/separation), unit = separation*s;
    const w = Math.round(.94*unit)*2, top = Math.round(.58*unit), h = Math.round(unit);
    const canvas = document.createElement('canvas');
    canvas.width = w; canvas.height = h;
    const c = canvas.getContext('2d');
    c.setTransform(s*n.x,s*d.x,s*n.y,s*d.y,w/2-s*(cx*n.x+cy*n.y),top-s*(cx*d.x+cy*d.y));
    c.drawImage(src,0,0);
    const pixels = c.getImageData(0,0,w,h).data;
    const gray = new Uint8Array(w*h), edge = new Uint8Array(w*h);
    for (let i = 0; i < gray.length; i++) {
      gray[i] = (pixels[4*i]*77 + pixels[4*i+1]*150 + pixels[4*i+2]*29) >> 8;
    }
    const r = Math.max(2,Math.round(.016*unit)), tol = Math.max(1,Math.round(unit*.008));
    for (let y = r; y < h-r; y++) {
      for (let x = r; x < w-r; x++) {
        const i = y*w+x;
        edge[i] = Math.max(0, Math.max(gray[i-r],gray[i+r],gray[i-w*r],gray[i+w*r])-gray[i]);
      }
    }
    const out = c.createImageData(w,h);
    for (let y = r; y < h-r; y++) {
      for (let x = r; x < w-r; x++) {
        const i = y*w+x, j = y*w+(w-1-x);
        if (edge[i] < 20 || pixels[4*i+3] < 255 || pixels[4*j+3] < 255) continue;
        const u = Math.abs(x+.5-w/2)/unit;
        if (u < .08 || ((u-.5)/.44)**2 + ((y-top+.08*unit)/(.5*unit))**2 > 1) continue;
        let matched = 0;
        for (let k = -tol; k <= tol; k++) {
          for (let l = -tol; l <= tol; l++) matched = Math.max(matched,edge[j+k*w+l]);
        }
        if (edge[i] < matched*1.35 + 18) continue;
        out.data[4*i] = 255; out.data[4*i+1] = 91; out.data[4*i+2] = 8;
        out.data[4*i+3] = Math.min(245, 140+(edge[i]-matched)*1.6);
      }
    }
    c.putImageData(out,0,0);
    return {canvas,cx,cy,s,top};
  }

  return {detect,differences};
})();
