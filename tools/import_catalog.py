#!/usr/bin/env python3
"""
Build the app's card catalogue from completecards.com.au.

Run from the app folder:
    python tools/import_catalog.py                       # every sport, every year (slow: thousands of pages)
    python tools/import_catalog.py --sports nrl --years 2023-2026
    python tools/import_catalog.py --sports nrl afl cricket --years 2025

It reads the public sport, year and set pages, then writes data/catalog.js
(loaded by the app) and data/catalog.json (for "Load catalogue file").
Pages are cached in tools/.cache so a stopped run picks up where it left off.
Use --refresh to download fresh prices and stock.

Needs only Python 3.8+ (no extra packages).
"""
import argparse
import html
import json
import os
import re
import sys
import time
import urllib.request
from datetime import date
from html.parser import HTMLParser

BASE = "https://completecards.com.au"
SPORTS = ["nrl", "afl", "cricket", "rugby-union", "netball", "soccer", "racing"]
HERE = os.path.dirname(os.path.abspath(__file__))
APP = os.path.dirname(HERE)
CACHE = os.path.join(HERE, ".cache")
UA = "CompleteCollectorCatalogImporter/1.0"


def fetch(path, delay, refresh=False, max_age_hours=None):
    os.makedirs(CACHE, exist_ok=True)
    fn = os.path.join(CACHE, re.sub(r"[^a-zA-Z0-9._-]+", "_", path.strip("/")) + ".html")
    if os.path.exists(fn) and not refresh:
        if max_age_hours is None or (time.time() - os.path.getmtime(fn)) < max_age_hours * 3600:
            with open(fn, encoding="utf-8") as f:
                return f.read()
    for attempt in range(4):
        try:
            req = urllib.request.Request(BASE + path, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=60) as r:
                text = r.read().decode("utf-8", "replace")
            with open(fn, "w", encoding="utf-8") as f:
                f.write(text)
            time.sleep(delay)
            return text
        except Exception as e:  # network hiccup: back off and retry
            wait = 2 ** attempt * 2
            print(f"  ! {path}: {e} (retrying in {wait}s)", file=sys.stderr)
            time.sleep(wait)
    print(f"  ! giving up on {path}", file=sys.stderr)
    return ""


