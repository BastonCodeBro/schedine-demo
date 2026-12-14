"""Connettore facoltativo API-Football (https://www.api-football.com, piano gratuito 100 req/giorno).

Se API_FOOTBALL_KEY non e' configurata, restituisce {} senza errori.
Quando attiva, recupera con pochissime chiamate giornaliere (cache 8 ore):
  - fixtures del giorno (1 chiamata per data)
  - infortuni e squalifiche ufficiali del giorno (1 chiamata per data)
  - predizioni / formazioni dettagliate per le partite prioritarie (fino al limite di quota)
"""
import hashlib
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

from .oddsapi import _sim

BASE = "https://v3.football.api-sports.io"

# id campionato ESPN -> id lega API-Football
AF_LEAGUE_MAP = {
    "730": 135,    # Serie A
    "3931": 136,   # Serie B
    "700": 39,     # Premier League
    "3914": 40,    # Championship
    "740": 140,    # LaLiga
    "3921": 141,   # LaLiga 2
    "720": 78,     # Bundesliga
    "3927": 79,    # 2. Bundesliga
    "710": 61,     # Ligue 1
    "3926": 62,    # Ligue 2
    "775": 2,      # Champions League
    "776": 3,      # Europa League
    "20296": 848,  # Conference League
    "725": 88,     # Eredivisie
    "715": 94,     # Primeira Liga
    "3946": 203,   # Super Lig
    "3901": 144,   # Belgian Pro League
    "735": 179,    # Scottish Premiership
    "630": 71,     # Brasileirao
    "745": 128,    # Liga Profesional Argentina
    "770": 253,    # MLS
    "760": 262,    # Liga MX
    "21231": 307,  # Saudi Pro League
}
_REV_LEAGUES = {v: k for k, v in AF_LEAGUE_MAP.items()}


def _get(path, key, **params):
    q = f"?{urllib.parse.urlencode(params)}" if params else ""
    req = urllib.request.Request(
        f"{BASE}{path}{q}",
        headers={"x-apisports-key": key, "User-Agent": "CombiBet/2.0"},
    )
    with urllib.request.urlopen(req, timeout=25) as r:
        rem = r.headers.get("x-ratelimit-requests-remaining")
        return json.loads(r.read().decode("utf-8")), (int(rem) if rem and rem.isdigit() else None)


def _has_errors(res):
    err = (res or {}).get("errors")
    if isinstance(err, dict):
        return bool(err)
    if isinstance(err, list):
        return bool(err)
    return bool(err)


def _match_fixture(fx, by_league):
    lid = _REV_LEAGUES.get((fx.get("league") or {}).get("id"))
    if not lid or lid not in by_league:
        return None
    fdate = ((fx.get("fixture") or {}).get("date") or "")[:19]
    if not fdate:
        return None
    try:
        ft = datetime.strptime(fdate, "%Y-%m-%dT%H:%M:%S")
    except ValueError:
        return None
    teams = fx.get("teams") or {}
    fh = (teams.get("home") or {}).get("name", "")
    fa = (teams.get("away") or {}).get("name", "")
    best, score = None, 0.0
    for ev in by_league[lid]:
        try:
            kt = datetime.strptime(ev["kickoff"][:19], "%Y-%m-%dT%H:%M:%S")
        except ValueError:
            continue
        if abs((kt - ft).total_seconds()) > 5400:
            continue
        sh = _sim(fh, ev["home"])
        sa = _sim(fa, ev["away"])
        if sh < 0.55 or sa < 0.55:
            continue
        s = sh + sa
        if s > score:
            best, score = ev, s
    return best if best and score >= 1.25 else None


