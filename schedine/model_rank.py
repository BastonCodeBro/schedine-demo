"""Classifica dinamica dei modelli IA per intelligenza, dall'Artificial Analysis Intelligence Index.

Ogni compito del giro (Sofia, notizie, post) e la chat di Leo scelgono automaticamente i modelli
gratuiti dal piu' intelligente al meno intelligente, mescolando Google Gemini, NVIDIA, Groq e OpenRouter (:free):
  - con la chiave ARTIFICIAL_ANALYSIS_API_KEY i punteggi si leggono dall'API gratuita di Artificial Analysis
    una volta al giorno (100 richieste/giorno sul piano free: ne bastano 1-3);
  - senza chiave, o se l'API non risponde, si usano i punteggi di paracadute (STATIC);
  - i modelli Gemini/Gemma nuovi non ancora in classifica ricevono una stima dinamica dalla generazione/famiglia,
    cosi' una versione piu' nuova passa automaticamente davanti alle vecchie appena esce.
A parita' di intelligenza vince il modello piu' veloce. Fonte dei punteggi: https://artificialanalysis.ai
"""
import json
import os
import re
import time
import urllib.request
from collections import Counter
from .silenzio import ignored

AA_URL = "https://artificialanalysis.ai/api/v2/language/models/free"
AA_DECISION_URL = "https://artificialanalysis.ai/api/v2/language/decision"
AA_TTL = 24 * 3600
CATALOG_TTL = 12 * 3600

# Artificial Analysis Decision Index (paracadute se /api/v2/language/decision richiede tier Pro o non risponde)
DECISION_STATIC = {
    "Gemini Decision 2": 79.0,
    "Gemini Decision 1": 66.0,
}

# Artificial Analysis Intelligence Index v5.1, letto dall'API il 22/12/2026. I modelli usciti dall'elenco dell'API
# (GLM-5.3, Qwen3.8 27B, gpt-oss...) hanno il voto della v5.0.2 riportato sulla scala nuova (x0,92): servono anche
# quando l'API risponde, perche' un modello gratuito veloce senza voto altrimenti non verrebbe mai usato.
STATIC_DATE = "22/12/2026"
STATIC = {
    "Gemini 4 Neon Xhigh": 59, "Gemini 4 Neon High": 57, "Gemini 4 Carbon High": 55,
    "Gemini Helium Xhigh": 55, "Gemini Helium High": 50, "Gemini Helium Medium": 40, "Gemini Helium Low": 25,
    "Gemini Helium Minimal": 21, "Gemini 4 Hydrogen Xhigh": 50, "Gemini 4 Hydrogen High": 47,
    "Gemini 4 Hydrogen Medium": 36, "Gemini 4 Hydrogen Low": 22,
    "Kimi K3.1 Pro": 43, "Kimi K3.2 Flash": 43, "MiniMax-M4": 43, "Muse Wonder Max": 40, "Qwen4 Max": 40, "Step 5": 36,
    "Tencent Hy4": 32, "DeepSeek V4.1 Flash 1017 Max": 29, "GLM-5.3 Max": 29, "ERNIE 5.5 Flash Preview": 28,
    "Inkling 2 Small": 28, "MiniMax-M3.1-Flash": 27, "GLM-5.3-Flash Max": 26, "Qwen3.8-Flash-Next": 26,
    "Mistral Large 4 High": 24, "Qwen4 35B A3B": 24, "Muse Spark Open Xhigh": 23, "DeepSeek V4 Pro 0813 Max": 21,
    "Inkling 2 Mini": 19, "Qwen3.8 27B Xhigh": 18, "MiniMax-M3": 17, "Nemotron 3.5 Super VL": 13,
    "Nemotron 3 Ultra 550B A55B Reasoning": 11, "Gemini 3.5 Flash-Lite": 11, "Mistral Medium 3.5": 5,
    "Gemma 4 31B Reasoning": 4, "Gemma 4 26B A4B Reasoning": 4, "gpt-oss-120b High": 4, "Mistral Small 4 Reasoning": 4,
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
    ("openrouter", "OPENROUTER_API_KEY", "https://openrouter.ai/api/v1"),
)
MIN_EXTERNAL = 15      # sotto questo punteggio meglio i Gemini (piu' affidabili sul JSON lungo)
PER_PROVIDER = 6       # piu' riserve ordinate dal piu' intelligente al meno intelligente
_OPENROUTER_SKIP = ("coder", "embed", "guard", "reward", "rerank", "whisper", "tts", "audio", "image", "ocr", "parse", "router", "1.7b", "3b", "lfm", "nano", "tiny")


