"""Meteo stadio gratuito via Open-Meteo API (senza chiave API).

Recupera temperatura, precipitazioni, vento e codice meteo all'ora esatta del calcio d'inizio
per le partite dei campionati principali entro 72 ore, usando:
1. una mappa integrata delle principali citta'/squadre calcistiche europee e mondiali
2. geocoding Open-Meteo cachato su SQLite (`meta["geo_cache"]`)
3. previsioni orarie Open-Meteo cachate 6 ore (`meta["weather_cache"]`).
"""
import json
import re
import threading
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone

from .dossier import CORE_LEAGUES

UA = "CombiBet/2.0 (weather)"
CACHE_TTL = 6 * 3600
_GEO_LOCK = threading.Lock()

# Coordinate delle principali citta' calcistiche (fallback istantaneo senza chiamate geocoding)
CITY_COORDS = {
    "milano": (45.464, 9.190), "milan": (45.464, 9.190), "inter": (45.478, 9.124),
    "torino": (45.070, 7.687), "turin": (45.070, 7.687), "juventus": (45.110, 7.641),
    "roma": (41.903, 12.496), "rome": (41.903, 12.496), "lazio": (41.934, 12.455),
    "napoli": (40.852, 14.268), "naples": (40.852, 14.268),
    "bergamo": (45.698, 9.677), "atalanta": (45.709, 9.681),
    "firenze": (43.770, 11.256), "florence": (43.770, 11.256), "fiorentina": (43.781, 11.282),
    "bologna": (44.495, 11.343),
    "genova": (44.406, 8.946), "genoa": (44.406, 8.946), "sampdoria": (44.416, 8.953),
    "verona": (45.438, 10.992),
    "udine": (46.071, 13.235), "udinese": (46.082, 13.200),
    "cagliari": (39.224, 9.122),
    "lecce": (40.352, 18.175),
    "parma": (44.801, 10.328),
    "como": (45.808, 9.085),
    "venezia": (45.441, 12.316), "venice": (45.441, 12.316),
    "monza": (45.584, 9.274),
    "empoli": (43.726, 10.955),
    "palermo": (38.116, 13.361),
    "bari": (41.117, 16.872),
    "sassuolo": (44.715, 10.650),
    "cremona": (45.133, 10.022), "cremonese": (45.140, 10.035),
    "pisa": (43.722, 10.401),
    "london": (51.507, -0.128), "londra": (51.507, -0.128), "arsenal": (51.555, -0.108),
    "chelsea": (51.482, -0.191), "tottenham": (51.604, -0.066), "west ham": (51.539, -0.016),
    "fulham": (51.475, -0.222), "crystal palace": (51.398, -0.086), "brentford": (51.491, -0.289),
    "manchester": (53.480, -2.242), "liverpool": (53.408, -2.992), "everton": (53.439, -2.966),
    "birmingham": (52.486, -1.890), "aston villa": (52.509, -1.885),
    "newcastle": (54.978, -1.618),
    "leeds": (53.801, -1.549),
    "brighton": (50.823, -0.137),
    "nottingham": (52.955, -1.158),
    "leicester": (52.637, -1.139),
    "wolverhampton": (52.587, -2.129), "wolves": (52.590, -2.130),
    "bournemouth": (50.735, -1.838),
    "southampton": (50.909, -1.404),
    "madrid": (40.417, -3.704), "real madrid": (40.453, -3.688), "atletico": (40.436, -3.600),
    "barcelona": (41.385, 2.173), "barcellona": (41.385, 2.173), "espanyol": (41.348, 2.075),
    "sevilla": (37.389, -5.984), "siviglia": (37.389, -5.984), "betis": (37.356, -5.982),
    "valencia": (39.470, -0.376),
    "bilbao": (43.263, -2.935), "athletic": (43.264, -2.949),
    "san sebastian": (43.318, -1.981), "real sociedad": (43.301, -1.974),
    "villarreal": (39.944, -0.103),
    "vigo": (42.241, -8.721), "celta": (42.212, -8.740),
    "girona": (41.979, 2.821),
    "munich": (48.135, 11.582), "monaco": (48.135, 11.582), "bayern": (48.219, 11.625),
    "dortmund": (51.514, 7.465),
    "leipzig": (51.340, 12.375), "lipsia": (51.340, 12.375),
    "leverkusen": (51.046, 7.019),
    "frankfurt": (50.111, 8.682), "francoforte": (50.111, 8.682),
    "stuttgart": (48.776, 9.183), "stoccarda": (48.776, 9.183),
    "berlin": (52.520, 13.405), "berlino": (52.520, 13.405),
    "hamburg": (53.551, 9.994), "amburgo": (53.551, 9.994),
    "bremen": (53.079, 8.802), "brema": (53.079, 8.802),
    "freiburg": (47.999, 7.842),
    "paris": (48.857, 2.352), "parigi": (48.857, 2.352), "psg": (48.841, 2.253),
    "marseille": (43.296, 5.370), "marsiglia": (43.296, 5.370),
    "lyon": (45.764, 4.836), "lione": (45.764, 4.836),
    "lille": (50.629, 3.057),
    "nice": (43.710, 7.262), "nizza": (43.710, 7.262),
    "monaco_fr": (43.728, 7.416), "as monaco": (43.728, 7.416),
    "lens": (50.432, 2.815),
    "rennes": (48.117, -1.678),
    "amsterdam": (52.368, 4.904), "ajax": (52.314, 4.942),
    "rotterdam": (51.924, 4.478), "feyenoord": (51.894, 4.523),
    "eindhoven": (51.442, 5.469), "psv": (51.442, 5.467),
    "lisbon": (38.722, -9.139), "lisbona": (38.722, -9.139), "benfica": (38.753, -9.185), "sporting": (38.761, -9.161),
    "porto": (41.158, -8.629),
    "brussels": (50.850, 4.352), "bruxelles": (50.850, 4.352), "anderlecht": (50.834, 4.298),
    "brugge": (51.209, 3.225),
    "glasgow": (55.864, -4.252), "celtic": (55.850, -4.206), "rangers": (55.853, -4.309),
    "istanbul": (41.008, 28.978), "galatasaray": (41.103, 28.991), "fenerbahce": (40.988, 29.037), "besiktas": (41.039, 28.994),
    "athens": (37.984, 23.728), "atene": (37.984, 23.728),
    "vienna": (48.208, 16.374),
    "zurich": (47.377, 8.542), "basel": (47.559, 7.589),
    "buenos aires": (-34.604, -58.382), "boca": (-34.636, -58.365), "river": (-34.545, -58.450),
    "sao paulo": (-23.551, -46.633), "palmeiras": (-23.528, -46.678), "corinthians": (-23.545, -46.474),
    "rio de janeiro": (-22.907, -43.173), "flamengo": (-22.912, -43.230),
    "new york": (40.713, -74.006), "miami": (25.762, -80.192), "los angeles": (34.052, -118.244),
    "mexico city": (19.433, -99.133), "riyadh": (24.714, 46.675),
}