def fetch_daily(db, key, espn_events, priority_ids=None, log=print):
    """Restituisce {espn_event_id: {'injuries_home': [...], 'injuries_away': [...], 'af_advice': str}}."""
    if not key:
        return {}
    key_hash = hashlib.sha256(key.encode("utf-8")).hexdigest()[:12]
    now_ts = time.time()
    cache = db.get_meta("af_cache") or {}
    now_dt = datetime.now(timezone.utc)
    days = [now_dt.strftime("%Y-%m-%d"), (now_dt + timedelta(days=1)).strftime("%Y-%m-%d")]
    same_key = cache.get("key_hash") == key_hash
    if same_key and cache.get("suspended") and now_ts - cache.get("t", 0) < 6 * 3600:
        return {}
    if same_key and cache.get("v") == 2 and now_ts - cache.get("t", 0) < 8 * 3600 and cache.get("days") == days:
        return cache.get("data", {})

    today_str = now_dt.strftime("%Y-%m-%d")
    rem_raw = db.get_meta("af_remaining")
    if isinstance(rem_raw, dict):
        rem = rem_raw.get("remaining") if rem_raw.get("day") == today_str else None
    else:
        rem = rem_raw if (cache.get("days") or [None])[0] == today_str else None
    if same_key and rem is not None and isinstance(rem, int) and rem < 12 and cache.get("data"):
        return cache.get("data", {})

    by_league = {}
    for ev in espn_events:
        if ev.get("league_key") in AF_LEAGUE_MAP and (ev.get("kickoff") or "")[:10] in days:
            by_league.setdefault(ev["league_key"], []).append(ev)
    if not by_league:
        return {}

    fx_to_ev = {}
    out = {}
    had_error = False
    for day in days:
        try:
            res, rem_hdr = _get("/fixtures", key, date=day)
            if rem_hdr is not None:
                rem = rem_hdr
                db.set_meta("af_remaining", {"remaining": rem, "day": today_str})
            if _has_errors(res):
                err_txt = str(res.get("errors"))
                log(f"[api-football] API error su /fixtures {day}: {res.get('errors')}")
                had_error = True
                if any(w in err_txt.lower() for w in ("suspended", "access", "token")):
                    db.set_meta("af_cache", {"v": 2, "t": now_ts, "days": days, "data": {}, "key_hash": key_hash, "suspended": True})
                    return {}
                continue
        except Exception as e:
            log(f"[api-football] fixtures {day}: {type(e).__name__}: {e}")
            had_error = True
            continue
        for fx in res.get("response") or []:
            ev = _match_fixture(fx, by_league)
            if not ev:
                continue
            fid = (fx.get("fixture") or {}).get("id")
            if fid:
                teams = fx.get("teams") or {}
                fx_to_ev[fid] = (
                    ev["id"],
                    (teams.get("home") or {}).get("id"),
                    (teams.get("away") or {}).get("id"),
                )
                out.setdefault(ev["id"], {"injuries_home": [], "injuries_away": [], "af_advice": ""})

        if rem is not None and rem < 12:
            break

        try:
            inj, rem_hdr = _get("/injuries", key, date=day)
            if rem_hdr is not None:
                rem = rem_hdr
                db.set_meta("af_remaining", {"remaining": rem, "day": today_str})
            if _has_errors(inj):
                log(f"[api-football] API error su /injuries {day}: {inj.get('errors')}")
                had_error = True
                inj = {}
        except Exception as e:
            log(f"[api-football] injuries {day}: {type(e).__name__}: {e}")
            had_error = True
            inj = {}
        for item in inj.get("response") or []:
            fid = (item.get("fixture") or {}).get("id")
            if fid not in fx_to_ev:
                continue
            eid, hid, aid = fx_to_ev[fid]
            tid = (item.get("team") or {}).get("id")
            player = (item.get("player") or {}).get("name") or "?"
            reason = (item.get("player") or {}).get("reason") or item.get("type") or "out"
            txt = f"{player} ({reason})"
            if tid == hid:
                bucket = out[eid]["injuries_home"]
            elif tid == aid:
                bucket = out[eid]["injuries_away"]
            else:
                continue
            if txt not in bucket and len(bucket) < 8:
                bucket.append(txt)

    prio = set(priority_ids or ())
    if prio and (rem is None or rem >= 30):
        asked = 0
        for fid, (eid, _, _) in fx_to_ev.items():
            if eid not in prio or asked >= 10:
                continue
            try:
                pr, rem_hdr = _get("/predictions", key, fixture=fid)
                asked += 1
                if rem_hdr is not None:
                    rem = rem_hdr
                    db.set_meta("af_remaining", rem)
                if _has_errors(pr):
                    log(f"[api-football] API error su /predictions {fid}: {pr.get('errors')}")
                    break
                resp = (pr.get("response") or [{}])[0]
                preds = resp.get("predictions") or {}
                advice = preds.get("advice") or ""
                if advice:
                    out[eid]["af_advice"] = advice[:180]
                if rem is not None and rem < 20:
                    break
            except Exception as e:
                log(f"[api-football] predictions {fid}: {type(e).__name__}: {e}")
                break

    tot_inj = sum(len(v["injuries_home"]) + len(v["injuries_away"]) for v in out.values())
    if out or not had_error:
        db.set_meta("af_cache", {"v": 2, "t": now_ts, "days": days, "data": out, "key_hash": key_hash})
    log(f"[api-football] abbinate {len(out)} partite, {tot_inj} infortuni/assenze (rimaste ~{rem} req)")
    return out
