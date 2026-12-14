"""Classifica dei modelli IA per intelligenza, dall'Artificial Analysis Intelligence Index.

Ogni compito del giro (Sofia, notizie, post, podcast) prova i modelli dal piu' intelligente al meno,
mescolando Gemini (Google AI Studio) e i modelli gratuiti di NVIDIA e Groq:
  - con la chiave ARTIFICIAL_ANALYSIS_API_KEY i punteggi si leggono dall'API gratuita di Artificial Analysis
    una volta al giorno (100 richieste/giorno sul piano free: ne bastano 1-3);
  - senza chiave, o se l'API non risponde, si usano i punteggi letti a mano dalla classifica (STATIC).
I Gemini Flash non compaiono in classifica: hanno una stima prudente (ESTIMATES).
A parita' (o quasi) di intelligenza vince il modello piu' veloce. Fonte dei punteggi: https://artificialanalysis.ai
"""
import json
import os
import re
import time
import urllib.request
from collections import Counter

AA_URL = "https://artificialanalysis.ai/api/v2/language/models/free"
AA_TTL = 24 * 3600
CATALOG_TTL = 12 * 3600

# Artificial Analysis Intelligence Index v5.0.2, letto da artificialanalysis.ai/leaderboards/models il 30/11/2026
STATIC_DATE = "30/11/2026"
STATIC = {
    "Gemini 4 Neon Xhigh": 62, "Gemini 4 Carbon High": 60, "Gemini 4 Hydrogen Xhigh": 54,
    "Kimi K3.1 Pro": 47, "Muse Wonder Max": 44, "Qwen4 Max": 43, "Step 5": 40, "Tencent Hy4": 35,
    "DeepSeek V4.1 Flash 1017 Max": 32, "GLM-5.3 Max": 32, "ERNIE 5.5 Flash Preview": 31,
    "MiniMax-M3.1-Flash": 29, "GLM-5.3-Flash Max": 28, "Qwen3.8-Flash-Next": 28, "Mistral Large 4 High": 26,
    "Muse Spark Open Xhigh": 25, "DeepSeek V4 Pro 0813 Max": 23, "Qwen3.8 27B Xhigh": 20, "MiniMax-M3": 19,
    "Nemotron 3.5 Super VL": 14, "Nemotron 3 Ultra 550B A55B Reasoning": 12, "Gemini 3.5 Flash-Lite": 12,
    "Mistral Medium 3.5": 5, "Gemma 4 31B Reasoning": 4, "Gemma 4 26B A4B Reasoning": 4, "gpt-oss-120b High": 4,
    "Mistral Small 4 Reasoning": 4,
}
# Gemini non presenti in classifica: tra Flash-Lite (12) e i modelli aperti migliori, dal piu' recente
ESTIMATES = {"gemini-3.8-flash": 28, "gemini-3.7-flash": 26, "gemini-3.6-flash": 24, "gemini-3.5-flash": 20, "gemini-3-flash": 18}

# varianti che Artificial Analysis aggiunge al nome (sforzo di ragionamento, anteprima...) e che l'id API non ha
_VARIANT = {"max", "high", "xhigh", "low", "medium", "minimal", "reasoning", "non", "nonreasoning", "thinking",
            "default", "fallback", "adaptive", "preview", "instruct", "it", "vl", "exp", "experimental", "free"}
_DROP = {"it", "instruct", "free", "latest", "chat", "preview"}
# modelli del catalogo che non scrivono testo o non servono qui
_SKIP = ("embed", "guard", "reward", "rerank", "retriev", "safety", "tts", "whisper", "audio", "image", "vision-only",
         "parse", "ocr", "translate", "clip", "detector", "pii", "bge", "nv-embed", "content-safety", "topic-control")

PROVIDERS = (
    ("nvidia", "NVIDIA_API_KEY", "https://integrate.api.nvidia.com/v1"),
    ("groq", "GROQ_API_KEY", "https://api.groq.com/openai/v1"),
)
MIN_EXTERNAL = 15      # sotto questo punteggio meglio i Gemini (piu' affidabili sul JSON lungo)
PER_PROVIDER = 5  # piu' riserve quando le quote Gemini finiscono


def _tokens(name, ours=False):
    s = str(name or "").lower()
    if ours:
        s = s.split("/")[-1].split(":")[0]
    toks = re.findall(r"[a-z]+|\d+", s)
    return [t for t in toks if not (ours and t in _DROP)]


def _matches(ours, theirs):
    """True se il nome della classifica e' lo stesso modello dell'id API (al netto delle varianti)."""
    a, b = Counter(ours), Counter(theirs)
    if not a or a - b:
        return False
    extra = b - a
    return all(t in _VARIANT or (t.isdigit() and len(t) >= 3) for t in extra.elements())