def _http_json(url, timeout=6):
    req = urllib.request.Request(url, headers={"User-Agent": UA})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def _describe_wmo(code, rain, wind):
    if code in (95, 96, 99):
        return "Temporale", "⛈️", True
    if code in (71, 73, 75, 77, 85, 86):
        return "Neve", "❄️", True
    if code in (65, 82) or rain >= 3.0:
        return "Pioggia forte", "🌧️", True
    if code in (51, 53, 55, 61, 63, 80, 81) or rain >= 0.4:
        return "Pioggia", "🌦️", rain >= 2.5 or wind >= 35
    if wind >= 35:
        return "Vento forte", "💨", True
    if code in (45, 48):
        return "Nebbia", "🌫️", False
    if code in (1, 2, 3):
        return "Nuvoloso", "⛅", False
    return "Sereno", "☀️", False


# Disambiguazione esplicita citta'/squadre ambigue per paese
_DISAMBIG = {
    ("monaco", "francia"): (43.728, 7.416),
    ("monaco", "france"): (43.728, 7.416),
    ("monaco", "monaco"): (43.728, 7.416),
    ("monaco", "germania"): (48.135, 11.582),
    ("monaco", "germany"): (48.135, 11.582),
}
# Chiavi squadra valide solo se il paese coincide (evita Inter Miami->Milano, Sporting Gijon->Lisbona, QPR->Glasgow, Wigan Athletic->Bilbao)
_COUNTRY_GUARD = {
    "inter": ("italia", "italy", "europa", "europe", ""),
    "sporting": ("portogallo", "portugal", "europa", "europe", ""),
    "rangers": ("scozia", "scotland", "uk", "europa", "europe", ""),
    "athletic": ("spagna", "spain", "europa", "europe", ""),
}

