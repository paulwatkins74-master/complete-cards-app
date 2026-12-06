/* Complete Cards app: grading standards.
 *
 * Turns what js/vision.js measured (centring ratios, corner and edge damage in mm², surface marks)
 * into a grade under the published rules of the main grading companies. The rules below are
 * paraphrased from each company's own public grading scale page (December 2026):
 *   PSA     psacard.com/resources/cardgradingstandards
 *   Beckett beckett.com/grading/scale
 *   CGC     cgccards.com/card-grading/grading-scale
 * SGC does not publish per-grade centring or wear criteria, so it is not modelled.
 *
 * The companies describe wear in words ("slight fraying on one or two corners"), not millimetres.
 * The app turns each corner, edge and the surface into a wear level first (WEAR below). Those mm²
 * cut-offs are this app's own and are the part to calibrate against cards your staff have graded.
 * This is an estimate that follows the published rules. It is not a grade from any of these companies.
 */
(function (root) {
  'use strict';

  // ---------- wear levels (this app's own measurement scale) ----------
  // Corner: the worse of missing/bent card shape (mm²) and whitening (mm², counted at 1/1.5).
  // Edge:   the worse of chipping (mm², counted at 1/1.5) and whitening (mm², counted at 1/3), per edge.
  var LEVEL_MM2 = [0.05, 0.15, 0.35, 0.8, 1.6, 3.0]; // below [i] => level i, else 6
  var WEAR = [
    'sharp, no wear found',
    'tiny wear, only visible zoomed in',
    'slight wear (fuzzy) visible to the eye',
    'a small ding or light fraying',
    'rounded or chipped',
    'heavily rounded, notched or chipped',
    'severe damage'
  ];
  function level(mm2) { for (var i = 0; i < LEVEL_MM2.length; i++) if (mm2 < LEVEL_MM2[i]) return i; return 6; }
  function cornerLevel(c) { return level(Math.max(c.shapeMm2 || 0, (c.whiteMm2 || 0) / 1.5)); }
  function edgeLevel(e) { return level(Math.max((e.chipMm2 || 0) / 1.5, (e.whiteMm2 || 0) / 3)); }

  // Surface class from the shine photo, marks counted per full card (scaled by how much was checked).
  var SURF = [
    'clean, no marks',
    'one or two tiny print specks',
    'a few specks or one small spot',
    'one very light scratch or line',
    'minor scratches',
    'noticeable scratches or light scuffing',
    'scuffing or heavy scratching',
    'severe surface damage'
  ];
  function surfaceClass(s) {
    var k = 1 / Math.max(0.3, s.coverage || 1), sp = s.specks * k, ln = s.lines * k;
    if (sp < 0.5 && ln < 0.5) return 0;
    if (sp <= 2 && ln < 0.5) return 1;
    if (sp <= 5 && ln < 0.5) return 2;
    if (sp <= 8 && ln <= 1) return 3;
    if (sp <= 15 && ln <= 2) return 4;
    if (sp <= 30 && ln <= 4) return 5;
    if (sp <= 60 && ln <= 8) return 6;
    return 7;
  }

  // helpers for "at most n elements worse than level L"
  function count(levels, atLeast) { return levels.filter(function (l) { return l >= atLeast; }).length; }
  function maxL(levels) { return Math.max.apply(null, levels.concat([0])); }
  // rule: max level allowed, and how many elements may sit at that max (rest must be one lower)
  function rule(grade, max, n, words) {
    return { grade: grade, words: words, test: function (lv) { return maxL(lv) <= max && (n == null || max === 0 || count(lv, max) <= n); } };
  }
  function firstPass(rules, lv, floor) {
    for (var i = 0; i < rules.length; i++) if (rules[i].test(lv)) return { grade: rules[i].grade, rule: rules[i], next: rules[i - 1] || null };
    return { grade: floor.grade, rule: floor, next: rules[rules.length - 1] };
  }
  // centring: worst share (0.5..1) against a table of [max share, grade]
  function centringFrom(table, worst) {
    for (var i = 0; i < table.length; i++) if (worst <= table[i][0] + 1e-9) return { grade: table[i][1], max: table[i][0], next: table[i - 1] || null };
    return { grade: null, max: 1, next: table[table.length - 1], worse: true };
  }
  function an(g) { return (String(g).charAt(0) === '8' ? 'an ' : 'a ') + g; }
  function cap(t) { return t.charAt(0).toUpperCase() + t.slice(1); }
  function ratio(share) { var a = Math.round(share * 100); return a + '/' + (100 - a); }

  // ---------- the standards ----------
  var STD = {
    psa: {
      id: 'psa', name: 'PSA', full: 'PSA scale (1–10)',
      note: 'One overall grade. A card gets the highest grade whose rules it meets in every area. A 9 allows only one minor flaw.',
      labels: { 10: 'Gem Mint', 9: 'Mint', 8: 'NM-MT', 7: 'NM', 6: 'EX-MT', 5: 'EX', 4: 'VG-EX', 3: 'VG', 2: 'Good', 1.5: 'Fair', 1: 'Poor' },
      // front: about 55/45 for a 10 (strict end of the published 55/45–60/40), 60/40 for 9, 65/35 for 8, 70/30 for 7, 80/20 for 6, 85/15 for 5–4, 90/10 for 3 down to Fair
      centFront: [[0.55, 10], [0.60, 9], [0.65, 8], [0.70, 7], [0.80, 6], [0.85, 5], [0.90, 3]],
      centBack: [[0.75, 10], [0.90, 9]],
      frontWorse: 1, backWorse: 1, // every grade from 9 to Fair asks for 90/10 or better
      corners: [
        rule(10, 0, null, 'four perfectly sharp corners'),
        rule(9, 1, 1, 'at most one tiny flaw'),
        rule(8, 2, 2, 'the slightest fraying on one or two corners'),
        rule(7, 2, null, 'slight fraying on some corners'),
        rule(6, 3, 2, 'slightly graduated fraying'),
        rule(5, 3, null, 'very minor rounding'),
        rule(4, 4, 2, 'slightly rounded corners'),
        rule(3, 4, null, 'some rounding, not extreme'),
        rule(2, 5, null, 'accelerated rounding')
      ],
      cornerFloor: { grade: 1.5, words: 'extreme corner wear' },
      edges: [
        rule(10, 0, null, 'clean edges'),
        rule(9, 1, 1, 'at most one tiny flaw'),
        rule(8, 1, null, 'only the slightest wear'),
        rule(7, 2, 1, 'slight wear'),
        rule(6, 3, 1, 'very slight notching'),
        rule(5, 3, null, 'minor chipping'),
        rule(3, 4, null, 'noticeable edge wear'),
        rule(2, 5, null, 'heavy edge wear')
      ],
      edgeFloor: { grade: 1.5, words: 'advanced chipping' },
      surface: [10, 10, 9, 6, 5, 4, 2, 1.5],
      surfaceWords: ['full gloss, no marks', 'only a slight print imperfection', 'one minor flaw', 'a very light scratch', 'several light scratches', 'light scuffing or scratches', 'obvious wear, scuffing', 'advanced wear'],
      combine: function (a) {
        var g = Math.min.apply(null, a.map(function (x) { return x.grade; }));
        var minor = a.reduce(function (n, x) { return n + (x.minorFlaws || 0); }, 0);
        if (g === 9 && minor > 1) return { grade: 8, extra: 'More than one minor flaw in total, and a 9 allows only one.' };
        if (g >= 9 && g < 10) g = 9;
        return { grade: g };
      }
    },
    bgs: {
      id: 'bgs', name: 'Beckett', full: 'Beckett scale (subgrades, 1–10)',
      note: 'Four subgrades (centring, corners, edges, surface) and an overall grade. Beckett doesn\'t publish its overall formula, so the app uses the usual rule: the average, never more than one grade above the lowest subgrade.',
      labels: { 10: 'Pristine', 9.5: 'Gem Mint', 9: 'Mint', 8.5: 'NM-Mint+', 8: 'NM-Mint', 7.5: 'Near Mint+', 7: 'Near Mint', 6.5: 'Ex-NM+', 6: 'Ex-NM', 5.5: 'Excellent+', 5: 'Excellent', 4.5: 'VG-Ex+', 4: 'VG-Ex', 3.5: 'VG+', 3: 'VG', 2.5: 'Good+', 2: 'Good', 1.5: 'Fair', 1: 'Poor' },
      // 10 needs 50/50 (app allows 51/49 for measuring error); 9.5 is 50/50 one way and 55/45 the other
      centFront: [[0.51, 10], [0.55, 9], [0.60, 8.5], [0.65, 8], [0.70, 7.5], [0.75, 7], [0.80, 6.5], [0.85, 6], [0.90, 5]],
      centBack: [[0.60, 10], [0.70, 9], [0.80, 8.5], [0.90, 8], [0.95, 7.5]],
      frontWorse: 4, backWorse: 6.5, // 6.5 allows 100/0 on the back; 4 allows an off-cut front
      corners: [
        rule(10, 0, null, 'perfect, even zoomed in'),
        rule(9.5, 1, 2, 'perfect to the eye, tiny flaws zoomed in'),
        rule(9, 1, null, 'mint on close inspection'),
        rule(8.5, 2, 1, 'sharp to the eye, a minor flaw on close look'),
        rule(8, 2, 3, 'very minor wear on two or three corners'),
        rule(7.5, 2, null, 'fuzzy corners, no dings'),
        rule(7, 3, 1, 'fuzzy corners or one minor ding'),
        rule(6.5, 3, null, 'moderate dings'),
        rule(6, 4, 2, 'rounded or notched'),
        rule(5, 4, null, 'noticeably rounded'),
        rule(4, 5, null, 'heavily rounded or notched')
      ],
      cornerFloor: { grade: 3, words: 'severe corner damage' },
      edges: [
        rule(10, 0, null, 'perfect, even zoomed in'),
        rule(9.5, 1, 1, 'a speck of wear zoomed in'),
        rule(9, 1, null, 'virtually mint, unobtrusive chipping'),
        rule(8.5, 2, 1, 'relatively smooth, a small chip'),
        rule(8, 2, null, 'slight roughness, minor chipping'),
        rule(7.5, 3, 1, 'moderate chipping'),
        rule(7, 3, 2, 'noticeable roughness'),
        rule(6.5, 3, null, 'readily chipped or notched'),
        rule(6, 4, 2, 'heavy chipping or notching'),
        rule(5, 4, null, 'severely chipped or notched'),
        rule(4, 5, null, 'destructive chipping')
      ],
      edgeFloor: { grade: 3, words: 'severe edge damage' },
      surface: [10, 9.5, 9, 8.5, 7.5, 6.5, 5, 4],
      surfaceWords: ['no print spots, flawless', 'extremely minor print spots', 'a few specks or one minor spot', 'one subtle line or very minor scratch', 'minor scratches, no scuffing', 'very minor scuffing', 'noticeable scuffing', 'heavy scuffing'],
      subgrades: true,
      combine: function (a) {
        var g = a.map(function (x) { return x.grade; });
        var avg = g.reduce(function (s, v) { return s + v; }, 0) / g.length, low = Math.min.apply(null, g);
        var o = Math.min(Math.floor(avg * 2 + 1e-9) / 2, low + 1);
        if (o === 10 && low < 9.5) o = 9.5;
        return { grade: o };
      }
    },
    cgc: {
      id: 'cgc', name: 'CGC', full: 'CGC scale (1–10)',
      note: 'One overall grade. A card gets the highest grade whose rules it meets in every area. Pristine 10 needs everything perfect.',
      labels: { 10: 'Gem Mint', 9.5: 'Mint+', 9: 'Mint', 8.5: 'NM/Mint+', 8: 'NM/Mint', 7.5: 'NM+', 7: 'Near Mint', 6.5: 'Ex/NM+', 6: 'Ex/NM', 5.5: 'Ex+', 5: 'Excellent', 4.5: 'VG/Ex+', 4: 'VG/Ex', 3.5: 'VG+', 3: 'VG', 2.5: 'Good+', 2: 'Good', 1.5: 'Fair', 1: 'Poor' },
      centFront: [[0.55, 10], [0.60, 9], [0.65, 8], [0.70, 7], [0.75, 6], [0.85, 4.5], [0.90, 3.5]],
      centBack: [[0.75, 10], [0.90, 9]],
      frontWorse: 2, backWorse: 8.5, // CGC lists back centring only for 10 and 9; app's assumption below that
      corners: [
        rule(10, 1, 1, 'perfect to the eye'),
        rule(9.5, 1, 2, 'near perfect'),
        rule(9, 1, null, 'four sharp corners, minor wear only'),
        rule(8.5, 2, 1, 'sharp to the eye, a slight flaw zoomed in'),
        rule(8, 2, 2, 'sharp to the eye, slight flaws zoomed in'),
        rule(7.5, 2, 3, 'slight wear on two or three corners'),
        rule(7, 2, null, 'slight wear on three or more corners'),
        rule(6.5, 3, 1, 'one slightly dinged corner'),
        rule(6, 3, 2, 'a dinged corner or two flaws'),
        rule(5.5, 3, null, 'light fuzziness, one or two dings'),
        rule(5, 4, 1, 'minor rounding'),
        rule(4, 4, null, 'slight rounding'),
        rule(3, 5, null, 'four rounded corners, not extreme')
      ],
      cornerFloor: { grade: 1.5, words: 'severe corner damage' },
      edges: [
        rule(10, 1, 1, 'clean to the eye'),
        rule(9.5, 1, 2, 'near perfect'),
        rule(9, 1, null, 'slight minor flaws'),
        rule(8.5, 2, 1, 'relatively smooth'),
        rule(8, 2, 2, 'relatively smooth, minor wear'),
        rule(7, 2, null, 'slightly rough'),
        rule(6, 3, 1, 'slightly rough with a chip'),
        rule(5, 3, null, 'chipping'),
        rule(4, 4, null, 'heavier chipping'),
        rule(3, 5, null, 'moderate to heavy wear')
      ],
      edgeFloor: { grade: 1.5, words: 'severe edge damage' },
      surface: [10, 9.5, 9, 8, 4.5, 4, 3, 1.5],
      surfaceWords: ['no print spots, perfect gloss', 'premium surface, tiny specks', 'a few specks or one minor spot', 'one very minor flaw', 'scratches', 'scuffing and scratches', 'heavy scuffing', 'severe damage'],
      combine: function (a, perfect) {
        var g = Math.min.apply(null, a.map(function (x) { return x.grade; }));
        return { grade: g, pristine: g === 10 && perfect };
      }
    }
  };

  // Back photo is taken by flipping the card left to right, so its left corners are the front's right ones.
  var FLIP = { tl: 'tr', tr: 'tl', bl: 'br', br: 'bl', left: 'right', right: 'left', top: 'top', bottom: 'bottom' };
  function physical(F, B) {
    var corners = {}, edges = {};
    F.corners.forEach(function (c) { corners[c.key] = { name: c.name, level: cornerLevel(c), side: 'front' }; });
    F.edges.forEach(function (e) { edges[e.side] = { name: e.name, level: edgeLevel(e), side: 'front' }; });
    if (B) {
      B.corners.forEach(function (c) { var k = FLIP[c.key], l = cornerLevel(c); if (l > corners[k].level) corners[k] = { name: corners[k].name, level: l, side: 'back' }; });
      B.edges.forEach(function (e) { var k = FLIP[e.side], l = edgeLevel(e); if (l > edges[k].level) edges[k] = { name: edges[k].name, level: l, side: 'back' }; });
    }
    return { corners: corners, edges: edges };
  }

  function worstItem(map) {
    var best = null;
    Object.keys(map).forEach(function (k) { if (!best || map[k].level > best.level) best = map[k]; });
    return best;
  }
  function lvList(map) { return Object.keys(map).map(function (k) { return map[k].level; }); }

  // Evaluate one standard. F = front analysis (required), B = back, Sh = shine (surface).
  function evaluate(id, F, B, Sh) {
    var S = STD[id], areas = [], P = physical(F, B);

    // centring
    var cent = { key: 'centring', name: 'Centring', grade: null, why: [] };
    [[F, 'front', S.centFront, S.frontWorse], [B, 'back', S.centBack, S.backWorse]].forEach(function (t) {
      var r = t[0]; if (!r || !r.centring || r.centring.borderless) return;
      var c = centringFrom(t[2], r.centring.worst), g = c.worse ? t[3] : c.grade;
      var txt = (t[1] === 'front' ? 'Front ' : 'Back ') + ratio(r.centring.worst) +
        (c.worse ? ', worse than ' + ratio(t[2][t[2].length - 1][0]) + ', so at most ' + an(g) : ', within ' + ratio(c.max) + ' (allows ' + an(g) + ')') +
        (c.next ? '. ' + cap(an(c.next[1])) + ' needs ' + ratio(c.next[0]) + ' or better.' : '.');
      cent.why.push(txt);
      cent.grade = cent.grade == null ? g : Math.min(cent.grade, g);
    });
    if (cent.grade == null) cent.why.push('No printed border, so centring isn\'t graded.');
    else areas.push(cent);

    // corners and edges
    var minorFlaws = 0;
    [['corners', 'Corners', P.corners, S.corners, S.cornerFloor], ['edges', 'Edges', P.edges, S.edges, S.edgeFloor]].forEach(function (t) {
      var lv = lvList(t[2]), res = firstPass(t[3], lv, t[4]), w = worstItem(t[2]);
      minorFlaws += count(lv, 1);
      var a = { key: t[0], name: t[1], grade: res.grade, why: [] };
      a.why.push(w.level === 0 ? 'All ' + t[0] + ' clean.' : 'Worst: ' + w.name.toLowerCase() + ' (' + w.side + ') shows ' + WEAR[w.level] + '. ' + count(lv, 1) + ' of ' + lv.length + ' show some wear.');
      a.why.push('Allows ' + an(res.grade) + ': ' + res.rule.words + '.' + (res.next ? ' ' + cap(an(res.next.grade)) + ' needs ' + res.next.words + '.' : ''));
      areas.push(a);
    });

    // surface
    var surf = { key: 'surface', name: 'Surface', grade: null, why: [] };
    if (Sh && Sh.surface) {
      var sc = surfaceClass(Sh.surface);
      surf.grade = S.surface[sc];
      if (sc >= 2) minorFlaws += 1;
      var nxt = null; for (var i = sc - 1; i >= 0; i--) if (S.surface[i] > surf.grade) { nxt = i; break; }
      surf.why.push('Found ' + SURF[sc] + ' (' + Sh.surface.specks + ' spot' + (Sh.surface.specks === 1 ? '' : 's') + ', ' + Sh.surface.lines + ' line' + (Sh.surface.lines === 1 ? '' : 's') + ' in ' + Math.round(Sh.surface.coverage * 100) + '% of the card).');
      surf.why.push('Allows ' + an(surf.grade) + ': ' + S.surfaceWords[sc] + '.' + (nxt != null ? ' ' + cap(an(S.surface[nxt])) + ' needs ' + S.surfaceWords[nxt] + '.' : ''));
      areas.push(surf);
    } else surf.why.push('Not checked. Take the shine photo to include the surface.');

    var counted = areas.slice();
    if (counted.length) counted[0].minorFlaws = minorFlaws;
    var perfect = (F.centring.borderless || F.centring.worst <= 0.51) &&
      maxL(lvList(P.corners)) === 0 && maxL(lvList(P.edges)) === 0 && (!Sh || surfaceClass(Sh.surface) === 0);
    var comb = S.combine(counted, perfect);
    var g = comb.grade;
    var label = comb.pristine ? 'Pristine' : (S.labels[g] || '');
    var all = [cent, areas.filter(function (a) { return a.key === 'corners'; })[0], areas.filter(function (a) { return a.key === 'edges'; })[0], surf];
    var limiting = counted.filter(function (a) { return a.grade === Math.min.apply(null, counted.map(function (x) { return x.grade; })); }).map(function (a) { return a.name.toLowerCase(); });
    return {
      id: id, name: S.name, full: S.full, note: S.note, grade: g, label: label, subgrades: !!S.subgrades,
      areas: all, extra: comb.extra || null, limiting: limiting,
      complete: !!(B && Sh), condition: toCondition(g)
    };
  }
  function toCondition(g) { return g >= 9 ? 'M' : g >= 7 ? 'LD' : g >= 5 ? 'F' : g >= 3 ? 'U' : 'HD'; }

  function evaluateAll(F, B, Sh) {
    var out = {};
    Object.keys(STD).forEach(function (k) { out[k] = evaluate(k, F, B, Sh); });
    return out;
  }

  root.Standards = { an: an, list: Object.keys(STD).map(function (k) { return { id: k, name: STD[k].name, full: STD[k].full }; }),
    evaluate: evaluate, evaluateAll: evaluateAll, WEAR: WEAR, SURF: SURF, cornerLevel: cornerLevel, edgeLevel: edgeLevel, surfaceClass: surfaceClass };
})(typeof window !== 'undefined' ? window : this);
