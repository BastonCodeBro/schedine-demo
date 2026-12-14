"""Utility condivise per date ISO UTC, fuso orario Pacifico (quote Google) e richieste HTTP JSON."""
from datetime import datetime, timedelta, timezone
import json
import time
import urllib.request
import zlib

try:
    from zoneinfo import ZoneInfo
    PT_TZ = ZoneInfo("America/Los_Angeles")
except Exception:
    PT_TZ = timezone(timedelta(hours=-8))

DEFAULT_UA = "CombiBet/2.0"
_MAX_READ = 15_000_000
_MAX_DECOMPRESS = 30_000_000


def parse_iso_utc(val):
    """Converte una stringa ISO-8601 (con o senza 'Z'/offset) in timestamp Unix UTC float, oppure None."""
    if not val:
        return None
    s = str(val).strip()
    if not s:
        return None
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.timestamp()
    except ValueError:
        try:
            dt = datetime.strptime(s[:16], "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)
            return dt.timestamp()
        except ValueError:
            return None


def pt_day():
    """Data corrente (YYYY-MM-DD) nel fuso Pacific Time (reset quote giornaliere Google AI Studio)."""
    return datetime.now(PT_TZ).strftime("%Y-%m-%d")


def until_pt_midnight(min_wait=600):
    """Timestamp Unix della prossima mezzanotte Pacific Time (+2 min margine)."""
    now_pt = datetime.now(PT_TZ)
    nxt = (now_pt + timedelta(days=1)).replace(hour=0, minute=2, second=0, microsecond=0)
    return max(time.time() + min_wait, nxt.timestamp())


def http_json(url, *, headers=None, data=None, method=None, timeout=20, ua=DEFAULT_UA):
    """Richiesta HTTP con supporto gzip e parsing JSON."""
    hdrs = {"User-Agent": ua, "Accept-Encoding": "gzip"}
    if headers:
        hdrs.update(headers)
    body = None
    if data is not None:
        body = data if isinstance(data, bytes) else json.dumps(data).encode("utf-8")
        hdrs.setdefault("Content-Type", "application/json")
    req = urllib.request.Request(url, data=body, headers=hdrs, method=method)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        raw = r.read(_MAX_READ)
        if r.headers.get("Content-Encoding") == "gzip" or raw[:2] == b"\x1f\x8b":
            raw = zlib.decompressobj(16 + zlib.MAX_WBITS).decompress(raw, _MAX_DECOMPRESS)
        return json.loads(raw.decode("utf-8"))
