/* Card vision: finds the card in a photo, checks the photo is good enough,
 * straightens it, measures centring, inspects corners, edges and surface,
 * and makes a fingerprint to identify the card against the catalogue.
 * Everything runs in the browser on the person's device.
 *
 * Images are plain objects { data: RGBA Uint8ClampedArray, width, height }. */
(function (root) {
  'use strict';

  var CARD_W_MM = 63, CARD_H_MM = 88;

  // ---------- basic image helpers ----------
  function img(w, h) { return { data: new Uint8ClampedArray(w * h * 4), width: w, height: h }; }
  function luma(r, g, b) { return 0.299 * r + 0.587 * g + 0.114 * b; }
  function sat(r, g, b) { var mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx ? (mx - mn) / mx : 0; }

  // Area-average downscale (or nearest upscale) to w x h.
  function resize(src, w, h) {
    var out = img(w, h), sd = src.data, od = out.data, sw = src.width, sh = src.height;
    for (var y = 0; y < h; y++) {
      var ya = Math.floor(y * sh / h), yb = Math.max(ya + 1, Math.floor((y + 1) * sh / h));
      for (var x = 0; x < w; x++) {
        var xa = Math.floor(x * sw / w), xb = Math.max(xa + 1, Math.floor((x + 1) * sw / w));
        var r = 0, g = 0, b = 0, n = 0;
        for (var yy = ya; yy < yb; yy++) for (var xx = xa; xx < xb; xx++) {
          var k = (yy * sw + xx) * 4; r += sd[k]; g += sd[k + 1]; b += sd[k + 2]; n++;
        }
        var o = (y * w + x) * 4; od[o] = r / n; od[o + 1] = g / n; od[o + 2] = b / n; od[o + 3] = 255;
      }
    }
    return out;
  }
  function crop(src, x0, y0, w, h) {
    var out = img(w, h);
    for (var y = 0; y < h; y++) {
      var s = ((y + y0) * src.width + x0) * 4;
      out.data.set(src.data.subarray(s, s + w * 4), y * w * 4);
    }
    return out;
  }
  function rotate90(src) { // clockwise
    var w = src.width, h = src.height, out = img(h, w);
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var s = (y * w + x) * 4, d = (x * h + (h - 1 - y)) * 4;
      out.data[d] = src.data[s]; out.data[d + 1] = src.data[s + 1]; out.data[d + 2] = src.data[s + 2]; out.data[d + 3] = 255;
    }
    return out;
  }
  function grayOf(src) {
    var n = src.width * src.height, g = new Float32Array(n), d = src.data;
    for (var i = 0; i < n; i++) g[i] = luma(d[i * 4], d[i * 4 + 1], d[i * 4 + 2]);
    return g;
  }
  function boxBlur(a, w, h, r) {
    var tmp = new Float32Array(a.length), out = new Float32Array(a.length), x, y, s, n;
    for (y = 0; y < h; y++) {
      s = 0; n = 0;
      for (x = -r; x <= r; x++) if (x >= 0 && x < w) { s += a[y * w + x]; n++; }
      for (x = 0; x < w; x++) {
        tmp[y * w + x] = s / n;
        var xo = x - r, xi = x + r + 1;
        if (xo >= 0) { s -= a[y * w + xo]; n--; }
        if (xi < w) { s += a[y * w + xi]; n++; }
      }
    }
    for (x = 0; x < w; x++) {
      s = 0; n = 0;
      for (y = -r; y <= r; y++) if (y >= 0 && y < h) { s += tmp[y * w + x]; n++; }
      for (y = 0; y < h; y++) {
        out[y * w + x] = s / n;
        var yo = y - r, yi = y + r + 1;
        if (yo >= 0) { s -= tmp[yo * w + x]; n--; }
        if (yi < h) { s += tmp[yi * w + x]; n++; }
      }
    }
    return out;
  }

  // ---------- background and card mask ----------
  function median(a) { var s = a.slice().sort(function (p, q) { return p - q; }); return s[s.length >> 1]; }
  function backgroundOf(src) {
    var w = src.width, h = src.height, d = src.data, ring = Math.max(2, Math.round(Math.min(w, h) * 0.03));
    var rs = [], gs = [], bs = [];
    for (var y = 0; y < h; y += 2) for (var x = 0; x < w; x += 2) {
      if (x >= ring && x < w - ring && y >= ring && y < h - ring) continue;
      var k = (y * w + x) * 4; rs.push(d[k]); gs.push(d[k + 1]); bs.push(d[k + 2]);
    }
    return [median(rs), median(gs), median(bs)];
  }
  function distMap(src, bg) {
    var n = src.width * src.height, m = new Float32Array(n), d = src.data;
    for (var i = 0; i < n; i++) {
      var dr = d[i * 4] - bg[0], dg = d[i * 4 + 1] - bg[1], db = d[i * 4 + 2] - bg[2];
      m[i] = Math.sqrt(dr * dr + dg * dg + db * db);
    }
    return m;
  }
  function otsu(values, max) {
    var bins = 256, hist = new Float64Array(bins), i, total = values.length;
    for (i = 0; i < total; i++) hist[Math.min(bins - 1, Math.floor(values[i] / max * bins))]++;
    var sum = 0; for (i = 0; i < bins; i++) sum += i * hist[i];
    var sumB = 0, wB = 0, best = 0, th = 0;
    for (i = 0; i < bins; i++) {
      wB += hist[i]; if (!wB) continue;
      var wF = total - wB; if (!wF) break;
      sumB += i * hist[i];
      var mB = sumB / wB, mF = (sum - sumB) / wF, between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; th = i; }
    }
    return (th + 0.5) / bins * max;
  }
  // Largest 4-connected component of mask, with holes filled. Returns { mask, area, touches }.
  function largestComponent(mask, w, h) {
    var lab = new Int32Array(w * h), q = new Int32Array(w * h), best = 0, bestLab = 0, cur = 0;
    for (var i = 0; i < w * h; i++) {
      if (!mask[i] || lab[i]) continue;
      cur++; var head = 0, tail = 0, area = 0; q[tail++] = i; lab[i] = cur;
      while (head < tail) {
        var p = q[head++], x = p % w, y = (p - x) / w; area++;
        if (x > 0 && mask[p - 1] && !lab[p - 1]) { lab[p - 1] = cur; q[tail++] = p - 1; }
        if (x < w - 1 && mask[p + 1] && !lab[p + 1]) { lab[p + 1] = cur; q[tail++] = p + 1; }
        if (y > 0 && mask[p - w] && !lab[p - w]) { lab[p - w] = cur; q[tail++] = p - w; }
        if (y < h - 1 && mask[p + w] && !lab[p + w]) { lab[p + w] = cur; q[tail++] = p + w; }
      }
      if (area > best) { best = area; bestLab = cur; }
    }
    var out = new Uint8Array(w * h);
    for (i = 0; i < w * h; i++) out[i] = lab[i] === bestLab && bestLab ? 1 : 0;
    // fill holes: flood the outside from the border
    var outside = new Uint8Array(w * h), head2 = 0, tail2 = 0;
    function push(p) { if (!out[p] && !outside[p]) { outside[p] = 1; q[tail2++] = p; } }
    for (var x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (var y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (head2 < tail2) {
      var p2 = q[head2++], px = p2 % w, py = (p2 - px) / w;
      if (px > 0) push(p2 - 1); if (px < w - 1) push(p2 + 1); if (py > 0) push(p2 - w); if (py < h - 1) push(p2 + w);
    }
    var touches = 0, filled = 0;
    for (i = 0; i < w * h; i++) { if (!outside[i]) { out[i] = 1; filled++; } }
    for (x = 0; x < w; x++) touches += out[x] + out[(h - 1) * w + x];
    for (y = 0; y < h; y++) touches += out[y * w] + out[y * w + w - 1];
    return { mask: out, area: filled, touches: touches / (2 * (w + h)) };
  }
  function smoothMask(m, w, h) { // 3x3 majority, removes speckle
    var o = new Uint8Array(w * h);
    for (var y = 1; y < h - 1; y++) for (var x = 1; x < w - 1; x++) {
      var s = 0;
      for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) s += m[(y + dy) * w + x + dx];
      o[y * w + x] = s >= 5 ? 1 : 0;
    }
    return o;
  }

  // ---------- geometry ----------
  function fitLine(pts) { // total least squares: returns {px,py,dx,dy}
    var n = pts.length, mx = 0, my = 0, i;
    for (i = 0; i < n; i++) { mx += pts[i][0]; my += pts[i][1]; }
    mx /= n; my /= n;
    var sxx = 0, syy = 0, sxy = 0;
    for (i = 0; i < n; i++) { var ax = pts[i][0] - mx, ay = pts[i][1] - my; sxx += ax * ax; syy += ay * ay; sxy += ax * ay; }
    var ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    return { px: mx, py: my, dx: Math.cos(ang), dy: Math.sin(ang) };
  }
  function fitLineRobust(pts) {
    var L = fitLine(pts);
    for (var it = 0; it < 2; it++) {
      var res = pts.map(function (p) { return Math.abs((p[0] - L.px) * L.dy - (p[1] - L.py) * L.dx); });
      var cut = Math.max(1, median(res) * 3);
      var keep = pts.filter(function (p, i) { return res[i] <= cut; });
      if (keep.length < 6) break;
      L = fitLine(keep);
    }
    return L;
  }
  function intersect(a, b) {
    var det = a.dx * b.dy - a.dy * b.dx;
    if (Math.abs(det) < 1e-9) return null;
    var t = ((b.px - a.px) * b.dy - (b.py - a.py) * b.dx) / det;
    return [a.px + t * a.dx, a.py + t * a.dy];
  }
  function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }

  // Homography mapping unit square corners (0,0),(1,0),(1,1),(0,1) to quad p0..p3.
  function squareToQuad(p) {
    var x0 = p[0][0], y0 = p[0][1], x1 = p[1][0], y1 = p[1][1], x2 = p[2][0], y2 = p[2][1], x3 = p[3][0], y3 = p[3][1];
    var dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
    var a13, a23;
    if (Math.abs(dx3) < 1e-9 && Math.abs(dy3) < 1e-9) { a13 = 0; a23 = 0; }
    else {
      var den = dx1 * dy2 - dx2 * dy1;
      a13 = (dx3 * dy2 - dx2 * dy3) / den; a23 = (dx1 * dy3 - dx3 * dy1) / den;
    }
    return [x1 - x0 + a13 * x1, x3 - x0 + a23 * x3, x0, y1 - y0 + a13 * y1, y3 - y0 + a23 * y3, y0, a13, a23, 1];
  }
  function applyH(H, u, v) {
    var w = H[6] * u + H[7] * v + H[8];
    return [(H[0] * u + H[1] * v + H[2]) / w, (H[3] * u + H[4] * v + H[5]) / w];
  }
  // Straighten: card quad -> W x H image with margin M (as a fraction of W) of surroundings on every side.
  function warp(src, quad, W, H, marginPx) {
    var Hm = squareToQuad(quad), out = img(W + 2 * marginPx, H + 2 * marginPx);
    var sw = src.width, sh = src.height, sd = src.data, od = out.data, OW = out.width;
    for (var y = 0; y < out.height; y++) {
      var v = (y - marginPx + 0.5) / H;
      for (var x = 0; x < OW; x++) {
        var u = (x - marginPx + 0.5) / W, p = applyH(Hm, u, v), fx = p[0] - 0.5, fy = p[1] - 0.5;
        var x0 = Math.floor(fx), y0 = Math.floor(fy), ax = fx - x0, ay = fy - y0, o = (y * OW + x) * 4;
        if (x0 < 0 || y0 < 0 || x0 >= sw - 1 || y0 >= sh - 1) { od[o + 3] = 0; continue; }
        var k = (y0 * sw + x0) * 4;
        for (var c = 0; c < 3; c++) {
          od[o + c] = (sd[k + c] * (1 - ax) + sd[k + 4 + c] * ax) * (1 - ay) + (sd[k + sw * 4 + c] * (1 - ax) + sd[k + sw * 4 + 4 + c] * ax) * ay;
        }
        od[o + 3] = 255;
      }
    }
    return out;
  }

  // ---------- find the card ----------
  function findCard(full) {
    var scale = Math.min(1, 640 / Math.max(full.width, full.height));
    var sw = Math.max(32, Math.round(full.width * scale)), sh = Math.max(32, Math.round(full.height * scale));
    var small = resize(full, sw, sh), sx = full.width / sw, sy = full.height / sh;
    var bg = backgroundOf(small), dm = distMap(small, bg);
    // threshold from how much the background itself varies (its outer ring), not from the card's content
    var ringD = [], ring = Math.max(2, Math.round(Math.min(sw, sh) * 0.03));
    for (var ry = 0; ry < sh; ry++) for (var rx = 0; rx < sw; rx++) {
      if (rx >= ring && rx < sw - ring && ry >= ring && ry < sh - ring) continue;
      ringD.push(dm[ry * sw + rx]);
    }
    ringD.sort(function (p, q) { return p - q; });
    var noise = ringD[Math.floor(ringD.length * 0.98)] || 0;
    var th = Math.min(Math.max(30, noise * 1.6 + 8), Math.max(30, otsu(dm, 442)));
    var mask = new Uint8Array(sw * sh);
    for (var i = 0; i < sw * sh; i++) mask[i] = dm[i] > th ? 1 : 0;
    mask = smoothMask(smoothMask(mask, sw, sh), sw, sh);
    var comp = largestComponent(mask, sw, sh);
    var res = { bg: bg, threshold: th, areaFrac: comp.area / (sw * sh), touches: comp.touches, small: { w: sw, h: sh } };
    if (comp.area < sw * sh * 0.04) return res;
    var m = comp.mask;
    // rough corners from extreme points
    var tl = null, tr = null, br = null, bl = null, vtl = 1e9, vtr = -1e9, vbr = -1e9, vbl = 1e9;
    for (var y = 0; y < sh; y++) for (var x = 0; x < sw; x++) {
      if (!m[y * sw + x]) continue;
      var s = x + y, d = x - y;
      if (s < vtl) { vtl = s; tl = [x, y]; } if (s > vbr) { vbr = s; br = [x, y]; }
      if (d > vtr) { vtr = d; tr = [x, y]; } if (d < vbl) { vbl = d; bl = [x, y]; }
    }
    // boundary points per side, away from the corners, then line fits
    function sidePts(a, b, horizontal, first) {
      var pts = [], lo, hi, t;
      if (horizontal) { lo = Math.min(a[0], b[0]); hi = Math.max(a[0], b[0]); }
      else { lo = Math.min(a[1], b[1]); hi = Math.max(a[1], b[1]); }
      var span = hi - lo, from = Math.round(lo + span * 0.15), to = Math.round(hi - span * 0.15);
      for (t = from; t <= to; t++) {
        var found = -1, k;
        if (horizontal) {
          if (first) { for (k = 0; k < sh; k++) if (m[k * sw + t]) { found = k; break; } }
          else { for (k = sh - 1; k >= 0; k--) if (m[k * sw + t]) { found = k + 1; break; } }
          if (found >= 0) pts.push([t + 0.5, found]);
        } else {
          if (first) { for (k = 0; k < sw; k++) if (m[t * sw + k]) { found = k; break; } }
          else { for (k = sw - 1; k >= 0; k--) if (m[t * sw + k]) { found = k + 1; break; } }
          if (found >= 0) pts.push([found, t + 0.5]);
        }
      }
      return pts;
    }
    var sides = {
      top: sidePts(tl, tr, true, true), bottom: sidePts(bl, br, true, false),
      left: sidePts(tl, bl, false, true), right: sidePts(tr, br, false, false)
    };
    if (sides.top.length < 8 || sides.bottom.length < 8 || sides.left.length < 8 || sides.right.length < 8) return res;
    // scale to full resolution, then refine each side on the full image
    function dAt(x, y) {
      var xi = Math.round(x), yi = Math.round(y);
      if (xi < 0 || yi < 0 || xi >= full.width || yi >= full.height) return 0;
      var k = (yi * full.width + xi) * 4, d = full.data;
      var dr = d[k] - bg[0], dg = d[k + 1] - bg[1], db = d[k + 2] - bg[2];
      return Math.sqrt(dr * dr + dg * dg + db * db);
    }
    var lines = {}, rises = [];
    Object.keys(sides).forEach(function (name) {
      var pts = sides[name].map(function (p) { return [p[0] * sx, p[1] * sy]; });
      var L = fitLineRobust(pts);
      // normal pointing into the card
      var nx = -L.dy, ny = L.dx;
      var cx = (tl[0] + br[0]) / 2 * sx, cy = (tl[1] + br[1]) / 2 * sy;
      if ((cx - L.px) * nx + (cy - L.py) * ny < 0) { nx = -nx; ny = -ny; }
      var reach = Math.max(4, Math.ceil(Math.max(sx, sy) * 2.5)), refined = [];
      var n = 80, ext = dist(pts[0], pts[pts.length - 1]) / 0.7; // points cover the middle 70% of the side
      for (var i = 0; i <= n; i++) {
        var t = (i / n - 0.5) * ext * 0.7; // stay clear of the rounded corners
        var bx = L.px + L.dx * t, by = L.py + L.dy * t, prof = [];
        for (var s = -reach * 2; s <= reach * 2; s++) prof.push(dAt(bx + nx * s, by + ny * s));
        var lo = Math.min.apply(null, prof.slice(0, reach)), hi = Math.max.apply(null, prof.slice(prof.length - reach));
        if (hi - lo < th * 0.6) continue;
        var mid = (lo + hi) / 2, cross = -1;
        for (var j = 1; j < prof.length; j++) {
          if (cross < 0 && prof[j - 1] < mid && prof[j] >= mid) cross = j - 1 + (mid - prof[j - 1]) / (prof[j] - prof[j - 1] || 1);
        }
        if (cross < 0) continue;
        // edge width: contrast across the edge divided by the steepest step (sharp edge -> 1 to 2 px)
        var ci = Math.round(cross), near = Math.max(3, Math.round(reach * 0.3));
        var outS = prof.slice(Math.max(0, ci - reach), Math.max(1, ci - near)), inS = prof.slice(ci + near, Math.min(prof.length, ci + near + reach));
        if (outS.length && inS.length) {
          var lo2 = median(outS), hi2 = median(inS), slope = 0;
          for (j = Math.max(1, ci - near); j <= Math.min(prof.length - 1, ci + near); j++) slope = Math.max(slope, Math.abs(prof[j] - prof[j - 1]));
          if (slope > 0 && Math.abs(hi2 - lo2) > th * 0.5) rises.push(Math.abs(hi2 - lo2) / slope);
        }
        var off = cross - reach * 2;
        refined.push([bx + nx * off, by + ny * off]);
      }
      lines[name] = refined.length >= 10 ? fitLineRobust(refined) : L;
    });
    var q = [intersect(lines.top, lines.left), intersect(lines.top, lines.right), intersect(lines.bottom, lines.right), intersect(lines.bottom, lines.left)];
    if (q.some(function (p) { return !p; })) return res;
    res.quad = q;
    res.edgeRisePx = rises.length ? median(rises) : null;
    return res;
  }

  // ---------- photo quality ----------
  function rectCardRegion(r) { return crop(r.img, r.m, r.m, r.W, r.H); }

  function checkQuality(full, found, rect, shine) {
    var checks = [];
    function add(id, label, status, detail) { checks.push({ id: id, label: label, status: status, detail: detail }); }
    if (found.forced) {
      add('found', 'Card outline', 'fail', 'The card\'s edges weren\'t clear against the background, so it was graded from the area inside the outline and small corner or edge wear may be missed. Lay it on a plain, dark surface for a surer grade.');
    } else add('found', 'Card outline', 'pass', 'Card outline detected.');
    var q = found.quad, w = full.width, h = full.height, mx = w * 0.01, my = h * 0.01;
    var inside = q.every(function (p) { return p[0] > mx && p[1] > my && p[0] < w - mx && p[1] < h - my; });
    if (!found.forced) add('framing', 'Whole card in the photo', inside && found.touches < 0.02 ? 'pass' : 'fail',
      inside && found.touches < 0.02 ? 'All four edges and corners are in view.' : 'Part of the card may be cut off or touching the edge of the photo. Leave a small gap around the card.');
    var top = dist(q[0], q[1]), bottom = dist(q[3], q[2]), left = dist(q[0], q[3]), right = dist(q[1], q[2]);
    var cardW = (top + bottom) / 2, cardH = (left + right) / 2, shortSide = Math.min(cardW, cardH);
    var pxmm = shortSide / CARD_W_MM;
    add('resolution', 'Detail', shortSide < 450 ? 'fail' : shortSide < 900 ? 'warn' : 'pass',
      Math.round(shortSide) + ' pixels across the card (' + pxmm.toFixed(1) + ' per mm). ' +
      (shortSide < 450 ? 'Low detail, so small corner and edge wear may be missed. Move closer so the card fills the outline.'
        : shortSide < 900 ? 'Good enough to grade. Closer gives a surer result.' : 'Plenty of detail.'));
    var skew = Math.max(Math.abs(top - bottom) / Math.max(top, bottom), Math.abs(left - right) / Math.max(left, right));
    if (!shine) {
      add('angle', 'Straight-on', skew > 0.15 ? 'fail' : skew > 0.07 ? 'warn' : 'pass',
        skew > 0.06 ? 'The photo was taken at an angle. Hold the phone flat, directly above the card.' : 'Photo is square to the card.');
      var aspect = Math.min(cardW, cardH) / Math.max(cardW, cardH), std = CARD_W_MM / CARD_H_MM, ad = Math.abs(aspect - std) / std;
      if (ad > 0.06) add('size', 'Standard card shape', 'warn', 'The card isn\'t standard size (63 × 88 mm), or the photo is angled. Results may be less accurate.');
    } else if (skew > 0.35) add('angle', 'Tilt', 'warn', 'Tilted a lot. Tilt the card just enough for the light to shine across it.');
    // focus: how quickly the card edge rises against the background, in mm
    var rise = found.edgeRisePx, riseMm = rise != null ? rise / pxmm : null;
    add('focus', 'Sharp focus', riseMm == null ? 'warn' : riseMm > 0.6 ? 'fail' : riseMm > 0.32 ? 'warn' : 'pass',
      riseMm == null ? 'Couldn\'t measure focus on the card\'s edge.' : riseMm > 0.6 ? 'The photo is blurry, so fine wear may be missed. Hold still and let the camera focus, in good light.'
        : riseMm > 0.28 ? 'Slightly soft. A sharper photo gives a more reliable corner and edge check.' : 'In focus.');
    // glare and exposure on the straightened card
    var c = rectCardRegion(rect), d = c.data, n = c.width * c.height, clipped = 0, sum = 0;
    for (var i = 0; i < n; i++) {
      var r = d[i * 4], g = d[i * 4 + 1], b = d[i * 4 + 2];
      if (r >= 250 && g >= 250 && b >= 250) clipped++;
      sum += luma(r, g, b);
    }
    var glare = clipped / n, mean = sum / n;
    if (shine) return finish({ checks: checks, pxPerMm: pxmm, cardPx: shortSide });
    add('glare', 'No glare', glare > 0.04 ? 'fail' : glare > 0.008 ? 'warn' : 'pass',
      glare > 0.005 ? 'There\'s glare on the card (' + (glare * 100).toFixed(1) + '% washed out). Turn off the flash, move away from direct light, or remove the sleeve.' : 'No glare found.');
    add('light', 'Lighting', mean < 35 ? 'fail' : mean < 70 || mean > 235 ? 'warn' : 'pass',
      mean < 35 ? 'Too dark. Use brighter, even light.' : mean < 70 ? 'A bit dark. Brighter, even light helps.' : mean > 235 ? 'Very bright. Reduce the light or exposure.' : 'Good lighting.');
    return finish({ checks: checks, pxPerMm: pxmm, cardPx: shortSide });
  }
  // How sure the grade from this photo is (5-99%). Problems lower it; nothing blocks grading.
  var PENALTY = {
    found: { fail: 35 }, framing: { fail: 20 }, resolution: { fail: 25, warn: 10 }, angle: { fail: 20, warn: 8 },
    size: { warn: 5 }, outline: { warn: 8 }, contrast: { warn: 10, fail: 22 }, focus: { fail: 30, warn: 12 }, glare: { fail: 20, warn: 8 }, light: { fail: 20, warn: 8 }, shine: { fail: 25, warn: 10 }
  };
  function finish(qy) {
    var p = 0;
    qy.checks.forEach(function (k) { p += (PENALTY[k.id] || {})[k.status] || 0; });
    qy.penalty = p;
    qy.confidence = Math.max(5, Math.min(99, 100 - p));
    qy.ok = !qy.checks.some(function (k) { return k.status === 'fail'; });
    return qy;
  }
  // An outline that's far from a card's shape is a mis-detection (busy background), not the card.
  function plausible(q, shine) {
    var top = dist(q[0], q[1]), bottom = dist(q[3], q[2]), left = dist(q[0], q[3]), right = dist(q[1], q[2]);
    var skew = Math.max(Math.abs(top - bottom) / Math.max(top, bottom), Math.abs(left - right) / Math.max(left, right));
    var w = (top + bottom) / 2, h = (left + right) / 2, aspect = Math.min(w, h) / Math.max(w, h), std = CARD_W_MM / CARD_H_MM;
    var cross = 0, sign = 0, convex = true;
    for (var i = 0; i < 4; i++) {
      var a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
      cross = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]);
      if (sign && Math.sign(cross) !== sign) convex = false;
      sign = Math.sign(cross) || sign;
    }
    return convex && skew < (shine ? 0.45 : 0.25) && Math.abs(aspect - std) / std < (shine ? 0.35 : 0.2);
  }
  // How clearly each side of the outline separates card from background (median colour contrast across it).
  function sideStrengths(full, q) {
    var d = full.data, W = full.width, H = full.height;
    var cx = (q[0][0] + q[1][0] + q[2][0] + q[3][0]) / 4, cy = (q[0][1] + q[1][1] + q[2][1] + q[3][1]) / 4;
    var short = Math.min(dist(q[0], q[1]), dist(q[0], q[3])), off = Math.max(3, short * 0.015);
    function at(x, y) {
      var xi = Math.max(1, Math.min(W - 2, Math.round(x))), yi = Math.max(1, Math.min(H - 2, Math.round(y))), r = 0, g = 0, b = 0;
      for (var j = -1; j <= 1; j++) for (var i = -1; i <= 1; i++) { var k = ((yi + j) * W + xi + i) * 4; r += d[k]; g += d[k + 1]; b += d[k + 2]; }
      return [r / 9, g / 9, b / 9];
    }
    return [[0, 1], [1, 2], [3, 2], [0, 3]].map(function (e) { // top, right, bottom, left
      var a = q[e[0]], b = q[e[1]], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L;
      var mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
      if ((cx - mx) * nx + (cy - my) * ny < 0) { nx = -nx; ny = -ny; } // n points into the card
      var vals = [];
      for (var i = 0; i <= 30; i++) {
        var t = 0.1 + 0.8 * i / 30, x = a[0] + dx * t, y = a[1] + dy * t;
        var inside = at(x + nx * off, y + ny * off), outside = at(x - nx * off, y - ny * off);
        vals.push(cdist(inside, outside));
      }
      vals.sort(function (p, q2) { return p - q2; });
      return { median: vals[15], low: vals[6] }; // low: 20th percentile, catches a side that's only partly on the edge
    });
  }
  // Where the card matches the background (a dark card on a dark mat), one side of the outline can land inside
  // the card. Rebuild that side from the other three and the card's known 63 x 88 mm shape.
  function repairQuad(full, q) {
    var st = sideStrengths(full, q), score = st.map(function (x) { return x.low; });
    var worst = 0; for (var i = 1; i < 4; i++) if (score[i] < score[worst]) worst = i;
    var others = score.filter(function (v, i) { return i !== worst; }).sort(function (a, b) { return a - b; });
    var top = dist(q[0], q[1]), bottom = dist(q[3], q[2]), left = dist(q[0], q[3]), right = dist(q[1], q[2]);
    var skew = Math.max(Math.abs(top - bottom) / Math.max(top, bottom), Math.abs(left - right) / Math.max(left, right));
    var w = (top + bottom) / 2, h = (left + right) / 2, std = CARD_W_MM / CARD_H_MM;
    var aspectErr = Math.abs(Math.min(w, h) / Math.max(w, h) - std) / std;
    // only when that side has almost no edge along part of it (card and background the same colour there)
    if (!(score[worst] < Math.max(12, others[1] * 0.15) && (skew > 0.035 || aspectErr > 0.03))) return null;
    var tbShort = (top + bottom) < (left + right), R = 1 / std;
    function along(from, to, len) { var L = dist(from, to) || 1; return [from[0] + (to[0] - from[0]) / L * len, from[1] + (to[1] - from[1]) / L * len]; }
    var n = q.map(function (p) { return p.slice(); });
    // a0-a1 is the good opposite side; run along the two neighbouring sides (towards b0, b1) until the shape is 63 x 88,
    // allowing for perspective (the far side looks narrower or wider than the near one)
    function rebuild(i0, i1, j0, j1) {
      var a0 = q[i0], a1 = q[i1], base = dist(a0, a1), cur = Math.max(dist(a0, q[j0]), dist(a1, q[j1]));
      // portrait or landscape: the lost side lies further out than what was found, so take the shorter shape that still covers it
      var opts2 = [R, 1 / R].sort(function (x, y) { return x - y; });
      var ratio = base * opts2[0] >= cur * 0.97 ? opts2[0] : opts2[1], L = base * ratio;
      for (var it = 0; it < 6; it++) { var w2 = dist(along(a0, q[j0], L), along(a1, q[j1], L)); L = ratio * (base + w2) / 2; }
      n[j0] = along(a0, q[j0], L); n[j1] = along(a1, q[j1], L);
    }
    if (worst === 2) rebuild(0, 1, 3, 2);
    else if (worst === 0) rebuild(3, 2, 0, 1);
    else if (worst === 1) rebuild(0, 3, 1, 2);
    else rebuild(1, 2, 0, 3);
    var inImg = n.every(function (p) { return p[0] >= 0 && p[1] >= 0 && p[0] < full.width && p[1] < full.height; });
    if (root.__dbgRepair) root.__dbgRepair = { st: st, st2: sideStrengths(full, n), worst: worst, skew: skew, aspectErr: aspectErr };
    return inImg ? { quad: n, side: ['top', 'right', 'bottom', 'left'][worst] } : null;
  }
  // When the card's outline can't be found, assume it sits in the camera outline (or the middle of the photo).
  function guessQuad(full) {
    var w = full.width, h = full.height, gh = Math.min(h * 0.8, w * 0.88 * CARD_H_MM / CARD_W_MM), gw = gh * CARD_W_MM / CARD_H_MM;
    var x = (w - gw) / 2, y = (h - gh) / 2;
    return [[x, y], [x + gw, y], [x + gw, y + gh], [x, y + gh]];
  }

  // ---------- straighten ----------
  function straighten(full, found) {
    var q = found.quad;
    var cardW = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2, cardH = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
    var landscape = cardW > cardH;
    // process at no more than 1200 px across the short side
    var shortPx = Math.min(cardW, cardH), f = Math.min(1, 1200 / shortPx);
    var W = Math.round(cardW * f), H = Math.round(cardH * f), m = Math.round(Math.min(W, H) * 0.04);
    var out = warp(full, q, W, H, m);
    var r = { img: out, W: W, H: H, m: m, landscape: landscape };
    if (landscape) { // analyse portrait-up
      r.img = rotate90(out); r.W = H; r.H = W;
    }
    r.pxPerMm = r.W / CARD_W_MM;
    r.bg = found.bg; r.threshold = found.threshold;
    // card mask in straightened space
    var d = r.img.data, n = r.img.width * r.img.height, mk = new Uint8Array(n);
    for (var i = 0; i < n; i++) {
      if (!d[i * 4 + 3]) { mk[i] = 0; continue; }
      var dr = d[i * 4] - r.bg[0], dg = d[i * 4 + 1] - r.bg[1], db = d[i * 4 + 2] - r.bg[2];
      mk[i] = Math.sqrt(dr * dr + dg * dg + db * db) > r.threshold ? 1 : 0;
    }
    // background is only what connects to the outside, so dark print inside the card never counts as missing card
    var IW = r.img.width, IH = r.img.height, outside = new Uint8Array(n), q = new Int32Array(n), head = 0, tail = 0;
    function push(p) { if (!mk[p] && !outside[p]) { outside[p] = 1; q[tail++] = p; } }
    for (var x = 0; x < IW; x++) { push(x); push((IH - 1) * IW + x); }
    for (var y = 0; y < IH; y++) { push(y * IW); push(y * IW + IW - 1); }
    while (head < tail) {
      var p = q[head++], px = p % IW, py = (p - px) / IW;
      if (px > 0) push(p - 1); if (px < IW - 1) push(p + 1); if (py > 0) push(p - IW); if (py < IH - 1) push(p + IW);
    }
    for (i = 0; i < n; i++) mk[i] = outside[i] ? 0 : 1;
    r.mask = mk;
    return r;
  }

  // ---------- centring ----------
  function colorAt(im, x, y) { var k = (y * im.width + x) * 4; return [im.data[k], im.data[k + 1], im.data[k + 2]]; }
  function cdist(a, b) { return Math.sqrt((a[0] - b[0]) * (a[0] - b[0]) + (a[1] - b[1]) * (a[1] - b[1]) + (a[2] - b[2]) * (a[2] - b[2])); }
  function lineMean(im, side, depth, from, to) { // mean colour of a line `depth` px in from `side`, over the span from..to (fractions)
    var W = im.width, H = im.height, r = 0, g = 0, b = 0, n = 0, t, x, y, a, z;
    if (side === 'left' || side === 'right') {
      a = Math.round(H * from); z = Math.round(H * to); x = side === 'left' ? depth : W - 1 - depth;
      for (t = a; t < z; t++) { var c = colorAt(im, x, t); r += c[0]; g += c[1]; b += c[2]; n++; }
    } else {
      a = Math.round(W * from); z = Math.round(W * to); y = side === 'top' ? depth : H - 1 - depth;
      for (t = a; t < z; t++) { var c2 = colorAt(im, t, y); r += c2[0]; g += c2[1]; b += c2[2]; n++; }
    }
    return [r / n, g / n, b / n];
  }
  function lineStd(im, side, depth) { // colour spread along a line (20%..80% of the side)
    var W = im.width, H = im.height, vals = [], t, a, z;
    if (side === 'left' || side === 'right') { a = Math.round(H * 0.2); z = Math.round(H * 0.8); for (t = a; t < z; t += 2) vals.push(colorAt(im, side === 'left' ? depth : W - 1 - depth, t)); }
    else { a = Math.round(W * 0.2); z = Math.round(W * 0.8); for (t = a; t < z; t += 2) vals.push(colorAt(im, t, side === 'top' ? depth : H - 1 - depth)); }
    var m = [0, 0, 0]; vals.forEach(function (c) { m[0] += c[0]; m[1] += c[1]; m[2] += c[2]; });
    m = m.map(function (v) { return v / vals.length; });
    var sd = 0; vals.forEach(function (c) { var d = cdist(c, m); sd += d * d; });
    return Math.sqrt(sd / vals.length);
  }
  function measureCentring(rect) {
    var card = rectCardRegion(rect), W = card.width, H = card.height;
    var res = {}, borderless = 0, borderColors = {};
    ['left', 'right', 'top', 'bottom'].forEach(function (side) {
      var len = side === 'left' || side === 'right' ? W : H; // depth runs across the short or long dimension
      var maxDepth = Math.round(len * 0.25), s0 = Math.max(2, Math.round(W * 0.015)), s1 = Math.max(s0 + 2, Math.round(W * 0.03));
      var prof = []; for (var dpt = 0; dpt < maxDepth; dpt++) prof.push(lineMean(card, side, dpt, 0.2, 0.8));
      var ref = [0, 0, 0], k; for (k = s0; k < s1; k++) { ref[0] += prof[k][0]; ref[1] += prof[k][1]; ref[2] += prof[k][2]; }
      ref = ref.map(function (v) { return v / (s1 - s0); });
      // a real border is a band of steady colour
      var spread = 0; for (k = s0; k < s1; k++) spread = Math.max(spread, cdist(prof[k], ref));
      var found = -1;
      for (k = s1; k < maxDepth - 3; k++) {
        if (cdist(prof[k], ref) > 38 && cdist(prof[k + 1], ref) > 38 && cdist(prof[k + 2], ref) > 38) { found = k; break; }
      }
      if (spread > 30 || found < 0) borderless++;
      res[side] = found < 0 ? null : found;
      borderColors[side] = ref;
    });
    var out = { borderless: borderless >= 1, px: res, borderColors: borderColors };
    // a printed border is 1 to 8 mm wide, the same colour all round, and even along its length
    var sidesK = ['left', 'right', 'top', 'bottom'];
    if (!out.borderless) {
      var okWidth = sidesK.every(function (k) { var mm = res[k] / rect.pxPerMm; return mm >= 1 && mm <= 8; });
      var okColour = sidesK.every(function (k) { return cdist(borderColors[k], borderColors.left) < 45; });
      var okEven = sidesK.every(function (k) { return lineStd(card, k, Math.max(2, Math.round(res[k] * 0.6))) < 22; });
      if (!(okWidth && okColour && okEven)) out.borderless = true;
    }
    if (!out.borderless && res.left != null && res.right != null && res.top != null && res.bottom != null) {
      out.lr = Math.max(res.left, res.right) / (res.left + res.right);
      out.tb = Math.max(res.top, res.bottom) / (res.top + res.bottom);
      out.worst = Math.max(out.lr, out.tb);
      out.mm = { left: res.left / rect.pxPerMm, right: res.right / rect.pxPerMm, top: res.top / rect.pxPerMm, bottom: res.bottom / rect.pxPerMm };
    } else out.borderless = true;
    return out;
  }
  function centringScore(worst, side) {
    var steps = side === 'back'
      ? [[0.75, 10], [0.90, 9], [0.95, 5], [1.01, 3]]
      : [[0.55, 10], [0.60, 9], [0.65, 8], [0.70, 7], [0.75, 6], [0.80, 5], [0.85, 4], [0.90, 3], [1.01, 2]];
    for (var i = 0; i < steps.length; i++) if (worst <= steps[i][0] + 1e-9) return steps[i][1];
    return 1;
  }

  // ---------- corners and edges ----------
  function isWhitish(r, g, b) { return luma(r, g, b) > 200 && sat(r, g, b) < 0.18; }
  // pixel accessor in a corner's own frame: (u, v) measured inward from the virtual corner
  function cornerAccess(rect, which) {
    var IW = rect.img.width, m = rect.m, W = rect.W, H = rect.H;
    return function (u, v) {
      var x = which === 'tl' || which === 'bl' ? m + u : m + W - 1 - u;
      var y = which === 'tl' || which === 'tr' ? m + v : m + H - 1 - v;
      return y * IW + x;
    };
  }
  function damageScore(mm2, scale) { // area of damage in mm² -> 1..10
    var t = [0.05, 0.15, 0.3, 0.6, 1.0, 1.6, 2.5, 4, 6].map(function (v) { return v * scale; });
    for (var i = 0; i < t.length; i++) if (mm2 < t[i]) return 10 - i;
    return 1;
  }
  function inspectCorners(rect, centring, offs) {
    var W = rect.W, s = Math.round(W * 0.1), band = Math.max(1, Math.round(W * 0.004)), ppm2 = rect.pxPerMm * rect.pxPerMm;
    var names = { tl: 'Top left', tr: 'Top right', bl: 'Bottom left', br: 'Bottom right' };
    var keys = ['tl', 'tr', 'bl', 'br'];
    function idealCard(u, v, r) { // inside the card for a rounded corner of radius r?
      if (u < r && v < r) { var dx = r - u - 0.5, dy = r - v - 0.5; return dx * dx + dy * dy <= r * r; }
      return true;
    }
    function nearBoundary(u, v, r) {
      if (u < r && v < r) { var dx = r - u - 0.5, dy = r - v - 0.5; return Math.abs(Math.sqrt(dx * dx + dy * dy) - r) <= band; }
      return u < band || v < band;
    }
    function shifted(k) { // follow where the edges actually are near this corner
      var base = cornerAccess(rect, k), o = (offs && offs[k]) || [0, 0], dx = Math.round(o[0]), dy = Math.round(o[1]);
      return function (u, v) { return base(u + dx, v + dy); };
    }
    function mismatch(acc, r) {
      var missing = 0, extra = 0;
      for (var v = 0; v < s; v++) for (var u = 0; u < s; u++) {
        if (nearBoundary(u, v, r)) continue;
        var ideal = idealCard(u, v, r), actual = rect.mask[acc(u, v)] === 1;
        if (ideal && !actual) missing++; else if (!ideal && actual) extra++;
      }
      return { missing: missing, extra: extra };
    }
    // the card's own corner rounding: best fit per corner, median across corners
    var radii = [], step = Math.max(1, Math.round(W * 0.005));
    keys.forEach(function (k) {
      var acc = shifted(k), best = 0, bestErr = 1e9;
      for (var r = 0; r <= Math.round(W * 0.08); r += step) {
        var mm = mismatch(acc, r), e = mm.missing + mm.extra;
        if (e < bestErr) { bestErr = e; best = r; }
      }
      radii.push(best);
    });
    var R = median(radii);
    var borderWhite = borderIsWhite(centring);
    return keys.map(function (k) {
      var acc = shifted(k), mm = mismatch(acc, R);
      var whiten = 0, depth = Math.max(2, Math.round(W * 0.02)), cells = [];
      var ref = Math.round(W * 0.05), rpx = acc(ref, ref) * 4, dd = rect.img.data, lv = 0, ln = 0;
      for (var rv = Math.round(W * 0.03); rv < ref; rv += 2) { // print just inside the corner along both edges
        [acc(rv, Math.round(W * 0.035)), acc(Math.round(W * 0.035), rv)].forEach(function (pp) {
          ln++; if (luma(dd[pp * 4], dd[pp * 4 + 1], dd[pp * 4 + 2]) > 170 && sat(dd[pp * 4], dd[pp * 4 + 1], dd[pp * 4 + 2]) < 0.25) lv++;
        });
      }
      var lightCorner = ln && lv / ln > 0.3;
      for (var v = 0; v < s; v++) for (var u = 0; u < s; u++) {
        var p = acc(u, v), ideal = idealCard(u, v, R), actual = rect.mask[p] === 1;
        if (!nearBoundary(u, v, R) && ideal !== actual) cells.push([u, v, ideal ? 'missing' : 'extra']);
        var edgeDist = (u < R && v < R) ? R - Math.sqrt((R - u - 0.5) * (R - u - 0.5) + (R - v - 0.5) * (R - v - 0.5)) : Math.min(u, v);
        if (!borderWhite && !lightCorner && actual && ideal && edgeDist < depth) {
          var d = rect.img.data;
          if (isWhitish(d[p * 4], d[p * 4 + 1], d[p * 4 + 2])) { whiten++; cells.push([u, v, 'white']); }
        }
      }
      var shapeMm2 = (mm.missing + mm.extra) / ppm2, whiteMm2 = whiten / ppm2;
      var score = Math.min(damageScore(shapeMm2, 1), damageScore(whiteMm2, 1.5));
      // background colour reaching more than 3 mm in from both edges is dark print, not a damaged corner
      var deepPx = Math.round(rect.pxPerMm * 3), deepMiss = 0, deepN = 0;
      for (v = 0; v < s; v++) for (u = 0; u < s; u++) {
        if (u < deepPx || v < deepPx) continue;
        deepN++; if (rect.mask[acc(u, v)] !== 1) deepMiss++;
      }
      var artTouches = deepN && deepMiss / deepN > 0.01;
      return { key: k, artTouches: artTouches, name: names[k], score: score, shapeMm2: shapeMm2, whiteMm2: whiteMm2, size: s, cells: cells, radiusMm: R / rect.pxPerMm };
    });
  }
  function borderIsWhite(centring) {
    var cs = centring.borderColors || {}, white = 0, n = 0;
    Object.keys(cs).forEach(function (k) { n++; if (isWhitish(cs[k][0], cs[k][1], cs[k][2])) white++; });
    return n && white >= n / 2;
  }
  // straight line through edge depths, ignoring chips: least squares on the values nearest a running median, trimmed twice
  function baseline(v, t0) {
    var n = v.length, idx = [], i;
    for (i = 0; i < n; i++) idx.push(i);
    var A = 0, B = median(v);
    for (var it = 0; it < 3; it++) {
      var res = idx.map(function (j) { return Math.abs(v[j] - (A * j + B)); }), cut = Math.max(1, median(res) * 2.5);
      var sx = 0, sy = 0, sxx = 0, sxy = 0, c = 0;
      for (i = 0; i < n; i++) if (res[i] <= cut) { sx += i; sy += v[i]; sxx += i * i; sxy += i * v[i]; c++; }
      if (c < 10) break;
      var den = c * sxx - sx * sx; if (!den) break;
      A = (c * sxy - sx * sy) / den; B = (sy - A * sx) / c;
    }
    return { at: function (t) { return A * (t - t0) + B; } };
  }
  function baselineXY(ts, v, t0) { // like baseline() but for samples at positions ts (offsets from t0)
    var A = 0, B = median(v), n = v.length, i;
    for (var it = 0; it < 3; it++) {
      var res = v.map(function (y, j) { return Math.abs(y - (A * ts[j] + B)); }), cut = Math.max(1, median(res) * 2.5);
      var sx = 0, sy = 0, sxx = 0, sxy = 0, c = 0;
      for (i = 0; i < n; i++) if (res[i] <= cut) { sx += ts[i]; sy += v[i]; sxx += ts[i] * ts[i]; sxy += ts[i] * v[i]; c++; }
      if (c < 10) break;
      var den = c * sxx - sx * sx; if (!den) break;
      A = (c * sxy - sx * sy) / den; B = (sy - A * sx) / c;
    }
    return { at: function (t) { return A * (t - t0) + B; } };
  }
  function inspectEdges(rect, centring) {
    var W = rect.W, H = rect.H, m = rect.m, IW = rect.img.width, ppm2 = rect.pxPerMm * rect.pxPerMm;
    var band = Math.max(1, Math.round(W * 0.004)), strip = Math.max(2, Math.round(W * 0.012));
    var borderWhite = borderIsWhite(centring), d = rect.img.data;
    var sides = { top: 'Top', bottom: 'Bottom', left: 'Left', right: 'Right' };
    return Object.keys(sides).map(function (side) {
      var len = side === 'top' || side === 'bottom' ? W : H, a = Math.round(len * 0.1), z = Math.round(len * 0.9);
      var chipArea = 0, whiten = 0, marks = [], depths = [], kmax = Math.round(W * 0.05);
      for (var t = a; t < z; t++) {
        var depth = kmax;
        for (var k = -Math.round(m / 2); k < kmax; k++) {
          var x, y;
          if (side === 'left') { x = m + k; y = m + t; } else if (side === 'right') { x = m + W - 1 - k; y = m + t; }
          else if (side === 'top') { x = m + t; y = m + k; } else { x = m + t; y = m + H - 1 - k; }
          if (rect.mask[y * IW + x]) { depth = k; break; }
        }
        depths.push(depth);
      }
      // Background-coloured area reaching 3 mm or more into the card isn't a chip: it's dark print running into a
      // dark background. Those stretches (and a little either side) can't be checked.
      var deep = Math.round(rect.pxPerMm * 3), grow = Math.round(len * 0.015), unknown = new Uint8Array(depths.length), nUnknown = 0;
      depths.forEach(function (dv, i) { if (dv >= Math.min(kmax, deep)) for (var j = Math.max(0, i - grow); j <= Math.min(depths.length - 1, i + grow); j++) unknown[j] = 1; });
      for (var ui = 0; ui < unknown.length; ui++) nUnknown += unknown[ui];
      var known = [], knownT = [];
      depths.forEach(function (dv, i) { if (!unknown[i]) { known.push(dv); knownT.push(i); } });
      // the card's real edge as a straight line (the outline can be a pixel or two off, or slightly angled);
      // chips are what dips in from that line
      var base = known.length >= 20 ? baselineXY(knownT, known, a) : { at: function () { return 0; } }, lim = Math.round(m / 2);
      for (t = a; t < z; t++) {
        depth = depths[t - a];
        if (unknown[t - a]) continue;
        var rel = depth - Math.max(-2, Math.min(lim, base.at(t)));
        if (rel > band) { chipArea += rel - band; marks.push([t, depth, 'chip']); }
        var refD = Math.round(W * 0.04), rx, ry;
        if (side === 'left') { rx = m + refD; ry = m + t; } else if (side === 'right') { rx = m + W - 1 - refD; ry = m + t; }
        else if (side === 'top') { rx = m + t; ry = m + refD; } else { rx = m + t; ry = m + H - 1 - refD; }
        var rp = (ry * IW + rx) * 4, lightPrint = luma(d[rp], d[rp + 1], d[rp + 2]) > 170 && sat(d[rp], d[rp + 1], d[rp + 2]) < 0.25;
        if (!borderWhite && !lightPrint) {
          for (var s2 = Math.max(0, depth); s2 < strip; s2++) {
            var xx, yy;
            if (side === 'left') { xx = m + s2; yy = m + t; } else if (side === 'right') { xx = m + W - 1 - s2; yy = m + t; }
            else if (side === 'top') { xx = m + t; yy = m + s2; } else { xx = m + t; yy = m + H - 1 - s2; }
            var p = (yy * IW + xx) * 4;
            if (isWhitish(d[p], d[p + 1], d[p + 2])) { whiten++; marks.push([t, s2, 'white']); }
          }
        }
      }
      var chipMm2 = chipArea / ppm2, whiteMm2 = whiten / ppm2;
      var score = Math.min(damageScore(chipMm2, 2), damageScore(whiteMm2, 3));
      return { side: side, name: sides[side], score: score, chipMm2: chipMm2, whiteMm2: whiteMm2, marks: marks.slice(0, 4000), length: len,
        unknownFrac: nUnknown / Math.max(1, depths.length),
        offset0: Math.max(-2, Math.min(lim, base.at(0))), offset1: Math.max(-2, Math.min(lim, base.at(len - 1))) };
    });
  }

  // Surface from a "shine" photo: the card tilted toward a light so its surface reflects.
  // In the reflection the print disappears, and scratches, dents, creases and print lines show as marks.
  function surfaceGray(rect, SW) {
    var card = rectCardRegion(rect), inset = Math.round(card.width * 0.03);
    var inner = crop(card, inset, inset, card.width - 2 * inset, card.height - 2 * inset);
    var SH = Math.round(SW * 88 / 63); // both photos on the same grid
    return { g: grayOf(resize(inner, SW, SH)), SW: SW, SH: SH, inset: inset / card.width };
  }
  function inspectShine(rect, frontRect) {
    var S = surfaceGray(rect, 630), SW = S.SW, SH = S.SH, g = S.g, n = SW * SH, i;
    var F = frontRect ? surfaceGray(frontRect, 630).g : null;
    var local = boxBlur(boxBlur(g, SW, SH, 6), SW, SH, 6);
    var fLocal = F ? boxBlur(boxBlur(F, SW, SH, 6), SW, SH, 6) : null;
    // print contrast in the straight photo, so leftover print in the reflection isn't mistaken for damage
    var fDetail = null;
    if (F) {
      var fb = boxBlur(boxBlur(F, SW, SH, 2), SW, SH, 2), fh = new Float32Array(n);
      for (i = 0; i < n; i++) fh[i] = Math.abs(F[i] - fb[i]);
      fDetail = new Float32Array(n);
      for (var yy = 0; yy < SH; yy++) for (var xx = 0; xx < SW; xx++) {
        var mx = 0;
        for (var dy2 = -2; dy2 <= 2; dy2++) for (var dx2 = -2; dx2 <= 2; dx2++) {
          var x2 = xx + dx2, y2 = yy + dy2;
          if (x2 >= 0 && y2 >= 0 && x2 < SW && y2 < SH && fh[y2 * SW + x2] > mx) mx = fh[y2 * SW + x2];
        }
        fDetail[yy * SW + xx] = mx;
      }
    }
    var shine = new Uint8Array(n), covered = 0;
    for (i = 0; i < n; i++) {
      var lit = local[i] > 215 && (!fLocal || local[i] > 240 || local[i] - fLocal[i] > 20);
      if (lit) { shine[i] = 1; covered++; }
    }
    // stay a few pixels inside the shiny area, away from its edges
    var shineIn = new Uint8Array(n), er = 4;
    for (var y = er; y < SH - er; y++) for (var x = er; x < SW - er; x++) {
      var p = y * SW + x;
      if (shine[p] && shine[p - er] && shine[p + er] && shine[p - er * SW] && shine[p + er * SW]) shineIn[p] = 1;
    }
    var defect = new Uint8Array(n);
    var gb = boxBlur(boxBlur(g, SW, SH, 2), SW, SH, 2);
    for (i = 0; i < n; i++) {
      var hp = Math.abs(g[i] - gb[i]);
      if (shineIn[i] && hp > 18 && (!fDetail || hp > 0.5 * fDetail[i] + 18)) defect[i] = 1;
    }
    var comps = components(defect, SW, SH), specks = 0, lines = 0, marks = [];
    comps.forEach(function (c) {
      if (c.area < 3) return;
      var len = Math.hypot(c.x1 - c.x0 + 1, c.y1 - c.y0 + 1);
      var box = { x0: c.x0 / SW, y0: c.y0 / SH, x1: (c.x1 + 1) / SW, y1: (c.y1 + 1) / SH };
      if (len > SW * 0.04 && c.area / len < 3.5) { lines++; box.type = 'line'; marks.push(box); }
      else { specks++; box.type = 'speck'; marks.push(box); }
    });
    var coverage = covered / n;
    var weight = (specks + lines * 4) / Math.max(0.3, coverage), t = [1, 3, 6, 10, 16, 24, 35, 50, 70], score = 10;
    for (i = 0; i < t.length; i++) if (weight >= t[i]) score = 9 - i;
    return { score: Math.max(1, score), specks: specks, lines: lines, coverage: coverage, marks: marks.slice(0, 300), inset: S.inset, compared: !!F };
  }
  function components(mask, W, H) {
    var n = W * H, lab = new Int32Array(n), q = new Int32Array(n), cur = 0, out = [];
    for (var i = 0; i < n; i++) {
      if (!mask[i] || lab[i]) continue;
      cur++; var head = 0, tail = 0, area = 0, x0 = 1e9, y0 = 1e9, x1 = -1, y1 = -1;
      q[tail++] = i; lab[i] = cur;
      while (head < tail) {
        var p = q[head++], x = p % W, y = (p - x) / W; area++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (var dy = -1; dy <= 1; dy++) for (var dx = -1; dx <= 1; dx++) {
          var nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          var np = ny * W + nx;
          if (mask[np] && !lab[np]) { lab[np] = cur; q[tail++] = np; }
        }
      }
      out.push({ area: area, x0: x0, y0: y0, x1: x1, y1: y1 });
    }
    return out;
  }

  // ---------- fingerprint (must match tools/import_catalog.py and the catalogue) ----------
  var LET = 'abcdefghijklmnop';
  function areaGrid(d, w, h, gx, gy, inset) {
    var x0 = w * inset, x1 = w * (1 - inset), y0 = h * inset, y1 = h * (1 - inset), out = [];
    for (var j = 0; j < gy; j++) for (var i = 0; i < gx; i++) {
      var xa = Math.floor(x0 + (x1 - x0) * i / gx), xb = Math.max(xa + 1, Math.floor(x0 + (x1 - x0) * (i + 1) / gx));
      var ya = Math.floor(y0 + (y1 - y0) * j / gy), yb = Math.max(ya + 1, Math.floor(y0 + (y1 - y0) * (j + 1) / gy));
      var r = 0, g = 0, b = 0, n = 0;
      for (var y = ya; y < yb; y++) for (var x = xa; x < xb; x++) { var k = (y * w + x) * 4; r += d[k]; g += d[k + 1]; b += d[k + 2]; n++; }
      out.push([r / n, g / n, b / n]);
    }
    return out;
  }
  function signature(im) {
    var d = im.data, w = im.width, h = im.height;
    var g = areaGrid(d, w, h, 17, 16, 0.04).map(function (c) { return 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]; });
    var s = '';
    for (var j = 0; j < 16; j++) for (var i = 0; i < 16; i += 4) {
      var v = 0; for (var b = 0; b < 4; b++) v = (v << 1) | (g[j * 17 + i + b] > g[j * 17 + i + b + 1] ? 1 : 0);
      s += LET[v];
    }
    areaGrid(d, w, h, 3, 4, 0.04).forEach(function (p) { p.forEach(function (v) { s += LET[Math.min(15, Math.floor(v / 16))]; }); });
    return s;
  }
  var POP = []; for (var pi = 0; pi < 16; pi++) POP[pi] = (pi & 1) + ((pi >> 1) & 1) + ((pi >> 2) & 1) + ((pi >> 3) & 1);
  function sigDistance(a, b) {
    if (!a || !b || a.length !== b.length) return 1;
    var ham = 0, col = 0, i;
    for (i = 0; i < 64; i++) ham += POP[(a.charCodeAt(i) - 97) ^ (b.charCodeAt(i) - 97)];
    for (i = 64; i < a.length; i++) col += Math.abs(a.charCodeAt(i) - b.charCodeAt(i));
    return 0.65 * ham / 256 + 0.35 * col / (15 * (a.length - 64));
  }
  function scanSignatures(rect) {
    var card = rectCardRegion(rect);
    var small = resize(card, 90, Math.round(90 * card.height / card.width));
    var out = [small], cur = small;
    for (var i = 0; i < 3; i++) { cur = rotate90(cur); out.push(cur); }
    return out.map(signature);
  }
  function identify(sigs, cards, limit) {
    var scored = [];
    for (var i = 0; i < cards.length; i++) {
      var c = cards[i]; if (!c.sig) continue;
      var best = 1;
      for (var j = 0; j < sigs.length; j++) { var dd = sigDistance(sigs[j], c.sig); if (dd < best) best = dd; }
      scored.push([best, c]);
    }
    scored.sort(function (a, b) { return a[0] - b[0]; });
    return scored.slice(0, limit || 6).map(function (s) { return { card: s[1], distance: s[0] }; });
  }

  // Wear is found where background shows inside the card's outline. Where the card's own colour near a corner or
  // edge is the same as the background (a dark card on a dark mat), wear can't be told apart, so it isn't counted.
  function markUnmeasured(rect, corners, edges, forced) {
    var W = rect.W, H = rect.H, m = rect.m, IW = rect.img.width, d = rect.img.data, bg = rect.bg;
    var lim = Math.max(35, (rect.threshold > 0 ? rect.threshold : 0) * 1.3);
    var a = Math.round(W * 0.03), b = Math.round(W * 0.07);
    function contrast(x0, y0, x1, y1) {
      var v = [];
      for (var y = y0; y < y1; y += 2) for (var x = x0; x < x1; x += 2) {
        var k = ((m + y) * IW + m + x) * 4; v.push(cdist([d[k], d[k + 1], d[k + 2]], bg));
      }
      v.sort(function (p, q) { return p - q; });
      return v.length ? v[Math.floor(v.length * 0.3)] : 0; // most of the area must stand out from the background
    }
    function clear(o) { o.unmeasured = true; o.score = 10; o.shapeMm2 = 0; o.chipMm2 = 0; o.whiteMm2 = 0; if (o.cells) o.cells = []; if (o.marks) o.marks = []; }
    corners.forEach(function (c) {
      var x0 = c.key === 'tl' || c.key === 'bl' ? a : W - b, y0 = c.key === 'tl' || c.key === 'tr' ? a : H - b;
      c.contrast = contrast(x0, y0, x0 + (b - a), y0 + (b - a));
      if (forced || c.contrast < lim || c.artTouches) clear(c);
    });
    edges.forEach(function (e) {
      var c;
      if (e.side === 'top') c = contrast(Math.round(W * 0.1), a, Math.round(W * 0.9), b);
      else if (e.side === 'bottom') c = contrast(Math.round(W * 0.1), H - b, Math.round(W * 0.9), H - a);
      else if (e.side === 'left') c = contrast(a, Math.round(H * 0.1), b, Math.round(H * 0.9));
      else c = contrast(W - b, Math.round(H * 0.1), W - a, Math.round(H * 0.9));
      e.contrast = c;
      if (forced || c < lim || e.unknownFrac > 0.5) clear(e);
    });
  }

  // ---------- grade ----------
  function overall(sub) {
    var vals = Object.keys(sub).map(function (k) { return sub[k]; }).filter(function (v) { return v != null; });
    var avg = vals.reduce(function (a, b) { return a + b; }, 0) / vals.length, low = Math.min.apply(null, vals);
    return Math.round(Math.min(avg, low + 1) * 2) / 2;
  }
  function toCondition(g) { return g >= 9 ? 'M' : g >= 7 ? 'LD' : g >= 5 ? 'F' : g >= 3 ? 'U' : 'HD'; }

  // Full analysis of one photo.
  // opts.quad: where the card should be (the camera outline), used if the card's own outline isn't found.
  function analyse(full, side, frontResult, opts) {
    opts = opts || {};
    var found = findCard(full);
    if (found.quad && side !== 'shine') {
      var fix = repairQuad(full, found.quad);
      if (fix && plausible(fix.quad, false)) { found.originalQuad = found.quad; found.quad = fix.quad; found.repaired = fix.side; }
    }
    if (found.quad && !plausible(found.quad, side === 'shine')) { found.rejectedQuad = found.quad; found.quad = null; }
    if (!found.quad) {
      var gq = opts.quad && opts.quad.length === 4 ? opts.quad : guessQuad(full);
      // pull in slightly so a rough outline sits on the card, not the table (the background mustn't read as wear)
      var cx = (gq[0][0] + gq[1][0] + gq[2][0] + gq[3][0]) / 4, cy = (gq[0][1] + gq[1][1] + gq[2][1] + gq[3][1]) / 4;
      found.quad = gq.map(function (p) {
        var x = cx + (p[0] - cx) * 0.96, y = cy + (p[1] - cy) * 0.96;
        return [Math.max(0, Math.min(full.width - 1, x)), Math.max(0, Math.min(full.height - 1, y))];
      });
      found.forced = true; found.edgeRisePx = null;
      found.threshold = -1; // the card can't be told from the background, so treat the whole outline as card
    }
    var rect = straighten(full, found);
    var shine = side === 'shine';
    var quality = checkQuality(full, found, rect, shine);
    var out = { side: side || 'front', found: found, rect: rect, quality: quality };
    if (shine) {
      out.surface = inspectShine(rect, frontResult && frontResult.rect);
      var cov = out.surface.coverage;
      quality.checks.push(cov < 0.15 ? { id: 'shine', label: 'Light across the card', status: 'fail',
          detail: 'Only ' + Math.round(cov * 100) + '% of the card is shining, so most of the surface was judged without the reflection. Tilt the card toward a lamp or window until most of it reflects the light.' }
        : cov < 0.4 ? { id: 'shine', label: 'Light across the card', status: 'warn',
          detail: Math.round(cov * 100) + '% of the card is shining. More of it in the reflection gives a surer surface check.' }
        : { id: 'shine', label: 'Light across the card', status: 'pass', detail: Math.round(cov * 100) + '% of the surface checked in the reflection.' });
      finish(quality);
      out.sub = { surface: out.surface.score };
      return out;
    }
    out.centring = measureCentring(rect);
    out.centring.score = out.centring.borderless ? null : centringScore(out.centring.worst, side);
    out.edges = inspectEdges(rect, out.centring);
    var E = {}; out.edges.forEach(function (e) { E[e.side] = e; });
    out.corners = inspectCorners(rect, out.centring, {
      tl: [E.left.offset0, E.top.offset0], tr: [E.right.offset0, E.top.offset1],
      bl: [E.left.offset1, E.bottom.offset0], br: [E.right.offset1, E.bottom.offset1]
    });
    markUnmeasured(rect, out.corners, out.edges, found.forced);
    out.sigs = scanSignatures(rect);
    if (found.repaired) {
      quality.checks.push({ id: 'outline', label: 'Card edges', status: 'warn',
        detail: 'The ' + found.repaired + ' edge of the card blended into the background, so its position was worked out from the card\'s shape.' });
      finish(quality);
    }
    var un = out.corners.filter(function (c) { return c.unmeasured; }).map(function (c) { return c.name.toLowerCase() + ' corner'; })
      .concat(out.edges.filter(function (e) { return e.unmeasured; }).map(function (e) { return e.name.toLowerCase() + ' edge'; }));
    if (un.length && !found.forced) {
      quality.checks.push({ id: 'contrast', label: 'Card stands out from the background', status: un.length > 3 ? 'fail' : 'warn', count: un.length,
        detail: 'The ' + un.join(', ') + (un.length > 1 ? ' are' : ' is') + ' the same colour as the background, so wear there couldn\'t be checked. Use a background that contrasts with the card: white for dark cards, black for light ones.' });
      finish(quality);
    }
    out.sub = {
      centring: out.centring.score,
      corners: Math.min.apply(null, out.corners.map(function (c) { return c.score; })),
      edges: Math.min.apply(null, out.edges.map(function (e) { return e.score; }))
    };
    return out;
  }
  function combine(front, back, shine) {
    var sub = {};
    ['centring', 'corners', 'edges', 'surface'].forEach(function (k) {
      var vals = [front, back, shine].filter(function (r) { return r && r.sub && r.sub[k] != null; }).map(function (r) { return r.sub[k]; });
      sub[k] = vals.length ? Math.min.apply(null, vals) : null;
    });
    var g = overall(sub);
    return { sub: sub, grade: g, condition: toCondition(g) };
  }

  root.Vision = {
    analyse: analyse, combine: combine, identify: identify, signature: signature, sigDistance: sigDistance,
    resize: resize, rectCardRegion: rectCardRegion, centringScore: centringScore, overall: overall, toCondition: toCondition,
    _internal: { findCard: findCard, straighten: straighten, warp: warp }
  };
})(typeof window !== 'undefined' ? window : this);
