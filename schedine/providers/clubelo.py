"""Rating Elo cross-campionato gratuito da ClubElo (http://api.clubelo.com, 0 API key, 0 limiti).

Scarica al massimo 2 CSV ogni 24 ore (oggi e 30 giorni fa) per calcolare:
  - Elo attuale di casa e ospite (confrontabile anche tra leghe diverse: Champions, Europa, Conference)
  - Divario Elo (home - away) e trend ultimi 30 giorni (squadra in crescita o in calo)
  - Probabilita' implicita 1X2 (con vantaggio casa +65 Elo)
Se api.clubelo.com e' temporaneamente lento/irraggiungibile, applica backoff di 6 ore senza bloccare il giro.
"""
import csv
import io
import math
import re
import time
import unicodedata
import urllib.request
from datetime import datetime, timedelta, timezone

from .oddsapi import _sim
from ..silenzio import ignored

CACHE_TTL = 24 * 3600
FAIL_TTL = 6 * 3600
HOME_ADV_ELO = 65.0

_ALIASES = {
    "internazionale": "inter",
    "inter milan": "inter",
    "ac milan": "milan",
    "as roma": "roma",
    "hellas verona": "verona",
    "paris saint germain": "paris sg",
    "bayern munich": "bayern",
    "borussia dortmund": "dortmund",
    "borussia monchengladbach": "gladbach",
    "bayer leverkusen": "leverkusen",
    "eintracht frankfurt": "frankfurt",
    "manchester city": "man city",
    "manchester united": "man united",
    "tottenham hotspur": "tottenham",
    "newcastle united": "newcastle",
    "wolverhampton wanderers": "wolves",
    "nottingham forest": "forest",
    "brighton hove albion": "brighton",
    "west ham united": "west ham",
    "atletico madrid": "atletico",
    "atletico de madrid": "atletico",
    "athletic bilbao": "bilbao",
    "athletic club": "bilbao",
    "real betis": "betis",
    "real sociedad": "sociedad",
    "celta vigo": "celta",
    "sporting cp": "sporting",
    "sporting lisbon": "sporting",
    "fc porto": "porto",
    "sl benfica": "benfica",
    "psv eindhoven": "psv",
    "olympique marseille": "marseille",
    "olympique lyonnais": "lyon",
    "olympique lyon": "lyon",
    "club brugge": "brugge",
    "union st gilloise": "union sg",
    "royale union saint gilloise": "union sg",
}


def _norm(name):
    s = unicodedata.normalize("NFD", str(name or ""))
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()
    s = re.sub(r"\b(fc|cf|sc|ac|as|us|ss|sd|cd|ud|rc|rcd|afc|cfc|ssc|sv|vfl|vfb|fsv|tsg|bsc|fk|sk|bk)\b", " ", s)
    s = " ".join(s.split())
    return _ALIASES.get(s, s)


