/* Complete Cards app: views and routing. */
(function () {
  'use strict';
  var S = window.Store;
  var view = document.getElementById('view');
  var modal = document.getElementById('modal');

  // ---------- helpers ----------
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  var fmt = new Intl.NumberFormat('en-AU', { style: 'currency', currency: 'AUD' });
  function money(n) { return fmt.format(n || 0); }
  function signed(n) { return (n > 0 ? '+' : n < 0 ? '−' : '') + fmt.format(Math.abs(n || 0)); }
  function sportName(id) { return S.SPORT_NAMES[id] || id; }
  // Every buy/sell/view action opens the matching page on completecards.com.au.
  function cc(href, label, cls) { return '<a class="' + (cls || 'btn') + '" target="_blank" rel="noopener" href="' + esc(href) + '">' + label + ' ↗</a>'; }
  function toast(msg) {
    var t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove('show'); }, 2200);
  }
  window.App = { toast: toast };
  function download(name, text, type) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: type || 'text/plain' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }
  function copy(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast('Copied'); }, function () { fallbackCopy(text); });
    } else fallbackCopy(text);
  }
  function fallbackCopy(text) {
    var ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); toast('Copied'); } catch (e) { toast('Could not copy'); }
    ta.remove();
  }
  function imgTag(card, size, cls) {
    var src = S.img(card.sport, card.front, size);
    return src
      ? '<img class="' + (cls || 'cimg') + '" src="' + esc(src) + '" alt="' + esc(card.name) + '" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement(\'div\'),{className:\'' + (cls || 'cimg') + ' noimg\',textContent:\'No image\'}))">'
      : '<div class="' + (cls || 'cimg') + ' noimg">No image</div>';
  }
  function progressBar(p) {
    return '<div class="bar" role="progressbar" aria-valuenow="' + Math.round(p.pct * 100) + '" aria-valuemin="0" aria-valuemax="100"><span style="width:' + (p.pct * 100).toFixed(1) + '%"></span></div>';
  }
  function sparkline(series, w, h) {
    w = w || 320; h = h || 70;
    if (series.length < 2) return '<p class="muted small">Your value history builds up day by day as you use the app.</p>';
    var vals = series.map(function (p) { return p.value; });
    var min = Math.min.apply(null, vals), max = Math.max.apply(null, vals), span = max - min || 1;
    var pts = series.map(function (p, i) {
      return (i / (series.length - 1) * (w - 4) + 2).toFixed(1) + ',' + (h - 4 - (p.value - min) / span * (h - 8)).toFixed(1);
    });
    var up = vals[vals.length - 1] >= vals[0];
    return '<svg class="spark ' + (up ? 'up' : 'down') + '" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none" role="img" aria-label="Collection value over time">' +
      '<polyline points="' + pts.join(' ') + '"/></svg>' +
      '<div class="spark-axis"><span>' + esc(series[0].date) + '</span><span>' + esc(series[series.length - 1].date) + '</span></div>';
  }

  // Set names without the part every set of that sport and year shares ("2026 NRL Select League Heroes - Base" -> "Base")
  var prefixCache = {};
  function setPrefix(sport, year) {
    var k = sport + '/' + year;
    if (prefixCache[k] == null) {
      var names = S.setList().filter(function (x) { return x.sport === sport && x.year === year; }).map(function (x) { return x.name; }), pre = names[0] || '';
      names.forEach(function (n) { while (pre && n.indexOf(pre) !== 0) pre = pre.slice(0, -1); });
      pre = names.length > 1 ? pre.replace(/[^\s-]*$/, '') : ''; // whole words only
      prefixCache[k] = pre;
    }
    return prefixCache[k];
  }
  function shortSet(s) {
    if (!s) return '';
    var pre = setPrefix(s.sport, s.year), rest = pre && s.name.indexOf(pre) === 0 ? s.name.slice(pre.length).replace(/^[\s-]+/, '') : '';
    return rest || s.name;
  }
  function familyName(s) { var pre = setPrefix(s.sport, s.year).replace(/[\s-]+$/, ''); return pre || (s.year + ' ' + sportName(s.sport)); }
  // a compact card row (collection and wishlist): picture, name, set and number, then the row's own controls
  function cardRow(c, right, extra) {
    var s = S.sets()[c.setKey];
    return '<div class="crow" data-card="' + esc(c.key) + '"><a href="#/card/' + esc(c.sport) + '/' + esc(c.id) + '">' + imgTag(c, 'small', 'mini') + '</a>' +
      '<div class="crow-main"><a class="crow-name" href="#/card/' + esc(c.sport) + '/' + esc(c.id) + '">' + esc(c.name) + '</a>' +
      '<small class="muted ellipsis">' + esc(shortSet(s)) + ' · #' + esc(c.no) + '</small>' + (extra || '') + '</div>' +
      '<div class="crow-side">' + right + '</div></div>';
  }
  // long lists of tiles show 40 at a time
  var pageLimit = 40;
  function pagedTiles(list) {
    return '<div class="tiles">' + list.slice(0, pageLimit).map(tile).join('') + '</div>' +
      (list.length > pageLimit ? '<div class="more-row"><button class="btn" data-more>Show more (' + (list.length - pageLimit) + ' left)</button></div>' : '');
  }
  function counts() {
    var t = S.totals(), w = Object.keys(S.state.wishlist).filter(function (k) { return S.cards()[k]; }).length;
    [['collection', t.count], ['wishlist', w]].forEach(function (x) {
      var el = document.querySelector('[data-count="' + x[0] + '"]'); if (!el) return;
      el.hidden = !x[1]; el.textContent = x[1] > 99 ? '99+' : x[1];
    });
  }

  // ---------- card tile ----------
  function tile(card) {
    var owned = S.ownedQty(card.key), wished = !!S.state.wishlist[card.key];
    return '<article class="tile' + (owned ? ' owned' : '') + '" data-card="' + esc(card.key) + '">' +
      '<a href="#/card/' + esc(card.sport) + '/' + esc(card.id) + '" class="tile-img">' + imgTag(card) +
      (owned ? '<span class="badge own">×' + owned + '</span>' : '') + '</a>' +
      '<div class="tile-body"><small class="muted">#' + esc(card.no) + '</small>' +
      '<a href="#/card/' + esc(card.sport) + '/' + esc(card.id) + '" class="tile-name">' + esc(card.name) + '</a>' +
      '<small class="muted ellipsis">' + esc(card.team) + '</small>' +
      '<div class="tile-foot"><b>' + (card.price ? money(card.price) : '<span class="muted">No price</span>') + '</b>' +
      (card.stock === 'in' ? '<span class="pill ok">In stock</span>' : '<span class="pill">Out</span>') + '</div>' +
      '<div class="tile-actions"><button class="btn sm" data-act="add">+ Add</button>' +
      cc(S.links.card(card), card.stock === 'in' ? 'Buy' : 'View', 'btn sm' + (card.stock === 'in' ? ' buy' : '')) +
      '<button class="btn sm icon' + (wished ? ' on' : '') + '" data-act="wish" aria-label="Wishlist" title="Wishlist">♥</button></div>' +
      '</div></article>';
  }
  function bindTiles(root) {
    root.querySelectorAll('.tile [data-act]').forEach(function (b) {
      b.onclick = function (e) {
        e.preventDefault();
        var key = b.closest('[data-card]').dataset.card;
        if (b.dataset.act === 'add') openAdd(key);
        if (b.dataset.act === 'wish') { S.toggleWish(key); toast(S.state.wishlist[key] ? 'Added to wishlist' : 'Removed from wishlist'); render(); }
      };
    });
  }

  // ---------- modal: add to collection ----------
  function openAdd(cardKey, presetCond) {
    var c = S.cards()[cardKey]; if (!c) return;
    var s = S.sets()[c.setKey] || {};
    modal.innerHTML =
      '<div class="sheet" role="dialog" aria-modal="true" aria-labelledby="addTitle">' +
      '<div class="sheet-head">' + imgTag(c, 'small', 'mini') + '<div><h2 id="addTitle">' + esc(c.name) + '</h2><small class="muted">' + esc(s.name) + ' · #' + esc(c.no) + '</small></div></div>' +
      '<label>Condition<select id="aCond">' + S.CONDITIONS.map(function (k) {
        return '<option value="' + k.id + '"' + (k.id === (presetCond || 'M') ? ' selected' : '') + '>' + '★'.repeat(k.stars) + ' ' + esc(k.name) + ' (' + k.range + ' of Mint)</option>';
      }).join('') + '</select></label>' +
      '<div class="row2"><label>Quantity<input id="aQty" type="number" min="1" value="1" inputmode="numeric"></label>' +
      '<label>Price paid each (AUD)<input id="aPaid" type="number" min="0" step="0.01" placeholder="Optional" inputmode="decimal"></label></div>' +
      '<label>Note<input id="aNote" placeholder="Optional, e.g. signed at a show"></label>' +
      '<p class="muted small">Estimated value: <b id="aVal"></b>, based on the Complete Cards price of ' + money(c.price) + '.</p>' +
      '<div class="sheet-actions"><button class="btn" data-close>Cancel</button><a class="btn" href="#/grade">Not sure? Pre-grade it</a><button class="btn primary" id="aSave">Add to collection</button></div>' +
      '</div>';
    modal.hidden = false;
    function val() {
      var cond = modal.querySelector('#aCond').value, q = Math.max(1, +modal.querySelector('#aQty').value || 1);
      modal.querySelector('#aVal').textContent = money(c.price * S.COND[cond].factor * q);
    }
    modal.querySelector('#aCond').onchange = val; modal.querySelector('#aQty').oninput = val; val();
    modal.querySelector('#aSave').onclick = function () {
      S.addCard(cardKey, modal.querySelector('#aCond').value, Math.max(1, Math.floor(+modal.querySelector('#aQty').value || 1)),
        +modal.querySelector('#aPaid').value || 0, modal.querySelector('#aNote').value.trim());
      closeModal(); toast('Added to your collection'); render();
    };
    modal.querySelector('[data-close]').onclick = closeModal;
    modal.querySelector('#aCond').focus();
  }
  function closeModal() { modal.hidden = true; modal.innerHTML = ''; }
  modal.addEventListener('click', function (e) { if (e.target === modal) closeModal(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !modal.hidden) closeModal(); });

  // ---------- views ----------
  function home() {
    var t = S.totals();
    var started = S.setsStarted().map(function (s) { return { s: s, p: S.setProgress(s.key) }; })
      .sort(function (a, b) { return b.p.pct - a.p.pct; }).slice(0, 3);
    var recent = S.collectionItems().filter(function (i) { return i.card; })
      .sort(function (a, b) { return b.h.added - a.h.added; }).slice(0, 6);
    var wl = Object.keys(S.state.wishlist).map(function (k) { return S.cards()[k]; }).filter(Boolean);
    var wishIn = wl.filter(function (c) { return c.stock === 'in'; });
    var feat = S.sets()['nrl/2026/2026-nrl-select-league-heroes-golden-treasure'];
    return '<a class="scan-cta" href="#/grade"><span class="scan-cta-ic">◎</span><span><b>Scan a card</b><small>Take a photo to identify it and grade its condition</small></span><span class="scan-cta-go">›</span></a>' +
      '<div class="mine">' +
      '<a class="mine-box" href="#/collection"><small>My collection</small><b>' + t.count + ' card' + (t.count === 1 ? '' : 's') + '</b><span>' + money(t.value) + ' value</span></a>' +
      '<a class="mine-box wish" href="#/wishlist"><small>My wishlist</small><b>' + wl.length + ' card' + (wl.length === 1 ? '' : 's') + '</b><span>' + (wl.length ? wishIn.length + ' in stock now' : 'Tap ♥ on a card') + '</span></a></div>' +
      (recent.length ? '<h2 class="sec">Recently added <a href="#/collection" class="more">See all</a></h2><div class="hscroll">' + recent.map(function (i) {
        var c = i.card; return '<a class="hcard" href="#/card/' + esc(c.sport) + '/' + esc(c.id) + '">' + imgTag(c, 'small') + '<small>' + esc(c.name) + '</small></a>';
      }).join('') + '</div>' : '') +
      (started.length ? '<h2 class="sec">Your sets <a href="#/collection/sets" class="more">All sets</a></h2><div class="setgrid">' + started.map(setCard).join('') + '</div>' : '') +
      (feat ? '<section class="feature"><div class="feature-text"><small class="eyebrow">New release</small><h2>2026 NRL<br><span>League Heroes</span></h2><p>Golden Treasure: ' + feat.total + ' gold parallels numbered to 80.</p>' +
        '<div class="btnrow"><a class="btn primary" href="#/set/' + esc(feat.sport) + '/' + esc(feat.year) + '/' + esc(feat.slug) + '">Track the set</a>' + cc(S.links.set(feat), 'Shop now', 'btn ghost') + '</div></div>' +
        '<div class="feature-cards" aria-hidden="true"><img src="img/feature-1.jpg" alt=""><img src="img/feature-2.jpg" alt=""><img src="img/feature-3.jpg" alt=""></div></section>' : '') +
      (!recent.length ? '<div class="empty">Nothing in your collection yet. Scan a card, search above or <a href="#/browse">browse the catalogue</a>.</div>' : '');
  }

  function setCard(x) {
    var s = x.s, p = x.p;
    return '<a class="setcard" href="#/set/' + esc(s.sport) + '/' + esc(s.year) + '/' + esc(s.slug) + '">' +
      (s.thumb ? '<img src="' + esc(S.img(s.sport, s.thumb)) + '" alt="" loading="lazy">' : '<div class="noimg">No image</div>') +
      '<div><b>' + esc(shortSet(s)) + '</b><small class="muted">' + p.owned + ' of ' + p.total + ' owned · ' + Math.round(p.pct * 100) + '%</small>' + progressBar(p) + '</div></a>';
  }

  function browse(parts) {
    var sport = parts[1], year = parts[2];
    var list = S.setList();
    if (!sport) {
      var sports = {};
      list.forEach(function (s) { (sports[s.sport] = sports[s.sport] || { sets: 0, cards: 0 }); sports[s.sport].sets++; sports[s.sport].cards += S.cardsBySet(s.key).length; });
      return '<div class="sethead"><h1>Browse</h1><div class="btnrow">' + cc(S.links.shop(), 'Shop all cards on Complete Cards') + '</div></div><div class="choices">' + Object.keys(sports).sort().map(function (k) {
        return '<a class="choice" href="#/browse/' + esc(k) + '"><b>' + esc(sportName(k)) + '</b><small>' + sports[k].sets + ' sets · ' + sports[k].cards.toLocaleString() + ' cards</small></a>';
      }).join('') + '</div>';
    }
    if (!year) {
      var years = {};
      list.filter(function (s) { return s.sport === sport; }).forEach(function (s) { years[s.year] = (years[s.year] || 0) + 1; });
      return crumbs([['Browse', '#/browse'], [sportName(sport)]]) + '<div class="sethead"><h1>' + esc(sportName(sport)) + '</h1><div class="btnrow">' + cc(S.links.sport(sport), 'Shop ' + esc(sportName(sport)) + ' on Complete Cards') + '</div></div><div class="choices">' +
        Object.keys(years).sort().reverse().map(function (y) {
          return '<a class="choice" href="#/browse/' + esc(sport) + '/' + esc(y) + '"><b>' + esc(y) + '</b><small>' + years[y] + ' sets</small></a>';
        }).join('') + '</div>';
    }
    var inYear = list.filter(function (s) { return s.sport === sport && s.year === year; });
    var releases = {};
    inYear.forEach(function (s) { (releases[s.release] = releases[s.release] || []).push(s); });
    return crumbs([['Browse', '#/browse'], [sportName(sport), '#/browse/' + sport], [year]]) +
      '<div class="sethead"><h1>' + esc(sportName(sport)) + ' ' + esc(year) + '</h1><div class="btnrow">' + cc(S.links.year(sport, year), 'Shop ' + esc(year) + ' on Complete Cards') + '</div></div>' +
      Object.keys(releases).map(function (r) {
        return '<h2 class="sec">' + esc(familyName(releases[r][0]) || r) + '</h2><div class="setgrid">' + releases[r].map(function (s) { return setCard({ s: s, p: S.setProgress(s.key) }); }).join('') + '</div>';
      }).join('');
  }

  function crumbs(list) {
    return '<nav class="crumbs">' + list.map(function (c) { return c[1] ? '<a href="' + esc(c[1]) + '">' + esc(c[0]) + '</a>' : '<span>' + esc(c[0]) + '</span>'; }).join(' › ') + '</nav>';
  }

  var setFilter = 'all', setLayout = null;
  function setView(parts) {
    var key = parts[1] + '/' + parts[2] + '/' + parts[3];
    var s = S.sets()[key];
    if (!s) return '<div class="empty">That set isn\'t in the catalogue on this device.</div>';
    var all = S.cardsBySet(key), p = S.setProgress(key);
    var shown = all.filter(function (c) {
      var o = S.ownedQty(c.key) > 0;
      return setFilter === 'all' || (setFilter === 'owned' && o) || (setFilter === 'missing' && !o) || (setFilter === 'instock' && !o && c.stock === 'in');
    });
    var fav = !!S.state.favourites[key];
    var body, layout = setLayout || (all.length > 40 ? 'list' : 'grid'); // big sets open as a checklist
    if (layout === 'list') {
      body = '<div class="table-wrap"><table class="ctable"><thead><tr><th>Have</th><th>No.</th><th>Name</th><th class="hide-sm">Team</th><th>Price</th><th class="hide-sm">Stock</th><th></th></tr></thead><tbody>' +
        shown.slice(0, pageLimit + 20).map(function (c) {
          var q = S.ownedQty(c.key);
          return '<tr data-card="' + esc(c.key) + '" class="' + (q ? 'owned' : '') + '"><td><div class="stepper"><button data-act="minus" aria-label="Remove one">−</button><span>' + q + '</span><button data-act="plus" aria-label="Add one">+</button></div></td>' +
            '<td>' + esc(c.no) + '</td><td><a href="#/card/' + esc(c.sport) + '/' + esc(c.id) + '">' + esc(c.name) + '</a></td><td class="hide-sm">' + esc(c.team) + '</td><td>' + money(c.price) + '</td>' +
            '<td class="hide-sm">' + (c.stock === 'in' ? '<span class="pill ok">In</span>' : '<span class="pill">Out</span>') + '</td>' +
            '<td class="nowrap"><button class="btn sm icon' + (S.state.wishlist[c.key] ? ' on' : '') + '" data-act="wish" aria-label="Wishlist">♥</button> ' +
            cc(S.links.card(c), c.stock === 'in' ? 'Buy' : 'View', 'btn sm' + (c.stock === 'in' ? ' buy' : '')) + '</td></tr>';
        }).join('') + '</tbody></table></div>' +
        (shown.length > pageLimit + 20 ? '<div class="more-row"><button class="btn" data-more>Show more (' + (shown.length - pageLimit - 20) + ' left)</button></div>' : '');
    } else {
      body = pagedTiles(shown);
    }
    return crumbs([['Browse', '#/browse'], [sportName(s.sport), '#/browse/' + s.sport], [s.year, '#/browse/' + s.sport + '/' + s.year], [shortSet(s)]]) +
      '<div class="sethead"><div><small class="muted">' + esc(familyName(s)) + '</small><h1>' + esc(shortSet(s)) + '</h1>' +
      '<p class="muted">' + p.owned + ' of ' + p.total + ' owned · ' + p.missingInStock + ' missing in stock (about ' + money(p.missingValue) + ')</p>' +
      progressBar(p) + '</div>' +
      '<div class="btnrow"><button class="btn' + (fav ? ' on' : '') + '" id="favSet">' + (fav ? '★ Tracking' : '☆ Track this set') + '</button>' +
      '<button class="btn" id="copyMissing">Copy missing list</button>' +
      cc(S.links.set(s), 'Buy missing cards', 'btn primary') + '</div></div>' +
      '<div class="toolbar"><div class="seg">' + [['all', 'All'], ['owned', 'Have'], ['missing', 'Need'], ['instock', 'Need · in stock']].map(function (f) {
        return '<button data-filter="' + f[0] + '" class="' + (setFilter === f[0] ? 'on' : '') + '">' + f[1] + '</button>';
      }).join('') + '</div><div class="seg">' + [['grid', 'Grid'], ['list', 'Checklist']].map(function (f) {
        return '<button data-layout="' + f[0] + '" class="' + (layout === f[0] ? 'on' : '') + '">' + f[1] + '</button>';
      }).join('') + '</div></div>' +
      (shown.length ? body : '<div class="empty">No cards match this filter.</div>');
  }
  function bindSet(parts) {
    var key = parts[1] + '/' + parts[2] + '/' + parts[3], s = S.sets()[key];
    if (!s) return;
    view.querySelectorAll('[data-filter]').forEach(function (b) { b.onclick = function () { setFilter = b.dataset.filter; render(); }; });
    view.querySelectorAll('[data-layout]').forEach(function (b) { b.onclick = function () { setLayout = b.dataset.layout; render(); }; });
    view.querySelector('#favSet').onclick = function () { S.toggleFavSet(key); render(); };
    view.querySelector('#copyMissing').onclick = function () {
      var miss = S.cardsBySet(key).filter(function (c) { return !S.ownedQty(c.key); });
      copy(s.name + ' — missing ' + miss.length + ' cards\n' + miss.map(function (c) { return '#' + c.no + ' ' + c.name + ' (' + c.team + ')'; }).join('\n'));
    };
    view.querySelectorAll('tr[data-card] [data-act]').forEach(function (b) {
      b.onclick = function () {
        var k = b.closest('[data-card]').dataset.card;
        if (b.dataset.act === 'plus') S.addCard(k, 'M', 1, 0, '');
        if (b.dataset.act === 'minus') S.removeOne(k);
        if (b.dataset.act === 'wish') S.toggleWish(k);
        render();
      };
    });
  }

  function cardView(parts) {
    var key = parts[1] + ':' + parts[2], c = S.cards()[key];
    if (!c) return '<div class="empty">That card isn\'t in the catalogue on this device.</div>';
    var s = S.sets()[c.setKey], hs = S.holdings(key);
    var back = c.back ? S.img(c.sport, c.back, 'large') : '';
    return crumbs([['Browse', '#/browse'], [sportName(c.sport), '#/browse/' + c.sport], [c.year, '#/browse/' + c.sport + '/' + c.year], [shortSet(s), '#/set/' + s.sport + '/' + s.year + '/' + s.slug], ['#' + c.no]]) +
      '<div class="carddetail"><div class="pics">' + imgTag(c, 'large', 'bigimg') + (back ? '<img class="bigimg" src="' + esc(back) + '" alt="Back of card" loading="lazy">' : '') + '</div>' +
      '<div class="info"><h1>' + esc(c.name) + '</h1><p class="muted">' + esc(c.team) + ' · ' + esc(s.name) + ' · #' + esc(c.no) + '</p>' +
      '<div class="pricebox"><div><small>Complete Cards price</small><b>' + (c.price ? money(c.price) : 'Not priced yet') + '</b></div><div>' +
      (c.stock === 'in' ? '<span class="pill ok">In stock' + (c.qty ? ' · ' + c.qty + ' available' : '') + '</span>' : '<span class="pill">Out of stock</span>') + '</div></div>' +
      '<div class="btnrow"><button class="btn primary" id="cAdd">+ Add to collection</button><button class="btn' + (S.state.wishlist[key] ? ' on' : '') + '" id="cWish">♥ ' + (S.state.wishlist[key] ? 'On wishlist' : 'Add to wishlist') + '</button>' +
      '</div><div class="btnrow">' + cc(S.links.card(c), c.stock === 'in' ? 'Buy on Complete Cards' : 'View on Complete Cards', 'btn ' + (c.stock === 'in' ? 'primary' : '')) +
      cc(S.links.set(s), 'Shop this set') + (S.ownedQty(key) ? cc(S.links.sell(), 'Sell this card to Complete Cards') : '') + '</div>' +
      '<h3>Value by condition <small class="muted">(' + cc(S.links.condition(), 'condition guide', '') + ')</small></h3><table class="ctable compact"><tbody>' + S.CONDITIONS.map(function (k) {
        return '<tr><td>' + '★'.repeat(k.stars) + '</td><td>' + esc(k.name) + '</td><td>' + k.range + '</td><td><b>' + money(c.price * k.factor) + '</b></td></tr>';
      }).join('') + '</tbody></table>' +
      '<h3>In your collection</h3>' + (hs.length ? '<table class="ctable compact"><thead><tr><th>Condition</th><th>Qty</th><th>Paid</th><th>Value</th><th></th></tr></thead><tbody>' + hs.map(function (h, i) {
        return '<tr><td>' + esc(S.COND[h.cond].name) + (h.note ? '<br><small class="muted">' + esc(h.note) + '</small>' : '') + '</td><td>' + h.qty + '</td><td>' + (h.paid ? money(h.paid) : '—') + '</td><td>' + money(S.holdingValue(c, h)) + '</td>' +
          '<td><button class="btn sm" data-del="' + i + '">Remove</button></td></tr>';
      }).join('') + '</tbody></table>' : '<p class="muted">You don\'t have this card yet.</p>') +
      '</div></div>';
  }
  function bindCard(parts) {
    var key = parts[1] + ':' + parts[2];
    if (!S.cards()[key]) return;
    view.querySelector('#cAdd').onclick = function () { openAdd(key); };
    view.querySelector('#cWish').onclick = function () { S.toggleWish(key); render(); };
    view.querySelectorAll('[data-del]').forEach(function (b) {
      b.onclick = function () { var l = S.holdings(key).slice(); l.splice(+b.dataset.del, 1); S.setHoldings(key, l); render(); };
    });
  }

  var colSort = 'value', colQuery = '';
  function myTabs(on) {
    var t = S.totals(), w = Object.keys(S.state.wishlist).filter(function (k) { return S.cards()[k]; }).length, sets = S.setsStarted().length;
    return '<div class="seg mytabs">' + [['collection', 'Collection', t.count], ['collection/sets', 'Sets', sets], ['wishlist', 'Wishlist', w]].map(function (x) {
      return '<a href="#/' + x[0] + '" class="' + (on === x[0] ? 'on' : '') + '">' + x[1] + ' <span class="n">' + x[2] + '</span></a>';
    }).join('') + '</div>';
  }
  function collection() {
    var t = S.totals(), ch = S.dailyChange();
    var items = S.collectionItems().filter(function (i) {
      return !colQuery || (i.card && i.card.search.indexOf(colQuery.toLowerCase()) >= 0);
    });
    items.sort(function (a, b) {
      if (colSort === 'value') return b.value - a.value;
      if (colSort === 'recent') return b.h.added - a.h.added;
      if (colSort === 'name') return ((a.card || {}).name || '').localeCompare((b.card || {}).name || '');
      if (colSort === 'set') return ((a.card || {}).setKey || '').localeCompare((b.card || {}).setKey || '') || String((a.card || {}).no).localeCompare(String((b.card || {}).no), undefined, { numeric: true });
      return 0;
    });
    var gain = t.paid ? t.value - t.paid : null, hist = S.historySeries();
    return '<h1>My cards</h1>' + myTabs('collection') +
      '<div class="sumline"><div><small>Value</small><b>' + money(t.value) + '</b></div><div><small>Cards</small><b>' + t.count + '</b></div>' +
      (ch ? '<div><small>Change</small><b class="' + (ch.amount < 0 ? 'down' : 'up') + '">' + signed(ch.amount) + '</b></div>' : '') +
      (gain != null ? '<div><small>Gain</small><b class="' + (gain < 0 ? 'down' : 'up') + '">' + signed(gain) + '</b></div>' : '') + '</div>' +
      (hist.length >= 2 ? '<div class="panel">' + sparkline(hist, 600, 70) + '</div>' : '') +
      (t.count ? '<div class="toolbar"><input id="colQ" type="search" placeholder="Filter" value="' + esc(colQuery) + '">' +
      '<select id="colSort" aria-label="Sort">' + [['value', 'Highest value'], ['recent', 'Recently added'], ['name', 'Name'], ['set', 'Set & number']].map(function (o) {
        return '<option value="' + o[0] + '"' + (colSort === o[0] ? ' selected' : '') + '>' + o[1] + '</option>';
      }).join('') + '</select><a class="btn" href="#/sell">Sell</a></div>' : '') +
      (items.length ? '<div class="crows">' +
        items.map(function (i) {
          var c = i.card;
          if (!c) return '<p class="muted small">A card that\'s no longer in the catalogue (' + esc(i.key) + ')</p>';
          return cardRow(c, '<b>' + money(i.value) + '</b><button class="btn sm icon" data-rm="' + esc(i.key) + '" data-i="' + i.index + '" aria-label="Remove" title="Remove">✕</button>',
            '<span class="crow-ctl"><select data-cond="' + esc(i.key) + '" data-i="' + i.index + '" aria-label="Condition">' + S.CONDITIONS.map(function (k) { return '<option value="' + k.id + '"' + (k.id === i.h.cond ? ' selected' : '') + '>' + esc(k.name) + '</option>'; }).join('') + '</select>' +
            '<input class="qty" type="number" min="0" value="' + i.h.qty + '" data-qty="' + esc(i.key) + '" data-i="' + i.index + '" aria-label="Quantity"></span>');
        }).join('') + '</div>'
        : '<div class="empty">' + (colQuery ? 'No cards match.' : 'No cards yet. <a href="#/grade">Scan a card</a>, search above or <a href="#/browse">browse</a> and tap + Add.') + '</div>');
  }
  function bindCollection() {
    var q = view.querySelector('#colQ');
    if (q) q.oninput = function () { colQuery = q.value; var pos = q.selectionStart; render(); var n = view.querySelector('#colQ'); n.focus(); n.setSelectionRange(pos, pos); };
    if (!q) return;
    view.querySelector('#colSort').onchange = function (e) { colSort = e.target.value; render(); };
    function edit(key, i, fn) { var l = S.holdings(key).map(function (h) { return Object.assign({}, h); }); fn(l[i]); S.setHoldings(key, l); render(); }
    view.querySelectorAll('[data-cond]').forEach(function (el) { el.onchange = function () { edit(el.dataset.cond, +el.dataset.i, function (h) { h.cond = el.value; }); }; });
    view.querySelectorAll('[data-qty]').forEach(function (el) { el.onchange = function () { edit(el.dataset.qty, +el.dataset.i, function (h) { h.qty = Math.max(0, Math.floor(+el.value || 0)); }); }; });
    view.querySelectorAll('[data-rm]').forEach(function (el) { el.onclick = function () { edit(el.dataset.rm, +el.dataset.i, function (h) { h.qty = 0; }); }; });
  }

  function setsView() {
    var list = S.setsStarted().map(function (s) { return { s: s, p: S.setProgress(s.key) }; })
      .sort(function (a, b) { return b.p.pct - a.p.pct || a.s.name.localeCompare(b.s.name); });
    var done = list.filter(function (x) { return x.p.owned >= x.p.total && x.p.total; }).length;
    return '<h1>My cards</h1>' + myTabs('collection/sets') + '<p class="muted">' + list.length + ' sets started · ' + done + ' complete</p>' +
      (list.length ? '<div class="setgrid">' + list.map(setCard).join('') + '</div>'
        : '<div class="empty">Open any set in <a href="#/browse">Browse</a> and tap "Track this set" or add a card from it.</div>');
  }

  function wishlist() {
    var keys = Object.keys(S.state.wishlist);
    var list = keys.map(function (k) { return S.cards()[k]; }).filter(Boolean)
      .sort(function (a, b) { return (b.stock === 'in') - (a.stock === 'in') || b.price - a.price; });
    var total = list.reduce(function (n, c) { return n + c.price; }, 0);
    var inStock = list.filter(function (c) { return c.stock === 'in'; }).length;
    return '<h1>My cards</h1>' + myTabs('wishlist') +
      (list.length ? '<p class="muted">' + list.length + ' cards · ' + inStock + ' in stock now · ' + money(total) + ' for all</p>' +
        '<div class="crows">' + list.map(function (c) {
          return cardRow(c, '<b>' + (c.price ? money(c.price) : '—') + '</b>' + cc(S.links.card(c), c.stock === 'in' ? 'Buy' : 'View', 'btn sm' + (c.stock === 'in' ? ' buy' : '')) +
            '<button class="btn sm icon on" data-act="wish" aria-label="Remove from wishlist" title="Remove from wishlist">♥</button>',
            c.stock === 'in' ? '<span class="pill ok">In stock</span>' : '<span class="pill">Out of stock</span>');
        }).join('') + '</div><div class="btnrow"><button class="btn" id="copyWish">Copy list</button>' + cc(S.links.shop(), 'Shop on Complete Cards', 'btn primary') + '</div>'
        : '<div class="empty">Tap ♥ on any card to add it here. Cards that come into stock at Complete Cards move to the top.</div>');
  }

  function search(q) {
    var res = S.search(q, 300);
    return '<h1>Results for “' + esc(q) + '”</h1><p class="muted">' + (res.length >= 300 ? 'Showing the first 300 matches' : res.length + ' cards') + '</p>' +
      (res.length ? pagedTiles(res) : '<div class="empty">No cards match in this app\'s catalogue. Try a surname, a team or a set name, or ' + cc(S.links.shop(), 'browse Complete Cards', '') + '.</div>');
  }

  function grade() {
    return '<h1>Scan &amp; grade</h1><p class="muted">Photograph the card and the app works out which card it is and grades it.</p><div id="graderMount"></div>';
  }

  var sellPick = {};
  function sell() {
    var rate = S.state.settings.buyRate || 0.5;
    var items = S.collectionItems().filter(function (i) { return i.card; }).sort(function (a, b) { return b.value - a.value; });
    var sel = items.filter(function (i) { return sellPick[i.key + '|' + i.index]; });
    var value = sel.reduce(function (n, i) { return n + i.card.price * S.COND[i.h.cond].factor * sellPick[i.key + '|' + i.index]; }, 0);
    return '<h1>Sell to Complete Cards</h1><p class="muted">Tick the cards to sell, then send the list on the Sell Your Cards page. The offer is a guide; Complete Cards confirms it.</p>' +
      '<div class="stats"><div><small>Cards picked</small><b>' + sel.reduce(function (n, i) { return n + sellPick[i.key + '|' + i.index]; }, 0) + '</b></div><div><small>Their value</small><b>' + money(value) + '</b></div>' +
      '<div><small>Guide offer at ' + Math.round(rate * 100) + '%</small><b>' + money(value * rate) + '</b></div></div>' +
      '<div class="btnrow"><button class="btn" id="sAll">Pick all</button><button class="btn" id="sNone">Clear</button><button class="btn" id="sCopy"' + (sel.length ? '' : ' disabled') + '>Copy sell list</button><button class="btn" id="sCsv"' + (sel.length ? '' : ' disabled') + '>Download CSV</button>' +
      cc(S.links.sell(), 'Sell Your Cards page', 'btn primary') + '</div>' +
      (items.length ? '<div class="table-wrap"><table class="ctable"><thead><tr><th>Sell</th><th>Card</th><th class="hide-sm">Condition</th><th class="hide-sm">Have</th><th>Qty</th><th>Each</th></tr></thead><tbody>' + items.map(function (i) {
        var id = i.key + '|' + i.index, q = sellPick[id] || 0, s = S.sets()[i.card.setKey];
        return '<tr class="' + (q ? 'owned' : '') + '"><td><input type="checkbox" data-pick="' + esc(id) + '" data-max="' + i.h.qty + '"' + (q ? ' checked' : '') + ' aria-label="Pick"></td>' +
          '<td><b>' + esc(i.card.name) + '</b><br><small class="muted">' + esc(shortSet(s)) + ' · #' + esc(i.card.no) + '</small></td><td class="hide-sm">' + esc(S.COND[i.h.cond].name) + '</td><td class="hide-sm">' + i.h.qty + '</td>' +
          '<td><input class="qty" type="number" min="0" max="' + i.h.qty + '" value="' + q + '" data-sq="' + esc(id) + '"></td><td>' + money(i.card.price * S.COND[i.h.cond].factor) + '</td></tr>';
      }).join('') + '</tbody></table></div>' : '<div class="empty">Your collection is empty, so there\'s nothing to sell yet.</div>');
  }
  function sellList() {
    return S.collectionItems().filter(function (i) { return i.card && sellPick[i.key + '|' + i.index]; });
  }
  function bindSell() {
    view.querySelectorAll('[data-pick]').forEach(function (el) {
      el.onchange = function () { if (el.checked) sellPick[el.dataset.pick] = +el.dataset.max; else delete sellPick[el.dataset.pick]; render(); };
    });
    view.querySelectorAll('[data-sq]').forEach(function (el) {
      el.onchange = function () { var v = Math.max(0, Math.min(+el.max, Math.floor(+el.value || 0))); if (v) sellPick[el.dataset.sq] = v; else delete sellPick[el.dataset.sq]; render(); };
    });
    view.querySelector('#sAll').onclick = function () { S.collectionItems().forEach(function (i) { if (i.card) sellPick[i.key + '|' + i.index] = i.h.qty; }); render(); };
    view.querySelector('#sNone').onclick = function () { sellPick = {}; render(); };
    var cp = view.querySelector('#sCopy');
    cp.onclick = function () {
      var lines = sellList().map(function (i) {
        var s = S.sets()[i.card.setKey];
        return sellPick[i.key + '|' + i.index] + ' × ' + s.name + ' #' + i.card.no + ' ' + i.card.name + ' (' + S.COND[i.h.cond].name + ')';
      });
      copy('Cards I would like to sell to Complete Cards:\n' + lines.join('\n'));
    };
    view.querySelector('#sCsv').onclick = function () {
      var rows = [['Qty', 'Sport', 'Year', 'Set', 'Card No', 'Name', 'Team', 'Condition', 'Complete Cards ID']];
      sellList().forEach(function (i) {
        var c = i.card, s = S.sets()[c.setKey];
        rows.push([sellPick[i.key + '|' + i.index], sportName(c.sport), c.year, s.name, c.no, c.name, c.team, S.COND[i.h.cond].name, c.id]);
      });
      download('sell-list.csv', S.toCsv(rows), 'text/csv');
    };
  }

  function settings() {
    var info = S.catalogInfo(), rate = S.state.settings.buyRate || 0.5;
    return '<h1>More</h1>' +
      '<details class="panel"><summary><b>Card catalogue</b></summary><p>' + info.cards.toLocaleString() + ' cards in ' + info.sets + ' sets' + (info.generated ? ', updated ' + esc(info.generated) : '') + '. Sports: ' + info.sports.map(sportName).join(', ') + '.</p>' +
      (info.sample ? '<p class="muted small">This is the starter catalogue. Run the importer in the <code>tools</code> folder to load every card from completecards.com.au, then reopen the app. You can also load a catalogue file here for this device only.</p>' : '') +
      '<div class="btnrow"><label class="btn file">Load catalogue file (.json)<input type="file" accept=".json,.js,application/json" id="catFile"></label>' +
      (localStorage.getItem('cc-collector-catalog') ? '<button class="btn" id="catReset">Use the built-in catalogue</button>' : '') + '</div></details>' +
      '<div class="panel"><h3>Backup</h3><p class="muted small">Your collection is saved in this browser on this device. Export a backup to move it to another device or keep it safe.</p>' +
      '<div class="btnrow"><button class="btn" id="bExport">Export backup</button><label class="btn file">Import backup<input type="file" accept=".json,application/json" id="bImport"></label><button class="btn" id="bCsv">Export collection CSV</button></div></div>' +
      '<div class="panel"><h3>Sell</h3><div class="btnrow"><a class="btn primary" href="#/sell">Build a sell list</a></div><label>Guide offer as a share of value: <b id="rateV">' + Math.round(rate * 100) + '%</b><input type="range" min="10" max="100" step="5" value="' + Math.round(rate * 100) + '" id="rate"></label></div>' +
      '<details class="panel"><summary><b>Condition scale</b></summary><table class="ctable compact"><tbody>' + S.CONDITIONS.map(function (k) {
        return '<tr><td>' + '★'.repeat(k.stars) + '</td><td>' + esc(k.name) + '</td><td>' + k.range + ' of Mint value</td></tr>';
      }).join('') + '</tbody></table><p class="muted small">From the ' + cc(S.links.condition(), 'Complete Cards condition guide', '') + '. Values use the middle of each range.</p></details>' +
      '<div class="panel"><h3>Complete Cards</h3><div class="btnrow">' + cc(S.links.home(), 'Website') + cc(S.links.shop(), 'Shop cards') + cc(S.links.sell(), 'Sell your cards') + cc(S.links.condition(), 'Card condition') + cc(S.links.contact(), 'Contact us') + '</div></div>' +
      '<div class="panel"><h3>Install on your phone</h3><p class="muted small">In your phone\'s browser menu choose "Add to Home Screen". It then opens like an app.</p></div>' +
      '<div class="panel danger"><h3>Reset</h3><button class="btn" id="bReset">Delete my collection on this device</button></div>';
  }
  function readFile(input, fn) {
    var f = input.files && input.files[0]; if (!f) return;
    var r = new FileReader(); r.onload = function () { fn(String(r.result)); input.value = ''; }; r.readAsText(f);
  }
  function bindSettings() {
    view.querySelector('#catFile').onchange = function (e) {
      readFile(e.target, function (text) {
        try {
          var t = text.trim();
          if (t.indexOf('window.CC_CATALOG') >= 0) t = t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1);
          var data = JSON.parse(t);
          if (!data.cards || !data.sets) throw new Error('missing cards');
          S.loadCatalog(data);
          try { localStorage.setItem('cc-collector-catalog', t); } catch (er) { toast('Loaded, but it is too big to keep after closing. Use the importer instead.'); }
          toast('Catalogue loaded: ' + data.cards.length.toLocaleString() + ' cards'); render();
        } catch (err) { toast('That file is not a catalogue file.'); }
      });
    };
    var cr = view.querySelector('#catReset');
    if (cr) cr.onclick = function () { localStorage.removeItem('cc-collector-catalog'); S.loadCatalog(window.CC_CATALOG); toast('Using the built-in catalogue'); render(); };
    view.querySelector('#bExport').onclick = function () { download('complete-collector-backup.json', S.exportBackup(), 'application/json'); };
    view.querySelector('#bImport').onchange = function (e) {
      readFile(e.target, function (text) { try { S.importBackup(text); toast('Backup restored'); render(); } catch (err) { toast(err.message || 'Could not read that file'); } });
    };
    view.querySelector('#bCsv').onclick = function () { download('my-card-collection.csv', S.collectionCsv(), 'text/csv'); };
    var rate = view.querySelector('#rate');
    rate.oninput = function () { view.querySelector('#rateV').textContent = rate.value + '%'; };
    rate.onchange = function () { S.state.settings.buyRate = +rate.value / 100; S.save(); };
    view.querySelector('#bReset').onclick = function () {
      modal.innerHTML = '<div class="sheet" role="dialog" aria-modal="true"><h2>Delete your collection?</h2><p>This removes every card, your wishlist and your value history from this device. It can\'t be undone unless you have a backup.</p>' +
        '<div class="sheet-actions"><button class="btn" data-close>Cancel</button><button class="btn danger" id="yesReset">Delete everything</button></div></div>';
      modal.hidden = false;
      modal.querySelector('[data-close]').onclick = closeModal;
      modal.querySelector('#yesReset').onclick = function () {
        S.importBackup(JSON.stringify({ data: { collection: {}, wishlist: {}, history: {}, favourites: {}, settings: { buyRate: 0.5 } } }));
        closeModal(); toast('Collection deleted'); render();
      };
    };
  }

  // A catalogue loaded from a file on this device replaces the bundled one.
  try {
    var saved = localStorage.getItem('cc-collector-catalog');
    if (saved) {
      var sc = JSON.parse(saved), bundled = (window.CC_CATALOG || {}).generated || '';
      // Ignore a loaded file once the app ships a newer catalogue.
      if ((sc.generated || '') >= bundled) S.loadCatalog(sc); else localStorage.removeItem('cc-collector-catalog');
    }
  } catch (e) { /* ignore */ }

  // ---------- router ----------
  function route() {
    var h = decodeURIComponent(location.hash.replace(/^#\/?/, ''));
    return h.split('/');
  }
  function render() {
    var parts = route(), name = parts[0] || 'home', html;
    switch (name) {
      case 'browse': html = browse(parts); break;
      case 'set': html = setView(parts); break;
      case 'card': html = cardView(parts); break;
      case 'collection': if (parts[1] === 'sets') { name = 'sets'; html = setsView(); } else html = collection(); break;
      case 'sets': html = setsView(); break;
      case 'wishlist': html = wishlist(); break;
      case 'search': html = search(parts.slice(1).join('/')); break;
      case 'grade': html = grade(); break;
      case 'sell': html = sell(); break;
      case 'settings': html = settings(); break;
      default: name = 'home'; html = home();
    }
    if (name !== 'search' && document.activeElement !== document.getElementById('searchInput')) document.getElementById('searchInput').value = '';
    var tab = { set: 'browse', card: 'browse', search: 'browse', sets: 'collection', sell: 'collection' }[name] || name;
    document.querySelectorAll('#tabs a').forEach(function (a) { a.classList.toggle('on', a.dataset.tab === tab); });
    view.innerHTML = html;
    counts();
    bindTiles(view);
    view.querySelectorAll('[data-more]').forEach(function (b) { b.onclick = function () { var y = window.scrollY; pageLimit += 40; render(); window.scrollTo(0, y); }; });
    view.querySelectorAll('.crow [data-act="wish"]').forEach(function (b) { b.onclick = function () { S.toggleWish(b.closest('[data-card]').dataset.card); render(); }; });
    if (name === 'set') bindSet(parts);
    if (name === 'card') bindCard(parts);
    if (name === 'collection') bindCollection();
    if (name === 'sell') bindSell();
    if (name === 'settings') bindSettings();
    if (name === 'wishlist' && view.querySelector('#copyWish')) {
      view.querySelector('#copyWish').onclick = function () {
        copy('My wishlist:\n' + Object.keys(S.state.wishlist).map(function (k) { return S.cards()[k]; }).filter(Boolean).map(function (c) {
          return S.sets()[c.setKey].name + ' #' + c.no + ' ' + c.name + ' — ' + money(c.price) + (c.stock === 'in' ? ' (in stock)' : '');
        }).join('\n'));
      };
    }
    if (name === 'grade') {
      window.Grader.mount(view.querySelector('#graderMount'));
    }
  }
  var lastHash = null;
  window.addEventListener('hashchange', function () {
    if (location.hash !== lastHash) pageLimit = 40;
    render();
    if (location.hash !== lastHash) { window.scrollTo(0, 0); lastHash = location.hash; }
  });

  // Search box
  var si = document.getElementById('searchInput');
  document.getElementById('searchForm').onsubmit = function (e) {
    e.preventDefault();
    var q = si.value.trim(); if (q) location.hash = '#/search/' + encodeURIComponent(q);
  };
  var debounce;
  si.addEventListener('input', function () {
    clearTimeout(debounce);
    debounce = setTimeout(function () {
      var q = si.value.trim();
      if (q.length >= 2) history.replaceState(null, '', '#/search/' + encodeURIComponent(q)), render();
    }, 250);
  });

  // When a grade was just used, preselect it in the add sheet.
  var _openAdd = openAdd;
  openAdd = function (k, c) { _openAdd(k, c || window.__lastGrade); window.__lastGrade = null; };

  // Offline support when served from a website (not when opened as a file).
  if ('serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
    navigator.serviceWorker.register('sw.js').catch(function () { /* optional */ });
  }

  render();
  // splash screen: show the logo briefly while the app starts
  (function () {
    var sp = document.getElementById('splash'); if (!sp) return;
    setTimeout(function () { sp.classList.add('hide'); setTimeout(function () { sp.remove(); }, 500); }, 900);
  })();
})();
