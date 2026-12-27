"""Partite REALI di tutto il mondo dall'API pubblica di ESPN (gratuita, senza chiave).

- calendario e risultati di ~220 competizioni (campionati, coppe, nazionali)
- quote reali DraftKings: 1X2, Under/Over, handicap
- con una chiave The Odds API: quote di molti bookmaker europei per i campionati principali
- tutti gli altri mercati: quote STIMATE dal modello (bookmaker "Stima (modello)")

Nota: e' un'API pubblica ma non documentata ufficialmente: puo' cambiare senza preavviso.
"""
import json
import re
import threading
import time
import urllib.error
import urllib.request
import zlib
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from ..dossier import CORE_LEAGUES
from ..markets import add_estimated_markets, add_scorer_markets, consensus_probabilities, fit_lambdas
from . import oddsapi
from ..silenzio import ignored

SCOREBOARD = "https://site.api.espn.com/apis/site/v2/sports/soccer/all/scoreboard"
LEAGUES = "https://site.api.espn.com/apis/site/v2/leagues/dropdown?sport=soccer&limit=1000"
ROSTER_URL = "https://site.api.espn.com/apis/site/v2/sports/soccer/{slug}/teams/{tid}/roster"
SUMMARY_URL = "https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event={eid}"

COUNTRY = {
    "ita": "Italia", "eng": "Inghilterra", "esp": "Spagna", "ger": "Germania", "fra": "Francia",
    "por": "Portogallo", "ned": "Olanda", "bel": "Belgio", "tur": "Turchia", "sco": "Scozia",
    "usa": "USA", "mex": "Messico", "bra": "Brasile", "arg": "Argentina", "chi": "Cile",
    "col": "Colombia", "uru": "Uruguay", "per": "Peru'", "ecu": "Ecuador", "par": "Paraguay",
    "bol": "Bolivia", "ven": "Venezuela", "jpn": "Giappone", "kor": "Corea del Sud", "chn": "Cina",
    "aus": "Australia", "ksa": "Arabia Saudita", "rsa": "Sudafrica", "rus": "Russia", "gre": "Grecia",
    "aut": "Austria", "sui": "Svizzera", "den": "Danimarca", "nor": "Norvegia", "swe": "Svezia",
    "uefa": "Europa", "fifa": "Mondo", "conmebol": "Sudamerica", "concacaf": "Nord America",
    "caf": "Africa", "afc": "Asia", "ind": "India", "irl": "Irlanda", "wal": "Galles",
    "cyp": "Cipro", "isr": "Israele", "egy": "Egitto", "mar": "Marocco", "nga": "Nigeria",
    "crc": "Costa Rica", "hon": "Honduras", "gua": "Guatemala", "slv": "El Salvador", "can": "Canada",
    "pol": "Polonia", "cze": "Rep. Ceca", "rou": "Romania", "hrv": "Croazia", "srb": "Serbia",
    "ukr": "Ucraina", "hun": "Ungheria", "svk": "Slovacchia", "bul": "Bulgaria", "fin": "Finlandia",
    "isl": "Islanda", "uae": "Emirati Arabi", "qat": "Qatar", "tha": "Thailandia", "idn": "Indonesia",
    "nzl": "Nuova Zelanda",
}
FINAL = {"STATUS_FULL_TIME", "STATUS_FINAL"}
EXTRA = {"STATUS_FINAL_AET", "STATUS_FINAL_PEN", "STATUS_END_OF_EXTRATIME", "STATUS_FINAL_OT"}
DEAD = {"STATUS_POSTPONED", "STATUS_CANCELED", "STATUS_CANCELLED", "STATUS_ABANDONED",
        "STATUS_FORFEIT", "STATUS_SUSPENDED", "STATUS_WALKOVER", "STATUS_RETIRED"}


_MAX_READ = 15_000_000
_MAX_DECOMPRESS = 30_000_000


def _extract_boxscore_stats(summary):
    """Estrae (xg_h, xg_a, sot_h, sot_a) dal summary ESPN. Ritorna None per i campi mancanti."""
    if not isinstance(summary, dict):
        return None, None, None, None
    teams = (summary.get("boxscore") or {}).get("teams") or []
    vals = {"home": {}, "away": {}}
    for t in teams:
        side = (t.get("homeAway") or "").lower()
        if side not in vals:
            continue
        for st in t.get("statistics") or []:
            name = (st.get("name") or "").strip()
            raw = st.get("displayValue") if st.get("displayValue") is not None else st.get("value")
            if not name or raw is None or raw == "":
                continue
            try:
                vals[side][name] = float(str(raw).replace(",", ".").replace("%", "").strip())
            except (TypeError, ValueError):
                continue

    def _pick(side, keys):
        for k in keys:
            if k in vals[side]:
                return vals[side][k]
        return None

    xg_h = _pick("home", ("expectedGoals", "xg", "expected_goals"))
    xg_a = _pick("away", ("expectedGoals", "xg", "expected_goals"))
    sot_h = _pick("home", ("shotsOnTarget", "shots_on_target"))
    sot_a = _pick("away", ("shotsOnTarget", "shots_on_target"))
    return (
        round(xg_h, 3) if xg_h is not None else None,
        round(xg_a, 3) if xg_a is not None else None,
        int(round(sot_h)) if sot_h is not None else None,
        int(round(sot_a)) if sot_a is not None else None,
    )


