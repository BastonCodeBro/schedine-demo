"""Notizie, formazioni, classifiche, H2H e social gratuiti su una partita.

Fonti:
- Google News (feed RSS): query su partita + query mirate su infortuni, squalifiche e probabili formazioni
  (legge titolo ed estratto/descrizione)
- Feed RSS testate sportive (Gazzetta, BBC Sport, Sky Sports, ESPN, Marca, Kicker) cachati 45 min
- ESPN summary: ultime 5 partite dettagliate, classifica completa, H2H, articoli con descrizione,
  formazioni ufficiali (quando disponibili)
- Bluesky (API pubblica): post recenti rilevanti
"""
import copy
import html
import json
import re
import threading
import time
import urllib.parse
import urllib.request
import zlib
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from .silenzio import ignored

UA = "Mozilla/5.0 (compatible; CombiBet/2.0; hobby project)"

NEWS_LOCALE = {
    "Italia": ("it", "IT", "IT:it"),
    "Spagna": ("es", "ES", "ES:es"),
    "Argentina": ("es", "AR", "AR:es-419"),
    "Messico": ("es", "MX", "MX:es-419"),
    "Colombia": ("es", "CO", "CO:es-419"),
    "Cile": ("es", "CL", "CL:es-419"),
    "Uruguay": ("es", "UY", "UY:es-419"),
    "Peru'": ("es", "PE", "PE:es-419"),
    "Ecuador": ("es", "EC", "EC:es-419"),
    "Germania": ("de", "DE", "DE:de"),
    "Austria": ("de", "AT", "AT:de"),
    "Svizzera": ("de", "CH", "CH:de"),
    "Francia": ("fr", "FR", "FR:fr"),
    "Belgio": ("fr", "BE", "BE:fr"),
    "Portogallo": ("pt-PT", "PT", "PT:pt-150"),
    "Brasile": ("pt-BR", "BR", "BR:pt-419"),
    "Olanda": ("nl", "NL", "NL:nl"),
    "Turchia": ("tr", "TR", "TR:tr"),
}

INJURY_TERMS = {
    "it": "infortuni OR squalificati OR probabili formazioni",
    "en": "injury OR team news OR lineup OR suspended",
    "es": "lesionados OR bajas OR alineacion",
    "de": "verletzt OR Ausfälle OR Aufstellung",
    "fr": "blessés OR absents OR composition",
    "pt": "lesionados OR desfalques OR escalação",
    "nl": "blessures OR opstelling OR geschorst",
    "tr": "sakat OR cezalı OR muhtemel",
}

SPORTS_RSS = (
    ("ESPN", "https://www.espn.com/espn/rss/soccer/news"),
    ("BBC", "https://feeds.bbci.co.uk/sport/football/rss.xml"),
    ("SkySports", "https://www.skysports.com/rss/12040"),
    ("Gazzetta", "https://www.gazzetta.it/rss/calcio.xml"),
    ("Marca", "https://e00-marca.uecdn.es/rss/futbol/primera-division.xml"),
)

_STOP_WORDS = {
    "fc", "cf", "ac", "sc", "afc", "club", "calcio", "real", "sporting", "athletic",
    "atletico", "united", "city", "town", "saint", "san", "de", "la", "el", "los",
    "inter", "olympique", "rc", "cd", "ud", "sd", "as", "us", "ss", "ssc", "sv", "vfb", "vfl",
}

_FEED_CACHE = {"t": 0.0, "items": []}
_FEED_LOCK = threading.Lock()
_GATHER_MEM = {}
_GATHER_LOCK = threading.Lock()
_MAX_READ = 10_000_000
_MAX_DECOMPRESS = 20_000_000
NEWS_CACHE_TTL = 3 * 3600
NEWS_EMPTY_TTL = 2 * 3600
SUMMARY_NEAR_TTL = 30 * 60
SUMMARY_FAR_TTL = 2 * 3600


def _get(url, timeout=15):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read(_MAX_READ)
        if r.headers.get("Content-Encoding") == "gzip" or raw[:2] == b"\x1f\x8b":
            raw = zlib.decompressobj(16 + zlib.MAX_WBITS).decompress(raw, _MAX_DECOMPRESS)
        return raw.decode("utf-8", "replace")


