"""Statistiche avanzate gratuite da Football-Data.co.uk (CSV pubblici, 0 API key, 0 limiti).

Dalla stagione 2026/27 i CSV di Football-Data includono anche Expected Goals (HxG/AxG) oltre a tiri
totali (HS/AS), tiri in porta (HST/AST), calci d'angolo (HC/AC), falli (HF/AF), cartellini (HY/AY/HR/AR)
e arbitri (Referee). Tutto viene scaricato al massimo ogni 12 ore e salvato in cache SQLite (`fd_cache`).

Calcola per ogni squadra abbinata:
  - xgf5, xga5, xgf_season, xga_season
  - xpts (punti attesi stagionali da Poisson su HxG/AxG) e xpts_diff = pts - xpts (fortuna/sfortuna)
  - shots5, shots_a5, sot5, sot_a5, corners5, corners_a5, cards5
  - profilo arbitri (media gol e cartellini)

Gli xG di ogni partita finiscono anche nella tabella `results` (link_xg): li usa il modello statistico, che coi soli
gol prevede peggio (scripts/banco_prova.py: log loss -0,006 su 2.210 partite, tre errori standard).
"""
import csv
import io
import math
import re
import time
import unicodedata
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import date, datetime, timedelta, timezone

from .oddsapi import _sim

# Mappa league_key ESPN -> codice CSV Football-Data.co.uk
FD_LEAGUE_MAP = {
    "730": "I1",    # Serie A
    "3931": "I2",   # Serie B
    "700": "E0",    # Premier League
    "3914": "E1",   # Championship
    "740": "SP1",   # LaLiga
    "3921": "SP2",  # LaLiga 2
    "720": "D1",    # Bundesliga
    "3927": "D2",   # 2. Bundesliga
    "710": "F1",    # Ligue 1
    "3926": "F2",   # Ligue 2
    "725": "N1",    # Eredivisie
    "715": "P1",    # Primeira Liga
    "3901": "B1",   # Belgian Pro League
    "3946": "T1",   # Super Lig
    "735": "SC0",   # Scottish Premiership
    "3955": "G1",   # Greek Super League
}

CACHE_TTL = 12 * 3600
CACHE_V = 2  # aumentarlo quando cambia cosa si legge dai CSV: i campionati in cache si riscaricano
MAX_POISSON_G = 8

