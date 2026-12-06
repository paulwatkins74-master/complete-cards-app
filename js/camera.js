/* Complete Cards app: live camera for scanning.
 * Opens the rear camera full screen with a card-shaped outline, checks every few frames that the card is
 * inside the outline, sharp, steady, well lit and free of glare, and takes the photo by itself once it is.
 * There is also a shutter button. Needs a secure page (https, localhost or a file opened in Chrome/Edge).
 */
(function (root) {
  'use strict';
  var V = root.Vision;
  var CARD = 63 / 88; // width / height of a standard card

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function supported() { return !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && root.isSecureContext !== false; }
  function inFrame() { try { return root.self !== root.top; } catch (e) { return true; } }

  // opts: { title, tip, shine, onCapture(imageData), onFallback(kind) }  kind: 'camera-app' | 'upload'
  function open(opts) {
    var el = document.createElement('div');
    el.className = 'cam';
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', opts.title);
    el.innerHTML =
      '<video class="cam-video" playsinline muted autoplay></video>' +
      '<div class="cam-guide"><i class="tl"></i><i class="tr"></i><i class="bl"></i><i class="br"></i><div class="cam-ring"></div></div>' +
      '<div class="cam-top"><button class="cam-x" data-close aria-label="Close camera">✕</button><b>' + esc(opts.title) + '</b><span></span></div>' +
      '<div class="cam-bottom">' +
        '<div class="cam-hint" data-hint>Starting the camera…</div>' +
        '<ul class="cam-checks" data-checks></ul>' +
        '<div class="cam-controls">' +
          '<button class="cam-link" data-upload>Upload a photo</button>' +
          '<button class="cam-shutter" data-shoot aria-label="Take photo now"><span></span></button>' +
          '<label class="cam-auto"><input type="checkbox" data-auto checked> Auto</label>' +
        '</div>' +
      '</div>' +
      '<div class="cam-flash"></div>';
    document.body.appendChild(el);
    document.documentElement.classList.add('cam-open');

    var video = el.querySelector('video'), guide = el.querySelector('.cam-guide'), hint = el.querySelector('[data-hint]');
    var checksEl = el.querySelector('[data-checks]'), ring = el.querySelector('.cam-ring'), autoBox = el.querySelector('[data-auto]');
    var stream = null, track = null, timer = null, closed = false, busy = false;
    var prevThumb = null, bestSharp = 0, goodRun = 0, NEED = 4; // 4 good checks in a row (about a second)

    function close() {
      if (closed) return; closed = true;
      clearTimeout(timer);
      if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
      el.remove(); document.documentElement.classList.remove('cam-open');
      document.removeEventListener('keydown', onKey);
    }
    function onKey(e) { if (e.key === 'Escape') close(); }
    document.addEventListener('keydown', onKey);
    el.querySelector('[data-close]').onclick = close;
    el.querySelector('[data-upload]').onclick = function () { close(); opts.onFallback('upload'); };
    el.querySelector('[data-shoot]').onclick = function () { capture(); };

    function blocked(msg) {
      clearTimeout(timer);
      el.classList.add('cam-blocked');
      el.querySelector('.cam-bottom').innerHTML =
        '<div class="cam-hint"><b>The live camera can\'t open here.</b><br>' + esc(msg) + '</div>' +
        '<div class="cam-controls cam-fallback">' +
          '<button class="btn primary" data-app>Use the phone\'s camera app</button>' +
          '<button class="btn ghost" data-up>Upload a photo</button>' +
        '</div>';
      el.querySelector('[data-app]').onclick = function () { close(); opts.onFallback('camera-app'); };
      el.querySelector('[data-up]').onclick = function () { close(); opts.onFallback('upload'); };
    }

    var pol = document.permissionsPolicy || document.featurePolicy;
    var frameBlocked = inFrame() && pol && pol.allowsFeature && !pol.allowsFeature('camera');
    if (!supported() || frameBlocked) {
      blocked(inFrame() ? 'The phone preview link isn\'t allowed to use the live camera. It works when the app is opened from your website or the app folder. For now, use your camera app below.'
        : 'This browser only allows the camera on secure (https) pages. It works when the app is opened from your website.');
      return { close: close };
    }

    navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } }
    }).then(function (s) {
      if (closed) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
      stream = s; track = s.getVideoTracks()[0];
      try { // continuous focus where the phone supports it
        var caps = track.getCapabilities ? track.getCapabilities() : {};
        if (caps.focusMode && caps.focusMode.indexOf('continuous') >= 0) track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
      } catch (e) { /* not supported */ }
      video.srcObject = s;
      video.onloadedmetadata = function () { video.play(); hint.textContent = opts.tip; tick(); };
    }).catch(function (err) {
      var name = err && err.name;
      blocked(inFrame() || name === 'NotAllowedError' || name === 'SecurityError'
        ? (inFrame() ? 'The phone preview link isn\'t allowed to use the live camera. It works when the app is opened from your website or the app folder. For now, use your camera app below.'
          : 'Camera access was turned off. Allow the camera for this site in your browser settings, then try again.')
        : name === 'NotFoundError' ? 'No camera was found on this device.' : 'The camera is busy or not available (' + (name || 'unknown error') + ').');
    });

    // where the outline sits in the video's own pixels (the video fills the screen and is cropped)
    function guideInVideo() {
      var vw = video.videoWidth, vh = video.videoHeight, r = video.getBoundingClientRect(), g = guide.getBoundingClientRect();
      var s = Math.max(r.width / vw, r.height / vh), ox = (r.width - vw * s) / 2, oy = (r.height - vh * s) / 2;
      return { x: (g.left - r.left - ox) / s, y: (g.top - r.top - oy) / s, w: g.width / s, h: g.height / s };
    }

    function frame(maxSide, crop) {
      var vw = video.videoWidth, vh = video.videoHeight, c = crop || { x: 0, y: 0, w: vw, h: vh };
      var k = Math.min(1, maxSide / Math.max(c.w, c.h)), w = Math.max(8, Math.round(c.w * k)), h = Math.max(8, Math.round(c.h * k));
      var cv = document.createElement('canvas'); cv.width = w; cv.height = h;
      var x = cv.getContext('2d', { willReadFrequently: true }); x.drawImage(video, c.x, c.y, c.w, c.h, 0, 0, w, h);
      return { data: x.getImageData(0, 0, w, h), k: k };
    }

    function tick() {
      if (closed || busy) return;
      if (!video.videoWidth) { timer = setTimeout(tick, 200); return; }
      var res = check();
      render(res);
      if (res.ok && autoBox.checked) {
        goodRun++;
        ring.style.setProperty('--p', Math.min(1, goodRun / NEED));
        if (goodRun >= NEED) { capture(); return; }
      } else { goodRun = 0; ring.style.setProperty('--p', 0); }
      timer = setTimeout(tick, 220);
    }

    function check() {
      var g = guideInVideo(), vw = video.videoWidth, vh = video.videoHeight;
      // 1. is the card inside the outline? (find it in a small copy of the whole frame)
      var small = frame(420), f = null;
      try { f = V._internal.findCard(small.data); } catch (e) { f = null; }
      var framing = 'none', fill = 0;
      if (f && f.quad) {
        var q = f.quad.map(function (p) { return [p[0] / small.k, p[1] / small.k]; });
        var pad = 0.12, inside = q.every(function (p) {
          return p[0] > g.x - g.w * pad && p[0] < g.x + g.w * (1 + pad) && p[1] > g.y - g.h * pad && p[1] < g.y + g.h * (1 + pad);
        });
        var xs = q.map(function (p) { return p[0]; }), ys = q.map(function (p) { return p[1]; });
        fill = ((Math.max.apply(null, xs) - Math.min.apply(null, xs)) * (Math.max.apply(null, ys) - Math.min.apply(null, ys))) / (g.w * g.h);
        var edgeClip = q.some(function (p) { return p[0] < vw * 0.01 || p[0] > vw * 0.99 || p[1] < vh * 0.01 || p[1] > vh * 0.99; });
        framing = edgeClip || !inside ? 'outside' : fill < 0.55 ? 'small' : fill > 1.35 ? 'big' : 'ok';
      }
      // 2. sharpness, glare, light and movement inside the outline
      var crop = frame(360, { x: Math.max(0, g.x), y: Math.max(0, g.y), w: Math.min(vw - Math.max(0, g.x), g.w), h: Math.min(vh - Math.max(0, g.y), g.h) });
      var d = crop.data.data, W = crop.data.width, H = crop.data.height, gray = new Float32Array(W * H), clipped = 0, sum = 0;
      for (var i = 0, p = 0; i < W * H; i++, p += 4) {
        var y = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]; gray[i] = y; sum += y;
        if (d[p] >= 250 && d[p + 1] >= 250 && d[p + 2] >= 250) clipped++;
      }
      var lap = 0, n = 0;
      for (var yy = 1; yy < H - 1; yy++) for (var xx = 1; xx < W - 1; xx++) {
        var k = yy * W + xx, l = 4 * gray[k] - gray[k - 1] - gray[k + 1] - gray[k - W] - gray[k + W];
        lap += l * l; n++;
      }
      var sharp = n ? lap / n : 0; bestSharp = Math.max(bestSharp * 0.995, sharp);
      // movement: compare a tiny copy with the previous check
      var TW = 24, TH = 34, thumb = new Float32Array(TW * TH), moved = 0;
      // each thumbnail pixel is the average of its block, so camera noise doesn't count as movement
      for (var by = 0; by < H; by++) { var ty = Math.min(TH - 1, Math.floor(by * TH / H)); for (var bx = 0; bx < W; bx++) thumb[ty * TW + Math.min(TW - 1, Math.floor(bx * TW / W))] += gray[by * W + bx]; }
      var per = (W / TW) * (H / TH); for (i = 0; i < thumb.length; i++) thumb[i] /= per;
      if (prevThumb) { for (i = 0; i < thumb.length; i++) moved += Math.abs(thumb[i] - prevThumb[i]); moved /= thumb.length; } else moved = 99;
      prevThumb = thumb;
      var mean = sum / (W * H), glare = clipped / (W * H);
      var res = {
        framing: framing,
        sharp: sharp > 25 && sharp >= bestSharp * 0.7,
        still: moved < 3.5,
        light: mean >= 55,
        glare: opts.shine ? false : glare > 0.015
      };
      res.ok = res.framing === 'ok' && res.sharp && res.still && res.light && !res.glare;
      return res;
    }

    function render(r) {
      var items = [
        ['Card in the outline', r.framing === 'ok', r.framing === 'none' ? 'Point the camera at the card' : r.framing === 'small' ? 'Move closer' : r.framing === 'big' ? 'Move back a little' : r.framing === 'outside' ? 'Line the card up with the outline' : ''],
        ['Sharp', r.sharp, 'Hold steady while it focuses'],
        ['Steady', r.still, 'Hold still'],
        [opts.shine ? 'Light' : 'No glare', opts.shine ? r.light : (!r.glare && r.light), !r.light ? 'More light needed' : 'Tilt slightly to lose the glare']
      ];
      checksEl.innerHTML = items.map(function (it) { return '<li class="' + (it[1] ? 'pass' : 'fail') + '">' + (it[1] ? '✓ ' : '') + esc(it[0]) + '</li>'; }).join('');
      var first = items.filter(function (it) { return !it[1]; })[0];
      hint.textContent = r.ok ? (autoBox.checked ? 'Hold it there…' : 'Looks good. Tap the button.') : first[2] || opts.tip;
      guide.classList.toggle('good', r.ok);
      guide.classList.toggle('near', !r.ok && r.framing === 'ok');
    }

    function capture() {
      if (busy || closed || !video.videoWidth) return;
      busy = true; clearTimeout(timer);
      el.classList.add('cam-snap');
      hint.textContent = 'Got it. Checking the photo…';
      var done = function (data) { close(); opts.onCapture(data); };
      var grab = function () { done(frame(3200).data); };
      // a full-resolution still where the browser can (Android Chrome), else the video frame
      if (root.ImageCapture && track) {
        var ic, fired = false, t = setTimeout(function () { if (!fired) { fired = true; grab(); } }, 3000);
        try { ic = new root.ImageCapture(track); } catch (e) { clearTimeout(t); grab(); return; }
        ic.takePhoto().then(function (blob) {
          if (fired) return; clearTimeout(t); fired = true;
          var url = URL.createObjectURL(blob), im = new Image();
          im.onload = function () {
            var k = Math.min(1, 3200 / Math.max(im.naturalWidth, im.naturalHeight)), w = Math.round(im.naturalWidth * k), h = Math.round(im.naturalHeight * k);
            var cv = document.createElement('canvas'); cv.width = w; cv.height = h; cv.getContext('2d').drawImage(im, 0, 0, w, h);
            URL.revokeObjectURL(url);
            // a still from a phone held upright can come back sideways; keep the video's orientation
            var portraitVideo = video.videoHeight > video.videoWidth;
            if ((h > w) !== portraitVideo) { grab(); return; }
            done(cv.getContext('2d').getImageData(0, 0, w, h));
          };
          im.onerror = function () { grab(); };
          im.src = url;
        }).catch(function () { if (!fired) { fired = true; clearTimeout(t); grab(); } });
      } else grab();
    }

    return { close: close };
  }

  root.Camera = { open: open, supported: supported };
})(window);
