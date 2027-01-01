"""Arricchimento facoltativo con The Odds API (https://the-odds-api.com).

Aggiunge le quote di molti bookmaker europei (1X2 e Under/Over) a decine di campionati, cosi' le
strategie "value" possono confrontare piu' bookmaker e le partite senza quote ESPN ne ricevono di vere.
Piano gratuito: 500 crediti al mese (2 per campionato scaricato): si spendono con un budget giornaliero,
dando la precedenza ai campionati con partite che non hanno nessuna quota vera.
"""
import difflib
import json
import math
import re
import time
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

BASE = "https://api.the-odds-api.com/v4"

# id campionato ESPN -> chiave The Odds API. Le chiavi si verificano ogni giorno con /sports (gratis, non
# consuma crediti): quelle non attive o sbagliate si saltano da sole.
LEAGUE_MAP = {
    # Top 5, coppe europee, Mondiale
    "700": "soccer_epl", "740": "soccer_spain_la_liga", "730": "soccer_italy_serie_a",
    "720": "soccer_germany_bundesliga", "710": "soccer_france_ligue_one",
    "775": "soccer_uefa_champs_league", "776": "soccer_uefa_europa_league",
    "20296": "soccer_uefa_europa_conference_league", "606": "soccer_fifa_world_cup",
    # seconde e terze divisioni
    "3931": "soccer_italy_serie_b", "3914": "soccer_efl_champ", "3921": "soccer_spain_segunda_division",
    "3927": "soccer_germany_bundesliga2", "3926": "soccer_france_ligue_two",
    "3915": "soccer_england_league1", "3916": "soccer_england_league2",
    # altri campionati europei
    "725": "soccer_netherlands_eredivisie", "715": "soccer_portugal_primeira_liga",
    "3901": "soccer_belgium_first_div", "3946": "soccer_turkey_super_league", "735": "soccer_spl",
    "3907": "soccer_austria_bundesliga", "3911": "soccer_switzerland_superleague",
    "3955": "soccer_greece_super_league", "3913": "soccer_denmark_superliga",
    "3960": "soccer_norway_eliteserien", "3945": "soccer_sweden_allsvenskan",
    "3939": "soccer_russia_premier_league",
    # coppe nazionali
    "3918": "soccer_fa_cup", "3920": "soccer_england_efl_cup", "3951": "soccer_spain_copa_del_rey",
    "3954": "soccer_germany_dfb_pokal", "3956": "soccer_italy_coppa_italia",
    # Americhe, Asia, Oceania
    "630": "soccer_brazil_campeonato", "745": "soccer_argentina_primera_division", "770": "soccer_usa_mls",
    "760": "soccer_mexico_ligamx", "783": "soccer_conmebol_copa_libertadores",
    "640": "soccer_chile_campeonato", "21231": "soccer_saudi_arabia_pro_league",
    "750": "soccer_japan_j_league", "3906": "soccer_australia_aleague",
    # Basket (multi-sport)
    "nba": "basketball_nba", "ncaab": "basketball_ncaab", "euroleague": "basketball_euroleague",
    "wnba": "basketball_wnba", "ncaaw": "basketball_wncaab", "nbl": "basketball_nbl",
}
# Il nome del campionato (ESPN) serve quando l'id non e' nella mappa o cambia da una stagione all'altra
NAME_HINTS = {
    "premier league": None,  # troppo generico: solo via id
    "copa sudamericana": "soccer_conmebol_copa_sudamericana", "k league 1": "soccer_korea_kleague1",
    "chinese super league": "soccer_china_superleague", "ekstraklasa": "soccer_poland_ekstraklasa",
    "league of ireland": "soccer_league_of_ireland", "veikkausliiga": "soccer_finland_veikkausliiga",
    "brazilian serie b": "soccer_brazil_serie_b", "coupe de france": "soccer_france_coupe_de_france",
    "carabao": "soccer_england_efl_cup", "efl cup": "soccer_england_efl_cup",
    "copa del rey": "soccer_spain_copa_del_rey", "swiss super league": "soccer_switzerland_superleague",
    "scottish championship": "soccer_scotland_championship", "eerste divisie": "soccer_netherlands_eerste_divisie",
    "keuken kampioen": "soccer_netherlands_eerste_divisie", "liga portugal 2": "soccer_portugal_segunda_liga",
    "3. liga": "soccer_germany_liga3", "superettan": "soccer_sweden_superettan",
    "danish 1st division": "soccer_denmark_1st_division", "primera b": None,
    "concacaf champions": "soccer_concacaf_champions_cup", "uefa nations": "soccer_uefa_nations_league",
    "world cup qualifying - uefa": "soccer_fifa_world_cup_qualifiers_europe",
    "world cup qualifying - conmebol": "soccer_fifa_world_cup_qualifiers_south_america",
}
MONTHLY_CREDITS = 500
COST_PER_LEAGUE = 2      # mercati h2h + totals, una regione
RESERVE = 20             # crediti mai toccati
DAY_MAX = 70             # al massimo per giorno, per non bruciare il mese in due giorni