_mem = {"aa": None}


def _aa_latency(perf, old, tps):
    """Secondi stimati per una risposta tipica (~2000 token, ragionamento incluso) dai tempi misurati da AA."""
    first = None
    for d in (perf, old):
        for k, v in (d or {}).items():
            if isinstance(v, (int, float)) and v > 0 and ("first_answer_token" in k or "first_token" in k):
                if first is None or "answer" in k:
                    first = float(v)
    if not tps:
        return round(first, 1) if first else None
    return round((first or 0) + 2000 / float(tps), 1)


def _aa_rows(db=None):
    """Righe {name, slug, score, tps} della classifica: API di Artificial Analysis (cache 24 h) oppure STATIC."""
    now = time.time()
    cached = _mem["aa"] or (db.get_meta("aa_rank") if db is not None else None)
    ttl = AA_TTL if (cached and cached.get("source") == "aa") else 900
    if cached and now - float(cached.get("t") or 0) < ttl and cached.get("rows"):
        _mem["aa"] = cached
        return cached
    key = (os.environ.get("ARTIFICIAL_ANALYSIS_API_KEY") or "").strip()
    if key:
        rows, page, version = [], 1, None
        try:
            while page <= 5:
                req = urllib.request.Request(f"{AA_URL}?page={page}", headers={"x-api-key": key, "User-Agent": "CombiBet/2.0"})
                with urllib.request.urlopen(req, timeout=20) as r:
                    d = json.loads(r.read().decode("utf-8"))
                version = d.get("intelligence_index_version", version)
                for m in d.get("data") or []:
                    score = ((m.get("evaluations") or {}).get("artificial_analysis_intelligence_index"))
                    if score is None:
                        continue
                    perf = m.get("performance_v3") or {}
                    old = m.get("performance") or {}
                    tps = perf.get("mean_output_tokens_per_second") or old.get("median_output_tokens_per_second")
                    rows.append({"name": m.get("name") or "", "slug": m.get("slug") or "", "score": float(score),
                                 "tps": float(tps) if tps else None, "lat": _aa_latency(perf, old, tps)})
                if not (d.get("pagination") or {}).get("has_more"):
                    break
                page += 1
            if rows:
                out = {"t": now, "source": "aa", "version": version, "rows": rows}
                _mem["aa"] = out
                if db is not None:
                    db.set_meta("aa_rank", out)
                print(f"[classifica IA] {len(rows)} modelli letti da Artificial Analysis (indice v{version})")
                return out
        except Exception as e:
            print(f"[classifica IA] Artificial Analysis non raggiungibile ({type(e).__name__}): uso i punteggi del {STATIC_DATE}")
    if cached and cached.get("rows") and cached.get("source") == "aa":
        return cached  # meglio la classifica di ieri che quella scritta a mano
    out = {"t": now, "source": "static", "version": "5.0.2", "rows": [{"name": n, "slug": "", "score": float(s), "tps": None}
                                                                       for n, s in STATIC.items()]}
    _mem["aa"] = out
    return out


def score(model_id, db=None):
    """(punteggio, velocita', fonte) per un id API come 'gemini-4-hydrogen' o 'moonshotai/kimi-k3.1-pro'.
    fonte: 'aa' (API), 'aa-statico', 'stima'; punteggio None se il modello non e' in classifica."""
    data = _aa_rows(db)
    ours = _tokens(model_id, ours=True)
    best = None
    for r in data["rows"]:
        if _matches(ours, _tokens(r["name"])) or (r.get("slug") and _matches(ours, _tokens(r["slug"]))):
            if best is None or r["score"] > best["score"]:
                best = r
    if best is None:
        # id con la taglia del modello che la classifica non scrive (mistral-large-4-1t-a52b = "Mistral Large 4"):
        # solo per i modelli grandi (>=100B), cosi' un 27b non prende il voto della versione Max della famiglia
        core = re.sub(r"-(?:\d+(?:\.\d+)?t|[1-9]\d{2,}b)(?:-a\d+b)?(?=-|$)", "", str(model_id).lower())
        if core != str(model_id).lower():
            ours = _tokens(core, ours=True)
            for r in data["rows"]:
                if (_matches(ours, _tokens(r["name"])) or (r.get("slug") and _matches(ours, _tokens(r["slug"])))) and (
                    best is None or r["score"] > best["score"]
                ):
                    best = r
    if best is not None:
        _mem.setdefault("lat", {})[str(model_id)] = best.get("lat")
        return best["score"], best.get("tps"), ("aa" if data.get("source") == "aa" else "aa-statico")
    base = str(model_id).split("/")[-1].lower()
    for k, v in ESTIMATES.items():
        if base == k or base.startswith(k + "-"):
            return float(v), None, "stima"
    return None, None, None


