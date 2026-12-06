/* Scan & grade screen: guides the photos, grades every photo automatically with a
 * confidence % (lowered by blur, glare, angle or low detail) and identifies the card. */
(function () {
  'use strict';
  var V = window.Vision, S = window.Store, G = window.Standards;
  function getStd() { try { return localStorage.getItem('cc-grade-std') || 'psa'; } catch (e) { return 'psa'; } }
  function setStd(v) { try { localStorage.setItem('cc-grade-std', v); } catch (e) { /* ignore */ } }

  var STEPS = [
    { id: 'front', title: 'Front', need: true,
      tip: 'Lay the card flat on a plain dark surface (a black cloth or mouse mat is ideal) in bright, even light. Tap Take photo, line the card up with the outline and hold still. The app takes the photo by itself when it\'s sharp.',
      camTip: 'Line the card up with the outline, straight from above.' },
    { id: 'back', title: 'Back', need: false,
      tip: 'Turn the card over and take the same photo of the back. This adds the back\'s centring, corners and edges to the grade.',
      camTip: 'Line the back of the card up with the outline.' },
    { id: 'shine', title: 'Surface (shine)', need: false,
      tip: 'Turn the card face up again and tilt it toward a lamp or window until the light shines across most of the card. Scratches, dents, creases and print lines show up in the reflection.',
      camTip: 'Tilt the card so the light shines across it, then hold still.' }
  ];

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function money(n) { return new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' }).format(n || 0); }

  function decode(file, cb) {
    var url = URL.createObjectURL(file), im = new Image();
    im.onload = function () {
      var f = Math.min(1, 3200 / Math.max(im.naturalWidth, im.naturalHeight));
      var w = Math.round(im.naturalWidth * f), h = Math.round(im.naturalHeight * f);
      var c = document.createElement('canvas'); c.width = w; c.height = h;
      var x = c.getContext('2d'); x.drawImage(im, 0, 0, w, h);
      URL.revokeObjectURL(url);
      cb(null, x.getImageData(0, 0, w, h));
    };
    im.onerror = function () { cb(new Error('That file isn\'t a photo this browser can open. Use a JPEG or PNG.')); };
    im.src = url;
  }
  function toCanvas(im, maxW) {
    var c = document.createElement('canvas'); c.width = im.width; c.height = im.height;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(im.data), im.width, im.height), 0, 0);
    if (!maxW || im.width <= maxW) return c;
    var d = document.createElement('canvas'); d.width = maxW; d.height = Math.round(im.height * maxW / im.width);
    d.getContext('2d').drawImage(c, 0, 0, d.width, d.height);
    return d;
  }

  function mount(root) {
    var state = { front: null, back: null, shine: null, pick: 0 };

    root.innerHTML =
      '<div class="scan"><div id="scanResult"></div>' +
      '<h2 class="sec scan-photos-h" hidden>Your photos</h2>' +
      '<div class="scan-steps">' + STEPS.map(function (s, i) {
        return '<section class="panel scan-step" data-step="' + s.id + '">' +
          '<div class="scan-head"><span class="num">' + (i + 1) + '</span><h3>' + s.title + (s.need ? '' : ' <small class="muted">optional</small>') + '</h3><span class="chip" data-chip></span></div>' +
          '<p class="muted small">' + s.tip + '</p>' +
          '<div class="btnrow"><button class="btn primary" data-cam="' + s.id + '"><span aria-hidden="true">📷</span> <span data-label>Take photo</span></button>' +
          '<label class="btn file"><input type="file" accept="image/*" data-file="' + s.id + '">Upload a photo</label>' +
          '<input type="file" accept="image/*" capture="environment" data-file="' + s.id + '" data-app hidden></div>' +
          '<div class="scan-out" data-out></div></section>';
      }).join('') + '</div></div>';

    function ready(id) {
      if (id !== 'front' && !state.front) { note(id, 'fail', 'Take the front photo first.'); return false; }
      return true;
    }
    // Full-screen progress while a photo is checked, so it never looks stuck. Errors show with a retry.
    var busyEl = null, watchdog = null;
    var STAGES = ['Photo taken', 'Finding and straightening the card', 'Checking centring, corners, edges and surface', 'Working out which card it is'];
    function showBusy(stage) {
      if (!busyEl) {
        busyEl = document.createElement('div'); busyEl.className = 'busy'; busyEl.setAttribute('role', 'status');
        document.body.appendChild(busyEl);
      }
      busyEl.innerHTML = '<div class="busy-box"><img src="img/logo.png" alt="" class="busy-logo"><div class="busy-spin"></div><ol>' + STAGES.map(function (t, i) {
        return '<li class="' + (i < stage ? 'done' : i === stage ? 'now' : '') + '">' + (i < stage ? '✓ ' : '') + esc(t) + '</li>';
      }).join('') + '</ol></div>';
    }
    function hideBusy() { clearTimeout(watchdog); if (busyEl) { busyEl.remove(); busyEl = null; } }
    function failBusy(id, title, detail) {
      clearTimeout(watchdog);
      if (!busyEl) showBusy(0);
      busyEl.innerHTML = '<div class="busy-box"><img src="img/logo.png" alt="" class="busy-logo"><h3>' + esc(title) + '</h3>' +
        (detail ? '<p class="small busy-detail">Details: ' + esc(detail) + '</p>' : '') +
        '<div class="btnrow"><button class="btn primary" data-retry>Try again</button><button class="btn" data-up>Upload a photo</button><button class="btn" data-x>Close</button></div></div>';
      busyEl.querySelector('[data-retry]').onclick = function () { hideBusy(); var b = root.querySelector('[data-cam="' + id + '"]'); if (b) b.click(); };
      busyEl.querySelector('[data-up]').onclick = function () { hideBusy(); var i = root.querySelector('[data-file="' + id + '"]:not([data-app])'); if (i) i.click(); };
      busyEl.querySelector('[data-x]').onclick = hideBusy;
      note(id, 'fail', title);
    }
    function process(id, data, info) {
      note(id, 'busy', 'Checking the photo…');
      showBusy(1);
      watchdog = setTimeout(function () { failBusy(id, 'This is taking too long.', 'No result after 25 seconds.'); }, 25000);
      var gen = (process.gen = (process.gen || 0) + 1), live = function () { return gen === process.gen && busyEl; };
      setTimeout(function () { // a pause between stages lets the screen update
        if (!live()) return;
        var t0 = Date.now();
        try {
          state[id] = V.analyse(data, id, state.front, info);
          if (id === 'front') { state.pick = 0; state.backRead = null; startOcr(); startEmbed(); }
          if (id === 'back') startBackRead();
        } catch (e) { failBusy(id, 'Something went wrong reading that photo.', (e && e.message) || String(e)); return; }
        showBusy(3);
        setTimeout(function () {
          if (!live()) return;
          try { renderStep(id); renderResult(); }
          catch (e) { failBusy(id, 'The photo was read, but showing the result failed.', (e && e.message) || String(e)); return; }
          hideBusy();
          // show the answer straight away: which card it is and its grade
          var target = root.querySelector('#scanResult');
          if (target && target.scrollIntoView) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
          if (window.console) console.log('scan ' + id + ' checked in ' + (Date.now() - t0) + ' ms');
        }, 40);
      }, 60);
    }
    root.querySelectorAll('[data-file]').forEach(function (inp) {
      inp.onchange = function () {
        var f = inp.files && inp.files[0], id = inp.dataset.file; inp.value = '';
        if (!f || !ready(id)) return;
        note(id, 'busy', 'Checking the photo…');
        decode(f, function (err, data) {
          if (err) { note(id, 'fail', err.message); return; }
          process(id, data);
        });
      };
    });
    root.querySelectorAll('[data-cam]').forEach(function (b) {
      b.onclick = function () {
        var id = b.dataset.cam, step = STEPS.filter(function (s) { return s.id === id; })[0];
        if (!ready(id)) return;
        if (id === 'front') { if (window.OCR) window.OCR.warm(); if (window.Embed) window.Embed.warm(); }
        window.Camera.open({
          title: { front: 'Front of the card', back: 'Back of the card', shine: 'Shine photo' }[id], shine: id === 'shine', tip: step.camTip,
          onCapture: function (data, info) { process(id, data, info); },
          onError: function (e) { failBusy(id, 'The camera photo couldn\'t be saved.', (e && e.message) || String(e)); },
          onFallback: function (kind) {
            var inp = root.querySelector('[data-file="' + id + '"]' + (kind === 'camera-app' ? '[data-app]' : ':not([data-app])'));
            if (inp) inp.click();
          }
        });
      };
    });

    function stepEl(id) { return root.querySelector('[data-step="' + id + '"]'); }
    function note(id, kind, text) {
      var el = stepEl(id), chip = el.querySelector('[data-chip]');
      chip.className = 'chip ' + kind;
      chip.textContent = kind === 'busy' ? 'Checking…' : kind === 'fail' ? 'Retake' : '';
      el.querySelector('[data-out]').innerHTML = '<p class="small ' + (kind === 'fail' ? 'bad' : 'muted') + '">' + esc(text) + '</p>';
    }

    function renderStep(id) {
      var r = state[id], el = stepEl(id), out = el.querySelector('[data-out]'), chip = el.querySelector('[data-chip]');
      if (!r) return;
      var cf = r.quality.confidence, lvl = confLevel(cf);
      chip.className = 'chip ' + lvl;
      chip.textContent = 'Graded · ' + cf + '% sure';
      el.querySelector('[data-label]').textContent = 'Retake photo';
      var toFix = r.quality.checks.filter(function (k) { return k.status !== 'pass'; }).length;
      out.innerHTML = '<details class="checks-box"><summary>Photo checks' + (toFix ? ' · ' + toFix + ' to improve' : ' · all good') + '</summary>' +
        '<ul class="checks">' + r.quality.checks.map(function (k) {
          return '<li class="' + k.status + '"><b>' + (k.status === 'pass' ? '✓' : k.status === 'warn' ? '!' : '✕') + '</b><span><strong>' + esc(k.label) + '.</strong> ' + esc(k.detail) + '</span></li>';
        }).join('') + '</ul></details>';
      if (r.rect) {
        var c = toCanvas(V.rectCardRegion(r.rect), 200);
        c.className = 'scan-thumb'; out.insertBefore(c, out.firstChild);
      }
    }

    function renderResult() {
      var box = root.querySelector('#scanResult'), F = state.front;
      root.querySelector('.scan-photos-h').hidden = !F;
      if (!F) { box.innerHTML = ''; return; }
      var B = state.back || null, Sh = state.shine || null;
      var all = G.evaluateAll(F, B, Sh), std = all[getStd()] ? getStd() : 'psa', g = all[std], C = S.COND[g.condition];
      var id = identification(F);
      if (state.pick >= id.matches.length) state.pick = 0;
      var chosen = id.matches[state.pick] && id.matches[state.pick].card;
      var conf = gradeConfidence(F, B, Sh);
      var missing = [];
      if (!B) missing.push('the back');
      if (!Sh) missing.push('the surface (shine photo)');
      var others = Object.keys(all).filter(function (k) { return k !== std; }).map(function (k) { return all[k].name + ' ' + all[k].grade + ' ' + all[k].label; });
      var shownTips = conf.tips.slice(0, 4);

      box.innerHTML = identifyHtml(id, chosen, g) +
        '<section class="panel result">' +
        '<div class="std-pick" role="tablist" aria-label="Grading standard"><span class="muted small">Grade to:</span>' + G.list.map(function (x) {
          return '<button role="tab" class="std' + (x.id === std ? ' on' : '') + '" aria-selected="' + (x.id === std) + '" data-std="' + x.id + '">' + esc(x.name) + '</button>';
        }).join('') + '</div>' +
        '<div class="grade-row"><div class="grade-big"><span>' + g.grade + '</span><small>' + esc(g.label) + '<br>' + esc(g.full) + '</small></div>' +
        '<div class="conf ' + confLevel(conf.pct) + '"><b>' + conf.pct + '%</b><small>sure</small></div></div>' +
        '<p class="cond">Complete Cards condition: <b>' + esc(C.name) + '</b> ' + '★'.repeat(C.stars) + '</p>' +
        '<p class="muted small">About ' + C.range + ' of the Mint price. On the other scales: ' + esc(others.join(' · ')) + '.</p>' +
        (shownTips.length ? '<div class="conf-tips"><b>To raise the ' + conf.pct + '%:</b><ul>' + shownTips.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul></div>' : '') +
        '</section>' +
        '<details class="panel more-detail"><summary>Full breakdown: centring, corners, edges' + (Sh ? ' and surface' : '') + '</summary>' +
        '<div class="subgrades">' + g.areas.map(function (a) {
          return '<div><small>' + a.name + (g.subgrades ? ' subgrade' : '') + '</small><b>' + (a.grade == null ? '—' : a.grade) + '</b>' + (a.grade == null ? '<small class="muted">' + (a.key === 'centring' ? 'no border' : 'not checked') + '</small>' : '') + '</div>';
        }).join('') + '</div>' +
        '<h4>Why ' + (g.subgrades ? 'these grades' : 'this grade') + '</h4>' +
        '<p class="small">' + (g.subgrades || g.grade >= 10 ? '' : 'Held to ' + G.an(g.grade) + ' by ' + esc(g.limiting.join(' and ')) + '. ') + esc(g.note) + '</p>' +
        (g.extra ? '<p class="small"><b>' + esc(g.extra) + '</b></p>' : '') +
        '<ul class="why">' + g.areas.map(function (a) {
          return '<li><b>' + a.name + (a.grade != null ? ' (' + a.grade + ')' : '') + '.</b> ' + a.why.map(esc).join(' ') + '</li>';
        }).join('') + '</ul>' +
        (missing.length ? '<p class="muted small">Not checked yet: ' + missing.join(' and ') + '. Add ' + (missing.length > 1 ? 'those photos' : 'that photo') + ' below for a complete grade.</p>' : '') +
        detailHtml(F, B, Sh) +
        '<p class="muted small">An automatic estimate from your photos, measured in millimetres on the straightened card. It follows the published grading rules of each company but isn\'t a grade from PSA, Beckett, CGC or any grading company.</p>' +
        '</details>';

      var th = box.querySelector('[data-thumb]');
      if (th) { var tc = toCanvas(V.rectCardRegion(F.rect), 160); th.width = tc.width; th.height = tc.height; th.getContext('2d').drawImage(tc, 0, 0); }
      drawCard(box.querySelector('[data-canvas="front"]'), F);
      drawCorners(box.querySelector('[data-corners="front"]'), F);
      if (B) { drawCard(box.querySelector('[data-canvas="back"]'), B); drawCorners(box.querySelector('[data-corners="back"]'), B); }
      if (Sh) drawShine(box.querySelector('[data-canvas="shine"]'), Sh);

      box.querySelectorAll('[data-backscan]').forEach(function (b) {
        b.onclick = function () { var cam = root.querySelector('[data-cam="back"]'); if (cam) cam.click(); };
      });
      box.querySelectorAll('[data-std]').forEach(function (b) { b.onclick = function () { setStd(b.dataset.std); renderResult(); }; });
      box.querySelectorAll('[data-pick]').forEach(function (b) { b.onclick = function () { state.pick = +b.dataset.pick; renderResult(); }; });
      var wish = box.querySelector('#scanWish'), cw = chosen || (id.matches[0] && id.matches[0].card);
      if (wish && cw) wish.onclick = function () {
        S.toggleWish(cw.key);
        var on = !!S.state.wishlist[cw.key];
        wish.classList.toggle('on', on); wish.textContent = '♥ ' + (on ? 'On wishlist' : 'Add to wishlist');
        toSite('wishlist', cw, on, wish, on ? 'Added to your wishlist' : 'Removed from your wishlist');
      };
      box.querySelectorAll('[data-again]').forEach(function (b) {
        b.onclick = function () { // start fresh and go straight to the camera
          mount(root); window.scrollTo(0, 0);
          var cam = root.querySelector('[data-cam="front"]'); if (cam) cam.click();
        };
      });
      var add = box.querySelector('#scanAdd');
      if (add) add.onclick = function () {
        S.addCard(chosen.key, g.condition, 1, 0, 'Scanned: ' + g.name + ' rules ' + g.grade + ' ' + g.label + ' (' + g.areas.map(function (a) { return a.name.toLowerCase() + ' ' + fmt(a.grade); }).join(', ') + ')');
        add.disabled = true; add.innerHTML = 'Added to collection ✓';
        toSite('collection', chosen, true, add, 'Added to your collection as ' + C.name);
      };
    }
    // Also save to the customer's Complete Cards account (only when the app runs on completecards.com.au).
    function toSite(kind, card, on, btn, done) {
      var note = root.querySelector('[data-sitenote]'), Site = window.Site, toast = window.App && window.App.toast;
      function show(html) { if (note) { note.hidden = !html; note.innerHTML = html || ''; } }
      if (!Site || !Site.onSite()) { if (toast) toast(done); return; }
      var label = kind === 'collection' ? 'collection' : 'wishlist';
      show('<p class="small muted"><span class="dot-spin"></span> Saving to your Complete Cards ' + label + '…</p>');
      Site.save(kind, card, on).then(function (r) {
        if (r.saved) {
          show('<p class="small ok-note">✓ ' + (kind === 'wishlist' && !on ? 'Removed from' : 'Saved to') + ' your ' + label + ' on completecards.com.au</p>');
          if (toast) toast(done + ' on Complete Cards');
          return;
        }
        if (r.reason === 'signed-out') {
          show('<p class="small"><b>Sign in to save this to your Complete Cards account.</b> It\'s saved on this device for now.</p>' +
            '<div class="btnrow"><a class="btn primary" href="' + esc(Site.loginUrl()) + '" target="_blank" rel="noopener">Sign in ↗</a>' +
            '<button class="btn" data-retry-site>I\'ve signed in, save it</button></div>');
        } else show('');
        wireRetry();
      }).catch(function (e) {
        show('<p class="small bad">Couldn\'t save to your Complete Cards account: ' + esc((e && e.message) || e) + '. It\'s saved on this device.</p>' +
          '<div class="btnrow"><button class="btn" data-retry-site>Try again</button></div>');
        wireRetry();
      });
      function wireRetry() {
        var b = note && note.querySelector('[data-retry-site]');
        if (b) b.onclick = function () { toSite(kind, card, on, btn, done); };
      }
    }
    function fmt(v) { return v == null ? 'not checked' : v; }
    // Read the printed name when the picture match is weak (or the card has no picture on the website).
    function startOcr() {
      state.ocr = null;
      var F = state.front, O = window.OCR;
      if (!O || !O.available() || !F || !F.rect) return;
      state.ocr = { status: 'running' }; // always: the name confirms the player and rules out other players
      O.readName(F.rect, S.cardList()).then(function (res) {
        if (state.front !== F) return;
        state.ocr = { status: 'done', names: res.names, numbers: res.numbers || [], text: res.text }; state.pick = 0;
        renderResult();
      }).catch(function (e) {
        if (state.front !== F) return;
        state.ocr = { status: 'failed', error: (e && e.message) || String(e) };
        renderResult();
      });
    }
    // AI picture fingerprint (embedding), the way the big card-ID apps match: runs after the photo is read
    function startEmbed() {
      var F = state.front, E = window.Embed;
      if (!E || !E.available() || !F || !F.rect) return;
      F._emb = { status: 'running' };
      E.embedScan(F.rect).then(function (v) { return E.search(v, 200); }).then(function (res) {
        var map = {}, min = 1; res.forEach(function (r) { map[r.key] = r.sim; if (r.sim < min) min = r.sim; });
        F._emb = { status: 'done', map: map, min: min, list: res }; F._ranked = null;
        if (state.front === F) { state.pick = 0; renderResult(); }
      }).catch(function (e) { F._emb = { status: 'failed', error: (e && e.message) || String(e) }; });
    }
    // Read the name and card number printed on the back (asked for when the front match is unsure)
    function startBackRead() {
      var B = state.back, O = window.OCR;
      state.backRead = null;
      if (!O || !O.available() || !O.readBack || !B || !B.rect) return;
      state.backRead = { status: 'running' };
      O.readBack(B.rect, S.cardList()).then(function (res) {
        if (state.back !== B) return;
        state.backRead = { status: 'done', names: res.names, numbers: res.numbers, text: res.text }; state.pick = 0;
        renderResult();
      }).catch(function (e) {
        if (state.back !== B) return;
        state.backRead = { status: 'failed', error: (e && e.message) || String(e) };
        renderResult();
      });
    }
    function bestDistance(F, c) {
      if (!c.sig || !F.sigs) return null;
      var b = 1; F.sigs.forEach(function (sg) { b = Math.min(b, V.sigDistance(sg, c.sig)); });
      return b;
    }
    // the catalogue spells some players two ways (Fa’asuamaleaui / Fa'asuamaleaui): compare letters only
    function same(a, b) { return String(a || '').toUpperCase().replace(/[^A-Z]/g, '') === String(b || '').toUpperCase().replace(/[^A-Z]/g, ''); }
    function embOn(F) { return !!(F && F._emb && F._emb.status === 'done'); }
    // One closeness score per card (higher = closer). The pixel pattern and, once ready, the AI fingerprint
    // count half each; tested on blurred, dark and glary photos this picks the right player more often than either alone.
    function cardScore(F, c, d) {
      if (d === undefined) d = bestDistance(F, c);
      if (d == null) return null;
      var sd = (0.30 - d) / 0.10;
      if (!embOn(F)) return sd;
      var e = F._emb.map[c.key]; if (e == null) e = F._emb.min;
      return 0.5 * sd + 0.5 * (e - 0.70) / 0.10;
    }
    function scored(F, c) { var d = bestDistance(F, c); return { card: c, distance: d, score: cardScore(F, c, d) }; }
    // card numbers as printed ("078", "LH48"): letters must match, the number may drop its leading zeros
    function numKey(no) { var m = String(no || '').toUpperCase().match(/^([A-Z]*)0*(\d+)$/); return m ? m[1] + ':' + m[2] : null; }
    // card numbers read so far, from the front's corners and from the back
    function numbersRead() {
      var out = [];
      [state.ocr, state.backRead].forEach(function (r) { if (r && r.status === 'done' && r.numbers) r.numbers.forEach(function (n) { if (out.indexOf(n) < 0) out.push(n); }); });
      return out;
    }
    function numberHit(c) {
      var ns = numbersRead(); if (!ns.length) return false;
      var k = numKey(c.no); return !!k && ns.indexOf(k) >= 0;
    }
    // Which card. The printed name (when read) settles the player; the picture picks the version.
    // Alternatives are only that player's other versions (parallels, inserts), never other players,
    // unless neither the name nor the picture is sure.
    function versionsOf(F, name) {
      var ms = S.cardList().filter(function (c) { return same(c.name, name); }).map(function (c) {
        var m = scored(F, c);
        if (m.score != null) m.conf = matchConf(m, F);
        return m;
      });
      ms.sort(function (a, b) { // card number from the back first, then closest picture; no picture after, priced ones first
        return (numberHit(b.card) ? 1 : 0) - (numberHit(a.card) ? 1 : 0) ||
          (b.score == null ? -99 : b.score) - (a.score == null ? -99 : a.score) || (b.card.price || 0) - (a.card.price || 0);
      });
      return ms;
    }
    function identification(F) {
      var fp = identify(F);
      fp.forEach(function (m) { m.conf = matchConf(m, F); });
      var pic = fp[0], o = state.ocr, named = o && o.status === 'done' && o.names && o.names.length ? o.names[0] : null;
      var br = state.backRead, backName = br && br.status === 'done' && br.names && br.names.length ? br.names[0] : null;
      if (backName && (!named || backName.score >= named.score || same(backName.name, named.name))) named = backName;
      if (!named && numbersRead().length) {
        // no name read, but the card number from the back picks out the closest card that has it
        var byNo = S.cardList().filter(numberHit).map(function (c) { return scored(F, c); })
          .sort(function (a, b) { return (b.score == null ? -99 : b.score) - (a.score == null ? -99 : a.score); });
        if (byNo.length && byNo[0].score != null && (!pic || byNo[0].score >= pic.score - 0.6)) {
          var vs0 = versionsOf(F, byNo[0].card.name);
          vs0.forEach(function (m) { m.conf = numberHit(m.card) ? Math.max(m.conf || 0, pic && same(pic.card.name, m.card.name) ? 97 : 85) : Math.min(m.conf || 0, 40); });
          var nb = br && br.status === 'done' && br.numbers && br.numbers.some(function (n) { return numberHit({ no: n.replace(':', '') }); });
          return { mode: 'number', matches: vs0.slice(0, 12), conf: vs0[0].conf, versions: vs0.length, numbered: true, fromBack: !!nb };
        }
      }
      if (named) {
        var fromBack = named === backName;
        var pc = Math.round(95 * Math.min(1, named.score));
        if (pic && pic.conf >= 75 && !same(pic.card.name, named.name)) {
          // a strong picture match beats a misread name; that player's versions first, then the name that was read
          var a = versionsOf(F, pic.card.name), b2 = versionsOf(F, named.name);
          a.concat(b2).forEach(function (m) { if (m.conf == null) m.conf = Math.round(pc / 2); });
          return { mode: 'picture', matches: a.concat(b2).slice(0, 12), conf: pic.conf, versions: a.length };
        }
        var ms = versionsOf(F, named.name), agree = pic && same(pic.card.name, named.name);
        ms.forEach(function (m) {
          m.conf = Math.max(m.conf || 0, agree && m.card === pic.card ? Math.max(pc, 97) : pc);
          if (numberHit(m.card)) m.conf = Math.max(m.conf, 97);
        });
        return { mode: 'name', matches: ms.slice(0, 12), conf: ms[0].conf, name: named.name, versions: ms.length, agree: agree, fromBack: fromBack, numbered: numberHit(ms[0].card) };
      }
      if (pic && pic.conf >= 60) {
        var vs = versionsOf(F, pic.card.name);
        vs.forEach(function (m) { if (m.conf == null) m.conf = Math.round(pic.conf * 0.6); });
        return { mode: 'picture', matches: vs.slice(0, 12), conf: pic.conf, versions: vs.length };
      }
      return { mode: 'picture', matches: fp, conf: pic ? pic.conf : 0, weak: true };
    }
    function confLevel(p) { return p >= 80 ? 'ok' : p >= 55 ? 'warn' : 'fail'; }
    // Overall confidence: the front photo counts most; missing or weak back and shine photos lower it.
    function gradeConfidence(F, B, Sh) {
      var p = F.quality.penalty || 0, tips = [];
      p += B ? Math.round((B.quality.penalty || 0) * 0.35) : 6;
      p += Sh ? Math.round((Sh.quality.penalty || 0) * 0.35) : 10;
      var TIP = {
        found: 'Lay the card on a plain background that contrasts with it: white for dark cards, black for light ones.',
        contrast: 'Lay the card on a plain background that contrasts with it: white for dark cards, black for light ones.',
        outline: 'Lay the card on a plain background that contrasts with it: white for dark cards, black for light ones.',
        framing: 'Leave a small gap around the card so all four edges are in the photo.',
        resolution: 'Move closer so the card fills the outline.',
        angle: 'Hold the phone flat, straight above the card.',
        focus: 'Hold still so the photo is sharp.',
        glare: 'Avoid direct light on the card, and take it out of its sleeve.',
        light: 'Use brighter, even light.',
        shine: 'In the shine photo, tilt the card until most of it reflects the light.'
      };
      [[F, ''], [B, 'Back photo: '], [Sh, '']].forEach(function (x) {
        if (!x[0]) return;
        x[0].quality.checks.forEach(function (k) {
          if (k.status === 'pass' || !TIP[k.id]) return;
          var t = (k.id === 'shine' ? '' : x[1]) + TIP[k.id];
          if (tips.indexOf(t) < 0 && tips.indexOf(TIP[k.id]) < 0) tips.push(t);
        });
      });
      // a clean card with heavy wear in just one or two spots usually means the background was read as card damage
      var spots = F.corners.concat(F.edges).filter(function (x) { return !x.unmeasured; });
      var lv = spots.map(function (x) { return x.key ? G.cornerLevel(x) : G.edgeLevel(x); });
      var severe = spots.filter(function (x, i) { return lv[i] >= 4; }), clean = lv.filter(function (v) { return v === 0; }).length;
      if (severe.length && severe.length <= 2 && clean >= spots.length - severe.length - 1) {
        p += 15;
        tips.unshift('Heavy wear was found only at the ' + severe.map(function (x) { return x.name.toLowerCase() + (x.key ? ' corner' : ' edge'); }).join(' and ') +
          '. If the card isn\'t damaged there, retake the photo on a background that contrasts with the card.');
      }
      if (!B) tips.push('Add a photo of the back.');
      if (!Sh) tips.push('Add the shine photo so the surface is checked.');
      return { pct: Math.max(5, Math.min(99, 100 - p)), tips: tips };
    }

    function ranked(F) { // fingerprinted cards by closeness to the photo, best first (cached per photo)
      if (!F._ranked) {
        var cards = S.cardList().filter(function (c) { return c.sig; }), pool = [];
        if (cards.length && F.sigs) {
          pool = V.identify(F.sigs, cards, embOn(F) ? 200 : 60).map(function (m) { return m.card; });
          if (embOn(F)) {
            var seen = {}; pool.forEach(function (c) { seen[c.key] = 1; });
            var byKey = S.cards ? S.cards() : null;
            F._emb.list.forEach(function (r) {
              if (seen[r.key]) return;
              var c = byKey ? byKey[r.key] : S.cardList().filter(function (x) { return x.key === r.key; })[0];
              if (c && c.sig) { pool.push(c); seen[r.key] = 1; }
            });
          }
        }
        F._ranked = pool.map(function (c) { return scored(F, c); }).sort(function (x, y) { return y.score - x.score; }).slice(0, 60);
      }
      return F._ranked;
    }
    function identify(F) { return ranked(F).slice(0, 6).map(function (m) { return { card: m.card, distance: m.distance, score: m.score }; }); }
    function F() { return state.front; }
    // How sure a picture match is. A phone photo never matches the website's picture exactly (light, angle, colour),
    // so what shows it's the right card is how far ahead it is of the closest OTHER player.
    function matchConf(m, front) {
      if (m.score == null) return 1;
      var list = front ? ranked(front) : [], rival = null;
      for (var i = 0; i < list.length; i++) if (!same(list[i].card.name, m.card.name)) { rival = list[i].score; break; }
      if (rival == null) rival = m.score - 0.5;
      var lead = Math.max(0, m.score - rival);
      // tested on hard photos: with the AI fingerprint a wrong player led by at most 0.07 (-> under 50%), without it 0.15
      var sep = 1 - Math.exp(-lead / (embOn(front) ? 0.11 : 0.22));
      var close = Math.max(0, Math.min(1, (m.score + 1.2) / 0.8));            // no closer than a random card -> 0
      var q = front && front.quality.confidence != null ? front.quality.confidence : 100;
      return Math.max(1, Math.min(99, Math.round(100 * sep * close * (0.9 + 0.1 * q / 100))));
    }
    // Under 50% sure which card it is: ask for the back, where the name and card number are printed
    function backAsk(cf) {
      var br = state.backRead, busy = (state.ocr && state.ocr.status === 'running') || (state.front && state.front._emb && state.front._emb.status === 'running');
      if (cf >= 50 || busy || (br && br.status === 'running')) return '';
      if (!state.back) return '<div class="back-ask"><p><b>Only ' + cf + '% sure which card this is.</b> Scan the back and I\'ll read its name and card number to confirm it.</p>' +
        '<button class="btn primary" data-backscan>📷 Scan the back</button></div>';
      if (br && br.status === 'done' && !(br.names && br.names.length) && !(br.numbers && br.numbers.length))
        return '<div class="back-ask"><p><b>Couldn\'t read the name or number on the back.</b> Retake it closer, flat and in good light, or pick your card below.</p>' +
          '<button class="btn" data-backscan>📷 Retake the back</button></div>';
      return '';
    }
    function identifyHtml(id, chosen, g) {
      var C = S.COND[g.condition], o = state.ocr, ms = id.matches;
      var br = state.backRead, F0 = state.front;
      var reading = (o && o.status === 'running' ? '<p class="small ocr-note"><span class="dot-spin"></span> Reading the name on the card…</p>' : '') +
        (F0 && F0._emb && F0._emb.status === 'running' ? '<p class="small ocr-note"><span class="dot-spin"></span> Checking the picture against every card…</p>' : '') +
        (br && br.status === 'running' ? '<p class="small ocr-note"><span class="dot-spin"></span> Reading the name and card number on the back…</p>' : '');
      if (!ms.length) {
        return '<section class="panel id-panel"><div class="id-top"><canvas class="id-thumb" data-thumb></canvas><div><small class="muted">Which card?</small>' +
          '<h3>Not recognised yet</h3><p class="muted small">' + (o && o.status === 'running' ? 'Reading the name on the card…' : 'Search for it above, then add it with the condition shown below.') + '</p></div></div>' + reading +
          '<div class="scan-actions"><button class="btn" data-again>📷 Scan another card</button></div></section>';
      }
      var c0 = chosen || ms[0].card, s0 = S.sets()[c0.setKey] || {}, cf = (ms[state.pick] || ms[0]).conf;
      var lead = id.mode === 'number' ? 'Card number read from the ' + (id.fromBack ? 'back of the card' : 'card') + ' and matched to its picture.'
        : id.mode === 'name' && id.fromBack ? 'Name' + (id.numbered ? ' and card number' : '') + ' read from the back of the card.'
        : id.mode === 'name' && id.numbered ? 'Name and card number read from the card.'
        : id.mode === 'name'
        ? (id.agree ? 'Name read from the card and matched to its picture.' : 'Name read from the card.') + (id.versions > 1 ? ' ' + id.versions + ' versions of this player are in the catalogue: check it\'s yours below.' : '')
        : id.weak ? 'Best guess from the picture. Not right? Tap the right card below or search above.'
          : 'Matched to the picture on Complete Cards.' + (id.versions > 1 ? ' Other versions of this player are below.' : '');
      var list = ms.map(function (m, i) {
        var c = m.card, s = S.sets()[c.setKey] || {}, src = S.img(c.sport, c.front);
        return '<button class="match' + (m.card === chosen ? ' on' : '') + '" data-pick="' + i + '">' +
          (src ? '<img src="' + esc(src) + '" alt="" loading="lazy" onerror="this.style.visibility=\'hidden\'">' : '<span class="noimg">No picture</span>') +
          '<span><b>' + esc(c.name) + '</b><small>' + esc(s.name) + ' · #' + esc(c.no) + '</small><small>' + (c.price ? money(c.price) + ' Mint' : 'No price') +
          (m.score != null ? ' · ' + matchConf(m, state.front) + '% match' : '') + '</small></span></button>';
      }).join('');
      var alt = id.mode === 'name' && id.versions > 1 && !id.agree && !id.numbered;
      return '<section class="panel id-panel">' +
        '<div class="id-top"><canvas class="id-thumb" data-thumb></canvas><div>' +
        '<small class="muted">' + (cf >= 50 ? 'This card is' : cf >= 20 ? 'Best guess' : 'Closest card found (probably not yours)') + '</small><h3>' + esc(c0.name) + '</h3>' +
        '<p class="muted small">' + esc(s0.name || '') + ' · #' + esc(c0.no) + '</p>' +
        '<span class="conf-pill ' + confLevel(cf) + '">' + cf + '% sure</span>' +
        '<p class="small muted id-lead">' + esc(lead) + '</p></div></div>' + reading + backAsk(cf) +
        '<div class="scan-actions"><button class="btn primary" id="scanAdd">+ Add to collection<small>as ' + esc(C.name) + '</small></button>' +
        '<button class="btn' + (S.state.wishlist[c0.key] ? ' on' : '') + '" id="scanWish">♥ ' + (S.state.wishlist[c0.key] ? 'On wishlist' : 'Add to wishlist') + '</button>' +
        '<button class="btn" data-again>📷 Scan another card</button></div>' +
        '<div class="site-note" data-sitenote hidden></div>' +
        '<p class="small scan-links"><a target="_blank" rel="noopener" href="' + esc(S.links.card(c0)) + '">View on Complete Cards ↗</a> · ' +
        '<a target="_blank" rel="noopener" href="' + esc(S.links.sell()) + '">Sell it to Complete Cards ↗</a></p>' +
        (c0.price ? '<p class="muted small">Estimated value in this condition: <b>' + money(c0.price * C.factor) + '</b> (Mint ' + money(c0.price) + ')</p>' : '') +
        (ms.length > 1 ? '<details class="alt"' + (alt ? ' open' : '') + '><summary>' + (alt ? 'Pick your version (' + ms.length + ')' : id.weak ? 'Not this card? Other matches (' + (ms.length - 1) + ')' : 'Other versions of this player (' + (ms.length - 1) + ')') + '</summary><div class="matches">' + list + '</div></details>' : '') +
        '</section>';
    }

    function pct(r) { var a = Math.round(r * 100); return a + '/' + (100 - a); }
    function sideDetail(r, label) {
      var c = r.centring;
      return '<div class="panel"><h3>' + label + '</h3>' +
        '<div class="scan-detail"><canvas data-canvas="' + r.side + '"></canvas><div>' +
        '<h4>Centring</h4>' + (c.borderless ? '<p class="muted small">No printed border on this side, so centring can\'t be measured and doesn\'t count toward the grade.</p>'
          : '<div class="kv"><span>Left / right</span><b>' + pct(c.lr) + '</b></div><div class="kv"><span>Top / bottom</span><b>' + pct(c.tb) + '</b></div>' +
          '<div class="kv"><span>Borders (mm)</span><b>L ' + c.mm.left.toFixed(1) + ' · R ' + c.mm.right.toFixed(1) + ' · T ' + c.mm.top.toFixed(1) + ' · B ' + c.mm.bottom.toFixed(1) + '</b></div>' +
          '') +
        '<h4>Corners</h4><div class="corner-grid" data-corners="' + r.side + '"></div>' +
        '<h4>Edges</h4>' + r.edges.map(function (e) {
          var bits = [];
          if (e.chipMm2 > 0.01) bits.push(e.chipMm2.toFixed(2) + ' mm² chipped');
          if (e.whiteMm2 > 0.01) bits.push(e.whiteMm2.toFixed(2) + ' mm² whitening');
          return '<div class="kv"><span>' + e.name + '</span><b>' + esc(G.WEAR[G.edgeLevel(e)]) + (bits.length ? ' <small class="muted">' + bits.join(', ') + '</small>' : '') + '</b></div>';
        }).join('') +
        '</div></div></div>';
    }
    function detailHtml(F, B, Sh) {
      return sideDetail(F, 'Front') + (B ? sideDetail(B, 'Back') : '') +
        (Sh ? '<div class="panel"><h3>Surface</h3><div class="scan-detail"><canvas data-canvas="shine"></canvas><div>' +
          '<div class="kv"><span>Checked in the reflection</span><b>' + Math.round(Sh.surface.coverage * 100) + '% of the card</b></div>' +
          '<div class="kv"><span>Scratches or creases</span><b>' + Sh.surface.lines + '</b></div>' +
          '<div class="kv"><span>Dents, spots or marks</span><b>' + Sh.surface.specks + '</b></div>' +
          '<div class="kv"><span>Result</span><b>' + esc(G.SURF[G.surfaceClass(Sh.surface)]) + '</b></div>' +
          '<p class="muted small">Marks found are boxed in red on the photo.</p></div></div></div>' : '');
    }

    function drawCard(canvas, r) {
      if (!canvas) return;
      var rect = r.rect, src = toCanvas(rect.img), maxW = 360, f = maxW / src.width;
      canvas.width = maxW; canvas.height = Math.round(src.height * f);
      var x = canvas.getContext('2d'); x.drawImage(src, 0, 0, canvas.width, canvas.height);
      var m = rect.m * f, W = rect.W * f, H = rect.H * f, c = r.centring;
      x.lineWidth = 1.5; x.strokeStyle = '#38bdf8'; x.strokeRect(m, m, W, H);
      if (!c.borderless) {
        x.strokeStyle = '#fb923c'; x.setLineDash([4, 3]);
        x.strokeRect(m + c.px.left * f, m + c.px.top * f, W - (c.px.left + c.px.right) * f, H - (c.px.top + c.px.bottom) * f);
        x.setLineDash([]);
      }
      x.fillStyle = '#ef4444';
      r.edges.forEach(function (e) {
        e.marks.forEach(function (mk) {
          var t = mk[0], d = mk[1], px, py;
          if (e.side === 'left') { px = rect.m + d; py = rect.m + t; } else if (e.side === 'right') { px = rect.m + rect.W - 1 - d; py = rect.m + t; }
          else if (e.side === 'top') { px = rect.m + t; py = rect.m + d; } else { px = rect.m + t; py = rect.m + rect.H - 1 - d; }
          x.fillRect(px * f - 1, py * f - 1, 2, 2);
        });
      });
      x.strokeStyle = '#ef4444'; x.lineWidth = 2;
      r.corners.forEach(function (k) {
        if (G.cornerLevel(k) === 0) return;
        var s = k.size * f, cx = k.key === 'tl' || k.key === 'bl' ? m : m + W - s, cy = k.key === 'tl' || k.key === 'tr' ? m : m + H - s;
        x.strokeRect(cx, cy, s, s);
      });
    }
    function drawCorners(el, r) {
      if (!el) return;
      var rect = r.rect, IW = rect.img.width, d = rect.img.data;
      el.innerHTML = '';
      r.corners.forEach(function (k) {
        var s = k.size, c = document.createElement('canvas'); c.width = s; c.height = s;
        var x = c.getContext('2d'), id = x.createImageData(s, s);
        var flipX = !(k.key === 'tl' || k.key === 'bl'), flipY = !(k.key === 'tl' || k.key === 'tr');
        for (var v = 0; v < s; v++) for (var u = 0; u < s; u++) {
          var xx = flipX ? rect.m + rect.W - 1 - u : rect.m + u, yy = flipY ? rect.m + rect.H - 1 - v : rect.m + v;
          var ou = flipX ? s - 1 - u : u, ov = flipY ? s - 1 - v : v; // keep the corner's real orientation
          var p = (yy * IW + xx) * 4, q = (ov * s + ou) * 4;
          id.data[q] = d[p]; id.data[q + 1] = d[p + 1]; id.data[q + 2] = d[p + 2]; id.data[q + 3] = 255;
        }
        k.cells.forEach(function (cell) {
          var ou = flipX ? s - 1 - cell[0] : cell[0], ov = flipY ? s - 1 - cell[1] : cell[1], q = (ov * s + ou) * 4;
          if (cell[2] === 'white') { id.data[q] = 250; id.data[q + 1] = 204; id.data[q + 2] = 21; }
          else { id.data[q] = 239; id.data[q + 1] = 68; id.data[q + 2] = 68; }
        });
        x.putImageData(id, 0, 0);
        var fig = document.createElement('figure'); c.className = 'corner-zoom'; fig.appendChild(c);
        var cap = document.createElement('figcaption'), bits = [];
        if (k.shapeMm2 > 0.01) bits.push(k.shapeMm2.toFixed(2) + ' mm² worn');
        if (k.whiteMm2 > 0.01) bits.push(k.whiteMm2.toFixed(2) + ' mm² white');
        cap.innerHTML = '<b>' + esc(k.name) + '</b><br><small>' + esc(G.WEAR[G.cornerLevel(k)]) + (bits.length ? ' (' + bits.join(', ') + ')' : '') + '</small>';
        fig.appendChild(cap); el.appendChild(fig);
      });
    }
    function drawShine(canvas, r) {
      if (!canvas) return;
      var card = toCanvas(V.rectCardRegion(r.rect)), maxW = 360, f = maxW / card.width;
      canvas.width = maxW; canvas.height = Math.round(card.height * f);
      var x = canvas.getContext('2d'); x.drawImage(card, 0, 0, canvas.width, canvas.height);
      var ins = r.surface.inset * canvas.width, iw = canvas.width - 2 * ins, ih = canvas.height - 2 * ins;
      x.strokeStyle = '#ef4444'; x.lineWidth = 2;
      r.surface.marks.forEach(function (mk) {
        x.strokeRect(ins + mk.x0 * iw - 3, ins + mk.y0 * ih - 3, (mk.x1 - mk.x0) * iw + 6, (mk.y1 - mk.y0) * ih + 6);
      });
    }
  }

  window.Grader = { mount: mount };
})();