def _extract_lineups(summary):
    """Estrae le formazioni titolari dal summary ESPN se disponibili (>=9 titolari per lato)."""
    if not isinstance(summary, dict):
        return None
    rosters = summary.get("rosters") or []
    out = {}
    for r in rosters:
        side = (r.get("homeAway") or "").lower()
        if side not in ("home", "away"):
            continue
        formation = (r.get("formation") or "").strip()
        xi = []
        for p in r.get("roster") or []:
            if not p.get("starter"):
                continue
            ath = p.get("athlete") or {}
            name = (ath.get("displayName") or ath.get("shortName") or ath.get("fullName") or "").strip()
            if name:
                xi.append(name)
        if len(xi) >= 9:
            out[side] = {"formation": formation, "xi": xi[:11]}
    return out if ("home" in out and "away" in out) else None


def _fetch(url):
    req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 CombiBet/2.0",
                                               "Accept-Encoding": "gzip"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=30) as r:
                raw = r.read(_MAX_READ)
                if r.headers.get("Content-Encoding") == "gzip" or raw[:2] == b"\x1f\x8b":
                    raw = zlib.decompressobj(16 + zlib.MAX_WBITS).decompress(raw, _MAX_DECOMPRESS)
                return json.loads(raw.decode("utf-8"))
        except urllib.error.HTTPError as e:
            # 4xx permanenti (es. 404 su roster/summary inesistenti): inutile ritentare 3 volte sprecando 7s
            if 400 <= e.code < 500 and e.code != 429:
                return None
            if attempt == 2:
                print(f"[espn] errore su {url}: HTTP {e.code}")
                return None
            time.sleep(2 + attempt * 3)
        except Exception as e:
            if attempt == 2:
                print(f"[espn] errore su {url}: {type(e).__name__}: {e}")
                return None
            time.sleep(2 + attempt * 3)


def american_to_decimal(v):
    if v is None:
        return None
    s = str(v).strip().upper()
    if s in ("EVEN", "EV"):
        return 2.0
    try:
        x = float(s.replace("+", ""))
    except ValueError:
        return None
    if x == 0:
        return None
    return round(1 + x / 100, 2) if x > 0 else round(1 + 100 / abs(x), 2)


def _close(side):
    """Quota attuale ('close') o, se manca, d'apertura."""
    if not side:
        return None, None
    for k in ("close", "current", "open"):
        d = side.get(k)
        if d and d.get("odds") is not None:
            return d.get("line"), d.get("odds")
    return None, None


def _line(txt):
    if txt is None:
        return None
    m = re.search(r"[-+]?\d+(\.\d+)?", str(txt))
    return float(m.group()) if m else None


def parse_odds(comp):
    odds = {}
    for o in comp.get("odds") or []:
        if not isinstance(o, dict):
            continue
        book = (o.get("provider") or {}).get("displayName") or (o.get("provider") or {}).get("name") or "ESPN"
        ml = o.get("moneyline") or {}
        vals = {}
        for sel, side in (("1", "home"), ("X", "draw"), ("2", "away")):
            _, v = _close(ml.get(side))
            vals[sel] = american_to_decimal(v)
        if not all(vals.values()):  # formato vecchio
            vals = {"1": american_to_decimal((o.get("homeTeamOdds") or {}).get("moneyLine")),
                    "X": american_to_decimal((o.get("drawOdds") or {}).get("moneyLine")),
                    "2": american_to_decimal((o.get("awayTeamOdds") or {}).get("moneyLine"))}
        if all(vals.values()):
            for sel, v in vals.items():
                odds.setdefault("1X2", {}).setdefault(sel, {})[book] = v
        tot = o.get("total") or {}
        lo, vo = _close(tot.get("over"))
        lu, vu = _close(tot.get("under"))
        line = _line(lo) if lo else o.get("overUnder")
        if line is not None and (line * 2) % 2 == 1 and vo and vu:
            line = abs(line)
            odds.setdefault(f"OU{line:g}", {}).setdefault("Over", {})[book] = american_to_decimal(vo)
            odds[f"OU{line:g}"].setdefault("Under", {})[book] = american_to_decimal(vu)
        ps = o.get("pointSpread") or {}
        lh, vh = _close(ps.get("home"))
        _, va = _close(ps.get("away"))
        hl = _line(lh)
        if hl is not None and (hl * 2) % 2 == 1 and abs(hl) <= 3.5 and vh and va:
            key = f"AH{hl:+g}"
            odds.setdefault(key, {}).setdefault("1", {})[book] = american_to_decimal(vh)
            odds[key].setdefault("2", {})[book] = american_to_decimal(va)
    # pulizia: niente quote assurde
    for mkt in list(odds):
        for sel in list(odds[mkt]):
            odds[mkt][sel] = {b: p for b, p in odds[mkt][sel].items() if p and 1.0 < p < 500}
    return odds


def open_1x2(comp):
    """Quote 1X2 d'apertura (DraftKings): servono a misurare il movimento del mercato."""
    for o in comp.get("odds") or []:
        if not isinstance(o, dict):
            continue
        ml = o.get("moneyline") or {}
        vals = {}
        for sel, side in (("1", "home"), ("X", "draw"), ("2", "away")):
            vals[sel] = american_to_decimal(((ml.get(side) or {}).get("open") or {}).get("odds"))
        if all(vals.values()):
            return vals
    return None


def _minute(disp):
    m = re.match(r"\s*(\d+)", str(disp or ""))
    return int(m.group(1)) if m else None


