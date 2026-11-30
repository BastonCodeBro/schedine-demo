"""Controlla i modelli IA gratuiti esterni (NVIDIA, Groq, OpenRouter): quali ci sono, il loro punteggio
nella classifica di Artificial Analysis e quanto ci mettono a scrivere un JSON di prova. Non stampa mai le chiavi."""
import os
import re
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
from schedine import ai_agent as a  # noqa: E402
from schedine import model_rank as mr  # noqa: E402

PROMPT = ('Rispondi solo con JSON valido, senza altro testo: {"pronostico": "<1, X o 2>", '
          '"motivo": "<una frase in italiano>"} per la partita Inter-Milan.')

data = mr._aa_rows()
print(f"classifica: fonte {data['source']}, indice v{data.get('version')}, {len(data['rows'])} modelli")

ok = 0
for pname, env, base in mr.PROVIDERS:
    key = os.environ.get(env, "")
    if not key:
        print(f"{pname}: chiave {env} non impostata")
        continue
    try:
        ids = mr._list(pname, key, base)
    except Exception as e:
        print(f"{pname}: elenco modelli non disponibile ({type(e).__name__} {getattr(e, 'code', '')})")
        continue
    print(f"{pname}: {len(ids)} modelli nel catalogo")
    interesting = [i for i in ids if re.search(r"kimi|deepseek|glm|qwen|minimax|step|nemotron-3|gpt-oss|ernie|mistral-large", i, re.I)]
    for i in sorted(interesting):
        s, _, src = mr.score(i)
        print(f"   {i:55s} {'' if s is None else s} {src or ''}")
    for e in [x for x in mr.external_models() if x["provider"] == pname]:
        t0 = time.time()
        try:
            resp = a._post(f"{base}/chat/completions", {"Authorization": f"Bearer {key}"},
                           {"model": e["model"], "messages": [{"role": "user", "content": PROMPT}], "max_tokens": 4096,
                            "temperature": 0.3}, timeout=120)
            txt = resp["choices"][0]["message"].get("content") or ""
            parsed = a._parse_json_text(txt)
            print(f"{pname}: OK {e['model']} (punteggio {e['score']}) in {time.time() - t0:.1f}s -> {str(parsed)[:90]}")
            ok += 1
        except Exception as ex:
            print(f"{pname}: {e['model']} non risponde dopo {time.time() - t0:.1f}s ({type(ex).__name__} {getattr(ex, 'code', '')} {str(ex)[:120]})")
print(f"modelli funzionanti: {ok}")