_COUNTRY_ALIASES = {
    "italia": ("it", "italy", "italia"), "italy": ("it", "italy", "italia"),
    "spagna": ("es", "spain", "spaña", "spagna", "españa"), "spain": ("es", "spain", "spagna", "españa"),
    "inghilterra": ("gb", "uk", "united kingdom", "england"), "england": ("gb", "uk", "united kingdom", "england"),
    "germania": ("de", "germany", "deutschland", "germania"), "germany": ("de", "germany", "deutschland"),
    "francia": ("fr", "france", "francia"), "france": ("fr", "france"),
    "portogallo": ("pt", "portugal", "portogallo"), "portugal": ("pt", "portugal"),
    "olanda": ("nl", "netherlands", "olanda"), "netherlands": ("nl", "netherlands"),
    "brasile": ("br", "brazil", "brasile"), "brazil": ("br", "brazil"),
    "argentina": ("ar", "argentina"),
    "turchia": ("tr", "turkey", "türkiye", "turchia"), "turkey": ("tr", "turkey", "türkiye"),
    "grecia": ("gr", "greece", "grecia"), "greece": ("gr", "greece"),
    "scozia": ("gb", "scotland", "united kingdom"), "scotland": ("gb", "scotland", "united kingdom"),
    "belgio": ("be", "belgium", "belgio"), "belgium": ("be", "belgium"),
    "svizzera": ("ch", "switzerland", "svizzera"), "switzerland": ("ch", "switzerland"),
    "austria": ("at", "austria"),
    "stati uniti": ("us", "usa", "united states"), "usa": ("us", "usa", "united states"),
    "messico": ("mx", "mexico", "messico"), "mexico": ("mx", "mexico"),
}


def _word_in(key, text):
    return bool(re.search(rf"(?<![a-z0-9]){re.escape(key)}(?![a-z0-9])", text))


def resolve_coords(city, country, home_team, db, geo_cache=None):
    """Restituisce (lat, lon, city_label) dalla mappa integrata o dal geocoding Open-Meteo."""
    ctry = str(country or "").strip().lower()
    city_s = str(city or "").strip()
    home_s = str(home_team or "").strip()

    # Controlla prima casi noti di omonimia (es. AS Monaco vs Monaco di Baviera)
    for raw in (city_s, home_s):
        low = raw.lower()
        if not low:
            continue
        if "as monaco" in low or (low == "monaco" and ctry in ("francia", "france", "monaco", "europa", "europe")):
            return 43.728, 7.416, city_s or "Monaco"
        if (low, ctry) in _DISAMBIG:
            lat, lon = _DISAMBIG[(low, ctry)]
            return lat, lon, raw

    # Ordine: prima citta' esatta/parola intera, poi nome squadra (con chiavi piu' lunghe prima e guardia paese)
    keys_sorted = sorted(CITY_COORDS.items(), key=lambda kv: len(kv[0]), reverse=True)
    for is_team, raw in ((False, city_s), (True, home_s)):
        if not raw:
            continue
        low = raw.lower()
        if low in CITY_COORDS:
            guard = _COUNTRY_GUARD.get(low)
            if not (is_team and guard and ctry and ctry not in guard):
                lat, lon = CITY_COORDS[low]
                return lat, lon, raw
        for key, (lat, lon) in keys_sorted:
            if len(key) < 4 or key == "monaco_fr":
                continue
            if key == "monaco" and ctry in ("francia", "france", "monaco"):
                continue
            guard = _COUNTRY_GUARD.get(key)
            if is_team and guard and ctry and ctry not in guard:
                continue
            if _word_in(key, low):
                return lat, lon, city_s or raw

    query = city_s
    if not query:
        return None
    cache_key = f"{query.lower()}|{ctry}"
    with _GEO_LOCK:
        gcache = geo_cache if geo_cache is not None else (db.get_meta("geo_cache") or {})
        if cache_key in gcache:
            hit = gcache[cache_key]
            if isinstance(hit, dict):
                if hit.get("v"):
                    return (hit["v"][0], hit["v"][1], hit["v"][2])
                if time.time() - float(hit.get("t") or 0) < 7 * 86400:
                    return None
            elif hit:
                return (hit[0], hit[1], hit[2])

    fetched_ok = False
    try:
        q = urllib.parse.quote(query)
        data = _http_json(f"https://geocoding-api.open-meteo.com/v1/search?name={q}&count=5&language=it&format=json", timeout=5)
        results = data.get("results") or []
        res = None
        if results:
            aliases = _COUNTRY_ALIASES.get(ctry) or ((ctry,) if ctry and ctry not in ("europa", "europe", "world") else ())
            if aliases:
                for cand in results:
                    cc = str(cand.get("country_code") or "").lower()
                    cn = str(cand.get("country") or "").lower()
                    if cc in aliases or any(a in cn for a in aliases if len(a) > 2):
                        res = cand
                        break
            if res is None:
                res = results[0]
        val = (round(float(res["latitude"]), 3), round(float(res["longitude"]), 3), res.get("name") or query) if res else None
        fetched_ok = True
    except Exception as e:
        print(f"[meteo] geocoding {query}: {type(e).__name__}: {e}")
        val = None

    if fetched_ok:
        entry = list(val) if val else {"v": None, "t": time.time()}
        with _GEO_LOCK:
            if geo_cache is not None:
                geo_cache[cache_key] = entry
                if isinstance(geo_cache, dict):
                    geo_cache["__dirty__"] = True
            else:
                gcache = db.get_meta("geo_cache") or {}
                if len(gcache) > 500:
                    gcache = dict(list(gcache.items())[-300:])
                gcache[cache_key] = entry
                db.set_meta("geo_cache", gcache)
    return val