def parse_score(comp, status_name):
    """Punteggio a fine 90' e primo tempo dai dettagli dei gol. None se non affidabile."""
    teams = {t["team"]["id"]: t["homeAway"] for t in comp["competitors"]}
    final = {}
    for t in comp["competitors"]:
        raw_sc = t.get("score")
        if raw_sc is None or str(raw_sc).strip() == "":
            return None
        try:
            final[t["homeAway"]] = int(float(raw_sc))
        except (TypeError, ValueError):
            return None
    goals = []
    for d in comp.get("details") or []:
        if not d.get("scoringPlay") or d.get("shootout"):
            continue
        side = teams.get((d.get("team") or {}).get("id"))
        mnt = _minute((d.get("clock") or {}).get("displayValue"))
        if side is None or mnt is None:
            continue
        own = bool(d.get("ownGoal"))
        aths = d.get("athletesInvolved") or []
        scorer = (aths[0].get("displayName") or aths[0].get("shortName") or "").strip() if aths and not own else ""
        goals.append((side, mnt, own, scorer))

    def count(flip_own, upto):
        c = {"home": 0, "away": 0}
        for side, mnt, own, _ in goals:
            if mnt > upto:
                continue
            if own and flip_own:
                side = "away" if side == "home" else "home"
            c[side] += 1
        return c

    def scorers_upto(upto):
        seen_sc = []
        for _, mnt, own, sc in goals:
            if mnt <= upto and not own and sc and sc not in seen_sc:
                seen_sc.append(sc)
        return seen_sc

    def consistent(flip):
        c = count(flip, 999)
        return c["home"] == final["home"] and c["away"] == final["away"]

    flip = None
    if consistent(False):
        flip = False
    elif consistent(True):
        flip = True
    if status_name in FINAL:
        sc_list = scorers_upto(999) if (flip is not None or (final["home"] + final["away"] == 0)) else None
        score = {"h": final["home"], "a": final["away"], "hth": None, "hta": None, "scorers": sc_list}
        if flip is not None:
            ht = count(flip, 45)
            score["hth"], score["hta"] = ht["home"], ht["away"]
        return score
    # supplementari / rigori: le scommesse valgono sui 90'
    if flip is None:
        return None
    ft, ht = count(flip, 90), count(flip, 45)
    return {"h": ft["home"], "a": ft["away"], "hth": ht["home"], "hta": ht["away"], "scorers": scorers_upto(90)}