def _clean_html(s):
    s = html.unescape(s or "")
    s = re.sub(r"<!\[CDATA\[(.*?)\]\]>", r"\1", s, flags=re.S)
    s = re.sub(r"<[^>]+>", " ", s)
    return re.sub(r"\s+", " ", s).strip()


def _parse_rss_items(xml, limit=12, with_desc=True):
    out = []
    for item in re.findall(r"<item\b[^>]*>(.*?)</item>", xml, re.S)[:limit]:
        t_m = re.search(r"<title\b[^>]*>(.*?)</title>", item, re.S)
        if not t_m:
            continue
        title = _clean_html(t_m.group(1))
        if not title:
            continue
        d_m = re.search(r"<pubDate\b[^>]*>(.*?)</pubDate>", item)
        when = ""
        if d_m:
            try:
                when = parsedate_to_datetime(_clean_html(d_m.group(1))).strftime("%d/%m %H:%M")
            except Exception as _ign:
                ignored("news._parse_rss_items", _ign)
        snippet = ""
        if with_desc:
            desc_m = re.search(r"<description\b[^>]*>(.*?)</description>", item, re.S)
            if desc_m:
                desc = _clean_html(desc_m.group(1))
                # Evita di ripetere identico titolo + nome testata
                if desc and len(desc) > 25 and desc[:40].lower() != title[:40].lower():
                    snippet = desc[:150]
        line = title + (f" — {snippet}" if snippet else "") + (f" ({when})" if when else "")
        link = ""
        l_m = re.search(r"<link\b[^>]*>(.*?)</link>", item, re.S)
        if l_m:
            raw_link = html.unescape(re.sub(r"<!\[CDATA\[(.*?)\]\]>", r"\1", l_m.group(1), flags=re.S)).strip()
            if raw_link.startswith("http") and "news.google.com" not in raw_link:
                link = raw_link
        out.append((title, line, link))
    return out


def google_news(query, lang="en", gl=None, ceid=None, days=3, limit=8):
    if gl is None or ceid is None:
        gl, ceid = ("IT", "IT:it") if lang == "it" else ("US", "US:en")
    q = urllib.parse.quote(f"{query} when:{days}d")
    try:
        xml = _get(f"https://news.google.com/rss/search?q={q}&hl={lang}&gl={gl}&ceid={ceid}", timeout=15)
    except Exception:
        return []
    return [line for _, line, _ in _parse_rss_items(xml, limit=limit, with_desc=True)]


def _load_sports_feeds():
    now = time.time()
    with _FEED_LOCK:
        if _FEED_CACHE["items"] and now - _FEED_CACHE["t"] < 45 * 60:
            return list(_FEED_CACHE["items"])
    # Fetch parallelo FUORI dal lock per evitare che 6 thread si blocchino per 40s in fila
    items = []
    from concurrent.futures import ThreadPoolExecutor

    def _one_feed(pair):
        src, url = pair
        out_f = []
        try:
            xml = _get(url, timeout=8)
            for title, line, link in _parse_rss_items(xml, limit=30, with_desc=True):
                out_f.append((f"[{src}] {line}", f"{title} {line}".lower(), link))
        except Exception as _ign:
            ignored("news._load_sports_feeds", _ign)
        return out_f

    with ThreadPoolExecutor(max_workers=min(6, len(SPORTS_RSS) or 1)) as pool:
        for res in pool.map(_one_feed, SPORTS_RSS):
            items.extend(res)
    with _FEED_LOCK:
        _FEED_CACHE["t"] = time.time()
        _FEED_CACHE["items"] = items
        return list(items)


def _team_tokens(name):
    toks = [w for w in re.split(r"[^a-zA-Z0-9àèéìòùáéíóúñçüäö]+", (name or "").lower())
            if len(w) >= 4 and w not in _STOP_WORDS]
    return toks[:2] if toks else [name.lower()]


_AMBIG_RSS_TOKENS = {"como", "nice", "real", "city", "united", "sporting", "roma", "inter", "lille", "paris"}