def fetch_match_weather(ev, db, geo_cache=None, weather_cache=None):
    """Restituisce il meteo previsto all'orario di inizio della partita, oppure None."""
    ex = ev.get("extra") or {}
    coords = resolve_coords(ex.get("venue_city"), ex.get("venue_country") or ev.get("country"), ev.get("home"), db, geo_cache=geo_cache)
    if not coords:
        return None
    lat, lon, city_lbl = coords
    kick_str = str(ev.get("kickoff") or "")[:13]  # YYYY-MM-DDTHH
    if len(kick_str) < 13:
        return None

    wkey = f"{round(lat, 1)},{round(lon, 1)}"
    now = time.time()
    with _GEO_LOCK:
        wcache = weather_cache if weather_cache is not None else (db.get_meta("weather_cache") or {})
        entry = wcache.get(wkey)
    forecast = entry.get("data") if entry and now - entry.get("t", 0) < CACHE_TTL else None

    if forecast is None:
        try:
            url = (
                f"https://api.open-meteo.com/v1/forecast?latitude={lat}&longitude={lon}"
                "&hourly=temperature_2m,precipitation,wind_speed_10m,weather_code&timezone=UTC&forecast_days=7"
            )
            data = _http_json(url, timeout=6)
            hourly = data.get("hourly") or {}
            times = hourly.get("time") or []
            temps = hourly.get("temperature_2m") or []
            rains = hourly.get("precipitation") or []
            winds = hourly.get("wind_speed_10m") or []
            codes = hourly.get("weather_code") or []
            forecast = {}
            for i, ts in enumerate(times):
                forecast[str(ts)[:13]] = [
                    round(float(temps[i]), 1) if i < len(temps) and temps[i] is not None else None,
                    round(float(rains[i]), 1) if i < len(rains) and rains[i] is not None else 0.0,
                    round(float(winds[i]), 1) if i < len(winds) and winds[i] is not None else 0.0,
                    int(codes[i]) if i < len(codes) and codes[i] is not None else 0,
                ]
            with _GEO_LOCK:
                if weather_cache is not None:
                    weather_cache[wkey] = {"t": now, "data": forecast}
                else:
                    wcache = db.get_meta("weather_cache") or {}
                    wcache = {k: v for k, v in wcache.items() if now - v.get("t", 0) < CACHE_TTL}
                    wcache[wkey] = {"t": now, "data": forecast}
                    db.set_meta("weather_cache", wcache)
        except Exception as e:
            print(f"[meteo] forecast {wkey}: {type(e).__name__}: {e}")
            return None

    row = forecast.get(kick_str)
    if not row:
        return None
    temp_c, rain_mm, wind_kmh, code = row
    label, icon, adverse = _describe_wmo(code, rain_mm or 0.0, wind_kmh or 0.0)
    return {
        "temp_c": temp_c,
        "rain_mm": rain_mm,
        "wind_kmh": wind_kmh,
        "code": code,
        "label": label,
        "icon": icon,
        "adverse": adverse,
        "city": city_lbl,
    }


def _parse_hourly_forecast(data):
    hourly = (data or {}).get("hourly") or {}
    times = hourly.get("time") or []
    temps = hourly.get("temperature_2m") or []
    rains = hourly.get("precipitation") or []
    winds = hourly.get("wind_speed_10m") or []
    codes = hourly.get("weather_code") or []
    forecast = {}
    for i, ts in enumerate(times):
        forecast[str(ts)[:13]] = [
            round(float(temps[i]), 1) if i < len(temps) and temps[i] is not None else None,
            round(float(rains[i]), 1) if i < len(rains) and rains[i] is not None else 0.0,
            round(float(winds[i]), 1) if i < len(winds) and winds[i] is not None else 0.0,
            int(codes[i]) if i < len(codes) and codes[i] is not None else 0,
        ]
    return forecast