EXCHANGES = {"betfair_ex_eu", "betfair_ex_uk", "betfair_ex_au", "matchbook", "smarkets"}
EXCHANGE_FEE = 0.05

# The Odds API si scarica una volta al giorno, le quote ESPN (DraftKings) a ogni giro. Una quota vecchia sembra un affare
# quando il mercato si e' gia' mosso: sulle 13.473 partite del banco di prova il "valore" visto cosi' rendeva +6,3% alla
# quota vecchia e -0,8% a quella nuova, e la variazione andava seguita per intero (scripts/banco_prova.py).
OLD_AFTER_H = 24         # oltre, se ci sono quote nuove quelle vecchie si scartano
MOVE_MIN = 0.004         # variazioni piu' piccole sono arrotondamenti
MOVE_MAX = 0.06          # un salto cosi' (notizia, infortunio) rende inutile la fotografia: si scarta

_STOP = {"fc", "cf", "ac", "sc", "afc", "club", "calcio", "de", "the", "cd", "ssc", "as", "us", "sv", "vfb", "vfl", "1."}


def _norm(name):
    s = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower()
    words = [w for w in re.split(r"[^a-z0-9.]+", s) if w and w not in _STOP]
    return " ".join(words)


_GENERIC = {"city", "united", "real", "inter", "sporting", "athletic", "atletico", "saint", "san", "santa", "dynamo", "olympic", "olympique", "racing"}


def _sim(a, b):
    a, b = _norm(a), _norm(b)
    if not a or not b:
        return 0.0
    if a == b:
        return 1.0
    shorter, longer = (a, b) if len(a) <= len(b) else (b, a)
    if len(shorter) >= 4 and shorter not in _GENERIC and re.search(rf"(?<![a-z0-9]){re.escape(shorter)}(?![a-z0-9])", longer):
        return 0.92
    return difflib.SequenceMatcher(None, a, b).ratio()


def _get(path, key, **params):
    params["apiKey"] = key
    url = f"{BASE}{path}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(url, headers={"User-Agent": "CombiBet/2.0"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read().decode("utf-8")), r.headers.get("x-requests-remaining")


def _convert(ev, swap_sides=False):
    home, away = ev["home_team"], ev["away_team"]
    if swap_sides:
        home, away = away, home
    odds = {}
    for bk in ev.get("bookmakers", []):
        book = bk.get("title", bk.get("key"))
        exchange = bk.get("key", "") in EXCHANGES or "_ex_" in bk.get("key", "")
        if exchange:
            book += " (exchange)"
        for m in bk.get("markets", []):
            outcomes = m.get("outcomes", [])
            has_draw = any(o.get("name") == "Draw" for o in outcomes)
            if m["key"] == "spreads":
                # Cerca lo spread della squadra di casa per nominare il mercato AH{pt:+g}
                home_pt = next((o.get("point") for o in outcomes if o.get("name") == home and o.get("point") is not None), None)
                if home_pt is None or abs((abs(home_pt) * 2) % 2 - 1.0) > 1e-6:
                    continue
                mkt_ah = f"AH{home_pt:+g}"
                for o in outcomes:
                    price = o.get("price")
                    if not price or price <= 1:
                        continue
                    if exchange:
                        price = round(1 + (price - 1) * (1 - EXCHANGE_FEE), 2)
                    sel = "1" if o.get("name") == home else ("2" if o.get("name") == away else None)
                    if sel:
                        odds.setdefault(mkt_ah, {}).setdefault(sel, {})[book] = price
                continue
            for o in outcomes:
                price = o.get("price")
                if not price or price <= 1:
                    continue
                if exchange:  # commissione del 5% sulle vincite
                    price = round(1 + (price - 1) * (1 - EXCHANGE_FEE), 2)
                if m["key"] == "h2h":
                    if has_draw:
                        sel, mkt = {home: "1", away: "2", "Draw": "X"}.get(o["name"]), "1X2"
                    else:
                        sel, mkt = {home: "1", away: "2"}.get(o["name"]), "ML"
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