def _rss_token_match(tok, low, full_name_low):
    if not tok:
        return False
    # Per token ambigui richiediamo word-boundary e preferibilmente il nome completo o contesto squadra
    if tok in _AMBIG_RSS_TOKENS:
        if full_name_low and len(full_name_low) >= 6 and re.search(rf"\b{re.escape(full_name_low)}\b", low):
            return True
        if tok == "como" and re.search(r"\b(?:fc\s+como|como\s+1907|calcio\s+como|fabregas|nico\s+paz|serie\s+a)\b", low):
            return bool(re.search(r"\bcomo\b", low))
        if tok == "nice" and re.search(r"\b(?:ogc\s+nice|ligue\s+1|nizza)\b", low):
            return bool(re.search(r"\bnice\b", low))
        if tok == "inter" and re.search(r"\b(?:inter\s+milan|fc\s+inter|inter\s+miami|serie\s+a|inzaghi|chivu|nerazzurri)\b", low):
            return bool(re.search(r"\binter\b", low))
        return False
    return bool(re.search(rf"(?<![a-z0-9àèéìòùáéíóúñçüäö]){re.escape(tok)}(?![a-z0-9àèéìòùáéíóúñçüäö])", low))


def sports_rss_news(home, away, limit=5):
    items = _load_sports_feeds()
    if not items:
        return [], []
    ht = _team_tokens(home)
    at = _team_tokens(away)
    h_low = str(home or "").strip().lower()
    a_low = str(away or "").strip().lower()
    hits, urls = [], []
    for line, low, link in items:
        if any(_rss_token_match(t, low, h_low) for t in ht) or any(_rss_token_match(t, low, a_low) for t in at):
            hits.append(line)
            if link and link not in urls:
                urls.append(link)
            if len(hits) >= limit:
                break
    return hits, urls


def bluesky(query, limit=4):
    q = urllib.parse.quote(query)
    try:
        data = json.loads(_get(f"https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q={q}&limit=20&sort=latest", timeout=12))
    except Exception:
        return []
    posts = []
    for p in data.get("posts", []):
        text = (p.get("record") or {}).get("text", "").replace("\n", " ").strip()
        if len(text) < 35 or "http" in text[:20]:
            continue
        posts.append((p.get("likeCount", 0) + 2 * p.get("repostCount", 0), text[:220]))
    posts.sort(reverse=True)
    return [f"{t} [{l} like]" for l, t in posts[:limit]]