def _kick_dt(raw):
    try:
        return datetime.strptime(str(raw)[:16], "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)
    except (TypeError, ValueError):
        return None


def _provisional_nil(comp, status_name):
    """0-0 dato per finale senza nessun dettaglio ne' statistica: e' spesso un segnaposto che ESPN corregge
    ore dopo (es. Montedio-Vegalta del 29/11, salvata 0-0 e finita 0-3)."""
    if status_name not in FINAL:
        return False
    teams = comp.get("competitors") or []
    if any(int(t.get("score") or 0) for t in teams):
        return False
    if comp.get("details"):
        return False
    return not any(t.get("statistics") for t in teams)


def _placeholder_team(name):
    n = str(name or "").strip().lower()
    return (not n or n.startswith(("tbd", "tba", "winner ", "loser ", "vincente ")) or n in ("to be determined", "?")
            or n.endswith((" tbd", " tba")))


def _same_score(old, new):
    for k in ("h", "a", "hth", "hta"):
        if old.get(k) != new.get(k):
            return False
    return (old.get("scorers") or None) == (new.get("scorers") or None)


class EspnProvider:
    name = "real"
    label = "Partite reali (ESPN)"

    def __init__(self, db, cfg):
        self.db = db
        self.cfg = cfg
        self.horizon_h = cfg.get("bot_horizon_hours", 72)
        self.min_minutes = cfg.get("bot_min_minutes", 20)
        self.catalog_h = cfg.get("catalog_hours", 168)
        self.odds_key = (cfg.get("odds_api") or {}).get("key", "")
        self.last_error = None
        self._sb_cache = {}
        self._sb_lock = threading.Lock()

    def now(self):
        return datetime.now(timezone.utc)

    def clock_label(self):
        last = self.db.get_meta("espn_last")
        when = datetime.fromtimestamp(last, timezone.utc).strftime("%d/%m %H:%M UTC") if last else "mai"
        rem = self.db.get_meta("api_remaining")
        extra = f" - richieste The Odds API rimaste: {rem}" if rem is not None else ""
        return f"Ultimo aggiornamento: {when}{extra}"

    def _leagues(self):
        cache = self.db.get_meta("espn_leagues")
        if cache and time.time() - cache["t"] < 7 * 86400:
            return cache["map"]
        data = _fetch(LEAGUES)
        if not data:
            return cache["map"] if cache else {}
        m = {l["id"]: {"name": l.get("name", ""), "slug": l.get("slug", "")} for l in data.get("leagues", [])}
        self.db.set_meta("espn_leagues", {"t": time.time(), "map": m})
        return m

    def _scoreboard(self, day):
        key = f"{day:%Y%m%d}"
        with self._sb_lock:
            if key in self._sb_cache:
                return self._sb_cache[key]
        data = _fetch(f"{SCOREBOARD}?dates={key}&limit=1000")
        events = (data or {}).get("events", []) if data else None
        if events is not None:
            with self._sb_lock:
                self._sb_cache[key] = events
        return events

    # --- interfaccia provider ---------------------------------------------------
    def prepare(self):
        with self._sb_lock:
            self._sb_cache.clear()
        leagues = self._leagues()
        now = self.now()
        start_d = -1 if now.hour < 7 else 0
        days = [now + timedelta(days=d) for d in range(start_d, 8)]
        with ThreadPoolExecutor(max_workers=4) as pool:
            day_events = list(pool.map(self._scoreboard, days))
        seen = {}
        ok = False
        for events in day_events:
            if events is None:
                continue
            ok = True
            for e in events:
                try:
                    ev = self._event(e, leagues, now)
                except Exception as ex:  # un evento strano non blocca gli altri
                    print(f"[espn] evento {e.get('id')} ignorato: {type(ex).__name__}: {ex}")
                    ev = None
                if ev and ev["id"] not in seen:
                    seen[ev["id"]] = ev
        if not ok:
            self.last_error = "ESPN non raggiungibile"
            return False
        # Integra Basket (NBA / NCAAB) e Tennis (ATP / WTA) gratuiti da ESPN
        try:
            from . import multisport
            for mev in multisport.upcoming(self.db, now=now, catalog_h=self.catalog_h):
                if mev["id"] not in seen:
                    seen[mev["id"]] = mev
        except Exception as ex:
            print(f"[espn] multisport saltato: {type(ex).__name__}: {ex}")
        stored_ok = self._store(list(seen.values()))
        if stored_ok:
            try:
                self.enrich_prematch_lineups(self.db.open_events())
            except Exception as ex:
                print(f"[espn] lineups pre-match saltate: {type(ex).__name__}: {ex}")
        return stored_ok

    def _event(self, e, leagues, now):
        comp = e["competitions"][0]
        if e["status"]["type"].get("state") != "pre":
            return None
        kick = datetime.strptime(e["date"][:16], "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)
        if kick <= now or kick > now + timedelta(hours=self.catalog_h):
            return None
        odds = parse_odds(comp)
        lid = e["uid"].split("~")[1].replace("l:", "") if "~" in e["uid"] else ""
        lg = leagues.get(lid, {})
        slug = lg.get("slug", "")
        hc = next(t for t in comp["competitors"] if t["homeAway"] == "home")
        ac = next(t for t in comp["competitors"] if t["homeAway"] == "away")
        home, away = hc["team"]["displayName"], ac["team"]["displayName"]
        if _placeholder_team(home) or _placeholder_team(away):
            return None  # squadre ancora da decidere (es. "TBD Home"): niente giocate su partite fantasma

        def _rec(c):
            return ((c.get("records") or [{}])[0] or {}).get("summary", "")

        return {
            "id": "espn-" + e["id"], "provider": "real", "sport": "soccer", "league_key": lid,
            "league": lg.get("name") or (e.get("season") or {}).get("slug", "Calcio"),
            "country": COUNTRY.get(slug.split(".")[0], slug.split(".")[0].upper()),
            "home": home, "away": away,
            "kickoff": kick.strftime("%Y-%m-%dT%H:%M:00Z"), "odds": odds,
            "extra": {"sport": "soccer", "espn_id": e["id"], "date": e["date"][:10], "league_slug": slug,
                      "home_id": hc["team"].get("id"), "away_id": ac["team"].get("id"),
                      "home_logo": hc["team"].get("logo", ""), "away_logo": ac["team"].get("logo", ""),
                      "venue_city": ((comp.get("venue") or {}).get("address") or {}).get("city", ""),
                      "venue_country": ((comp.get("venue") or {}).get("address") or {}).get("country", ""),
                      "home_form": hc.get("form", ""), "away_form": ac.get("form", ""),
                      "home_rec": _rec(hc), "away_rec": _rec(ac), "open_1x2": open_1x2(comp)},
        }

    def _fetch_team_scorers(self, slug, tid):
        """Legge la rosa ESPN e stima la quota gol degli 8 giocatori piu' pericolosi (usando titolarita' starts,
        tiri totali, tiri in porta, gol e assist). Ritorna None su errore di rete."""
        if not slug or not tid:
            return []
        data = _fetch(ROSTER_URL.format(slug=slug, tid=tid))
        if data is None:
            return None
        athletes = data.get("athletes") or []
        if not athletes:
            return []
        pos_prior = {"F": 1.45, "M": 0.55, "D": 0.12, "G": 0.0}
        scored = []
        max_apps = 1.0
        for a in athletes:
            pos = ((a.get("position") or {}).get("abbreviation") or "").upper()
            if pos == "G":
                continue
            name = (a.get("displayName") or a.get("fullName") or "").strip()
            if not name:
                continue
            stats = {}
            for cat in ((a.get("statistics") or {}).get("splits") or {}).get("categories") or []:
                for st in cat.get("stats") or []:
                    if st.get("name"):
                        stats[st["name"]] = float(st.get("value") or 0.0)
            goals = stats.get("totalGoals", 0.0)
            apps = stats.get("appearances", 0.0)
            sub_ins = stats.get("subIns", 0.0)
            starts = max(0.0, apps - sub_ins)
            sot = stats.get("shotsOnTarget", 0.0)
            shots = stats.get("totalShots", 0.0)
            assists = stats.get("goalAssists", 0.0)
            if apps > max_apps:
                max_apps = apps
            scored.append((name, pos, goals, apps, starts, sot, shots, assists))
        if not scored:
            return []
        weights = []
        tot_w = 0.0
        for name, pos, goals, apps, starts, sot, shots, assists in scored:
            prior = pos_prior.get(pos, 0.3)
            # Distingue i titolari veri (starts) da chi entra spesso solo negli ultimi minuti (subIns)
            eff_apps = starts + 0.35 * max(0.0, apps - starts)
            play_rate = max(0.20, min(1.0, (eff_apps + 1.5) / (max_apps + 1.5))) if max_apps >= 3 else 0.75
            w = (goals * 1.40 + sot * 0.16 + shots * 0.04 + assists * 0.12 + prior) * play_rate
            if w > 0:
                weights.append((w, name, pos, int(goals), int(apps), int(starts)))
                tot_w += w
        if tot_w <= 0:
            return []
        weights.sort(reverse=True)
        out = []
        for w, name, pos, goals, apps, starts in weights[:8]:
            # share realistica (max 0.38 per singolo bomber titolare)
            share = min(0.38, max(0.06, (w / tot_w) * 1.18))
            out.append({"name": name, "pos": pos, "goals": goals, "apps": apps, "starts": starts, "share": round(share, 4)})
        return out

    def _load_scorers_for_events(self, events, ratings=None):
        """Carica e mette in cache (24h) i probabili marcatori delle squadre di tutte le partite in programma.

        La rosa si legge dal campionato di casa della squadra (in coppa le statistiche sono poche), prima le
        partite piu' vicine e quelle delle Core League; fino a 300 squadre per giro, in parallelo.
        """
        now_ts = time.time()
        raw_cache = self.db.get_meta("espn_rosters") or {}
        cache = {k: v for k, v in raw_cache.items() if k.startswith("t:")
                 if isinstance(v, dict) and now_ts - v.get("t", 0) < (24 if v.get("p") else 12) * 3600}
        slugs = getattr(ratings, "slugs", {}) or {}
        home_league = getattr(ratings, "home_league", {}) or {}
        order = sorted(events, key=lambda ev: (ev.get("league_key") not in CORE_LEAGUES, ev.get("kickoff") or ""))
        todo, seen_t = [], set()
        for ev in order:
            ex = ev.get("extra") or {}
            ev_slug = ex.get("league_slug") or ""
            for side in ("home_id", "away_id"):
                tid = str(ex.get(side) or "")
                if not tid or f"t:{tid}" in cache or tid in seen_t:
                    continue
                hl = home_league.get(ex.get(side)) or home_league.get(tid)
                slug = (slugs.get(str(hl[1])) if hl else "") or ev_slug
                if slug:
                    seen_t.add(tid)
                    todo.append((tid, slug, ev_slug))

        def fetch(item):
            tid, slug, ev_slug = item
            try:
                pl = self._fetch_team_scorers(slug, tid)
                if pl is None:
                    return tid, None, False
                if not pl and ev_slug and ev_slug != slug:
                    pl2 = self._fetch_team_scorers(ev_slug, tid)
                    if pl2 is not None:
                        pl = pl2
                return tid, pl, True
            except Exception:
                return tid, None, False

        fetched = 0
        if todo:
            from concurrent.futures import ThreadPoolExecutor
            with ThreadPoolExecutor(max_workers=8) as pool:
                for tid, pl, ok in pool.map(fetch, todo[:300]):
                    if ok and pl is not None:
                        cache[f"t:{tid}"] = {"t": now_ts, "p": pl}
                        fetched += 1
        if fetched or len(cache) != len(raw_cache):
            self.db.set_meta("espn_rosters", cache)
        if fetched:
            with_p = sum(1 for v in cache.values() if v.get("p"))
            print(f"[espn] rose marcatori aggiornate: {fetched} squadre (in cache {len(cache)}, con marcatori {with_p}, "
                  f"ancora da leggere {max(0, len(todo) - 300)})")
        return cache

    def _store(self, seen):
        self.last_error = None
        extra_odds = oddsapi.fetch_daily(self.db, self.odds_key, seen) if self.odds_key else {}
        from ..markets import EST_BOOK
        from ..model import Ratings
        ratings = Ratings(self.db)
        self._ratings = ratings
        soccer_seen = [ev for ev in seen if (ev.get("sport") or (ev.get("extra") or {}).get("sport") or "soccer") == "soccer"]
        rosters = self._load_scorers_for_events(soccer_seen, ratings)
        stored, by_src, skipped_tennis = 0, {}, 0
        for ev in seen:
            for mkt, sels in extra_odds.get(ev["id"], {}).items():
                for sel, books in sels.items():
                    ev["odds"].setdefault(mkt, {}).setdefault(sel, {}).update(books)
                    if len(ev["odds"][mkt][sel]) > 1 and EST_BOOK in ev["odds"][mkt][sel]:
                        ev["odds"][mkt][sel].pop(EST_BOOK, None)
            sp = ev.get("sport") or (ev.get("extra") or {}).get("sport") or "soccer"
            if sp in ("basketball", "tennis"):
                if sp == "tennis":
                    from . import multisport
                    multisport.finalize_tennis_odds(ev)
                if not ev.get("odds"):
                    if sp == "tennis":
                        skipped_tennis += 1
                    continue
                has_real = any(b != EST_BOOK for sels in ev["odds"].values() for bp in sels.values() for b in bp)
                src = f"{sp}:quote" if has_real else f"{sp}:stima"
                ev["extra"]["est_src"] = src
                by_src[src] = by_src.get(src, 0) + 1
                self.db.upsert_event(ev, commit=False)
                stored += 1
                continue
            fair = consensus_probabilities(ev["odds"])
            f1 = fair.get("1X2", {})
            rho, ht_share = ratings.league_params(ev.get("league_key"))
            if len(f1) == 3:
                ou_pairs = []
                for k, sels_f in fair.items():
                    if k.startswith("OU") and sels_f.get("Over") is not None:
                        try:
                            ou_pairs.append((float(k[2:]), float(sels_f["Over"])))
                        except ValueError:
                            pass
                ou_key = "OU2.5" if "OU2.5" in fair else next((k for k in fair if k.startswith("OU")), None)
                p_over = fair[ou_key].get("Over") if ou_key else None
                lh, la = fit_lambdas(
                    f1["1"], f1["X"], f1["2"],
                    float(ou_key[2:]) if p_over else None, p_over,
                    extra_ou=ou_pairs, rho=rho,
                )
                src = "quote"
            else:
                lam = ratings.predict(ev, fallback=True)
                if not lam:
                    continue
                lh, la = lam
                src = ratings.last_src or "modello"
            ev["extra"]["est_src"] = src
            if src == "quote":
                ev["extra"].pop("ai_estimated", None)
                ev["extra"].pop("ai_blend_w", None)
            by_src[src] = by_src.get(src, 0) + 1
            ev["extra"].update({
                "lh": round(lh, 3), "la": round(la, 3),
                "rho": rho, "ht_share": ht_share,
            })
            add_estimated_markets(ev["odds"], lh, la, ht_share=ht_share, rho=rho)
            h_sc = (rosters.get(f"t:{ev['extra'].get('home_id')}") or {}).get("p") or []
            a_sc = (rosters.get(f"t:{ev['extra'].get('away_id')}") or {}).get("p") or []
            sc_meta = add_scorer_markets(ev["odds"], lh, la, h_sc, a_sc)
            if sc_meta:
                ev["extra"]["scorers_base"] = dict(sc_meta)
                ev["extra"]["scorers"] = sc_meta
            self.db.upsert_event(ev, commit=False)
            stored += 1
        self.db.commit()
        # Riapplica le formazioni ufficiali gia' salvate sui mercati marcatori appena rigenerati
        try:
            from ..markets import refresh_scorers_with_lineups
            open_rows = self.db.q("SELECT id, extra_json, lineups_json FROM events WHERE status='open' AND lineups_json IS NOT NULL")
            for row in open_rows:
                ex = json.loads(row.get("extra_json") or "{}")
                sc_now = ex.get("scorers") or {}
                if sc_now and any(isinstance(v, dict) and v.get("xi") for v in sc_now.values()):
                    continue
                lu = json.loads(row["lineups_json"])
                o_row = self.db.one("SELECT odds_json FROM event_odds WHERE event_id=?", (row["id"],))
                if not o_row:
                    continue
                odds_d = json.loads(o_row["odds_json"])
                new_meta = refresh_scorers_with_lineups(odds_d, ex, lu)
                if new_meta is not None:
                    ex["scorers"] = new_meta
                    self.db.x("UPDATE event_odds SET odds_json=? WHERE event_id=?",
                              (json.dumps(odds_d, separators=(",", ":")), row["id"]))
                    self.db.x("UPDATE events SET extra_json=? WHERE id=?", (json.dumps(ex), row["id"]))
        except Exception as _ign:
            ignored("providers.espn._store.reapply_lineups", _ign)
        self.db.set_meta("espn_last", time.time())
        print(f"[espn] partite in programma con quote: {stored} (su {len(seen)} trovate; base delle quote: {by_src})")
        if skipped_tennis:
            print(f"[espn] tennis saltate senza quote/ranking: {skipped_tennis}")
        return True

    def bettable(self, events):
        now = self.now()
        lo, hi = now + timedelta(minutes=self.min_minutes), now + timedelta(hours=self.horizon_h)
        out = []
        for e in events:
            k = datetime.strptime(e["kickoff"][:16], "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)
            if lo < k < hi:
                out.append(e)
        return out

    def collect_results(self, days_back=240, max_calls=80):
        """Archivia i risultati finali delle partite (servono al modello statistico)."""
        today = self.now().date()
        done = set(self.db.get_meta("results_days") or [])
        todo = [today - timedelta(days=d) for d in range(1, days_back + 1)]
        todo = [d for d in todo if d.isoformat() not in done or d >= today - timedelta(days=2)]
        batch = todo[:max_calls]
        rows, calls = [], len(batch)
        if batch:
            with ThreadPoolExecutor(max_workers=4) as pool:
                fetched = list(pool.map(lambda day: self._scoreboard(datetime(day.year, day.month, day.day)), batch))
        else:
            fetched = []
        for day, events in zip(batch, fetched):
            if events is None:
                continue
            for e in events:
                st = e["status"]["type"]
                if not st.get("completed") or st.get("name") not in FINAL:
                    continue
                try:
                    comp = e["competitions"][0]
                    kick_ev = _kick_dt(e.get("date"))
                    if _provisional_nil(comp, st.get("name")) and kick_ev and kick_ev + timedelta(hours=8) > self.now():
                        continue
                    hc = next(t for t in comp["competitors"] if t["homeAway"] == "home")
                    ac = next(t for t in comp["competitors"] if t["homeAway"] == "away")
                    if hc.get("score") is None or str(hc.get("score")).strip() == "" or ac.get("score") is None or str(ac.get("score")).strip() == "":
                        continue
                    lid = e["uid"].split("~")[1].replace("l:", "")
                    sc_ht = parse_score(comp, st.get("name"))
                    hth = sc_ht.get("hth") if isinstance(sc_ht, dict) else None
                    hta = sc_ht.get("hta") if isinstance(sc_ht, dict) else None
                    rows.append(("espn-" + e["id"], e["date"][:10], lid, hc["team"]["id"], ac["team"]["id"],
                                 hc["team"]["displayName"], ac["team"]["displayName"],
                                 int(float(hc["score"])), int(float(ac["score"])), hth, hta))
                except Exception as _ign:
                    ignored("providers.espn.collect_results", _ign)
                    continue
            if day < today - timedelta(days=2):
                done.add(day.isoformat())
        keep = (today - timedelta(days=days_back + 30)).isoformat()
        with self.db.lock:
            self.db.conn.executemany(
                """INSERT INTO results(id, day, league_key, home_id, away_id, home, away, hg, ag, hth, hta)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?)
                   ON CONFLICT(id) DO UPDATE SET
                       day=excluded.day, league_key=excluded.league_key,
                       home_id=excluded.home_id, away_id=excluded.away_id,
                       home=excluded.home, away=excluded.away,
                       hg=excluded.hg, ag=excluded.ag,
                       hth=COALESCE(excluded.hth, results.hth),
                       hta=COALESCE(excluded.hta, results.hta)""",
                rows,
            )
            self.db.conn.execute("DELETE FROM results WHERE day < ?", (keep,))
            self.db.conn.commit()
        self.db.set_meta("results_days", sorted(d for d in done if d >= keep))
        if rows:
            print(f"[espn] risultati archiviati: {len(rows)} ({calls} giorni letti)")
        try:
            self.enrich_results_xg()
        except Exception as ex:
            print(f"[espn] arricchimento xG saltato: {type(ex).__name__}: {ex}")

    def enrich_results_xg(self, max_calls=20):
        """Arricchisce gli ultimi risultati delle Core League con xG e tiri in porta dal summary ESPN."""
        cutoff = (self.now().date() - timedelta(days=14)).isoformat()
        placeholders = ",".join("?" * len(CORE_LEAGUES))
        todo = self.db.q(
            f"""SELECT id FROM results
                WHERE xg_h IS NULL AND day >= ? AND league_key IN ({placeholders})
                ORDER BY day DESC LIMIT ?""",
            (cutoff, *sorted(CORE_LEAGUES), int(max_calls)),
        )
        if not todo:
            return 0

        def _one(rid):
            eid = str(rid).replace("espn-", "")
            data = _fetch(SUMMARY_URL.format(eid=eid))
            if data is None:
                return rid, None
            return rid, _extract_boxscore_stats(data)

        updates = []
        valid = 0
        with ThreadPoolExecutor(max_workers=4) as pool:
            for rid, res in pool.map(_one, [r["id"] for r in todo]):
                if res is None:
                    continue
                xg_h, xg_a, sot_h, sot_a = res
                if xg_h is not None and xg_a is not None:
                    updates.append((xg_h, xg_a, sot_h, sot_a, rid))
                    valid += 1
                else:
                    updates.append((-1.0, -1.0, sot_h, sot_a, rid))
        if updates:
            with self.db.lock:
                self.db.conn.executemany(
                    "UPDATE results SET xg_h=?, xg_a=?, sot_h=?, sot_a=? WHERE id=?",
                    updates,
                )
                self.db.conn.commit()
            print(f"[espn] xG storici aggiornati: {valid}/{len(updates)} con dati xG")
        return valid

    def enrich_prematch_lineups(self, events, max_calls=15):
        """Scarica e salva in events.lineups_json le formazioni ufficiali delle partite imminenti (<=90 min)."""
        now = self.now()
        if now.tzinfo is None:
            now = now.replace(tzinfo=timezone.utc)
        todo = []
        for ev in events or ():
            if ev.get("provider") != "real" or ev.get("league_key") not in CORE_LEAGUES:
                continue
            if ev.get("lineups_json"):
                continue
            try:
                k = datetime.strptime(ev["kickoff"][:16], "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)
            except Exception as _ign:
                ignored("providers.espn.enrich_prematch_lineups", _ign)
                continue
            mins = (k - now).total_seconds() / 60.0
            if -10.0 <= mins <= 90.0:
                eid = (ev.get("extra") or {}).get("espn_id") or str(ev["id"]).replace("espn-", "")
                todo.append((ev["id"], eid))
        if not todo:
            return 0

        def _one(item):
            ev_id, eid = item
            data = _fetch(SUMMARY_URL.format(eid=eid))
            if data is None:
                return ev_id, None
            return ev_id, _extract_lineups(data)

        updates = []
        ev_by_id = {ev["id"]: ev for ev in events or ()}
        odds_updates = []
        extra_updates = []
        from ..markets import refresh_scorers_with_lineups
        with ThreadPoolExecutor(max_workers=4) as pool:
            for ev_id, lu in pool.map(_one, todo[: int(max_calls)]):
                if lu:
                    updates.append((json.dumps(lu, ensure_ascii=False, separators=(",", ":")), ev_id))
                    ev = ev_by_id.get(ev_id)
                    if ev and ev.get("odds"):
                        new_meta = refresh_scorers_with_lineups(ev["odds"], ev.get("extra") or {}, lu)
                        if new_meta is not None:
                            ev["extra"]["scorers"] = new_meta
                            odds_updates.append((json.dumps(ev["odds"], separators=(",", ":")), ev_id))
                            extra_updates.append((json.dumps(ev["extra"]), ev_id))
        if updates:
            with self.db.lock:
                self.db.conn.executemany("UPDATE events SET lineups_json=? WHERE id=?", updates)
                if odds_updates:
                    self.db.conn.executemany("UPDATE event_odds SET odds_json=? WHERE event_id=?", odds_updates)
                if extra_updates:
                    self.db.conn.executemany("UPDATE events SET extra_json=? WHERE id=?", extra_updates)
                self.db.conn.commit()
            print(f"[espn] formazioni ufficiali salvate: {len(updates)} (quote marcatori aggiornate: {len(odds_updates)})")
        return len(updates)

    def resolve(self):
        self.corrected = set()  # eventi gia' refertati il cui risultato e' cambiato: l'engine riapre le schedine
        try:
            self.collect_results()
        except Exception as ex:
            print(f"[espn] archivio risultati non aggiornato: {type(ex).__name__}: {ex}")
        now = self.now()
        due = {}
        due_days = set()
        ms_due = []
        stale = set()  # partite vecchie di 4+ giorni: si cerca comunque il risultato, si annullano solo se non c'e'
        for ev in self.db.open_events():
            if ev["provider"] != "real":
                continue
            sp = ev.get("sport") or (ev.get("extra") or {}).get("sport") or "soccer"
            kick = datetime.strptime(ev["kickoff"][:16], "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)
            if kick + timedelta(days=4) < now:
                stale.add(ev["id"])
            if sp in ("basketball", "tennis"):
                if kick + timedelta(minutes=135) < now:
                    ms_due.append(ev)
            elif kick + timedelta(minutes=110) < now:
                due[ev["extra"].get("espn_id") or ev["id"].replace("espn-", "")] = ev["id"]
                k = datetime.strptime(ev["kickoff"][:10], "%Y-%m-%d")
                due_days.update({k - timedelta(days=1), k, k + timedelta(days=1)})
        if ms_due:
            try:
                from . import multisport
                multisport.resolve_events(self.db, ms_due)
            except Exception as ex:
                print(f"[espn] refertazione multisport saltata: {type(ex).__name__}: {ex}")
        done = 0
        cancelled = 0
        if due:
            day_events = self._days_events(due_days, now)
            for events in day_events:
                for e in events or []:
                    if e["id"] not in due:
                        continue
                    st = e["status"]["type"]
                    name = st.get("name", "")
                    if name in DEAD:
                        self.db.finish_event(due[e["id"]], None, status="cancelled", commit=False)
                        cancelled += 1
                    elif st.get("completed") and (name in FINAL or name in EXTRA):
                        comp = e["competitions"][0]
                        kick = _kick_dt(e.get("date"))
                        if _provisional_nil(comp, name) and kick and kick + timedelta(hours=8) > now:
                            continue  # 0-0 "vuoto" appena finita: ESPN spesso lo corregge dopo, si aspetta
                        score = parse_score(comp, name)
                        if score:
                            self.db.finish_event(due[e["id"]], score, status="finished", commit=False)
                            done += 1
                        # Se score e' None (es. AET/PEN ancora senza dettagli gol) resta aperto fino a stale (4gg)
        if stale:
            # solo quelle ancora aperte dopo la ricerca: senza risultato dopo 4 giorni si rimborsano
            marks = ",".join("?" * len(stale))
            left = [r["id"] for r in self.db.q(f"SELECT id FROM events WHERE status='open' AND id IN ({marks})",
                                               list(stale))]
            for eid in left:
                self.db.finish_event(eid, None, status="cancelled", commit=False)
            if left:
                print(f"[espn] {len(left)} partite senza risultato dopo 4 giorni: annullate")
        self.db.commit()
        extra_msg = f" ({cancelled} annullate)" if cancelled else ""
        print(f"[espn] partite refertate: {done}{extra_msg}")
        try:
            self.recheck(now)
        except Exception as ex:
            print(f"[espn] rettifica risultati saltata: {type(ex).__name__}: {ex}")

    def _days_events(self, days, now):
        ordered_days = sorted(days)
        today_key = f"{now:%Y%m%d}"
        yest_key = f"{(now - timedelta(days=1)):%Y%m%d}"
        with self._sb_lock:
            self._sb_cache.pop(today_key, None)
            self._sb_cache.pop(yest_key, None)
        with ThreadPoolExecutor(max_workers=4) as pool:
            return list(pool.map(self._scoreboard, ordered_days))

    def recheck(self, now, days=3):
        """Rettifica: ESPN a volte corregge un risultato dopo averlo dato per finale (0-0 provvisori, partite
        annullate per errore e poi refertate). Le partite di calcio con giocate degli ultimi giorni si ricontrollano
        e se il punteggio e' cambiato si aggiornano: l'engine poi ricalcola schedine e saldi.
        La prima volta si guarda indietro di 30 giorni per sistemare gli errori gia' fatti."""
        if not self.db.get_meta("rettifica_risultati_v1"):
            days = 30
        since = (now - timedelta(days=days)).strftime("%Y-%m-%dT%H:%M")
        until = (now - timedelta(hours=2)).strftime("%Y-%m-%dT%H:%M")
        rows = self.db.q(
            """SELECT e.id, e.kickoff, e.status, e.score_json, e.extra_json FROM events e
               WHERE e.status IN ('finished', 'cancelled') AND e.provider='real'
                 AND e.id LIKE 'espn-%' AND e.id NOT LIKE 'espn-%-%'
                 AND e.kickoff >= ? AND e.kickoff <= ?
                 AND EXISTS (SELECT 1 FROM legs l WHERE l.event_id=e.id)""", (since, until))
        if not rows:
            self.db.set_meta("rettifica_risultati_v1", now.isoformat())
            return set()
        want, days_set = {}, set()
        for r in rows:
            extra = json.loads(r["extra_json"] or "{}")
            want[str(extra.get("espn_id") or r["id"].replace("espn-", ""))] = r
            k = datetime.strptime(r["kickoff"][:10], "%Y-%m-%d")
            days_set.update({k - timedelta(days=1), k, k + timedelta(days=1)})
        fetched = self._days_events(days_set, now)
        if any(ev is None for ev in fetched):
            print("[espn] rettifica rimandata: calendario ESPN non scaricato per intero")
            return set()
        changed = []
        for events in fetched:
            for e in events or []:
                r = want.get(e["id"])
                if not r:
                    continue
                st = e["status"]["type"]
                name = st.get("name", "")
                if not (st.get("completed") and (name in FINAL or name in EXTRA)):
                    continue  # rinviata o ancora in corso: resta com'e'
                comp = e["competitions"][0]
                if _provisional_nil(comp, name) and r["status"] == "finished":
                    continue  # un 0-0 vuoto non smentisce un risultato con i gol
                score = parse_score(comp, name)
                if not score:
                    continue
                old = json.loads(r["score_json"] or "null")
                if old and (old.get("h"), old.get("a")) == (score["h"], score["a"]):
                    # stesso risultato: si tengono primo tempo e marcatori gia' noti se ESPN ora non li da'
                    for k in ("hth", "hta", "scorers"):
                        if score.get(k) is None and old.get(k) is not None:
                            score[k] = old[k]
                if r["status"] == "finished" and old and _same_score(old, score):
                    continue
                self.db.finish_event(r["id"], score, status="finished", commit=False)
                changed.append(r["id"])
                print(f"[espn] rettifica {r['id']}: {r['status']} {old and (old.get('h'), old.get('a'))} -> "
                      f"{score['h']}-{score['a']}")
        self.db.commit()
        self.db.set_meta("rettifica_risultati_v1", now.isoformat())
        self.corrected.update(changed)
        return set(changed)

    def status(self):
        return {"leagues": len(self.db.get_meta("espn_leagues", {}).get("map", {})) if self.db.get_meta("espn_leagues") else 0,
                "bookmakers": [], "error": self.last_error}
