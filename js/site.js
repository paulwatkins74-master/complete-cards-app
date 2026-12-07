/* Saves to the customer's own Complete Cards account when the app runs on completecards.com.au.
 * Uses the site's existing save call (ajax.php?type=collection_wishlist) and the customer's normal site login,
 * the same way the site's set pages do. Away from the site (GitHub test copy, a local folder) it does nothing,
 * and the app keeps saving on the device only. */
(function (root) {
  'use strict';
  var S = root.Store, session = null;

  function onSite() { return /(^|\.)completecards\.com\.au$/i.test(location.hostname) || !!root.CC_SITE_TEST; }

  function getDoc(url) {
    return fetch(url, { credentials: 'same-origin', cache: 'no-store' }).then(function (r) {
      if (!r.ok) throw new Error('The website answered ' + r.status);
      return r.text();
    }).then(function (h) { return new DOMParser().parseFromString(h, 'text/html'); });
  }
  // Signed in? And the page's security token (cc_csrf), which every save must carry.
  function check(force) {
    if (session && !force && Date.now() - session.at < 5 * 60 * 1000) return Promise.resolve(session);
    return getDoc('/').then(function (d) {
      var tok = d.querySelector('input[name="cc_csrf"]');
      var hrefs = Array.prototype.map.call(d.querySelectorAll('a[href]'), function (a) { return a.getAttribute('href') || ''; });
      var signedOut = hrefs.some(function (h) { return /(^|\/)login(\?|$|\/)/i.test(h); }) && !hrefs.some(function (h) { return /logout|sign-?out/i.test(h); });
      session = { at: Date.now(), signedIn: !signedOut, csrf: tok ? tok.value : '' };
      return session;
    });
  }
  // how many the customer already has (collection) or wants (wishlist), from the card's set page
  function current(kind, card) {
    var set = S.sets()[card.setKey];
    if (!set) return Promise.resolve(0);
    return getDoc(S.links.set(set)).then(function (d) {
      var row = d.querySelector('tr.cc-card-row[data-card-id="' + card.id + '"]');
      return row ? parseInt(row.getAttribute(kind === 'collection' ? 'data-collection' : 'data-wishlist') || '0', 10) || 0 : 0;
    });
  }
  function post(kind, card, value, csrf) {
    var body = new URLSearchParams({
      cc_csrf: csrf, collectionType: kind === 'collection' ? 'usercollection' : 'userwishlist',
      sport: card.sport, id: String(card.id), value: String(Math.max(0, value))
    });
    return fetch('/ajax.php?type=collection_wishlist', {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }, body: body.toString()
    }).then(function (r) { if (!r.ok) throw new Error('The website couldn\'t save it (' + r.status + ')'); return value; });
  }
  // kind: 'collection' adds one more; 'wishlist' sets on (1) or off (0).
  // Resolves { saved: true, value } | { saved: false, reason: 'signed-out' | 'off-site' }; rejects on a network or server error.
  function save(kind, card, on) {
    if (!onSite()) return Promise.resolve({ saved: false, reason: 'off-site' });
    if (!card || !card.id) return Promise.reject(new Error('This card has no Complete Cards id'));
    return check().then(function (s) {
      if (!s.signedIn) return check(true); // the customer may have just signed in in another tab
      return s;
    }).then(function (s) {
      if (!s.signedIn) return { saved: false, reason: 'signed-out' };
      var next = kind === 'collection' ? current('collection', card).then(function (n) { return n + 1; }) : Promise.resolve(on ? 1 : 0);
      return next.then(function (v) { return post(kind, card, v, s.csrf); }).then(function (v) { return { saved: true, value: v }; });
    });
  }
  function loginUrl() { return '/login'; }
  function registerUrl() { return '/register'; }

  // ---------- linking the app to the customer's Complete Cards account ----------
  // Every add to collection / wishlist (anywhere in the app) is also saved to the customer's account on the site.
  // Signed out: the change is kept in a queue on the device and a "sign in or join" sheet is shown once; when the
  // customer comes back from signing in or joining (in another tab), the queue is saved automatically.
  var QKEY = 'cc-site-pending', busy = false, asked = false, raw = { add: S.addCard, remove: S.removeOne, wish: S.toggleWish };
  function queue() { try { return JSON.parse(localStorage.getItem(QKEY) || '[]'); } catch (e) { return []; } }
  function setQueue(q) { try { localStorage.setItem(QKEY, JSON.stringify(q)); } catch (e) {} }
  function later() { try { return sessionStorage.getItem('cc-join-later') === '1'; } catch (e) { return false; } }
  function toast(m) { if (root.App && root.App.toast) root.App.toast(m); }
  function enqueue(op) {
    asked = later(); // a new add asks again, unless they said not now
    var q = queue();
    if (op.kind === 'wishlist') q = q.filter(function (o) { return !(o.kind === 'wishlist' && o.key === op.key); }); // last change wins
    else {
      var same = q.filter(function (o) { return o.kind === 'collection' && o.key === op.key; })[0];
      if (same) { same.delta += op.delta; setQueue(q.filter(function (o) { return o.delta !== 0 || o.kind !== 'collection'; })); return flush(); }
    }
    q.push(op); setQueue(q); return flush();
  }
  function label(q) {
    var c = q.filter(function (o) { return o.kind === 'collection' && o.delta > 0; }).length, w = q.filter(function (o) { return o.kind === 'wishlist'; }).length;
    return c && w ? 'collection and wishlist' : w ? 'wishlist' : 'collection';
  }
  function flush(fromReturn) {
    if (!onSite() || busy) return Promise.resolve();
    var q = queue(); if (!q.length) { header(); return Promise.resolve(); }
    busy = true;
    return check(true).then(function (s) {
      header();
      if (!s.signedIn) { busy = false; if (!asked) { asked = true; joinSheet(q); } return; }
      closeSheet();
      var done = 0, n = q.length;
      return q.reduce(function (p, op) {
        return p.then(function () {
          var card = S.cards()[op.key]; if (!card || !card.id) { done++; return; }
          var v = op.kind === 'collection' ? current('collection', card).then(function (x) { return Math.max(0, x + op.delta); }) : Promise.resolve(op.on ? 1 : 0);
          return v.then(function (val) { return post(op.kind, card, val, s.csrf); }).then(function () {
            done++; setQueue(queue().filter(function (o) { return o.id !== op.id; }));
          });
        });
      }, Promise.resolve()).then(function () {
        busy = false;
        toast(n === 1 ? 'Saved to your Complete Cards ' + label(q) : 'Saved ' + n + ' changes to your Complete Cards account');
      });
    }).catch(function (e) {
      busy = false;
      toast('Couldn\'t reach your Complete Cards account. Saved on this device and will try again.');
    });
  }
  var sheetEl = null;
  function closeSheet() { if (sheetEl) { sheetEl.remove(); sheetEl = null; } }
  function joinSheet(q) {
    closeSheet();
    var what = label(q);
    sheetEl = document.createElement('div'); sheetEl.className = 'modal join-modal';
    sheetEl.innerHTML = '<div class="sheet join-sheet" role="dialog" aria-modal="true" aria-labelledby="joinT">' +
      '<img src="img/logo.png" alt="" class="join-logo"><h2 id="joinT">Save it to your Complete Cards account</h2>' +
      '<p>Sign in, or join for free, and your ' + what + ' is saved on completecards.com.au as well, so it\'s there on any device and on the website.</p>' +
      '<p class="muted small">It\'s saved on this phone for now. Come back here after signing in and it will be added to your account automatically.</p>' +
      '<div class="join-actions"><a class="btn primary" href="' + loginUrl() + '" target="_blank" rel="noopener" data-j>Sign in ↗</a>' +
      '<a class="btn gold" href="' + registerUrl() + '" target="_blank" rel="noopener" data-j>Create a free account ↗</a>' +
      '<button class="btn" data-later>Not now</button></div></div>';
    document.body.appendChild(sheetEl);
    sheetEl.querySelector('[data-later]').onclick = function () { try { sessionStorage.setItem('cc-join-later', '1'); } catch (e) {} closeSheet(); };
    sheetEl.onclick = function (e) { if (e.target === sheetEl) closeSheet(); };
    Array.prototype.forEach.call(sheetEl.querySelectorAll('[data-j]'), function (a) {
      a.addEventListener('click', function () {
        var p = sheetEl.querySelector('.join-wait'); if (p) return;
        p = document.createElement('p'); p.className = 'small join-wait'; p.innerHTML = '<span class="dot-spin"></span> Waiting for you to sign in… come back to this tab when you\'re done.';
        sheetEl.querySelector('.join-sheet').appendChild(p);
      });
    });
  }
  // the account chip in the top bar
  function header() {
    if (!onSite()) return;
    var bar = document.querySelector('.topbar'); if (!bar) return;
    var el = bar.querySelector('.acct');
    if (!el) { el = document.createElement('a'); el.className = 'acct'; bar.insertBefore(el, bar.querySelector('.shoplink')); }
    var s = session, n = queue().length;
    if (s && s.signedIn) { el.innerHTML = '✓<span class="hide-sm"> Signed in</span>'; el.removeAttribute('href'); el.onclick = null; el.title = 'Your adds are saved to your Complete Cards account'; }
    else {
      el.innerHTML = 'Sign in<span class="hide-sm"> / Join</span>' + (n ? ' (' + n + ')' : ''); el.href = '#'; el.title = 'Link the app to your Complete Cards account';
      el.onclick = function (e) { e.preventDefault(); joinSheet(queue()); };
    }
  }
  var nextId = Date.now();
  function hook() {
    if (!onSite()) return;
    S.addCard = function (key, cond, qty, paid, note) { var r = raw.add.apply(S, arguments); enqueue({ id: nextId++, kind: 'collection', key: key, delta: Math.max(1, +qty || 1) }); return r; };
    S.removeOne = function (key) { var had = S.ownedQty(key), r = raw.remove.apply(S, arguments); if (had > S.ownedQty(key)) enqueue({ id: nextId++, kind: 'collection', key: key, delta: -1 }); return r; };
    S.toggleWish = function (key) { var r = raw.wish.apply(S, arguments); enqueue({ id: nextId++, kind: 'wishlist', key: key, on: !!S.state.wishlist[key] }); return r; };
    // back from signing in or joining in another tab: save what's waiting
    function back() { if (document.visibilityState === 'visible') { session = null; flush(true); } }
    document.addEventListener('visibilitychange', back);
    window.addEventListener('focus', back);
    check(true).then(function () { header(); flush(); }).catch(function () {});
  }

  root.Site = { onSite: onSite, save: save, check: check, loginUrl: loginUrl, registerUrl: registerUrl, flush: flush, pending: function () { return queue(); }, _join: joinSheet };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hook); else hook();
})(window);
