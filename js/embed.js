/* AI image fingerprint ("embedding"), the way the big card-ID apps identify cards: a small image-recognition
 * network (MobileNetV2, ~2 MB, runs on the device with ONNX Runtime) turns the straightened card into 1280 numbers.
 * Every catalogue card has the same numbers made from its picture on completecards.com.au (data/embeddings.bin),
 * and the closest one is the match. Copes with glare, sleeves, angle and lighting far better than a pixel pattern. */
(function (root) {
  'use strict';
  var BASE = 'lib/ort/', DIM = 1280, sessP = null, indexP = null;
  var MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];

  function abs(p, base) { return new URL(p, base || location.href).href; }
  function loadScript(src) {
    return new Promise(function (ok, fail) {
      if (root.ort) return ok();
      var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = function () { fail(new Error('Image model could not load')); };
      document.head.appendChild(s);
    });
  }
  // base lets a builder page on another site load the model from the app's address
  function session(base) {
    if (!sessP) {
      var b = base || location.href;
      sessP = loadScript(abs(BASE + 'ort.wasm.min.js', b)).then(function () {
        root.ort.env.wasm.wasmPaths = abs(BASE, b);
        root.ort.env.wasm.numThreads = 1;
        return root.ort.InferenceSession.create(abs(BASE + 'cardnet.onnx', b), { executionProviders: ['wasm'] });
      });
      sessP.catch(function () { sessP = null; });
    }
    return sessP;
  }
  // any drawable (canvas, image) -> 224 x 224 tensor, the card squashed to fill it (same for photos and catalogue)
  function tensor(src) {
    var c = document.createElement('canvas'); c.width = 224; c.height = 224;
    var x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, 0, 0, 224, 224);
    var d = x.getImageData(0, 0, 224, 224).data, n = 224 * 224, f = new Float32Array(3 * n);
    for (var i = 0; i < n; i++) for (var ch = 0; ch < 3; ch++) f[ch * n + i] = (d[i * 4 + ch] / 255 - MEAN[ch]) / STD[ch];
    return new root.ort.Tensor('float32', f, [1, 3, 224, 224]);
  }
  function normalise(v) {
    var s = 0, i; for (i = 0; i < v.length; i++) s += v[i] * v[i];
    s = Math.sqrt(s) || 1; var o = new Float32Array(v.length); for (i = 0; i < v.length; i++) o[i] = v[i] / s;
    return o;
  }
  function embed(src, base) {
    return session(base).then(function (s) {
      return s.run({ input: tensor(src) }).then(function (out) { return normalise(out.features.data); });
    });
  }
  function rectCanvas(rect) {
    var card = root.Vision.rectCardRegion(rect), c = document.createElement('canvas'); c.width = card.width; c.height = card.height;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(card.data), card.width, card.height), 0, 0);
    return c;
  }
  // the straightened card from the scan; also the card turned half-way round, in case it was upside down
  function embedScan(rect) {
    var c = rectCanvas(rect), r = document.createElement('canvas'); r.width = c.width; r.height = c.height;
    var x = r.getContext('2d'); x.translate(c.width, c.height); x.rotate(Math.PI); x.drawImage(c, 0, 0);
    return embed(c).then(function (a) { return embed(r).then(function (b) { return [a, b]; }); });
  }

  // catalogue: data/embeddings.json { keys: [...], scale } + data/embeddings.bin (uint8, DIM per card)
  function index() {
    if (!indexP) {
      indexP = Promise.all([
        fetch('data/embeddings.json', { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('no index'); return r.json(); }),
        fetch('data/embeddings.bin', { cache: 'no-cache' }).then(function (r) { if (!r.ok) throw new Error('no index'); return r.arrayBuffer(); })
      ]).then(function (a) { return { keys: a[0].keys, scale: a[0].scale, data: new Uint8Array(a[1]) }; });
      indexP.catch(function () { indexP = null; });
    }
    return indexP;
  }
  // -> [{ key, sim }] best first (sim = cosine similarity, 1 = identical)
  function search(vecs, limit) {
    return index().then(function (ix) {
      var n = ix.keys.length, out = [];
      for (var k = 0; k < n; k++) {
        var off = k * DIM, best = -1;
        for (var v = 0; v < vecs.length; v++) {
          var q = vecs[v], dot = 0, nn = 0;
          for (var i = 0; i < DIM; i++) { var y = ix.data[off + i]; dot += q[i] * y; nn += y * y; }
          var sim = nn ? dot / Math.sqrt(nn) : 0;
          if (sim > best) best = sim;
        }
        out.push({ key: ix.keys[k], sim: best });
      }
      out.sort(function (a, b) { return b.sim - a.sim; });
      return out.slice(0, limit || 60);
    });
  }
  function quantise(vec, scale) { var o = new Uint8Array(DIM); for (var i = 0; i < DIM; i++) o[i] = Math.max(0, Math.min(255, Math.round(vec[i] * scale))); return o; }

  function available() { return location.protocol === 'http:' || location.protocol === 'https:'; }
  root.Embed = { embed: embed, embedScan: embedScan, search: search, index: index, quantise: quantise, available: available, DIM: DIM,
    warm: function () { if (available()) { session().catch(function () {}); index().catch(function () {}); } } };
})(window);
