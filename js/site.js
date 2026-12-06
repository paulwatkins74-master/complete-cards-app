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

  root.Site = { onSite: onSite, save: save, check: check, loginUrl: loginUrl };
})(window);
