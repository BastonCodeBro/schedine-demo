"""Conta le chiamate alle API esterne fatte in un giro (per servizio e per modello Gemini)
e le manda alla dashboard di amministrazione (Supabase, funzione ingest_api_run).

Si aggancia a urllib.request.urlopen, che usano tutti i moduli del progetto: nessun
cambiamento nei singoli client. Le impostazioni della dashboard (bot in pausa, IA in pausa...)
si leggono dalla tabella pubblica app_settings.
"""
import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

from .supabase_cfg import SB_KEY, SB_URL  # chiave pubblica, la stessa dell'app

_lock = threading.Lock()
_stats = {}      # servizio -> contatori
_gemini = {}     # modello Gemini -> contatori
_llm = {}        # servizio IA esterno (nvidia, groq, openrouter) -> modello -> contatori
LLM_SERVICES = ("nvidia", "groq", "openrouter")
_quotas = {}     # quote residue lette dagli header (Odds API, API-Football)
_orig_urlopen = urllib.request.urlopen
_installed = False

HOSTS = [
    ("generativelanguage.googleapis.com", "gemini"),
    ("espn.com", "espn"),
    ("the-odds-api.com", "oddsapi"),
    ("football-data.co.uk", "footballdata"),
    ("clubelo.com", "clubelo"),
    ("open-meteo.com", "openmeteo"),
    ("news.google.com", "googlenews"),
    ("bsky.app", "bluesky"),
    ("bsky.social", "bluesky"),
    ("api.telegram.org", "telegram"),
    ("api.groq.com", "groq"),
    ("integrate.api.nvidia.com", "nvidia"),
    ("artificialanalysis.ai", "artificialanalysis"),
    ("openrouter.ai", "openrouter"),
    ("supabase.co", "supabase"),
    ("github.io", "github-pages"),
]


def _service(host):
    for suffix, name in HOSTS:
        if host == suffix or host.endswith("." + suffix):
            return name
    return "rss" if host else "altro"


def _gemini_model(url, data):
    path = urllib.parse.urlsplit(url).path
    m = re.search(r"/models/([\w.\-]+?)(?::|$)", path)
    if m:
        return m.group(1)
    if path.rstrip("/").endswith("/models"):
        return "elenco-modelli"
    if data:
        try:
            raw = data if isinstance(data, (bytes, bytearray)) else str(data).encode()
            m = re.search(rb'"model"\s*:\s*"(?:models/)?([\w.\-]+)"', raw[:4000])
            if m:
                return m.group(1).decode()
        except Exception:
            pass
    return "?"


def _llm_model(data):
    try:
        raw = data if isinstance(data, (bytes, bytearray)) else str(data or "").encode()
        m = re.search(rb'"model"\s*:\s*"([\w.\-/:]+)"', raw[:4000])
        return m.group(1).decode() if m else "?"
    except Exception:
        return "?"


def _bump(table, key, status, ms, nbytes):
    s = table.setdefault(key, {"calls": 0, "ok": 0, "err": 0, "r429": 0, "ms": 0, "bytes": 0, "status": {}})
    s["calls"] += 1
    if isinstance(status, int) and 200 <= status < 400:
        s["ok"] += 1
    else:
        s["err"] += 1
    if status == 429:
        s["r429"] += 1
    s["ms"] += int(ms)
    s["bytes"] += int(nbytes or 0)
    k = str(status)
    s["status"][k] = s["status"].get(k, 0) + 1


def _record(url, data, status, ms, headers=None, nbytes=0):
    try:
        host = (urllib.parse.urlsplit(url).hostname or "").lower()
        svc = _service(host)
        if svc == "supabase" and "/rpc/ingest_api_run" in url:
            return
        with _lock:
            _bump(_stats, svc, status, ms, nbytes)
            if svc == "gemini":
                _bump(_gemini, _gemini_model(url, data), status, ms, nbytes)
            elif svc in LLM_SERVICES:
                mod = _llm_model(data) if "/chat/completions" in url else "elenco-modelli"
                _bump(_llm.setdefault(svc, {}), mod, status, ms, nbytes)
            if headers is not None:
                if svc == "oddsapi":
                    for h in ("x-requests-remaining", "x-requests-used", "x-requests-last"):
                        if headers.get(h) is not None:
                            _quotas["oddsapi_" + h.split("-")[-1]] = headers.get(h)
                elif svc == "apifootball":
                    for h in ("x-ratelimit-requests-remaining", "x-ratelimit-requests-limit"):
                        if headers.get(h) is not None:
                            _quotas["apifootball_" + h.split("-")[-1]] = headers.get(h)
    except Exception:
        pass