def espn_summary(espn_id, home="", away=""):
    espn_id = str(espn_id or "").strip()
    if not espn_id or not re.fullmatch(r"[A-Za-z0-9_-]{1,32}", espn_id):
        return {}
    try:
        q_id = urllib.parse.quote(espn_id, safe="")
        d = json.loads(_get(f"https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event={q_id}", timeout=18))
    except Exception:
        return {}
    out = {
        "ultime5": {},
        "classifica": [],
        "standings_map": {},
        "notizie": [],
        "h2h": None,
        "formazioni": None,
    }
    for t in d.get("lastFiveGames") or []:
        name = (t.get("team") or {}).get("displayName", "")
        games = []
        for e in t.get("events", [])[:5]:
            games.append(f"{e.get('gameResult', '?')} {e.get('score', '')} {e.get('atVs', '')} "
                         f"{(e.get('opponent') or {}).get('displayName', '')}".strip())
        out["ultime5"][name] = games

    try:
        groups = (d.get("standings") or {}).get("groups") or []
        for grp in groups:
            entries = ((grp.get("standings") or {}).get("entries")) or []
            total_teams = len(entries)
            for ent in entries:
                st = {s.get("name"): s.get("displayValue") for s in ent.get("stats", [])}
                st_num = {s.get("name"): s.get("value") for s in ent.get("stats", [])}
                tname = str(ent.get("team") or "")
                rank = int(st_num.get("rank") or 0) or None
                pts = int(st_num.get("points") or 0) if st_num.get("points") is not None else st.get("points")
                gp = int(st_num.get("gamesPlayed") or 0) if st_num.get("gamesPlayed") is not None else None
                gd = int(st_num.get("pointDifferential") or 0) if st_num.get("pointDifferential") is not None else st.get("pointDifferential")
                row_str = f"{st.get('rank', '?')}. {tname} {st.get('points', '?')} pt ({st.get('overall', '')}, DR {st.get('pointDifferential', '')})"
                out["classifica"].append(row_str)
                out["standings_map"][tname.lower()] = {
                    "team": tname,
                    "rank": rank,
                    "total": total_teams,
                    "pts": pts,
                    "gp": gp,
                    "gd": gd,
                    "overall": st.get("overall", ""),
                }
    except Exception as e:
        print(f"[notizie] classifica non letta: {type(e).__name__}: {e}")

    # Scontri diretti ESPN (seasonseries)
    for ss in d.get("seasonseries") or []:
        if ss.get("type") == "head-to-head" or ss.get("events"):
            evs = []
            for se in (ss.get("events") or [])[:5]:
                comps = se.get("competitors") or []
                if len(comps) == 2:
                    c0, c1 = comps[0], comps[1]
                    evs.append(f"{(c0.get('team') or {}).get('abbreviation', '')} {c0.get('score', '?')}-{c1.get('score', '?')} {(c1.get('team') or {}).get('abbreviation', '')}".strip())
            out["h2h"] = {
                "summary": ss.get("summary") or ss.get("seriesScore") or "",
                "games": evs,
            }
            break

    # Articoli ESPN con descrizione (molto piu' informativi del solo titolo)
    arts, art_urls = [], []
    for a in ((d.get("news") or {}).get("articles") or [])[:5]:
        hl = (a.get("headline") or "").strip()
        desc = (a.get("description") or "").strip()
        href = ((a.get("links") or {}).get("web") or {}).get("href") or ""
        if href.startswith("http") and href not in art_urls:
            art_urls.append(href)
        if hl:
            arts.append(f"{hl} — {desc[:180]}" if desc and desc[:35].lower() != hl[:35].lower() else hl)
    out["notizie"] = arts
    out["urls"] = art_urls

    # Formazioni ufficiali se gia' pubblicate (~60 min prima)
    rosters = d.get("rosters") or []
    lineup = {}
    for r in rosters:
        side = r.get("homeAway")
        players = r.get("roster") or []
        starters = [
            ((p.get("athlete") or {}).get("displayName") or (p.get("athlete") or {}).get("shortName", ""))
            for p in players if p.get("starter")
        ]
        if side in ("home", "away") and starters:
            lineup[side] = {"formation": r.get("formation") or "", "xi": starters[:11]}
    if lineup:
        out["formazioni"] = lineup

    # Arbitro da gameInfo.officials (gratuito, gia' nel summary ESPN)
    officials = ((d.get("gameInfo") or {}).get("officials")) or []
    for off in officials:
        if not isinstance(off, dict):
            continue
        pos = str((off.get("position") or {}).get("name") or off.get("displayName") or "").lower()
        name = str(off.get("fullName") or off.get("displayName") or "").strip()
        if name and (not pos or "referee" in pos or "main" in pos or len(officials) == 1):
            out["referee"] = name
            break

    # Infortuni/squalificati dal blocco injuries ESPN (quando presente nel summary)
    inj_out = {"home": [], "away": []}
    comp = ((d.get("header") or {}).get("competitions") or [{}])[0]
    side_by_tid = {}
    for c in comp.get("competitors") or []:
        tid = str((c.get("team") or {}).get("id") or c.get("id") or "")
        ha = str(c.get("homeAway") or "").lower()
        if tid and ha in ("home", "away"):
            side_by_tid[tid] = ha
    for grp in d.get("injuries") or []:
        if not isinstance(grp, dict):
            continue
        tid = str((grp.get("team") or {}).get("id") or "")
        side = side_by_tid.get(tid)
        if side not in ("home", "away"):
            continue
        for item in grp.get("injuries") or []:
            ath = item.get("athlete") or {}
            pname = str(ath.get("displayName") or ath.get("shortName") or "").strip()
            status = str(item.get("status") or (item.get("type") or {}).get("description") or "").strip()
            if pname:
                lbl = f"{pname} ({status})" if status else pname
                if lbl not in inj_out[side] and len(inj_out[side]) < 8:
                    inj_out[side].append(lbl)
    if inj_out["home"] or inj_out["away"]:
        out["injuries"] = inj_out

    return out


