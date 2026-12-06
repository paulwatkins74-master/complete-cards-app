/* Catalogue access and the user's own data (collection, wishlist, history).
 * Everything the user owns is kept in localStorage on their device. */
(function () {
  'use strict';

  var SPORT_NAMES = {
    nrl: 'NRL', afl: 'AFL', cricket: 'Cricket', 'rugby-union': 'Rugby Union',
    netball: 'Netball', soccer: 'Soccer', racing: 'Racing'
  };

  // Complete Cards' own condition scale (completecards.com.au/card-condition).
  // `factor` is the midpoint of the published share of Mint value.
  var CONDITIONS = [
    { id: 'M',  name: 'Mint',             stars: 5, factor: 1.00, range: '100%' },
    { id: 'LD', name: 'Lightly Damaged',  stars: 4, factor: 0.80, range: '70–90%' },
    { id: 'F',  name: 'Fair',             stars: 3, factor: 0.70, range: '60–80%' },
    { id: 'U',  name: 'Used',             stars: 2, factor: 0.55, range: '40–70%' },
    { id: 'HD', name: 'Heavily Damaged',  stars: 1, factor: 0.25, range: '0–50%' }
  ];
  var COND = {};
  CONDITIONS.forEach(function (c) { COND[c.id] = c; });

  // ---------- Catalogue ----------
  var raw = window.CC_CATALOG || { sets: [], cards: [] };
  var BASE = raw.base || 'https://completecards.com.au';

  var sets = {}, setList = [], cards = {}, cardList = [], cardsBySet = {};

  function loadCatalog(data) {
    raw = data; BASE = data.base || BASE;
    sets = {}; setList = []; cards = {}; cardList = []; cardsBySet = {};
    (data.sets || []).forEach(function (s) {
      // [sport, year, slug, name, release, total, thumbHash]
      var key = s[0] + '/' + s[1] + '/' + s[2];
      var o = { key: key, sport: s[0], year: String(s[1]), slug: s[2], name: s[3],
        release: s[4] || s[3], total: +s[5] || 0, thumb: s[6] || '', url: s[7] || '' };
      sets[key] = o; setList.push(o); cardsBySet[key] = [];
    });
    (data.cards || []).forEach(function (c) {
      // [sport, year, setSlug, no, name, team, price, stock, qty, id, frontHash, backHash]
      var setKey = c[0] + '/' + c[1] + '/' + c[2];
      var o = { key: c[0] + ':' + c[9], sport: c[0], year: String(c[1]), setKey: setKey,
        no: c[3], name: c[4], team: c[5] || '', price: +c[6] || 0,
        stock: c[7] || '', qty: +c[8] || 0, id: c[9], front: c[10] || '', back: c[11] || '', sig: c[12] || '' };
      if (!sets[setKey]) {
        sets[setKey] = { key: setKey, sport: c[0], year: String(c[1]), slug: c[2], name: c[2], release: c[2], total: 0, thumb: '' };
        setList.push(sets[setKey]); cardsBySet[setKey] = [];
      }
      o.search = (o.name + ' ' + o.team + ' ' + sets[setKey].name + ' ' + o.year + ' #' + o.no).toLowerCase();
      cards[o.key] = o; cardList.push(o); cardsBySet[setKey].push(o);
    });
    Object.keys(cardsBySet).forEach(function (k) {
      cardsBySet[k].sort(function (a, b) { return String(a.no).localeCompare(String(b.no), undefined, { numeric: true }); });
      if (!sets[k].total) sets[k].total = cardsBySet[k].length;
    });
  }
  loadCatalog(raw);

  function img(sport, hash, size) {
    if (!hash) return '';
    if (/^https?:/.test(hash)) return hash;
    return size === 'large'
      ? BASE + '/pics/' + sport + '/Card/' + hash + '_Card.jpg'
      : BASE + '/pics/' + sport + '/Thumbs/' + hash + '_Thumbs.jpg';
  }
  var links = {
    sport: function (sport) { return BASE + '/' + sport; },
    year: function (sport, year) { return BASE + '/' + sport + '/' + year; },
    set: function (s) { return s.url ? (/^https?:/.test(s.url) ? s.url : BASE + s.url) : BASE + '/' + s.sport + '/' + s.year + '/sets/' + s.slug; },
    card: function (c) { return BASE + '/' + c.sport + '/' + c.year + '/cards/' + c.id; },
    sell: function () { return BASE + '/sell-to-us'; },
    home: function () { return BASE + '/'; },
    shop: function () { return BASE + '/sports'; },
    condition: function () { return BASE + '/card-condition'; },
    contact: function () { return BASE + '/contact-us'; }
  };

  // ---------- User data ----------
  var KEY = 'cc-collector-v1';
  var state = load();

  function blank() { return { collection: {}, wishlist: {}, history: {}, favourites: {}, settings: { buyRate: 0.5 } }; }
  function load() {
    try {
      var s = JSON.parse(localStorage.getItem(KEY));
      if (s && s.collection) { s.settings = s.settings || { buyRate: 0.5 }; s.favourites = s.favourites || {}; return s; }
    } catch (e) { /* ignore */ }
    return blank();
  }
  var listeners = [];
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* storage full or blocked */ }
    snapshot();
    listeners.forEach(function (fn) { fn(); });
  }

  // collection[cardKey] = [{ cond, qty, paid, added, note }]
  function holdings(cardKey) { return state.collection[cardKey] || []; }
  function ownedQty(cardKey) { return holdings(cardKey).reduce(function (n, h) { return n + h.qty; }, 0); }
  function addCard(cardKey, cond, qty, paid, note) {
    var list = state.collection[cardKey] = state.collection[cardKey] || [];
    var same = list.filter(function (h) { return h.cond === cond && !h.note && !note; })[0];
    if (same) same.qty += qty;
    else list.push({ cond: cond, qty: qty, paid: paid || 0, added: Date.now(), note: note || '' });
    if (state.wishlist[cardKey]) delete state.wishlist[cardKey];
    save();
  }
  function setHoldings(cardKey, list) {
    list = list.filter(function (h) { return h.qty > 0; });
    if (list.length) state.collection[cardKey] = list; else delete state.collection[cardKey];
    save();
  }
  function removeOne(cardKey) {
    var list = holdings(cardKey).slice();
    if (!list.length) return;
    list[list.length - 1].qty -= 1;
    setHoldings(cardKey, list);
  }
  function toggleWish(cardKey) {
    if (state.wishlist[cardKey]) delete state.wishlist[cardKey];
    else state.wishlist[cardKey] = { added: Date.now(), price: (cards[cardKey] || {}).price || 0 };
    save();
  }
  function toggleFavSet(setKey) {
    if (state.favourites[setKey]) delete state.favourites[setKey]; else state.favourites[setKey] = Date.now();
    save();
  }

  function holdingValue(card, h) { return card ? card.price * (COND[h.cond] || COND.M).factor * h.qty : 0; }
  function collectionItems() {
    var out = [];
    Object.keys(state.collection).forEach(function (k) {
      var c = cards[k];
      state.collection[k].forEach(function (h, i) {
        out.push({ key: k, card: c, h: h, index: i, value: holdingValue(c, h) });
      });
    });
    return out;
  }
  function totals() {
    var items = collectionItems();
    var t = { value: 0, paid: 0, count: 0, unique: Object.keys(state.collection).length, missingFromCatalog: 0 };
    items.forEach(function (it) {
      t.value += it.value; t.paid += (it.h.paid || 0) * it.h.qty; t.count += it.h.qty;
      if (!it.card) t.missingFromCatalog++;
    });
    return t;
  }

  function today() { var d = new Date(); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function pad(n) { return n < 10 ? '0' + n : '' + n; }
  function snapshot() {
    var t = totals();
    var prev = state.history[today()];
    if (!prev || Math.abs(prev.value - t.value) > 0.001 || prev.count !== t.count) {
      state.history[today()] = { value: Math.round(t.value * 100) / 100, count: t.count };
      try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) { /* ignore */ }
    }
  }
  function historySeries() {
    return Object.keys(state.history).sort().map(function (d) { return { date: d, value: state.history[d].value, count: state.history[d].count }; });
  }
  function dailyChange() {
    var s = historySeries();
    if (s.length < 2) return null;
    var last = s[s.length - 1], prev = s[s.length - 2];
    return { amount: last.value - prev.value, since: prev.date };
  }

  function setProgress(setKey) {
    var list = cardsBySet[setKey] || [];
    var owned = 0, missingValue = 0, missingInStock = 0;
    list.forEach(function (c) {
      if (ownedQty(c.key) > 0) owned++;
      else { missingValue += c.price; if (c.stock === 'in') missingInStock++; }
    });
    var total = Math.max(list.length, (sets[setKey] || {}).total || 0);
    return { owned: owned, total: total, listed: list.length, pct: total ? owned / total : 0,
      missingValue: missingValue, missingInStock: missingInStock };
  }
  function setsStarted() {
    var keys = {};
    Object.keys(state.collection).forEach(function (k) { var c = cards[k]; if (c) keys[c.setKey] = 1; });
    Object.keys(state.favourites).forEach(function (k) { if (sets[k]) keys[k] = 1; });
    return Object.keys(keys).map(function (k) { return sets[k]; });
  }

  function search(q, limit) {
    q = (q || '').toLowerCase().trim();
    if (!q) return [];
    var terms = q.split(/\s+/);
    var out = [];
    for (var i = 0; i < cardList.length && out.length < (limit || 300); i++) {
      var c = cardList[i], ok = true;
      for (var j = 0; j < terms.length; j++) if (c.search.indexOf(terms[j]) < 0) { ok = false; break; }
      if (ok) out.push(c);
    }
    return out;
  }

  // ---------- Backup / import ----------
  function exportBackup() { return JSON.stringify({ app: 'complete-collector', version: 1, exported: new Date().toISOString(), data: state }, null, 1); }
  function importBackup(text) {
    var o = JSON.parse(text);
    var d = o.data || o;
    if (!d.collection) throw new Error('This file is not a Complete Cards app backup.');
    state = d; state.settings = state.settings || { buyRate: 0.5 }; state.favourites = state.favourites || {}; state.history = state.history || {};
    save();
  }
  function collectionCsv() {
    var rows = [['Sport', 'Year', 'Set', 'Card No', 'Name', 'Team', 'Condition', 'Qty', 'Price Paid (AUD)', 'Catalogue Price (AUD)', 'Est. Value (AUD)', 'Complete Cards link']];
    collectionItems().forEach(function (it) {
      var c = it.card || {}, s = sets[c.setKey] || {};
      rows.push([c.sport && (SPORT_NAMES[c.sport] || c.sport), c.year, s.name, c.no, c.name || it.key, c.team,
        (COND[it.h.cond] || {}).name, it.h.qty, (it.h.paid || 0).toFixed(2), (c.price || 0).toFixed(2), it.value.toFixed(2), c.id ? links.card(c) : '']);
    });
    return toCsv(rows);
  }
  function toCsv(rows) {
    return rows.map(function (r) {
      return r.map(function (v) { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; }).join(',');
    }).join('\r\n');
  }
  function catalogInfo() {
    return { generated: raw.generated || '', sample: !!raw.sample, label: raw.label || '', sets: setList.length, cards: cardList.length,
      sports: Object.keys(setList.reduce(function (m, s) { m[s.sport] = 1; return m; }, {})) };
  }

  snapshot();

  window.Store = {
    SPORT_NAMES: SPORT_NAMES, CONDITIONS: CONDITIONS, COND: COND,
    get state() { return state; },
    sets: function () { return sets; }, setList: function () { return setList; },
    cards: function () { return cards; }, cardList: function () { return cardList; },
    cardsBySet: function (k) { return cardsBySet[k] || []; },
    loadCatalog: loadCatalog, catalogInfo: catalogInfo, img: img, links: links,
    holdings: holdings, ownedQty: ownedQty, addCard: addCard, setHoldings: setHoldings, removeOne: removeOne,
    toggleWish: toggleWish, toggleFavSet: toggleFavSet, holdingValue: holdingValue,
    collectionItems: collectionItems, totals: totals, historySeries: historySeries, dailyChange: dailyChange,
    setProgress: setProgress, setsStarted: setsStarted, search: search,
    exportBackup: exportBackup, importBackup: importBackup, collectionCsv: collectionCsv, toCsv: toCsv,
    save: save, onChange: function (fn) { listeners.push(fn); }
  };
})();