class Rows(HTMLParser):
    """Collects set rows (article.cc-set-row) and card rows (tr.cc-card-row)."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.sets, self.cards = [], []
        self.cur = None          # current card row dict
        self.in_name = False
        self.set_cur = None

    def handle_starttag(self, tag, attrs):
        a = dict(attrs)
        cls = (a.get("class") or "").split()
        if tag == "article" and "cc-set-row" in cls:
            self.set_cur = {k[5:]: v for k, v in a.items() if k.startswith("data-")}
            self.sets.append(self.set_cur)
        elif tag == "img" and self.set_cur is not None and "cc-set-image-link" in cls:
            self.set_cur["thumb"] = a.get("data-set-thumb") or a.get("src") or ""
        elif tag == "tr" and "cc-card-row" in cls:
            self.cur = {k[5:]: v for k, v in a.items() if k.startswith("data-")}
            self.cur["imgs"], self.cur["name"] = [], ""
            self.cards.append(self.cur)
        elif self.cur is not None and tag == "img":
            self.cur["imgs"].append(a.get("src") or "")
        elif self.cur is not None and tag == "a" and "cc-card-name-link" in cls:
            self.in_name = True

    def handle_endtag(self, tag):
        if tag == "a":
            self.in_name = False
        elif tag == "tr":
            self.cur = None
        elif tag == "article":
            self.set_cur = None

    def handle_data(self, data):
        if self.in_name and self.cur is not None:
            self.cur["name"] += data


def parse(text):
    p = Rows()
    p.feed(text)
    return p


def img_hash(src, sport):
    if not src or "No_Image" in src:
        return ""
    m = re.search(r"pics/" + re.escape(sport) + r"/Thumbs/(.+?)_Thumbs\.jpg$", src)
    if m:
        return m.group(1)  # the app rebuilds .jpg thumbnail and full-size URLs from this
    return src if src.startswith("http") else BASE + "/" + src.lstrip("/")


def nice_release(r):
    words = []
    for w in (r or "").split():
        up = w.upper()
        words.append(up if up in ("NRL", "AFL", "NRLW", "AFLW", "TLA", "BBL", "WBBL", "ICC", "NBL", "AFC", "WAFL", "SANFL", "VFL", "US", "UK") else w[:1].upper() + w[1:])
    return " ".join(words)


def year_range(spec):
    if not spec:
        return None
    years = set()
    for part in spec.split(","):
        if "-" in part:
            a, b = part.split("-")
            years.update(range(int(a), int(b) + 1))
        else:
            years.add(int(part))
    return years


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--sports", nargs="+", default=SPORTS, help="sports to import (default: all)")
    ap.add_argument("--years", help="years, e.g. 2025 or 2020-2026 or 1995,2001")
    ap.add_argument("--delay", type=float, default=0.5, help="seconds between page downloads (default 0.5)")
    ap.add_argument("--refresh", action="store_true", help="ignore cached pages and download fresh prices")
    ap.add_argument("--max-age", type=float, default=None, help="re-download cached pages older than this many hours")
    ap.add_argument("--out", default=os.path.join(APP, "data"), help="output folder (default: the app's data folder)")
    args = ap.parse_args()
    years_wanted = year_range(args.years)

    sets_out, cards_out = [], []
    for sport in args.sports:
        page = fetch("/" + sport, args.delay, refresh=args.refresh, max_age_hours=args.max_age)
        years = sorted({int(y) for y in re.findall(r'href="/?' + re.escape(sport) + r'/(\d{4})"', page)}, reverse=True)
        if years_wanted:
            years = [y for y in years if y in years_wanted]
        print(f"{sport}: {len(years)} years")
        for y in years:
            ypage = fetch(f"/{sport}/{y}", args.delay, refresh=args.refresh, max_age_hours=args.max_age)
            set_rows = parse(ypage).sets
            print(f"  {y}: {len(set_rows)} sets")
            for i, s in enumerate(set_rows, 1):
                url = html.unescape(s.get("open-url") or "")
                if not url:
                    continue
                name = html.unescape(s.get("set-value") or url)
                if "/sets/" in url:
                    slug, odd = url.rstrip("/").split("/")[-1], ""
                else:  # a few sets open at /set?type=...&Sets=... instead
                    slug, odd = re.sub(r"[^a-z0-9]+", "-", name.lower().replace("+", " plus")).strip("-"), url
                row = [sport, y, slug, name, nice_release(html.unescape(s.get("release") or "")),
                       int(s.get("total-cards") or 0), img_hash(s.get("thumb", ""), sport)]
                if odd:
                    row.append(odd)
                sets_out.append(row)
                spage = fetch(url if url.startswith("/") else "/" + url, args.delay, refresh=args.refresh, max_age_hours=args.max_age)
                n = 0
                for c in parse(spage).cards:
                    imgs = c.get("imgs") or []
                    try:
                        price = float(c.get("price") or 0)
                    except ValueError:
                        price = 0.0
                    cards_out.append([
                        sport, y, slug, c.get("card-no", ""), html.unescape(c.get("name", "").strip()) or c.get("name", ""),
                        html.unescape(c.get("team-label", "")), price, c.get("stock", ""), int(float(c.get("default-qty") or 0)),
                        int(c.get("card-id") or 0), img_hash(imgs[0] if imgs else "", sport), img_hash(imgs[1] if len(imgs) > 1 else "", sport),
                    ])
                    n += 1
                print(f"    [{i}/{len(set_rows)}] {name}: {n} cards")

    catalog = {
        "base": BASE, "generated": date.today().isoformat(), "sample": False,
        "sets": sets_out, "cards": cards_out,
    }
    os.makedirs(args.out, exist_ok=True)
    body = json.dumps(catalog, separators=(",", ":"), ensure_ascii=False)
    with open(os.path.join(args.out, "catalog.js"), "w", encoding="utf-8") as f:
        f.write("/* Generated by tools/import_catalog.py on " + catalog["generated"] + " */\nwindow.CC_CATALOG = " + body + ";\n")
    with open(os.path.join(args.out, "catalog.json"), "w", encoding="utf-8") as f:
        f.write(body)
    print(f"\nDone: {len(sets_out)} sets, {len(cards_out)} cards -> {os.path.join(args.out, 'catalog.js')}")
    print("Reopen the app (and clear any catalogue loaded under More) to use it.")


if __name__ == "__main__":
    main()