def _urlopen(url, data=None, timeout=None, *args, **kwargs):
    target = url.full_url if isinstance(url, urllib.request.Request) else str(url)
    body = data if data is not None else (url.data if isinstance(url, urllib.request.Request) else None)
    host = (urllib.parse.urlsplit(target).hostname or "").lower()
    svc = _service(host)
    if (svc == "gemini" or svc in LLM_SERVICES) and flag("ai_paused"):
        _record(target, body, "pausa", 0)
        raise urllib.error.URLError("IA in pausa dalla dashboard admin")
    t0 = time.time()
    try:
        if timeout is None:
            r = _orig_urlopen(url, data, *args, **kwargs)
        else:
            r = _orig_urlopen(url, data, timeout, *args, **kwargs)
    except urllib.error.HTTPError as e:
        _record(target, body, e.code, (time.time() - t0) * 1000, e.headers)
        raise
    except Exception:
        _record(target, body, "exc", (time.time() - t0) * 1000)
        raise
    try:
        length = int(r.headers.get("content-length") or 0)
    except Exception:
        length = 0
    _record(target, body, getattr(r, "status", 200) or 200, (time.time() - t0) * 1000, r.headers, length)
    return r


def install():
    """Attiva il conteggio (una volta sola)."""
    global _installed
    with _lock:
        if not _installed:
            urllib.request.urlopen = _urlopen
            _installed = True


def snapshot():
    with _lock:
        return json.loads(json.dumps({"services": _stats, "gemini": _gemini, "llm": _llm, "quotas": _quotas}))


def _cloud_secret():
    """Segreto del giro nel cloud (secret GitHub CLOUD_SECRET): autentica dashboard, pause dei modelli e chiavi IA.
    E' separato da SETTLE_SECRET, che serve solo a refertare le schedine delle persone."""
    return (os.environ.get("CLOUD_SECRET") or "").strip()


# ------------------------------------------------------------------ impostazioni dalla dashboard
_settings_cache = None
_settings_at = 0.0
_settings_ok = False


def settings():
    """Impostazioni pubbliche scelte dalla dashboard admin (dizionario chiave -> valore), rilette ogni 10 minuti."""
    global _settings_cache, _settings_at, _settings_ok
    with _lock:
        ttl = 600 if _settings_ok else 30
        if _settings_cache is not None and time.time() - _settings_at < ttl:
            return _settings_cache
    out = None
    try:
        req = urllib.request.Request(f"{SB_URL}/rest/v1/app_settings?select=key,value",
                                     headers={"apikey": SB_KEY, "Accept": "application/json"})
        with _orig_urlopen(req, timeout=10) as r:
            out = {row["key"]: row["value"] for row in json.loads(r.read().decode("utf-8"))}
    except Exception as e:
        print(f"[impostazioni] non lette ({type(e).__name__}): mantengo cache precedente o valori normali")
    with _lock:
        if out is not None:
            _settings_cache = out
            _settings_at = time.time()
            _settings_ok = True
            return _settings_cache
        if _settings_cache is not None:
            _settings_at = time.time()
            _settings_ok = False
            return _settings_cache
        _settings_cache = {}
        _settings_at = time.time()
        _settings_ok = False
        return _settings_cache


def bots_hidden():
    """Agenti nascosti dalla dashboard: spariscono dal sito e non giocano ne' scrivono piu'."""
    v = settings().get("bots_hidden") or []
    return {str(x) for x in v} if isinstance(v, list) else set()


def bots_paused():
    """Agenti in pausa (non giocano): quelli messi in pausa e quelli nascosti."""
    v = settings().get("bots_paused") or []
    return ({str(x) for x in v} if isinstance(v, list) else set()) | bots_hidden()


def flag(key, default=False):
    v = settings().get(key, default)
    return bool(v) if isinstance(v, bool) else str(v).lower() == "true"


# ------------------------------------------------------------------ stato condiviso dei modelli Gemini
_cool_cache = None