def _fetch_csv(day_str, timeout=4):
    req = urllib.request.Request(
        f"http://api.clubelo.com/{day_str}",
        headers={"User-Agent": "Mozilla/5.0 CombiBet/2.0"},
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(1_500_000).decode("utf-8-sig", "replace")


_RESERVE_RE = re.compile(r"\b(ii|iii|b|u19|u20|u21|u23|reserves|youth|primavera|castilla)\b")
_CLUBELO_CTRY = {
    "ITA": ("italia", "italy"), "ESP": ("spagna", "spain"), "ENG": ("inghilterra", "england"),
    "GER": ("germania", "germany"), "FRA": ("francia", "france"), "POR": ("portogallo", "portugal"),
    "NED": ("olanda", "netherlands"), "BEL": ("belgio", "belgium"), "TUR": ("turchia", "turkey"),
    "GRE": ("grecia", "greece"), "SCO": ("scozia", "scotland"), "AUT": ("austria",),
    "SUI": ("svizzera", "switzerland"), "POL": ("polonia", "poland"), "CZE": ("rep ceca", "czech"),
}


def _parse_clubelo_csv(text):
    out = {}
    meta = {}
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    for row in reader:
        club = (row.get("Club") or "").strip()
        elo_raw = row.get("Elo")
        if not club or not elo_raw:
            continue
        try:
            elo = float(elo_raw)
        except (TypeError, ValueError):
            continue
        if not math.isfinite(elo) or elo < 500:
            continue
        nk = _norm(club)
        out[nk] = round(elo, 1)
        ctry = (row.get("Country") or "").strip().upper()
        if ctry:
            meta[nk] = ctry
    # Salva meta opzionale come attributo? Teniamo dict piatto per retrocompatibilita' con cache e test
    if meta:
        out["__ctry__"] = meta
    return out


def _elo_probs(elo_h, elo_a):
    """Probabilita' 1X2 da rating Elo (modello logistico standard + pareggio picco a parita')."""
    dr = (elo_h + HOME_ADV_ELO) - elo_a
    we = 1.0 / (1.0 + 10.0 ** (-dr / 400.0))
    # Pareggio ~28% a parita' di forza, decresce al crescere del divario
    p_draw = round(max(0.11, 0.28 * math.exp(-((dr / 360.0) ** 2))), 3)
    rem = 1.0 - p_draw
    p1 = round(max(0.03, rem * we), 3)
    p2 = round(max(0.03, 1.0 - p_draw - p1), 3)
    tot = p1 + p_draw + p2
    return {"1": round(p1 / tot, 3), "X": round(p_draw / tot, 3), "2": round(p2 / tot, 3)}


def _lookup(team_name, ratings_map, country=""):
    if not team_name or not ratings_map:
        return None
    nk = _norm(team_name)
    is_res = bool(_RESERVE_RE.search(nk))
    ctry_map = ratings_map.get("__ctry__") if isinstance(ratings_map.get("__ctry__"), dict) else {}
    ev_c = str(country or "").strip().lower()
    ev_c_ok = bool(ev_c and ev_c not in ("europa", "europe", "world"))

    def _ctry_matches(k):
        if not ev_c_ok or k not in ctry_map:
            return True
        aliases = _CLUBELO_CTRY.get(ctry_map[k]) or ()
        return any(a in ev_c for a in aliases) or ev_c == ctry_map[k].lower()

    if nk in ratings_map and nk != "__ctry__" and _ctry_matches(nk):
        return ratings_map[nk]
    best_v, best_s = None, 0.0
    for k, v in ratings_map.items():
        if k == "__ctry__" or not isinstance(v, (int, float)):
            continue
        if not is_res and _RESERVE_RE.search(k):
            continue
        if not _ctry_matches(k):
            continue
        if nk and k and min(len(nk), len(k)) >= 5:
            if re.search(rf"(?<![a-z0-9]){re.escape(k)}(?![a-z0-9])", nk) or re.search(
                rf"(?<![a-z0-9]){re.escape(nk)}(?![a-z0-9])", k
            ):
                return v
        s = _sim(nk, k)
        if s > best_s:
            best_v, best_s = v, s
    return best_v if best_s >= 0.78 else None


def fetch_daily(db, events, log=print):
    """Restituisce {event_id: {'elo_home', 'elo_away', 'elo_diff', 'elo_trend_home', 'elo_trend_away', 'elo_1x2'}}."""
    if not events:
        return {}
    now = time.time()
    cache = db.get_meta("clubelo_cache") if db is not None else None
    cache = cache if isinstance(cache, dict) else {}
    fails = int(cache.get("fails") or 0)
    # Backoff progressivo su fallimenti consecutivi (6h -> 12h -> 24h -> 48h -> 96h -> 168h / 7 giorni) se api.clubelo.com e' giu' da giorni
    backoff_s = min(7 * 24 * 3600, FAIL_TTL * (2 ** max(0, min(fails - 1, 5)))) if fails > 0 else FAIL_TTL
    in_backoff = bool(cache.get("failed_at") and now - float(cache["failed_at"]) < backoff_s)
    if in_backoff and not cache.get("now"):
        return {}
    if not in_backoff and not (cache.get("now") and now - float(cache.get("t") or 0) < CACHE_TTL):
        today = datetime.now(timezone.utc)
        d_now = today.strftime("%Y-%m-%d")
        d_prev = (today - timedelta(days=30)).strftime("%Y-%m-%d")
        try:
            now_map = _parse_clubelo_csv(_fetch_csv(d_now))
            prev_map = {}
            try:
                prev_map = _parse_clubelo_csv(_fetch_csv(d_prev))
            except Exception as _ign:
                ignored("providers.clubelo.fetch_daily", _ign)
            if now_map:
                cache = {"t": now, "day": d_now, "now": now_map, "prev": prev_map, "fails": 0}
                if db is not None:
                    db.set_meta("clubelo_cache", cache)
                log(f"[clubelo] caricati {len(now_map)} club europei ({d_now})")
            else:
                raise ValueError("CSV vuoto")
        except Exception as e:
            next_fails = fails + 1
            next_wait_h = min(168, int(FAIL_TTL / 3600) * (2 ** max(0, min(next_fails - 1, 5))))
            if db is not None:
                prev_c = dict(cache)
                prev_c["failed_at"] = now
                prev_c["fails"] = next_fails
                db.set_meta("clubelo_cache", prev_c)
            log(f"[clubelo] non raggiungibile ({type(e).__name__}), riprovo tra {next_wait_h}h")
            if not cache.get("now"):
                return {}

    now_map = cache.get("now") or {}
    prev_map = cache.get("prev") or {}
    out = {}
    for ev in events:
        if ev.get("sport", "soccer") != "soccer":
            continue
        ctry = ev.get("country") or ""
        eh = _lookup(ev.get("home"), now_map, country=ctry)
        ea = _lookup(ev.get("away"), now_map, country=ctry)
        if eh is None or ea is None:
            continue
        ph = _lookup(ev.get("home"), prev_map, country=ctry)
        pa = _lookup(ev.get("away"), prev_map, country=ctry)
        out[ev["id"]] = {
            "elo_home": eh,
            "elo_away": ea,
            "elo_diff": round(eh - ea, 1),
            "elo_trend_home": round(eh - ph, 1) if ph is not None else None,
            "elo_trend_away": round(ea - pa, 1) if pa is not None else None,
            "elo_1x2": _elo_probs(eh, ea),
        }
    return out