def _is_near_kickoff(event, hours=4):
    k = str((event or {}).get("kickoff") or "")[:16]
    if len(k) < 16:
        return False
    try:
        dt = datetime.strptime(k, "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)
        now = datetime.now(timezone.utc)
        return now - timedelta(minutes=15) <= dt <= now + timedelta(hours=hours)
    except Exception:
        return False


def prune_news_cache(cache, max_items=250, max_age=24 * 3600):
    """Pulisce la cache persistente delle notizie rimuovendo voci scadute o eccedenti."""
    if not isinstance(cache, dict):
        return {}
    cutoff = time.time() - max_age
    valid = []
    for k, v in cache.items():
        if isinstance(v, dict) and isinstance(v.get("data"), dict) and float(v.get("t") or 0) > cutoff:
            valid.append((float(v["t"]), str(k), v))
    valid.sort(key=lambda x: x[0], reverse=True)
    return {k: v for _, k, v in valid[:max_items]}


def gather(event, cache=None):
    """Tutto quello che si sa di una partita da fonti gratuite: news, infortuni, RSS stampa, ESPN, social."""
    home, away = event["home"], event["away"]
    eid = str(event.get("id") or f"{home}|{away}")
    is_near = _is_near_kickoff(event, hours=4)
    ttl = SUMMARY_NEAR_TTL if is_near else min(NEWS_CACHE_TTL, SUMMARY_FAR_TTL)
    now = time.time()

    with _GATHER_LOCK:
        for src in (cache, _GATHER_MEM):
            if isinstance(src, dict) and isinstance(src.get(eid), dict):
                entry = src[eid]
                et = float(entry.get("t") or 0)
                eff_ttl = NEWS_EMPTY_TTL if (entry.get("empty") and not is_near) else ttl
                if et and now - et < eff_ttl and isinstance(entry.get("data"), dict):
                    return copy.deepcopy(entry["data"])

    hl, gl, ceid = NEWS_LOCALE.get(event.get("country"), ("en", "US", "US:en"))
    base_lang = hl.split("-")[0]
    inj_q = INJURY_TERMS.get(base_lang, INJURY_TERMS["en"])

    news_list = google_news(f"{home} {away}", hl, gl, ceid, days=3, limit=7)
    news_list += google_news(f'("{home}" OR "{away}") ({inj_q})', hl, gl, ceid, days=2, limit=6)
    if len(news_list) < 3:
        news_list += (google_news(f'"{home}"', hl, gl, ceid, days=2, limit=4)
                      + google_news(f'"{away}"', hl, gl, ceid, days=2, limit=4))
    if base_lang != "en" and len(news_list) < 4:
        news_list += google_news(f"{home} {away} (injury OR lineup)", "en", "US", "US:en", days=3, limit=5)

    rss_hits, rss_urls = sports_rss_news(home, away, limit=4)
    news_list = list(dict.fromkeys(rss_hits + news_list))

    if len(news_list) < 10:
        time.sleep(0.25)
        posts = bluesky(f"{home} {away}")
    else:
        posts = []
    summ = espn_summary((event.get("extra") or {}).get("espn_id", ""), home=home, away=away)
    table = summ.get("classifica", [])
    pos = [r for r in table if home.lower() in r.lower() or away.lower() in r.lower()]
    urls = list(dict.fromkeys((summ.get("urls") or []) + rss_urls))[:3]
    out = {
        "notizie": news_list[:14],
        "urls": urls,
        "social": posts,
        "ultime5": summ.get("ultime5", {}),
        "classifica": pos or [],
        "standings_map": summ.get("standings_map", {}),
        "h2h_espn": summ.get("h2h"),
        "formazioni": summ.get("formazioni"),
        "referee": summ.get("referee", ""),
        "injuries": summ.get("injuries"),
        "notizie_espn": summ.get("notizie", []),
    }
    is_empty = not (out["notizie"] or out["notizie_espn"])
    rec = {"t": time.time(), "empty": is_empty, "data": copy.deepcopy(out)}
    with _GATHER_LOCK:
        _GATHER_MEM[eid] = rec
        if len(_GATHER_MEM) > 400:
            oldest = sorted(_GATHER_MEM.items(), key=lambda kv: float((kv[1] or {}).get("t") or 0))
            for ok, _ in oldest[:len(_GATHER_MEM) - 300]:
                _GATHER_MEM.pop(ok, None)
        if isinstance(cache, dict):
            cache[eid] = rec
    return out