def _active_sports(db, key, log=print):
    """Chiavi dei campionati attivi su The Odds API (calcio + basket + tennis, endpoint /sports gratis)."""
    today = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    meta = db.get_meta("oa_sports") or {}
    if meta.get("date") == today and meta.get("keys") and meta.get("v") == 2:
        return set(meta["keys"])
    try:
        data, _rem = _get("/sports", key)
        prefixes = ("soccer_", "basketball_", "tennis_")
        keys = sorted(x["key"] for x in data if str(x.get("key", "")).startswith(prefixes) and x.get("active"))
        db.set_meta("oa_sports", {"v": 2, "date": today, "keys": keys})
        return set(keys)
    except Exception as e:
        log(f"[odds-api] elenco campionati non letto ({type(e).__name__}): uso la mappa senza verifica")
        return set(meta.get("keys") or LEAGUE_MAP.values())


def _sport_for(lid, league_name, active):
    sport = LEAGUE_MAP.get(lid)
    if sport in active:
        return sport
    if sport:
        return None
    low = (league_name or "").lower()
    if lid in ("atp", "wta"):
        prefix = f"tennis_{lid}_"
        cands = [k for k in active if k.startswith(prefix)]
        if len(cands) == 1:
            return cands[0]
        for k in cands:
            tok = k.replace(prefix, "").replace("_", " ")
            if tok and any(w in low for w in tok.split() if len(w) >= 4):
                return k
        return None
    if any(w in low for w in ("women", "femen", "u19", "u20", "u21", "u23", "ncaa", "reserve")):
        return None
    for hint, sp in NAME_HINTS.items():
        if hint in low:
            return sp if sp in active else None
    return None


def _real_books(odds):
    from ..markets import EST_BOOK
    books = set()
    for sels in (odds or {}).values():
        for b in sels.values():
            books |= set(b)
    return books - {EST_BOOK}


