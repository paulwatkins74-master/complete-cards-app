# Complete Cards app

A collector app for cards on completecards.com.au. It covers what collectors use Master Vault for (catalogue, valuing a collection, pre-grading, selling), built around the Complete Cards catalogue and shop.

## Open it

Double-click `index.html`. It opens in your web browser and needs no install or server.

Your collection is saved in that browser on that computer. Use **More → Export backup** to move it or keep it safe.

## What it does

| Area | What you can do |
|---|---|
| **Browse** | Sport → year → release → set → card, the same structure as completecards.com.au, with prices, stock and card images. |
| **Search** | Search the top bar by player, team, set, year or card number. |
| **Collection** | Add cards with a condition (Complete Cards' 5 grades), quantity, price paid and a note. See the estimated value, a value-over-time chart, gain against what you paid, and export to CSV. |
| **Sets** | Owned and missing cards for each set, with a progress bar. Filter to missing cards or missing cards in stock. A quick-tick checklist view, a copy of the missing list, and a link to buy the missing cards on Complete Cards. |
| **Wishlist** | Tap ♥ on any card. Cards in stock move to the top, and the home screen tells you about them. |
| **Scan & grade** | Take a photo and the app does the rest: finds and straightens the card, rejects photos that are too small, blurry, glary, angled or cut off, measures centring in mm, checks all 4 corners and edges for chips and whitening, and checks the surface in a tilted "shine" photo. It identifies the card against the catalogue's image fingerprints, gives a grade out of 10 and a Complete Cards condition, and adds it to your collection. Thresholds are first guesses: calibrate them on cards your staff have graded (see js/vision.js). |
| **Sell** | Pick cards from your collection, see a guide offer (the % is set under More), then copy the list or download a CSV for the Complete Cards "Sell Your Cards" page. |

## Load the full catalogue

The app comes with a starter catalogue: 933 cards from 20 of the 2025 NRL sets. To load every card from the website, run the importer from this folder. It needs Python 3.

```
python tools/import_catalog.py --sports nrl --years 2025-2026     # quick test
python tools/import_catalog.py                                     # everything (several hours)
```

The importer writes `data/catalog.js`. Reopen the app afterwards. Downloaded pages are cached in `tools/.cache`, so a stopped run picks up where it left off. Run it again with `--refresh` to update prices and stock.

**A better option for later:** the website's database already holds all of this. A small export or JSON feed from the site, using the same fields as `data/catalog.js`, would replace the importer and keep prices live.

## Putting it on the website

Upload the whole folder (for example to `completecards.com.au/app/`). On a website it also:

- works offline (`sw.js`)
- can be installed on a phone with "Add to Home Screen" (`manifest.webmanifest`)

## Making a phone app later

The app is a plain web app (HTML, CSS and JavaScript, with no build step), so it can be wrapped for the App Store and Google Play with Capacitor (capacitorjs.com) without a rewrite.

These features need a server and user accounts, so they belong in that phase:

- sync a collection across devices, and link it to the site's existing "In Collection" and "In Wishlist" data
- in-stock alerts by push notification
- automatic card recognition from a photo
- price history from the site's sales data

## Files

```
index.html              app shell
css/app.css             styles
js/store.js             catalogue and saved collection data
js/vision.js            image analysis: card detection, quality checks, centring, corners, edges, surface, fingerprints
js/standards.js         grading rules: PSA, Beckett and CGC published scales turned into thresholds
js/grader.js            scan & grade screen
js/app.js               screens and navigation
data/catalog.js         card catalogue (generated)
tools/import_catalog.py builds data/catalog.js from completecards.com.au
manifest.webmanifest, sw.js, icons/   install and offline support
```

### Catalogue format

```
sets:  [sport, year, slug, name, release, totalCards, thumbHash]
cards: [sport, year, setSlug, cardNo, name, team, priceAUD, "in"|"out", qtyInStock, cardId, frontHash, backHash]
```

Image URLs are built from each hash:

- thumbnail: `https://completecards.com.au/pics/{sport}/Thumbs/{hash}_Thumbs.jpg`
- full size: `.../Card/{hash}_Card.jpg`

## Card fingerprints

Scan-to-identify needs a fingerprint for each card (field 13 of each card in data/catalog.js), made from the card's front image on completecards.com.au with `Vision.signature`. The test catalogue has fingerprints for 2,668 of the 3,871 League Heroes cards (the rest have no front image on the site yet). When the importer is re-run, compute fingerprints in a browser on the site (same origin) or on your server from the full-size images.

## Grading standards

js/standards.js grades the scan under three published scales: PSA, Beckett and CGC. The rules come from each company's public grading-scale page, rewritten in our own words. SGC doesn't publish per-grade criteria, so it isn't modelled.
- **Centring** uses each company's published front and back tolerances, for example 55/45 front and 75/25 back for a PSA 10.
- **Corners, edges and surface** are described in words by the companies, such as "slight fraying on one or two corners". The app first turns each corner and edge into a wear level from its measured damage in mm² (LEVEL_MM2). It turns the surface into a class from the marks found in the shine photo (surfaceClass). Each company's wording is then mapped onto those levels.
- **Calibration:** these cut-offs are the app's own and are the thing to calibrate against cards your staff have graded.
- **Beckett's overall grade:** Beckett doesn't publish its formula. The app uses the average of the subgrades, but never more than one grade above the lowest.
- **Complete Cards condition** comes from the chosen scale's grade: 9 and up is Mint, 7 and up Lightly Damaged, 5 and up Fair, 3 and up Used, and below 3 Heavily Damaged.
