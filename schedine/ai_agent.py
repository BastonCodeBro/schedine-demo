"""Intelligenza artificiale: Google Gemini (piano gratuito) + fallback opzionale Groq/OpenRouter.

Chiave gratuita: https://aistudio.google.com/apikey -> variabile d'ambiente GEMINI_API_KEY
(su GitHub: Settings > Secrets > Actions > GEMINI_API_KEY).

gemini_json() sceglie da solo il modello: ogni compito (sofia, intel, podcast, posts) parte da
Gemini 4 Hydrogen, il gratuito piu' capace, e lo usa finche' ha quota; quando la quota del giorno finisce
scende al secondo modello piu' potente (3.8 Flash, 3.6 Flash, 3.5 Flash, Flash-Lite, Gemma 4) e cosi' via.
Gestisce 429 RPM con attesa breve; un limite giornaliero mette in pausa il modello fino alla ricarica
della quota (mezzanotte del Pacifico), poi torna subito il primo della fila.
"""
import json
import os
import re
import time
import urllib.error
import urllib.request

API_V1 = "https://generativelanguage.googleapis.com/v1"
API_BETA = "https://generativelanguage.googleapis.com/v1beta"
CALL_EVERY = 2 * 3600

PAID_ONLY_MODELS = {
    "gemini-4-carbon",
    "gemini-4-argon",
    "gemini-4-neon",
    "gemini-3-pro-image",
    "gemini-nano-banana-2.1",
    "gemini-omni-1.2-flash",
    "gemini-omni-1.1-flash",
}

# Modelli gratuiti dal piu' capace al meno capace. Ogni compito parte da Hydrogen e lo usa finche' ha
# quota (non si spreca niente); quando la quota finisce scende al secondo modello piu' potente e cosi' via.
# Alla ricarica della quota giornaliera (mezzanotte del Pacifico) Hydrogen torna subito il primo.
FREE_BY_CAPABILITY = [
    "gemini-4-hydrogen",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash",
    "gemini-3.5-flash-lite",
    "gemma-4-31b-it",
    "gemma-4-26b-a4b-it",
]
ROLE_PRIORITY = {role: list(FREE_BY_CAPABILITY) for role in ("sofia", "intel", "posts", "podcast")}

# Nessun modello e' piu' riservato a un solo compito.
SLIP_MODELS = ()