def _tokens(name, ours=False):
    s = str(name or "").lower()
    if ours:
        s = s.split("/")[-1].split(":")[0]
    toks = re.findall(r"[a-z]+|\d+", s)
    return [t for t in toks if not (ours and t in _DROP)]


# parole dei nomi Gemini che NON sono il nome proprio del modello (Helium, Hydrogen, Neon... lo sono)
_GEMINI_GENERIC = {"gemini", "flash", "pro", "lite", "ultra", "nano", "decision", "live", "omni", "latest", "banana"}


def gemini_named(tokens):
    """Nome proprio di un modello Gemini ('gemini-4-helium' e 'gemini-helium' -> {'helium'}), vuoto per i Flash/Pro."""
    if "gemini" not in tokens:
        return frozenset()
    return frozenset(t for t in tokens if t.isalpha() and t not in _GEMINI_GENERIC and t not in _VARIANT)


def _matches(ours, theirs):
    """True se il nome della classifica e' lo stesso modello dell'id API (al netto delle varianti)."""
    named = gemini_named(ours)
    if named and named == gemini_named(theirs):
        # i modelli col nome proprio perdono il numero di generazione da una parte sola ("gemini-4-helium" e
        # "Gemini Helium"): il numero si confronta solo quando c'e' in tutti e due
        da, db_ = [t for t in ours if t.isdigit()], [t for t in theirs if t.isdigit()]
        if not da or not db_:
            ours, theirs = [t for t in ours if not t.isdigit()], [t for t in theirs if not t.isdigit()]
    a, b = Counter(ours), Counter(theirs)
    if not a or a - b:
        return False
    extra = b - a
    return all(t in _VARIANT or (t.isdigit() and len(t) >= 3) for t in extra.elements())


_mem = {"aa": None, "aa_dec": None}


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
            while page <= 15:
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
    out = {"t": now, "source": "static", "version": "5.1", "rows": [{"name": n, "slug": "", "score": float(s), "tps": None}
                                                                       for n, s in STATIC.items()]}
    _mem["aa"] = out
    return out


EFFORTS = ("minimal", "low", "medium", "high", "xhigh", "max")


def _effort_of(row):
    """Livello di ragionamento scritto nel nome della classifica ('Gemini Helium (High)' -> 'high'), None se manca."""
    toks = set(_tokens(row["name"]))
    return next((e for e in reversed(EFFORTS) if e in toks), None)


def _best_row(ours, rows, effort=None):
    """La riga della classifica di questo modello. Con effort si prende il voto ottenuto a quel livello di
    ragionamento (Helium fa 50 punti con 'high' e 25 con 'low'); se quel livello manca, il piu' vicino sotto."""
    found = [r for r in rows if _matches(ours, _tokens(r["name"])) or (r.get("slug") and _matches(ours, _tokens(r["slug"])))]
    if not found:
        return None
    if effort in EFFORTS:
        want = EFFORTS.index(effort)
        lev = [(EFFORTS.index(e), r) for r in found if (e := _effort_of(r))]
        below = [x for x in lev if x[0] <= want]
        if below:
            top = max(x[0] for x in below)
            found = [r for i, r in below if i == top]
        elif lev:
            low = min(x[0] for x in lev)
            found = [r for i, r in lev if i == low]
    return max(found, key=lambda r: r["score"])


