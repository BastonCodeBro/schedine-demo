"""Il Bar dello Spogliatoio & Vocale di Sofia (Google Gemini 3.8 Flash TTS, piano gratuito).

Genera:
1. Un mini-podcast audio multi-voce (Sofia + Marco) ogni ~10 ore sulle partite top del giorno,
   i risultati di ieri e la giocata di Sofia.
2. Una nota vocale di Sofia sulla sua ultima schedina in corso.

Gli audio vengono compressi in MP3 (se ffmpeg e' disponibile, altrimenti WAV) e salvati nella
tabella `assets` di SQLite cosi' sopravvivono su GitHub ramo `data` e vengono esportati in `site/data/audio/`.
"""
import base64
import json
import os
import shutil
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
from datetime import datetime

from .ai_agent import gemini_json

TTS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
TTS_MODELS = ("gemini-3.8-flash-tts", "gemini-3.8-flash-lite-tts")
PODCAST_EVERY = 10 * 3600


def _tts_rest(key, model, payload):
    req = urllib.request.Request(
        TTS_URL,
        data=json.dumps(payload).encode("utf-8"),
        method="POST",
        headers={"Content-Type": "application/json", "x-goog-api-key": key},
    )
    with urllib.request.urlopen(req, timeout=120) as r:
        resp = json.loads(r.read().decode("utf-8"))
    for step in resp.get("steps") or []:
        if step.get("type") == "model_output":
            for blk in step.get("content") or []:
                if blk.get("type") == "audio" and blk.get("data"):
                    return base64.b64decode(blk["data"]), blk.get("mime_type") or "audio/wav"
    return None, None


def synthesize_audio(key, items, speakers=None):
    """Sintetizza audio singolo o multi-speaker via Gemini 3.8 TTS. Restituisce (bytes, ext, mime) o (None, None, None)."""
    speech_cfg = {"speakers": speakers} if speakers else [{"voice": "Kore"}]
    content = []
    for it in items:
        ann = {"type": "speech_metadata", "style": it.get("style", "warm and natural Italian")}
        if speakers and it.get("speaker"):
            ann["speaker"] = it["speaker"]
        content.append({"type": "text", "text": str(it["text"])[:700], "annotations": [ann]})

    raw_bytes = None
    for model in TTS_MODELS:
        payload = {
            "model": model,
            "input": [{"type": "user_input", "content": content}],
            "response_format": {"type": "audio"},
            "generation_config": {"speech_config": speech_cfg},
        }
        try:
            raw_bytes, _ = _tts_rest(key, model, payload)
            if raw_bytes:
                break
        except urllib.error.HTTPError as e:
            detail = e.read().decode("utf-8", "replace")[:160]
            print(f"[podcast] {model} HTTP {e.code}: {detail}")
            if e.code == 429:
                continue
        except Exception as e:
            print(f"[podcast] {model} errore: {type(e).__name__}: {e}")
    if not raw_bytes:
        return None, None, None

    ffmpeg_bin = shutil.which("ffmpeg")
    if ffmpeg_bin:
        try:
            with tempfile.TemporaryDirectory() as tmp:
                wav_p = os.path.join(tmp, "in.wav")
                mp3_p = os.path.join(tmp, "out.mp3")
                with open(wav_p, "wb") as f:
                    f.write(raw_bytes)
                subprocess.run(
                    [ffmpeg_bin, "-y", "-loglevel", "error", "-i", wav_p, "-codec:a", "libmp3lame", "-b:a", "48k", "-ac", "1", mp3_p],
                    check=True,
                    timeout=45,
                )
                with open(mp3_p, "rb") as f:
                    mp3_bytes = f.read()
                if mp3_bytes:
                    return mp3_bytes, "mp3", "audio/mpeg"
        except Exception as e:
            print(f"[podcast] conversione mp3 fallita ({type(e).__name__}), uso wav")
    else:
        print("[podcast] ffmpeg non trovato, uso wav")

    return raw_bytes, "wav", "audio/wav"