# Alias frequenti tra nomi ESPN e nomi abbreviati di Football-Data.co.uk
_ALIASES = {
    "internazionale": "inter",
    "inter milan": "inter",
    "ac milan": "milan",
    "as roma": "roma",
    "hellas verona": "verona",
    "manchester united": "man united",
    "manchester city": "man city",
    "nottingham forest": "nottm forest",
    "wolverhampton wanderers": "wolves",
    "tottenham hotspur": "tottenham",
    "newcastle united": "newcastle",
    "west ham united": "west ham",
    "brighton hove albion": "brighton",
    "leicester city": "leicester",
    "ipswich town": "ipswich",
    "leeds united": "leeds",
    "paris saint germain": "paris sg",
    "olympique marseille": "marseille",
    "olympique de marseille": "marseille",
    "olympique lyonnais": "lyon",
    "olympique lyon": "lyon",
    "stade rennais": "rennes",
    "stade brestois": "brest",
    "as monaco": "monaco",
    "lille osc": "lille",
    "atletico madrid": "ath madrid",
    "atletico de madrid": "ath madrid",
    "athletic club": "ath bilbao",
    "athletic bilbao": "ath bilbao",
    "real betis": "betis",
    "real sociedad": "sociedad",
    "celta vigo": "celta",
    "rc celta": "celta",
    "deportivo alaves": "alaves",
    "rayo vallecano": "vallecano",
    "espanyol": "espanol",
    "bayer leverkusen": "leverkusen",
    "borussia dortmund": "dortmund",
    "borussia monchengladbach": "mgladbach",
    "eintracht frankfurt": "ein frankfurt",
    "vfb stuttgart": "stuttgart",
    "sc freiburg": "freiburg",
    "vfl wolfsburg": "wolfsburg",
    "fsv mainz 05": "mainz",
    "mainz 05": "mainz",
    "fc augsburg": "augsburg",
    "werder bremen": "werder bremen",
    "union berlin": "union berlin",
    "fc st pauli": "st pauli",
    "1 fc heidenheim": "heidenheim",
    "tsg hoffenheim": "hoffenheim",
    "sporting cp": "sp lisbon",
    "sporting lisbon": "sp lisbon",
    "fc porto": "porto",
    "sl benfica": "benfica",
    "sc braga": "sp braga",
    "vitoria guimaraes": "guimaraes",
    "psv eindhoven": "psv eindhoven",
    "ajax amsterdam": "ajax",
    "az alkmaar": "az alkmaar",
    "fc twente": "twente",
    "fc utrecht": "utrecht",
    "club brugge": "club brugge",
    "royale union saint gilloise": "st gilloise",
    "union st gilloise": "st gilloise",
    "rsc anderlecht": "anderlecht",
    "krc genk": "genk",
    "fenerbahce": "fenerbahce",
    "galatasaray": "galatasaray",
    "besiktas": "besiktas",
    "trabzonspor": "trabzonspor",
    "queens park rangers": "qpr",
    "cologne": "koln",
    "aek athens": "aek",
    "oh leuven": "oud heverlee leuven",
    "istanbul basaksehir": "buyuksehyr",
    "erzurum bb": "erzurumspor",
    "amed sfk": "amedspor",
    "celta fortuna": "celta b",
    "real sociedad ii": "sociedad b",
    "heart of midlothian": "hearts",
    "deportivo": "la coruna",
}


def _norm(name):
    s = unicodedata.normalize("NFD", str(name or ""))
    s = "".join(ch for ch in s if unicodedata.category(ch) != "Mn")
    s = re.sub(r"[^a-z0-9]+", " ", s.lower()).strip()
    s = re.sub(r"\b(fc|cf|sc|ac|as|us|ss|sd|cd|ud|rc|rcd|afc|cfc|ssc|sv|vfl|vfb|fsv|tsg|bsc|fk|sk|bk)\b", " ", s)
    s = " ".join(s.split())
    return _ALIASES.get(s, s)


def _season_code(now=None):
    """Restituisce il codice stagione di 4 cifre usato da Football-Data (es. agosto 2026 -> '2627')."""
    dt = now or datetime.now(timezone.utc)
    y = dt.year if dt.month >= 7 else dt.year - 1
    return f"{y % 100:02d}{(y + 1) % 100:02d}"


def _fnum(row, key):
    val = row.get(key)
    if val is None or val == "":
        return None
    try:
        v = float(str(val).replace(",", ".").strip())
        return v if math.isfinite(v) and v >= 0 else None
    except (TypeError, ValueError):
        return None


def _poisson_xpts(lh, la):
    """Punti attesi (home_xpts, away_xpts) da una coppia di xG via distribuzione di Poisson."""
    if lh is None or la is None:
        return None, None
    lh = max(0.05, min(6.0, float(lh)))
    la = max(0.05, min(6.0, float(la)))
    ph = [math.exp(-lh) * (lh ** k) / math.factorial(k) for k in range(MAX_POISSON_G + 1)]
    pa = [math.exp(-la) * (la ** k) / math.factorial(k) for k in range(MAX_POISSON_G + 1)]
    pw = pd = pl = 0.0
    for i, pi in enumerate(ph):
        for j, pj in enumerate(pa):
            p = pi * pj
            if i > j:
                pw += p
            elif i == j:
                pd += p
            else:
                pl += p
    tot = pw + pd + pl
    if tot <= 0:
        return None, None
    pw, pd, pl = pw / tot, pd / tot, pl / tot
    return 3.0 * pw + pd, 3.0 * pl + pd