def gemini_cooldowns(refresh=False):
    """Modelli Gemini in pausa (quota finita, sovraccarico, lentezza) visti anche dalla chat di Sofia:
    {modello: (scadenza_epoch, motivo)}. Letti una volta per giro; {} se Supabase non risponde."""
    global _cool_cache
    with _lock:
        if _cool_cache is not None and not refresh:
            return dict(_cool_cache)
    secret = _cloud_secret()
    if not secret:
        return {}
    out = None
    try:
        body = json.dumps({"p_secret": secret}).encode()
        req = urllib.request.Request(f"{SB_URL}/rest/v1/rpc/gemini_cooldowns", data=body, method="POST",
                                     headers={"apikey": SB_KEY, "Content-Type": "application/json"})
        with _orig_urlopen(req, timeout=10) as r:
            out = {}
            for m, v in (json.loads(r.read().decode("utf-8")) or {}).items():
                out[m] = (float(v.get("until") or 0), str(v.get("reason") or ""))
    except Exception as e:
        print(f"[modelli] stato condiviso non letto ({type(e).__name__})")
    with _lock:
        if out is not None:
            _cool_cache = out
        return dict(_cool_cache) if _cool_cache is not None else {}


def report_cooldown(model, until_ts, reason):
    """Segnala a tutti (cloud e chat) che un modello va saltato fino a until_ts (o che e' tornato: until_ts passato)."""
    secret = _cloud_secret()
    with _lock:
        if _cool_cache is not None:
            if until_ts > time.time():
                _cool_cache[model] = (until_ts, reason)
            else:
                _cool_cache.pop(model, None)
    if not secret:
        return False
    body = json.dumps({"p_model": model, "p_until": datetime.fromtimestamp(until_ts, timezone.utc).isoformat(),
                       "p_reason": reason, "p_source": "cloud",
                       "p_secret": secret}).encode()
    req = urllib.request.Request(f"{SB_URL}/rest/v1/rpc/report_gemini_cooldown", data=body, method="POST",
                                 headers={"apikey": SB_KEY, "Content-Type": "application/json"})
    try:
        with _orig_urlopen(req, timeout=10) as r:
            r.read()
        return True
    except Exception as e:
        print(f"[modelli] pausa di {model} non condivisa ({type(e).__name__})")
        return False


# ------------------------------------------------------------------ chiavi per la chat
def share_llm_keys():
    """Copia le chiavi gratuite di OpenRouter, NVIDIA e Groq (segreti di GitHub) nel database privato di Supabase,
    cosi' la chat dell'app puo' usarle. La chiave non viene mai stampata; il database la aggiorna solo se cambia."""
    secret = _cloud_secret()
    if not secret:
        return False
    sent = False
    for prov, env in (("openrouter", "OPENROUTER_API_KEY"), ("nvidia", "NVIDIA_API_KEY"), ("groq", "GROQ_API_KEY")):
        key = (os.environ.get(env) or "").strip().strip('"').strip("'")
        if not key:
            continue
        body = json.dumps({"p_secret": secret, "p_provider": prov, "p_key": key}).encode()
        req = urllib.request.Request(f"{SB_URL}/rest/v1/rpc/store_llm_key", data=body, method="POST",
                                     headers={"apikey": SB_KEY, "Content-Type": "application/json"})
        try:
            with _orig_urlopen(req, timeout=10) as r:
                r.read()
            sent = True
        except Exception as e:
            print(f"[chat] chiave {prov} non condivisa ({type(e).__name__})")
    return sent


# ------------------------------------------------------------------ invio a fine giro
def send_run(extra):
    """Manda il riepilogo del giro a Supabase. Serve CLOUD_SECRET (segreto del giro nel cloud)."""
    secret = _cloud_secret()
    if not secret:
        print("[uso API] CLOUD_SECRET mancante: riepilogo non inviato")
        return False
    payload = dict(snapshot())
    payload.update(extra or {})
    body = json.dumps({"p_secret": secret, "p": payload}, default=str).encode()
    req = urllib.request.Request(f"{SB_URL}/rest/v1/rpc/ingest_api_run", data=body, method="POST",
                                 headers={"apikey": SB_KEY, "Content-Type": "application/json"})
    try:
        with _orig_urlopen(req, timeout=20) as r:
            r.read()
        print(f"[uso API] riepilogo inviato: {sum(s['calls'] for s in payload['services'].values())} chiamate")
        return True
    except urllib.error.HTTPError as e:
        print(f"[uso API] invio fallito: HTTP {e.code} {e.read()[:200]!r}")
    except Exception as e:
        print(f"[uso API] invio fallito: {type(e).__name__}: {e}")
    return False
