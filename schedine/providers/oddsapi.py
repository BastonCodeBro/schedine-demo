"""Arricchimento facoltativo con The Odds API (https://the-odds-api.com).

Aggiunge le quote di molti bookmaker europei (1X2 e Under/Over) ai campionati principali,
cosi' le strategie "value" possono confrontare piu' bookmaker. Piano gratuito: 500 richieste
al mese; qui si fa un aggiornamento al giorno (2 richieste per campionato).
"""
import difflib
import json
import re
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta

BASE = "https://api.the-odds-api.com/v4"

# id campionato ESPN -> chiave The Odds API
LEAGUE_MAP = {
    "700": "soccer_epl",
    "740": "soccer_spain_la_liga",
    "730": "soccer_italy_serie_a",
    "720": "soccer_germany_bundesliga",
    "710": "soccer_france_ligue_one",
    "775": "soccer_uefa_champs_league",
    "776": "soccer_uefa_europa_league",
    "20296": "soccer_uefa_europa_conference_league",
    "3931": "soccer_italy_serie_b",
}

EXCHANGES = {"betfair_ex_eu", "betfair_ex_uk", "betfair_ex_au", "matchbook", "smarkets"}
EXCHANGE_FEE = 0.05

_STOP = {"fc", "cf", "ac", "sc", "afc", "club", "calcio", "de", "the", "cd", "ssc", "as", "us", "sv", "vfb", "vfl", "1."}


def _norm(name):
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    words = [w for w in re.split(r"[^a-z0-9.]+", s) if w and w not in _STOP]
    return " ".join(words)


def _sim(a, b):
    a, b = _norm(a), _norm(b)
    if not a or not b:
        return 0.0
    if a in b or b in a:
        return 1.0
    return difflib.SequenceMatcher(None, a, b).ratio()


def _get(path, key, **params):
    params["apiKey"] = key
    url = f"{BASE}{path}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(url, headers={"User-Agent": "CombiBet/2.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8")), r.headers.get("x-requests-remaining")


def _convert(ev):
    home, away = ev["home_team"], ev["away_team"]
    odds = {}
    for bk in ev.get("bookmakers", []):
        book = bk.get("title", bk.get("key"))
        exchange = bk.get("key", "") in EXCHANGES or "_ex_" in bk.get("key", "")
        if exchange:
            book += " (exchange)"
        for m in bk.get("markets", []):
            for o in m.get("outcomes", []):
                price = o.get("price")
                if not price or price <= 1:
                    continue
                if exchange:  # commissione del 5% sulle vincite
                    price = round(1 + (price - 1) * (1 - EXCHANGE_FEE), 2)
                if m["key"] == "h2h":
                    sel, mkt = {home: "1", away: "2", "Draw": "X"}.get(o["name"]), "1X2"
                elif m["key"] == "totals":
                    pt = o.get("point")
                    if pt is None or (pt * 2) % 2 != 1:
                        continue
                    sel, mkt = o["name"], f"OU{pt:g}"
                else:
                    continue
                if sel:
                    odds.setdefault(mkt, {}).setdefault(sel, {})[book] = price
    return odds


def fetch_daily(db, key, espn_events, log=print):
    """Scarica (una volta al giorno) le quote dei campionati principali e le abbina agli eventi ESPN.

    Restituisce {id_evento_espn: odds} da unire alle quote ESPN.
    """
    now_dt = datetime.utcnow()
    today = now_dt.strftime("%Y-%m-%d")
    cache = db.get_meta("oa_cache") or {}
    hour, wd = now_dt.hour, now_dt.weekday()
    try:
        rem = int(db.get_meta("api_remaining") or 500)
    except (TypeError, ValueError):
        rem = 500
    slot = "pm" if (wd in (4, 5, 6) and hour >= 15 and rem >= 120) else "am"
    need = (cache.get("v") != 3) or (cache.get("date") != today and hour >= 9) or (
        cache.get("date") == today and slot == "pm" and cache.get("slot") != "pm")
    if need and key:
        matched = {}
        cutoff_72 = (now_dt + timedelta(hours=72)).strftime("%Y-%m-%dT%H:%M")
        by_league = {}
        for ev in espn_events:
            if (ev.get("kickoff") or "")[:16] <= cutoff_72:
                by_league.setdefault(ev["league_key"], []).append(ev)
        for lid, sport in LEAGUE_MAP.items():
            if lid not in by_league:
                continue
            try:
                data, remaining = _get(f"/sports/{sport}/odds", key, regions="eu",
                                       markets="h2h,totals", oddsFormat="decimal", dateFormat="iso")
            except urllib.error.HTTPError as e:
                log(f"[odds-api] HTTP {e.code} per {sport}")
                continue
            except Exception as e:
                safe_msg = re.sub(r"apiKey=[^&\s'\"]+", "apiKey=***", str(e))
                log(f"[odds-api] errore {type(e).__name__}: {safe_msg}")
                continue
            db.set_meta("api_remaining", remaining)
            for oe in data:
                t = datetime.strptime(oe["commence_time"][:19], "%Y-%m-%dT%H:%M:%S")
                best, score = None, 0.0
                for ev in by_league[lid]:
                    k = datetime.strptime(ev["kickoff"][:19], "%Y-%m-%dT%H:%M:%S")
                    if abs((k - t).total_seconds()) > 5400:
                        continue
                    s = _sim(oe["home_team"], ev["home"]) + _sim(oe["away_team"], ev["away"])
                    if s > score:
                        best, score = ev, s
                if best and score >= 1.0:
                    matched[best["id"]] = _convert(oe)
        cache = {"date": today, "slot": slot, "v": 3, "t": time.time(), "odds": matched}
        db.set_meta("oa_cache", cache)
        log(f"[odds-api] quote multi-bookmaker abbinate: {len(matched)} partite")
    return cache.get("odds", {})