def _parse_csv(text):
    """Estrae statistiche per squadra (stagione + ultime 5) e profilo arbitri da un CSV Football-Data."""
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    by_team = {}
    refs = {}
    matches = []  # partite con xG, per la tabella dei risultati
    for row in reader:
        ht = (row.get("HomeTeam") or "").strip()
        at = (row.get("AwayTeam") or "").strip()
        hg = _fnum(row, "FTHG")
        ag = _fnum(row, "FTAG")
        if not ht or not at or hg is None or ag is None:
            continue
        hxg, axg = _fnum(row, "HxG"), _fnum(row, "AxG")
        hs, a_s = _fnum(row, "HS"), _fnum(row, "AS")
        hst, ast = _fnum(row, "HST"), _fnum(row, "AST")
        hc, ac = _fnum(row, "HC"), _fnum(row, "AC")
        hy, ay = _fnum(row, "HY"), _fnum(row, "AY")
        hr, ar = _fnum(row, "HR"), _fnum(row, "AR")
        hf, af = _fnum(row, "HF"), _fnum(row, "AF")
        pts_h = 3.0 if hg > ag else (1.0 if hg == ag else 0.0)
        pts_a = 3.0 if ag > hg else (1.0 if hg == ag else 0.0)
        xpts_h, xpts_a = _poisson_xpts(hxg, axg)
        if hxg is not None and axg is not None:
            try:
                day = datetime.strptime((row.get("Date") or "").strip(), "%d/%m/%Y").date().isoformat()
                matches.append({"day": day, "home": ht, "away": at, "hg": int(hg), "ag": int(ag), "xg": (hxg, axg), "sot": (hst, ast)})
            except ValueError:
                pass  # riga senza data: serve solo alle medie di squadra

        by_team.setdefault(ht, []).append({
            "gf": hg, "ga": ag, "pts": pts_h, "xgf": hxg, "xga": axg, "xpts": xpts_h,
            "s": hs, "sa": a_s, "sot": hst, "sota": ast, "c": hc, "ca": ac,
            "cards": (hy or 0.0) + 2.0 * (hr or 0.0) if (hy is not None or hr is not None) else None,
        })
        by_team.setdefault(at, []).append({
            "gf": ag, "ga": hg, "pts": pts_a, "xgf": axg, "xga": hxg, "xpts": xpts_a,
            "s": a_s, "sa": hs, "sot": ast, "sota": hst, "c": ac, "ca": hc,
            "cards": (ay or 0.0) + 2.0 * (ar or 0.0) if (ay is not None or ar is not None) else None,
        })

        ref = (row.get("Referee") or "").strip()
        if ref:
            acc = refs.setdefault(ref, {"n": 0, "goals": 0.0, "yellows": 0.0, "reds": 0.0, "fouls": 0.0})
            acc["n"] += 1
            acc["goals"] += hg + ag
            if hy is not None and ay is not None:
                acc["yellows"] += hy + ay
            if hr is not None and ar is not None:
                acc["reds"] += hr + ar
            if hf is not None and af is not None:
                acc["fouls"] += hf + af

    def _avg(games, field):
        vals = [g[field] for g in games if g.get(field) is not None]
        return round(sum(vals) / len(vals), 2) if vals else None

    teams_out = {}
    for tname, games in by_team.items():
        last5 = games[-5:]
        pts_tot = sum(g["pts"] for g in games)
        xpts_vals = [g["xpts"] for g in games if g.get("xpts") is not None]
        xpts_tot = round(sum(xpts_vals), 2) if len(xpts_vals) >= 3 else None
        xg_valid5 = [g for g in last5 if g.get("xgf") is not None and g.get("xga") is not None]
        rec = {
            "name": tname,
            "n": len(games),
            "shots5": _avg(last5, "s"),
            "shots_a5": _avg(last5, "sa"),
            "sot5": _avg(last5, "sot"),
            "sot_a5": _avg(last5, "sota"),
            "corners5": _avg(last5, "c"),
            "corners_a5": _avg(last5, "ca"),
            "cards5": _avg(last5, "cards"),
        }
        if len(xg_valid5) >= 2:
            rec["xgf5"] = round(sum(g["xgf"] for g in xg_valid5) / len(xg_valid5), 2)
            rec["xga5"] = round(sum(g["xga"] for g in xg_valid5) / len(xg_valid5), 2)
        xg_season = [g for g in games if g.get("xgf") is not None and g.get("xga") is not None]
        if len(xg_season) >= 3:
            rec["xgf_season"] = round(sum(g["xgf"] for g in xg_season) / len(xg_season), 2)
            rec["xga_season"] = round(sum(g["xga"] for g in xg_season) / len(xg_season), 2)
        if xpts_tot is not None and len(xpts_vals) == len(games):
            rec["pts"] = round(pts_tot, 1)
            rec["xpts"] = xpts_tot
            rec["xpts_diff"] = round(pts_tot - xpts_tot, 2)
        teams_out[_norm(tname)] = rec

    refs_out = {}
    for rname, a in refs.items():
        if a["n"] >= 3:
            refs_out[_norm(rname)] = {
                "name": rname,
                "n": a["n"],
                "avg_goals": round(a["goals"] / a["n"], 2),
                "avg_yellows": round(a["yellows"] / a["n"], 2),
                "avg_reds": round(a["reds"] / a["n"], 2),
                "avg_fouls": round(a["fouls"] / a["n"], 1),
            }
    return {"teams": teams_out, "refs": refs_out, "matches": matches}