def gemini_score(model_id, db=None):
    """Punteggio per ordinare anche i Gemini/Gemma senza voto (prudente: in fondo)."""
    s, tps, src = score(model_id, db)
    if s is not None:
        return s, tps, src
    low = model_id.lower()
    if low.startswith("gemma"):
        return 4.0, None, "stima"
    if "lite" in low:
        return 10.0, None, "stima"
    return 11.0, None, "stima"


def _list(pname, key, base, db=None):
    meta = f"llm_models_{pname}"
    now = time.time()
    cached = db.get_meta(meta) if db is not None else None
    if cached and now - float(cached.get("t") or 0) < CATALOG_TTL and cached.get("ids"):
        return cached["ids"]
    req = urllib.request.Request(f"{base}/models", headers={"Authorization": f"Bearer {key}", "User-Agent": "CombiBet/2.0"})
    with urllib.request.urlopen(req, timeout=20) as r:
        rows = (json.loads(r.read().decode("utf-8")) or {}).get("data") or []
    ids = [str(x.get("id") or "") for x in rows if x.get("id") and x.get("active") is not False]
    if db is not None:
        db.set_meta(meta, {"t": now, "ids": ids})
    return ids


def external_models(db=None):
    """Modelli gratuiti di NVIDIA e Groq con un punteggio in classifica, dal piu' intelligente:
    [{provider, base, env, model, score, tps, source}]. Solo i provider con la chiave impostata."""
    out = []
    for pname, env, base in PROVIDERS:
        key = (os.environ.get(env) or "").strip()
        if not key:
            continue
        try:
            ids = _list(pname, key, base, db)
        except Exception as e:
            print(f"[classifica IA] elenco modelli {pname} non disponibile ({type(e).__name__}: {e})")
            continue
        ranked = []
        for mid in ids:
            low = mid.lower()
            if any(s in low for s in _SKIP):
                continue
            s, tps, src = score(mid, db)
            if s is None or s < MIN_EXTERNAL:
                continue
            ranked.append({"provider": pname, "base": base, "env": env, "model": mid, "score": s, "tps": tps, "source": src})
        ranked.sort(key=lambda x: (-x["score"], -(x["tps"] or 0)))
        out.extend(ranked[:PER_PROVIDER])
    return out


def aa_latency(model_id):
    """Tempo di risposta stimato da Artificial Analysis (solo con la chiave API), None se sconosciuto."""
    return (_mem.get("lat") or {}).get(str(model_id))


# Come si sceglie il modello per ogni compito:
#  - "max": le schedine di Sofia e le notizie che le preparano usano il modello piu' intelligente disponibile,
#    anche se lento (entro ROLE_MAX_LATENCY);
#  - "efficienza": post e podcast badano al rapporto intelligenza/tempo: ogni raddoppio del tempo di risposta
#    oltre i 20 secondi costa EFF_PER_DOUBLING punti (e ogni dimezzamento sotto ne fa guadagnare, fino a 5 s).
STRATEGY = {"sofia": "max", "intel": "max", "posts": "efficienza", "podcast": "efficienza"}
EFF_PER_DOUBLING = 3.5
EFF_REF_S = 20


def efficiency(score, seconds):
    import math
    s = min(max(float(seconds or 30), 8.0), 300.0)
    return float(score) - EFF_PER_DOUBLING * math.log2(s / EFF_REF_S)


def order(entries, strategy="max"):
    """Ordina la coda. "max": per intelligenza, entro 2 punti vince il piu' veloce.
    "efficienza": per intelligenza corretta dal tempo di risposta (campo "lat", secondi)."""
    if strategy == "efficienza":
        for e in entries:
            e["eff"] = round(efficiency(e["score"], e.get("lat")), 1)
        return sorted(entries, key=lambda e: (-e.get("prio", 0), -e["eff"], e.get("idx", 0)))
    return sorted(entries, key=lambda e: (-e.get("prio", 0), -round(e["score"] / 2), -(e.get("tps") or 0), e.get("idx", 0)))


def summary(db=None):
    """Per la dashboard: da dove vengono i punteggi e i modelli esterni scelti."""
    from .ai_agent import FREE_BY_CAPABILITY, ROLE_MAX_LATENCY
    data = _aa_rows(db)
    gem = []
    for m in FREE_BY_CAPABILITY:
        s, tps, src = gemini_score(m, db)
        gem.append({"provider": "gemini", "model": m, "score": s, "tps": tps, "source": src})
    return {
        "source": data.get("source"), "version": data.get("version"), "at": data.get("t"),
        "static_date": STATIC_DATE, "role_max_latency": ROLE_MAX_LATENCY, "strategy": STRATEGY,
        "external": [{k: e[k] for k in ("provider", "model", "score", "tps", "source")} for e in external_models(db)],
        "gemini": gem,
    }