def _save_asset(db, key, mime, data_bytes):
    if not data_bytes or len(data_bytes) > 4_500_000:
        n = len(data_bytes) if data_bytes else 0
        print(f"[podcast] asset {key} scartato: {n} byte")
        return False
    db.x("INSERT OR REPLACE INTO assets(key, mime, data, at) VALUES(?,?,?,?)", (key, mime, data_bytes, time.time()))
    return True


def _build_episode_context(db):
    bots = db.q("SELECT id, name, bankroll FROM bots")
    recent_settled = db.q(
        """SELECT s.id, b.name AS bot_name, s.status, s.stake, s.payout
           FROM slips s JOIN bots b ON b.id=s.bot_id
           WHERE s.status IN ('won', 'lost') ORDER BY s.id DESC LIMIT 6"""
    )
    sofia_pending = db.one(
        """SELECT s.id, s.stake, s.total_odds, s.note
           FROM slips s WHERE s.bot_id='ia' AND s.status='pending' ORDER BY s.id DESC LIMIT 1"""
    )
    intel_rows = db.q(
        """SELECT e.home, e.away, e.league, e.kickoff, i.data AS intel, d.data AS dos
           FROM intel i JOIN events e ON e.id=i.event_id
           LEFT JOIN dossiers d ON d.event_id=i.event_id
           WHERE e.status='open' ORDER BY e.kickoff ASC LIMIT 6"""
    )
    matches_txt = []
    for r in intel_rows:
        it = json.loads(r["intel"] or "{}")
        dos = json.loads(r["dos"] or "{}")
        w = dos.get("weather") or {}
        w_txt = f" | meteo {w.get('label', '')} {w.get('temp_c', '?')}°C" if w else ""
        matches_txt.append(f"- {r['league']}: {r['home']} - {r['away']} ({r['kickoff'][:16]}): {it.get('sintesi', '')}{w_txt}")

    settled_txt = [f"- {r['bot_name']}: {r['status']} (puntato {r['stake']}€, ritorno {r['payout']}€)" for r in recent_settled]
    sofia_txt = "Nessuna schedina in corso"
    if sofia_pending:
        legs = db.q(
            """SELECT e.home, e.away, l.market, l.selection, l.odds
               FROM legs l JOIN events e ON e.id=l.event_id WHERE l.slip_id=?""",
            (sofia_pending["id"],),
        )
        legs_s = ", ".join(f"{l['home']}-{l['away']} ({l['market']}:{l['selection']} @{l['odds']})" for l in legs)
        sofia_txt = f"Schedina #{sofia_pending['id']} quota {sofia_pending['total_odds']}: {legs_s}. Nota: {sofia_pending.get('note') or ''}"

    return {
        "bots": bots,
        "matches": "\n".join(matches_txt) or "Palinsesto in aggiornamento.",
        "settled": "\n".join(settled_txt) or "Prime schedine ancora in corso.",
        "sofia_txt": sofia_txt,
        "sofia_slip_id": sofia_pending["id"] if sofia_pending else None,
    }


SCRIPT_PROMPT = """Sei l'autore di "Il Bar dello Spogliatoio", un mini-podcast calcistico di 60-80 secondi tra:
- Sofia (analista IA brillante, entusiasta, diretta)
- Marco (scommettitore sharp un po' cinico ma simpatico)

Dati reali di oggi:
Ultime schedine chiuse degli agenti:
{settled}

Partite di punta:
{matches}

Ultima giocata di Sofia:
{sofia_txt}

Scrivi un dialogo naturale in italiano di 8-10 battute brevi (max 25 parole ciascuna).
Ricorda con tono leggero che si gioca solo con euro virtuali per divertimento.
Rispondi SOLO con JSON valido:
{{
  "title": "titolo breve accattivante",
  "subtitle": "sottotitolo di 1 riga",
  "turns": [
    {{"speaker": "Sofia", "style": "warm and enthusiastic", "text": "..."}},
    {{"speaker": "Marco", "style": "dry and witty", "text": "..."}}
  ]
}}"""