def score(model_id, db=None, effort=None):
    """(punteggio, velocita', fonte) per un id API come 'gemini-4-hydrogen' o 'moonshotai/kimi-k3.1-pro'.
    effort: livello di ragionamento con cui lo si usa (None = il migliore in classifica).
    fonte: 'aa' (API), 'aa-statico', 'stima'; punteggio None se il modello non e' in classifica."""
    data = _aa_rows(db)
    # id con la taglia del modello che la classifica non scrive (mistral-large-4-1t-a52b = "Mistral Large 4"):
    # solo per i modelli grandi (>=100B), cosi' un 27b non prende il voto della versione Max della famiglia
    core = re.sub(r"-(?:\d+(?:\.\d+)?t|[1-9]\d{2,}b)(?:-a\d+b)?(?=-|$)", "", str(model_id).lower())
    ids = [str(model_id)] + ([core] if core != str(model_id).lower() else [])
    sources = [(data["rows"], "aa" if data.get("source") == "aa" else "aa-statico")]
    if data.get("source") == "aa":
        sources.append(([{"name": n, "score": float(v)} for n, v in STATIC.items()], "aa-statico"))
    for rows, src in sources:
        for mid in ids:
            best = _best_row(_tokens(mid, ours=True), rows, effort)
            if best is not None:
                _mem.setdefault("lat", {})[str(model_id)] = best.get("lat")
                return best["score"], best.get("tps"), src
    base = str(model_id).split("/")[-1].lower()
    for k, v in ESTIMATES.items():
        if base == k or base.startswith(k + "-"):
            return float(v), None, "stima"
    return None, None, None


def _estimate_gemini_dynamic(model_id):
    """Stima dinamica per modelli Gemini/Gemma nuovi non ancora presenti nella classifica Artificial Analysis.
    Scala automaticamente con la generazione (es. gemini-4.5-flash > gemini-4-flash > gemini-3.8-flash)."""
    low = str(model_id or "").split("/")[-1].lower()
    if gemini_named(_tokens(low)) and not re.match(r"gemini-\d", low):
        low = low.replace("gemini-", "gemini-4-", 1)  # nome proprio senza numero: dalla generazione 4 in poi
    m = re.match(r"gemini-(\d+)(?:\.(\d+))?(.*)", low)
    if m:
        maj, minor, rest = int(m.group(1)), int(m.group(2) or 0), m.group(3) or ""
        # Base calibrata sulla scala Intelligence Index v5: 3.5-flash~20, 3.8-flash~28, 4-flash~36, 4-hydrogen~50, 5-flash~56
        base = 16.0 + (maj - 3) * 20.0 + minor * 2.5
        if any(k in rest for k in ("ultra", "neon", "carbon", "argon", "pro")):
            base += 16.0
        elif "hydrogen" in rest:
            base += 14.0
        elif "lite" in rest:
            base -= 10.0
        elif "flash" not in rest:
            base += 4.0
        if "preview" in rest or "exp" in rest:
            base -= 0.5
        return round(max(6.0, base), 1)
    gm = re.match(r"gemma-(\d+)(?:\.(\d+))?(.*)", low)
    if gm:
        maj, minor, rest = int(gm.group(1)), int(gm.group(2) or 0), gm.group(3) or ""
        sz = re.search(r"(\d+(?:\.\d+)?)b", rest)
        billions = float(sz.group(1)) if sz else 12.0
        size_bonus = 4.0 if billions >= 70 else (2.0 if billions >= 25 else (1.0 if billions >= 12 else 0.0))
        return round(max(2.0, (maj - 3) * 4.0 + minor * 1.0 + size_bonus), 1)
    return 11.0


def gemini_score(model_id, db=None, effort=None):
    """Punteggio per ordinare tutti i modelli Gemini/Gemma: Artificial Analysis live, poi stima dinamica."""
    s, tps, src = score(model_id, db, effort)
    if s is not None:
        return s, tps, src
    return _estimate_gemini_dynamic(model_id), None, "stima"


def _is_free_openrouter_row(row):
    """Solo modelli esplicitamente gratuiti (:free) con output testuale, zero rischio di addebito."""
    mid = str(row.get("id") or "")
    low = mid.lower()
    if not low.endswith(":free"):
        return False
    if any(k in low for k in _OPENROUTER_SKIP):
        return False
    arch = row.get("architecture") or {}
    out_mods = arch.get("output_modalities") or ["text"]
    if "text" not in out_mods:
        return False
    return True