def _fetch_forecasts_batch(coords_list, weather_cache, now):
    """Scarica in poche chiamate multi-coordinata le previsioni mancanti (max 25 coordinate per richiesta)."""
    unique = []
    seen = set()
    for lat, lon in coords_list:
        wkey = f"{round(lat, 1)},{round(lon, 1)}"
        entry = weather_cache.get(wkey)
        if wkey in seen or (entry and now - entry.get("t", 0) < CACHE_TTL):
            continue
        seen.add(wkey)
        unique.append((wkey, round(lat, 2), round(lon, 2)))
    dirty = False
    for i in range(0, len(unique), 25):
        chunk = unique[i:i + 25]
        lats = ",".join(str(x[1]) for x in chunk)
        lons = ",".join(str(x[2]) for x in chunk)
        url = (
            f"https://api.open-meteo.com/v1/forecast?latitude={lats}&longitude={lons}"
            "&hourly=temperature_2m,precipitation,wind_speed_10m,weather_code&timezone=UTC&forecast_days=7"
        )
        try:
            payload = _http_json(url, timeout=10)
            items = payload if isinstance(payload, list) else [payload]
            for (wkey, _la, _lo), item in zip(chunk, items):
                if isinstance(item, dict) and item.get("hourly"):
                    weather_cache[wkey] = {"t": now, "data": _parse_hourly_forecast(item)}
                    dirty = True
        except Exception as e:
            print(f"[meteo] batch forecast ({len(chunk)} coord): {type(e).__name__}: {e}")
    return dirty


def batch_weather(db, events, limit=40, horizon_h=72):
    """Recupera il meteo per le partite Core League imminenti con chiamate Open-Meteo accorpate."""
    now_dt = datetime.now(timezone.utc)
    lo = (now_dt - timedelta(minutes=30)).strftime("%Y-%m-%dT%H:%M")
    hi = (now_dt + timedelta(hours=horizon_h)).strftime("%Y-%m-%dT%H:%M")
    targets = [
        ev for ev in events
        if ev.get("league_key") in CORE_LEAGUES and lo < (ev.get("kickoff") or "")[:16] <= hi
    ][:limit]
    if not targets:
        return {}
    geo_cache = dict(db.get_meta("geo_cache") or {})
    now = time.time()
    weather_cache = {k: v for k, v in (db.get_meta("weather_cache") or {}).items() if now - v.get("t", 0) < CACHE_TTL}
    resolved = {}
    with ThreadPoolExecutor(max_workers=4) as pool:
        futs = {
            pool.submit(
                resolve_coords,
                (ev.get("extra") or {}).get("venue_city"),
                (ev.get("extra") or {}).get("venue_country") or ev.get("country"),
                ev.get("home"),
                db,
                geo_cache,
            ): ev
            for ev in targets
        }
        for fut in as_completed(futs):
            ev = futs[fut]
            try:
                c = fut.result()
                if c:
                    resolved[ev["id"]] = c
            except Exception as e:
                print(f"[meteo] geocoding non riuscito per {ev.get('home')}: {type(e).__name__}: {e}")

    w_dirty = _fetch_forecasts_batch([(c[0], c[1]) for c in resolved.values()], weather_cache, now)
    out = {}
    for ev in targets:
        c = resolved.get(ev["id"])
        if not c:
            continue
        kick_str = str(ev.get("kickoff") or "")[:13]
        wkey = f"{round(c[0], 1)},{round(c[1], 1)}"
        entry = weather_cache.get(wkey)
        row = (entry.get("data") or {}).get(kick_str) if entry else None
        if not row:
            continue
        temp_c, rain_mm, wind_kmh, code = row
        label, icon, adverse = _describe_wmo(code, rain_mm or 0.0, wind_kmh or 0.0)
        out[ev["id"]] = {
            "temp_c": temp_c, "rain_mm": rain_mm, "wind_kmh": wind_kmh,
            "code": code, "label": label, "icon": icon, "adverse": adverse, "city": c[2],
        }
    geo_dirty = bool(geo_cache.pop("__dirty__", False))
    if geo_dirty:
        if len(geo_cache) > 500:
            geo_cache = dict(list(geo_cache.items())[-300:])
        db.set_meta("geo_cache", geo_cache)
    if w_dirty:
        db.set_meta("weather_cache", weather_cache)
    return out