def _fetch_league_csv(code, season, timeout=8):
    url = f"https://www.football-data.co.uk/mmz4281/{season}/{code}.csv"
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 CombiBet/2.0"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(2_500_000).decode("utf-8-sig", "replace")


def _match_team(team_name, teams_map):
    if not team_name or not teams_map:
        return None
    nk = _norm(team_name)
    if nk in teams_map:
        return teams_map[nk]
    best, best_s = None, 0.0
    for k, rec in teams_map.items():
        if nk and k and (nk in k or k in nk) and min(len(nk), len(k)) >= 4:
            return rec
        s = _sim(nk, k)
        if s > best_s:
            best, best_s = rec, s
    return best if best_s >= 0.72 else None


def _same_team(a, b):
    a, b = _norm(a), _norm(b)
    return bool(a and b) and (a == b or (min(len(a), len(b)) >= 4 and (a in b or b in a)) or _sim(a, b) >= 0.72)


def link_xg(db, code, matches):
    """Scrive gli xG (e i tiri in porta) di un campionato nella tabella `results`, che arriva da ESPN con altri nomi.
    Una partita si abbina solo se coincidono risultato, giorno (+/- 1 per i fusi orari) e le due squadre, senza dubbi."""
    keys = [k for k, c in FD_LEAGUE_MAP.items() if c == code]
    if db is None or not matches or not keys:
        return 0
    rows = db.q(f"""SELECT id, day, home, away, hg, ag FROM results
                    WHERE (xg_h IS NULL OR xg_h < 0) AND day >= ? AND league_key IN ({','.join('?' * len(keys))})""",
                (min(m["day"] for m in matches), *keys))
    by_day = {}
    for m in matches:
        by_day.setdefault(m["day"], []).append(m)
    updates = []
    for r in rows:
        d = date.fromisoformat(r["day"])
        found = [m for k in (-1, 0, 1) for m in by_day.get((d + timedelta(days=k)).isoformat(), ())
                 if (m["hg"], m["ag"]) == (r["hg"], r["ag"]) and _same_team(r["home"], m["home"]) and _same_team(r["away"], m["away"])]
        if len(found) == 1:
            m = found[0]
            updates.append((*m["xg"], *(None if v is None else int(v) for v in m["sot"]), r["id"]))
    if updates:
        with db.lock:
            db.conn.executemany("""UPDATE results SET xg_h=?, xg_a=?, sot_h=COALESCE(?, sot_h), sot_a=COALESCE(?, sot_a)
                                   WHERE id=?""", updates)
            db.conn.commit()
    return len(updates)