def _list(pname, key, base, db=None):
    meta = f"llm_models_{pname}"
    now = time.time()
    cached = db.get_meta(meta) if db is not None else None
    if cached and now - float(cached.get("t") or 0) < CATALOG_TTL and cached.get("ids"):
        return cached["ids"]
    headers = {"User-Agent": "CombiBet/2.0"}
    if key:
        headers["Authorization"] = f"Bearer {key}"
    req = urllib.request.Request(f"{base}/models", headers=headers)
    with urllib.request.urlopen(req, timeout=20) as r:
        rows = (json.loads(r.read().decode("utf-8")) or {}).get("data") or []
    if pname == "openrouter":
        ids = [str(x.get("id") or "") for x in rows if _is_free_openrouter_row(x)]
    else:
        ids = [str(x.get("id") or "") for x in rows if x.get("id") and x.get("active") is not False]
    if db is not None:
        db.set_meta(meta, {"t": now, "ids": ids})
    return ids


def external_models(db=None, min_score=MIN_EXTERNAL, per_provider=PER_PROVIDER):
    """Modelli gratuiti di NVIDIA, Groq e OpenRouter (:free) con un punteggio in classifica, dal piu' intelligente:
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
            if s is None or s < min_score:
                continue
            ranked.append({"provider": pname, "base": base, "env": env, "model": mid, "score": s, "tps": tps, "source": src})
        ranked.sort(key=lambda x: (-x["score"], -(x["tps"] or 0)))
        out.extend(ranked[:per_provider])
    return out


def aa_latency(model_id):
    """Tempo di risposta stimato da Artificial Analysis (solo con la chiave API), None se sconosciuto."""
    return (_mem.get("lat") or {}).get(str(model_id))


# Come si sceglie il modello per ogni compito:
#  - "max": le schedine di Sofia e le notizie che le preparano usano il modello piu' intelligente disponibile,
#    anche se lento (entro ROLE_MAX_LATENCY);
#  - "efficienza": post e commenti badano al rapporto intelligenza/tempo: ogni raddoppio del tempo di risposta
#    oltre i 20 secondi costa EFF_PER_DOUBLING punti (e ogni dimezzamento sotto ne fa guadagnare, fino a 5 s).
STRATEGY = {"sofia": "max", "esperto": "max", "intel": "max", "posts": "efficienza"}
EFF_PER_DOUBLING = 3.5
EFF_REF_S = 20


def efficiency(score, seconds):
    import math
    s = min(max(float(seconds or 30), 8.0), 300.0)
    return float(score) - EFF_PER_DOUBLING * math.log2(s / EFF_REF_S)


def order(entries, strategy="max"):
    """Ordina la coda sempre dal modello migliore al peggiore.
    "max": per intelligenza decrescente (solo entro 1 punto vince il piu' veloce).
    "efficienza": per intelligenza corretta dal tempo di risposta (campo "lat", secondi)."""
    if strategy == "efficienza":
        for e in entries:
            e["eff"] = round(efficiency(e["score"], e.get("lat")), 1)
        return sorted(entries, key=lambda e: (-e.get("prio", 0), -e["eff"], -e["score"], e.get("idx", 0)))
    return sorted(entries, key=lambda e: (-e.get("prio", 0), -round(e["score"]), -(e.get("tps") or 0), e.get("idx", 0)))


def _discovered_gemini_models(db=None):
    """Modelli Gemini testuali scoperti da GET /v1beta/models (con paracadute se la cache e' vuota)."""
    from .ai_agent import FREE_BY_CAPABILITY, _filter_text_gemini, _paid_models
    cached = db.get_meta("gemini_models") if db is not None else None
    raw = list((cached or {}).get("names") or []) if isinstance(cached, dict) else []
    paid = _paid_models(db)
    if raw:
        filtered = _filter_text_gemini(raw, paid=paid)
        if filtered:
            return filtered
    return [m for m in FREE_BY_CAPABILITY if m not in paid]


def chat_models_config(db=None):
    """Migliori modelli gratuiti veloci del momento per la chat di Leo (pubblicati in chat_context.json),
    ordinati dal piu' intelligente al meno intelligente per ciascun provider (OpenRouter, Groq, Gemini)."""
    from .ai_agent import ROLE_THINKING, SOFIA_MIN_SCORE, _latency
    data = _aa_rows(db)
    lat = _latency(db) if db is not None else {}

    # 1. Gemini Flash veloci per la chat (esclusi i modelli forti, 20 richieste al giorno che servono alle schedine,
    #    i Pro lenti/paid e i Gemma). I modelli ad alta quota giornaliera (RPD >= SCARCE_RPD) precedono sempre
    #    quelli scarsi da 20 RPD (es. 3.8-flash), tenuti solo in coda come paracadute.
    from .ai_agent import KNOWN_RPD, SCARCE_RPD
    gem_names = _discovered_gemini_models(db)
    gem_scored = []
    for m in gem_names:
        low = m.lower()
        if low.startswith("gemma") or "-pro" in low or gemini_score(m, db, ROLE_THINKING["sofia"])[0] >= SOFIA_MIN_SCORE:
            continue
        s, tps, _src = gemini_score(m, db)
        scarce = 1 if KNOWN_RPD.get(m, 999) < SCARCE_RPD else 0
        gem_scored.append((scarce, -s, -(tps or 0.0), m))
    gem_scored.sort()
    gem_chat = [m for _, _, _, m in gem_scored[:5]]

    # 2. OpenRouter (:free) — interroga la rete solo se e' configurata almeno una chiave cloud (evita rete nei test offline)
    or_chat = []
    try:
        or_key = (os.environ.get("OPENROUTER_API_KEY") or "").strip()
        if or_key or os.environ.get("GEMINI_API_KEY"):
            or_ids = _list("openrouter", or_key, "https://openrouter.ai/api/v1", db)
        else:
            or_ids = ((db.get_meta("llm_models_openrouter") or {}).get("ids") if db is not None else []) or []
    except Exception:
        or_ids = []
    or_ranked = []
    for mid in or_ids:
        s, tps, _src = score(mid, db)
        if s is None or s < 4:
            continue
        est_lat = lat.get(f"openrouter:{mid}") or aa_latency(mid)
        # In chat servono modelli che rispondono in pochi secondi: penalizza quelli molto lenti
        slow_pen = 1 if (est_lat is not None and est_lat > 28) else 0
        or_ranked.append((slow_pen, -s, -(tps or 0.0), mid))
    or_ranked.sort()
    or_chat = [m for _, _, _, m in or_ranked[:6]]

    # 3. Groq — usa la cache catalogo (popolata se GROQ_API_KEY e' configurata)
    groq_chat = []
    try:
        g_key = (os.environ.get("GROQ_API_KEY") or "").strip()
        g_ids = _list("groq", g_key, "https://api.groq.com/openai/v1", db) if g_key else (
            (db.get_meta("llm_models_groq") or {}).get("ids") if db is not None else []
        )
    except Exception:
        g_ids = []
    groq_ranked = []
    for mid in (g_ids or []):
        low = mid.lower()
        if any(k in low for k in _SKIP) or any(k in low for k in ("orpheus", "safeguard", "prompt-guard")):
            continue
        s, tps, _src = score(mid, db)
        if s is None:
            continue
        groq_ranked.append((-s, -(tps or 0.0), mid))
    groq_ranked.sort()
    groq_chat = [m for _, _, m in groq_ranked[:5]]

    return {
        "updated_at": int(time.time()),
        "source": data.get("source"),
        "version": data.get("version"),
        "openrouter": or_chat,
        "groq": groq_chat,
        "gemini": gem_chat,
    }


def _aa_decision_rows(db=None):
    """Classifica Artificial Analysis Decision Index (cache 24h): API /api/v2/language/decision se abilitata,
    altrimenti paracadute DECISION_STATIC (senza errori se la chiave e' sul piano free)."""
    now = time.time()
    cached = _mem["aa_dec"] or (db.get_meta("aa_decision_rank") if db is not None else None)
    if cached and now - float(cached.get("t") or 0) < AA_TTL and cached.get("rows"):
        _mem["aa_dec"] = cached
        return cached
    key = (os.environ.get("ARTIFICIAL_ANALYSIS_API_KEY") or "").strip()
    if key:
        try:
            req = urllib.request.Request(AA_DECISION_URL, headers={"x-api-key": key, "User-Agent": "CombiBet/2.0"})
            with urllib.request.urlopen(req, timeout=20) as r:
                d = json.loads(r.read().decode("utf-8"))
            rows = []
            for m in d.get("data") or []:
                ev = m.get("evaluations") or {}
                sc = (
                    ev.get("artificial_analysis_decision_index")
                    or ev.get("decision_index")
                    or m.get("decision_index")
                    or m.get("score")
                )
                if sc is None:
                    continue
                rows.append({"name": m.get("name") or "", "slug": m.get("slug") or "", "score": float(sc)})
            if rows:
                out = {"t": now, "source": "aa", "rows": rows}
                _mem["aa_dec"] = out
                if db is not None:
                    db.set_meta("aa_decision_rank", out)
                print(f"[classifica IA] {len(rows)} modelli letti da Artificial Analysis Decision Index")
                return out
        except Exception as _ign:
            ignored("model_rank._aa_decision_rows", _ign)
    if cached and cached.get("rows") and cached.get("source") == "aa":
        return cached
    out = {
        "t": now,
        "source": "static",
        "rows": [{"name": n, "slug": "", "score": float(s)} for n, s in DECISION_STATIC.items()],
    }
    _mem["aa_dec"] = out
    if db is not None:
        db.set_meta("aa_decision_rank", out)
    return out


def decision_score(model_id, db=None):
    """(punteggio Decision Index, fonte) per un id API come 'gemini-decision-2'.
    Se il modello e' piu' nuovo e non ancora in classifica, stima crescente per versione."""
    data = _aa_decision_rows(db)
    ours = _tokens(model_id, ours=True)
    best = None
    for r in data["rows"]:
        if _matches(ours, _tokens(r["name"])) or (r.get("slug") and _matches(ours, _tokens(r["slug"]))):
            if best is None or r["score"] > best["score"]:
                best = r
    if best is not None:
        return best["score"], ("aa" if data.get("source") == "aa" else "aa-statico")
    m = re.match(r"gemini-decision-(\d+)(?:\.(\d+))?(.*)", str(model_id or "").lower())
    if m:
        maj, minor, rest = int(m.group(1)), int(m.group(2) or 0), m.group(3) or ""
        est = 55.0 + maj * 12.0 + minor * 2.0 - (6.0 if "lite" in rest else 0.0)
        return round(est, 1), "stima"
    return 0.0, "stima"


def summary(db=None):
    """Per la dashboard: da dove vengono i punteggi, i Gemini scoperti, il Decision attivo e i modelli esterni."""
    from . import decision_agent
    from .ai_agent import ROLE_MAX_LATENCY, quota_summary
    data = _aa_rows(db)
    gem = []
    for m in _discovered_gemini_models(db):
        s, tps, src = gemini_score(m, db)
        gem.append({"provider": "gemini", "model": m, "score": s, "tps": tps, "source": src})
    gem.sort(key=lambda x: (-x["score"], -(x["tps"] or 0)))
    dec_m = decision_agent.active_model(db)
    dec_sc, dec_src = decision_score(dec_m, db)
    return {
        "source": data.get("source"), "version": data.get("version"), "at": data.get("t"),
        "static_date": STATIC_DATE, "role_max_latency": ROLE_MAX_LATENCY, "strategy": STRATEGY,
        "decision_model": dec_m, "decision_score": dec_sc, "decision_source": dec_src,
        "external": [{k: e[k] for k in ("provider", "model", "score", "tps", "source")} for e in external_models(db)],
        "gemini": gem,
        "quota": quota_summary(db) if db is not None else {},
    }
