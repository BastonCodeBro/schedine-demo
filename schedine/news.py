"""Notizie e social gratuiti su una partita.

- Google News (feed RSS): titoli da migliaia di testate di tutto il mondo
- Bluesky (API pubblica): post recenti
- ESPN (riepilogo partita): ultime 5 partite, classifica, notizie
Le fonti senza accesso gratuito (X/Twitter, Instagram, Reddit da server) non sono usate.
"""
import gzip
import html
import json
import re
import time
import urllib.parse
import urllib.request
from email.utils import parsedate_to_datetime

UA = "Mozilla/5.0 (compatible; schedine-demo/2.0; hobby project)"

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


def _get(url, timeout=20):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept-Encoding": "gzip"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read()
        if r.headers.get("Content-Encoding") == "gzip" or raw[:2] == b"\x1f\x8b":
            raw = gzip.decompress(raw)
        return raw.decode("utf-8", "replace")


def google_news(query, lang="en", gl=None, ceid=None, days=3, limit=8):
    if gl is None or ceid is None:
        gl, ceid = ("IT", "IT:it") if lang == "it" else ("US", "US:en")
    q = urllib.parse.quote(f"{query} when:{days}d")
    try:
        xml = _get(f"https://news.google.com/rss/search?q={q}&hl={lang}&gl={gl}&ceid={ceid}")
    except Exception:
        return []
    out = []
    for item in re.findall(r"<item>(.*?)</item>", xml, re.S)[:limit]:
        title = re.search(r"<title>(.*?)</title>", item, re.S)
        date = re.search(r"<pubDate>(.*?)</pubDate>", item)
        if not title:
            continue
        when = ""
        if date:
            try:
                when = parsedate_to_datetime(date.group(1)).strftime("%d/%m %H:%M")
            except Exception:
                pass
        out.append(f"{html.unescape(title.group(1)).strip()} ({when})")
    return out


def bluesky(query, limit=6):
    q = urllib.parse.quote(query)
    try:
        data = json.loads(_get(f"https://api.bsky.app/xrpc/app.bsky.feed.searchPosts?q={q}&limit=25&sort=latest"))
    except Exception:
        return []
    posts = []
    for p in data.get("posts", []):
        text = (p.get("record") or {}).get("text", "").replace("\n", " ").strip()
        if len(text) < 30 or "http" in text[:20]:
            continue
        posts.append((p.get("likeCount", 0) + 2 * p.get("repostCount", 0), text[:220]))
    posts.sort(reverse=True)
    return [f"{t} [{l} like]" for l, t in posts[:limit]]


def espn_summary(espn_id):
    try:
        d = json.loads(_get(f"https://site.api.espn.com/apis/site/v2/sports/soccer/all/summary?event={espn_id}"))
    except Exception:
        return {}
    out = {"ultime5": {}, "classifica": [], "notizie": []}
    for t in d.get("lastFiveGames") or []:
        name = (t.get("team") or {}).get("displayName", "")
        games = []
        for e in t.get("events", [])[:5]:
            games.append(f"{e.get('gameResult', '?')} {e.get('score', '')} {e.get('atVs', '')} "
                         f"{(e.get('opponent') or {}).get('displayName', '')}".strip())
        out["ultime5"][name] = games
    try:
        group = (d.get("standings") or {}).get("groups", [])[0]
        for ent in group["standings"]["entries"]:
            st = {s.get("name"): s.get("displayValue") for s in ent.get("stats", [])}
            out["classifica"].append(f"{st.get('rank', '?')}. {ent.get('team')} {st.get('points', '?')} pt "
                                     f"({st.get('overall', '')})")
    except Exception:
        pass
    out["notizie"] = [a.get("headline", "") for a in (d.get("news") or {}).get("articles", [])[:4]]
    return out


def gather(event):
    """Tutto quello che si sa di una partita, in forma di testo compatto."""
    home, away = event["home"], event["away"]
    hl, gl, ceid = NEWS_LOCALE.get(event.get("country"), ("en", "US", "US:en"))
    news = google_news(f"{home} {away}", hl, gl, ceid)
    if len(news) < 4:
        news += (google_news(f'"{home}"', hl, gl, ceid, days=2, limit=4)
                 + google_news(f'"{away}"', hl, gl, ceid, days=2, limit=4))
    if hl != "en" and len(news) < 5:
        news += google_news(f"{home} {away}", "en", "US", "US:en", days=3, limit=4)
    news = list(dict.fromkeys(news))
    time.sleep(0.4)
    posts = bluesky(f"{home} {away}")
    summ = espn_summary((event.get("extra") or {}).get("espn_id", ""))
    table = summ.get("classifica", [])
    pos = [r for r in table if home in r or away in r]
    return {"notizie": news[:12], "social": posts, "ultime5": summ.get("ultime5", {}),
            "classifica": pos or [], "notizie_espn": summ.get("notizie", [])}