def match_referee(ref_name, refs_map):
    """Abbina il nome dell'arbitro ESPN (es. 'Michael Oliver') a Football-Data (es. 'M Oliver')."""
    if not ref_name or not refs_map:
        return None
    nk = _norm(ref_name)
    if nk in refs_map:
        return refs_map[nk]
    parts = nk.split()
    if not parts:
        return None
    last = parts[-1]
    if len(last) >= 4:
        for k, rec in refs_map.items():
            kp = k.split()
            if kp and kp[-1] == last:
                if len(parts) == 1 or len(kp) == 1 or parts[0][0] == kp[0][0]:
                    return rec
    return None


def fetch_daily(db, events, log=print):
    """Scarica (cache 12h per lega) i CSV Football-Data delle leghe con partite aperte.
    Restituisce {event_id: {'home': {...}, 'away': {...}, 'refs': {...}}}."""
    if not events:
        return {}
    needed_codes = sorted({FD_LEAGUE_MAP[ev["league_key"]] for ev in events if ev.get("league_key") in FD_LEAGUE_MAP})
    if not needed_codes:
        return {}

    now = time.time()
    season = _season_code()
    cache = db.get_meta("fd_cache") if db is not None else None
    cache = cache if isinstance(cache, dict) and cache.get("season") == season else {"season": season, "leagues": {}}
    leagues_cache = cache.setdefault("leagues", {})

    to_fetch = [
        c for c in needed_codes
        if not isinstance(leagues_cache.get(c), dict) or leagues_cache[c].get("v") != CACHE_V
        or now - float(leagues_cache[c].get("t") or 0) >= CACHE_TTL
    ]
    if to_fetch:
        fetched = linked = 0
        with ThreadPoolExecutor(max_workers=min(6, len(to_fetch))) as pool:
            futs = {pool.submit(_fetch_league_csv, code, season): code for code in to_fetch}
            for fut in as_completed(futs):
                code = futs[fut]
                try:
                    csv_txt = fut.result()
                    parsed = _parse_csv(csv_txt)
                    leagues_cache[code] = {"t": now, "v": CACHE_V, "teams": parsed["teams"], "refs": parsed["refs"]}
                    fetched += 1
                    linked += link_xg(db, code, parsed["matches"])
                except Exception:
                    # Backoff breve 2h se la singola lega fallisce, senza sporcare i log
                    prev_entry = leagues_cache.get(code) if isinstance(leagues_cache.get(code), dict) else {}
                    leagues_cache[code] = {
                        "t": now - CACHE_TTL + 2 * 3600, "v": CACHE_V,
                        "teams": prev_entry.get("teams") or {},
                        "refs": prev_entry.get("refs") or {},
                    }
        if db is not None:
            db.set_meta("fd_cache", cache)
        if fetched:
            log(f"[football-data] aggiornati {fetched}/{len(to_fetch)} campionati ({season}, con xG/tiri/corner); "
                f"xG aggiunti a {linked} risultati")

    out = {}
    for ev in events:
        code = FD_LEAGUE_MAP.get(ev.get("league_key"))
        if not code:
            continue
        ldata = leagues_cache.get(code)
        if not isinstance(ldata, dict) or not ldata.get("teams"):
            continue
        ht = _match_team(ev.get("home"), ldata["teams"])
        at = _match_team(ev.get("away"), ldata["teams"])
        if ht or at or ldata.get("refs"):
            out[ev["id"]] = {"home": ht or {}, "away": at or {}, "refs": ldata.get("refs") or {}}
    return out