def _budget(db, rem, now_dt):
    """Crediti spendibili oggi: quelli rimasti divisi per i giorni al rinnovo (inizio mese), meno la scorta."""
    first_next = (now_dt.replace(day=28) + timedelta(days=4)).replace(day=1)
    days_left = max(1, (first_next.date() - now_dt.date()).days)
    spent = db.get_meta("oa_spent") or {}
    used_today = int(spent.get("n", 0)) if spent.get("date") == now_dt.strftime("%Y-%m-%d") else 0
    per_day = min(DAY_MAX, max(COST_PER_LEAGUE * 4, (rem - RESERVE) // days_left))
    return max(0, min(rem - RESERVE, per_day - used_today)), used_today


def _live_fair(odds):
    """Probabilita' senza margine delle quote in tempo reale di una partita (senza stime del modello)."""
    from ..markets import EST_BOOK, consensus_probabilities
    clean = {m: {s: {b: p for b, p in books.items() if b != EST_BOOK} for s, books in sels.items()}
             for m, sels in (odds or {}).items()}
    fair = consensus_probabilities({m: s for m, s in clean.items() if all(s.values())})
    return {m: {s: round(p, 4) for s, p in sels.items()} for m, sels in fair.items() if len(sels) > 1}


def _shift(prices, k):
    """Quote di un bookmaker le cui probabilita' senza margine (power_novig) si spostano di 1/k, nessuna sopra l'originale.
    Con prezzi p^-e il metodo restituisce p qualunque sia e: si prende l'e piu' grande che non alza nessuna quota."""
    from ..markets import power_novig
    fair = power_novig(prices)
    if not fair:
        return {s: round(p * min(1.0, k[s]), 2) for s, p in prices.items()}
    new = {s: p / k[s] for s, p in fair.items()}
    tot = sum(new.values())
    new = {s: min(0.995, p / tot) for s, p in new.items()}
    e = min(1.0, min(math.log(prices[s]) / -math.log(p) for s, p in new.items()))
    return {s: max(1.01, min(prices[s], round(p ** -e, 2))) for s, p in new.items()}


def refresh(odds, ref, fair, age_h):
    """Quote scaricate `age_h` ore fa, riportate al mercato di adesso. `ref` e `fair` sono le probabilita' delle quote
    in tempo reale di allora e di adesso. Restituisce (quote, mercati confrontati col prezzo di adesso).

    Le quote piu' vecchie di un giorno si scartano se ce ne sono di nuove. Le altre si spostano quanto si e' mosso il
    mercato, mai sopra il valore visto davvero: quella quota si potrebbe giocare senza che nessuno l'abbia offerta. Per
    Pinnacle ed exchange, che fanno da prezzo giusto, le probabilita' senza margine seguono il mercato alla pari (_shift). Se una linea e' cambiata o il mercato e' saltato, cio' che non si puo'
    verificare si scarta."""
    if not fair:
        return odds, []  # nessuna quota nuova con cui confrontarle
    if age_h > OLD_AFTER_H:
        return {}, []
    out, checked, unknown, jumped = {}, [], {}, False
    for mkt, sels in odds.items():
        now, then = fair.get(mkt) or {}, (ref or {}).get(mkt) or {}
        if then and not now:
            continue  # allora c'era, adesso no: la linea si e' spostata
        if not all(s in now and then.get(s) for s in sels):
            unknown[mkt] = sels
            continue
        move = {s: now[s] - then[s] for s in sels}
        if max(abs(v) for v in move.values()) > MOVE_MAX:
            jumped = True
            continue
        checked.append(mkt)
        k = {s: then[s] / now[s] if abs(move[s]) >= MOVE_MIN else 1.0 for s in sels}
        out[mkt] = {s: {b: max(1.01, round(p * min(1.0, k[s]), 2)) for b, p in books.items()} for s, books in sels.items()}
        for b in {b for books in sels.values() for b in books if b == "Pinnacle" or "(exchange)" in b}:
            if all(b in books for books in sels.values()) and any(v != 1.0 for v in k.values()):
                for s, p in _shift({s: books[b] for s, books in sels.items()}, k).items():
                    out[mkt][s][b] = p
    if not jumped:
        out.update(unknown)
    return out, checked


def _current(cache, espn_events, now_ts, log):
    """Le quote in cache adatte ad adesso, per partita; segna sull'evento quanto sono vecchie e cosa e' stato verificato."""
    out, dropped, moved = {}, 0, 0
    at, ref = cache.get("at") or {}, cache.get("ref") or {}
    saved = cache.get("odds") or {}
    for ev in espn_events:
        odds = saved.get(ev["id"])
        if not odds:
            continue
        age_h = (now_ts - float(at.get(ev["id"]) or 0)) / 3600.0
        fresh, checked = refresh(odds, ref.get(ev["id"]), _live_fair(ev.get("odds")), age_h)
        dropped += len(odds) - len(fresh)
        moved += sum(1 for m in checked if fresh[m] != odds[m])
        if fresh:
            out[ev["id"]] = fresh
            if isinstance(ev.get("extra"), dict):
                ev["extra"]["oa_age_h"] = round(min(age_h, 999.0), 1)
                ev["extra"]["oa_checked"] = checked
    if dropped or moved:
        log(f"[odds-api] quote del giorno: {moved} mercati spostati con la variazione, {dropped} scartati perche' superati")
    return out


def fetch_daily(db, key, espn_events, log=print):
    """Scarica le quote multi-bookmaker dei campionati coperti da The Odds API e le abbina agli eventi ESPN.

    Un giro al mattino (e uno al pomeriggio nel fine settimana se resta budget). I campionati si scelgono a
    priorita': prima quelli con partite senza nessuna quota vera, poi quelli con piu' partite. Le quote gia'
    scaricate si aggiornano con la variazione del mercato o si scartano (refresh). Restituisce {id_evento_espn: odds}.
    """
    now_dt = datetime.now(timezone.utc)
    today = now_dt.strftime("%Y-%m-%d")
    now_iso = now_dt.strftime("%Y-%m-%dT%H:%M")
    cache = db.get_meta("oa_cache") or {}
    if cache.get("v") != 4:
        cache = {"v": 4, "odds": {}, "ko": {}, "date": None, "slot": None}
    ko_map = cache.get("ko") or {}
    cache["odds"] = {k: v for k, v in (cache.get("odds") or {}).items() if ko_map.get(k, "9") > now_iso}
    for part in ("ko", "at", "ref"):  # at = quando e' stata scaricata, ref = quote in tempo reale di quel momento
        cache[part] = {k: v for k, v in (cache.get(part) or {}).items() if k in cache["odds"]}
    for k in cache["odds"]:  # quote salvate prima che si segnasse la data: vale quella dell'ultimo scaricamento
        cache["at"].setdefault(k, float(cache.get("t") or 0))
    hour, wd = now_dt.hour, now_dt.weekday()
    month = now_dt.strftime("%Y-%m")
    try:
        raw_rem = db.get_meta("api_remaining")
        rem_month = db.get_meta("oa_rem_month")
        if raw_rem is None or (rem_month and rem_month != month):
            rem = MONTHLY_CREDITS
        else:
            rem = int(raw_rem)
    except (TypeError, ValueError):
        rem = MONTHLY_CREDITS
    slot = "pm" if (wd in (4, 5, 6) and hour >= 15) else "am"
    need = (cache.get("date") != today and hour >= 7) or (
        cache.get("date") == today and slot == "pm" and cache.get("slot") != "pm")
    if need and key:
        budget, used_today = _budget(db, rem, now_dt)
        active = _active_sports(db, key, log)
        cutoff_72 = (now_dt + timedelta(hours=72)).strftime("%Y-%m-%dT%H:%M")
        by_sport = {}
        for ev in espn_events:
            ko = (ev.get("kickoff") or "")[:16]
            if not (now_iso < ko <= cutoff_72):
                continue
            sp = _sport_for(str(ev.get("league_key")), ev.get("league"), active)
            if sp:
                by_sport.setdefault(sp, []).append(ev)

        def prio(item):
            _sp, evs = item
            bare = sum(1 for e in evs if not _real_books(e.get("odds")) and e["id"] not in cache["odds"])
            return (bare, len(evs))

        order = sorted(by_sport.items(), key=prio, reverse=True)
        matched, spent, downloaded = 0, 0, 0
        for sport, evs in order:
            is_tennis = sport.startswith("tennis_")
            is_basket = sport.startswith("basketball_")
            req_mkts = "h2h" if is_tennis else ("h2h,spreads,totals" if is_basket else "h2h,totals")
            cost = 1 if is_tennis else (3 if is_basket else COST_PER_LEAGUE)
            if spent + cost > budget:
                continue
            try:
                data, remaining = _get(f"/sports/{sport}/odds", key, regions="eu",
                                       markets=req_mkts, oddsFormat="decimal", dateFormat="iso")
            except urllib.error.HTTPError as e:
                log(f"[odds-api] HTTP {e.code} per {sport}")
                if e.code in (401, 429):
                    break
                continue
            except Exception as e:
                safe_msg = re.sub(r"apiKey=[^&\s'\"]+", "apiKey=***", str(e))
                log(f"[odds-api] errore {type(e).__name__}: {safe_msg}")
                continue
            spent += cost
            downloaded += 1
            if remaining is not None:
                db.set_meta("api_remaining", remaining)
                db.set_meta("oa_rem_month", month)
            for oe in data:
                t = datetime.strptime(oe["commence_time"][:19], "%Y-%m-%dT%H:%M:%S")
                best, score, swapped = None, 0.0, False
                for ev in evs:
                    k = datetime.strptime(ev["kickoff"][:19], "%Y-%m-%dT%H:%M:%S")
                    if abs((k - t).total_seconds()) > (21600 if is_tennis else 5400):
                        continue
                    sh = _sim(oe["home_team"], ev["home"])
                    sa = _sim(oe["away_team"], ev["away"])
                    if sh >= 0.55 and sa >= 0.55 and sh + sa > score:
                        best, score, swapped = ev, sh + sa, False
                    if is_tennis:
                        sh2 = _sim(oe["home_team"], ev["away"])
                        sa2 = _sim(oe["away_team"], ev["home"])
                        if sh2 >= 0.55 and sa2 >= 0.55 and sh2 + sa2 > score:
                            best, score, swapped = ev, sh2 + sa2, True
                if best and score >= 1.25:
                    conv = _convert(oe, swap_sides=swapped)
                    if conv:
                        cache["odds"][best["id"]] = conv
                        cache["ko"][best["id"]] = best["kickoff"][:16]
                        cache["at"][best["id"]] = now_dt.timestamp()
                        cache["ref"][best["id"]] = _live_fair(best.get("odds"))
                        matched += 1
        if spent > 0:
            db.set_meta("oa_spent", {"date": today, "n": used_today + spent})
            cache.update({"date": today, "slot": slot, "t": time.time()})
            db.set_meta("oa_cache", cache)
        log(f"[odds-api] {downloaded} campionati scaricati ({spent} crediti, oggi {used_today + spent}), "
            f"{matched} partite abbinate, {len(order) - downloaded} rimandati per budget; "
            f"crediti rimasti {db.get_meta('api_remaining')}")
    return _current(cache, espn_events, now_dt.timestamp(), log)
