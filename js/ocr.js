/* Reads the player's name printed on the card, to identify cards that have no picture on the website
 * (so no fingerprint) or whose fingerprint match is weak. Uses Tesseract (open-source text reading),
 * stored with the app in lib/tesseract and loaded only when needed. Runs on the device. */
(function (root) {
  'use strict';
  var BASE = 'lib/tesseract/', workerP = null;

  function abs(p) { return new URL(p, location.href).href; }
  function loadScript(src) {
    return new Promise(function (ok, fail) {
      if (root.Tesseract) return ok();
      var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = function () { fail(new Error('Text reader could not load')); };
      document.head.appendChild(s);
    });
  }
  var NAME_P = { tessedit_pageseg_mode: '6', tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz\'- ' },
    BACK_P = { tessedit_pageseg_mode: '11', tessedit_char_whitelist: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789#\'- ' };
  var queue = Promise.resolve();
  function serial(fn) { var p = queue.then(fn, fn); queue = p.catch(function () {}); return p; } // one reading at a time
  function getWorker() {
    if (!workerP) {
      workerP = loadScript(BASE + 'tesseract.min.js').then(function () {
        return root.Tesseract.createWorker('eng', 1, {
          workerPath: abs(BASE + 'worker.min.js'), corePath: abs(BASE), langPath: abs(BASE), gzip: true, cacheMethod: 'write'
        });
      }).then(function (w) {
        return w;
      });
      workerP.catch(function () { workerP = null; });
    }
    return workerP;
  }

  // Names are printed along the card's edges, often running up or down the side. Read a strip along each edge,
  // turned so the text is level, with the text picked out by how much it differs from the strip's background colour.
  function big(cv) {
    var f = Math.max(1, Math.min(3, 360 / cv.width)), c = document.createElement('canvas'); c.width = Math.round(cv.width * f); c.height = Math.round(cv.height * f);
    var x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(cv, 0, 0, c.width, c.height); return c;
  }
  function strips(rect, corners) {
    var card = root.Vision.rectCardRegion(rect), W = card.width, H = card.height, d = card.data, out = [];
    function region(x0, y0, w, h, plain) {
      var cols = [], i, x, y;
      for (y = y0; y < y0 + h; y += 3) for (x = x0; x < x0 + w; x += 3) { i = (y * W + x) * 4; cols.push([d[i], d[i + 1], d[i + 2]]); }
      var med = [0, 1, 2].map(function (c) { var v = cols.map(function (p) { return p[c]; }).sort(function (a2, b2) { return a2 - b2; }); return v[v.length >> 1]; });
      var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      var x2 = cv.getContext('2d'), im = x2.createImageData(w, h), dist = new Float32Array(w * h), mx = 1;
      for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
        i = ((y0 + y) * W + x0 + x) * 4;
        var dr = d[i] - med[0], dg = d[i + 1] - med[1], db = d[i + 2] - med[2], v = Math.sqrt(dr * dr + dg * dg + db * db);
        dist[y * w + x] = v;
      }
      var sorted = Array.prototype.slice.call(dist).sort(function (a2, b2) { return a2 - b2; }); mx = Math.max(30, sorted[Math.floor(sorted.length * 0.98)]);
      for (i = 0; i < w * h; i++) {
        var g = 255 - Math.min(255, dist[i] / mx * 255);
        if (plain) { var k = ((y0 + Math.floor(i / w)) * W + x0 + i % w) * 4; g = 0.299 * d[k] + 0.587 * d[k + 1] + 0.114 * d[k + 2]; } im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = g; im.data[i * 4 + 3] = 255; }
      x2.putImageData(im, 0, 0);
      return cv;
    }
    function turn(cv, deg) {
      var r = document.createElement('canvas'); r.width = cv.height; r.height = cv.width;
      var x = r.getContext('2d'); x.translate(r.width / 2, r.height / 2); x.rotate(deg * Math.PI / 180); x.drawImage(cv, -cv.width / 2, -cv.height / 2);
      return r;
    }
    if (corners) { // card numbers are usually printed in a corner
      var cw = Math.round(W * 0.3), ch = Math.round(H * 0.15);
      [[0, 0], [W - cw, 0], [0, H - ch], [W - cw, H - ch]].forEach(function (o) { out.push(big(region(o[0], o[1], cw, ch)), big(region(o[0], o[1], cw, ch, true))); });
      return out;
    }
    var sw = Math.round(W * 0.22), sh = Math.round(H * 0.2);
    var left = region(0, 0, sw, H), right = region(W - sw, 0, sw, H);
    out.push(turn(left, 90), turn(left, -90), turn(right, 90), turn(right, -90));
    out.push(region(0, H - sh, W, sh), region(0, 0, W, sh));
    // second pass in plain grey, for names printed in a colour close to the card's (white on white with shading)
    var lp = region(0, 0, sw, H, true), rp = region(W - sw, 0, sw, H, true);
    out.push(turn(lp, 90), turn(lp, -90), turn(rp, 90), turn(rp, -90), region(0, H - sh, W, sh, true));
    return out;
  }

  function lev(a, b) {
    var m = a.length, n = b.length, d = [], i, j;
    for (i = 0; i <= m; i++) d[i] = [i];
    for (j = 1; j <= n; j++) d[0][j] = j;
    for (i = 1; i <= m; i++) for (j = 1; j <= n; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[m][n];
  }
  function lcs(a, b) { // longest common run of letters
    var best = 0, prev = new Array(b.length + 1).fill(0);
    for (var i = 1; i <= a.length; i++) {
      var cur = [0];
      for (var j = 1; j <= b.length; j++) { cur[j] = a[i - 1] === b[j - 1] ? prev[j - 1] + 1 : 0; if (cur[j] > best) best = cur[j]; }
      prev = cur;
    }
    return best;
  }
  function norm(s) { return String(s || '').toUpperCase().replace(/[^A-Z]/g, ''); }

  // words read -> player names in the catalogue, best first
  function matchNames(words, cards) {
    var names = {};
    cards.forEach(function (c) { if (!c.name) return; var k = c.name.replace(/[’‘`]/g, "'"); (names[k] = names[k] || []).push(c); }); // one spelling per player
    var W = words.map(norm).filter(function (w) { return w.length >= 4; });
    var res = [];
    Object.keys(names).forEach(function (name) {
      var toks = name.split(/[\s-]+/).map(norm).filter(function (t) { return t.length >= 3; }), got = 0, total = 0;
      toks.forEach(function (t) {
        total += t.length;
        var allow = t.length >= 8 ? 2 : t.length >= 5 ? 1 : 0, best = 99;
        W.forEach(function (w) {
          var dd = lev(w, t);
          if (w.length > t.length + 2) dd = Math.min(dd, w.indexOf(t) >= 0 ? 0 : 99); // joined words
          if (dd < best) best = dd;
        });
        if (best <= allow) got += t.length - best;
        else if (t.length >= 6) { // stylised lettering often reads partly: credit a long run of matching letters
          var run = 0; W.forEach(function (w) { run = Math.max(run, lcs(w, t)); });
          if (run >= 5) got += run - 1;
        }
      });
      if (got) res.push({ name: name, score: got / total, cards: names[name] });
    });
    res.sort(function (a, b) { return b.score - a.score; });
    return res.filter(function (r) { return r.score >= 0.45; }).slice(0, 3);
  }

  // -> Promise<{ words: [...], text, names: [{name, score, cards}] }>
  function readName(rect, cards) { return serial(function () { return readName1(rect, cards); }); }
  function readName1(rect, cards) {
    return getWorker().then(function (w) { return w.setParameters(NAME_P).then(function () { return w; }); }).then(function (w) {
      var cs = strips(rect), words = [], text = [];
      var done = false;
      return cs.reduce(function (p, c) {
        return p.then(function () {
          if (done) return;
          return w.recognize(c).then(function (r) {
            var t = (r.data && r.data.text) || '';
            text.push(t.replace(/\s+/g, ' ').trim());
            t.split(/\s+/).forEach(function (x) { if (norm(x).length >= 3) words.push(x); });
            var m = matchNames(words, cards); if (m[0] && m[0].score >= 0.99) done = true; // a full name: stop early
          });
        });
      }, Promise.resolve()).then(function () {
        // then the corners, for the card number
        var known = knownNumbers(cards), numbers = [];
        return w.setParameters(BACK_P).then(function () {
          return strips(rect, true).reduce(function (p, c) {
            return p.then(function () {
              if (numbers.length) return;
              return w.recognize(c).then(function (r) { var t = (r.data && r.data.text) || ''; text.push(t.replace(/\s+/g, ' ').trim()); addNumbers(t, known, numbers); });
            });
          }, Promise.resolve());
        }).then(function () {
          return { words: words, numbers: numbers, text: text.join(' | '), names: matchNames(words, cards) };
        });
      });
    });
  }

  // The back of the card: its whole text (name, card number, stats), read the right way up and turned,
  // since backs are often printed sideways. -> { names, numbers: ['LH:48', ':78'], text }
  function numKey(t) {
    var m = String(t || '').toUpperCase().replace(/^(NO\.?|#)/, '').replace(/[^A-Z0-9]/g, '').match(/^([A-Z]{0,4})0*(\d{1,3})$/);
    return m ? m[1] + ':' + m[2] : null;
  }
  function knownNumbers(cards) { var k = {}; cards.forEach(function (c) { var n = numKey(c.no); if (n) k[n] = 1; }); return k; }
  // lettered numbers (LH48), "#78" / "No. 78", or a zero-padded base number (078) that is in the catalogue
  function addNumbers(t, known, numbers) {
    t.split(/\s+/).forEach(function (x) {
      var k = numKey(x); if (!k || !known[k] || numbers.indexOf(k) >= 0) return;
      var clean = x.replace(/[^A-Za-z0-9#.]/g, '');
      if (k.charAt(0) !== ':' || /^(NO\.?|#)/i.test(clean) || /^0\d\d$/.test(clean)) numbers.push(k);
    });
  }
  function backCanvases(rect) {
    var card = root.Vision.rectCardRegion(rect), W = card.width, H = card.height, d = card.data;
    var f = Math.max(1, 1100 / Math.max(W, H)), src = document.createElement('canvas'); src.width = W; src.height = H;
    var sx = src.getContext('2d'), im = sx.createImageData(W, H);
    for (var i = 0; i < W * H; i++) { var g = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = g; im.data[i * 4 + 3] = 255; }
    sx.putImageData(im, 0, 0);
    return [0, 90, -90, 180].map(function (deg) {
      var side = deg % 180 !== 0, c = document.createElement('canvas');
      c.width = Math.round((side ? H : W) * f); c.height = Math.round((side ? W : H) * f);
      var x = c.getContext('2d'); x.imageSmoothingQuality = 'high';
      x.translate(c.width / 2, c.height / 2); x.rotate(deg * Math.PI / 180); x.drawImage(src, -W * f / 2, -H * f / 2, W * f, H * f);
      return c;
    });
  }
  function readBack(rect, cards) { return serial(function () { return readBack1(rect, cards); }); }
  function readBack1(rect, cards) {
    var known = knownNumbers(cards);
    return getWorker().then(function (w) { return w.setParameters(BACK_P).then(function () { return w; }); }).then(function (w) {
      var cs = backCanvases(rect), words = [], text = [], numbers = [], done = false;
      return cs.reduce(function (p, c) {
        return p.then(function () {
          if (done) return;
          return w.recognize(c).then(function (r) {
            var t = (r.data && r.data.text) || '';
            text.push(t.replace(/\s+/g, ' ').trim());
            addNumbers(t, known, numbers);
            t.split(/\s+/).forEach(function (x) { if (norm(x).length >= 3) words.push(x); });
            var m = matchNames(words, cards); if (m[0] && m[0].score >= 0.99 && numbers.length) done = true;
          });
        });
      }, Promise.resolve()).then(function () {
        return { words: words, numbers: numbers, text: text.join(' | '), names: matchNames(words, cards) };
      });
    });
  }

  function available() { return location.protocol === 'http:' || location.protocol === 'https:'; }

  root.OCR = { _canvases: strips, readName: readName, readBack: readBack, _backCanvases: backCanvases, _numKey: numKey, matchNames: matchNames, available: available, warm: function () { if (available()) getWorker().catch(function () {}); } };
})(window);
