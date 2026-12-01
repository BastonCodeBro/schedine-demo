"""Quanto ci mettono i modelli IA gratuiti a rispondere a una domanda grande come quella della chat dell'app
(istruzioni + palinsesto di ~20 partite + richiesta), in JSON {"reply", "picks"}. Serve a scegliere i modelli
della chat: devono essere intelligenti ma rispondere in pochi secondi. Non stampa mai le chiavi."""
import json
import os
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from schedine import ai_agent as a  # noqa: E402
from schedine import model_rank as mr  # noqa: E402

TEAMS = [("Inter", "Milan"), ("Juventus", "Napoli"), ("Roma", "Lazio"), ("Atalanta", "Fiorentina"), ("Bologna", "Torino"),
         ("Arsenal", "Chelsea"), ("Liverpool", "Man City"), ("Real Madrid", "Barcellona"), ("Bayern", "Dortmund"),
         ("PSG", "Marsiglia"), ("Benfica", "Porto"), ("Ajax", "PSV"), ("Celtic", "Rangers"), ("Galatasaray", "Fenerbahce"),
         ("Sevilla", "Betis"), ("Lipsia", "Leverkusen"), ("Lione", "Monaco"), ("Genoa", "Sampdoria"), ("Udinese", "Verona"),
         ("Cagliari", "Lecce")]
SYSTEM = ("Sei l'assistente IA di CombiBet, un gioco DEMO di schedine calcistiche con soli euro virtuali. Rispondi in italiano, "
          "breve e concreto. Usa SOLO le partite e le quote del palinsesto qui sotto, citando forma, classifica e notizie. "
          "Rispondi SOLO con JSON valido: {\"reply\": \"<testo per l'utente>\", \"picks\": [{\"event_id\": \"<id>\", "
          "\"market\": \"<mercato>\", \"selection\": \"<esito>\", \"reason\": \"<perche'>\"}]} "
          "(\"picks\": [] se la domanda non riguarda giocate). Mercati: 1X2, DC, DNB, OU2.5, GGNG, MG, COMBO, SCORER. ") * 3
MENU = "\n".join(
    f"id=ev{i} {h}-{w} (dom 18:00) 1X2 1@{1.6 + i % 5 * 0.3:.2f} X@3.40 2@{4.2 - i % 5 * 0.4:.2f} | OU2.5 Over@1.85 Under@1.95 | "
    f"GGNG GG@1.75 NG@2.05 | forma {h} VVPVN, {w} PNVPP | classifica {h} {3 + i % 7}°, {w} {9 + i % 8}° | "
    f"assenze: {w} senza il centravanti titolare | sintesi: {h} in casa ha vinto 4 delle ultime 5, {w} subisce molto in trasferta"
    for i, (h, w) in enumerate(TEAMS))
USER = f"Palinsesto giocabile e dossier:\n{MENU}\n\nMessaggio dell'utente: fammi una tripla sicura a quota circa 5 per domenica"
MESSAGES = [{"role": "system", "content": SYSTEM}, {"role": "user", "content": USER}]
print(f"domanda di prova: {len(SYSTEM) + len(USER)} caratteri (~{(len(SYSTEM) + len(USER)) // 3.5:.0f} token)")


def or_models(key):
    req = urllib.request.Request("https://openrouter.ai/api/v1/models", headers={"User-Agent": "CombiBet/2.0"})
    with urllib.request.urlopen(req, timeout=20) as r:
        rows = json.loads(r.read().decode()).get("data") or []
    free = [m["id"] for m in rows if str(m.get("id", "")).endswith(":free")]
    ranked = []
    for mid in free:
        s, _, _ = mr.score(mid.replace(":free", ""))
        if s is not None and s >= 10:
            ranked.append((s, mid))
    return [m for _, m in sorted(ranked, reverse=True)[:6]]


CANDIDATES = []
if os.environ.get("GROQ_API_KEY"):
    for m in mr._list("groq", os.environ["GROQ_API_KEY"], "https://api.groq.com/openai/v1"):
        if not any(k in m.lower() for k in ("whisper", "guard", "tts", "safeguard", "orpheus", "prompt")):
            CANDIDATES.append(("groq", "GROQ_API_KEY", "https://api.groq.com/openai/v1", m))
if os.environ.get("NVIDIA_API_KEY"):
    for m in ("stepfun-ai/step-5-preview", "minimaxai/minimax-m3.1-flash", "mistralai/mistral-large-4-1t-a52b",
              "nvidia/nemotron-3-ultra-550b-a55b", "nvidia/nemotron-3.5-super-vl-120b-a12b"):
        CANDIDATES.append(("nvidia", "NVIDIA_API_KEY", "https://integrate.api.nvidia.com/v1", m))
if os.environ.get("OPENROUTER_API_KEY"):
    try:
        for m in or_models(os.environ["OPENROUTER_API_KEY"]):
            CANDIDATES.append(("openrouter", "OPENROUTER_API_KEY", "https://openrouter.ai/api/v1", m))
    except Exception as e:
        print("openrouter: elenco non disponibile", type(e).__name__)

results = []
for prov, env, base, model in CANDIDATES:
    s, _, _ = mr.score(model.replace(":free", ""))
    times, okj, err = [], 0, ""
    for _ in range(2):
        t0 = time.time()
        try:
            resp = a._post(f"{base}/chat/completions", {"Authorization": f"Bearer {os.environ[env]}"},
                           {"model": model, "messages": MESSAGES, "max_tokens": 1500, "temperature": 0.3}, timeout=45)
            txt = (resp.get("choices") or [{}])[0].get("message", {}).get("content") or ""
            d = a._parse_json_text(txt)
            times.append(time.time() - t0)
            okj += bool(d and d.get("reply") and isinstance(d.get("picks"), list) and len(d["picks"]) >= 2)
        except Exception as e:
            err = f"{type(e).__name__} {getattr(e, 'code', '')}".strip()
            times.append(None)
    good = [t for t in times if t is not None]
    avg = sum(good) / len(good) if good else None
    results.append((prov, model, s, avg, okj, err))
    print(f"{prov:10s} {model:50s} intelligenza {'' if s is None else f'{s:.0f}':>3}  "
          f"tempo {'—' if avg is None else f'{avg:5.1f}s'}  JSON valido {okj}/2 {err}")

print("\nmigliori per la chat (tempo medio <= 8 s, JSON valido), dal piu' intelligente:")
for prov, model, s, avg, _okj, _ in sorted([r for r in results if r[3] is not None and r[3] <= 8 and r[4] >= 1],
                                          key=lambda r: -(r[2] or 0)):
    print(f"  {prov}:{model} intelligenza {s} in {avg:.1f}s")
