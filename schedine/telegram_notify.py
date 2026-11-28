"""Notifiche automatiche su canale Telegram (100% gratuito, zero dipendenze).

Variabili d'ambiente opzionali:
  TELEGRAM_BOT_TOKEN  - token BotFather
  TELEGRAM_CHAT_ID    - @canale o ID numerico della chat
Se mancanti, e' un no-op silenzioso.
"""
import html
import json
import os
import urllib.request
from .posts import pick_text

PUBLIC_URL = "https://bastoncodebro.github.io/schedine-demo/"


def _tg_post_json(token, method, body):
    req = urllib.request.Request(
        f"https://api.telegram.org/bot{token}/{method}",
        data=json.dumps(body).encode("utf-8"),
        method="POST",
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read().decode("utf-8"))


def _tg_send_audio(token, chat_id, filename, mime, data_bytes, caption, title):
    boundary = "----CombiBetBoundary7f9a2c"
    parts = []
    for k, v in (("chat_id", chat_id), ("caption", caption), ("parse_mode", "HTML"), ("title", title), ("performer", "CombiBet · Sofia & Marco")):
        parts.append(
            f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode("utf-8")
        )
    parts.append(
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"audio\"; filename=\"{filename}\"\r\n"
        f"Content-Type: {mime}\r\n\r\n".encode("utf-8") + data_bytes + b"\r\n"
    )
    parts.append(f"--{boundary}--\r\n".encode("utf-8"))
    body = b"".join(parts)
    req = urllib.request.Request(
        f"https://api.telegram.org/bot{token}/sendAudio",
        data=body,
        method="POST",
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    with urllib.request.urlopen(req, timeout=45) as r:
        return json.loads(r.read().decode("utf-8"))


def notify(db):
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not token or not chat_id:
        return

    # 1. Nuove schedine degli agenti
    last_slip = db.get_meta("tg_last_slip_id")
    if last_slip is None:
        top = db.one("SELECT COALESCE(MAX(id), 0) AS m FROM slips")
        last_slip = int(top["m"] or 0) if top else 0
        db.set_meta("tg_last_slip_id", last_slip)

    new_slips = db.q(
        """SELECT s.id, s.bot_id, b.name AS bot_name, s.stake, s.total_odds, s.note
           FROM slips s JOIN bots b ON b.id=s.bot_id
           WHERE s.id > ? AND s.status='pending'
           ORDER BY s.id ASC LIMIT 4""",
        (last_slip,),
    )
    max_seen = last_slip
    for s in new_slips:
        max_seen = max(max_seen, s["id"])
        legs = db.q(
            """SELECT e.home, e.away, l.market, l.selection, l.odds
               FROM legs l JOIN events e ON e.id=l.event_id WHERE l.slip_id=?""",
            (s["id"],),
        )
        legs_lines = "\n".join(
            f"• <b>{html.escape(l['home'])} – {html.escape(l['away'])}</b>: {html.escape(pick_text(l['market'], l['selection']))} @ {l['odds']:.2f}"
            for l in legs[:5]
        )
        msg = (
            f"⚽ <b>Nuova schedina #{s['id']:04d} · {html.escape(s['bot_name'])}</b>\n"
            f"{legs_lines}\n\n"
            f"💶 Puntata: €{s['stake']:.2f} · Quota: <b>{s['total_odds']:.2f}</b>\n"
            f"🔗 <a href=\"{PUBLIC_URL}?bot={html.escape(s['bot_id'])}\">Vedi su CombiBet</a>"
        )
        try:
            _tg_post_json(token, "sendMessage", {"chat_id": chat_id, "text": msg, "parse_mode": "HTML", "disable_web_page_preview": True})
        except Exception as e:
            print(f"[telegram] sendMessage errore: {e}")
    if max_seen > last_slip:
        db.set_meta("tg_last_slip_id", max_seen)

    # 2. Schedine vinte
    last_won = db.get_meta("tg_last_won_id")
    if last_won is None:
        top_w = db.one("SELECT COALESCE(MAX(id), 0) AS m FROM slips WHERE status='won'")
        last_won = int(top_w["m"] or 0) if top_w else 0
        db.set_meta("tg_last_won_id", last_won)

    won_slips = db.q(
        """SELECT s.id, s.bot_id, b.name AS bot_name, s.stake, s.payout, s.total_odds
           FROM slips s JOIN bots b ON b.id=s.bot_id
           WHERE s.status='won' AND s.id > ? AND s.payout > s.stake
           ORDER BY s.id ASC LIMIT 4""",
        (last_won,),
    )
    max_won = last_won
    for s in won_slips:
        max_won = max(max_won, s["id"])
        profit = s["payout"] - s["stake"]
        msg = (
            f"✅ <b>CASSA! {html.escape(s['bot_name'])} vince la #{s['id']:04d}</b>\n"
            f"💰 Incasso: <b>€{s['payout']:.2f}</b> (+€{profit:.2f} netti, quota {s['total_odds']:.2f})\n"
            f"🔗 <a href=\"{PUBLIC_URL}?bot={html.escape(s['bot_id'])}\">Apri profilo</a>"
        )
        try:
            _tg_post_json(token, "sendMessage", {"chat_id": chat_id, "text": msg, "parse_mode": "HTML", "disable_web_page_preview": True})
        except Exception as e:
            print(f"[telegram] sendMessage won errore: {e}")
    if max_won > last_won:
        db.set_meta("tg_last_won_id", max_won)

    # 3. Nuovo episodio podcast
    pod = db.get_meta("podcast_meta") or {}
    created_ts = float(pod.get("created_ts") or 0)
    last_pod = float(db.get_meta("tg_last_podcast_ts", 0) or 0)
    if created_ts > last_pod and pod.get("audio_url"):
        fname = os.path.basename(pod["audio_url"])
        row = db.one("SELECT mime, data FROM assets WHERE key=?", (fname,))
        if row and row.get("data"):
            cap = f"🎙️ <b>{html.escape(pod.get('title', 'Il Bar dello Spogliatoio'))}</b>\n{html.escape(pod.get('subtitle', ''))}\n🔗 <a href=\"{PUBLIC_URL}\">Ascolta e gioca su CombiBet</a>"
            try:
                _tg_send_audio(token, chat_id, fname, row["mime"], bytes(row["data"]), cap, pod.get("title", "Il Bar dello Spogliatoio"))
                db.set_meta("tg_last_podcast_ts", created_ts)
            except Exception as e:
                print(f"[telegram] sendAudio errore: {e}")