def _until_quota_reset(now=None):
    """Secondi fino alla ricarica delle quote giornaliere gratuite di Gemini (mezzanotte ora del Pacifico)."""
    import datetime as _dt
    try:
        from zoneinfo import ZoneInfo
        tz = ZoneInfo("America/Los_Angeles")
        t = _dt.datetime.fromtimestamp(now or time.time(), tz)
        nxt = (t + _dt.timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
        return max(600, int((nxt - t).total_seconds()) + 120)
    except Exception:
        return 12 * 3600


def _post(url, headers, body, timeout=150):
    req = urllib.request.Request(
        url,
        data=json.dumps(body).encode("utf-8"),
        method="POST",
        # User-Agent esplicito: Groq (dietro Cloudflare) rifiuta con 403 quello predefinito "Python-urllib"
        headers={"Content-Type": "application/json", "User-Agent": "CombiBet/2.0", **headers},
    )
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def _version(name):
    """'gemini-3.8-flash' -> (3, 8): per ordinare i modelli dal piu' recente."""
    m = re.match(r"gemini-(\d+)(?:\.(\d+))?", name)
    return (int(m.group(1)), int(m.group(2) or 0)) if m else (0, 0)


_models_cache = {"t": 0.0, "names": None}
MODELS_TTL = 12 * 3600  # l'elenco dei modelli cambia di rado: una richiesta ogni 12 ore invece che a ogni testo


def _list_models(key, db=None):
    """Modelli che supportano generateContent, letti al massimo ogni 12 ore (memoria del giro + database)."""
    now = time.time()
    if _models_cache["names"] and now - _models_cache["t"] < MODELS_TTL:
        return _models_cache["names"]
    cached = db.get_meta("gemini_models") if db is not None else None
    if cached and cached.get("names") and now - float(cached.get("t") or 0) < MODELS_TTL:
        _models_cache.update(t=float(cached["t"]), names=cached["names"])
        return cached["names"]
    req = urllib.request.Request(f"{API_BETA}/models?pageSize=200", headers={"x-goog-api-key": key})
    with urllib.request.urlopen(req, timeout=30) as r:
        models = json.loads(r.read().decode("utf-8")).get("models", [])
    names = [
        m["name"].split("/")[-1]
        for m in models
        if "generateContent" in m.get("supportedGenerationMethods", [])
    ]
    _models_cache.update(t=now, names=names)
    if db is not None:
        db.set_meta("gemini_models", {"t": now, "names": names})
    return names


def _candidate_models(key, wanted, last_ok, hinted=(), role="sofia", db=None):
    names = _list_models(key, db)
    bad = (
        "image", "tts", "live", "audio", "embedding", "computer", "robotics",
        "thinking", "omni", "transcribe", "customtools", "banana", "nano", "decision",
    )
    ok = [
        n for n in names
        if not any(b in n for b in bad) and (n not in PAID_ONLY_MODELS or n == wanted)
    ]
    tier = lambda n: 1 if "-pro" in n else 0
    core = sorted(
        [
            n for n in ok
            if re.fullmatch(r"gemini-\d+(?:\.\d+)?-[a-z]+(-preview.*|-\d+|-latest)?", n)
            and "lite" not in n
        ],
        key=lambda n: (_version(n), tier(n), "preview" not in n),
        reverse=True,
    )
    lite = sorted(
        [n for n in ok if "flash-lite" in n and n.startswith("gemini-")],
        key=lambda n: (_version(n), "preview" not in n),
        reverse=True,
    )
    gemma = sorted([n for n in ok if n.startswith("gemma") and "it" in n], reverse=True)

    prio = ROLE_PRIORITY.get(role, ROLE_PRIORITY["sofia"])
    # Per intel/podcast non rimettiamo last_ok davanti se era un modello inferiore o legacy, ma rispettiamo il ruolo
    order = [wanted, *hinted, *prio]
    if role == "sofia" and last_ok and last_ok not in PAID_ONLY_MODELS:
        order.append(last_ok)
    order.extend(core + lite + gemma[:3])

    seen, out = set(), []
    for n in order:
        if not n or n in seen:
            continue
        if n not in names:
            continue
        if n in PAID_ONLY_MODELS and n != wanted:
            continue
        seen.add(n)
        out.append(n)
    return out


def gemini_key(ctx=None):
    return os.environ.get("GEMINI_API_KEY") or ((ctx or {}).get("cfg") or {}).get("gemini_api_key", "")


def _extract_interaction_text(resp):
    chunks = []
    for step in resp.get("steps") or []:
        if step.get("type") == "model_output":
            for blk in step.get("content") or []:
                if blk.get("type") == "text" and blk.get("text"):
                    chunks.append(blk["text"])
    if chunks:
        return "".join(chunks)
    if resp.get("output_text"):
        return str(resp["output_text"])
    return ""


def _repair_json(s):
    """Corregge gli errori tipici dei modelli leggeri: virgole finali, virgole mancanti tra campi e oggetti."""
    s = re.sub(r",\s*([}\]])", r"\1", s)                                   # virgola prima di } o ]
    s = re.sub(r'(["}\]0-9]|true|false|null)(\s*\n\s*)(")', r"\1,\2\3", s)   # campo a capo senza virgola
    s = re.sub(r"}(\s*){", r"},\1{", s)                                    # oggetti attaccati
    s = re.sub(r"](\s*)\[", r"],\1[", s)
    return s


def _salvage_json(s):
    """Ultima risorsa: tiene gli elementi scritti bene della lista principale e scarta solo quelli rotti
    (o tagliati a meta' se la risposta si e' interrotta)."""
    m = re.match(r'\s*\{\s*"([^"]+)"\s*:\s*\[', s)
    if not m:
        return None
    key, dec, items, pos, keys0 = m.group(1), json.JSONDecoder(strict=False), [], m.end(), None
    while True:
        nxt = s.find("{", pos)
        if nxt < 0:
            break
        try:
            obj, end = dec.raw_decode(s, nxt)
        except ValueError:
            try:
                frag_end = s.find("\n  }", nxt)
                frag_end = s.find("}", nxt) if frag_end < 0 else frag_end + 4
                obj = json.loads(_repair_json(s[nxt:frag_end]), strict=False)
                end = frag_end
            except ValueError:
                pos = nxt + 1
                continue
        if isinstance(obj, dict) and (keys0 is None or len(set(obj) & keys0) >= max(1, len(keys0) // 2)):
            keys0 = keys0 or set(obj)
            items.append(obj)
            pos = end
        else:
            pos = nxt + 1
    return {key: items} if items else None


def _parse_json_text(text):
    # i modelli che ragionano (Kimi, DeepSeek, GLM su NVIDIA) possono anteporre il ragionamento tra <think>
    text = re.sub(r"<think>.*?</think>", "", text or "", flags=re.S)
    clean = re.sub(r"```(?:json)?\s*|\s*```", "", text).strip()
    lo, hi = clean.find("{"), clean.rfind("}") + 1
    if lo < 0 or hi <= lo:
        raise ValueError("JSON non trovato nella risposta")
    raw = clean[lo:hi]
    try:
        return json.loads(raw)
    except ValueError as first:
        for attempt in (lambda: json.loads(raw, strict=False), lambda: json.loads(_repair_json(raw), strict=False),
                        lambda: _salvage_json(clean[lo:])):
            try:
                out = attempt()
            except ValueError:
                continue
            if out:
                print(f"[ia] JSON con errori recuperato ({type(first).__name__}: {str(first)[:60]})")
                return out
        raise


def _is_daily_or_unsupported_429(detail):
    low = (detail or "").lower()
    markers = ("perday", "per_day", "per day", "rpd", "limit: 0", "limit\": 0", "limit': 0",
               "generaterequestsperday", "free_tier", "free tier", "not available on the free")
    if any(m in low for m in markers):
        return True
    # "Please retry in 12h18m": attesa di ore = quota del giorno finita
    return bool(re.search(r"retry in \d+h", low))


def _retry_delay_seconds(detail):
    m = re.search(r"retry(?:\s+in|\s*delay\"?\s*:\s*\"?)?\s*(\d+(?:\.\d+)?)\s*s", detail or "", re.I)
    if m:
        return max(5, min(45, int(float(m.group(1))) + 1))
    return 35


def _call_gemini_model(key, model, prompt, use_search=False, use_url_context=False, thinking_level="medium",
                       temperature=0.3, timeout=150):
    """Chiama v1/interactions per Gemini 4 / 3.8 (fallback a v1beta generateContent)."""
    headers = {"x-goog-api-key": key}
    use_interactions = model.startswith("gemini-4-") or model.startswith("gemini-3.8-")
    if use_interactions:
        body = {
            "model": model,
            "input": prompt,
            "store": False,
            "generation_config": {"thinking_level": thinking_level},
        }
        tools = []
        if use_url_context:
            tools.append({"type": "url_context"})
        if use_search:
            tools.append({"type": "google_search"})
        if tools:
            body["tools"] = tools
        try:
            resp = _post(f"{API_V1}/interactions", headers, body, timeout=timeout)
            txt = _extract_interaction_text(resp)
            if txt:
                return _parse_json_text(txt)
        except urllib.error.HTTPError as e:
            if e.code not in (400, 404):
                raise
            # Se interactions non accetta qualcosa (es. schema/tool), prova generateContent sotto

    gen = {} if model.startswith("gemini-4-") else {"temperature": temperature}
    tools_beta = []
    if use_url_context and not model.startswith("gemma"):
        tools_beta.append({"url_context": {}})
    if use_search and not model.startswith("gemma"):
        tools_beta.append({"google_search": {}})
    if not tools_beta and not model.startswith("gemma"):
        gen["responseMimeType"] = "application/json"
    body = {"contents": [{"parts": [{"text": prompt}]}]}
    if gen:
        body["generationConfig"] = gen
    if tools_beta:
        body["tools"] = tools_beta
    resp = _post(f"{API_BETA}/models/{model}:generateContent", headers, body, timeout=timeout)
    parts = resp["candidates"][0]["content"]["parts"]
    text = "".join(p.get("text", "") for p in parts if not p.get("thought")) or "".join(p.get("text", "") for p in parts)
    return _parse_json_text(text)


# Riserve gratuite quando Gemini e' saturo: ogni giro chiede a Groq e OpenRouter quali modelli gratuiti
# offrono in quel momento e prova per primi i piu' forti (i modelli cambiano spesso, i nomi fissi invecchiano).
FREE_PROVIDERS = (
    ("groq", "GROQ_API_KEY", "https://api.groq.com/openai/v1"),
)
# OpenRouter e' riservato alla chat IA dell'app (quota gratuita giornaliera piccola): il giro non lo consuma.
CHAT_ONLY_PROVIDERS = (
    ("openrouter", "OPENROUTER_API_KEY", "https://openrouter.ai/api/v1"),
)
# famiglie note piu' capaci, in ordine (prima vince); i modelli nuovi non in elenco si ordinano per grandezza
_FREE_PREFERRED = ("gpt-oss-120b", "kimi-k2", "deepseek-r1", "deepseek-v3", "deepseek-chat", "qwen3-235b", "nemotron-3-ultra",
                   "llama-4-maverick", "glm-4", "qwen3-coder", "gemma-4-31b", "llama-3.3-70b", "llama-3.1-70b",
                   "qwen3-32b", "llama-4-scout", "gemma-4-26b", "gpt-oss-20b", "mistral-small")
_FREE_SKIP = ("whisper", "tts", "guard", "orpheus", "playai", "compound", "embed", "audio", "image", "vision-only",
              "distil", "1.7b", "nano", "lightning", "tiny", "mini-")
_FREE_KNOWN_SIZE = {"kimi-k2": 1000, "deepseek": 670, "glm-4": 355}
_free_cache = {}


def _free_size(mid):
    for k, v in _FREE_KNOWN_SIZE.items():
        if k in mid:
            return v
    m = re.search(r"(\d+(?:\.\d+)?)b\b", mid)
    return float(m.group(1)) if m else 0.0


def _rank_free_models(rows):
    """Ordina i modelli gratuiti dal piu' capace: prima le famiglie note, poi i piu' grandi e recenti."""
    out = []
    for r in rows:
        mid = str(r.get("id") or "")
        low = mid.lower()
        if not mid or any(s in low for s in _FREE_SKIP) or r.get("active") is False:
            continue
        outs = ((r.get("architecture") or {}).get("output_modalities")) or ["text"]
        if "text" not in outs:
            continue
        pref = next((i for i, p in enumerate(_FREE_PREFERRED) if p in low), len(_FREE_PREFERRED))
        size = _free_size(low)
        if pref == len(_FREE_PREFERRED) and 0 < size < 20:
            continue  # modelli piccoli sconosciuti: meglio niente che testi sgangherati
        ctx = int(r.get("context_length") or r.get("context_window") or 0)
        out.append((pref, -size, -ctx, -int(r.get("created") or 0), mid))
    return [x[-1] for x in sorted(out)]


def _free_models(pname, key, base):
    """I migliori modelli gratuiti che il provider offre adesso (letti una volta per giro)."""
    if pname in _free_cache:
        return _free_cache[pname]
    models = []
    try:
        req = urllib.request.Request(f"{base}/models", headers={"Authorization": f"Bearer {key}", "User-Agent": "CombiBet/2.0"})
        with urllib.request.urlopen(req, timeout=20) as r:
            rows = (json.loads(r.read().decode("utf-8")) or {}).get("data") or []
        if pname == "openrouter":
            rows = [x for x in rows if str(x.get("id", "")).endswith(":free")]
        models = _rank_free_models(rows)[:3]
    except Exception as e:
        print(f"[fallback:{pname}] elenco modelli non disponibile: {type(e).__name__}: {e}")
    if not models:  # elenco non raggiungibile: un nome noto come ultima spiaggia
        models = ["openai/gpt-oss-120b"] if pname == "groq" else ["google/gemma-4-31b-it:free"]
    print(f"[fallback:{pname}] migliori modelli gratuiti ora: {', '.join(models)}")
    _free_cache[pname] = models
    return models


def _fallback_openai_compat(prompt, budget_s=240):
    """Fallback gratuito via Groq e OpenRouter (:free) se Gemini e' tutto saturo: il miglior modello del momento."""
    started = time.time()
    for pname, env, base in FREE_PROVIDERS:
        pkey = os.environ.get(env, "")
        if not pkey:
            continue
        for model in _free_models(pname, pkey, base):
            left = budget_s - (time.time() - started)
            if left < 15:
                return None, None
            body = {"model": model, "messages": [{"role": "user", "content": prompt}], "temperature": 0.7,
                    "response_format": {"type": "json_object"}}
            for attempt in range(2):
                try:
                    resp = _post(f"{base}/chat/completions", {"Authorization": f"Bearer {pkey}"}, body,
                                 timeout=max(15, min(75, left)))
                    txt = resp["choices"][0]["message"]["content"]
                    data = _parse_json_text(txt)
                    if data is None:
                        raise ValueError("risposta non in JSON")
                    print(f"[fallback] testo scritto da {pname}:{model}")
                    return data, f"{pname}:{model}"
                except urllib.error.HTTPError as e:
                    if e.code == 400 and attempt == 0 and "response_format" in body:
                        body.pop("response_format")  # modello senza modalita' JSON: si chiede il JSON nel testo
                        continue
                    print(f"[fallback:{pname}] {model} scartato: HTTP {e.code}")
                    break
                except Exception as e:
                    print(f"[fallback:{pname}] {model} scartato: {type(e).__name__}: {e}")
                    break
    return None, None


def gemini_json(prompt, db, cfg=None, search=False, label="ia", budget_s=420, role="sofia", url_context=False,
                only=None, allow_fallback=True):
    """Chiede a Gemini una risposta JSON. Restituisce (dati, modello) oppure (None, errori)."""
    key = os.environ.get("GEMINI_API_KEY") or (cfg or {}).get("gemini_api_key", "")
    if not key:
        fb_data, fb_model = _fallback_openai_compat(prompt) if allow_fallback else (None, None)
        if fb_data is not None:
            return fb_data, fb_model
        return None, "chiave GEMINI_API_KEY mancante"

    errors = []
    try:
        models = _candidate_models(key, (cfg or {}).get("gemini_model", ""), db.get_meta("ai_model"), role=role, db=db)
    except Exception as e:
        fb_data, fb_model = _fallback_openai_compat(prompt) if allow_fallback else (None, None)
        if fb_data is not None:
            return fb_data, fb_model
        return None, f"elenco modelli non disponibile: {type(e).__name__}: {e}"

    if not db.get_meta("ai_blocked_v2"):
        # le vecchie pause fisse di 18-24 ore scavalcavano la ricarica giornaliera: si riparte puliti
        db.set_meta("ai_blocked", {})
        db.set_meta("ai_blocked_v2", 1)
    # nessuna pausa oltre la prossima ricarica della quota: dopo, Hydrogen torna subito il primo
    reset_at = time.time() + _until_quota_reset()
    blocked = {m: min(t, reset_at) for m, t in (db.get_meta("ai_blocked") or {}).items() if t > time.time()}
    # pause scoperte anche dalla chat di Sofia (stesso progetto Google, stessa quota)
    try:
        from . import usage
        for m, (until, _why) in usage.gemini_cooldowns().items():
            if until > time.time():
                blocked[m] = max(blocked.get(m, 0), min(until, reset_at))
    except Exception:
        pass
    models = [m for m in models if m not in blocked]

    def pause(m, seconds, why):
        """Salta il modello per un po', qui e nella chat di Sofia."""
        until = time.time() + seconds
        blocked[m] = max(blocked.get(m, 0), until)
        try:
            from . import usage
            usage.report_cooldown(m, until, why)
        except Exception:
            pass
    if only:
        models = [m for m in models if m in only]

    # Coda unica dal piu' intelligente (Artificial Analysis Intelligence Index): i Gemini e i modelli gratuiti
    # di NVIDIA e Groq. A parita' di intelligenza vince il piu' veloce; i modelli troppo lenti per il compito
    # si saltano (Kimi K3.1 Pro, lentissimo, scrive solo le schedine di Sofia).
    # Le schedine (e le notizie che le preparano) vogliono il modello piu' intelligente; post e podcast il miglior
    # rapporto intelligenza/tempo (model_rank.STRATEGY).
    from . import model_rank
    wanted = (cfg or {}).get("gemini_model", "")
    strategy = model_rank.STRATEGY.get(role, "max")
    lat = _latency(db)
    entries = []
    for i, m in enumerate(models):
        s, tps, _src = model_rank.gemini_score(m, db)
        entries.append({"kind": "gemini", "model": m, "tag": m, "score": s, "tps": tps, "idx": i,
                        "lat": lat.get(m) or model_rank.aa_latency(m) or _GEMINI_LAT_DEFAULT,
                        "prio": 1 if m == wanted else 0})
    has_ext = False
    if not only:
        max_lat = ROLE_MAX_LATENCY.get(role, 60)
        max_prompt = db.get_meta("llm_max_prompt") or {}
        try:
            externals = model_rank.external_models(db)
        except Exception as e:
            externals = []
            print(f"[{label}] modelli esterni non disponibili: {type(e).__name__}: {e}")
        for j, e in enumerate(externals):
            tag = f"{e['provider']}:{e['model']}"
            if blocked.get(tag, 0) > time.time() or len(prompt) > int(max_prompt.get(tag) or 10**9):
                continue
            # troppo lento per questo compito: resta in fondo alla coda, come ultima riserva
            slow = lat.get(tag, 0) > max_lat
            # senza la lettura dei link (solo Gemini la fa) un modello esterno vale un po' meno nelle notizie
            sc = e["score"] - (8 if url_context else 0)
            entries.append({**e, "kind": "ext", "tag": tag, "score": sc, "idx": 100 + j, "prio": -1 if slow else 0, "slow": slow,
                            "lat": lat.get(tag) or model_rank.aa_latency(e["model"]) or 45})
            has_ext = True
    queue = model_rank.order(entries, strategy)
    print(f"[{label}] ordine ({strategy}): " + " > ".join(
        f"{q['tag'].split('/')[-1]} {q['score']:.0f}" + (f"/{q['eff']:.0f}" if "eff" in q else "") for q in queue[:6]))

    paid_search = bool((cfg or {}).get("gemini_paid_search") or os.environ.get("GEMINI_PAID_SEARCH", "").lower() == "true")
    raw_sb = db.get_meta("ai_search_blocked", {})
    search_blocked = {} if isinstance(raw_sb, (int, float)) else {m: t for m, t in (raw_sb or {}).items() if t > time.time()}

    thinking_level = "low" if role in ("intel", "podcast", "posts") else "medium"
    tried, started, data, model = [], time.time(), None, None
    used_search, used_url = False, False

    while queue and len(tried) < 10 and time.time() - started < budget_s:
        ent = next((q for q in queue if q["tag"] not in tried), None)
        if ent is None:
            break
        tried.append(ent["tag"])
        if ent["kind"] == "ext":
            data = _try_external(ent, prompt, role, label, budget_s - (time.time() - started), errors, pause, db)
            if data is not None:
                model = ent["tag"]
                break
            continue
        model = ent["model"]
        use_search = bool(search and paid_search and not model.startswith("gemma") and time.time() >= search_blocked.get(model, 0))
        use_url = bool(url_context and not model.startswith("gemma"))
        rpm_retried = False

        for attempt in range(4):
            t_call = time.time()
            try:
                data = _call_gemini_model(
                    key, model, prompt,
                    use_search=use_search,
                    use_url_context=use_url,
                    thinking_level=thinking_level,
                    temperature=0.95 if role == "posts" else 0.3,  # testi social piu' vari e umani
                    # mai aspettare un modello lento oltre il tempo rimasto: meglio passare al successivo
                    timeout=max(25, min(150, budget_s - (time.time() - started))),
                )
                used_search, used_url = use_search, use_url
                _note_latency(db, model, time.time() - t_call)
                break
            except urllib.error.HTTPError as e:
                detail = e.read().decode("utf-8", "replace")
                try:
                    detail = json.loads(detail)["error"]["message"]
                except Exception:
                    pass
                errors.append(
                    f"{model}{' +url' if use_url else ''}{' +ricerca' if use_search else ''}: HTTP {e.code} {detail[:140]}"
                )
                hint = re.search(r"use models/([\w.-]+)", detail)
                if (hint and hint.group(1) not in tried and all(q["tag"] != hint.group(1) for q in queue)
                        and hint.group(1) not in PAID_ONLY_MODELS and not only):
                    queue.insert(queue.index(ent) + 1, {**ent, "model": hint.group(1), "tag": hint.group(1)})
                if use_url and e.code == 400:
                    use_url = False
                    continue
                if use_search and e.code in (400, 429):
                    use_search = False
                    search_blocked[model] = time.time() + 6 * 3600
                    db.set_meta("ai_search_blocked", search_blocked)
                    continue
                if e.code == 429:
                    if _is_daily_or_unsupported_429(detail):
                        # quota del giorno finita: torna utilizzabile appena Google la ricarica
                        pause(model, _until_quota_reset(), "quota del giorno")
                        print(f"[{label}] {model}: quota giornaliera finita, passo al modello successivo")
                        break
                    if not rpm_retried and time.time() - started < budget_s - 45:
                        rpm_retried = True
                        wait_s = _retry_delay_seconds(detail)
                        print(f"[{label}] {model} 429 RPM: attendo {wait_s}s...")
                        time.sleep(wait_s)
                        continue
                    pause(model, 180, "troppe richieste al minuto")  # cooldown breve 3 minuti, non 24h
                    break
                # sovraccarico momentaneo: un solo nuovo tentativo breve, poi il modello si salta per 10 minuti
                # (anche nella chat di Sofia), invece di riprovarlo da capo a ogni testo del giro
                if e.code in (500, 503):
                    if attempt < 1 and time.time() - started < budget_s * 0.4:
                        time.sleep(5)
                        continue
                    pause(model, 600, "sovraccarico")
                break
            except Exception as e:
                errors.append(f"{model}: {type(e).__name__}: {e}")
                if use_url:
                    use_url = False
                    continue
                if use_search:
                    use_search = False
                    continue
                if "timed out" in str(e).lower() or isinstance(e, TimeoutError):
                    pause(model, 600, "troppo lento")  # non risponde in tempo: meglio il successivo
                break
        if data is not None:
            break

    db.set_meta("ai_blocked", blocked)
    db.set_meta("ai_search_blocked", search_blocked)
    for e in errors:
        print(f"[{label}] scartato:", e[:200])

    if data is None:
        fb_data, fb_model = _fallback_openai_compat(prompt) if (allow_fallback and not has_ext) else (None, None)
        if fb_data is not None:
            print(f"[{label}] fallback usato:", fb_model)
            return fb_data, fb_model
        print(f"[{label}] modello usato: nessuno")
        return None, " | ".join(errors)[:900] or "nessun modello disponibile"

    used = model + (" + url" if used_url else "") + (" + ricerca Google" if used_search else "")
    print(f"[{label}] modello usato:", used)
    if role == "sofia" and ":" not in model:
        db.set_meta("ai_model", model)
    return data, used


# Tempo massimo di risposta accettato per compito (secondi, misurato sulle chiamate vere): i modelli piu' lenti
# si saltano per quel compito. Sofia aspetta di piu' perche' le schedine contano piu' dei post.
ROLE_MAX_LATENCY = {"sofia": 200, "intel": 75, "podcast": 75, "posts": 60}
# tempi misurati il 30/11/2026 (controllo IA di riserva), aggiornati poi da ogni chiamata
_SEED_LATENCY = {"nvidia:moonshotai/kimi-k3.1-pro": 95, "nvidia:stepfun-ai/step-5-preview": 18,
                 "nvidia:minimaxai/minimax-m3.1-flash": 11, "nvidia:z-ai/glm-5.3-flash": 120, "groq:qwen/qwen3.8-27b": 1}


_GEMINI_LAT_DEFAULT = 30  # finche' non e' misurato sulle chiamate vere


def _latency(db):
    out = dict(_SEED_LATENCY)
    try:
        out.update({k: float(v) for k, v in (db.get_meta("llm_latency") or {}).items()})
    except Exception:
        pass
    return out


def _note_latency(db, tag, seconds):
    """Media mobile dei secondi di risposta di un modello esterno (per saltare quelli lenti)."""
    try:
        cur = db.get_meta("llm_latency") or {}
        old = float(cur.get(tag) or _SEED_LATENCY.get(tag) or seconds)
        cur[tag] = round(0.6 * old + 0.4 * seconds, 1)
        db.set_meta("llm_latency", cur)
    except Exception:
        pass


def _try_external(ent, prompt, role, label, left, errors, pause, db):
    """Un modello gratuito NVIDIA/Groq (API compatibile OpenAI). Restituisce i dati JSON o None."""
    key = (os.environ.get(ent["env"]) or "").strip()
    tag = ent["tag"]
    if not key or left < 20:
        return None
    limit = ROLE_MAX_LATENCY.get(role, 60)
    timeout = max(20, min(left - 5, max(limit, _latency(db).get(tag, 0)) * 1.3 if ent.get("slow") else limit * 1.2))
    body = {"model": ent["model"], "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.95 if role == "posts" else 0.3, "max_tokens": 8192,
            "response_format": {"type": "json_object"}}
    for attempt in range(2):
        t0 = time.time()
        try:
            resp = _post(f"{ent['base']}/chat/completions", {"Authorization": f"Bearer {key}"}, body, timeout=timeout)
            _note_latency(db, tag, time.time() - t0)
            msg = (resp.get("choices") or [{}])[0].get("message") or {}
            data = _parse_json_text(msg.get("content") or "")
            if data is None:
                raise ValueError("risposta non in JSON")
            print(f"[{label}] {tag}: risposta in {time.time() - t0:.0f}s (intelligenza {ent['score']:.0f})")
            return data
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "replace")[:300]
            errors.append(f"{tag}: HTTP {e.code} {detail[:140]}")
            if e.code in (400, 422) and attempt == 0 and "response_format" in body:
                body.pop("response_format")  # modello senza modalita' JSON: il JSON si chiede nel testo
                continue
            if e.code == 429:
                daily = _is_daily_or_unsupported_429(detail) or "quota" in detail.lower()
                pause(tag, _until_quota_reset() if daily else 180, "quota del giorno" if daily else "troppe richieste al minuto")
            elif e.code >= 500:
                pause(tag, 600, "sovraccarico")
            elif e.code == 413:
                # testo troppo lungo per il limite gratuito (Groq): niente pausa, si salta solo per i testi lunghi
                try:
                    cap = db.get_meta("llm_max_prompt") or {}
                    cap[tag] = min(int(cap.get(tag) or 10**9), int(len(prompt) * 0.8))
                    db.set_meta("llm_max_prompt", cap)
                except Exception:
                    pass
            else:
                pause(tag, 6 * 3600, "non disponibile")
            return None
        except Exception as e:
            errors.append(f"{tag}: {type(e).__name__}: {str(e)[:140]}")
            if "timed out" in str(e).lower() or isinstance(e, TimeoutError):
                # il tempo misurato lo sposta in fondo alla coda dei compiti che hanno fretta; pausa breve
                _note_latency(db, tag, timeout)
                pause(tag, 1800, "troppo lento")
            return None
    return None


# --- Sofia ------------------------------------------------------------------------------
MENU = [("1X2", None), ("DC", None), ("DNB", None), ("OU1.5", None), ("OU2.5", None), ("OU3.5", None),
        ("GGNG", None)]
# Mercati secondari (quote stimate dal modello se i bookmaker non li quotano): Sofia gioca tutti i mercati
EXTRA_MENU = ("SCORER", "MG", "COMBO", "AH-1.5", "AH+1.5", "AH-2.5", "AH+2.5", "HOU0.5", "HOU1.5", "AOU0.5", "AOU1.5",
              "HT1X2", "HTOU0.5", "HTOU1.5", "OU0.5", "OU4.5", "PD", "CS")
EXTRA_PER_EVENT = 11


def _track_record(db, bot_id="ia"):
    from . import agent_memory
    from .learning import summary_for_ai
    base = summary_for_ai(db, bot_id)
    try:
        mem = agent_memory.format_memory_for_prompt(db, bot_id)
        if mem:
            return f"{base}\nMemoria personale recente: {mem}"
    except Exception as e:
        print(f"[sofia] memoria non letta: {type(e).__name__}: {e}")
    return base


def _fmt_side_dossier(lbl, st, rank, inj):
    bits = []
    if rank and rank.get("rank"):
        bits.append(f"{rank['rank']}°/{rank.get('total', '?')} ({rank.get('pts', '?')}pt, DR {rank.get('gd', '?')})")
    if st and st.get("n"):
        bits.append(f"ultime5 {st.get('form5', '?')} ({st.get('ppg5', 0):.1f}pt/g, gf {st.get('gf5', 0):.1f}/gs {st.get('ga5', 0):.1f})")
        if st.get("split_n"):
            bits.append(f"sede {st.get('split_form5', '?')} ({st.get('split_ppg', 0):.1f}pt/g)")
        if st.get("rest_days") is not None:
            bits.append(f"riposo {st['rest_days']}gg")
    if inj:
        bits.append("assenze: " + ", ".join(inj[:3]))
    return f"  {lbl}: " + (" | ".join(bits) if bits else "n/d")


def _menu(cands, used, ctx, max_events=28):
    from .dossier import CORE_LEAGUES
    by_event = {}
    for c in cands:
        ev = c.event
        if ev["id"] in used:
            continue
        if ev.get("provider") != "sim" and ev.get("league_key") not in CORE_LEAGUES and not c.real:
            continue  # fuori dalle Core League solo le quote vere di bookmaker
        by_event.setdefault(ev["id"], []).append(c)
    intel = ctx.get("intel") or {}
    dossiers = ctx.get("dossiers") or {}
    ratings = ctx.get("ratings")
    # prima le partite con notizie analizzate e dossier completi
    events = sorted(by_event.values(),
                    key=lambda cs: (cs[0].event["id"] in intel, cs[0].event["id"] in dossiers,
                                    cs[0].event.get("league_key") in CORE_LEAGUES, sum(1 for c in cs if c.real)),
                    reverse=True)[:max_events]
    lines, index = [], {}
    for n, cs in enumerate(events, 1):
        ev = cs[0].event
        ex = ev.get("extra") or {}
        dos = dossiers.get(ev["id"]) or {}
        it = intel.get(ev["id"]) or {}
        lines.append(f"\nP{n} | {ev['league']} | {ev['home']} - {ev['away']} | {ev['kickoff'][:16].replace('T', ' ')} UTC")
        lines.append(_fmt_side_dossier(f"CASA {ev['home']}", dos.get("home_stats"), dos.get("rank_home"), it.get("assenze_casa") or dos.get("injuries_home")))
        lines.append(_fmt_side_dossier(f"OSPITE {ev['away']}", dos.get("away_stats"), dos.get("rank_away"), it.get("assenze_ospite") or dos.get("injuries_away")))
        if dos.get("h2h"):
            h2 = dos["h2h"]
            lines.append(f"  H2H: {', '.join(h2.get('recent') or [])} (media gol {h2.get('avg_goals', '?')})")
        if dos.get("weather") and dos["weather"].get("adverse"):
            w = dos["weather"]
            lines.append(f"  meteo avverso: {w.get('label', '')} ({w.get('temp_c', '?')}°C, pioggia {w.get('rain_mm', 0)}mm, vento {w.get('wind_kmh', 0)}km/h)")
        if dos.get("similar_matches"):
            sm = dos["similar_matches"]
            lines.append(f"  precedenti simili ({sm.get('n', 0)}): {sm.get('home_w', 0)}V-{sm.get('draws', 0)}P-{sm.get('away_w', 0)}S, O2.5 {sm.get('over25_pct', '?')}%, GG {sm.get('btts_pct', '?')}%")
        if dos.get("flags"):
            lines.append("  segnali: " + ", ".join(dos["flags"]))
        if it:
            avoid_txt = f" | SCONSIGLIATO: {','.join(it['sconsigliato_su'])}" if it.get("sconsigliato_su") else ""
            lines.append(f"  notizie/social: {it.get('sintesi', '')} [imp.casa {it.get('impatto_casa', 0):+}, "
                         f"gol {it.get('impatto_gol', 0):+}, fid {it.get('fiducia', 0)}{avoid_txt}]")
        elif ex.get("home_form") or ex.get("home_rec"):
            lines.append(f"  forma ESPN: casa {ex.get('home_form', '?')} ({ex.get('home_rec', '')}), "
                         f"ospite {ex.get('away_form', '?')} ({ex.get('away_rec', '')})")
        lam = ratings.predict(ev) if ratings else None
        if lam:
            lines.append(f"  modello Dixon-Coles: gol attesi {lam[0]:.2f} - {lam[1]:.2f}")
        for mkt, only in MENU:
            for c in cs:
                if not c.real:
                    continue
                if c.market == mkt and (only is None or c.sel == only):
                    sharp = f", sharp {c.sharp * 100:.0f}%" if c.sharp else ""
                    lines.append(f"  {mkt}:{c.sel} @{c.odds:.2f} prob {c.prob * 100:.0f}%{sharp}")
                    index[(f"P{n}", mkt, c.sel)] = c
        extra = [c for c in cs if c.market in EXTRA_MENU and (
            (c.market == "SCORER" and 1.50 <= c.odds <= 4.50)
            or (c.market != "SCORER" and 1.30 <= c.odds <= 3.60 and 0.27 <= c.prob <= 0.78)
        )]
        extra.sort(key=lambda c: (EXTRA_MENU.index(c.market), -c.prob))
        picked, fams = [], {}
        for c in extra:  # al massimo 2 esiti per mercato (4 per i marcatori), per lasciare spazio a tutti
            cap = 4 if c.market == "SCORER" else 2
            if fams.get(c.market, 0) >= cap:
                continue
            fams[c.market] = fams.get(c.market, 0) + 1
            picked.append(c)
        if picked:
            bits = []
            for c in picked[:EXTRA_PER_EVENT]:
                bits.append(f"{c.market}:{c.sel} @{c.odds:.2f} {c.prob * 100:.0f}%" + ("" if c.real else "~"))
                index[(f"P{n}", c.market, c.sel)] = c
            lines.append("  altri mercati: " + " | ".join(bits))
    return "\n".join(lines), index


PROMPT = """Sei Sofia, analista calcistica professionista. Gestisci un portafoglio DEMO con soldi virtuali.
Saldo attuale: {bankroll:.2f} EUR. Oggi puoi giocare ancora al massimo {left} schedine.

Il tuo storico recente (impara dai tuoi errori):
{history}

Partite dei campionati principali nei prossimi 3 giorni (72 ore) con DOSSIER COMPLETO
(classifica, forma 5/10 gare, rendimento casa/trasferta, riposo, assenze/infortuni, H2H, modello Dixon-Coles, notizie e quote reali):
Codici: 1X2, DC doppia chance, DNB draw no bet, OUx Under/Over x gol, GGNG goal/no goal,
MG multigol (es. MG:2-4 = da 2 a 4 gol totali), COMBO esito+U/O 2.5 (es. COMBO:1+Over),
AH handicap sulla casa (AH-1.5:1 = casa vince con 2+ gol di scarto; AH+1.5:2 = l'ospite non perde con 2+ gol di scarto),
HOUx/AOUx gol della squadra di casa/ospite Under/Over x, HT1X2 esito del primo tempo, HTOUx Under/Over x nel primo tempo,
PD pari/dispari dei gol totali, CS risultato esatto, SCORER marcatore nei 90' (es. SCORER:Lautaro Martínez = segna almeno 1 gol). Le quote con ~ sono stimate dal modello (in linea con i bookmaker).
{menu}

REGOLE FERREE DI QUALITÀ:
1. Gioca SOLO quando forma, andamento casa/trasferta, classifica, notizie/assenze e quote puntano nella stessa direzione.
2. Non giocare MAI un esito indicato in SCONSIGLIATO, né su una squadra in crisi di forma o decimata dalle assenze.
3. VIETATO GIOCARE SINGOLE: ogni schedina deve avere almeno 2 selezioni su partite diverse (max una selezione per partita).
4. Ragiona su un orizzonte di 2-3 giorni: puoi combinare partite di oggi, domani e dopodomani per costruire schedine solide e coinvolgenti:
   - "multipla": da 2 a 5 selezioni (doppie, triple, quadruple) su quote coerenti (1.30-3.20).
   - "sistema": da 3 a 5 selezioni con correzione d'errore ("2/3", "3/4", "4/5", "3/5"), integrali ("trixie", "yankee") oppure con fisse ("fisse", mettendo le 1-2 fisse come prime selezioni nella lista e specificando "fisse": 1 o 2).
5. Verifica con la ricerca Google eventuali formazioni ufficiali o assenze dell'ultima ora se possibile.
6. Se non trovi almeno 2 selezioni davvero convincenti, restituisci 0 schedine.
7. USA TUTTI I MERCATI: per ogni partita scegli il mercato che esprime meglio la tua lettura (favorita che domina -> AH-1.5, HOU1.5 o SCORER sul suo bomber;
   partita aperta -> GG, MG:3-5, COMBO o SCORER; partita bloccata -> NG, MG:1-3, Under o HTOU; outsider solida -> DC/DNB/AH+1.5).
   Non fare schedine composte solo da 1X2 e Over/Under: varia i mercati tra le selezioni, includendo anche i Marcatori (SCORER) quando un attaccante in forma affronta una difesa fragile.

Componi da 0 a {left} schedine (preferisci 1 sistema ragionato + 1 multipla, o 2 multiple/sistemi diversi).
Puntata per schedina tra 1.0 e 3.5 (% del saldo).
Rispondi SOLO con JSON valido:
{{"schedine": [{{
  "tipo": "sistema",
  "sistema": "3/4",
  "fisse": 0,
  "puntata_pct": 2.5,
  "selezioni": [
    {{"partita": "P1", "mercato": "1X2", "esito": "1"}},
    {{"partita": "P2", "mercato": "OU2.5", "esito": "Over"}},
    {{"partita": "P3", "mercato": "MG", "esito": "2-4"}},
    {{"partita": "P4", "mercato": "AH-1.5", "esito": "1"}}
  ],
  "motivazione": "spiegazione concreta in italiano citando forma, classifica/casa-trasferta e notizie"
}}]}}"""


def ask_gemini(cands, bankroll, used, ctx):
    from . import systems
    from .dossier import dossier_guardrail
    from .markets import market_probabilities

    db = ctx["db"]
    if not gemini_key(ctx):
        db.set_meta("ai_status", "Chiave GEMINI_API_KEY mancante: Sofia è in pausa.")
        return []
    force = os.environ.get("AI_FORCE", "").lower() == "true"
    if (time.time() < db.get_meta("ai_next_call", 0) and not force) or ctx["left"] <= 0:
        return []
    menu, index = _menu(cands, used, ctx)
    if not index:
        return []
    left = min(ctx["left"], 3)
    prompt = PROMPT.format(bankroll=bankroll, left=left, menu=menu, history=_track_record(db))
    data, info = gemini_json(prompt, db, ctx.get("cfg"), search=True, label="sofia", role="sofia")
    if data is None:
        db.set_meta("ai_status", "Errore Gemini (riprovo al prossimo giro). " + info)
        db.set_meta("ai_next_call", time.time() + 50 * 60)
        return []
    db.set_meta("ai_next_call", time.time() + CALL_EVERY)
    dossiers = ctx.get("dossiers") or {}
    intel = ctx.get("intel") or {}
    ratings = ctx.get("ratings")
    mcache = {}
    out = []
    used_in_call = set()
    orphan_legs = []
    for s in (data.get("schedine") or [])[:left]:
        legs, seen_slip = [], set()
        for sel in (s.get("selezioni") or [])[:6]:
            c = index.get((str(sel.get("partita")), str(sel.get("mercato")), str(sel.get("esito"))))
            if not c:
                continue
            eid = c.event["id"]
            if eid in seen_slip or eid in used_in_call:
                continue
            if eid not in mcache and ratings:
                lam = ratings.predict(c.event)
                mcache[eid] = market_probabilities(*lam) if lam else None
            mp = mcache.get(eid) and mcache[eid].get(c.market, {}).get(c.sel)
            ok, _, _ = dossier_guardrail(dossiers.get(eid), intel.get(eid), c.market, c.sel, c.odds,
                                         model_p=mp, market_p=c.sharp or c.prob)
            if ok:
                legs.append(c)
                seen_slip.add(eid)
        if len(legs) == 1:
            if legs[0].event["id"] not in used_in_call:
                orphan_legs.append((legs[0], str(s.get("motivazione", ""))))
            continue
        if len(legs) < 2:
            continue
        for c in legs:
            used_in_call.add(c.event["id"])
        try:
            pct = min(3.5, max(1.0, float(s.get("puntata_pct", 2.0))))
        except (TypeError, ValueError):
            pct = 2.0
        stake = max(1.0, round(bankroll * pct / 100 * 2) / 2)
        tipo = str(s.get("tipo") or "").strip().lower()
        sys_code = str(s.get("sistema") or "").strip().lower()
        try:
            bankers = int(s.get("fisse") or 0)
        except (TypeError, ValueError):
            bankers = 0
        sys_spec = None
        if tipo == "sistema" or (sys_code and sys_code != "multipla" and len(legs) >= 3):
            sys_spec = systems.adapt_system(sys_code or "3/4", [c.odds for c in legs], stake, bankers=bankers)
        motiv = str(s.get("motivazione", "")).strip()
        if sys_spec:
            prefix = systems.describe_system(sys_spec)
            note = f"{prefix}. {motiv}" if motiv else prefix
        else:
            note = motiv
        out.append((stake, legs, note[:700], sys_spec))

    if len(out) < left and len(orphan_legs) >= 2:
        comb_legs = []
        notes = []
        for c, m in orphan_legs[:4]:
            if c.event["id"] not in used_in_call:
                comb_legs.append(c)
                used_in_call.add(c.event["id"])
                if m:
                    notes.append(m[:180])
        if len(comb_legs) >= 2:
            stake = max(1.0, round(bankroll * 0.018 * 2) / 2)
            sys_spec = systems.adapt_system("2/3", [c.odds for c in comb_legs], stake) if len(comb_legs) >= 3 else None
            base_note = " / ".join(notes) if notes else "Combinazione delle migliori selezioni su orizzonte 72h"
            if sys_spec:
                note = f"{systems.describe_system(sys_spec)}. {base_note}"
            else:
                note = f"Multipla ragionata ({len(comb_legs)} selezioni): {base_note}"
            out.append((stake, comb_legs, note[:700], sys_spec))

    db.set_meta("ai_status", f"Sofia ha usato {info}: {len(out)} schedine "
                             f"({time.strftime('%d/%m %H:%M', time.gmtime())} UTC).")
    return out