def update(db, cfg=None):
    """Aggiorna episodio del Bar dello Spogliatoio (ogni 10h) e nota vocale di Sofia se c'e' una nuova schedina."""
    key = os.environ.get("GEMINI_API_KEY") or (cfg or {}).get("gemini_api_key", "")
    if not key:
        return db.get_meta("podcast_meta") or {}

    meta = dict(db.get_meta("podcast_meta") or {})
    force = os.environ.get("PODCAST_FORCE", "").lower() == "true"
    last_ep = float(db.get_meta("podcast_last", 0) or 0)
    ctx_ep = _build_episode_context(db)

    # 1. Episodio multi-voce Sofia & Marco
    if (time.time() - last_ep >= PODCAST_EVERY or force) and ctx_ep["matches"] != "Palinsesto in aggiornamento.":
        prompt = SCRIPT_PROMPT.format(
            settled=ctx_ep["settled"],
            matches=ctx_ep["matches"],
            sofia_txt=ctx_ep["sofia_txt"],
        )
        script, used_model = gemini_json(prompt, db, cfg, search=False, label="podcast", budget_s=120, role="podcast")
        turns = [
            t for t in ((script or {}).get("turns") or [])
            if t.get("speaker") in ("Sofia", "Marco") and str(t.get("text") or "").strip()
        ][:10]
        if len(turns) >= 4:
            audio_bytes, ext, mime = synthesize_audio(
                key,
                turns,
                speakers=[{"speaker": "Sofia", "voice": "Kore"}, {"speaker": "Marco", "voice": "Puck"}],
            )
            if audio_bytes:
                asset_key = f"bar_latest.{ext}"
                for old_ext in ("mp3", "wav"):
                    if old_ext != ext:
                        db.x("DELETE FROM assets WHERE key=?", (f"bar_latest.{old_ext}",))
                if _save_asset(db, asset_key, mime, audio_bytes):
                    meta.update({
                        "title": str(script.get("title") or "Il Bar dello Spogliatoio")[:120],
                        "subtitle": str(script.get("subtitle") or "Le dritte di Sofia e Marco sulle gare di oggi")[:200],
                        "created_at": datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ"),
                        "created_ts": time.time(),
                        "audio_url": f"data/audio/{asset_key}",
                        "script_model": used_model,
                        "turns": [{"speaker": t["speaker"], "text": str(t["text"])[:400]} for t in turns],
                    })
                    db.set_meta("podcast_last", time.time())
                    print(f"[podcast] generato episodio ({len(audio_bytes) // 1024} KB {ext})")
            else:
                print("[podcast] sintesi audio bar_latest non riuscita")
        else:
            print(f"[podcast] script bar_latest scartato: solo {len(turns)} battute valide")

    # 2. Nota vocale di Sofia sulla sua ultima schedina pending
    slip_id = ctx_ep.get("sofia_slip_id")
    if slip_id and meta.get("sofia_slip_id") != slip_id:
        voice_prompt = (
            "Sei Sofia di CombiBet. Scrivi un vocale breve in italiano (2-3 frasi, max 50 parole, tono brillante e chiaro) "
            f"per presentare la tua schedina virtuale:\n{ctx_ep['sofia_txt']}\n"
            'Rispondi SOLO con JSON: {"text": "..."}'
        )
        v_data, _ = gemini_json(voice_prompt, db, cfg, search=False, label="sofia_voice", budget_s=90, role="podcast")
        v_text = str((v_data or {}).get("text") or "").strip()
        if v_text:
            audio_bytes, ext, mime = synthesize_audio(
                key,
                [{"style": "enthusiastic and confident Italian", "text": v_text}],
                speakers=None,
            )
            if audio_bytes:
                s_key = f"sofia_latest.{ext}"
                for old_ext in ("mp3", "wav"):
                    if old_ext != ext:
                        db.x("DELETE FROM assets WHERE key=?", (f"sofia_latest.{old_ext}",))
                if _save_asset(db, s_key, mime, audio_bytes):
                    meta["sofia_slip_id"] = slip_id
                    meta["sofia_audio_url"] = f"data/audio/{s_key}"
                    meta["sofia_text"] = v_text[:400]
                    print(f"[podcast] generato vocale Sofia per schedina #{slip_id}")

    db.set_meta("podcast_meta", meta)
    return meta
