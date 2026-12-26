"""Notifiche automatiche su canale Telegram (100% gratuito, zero dipendenze).

Variabili d'ambiente opzionali:
  TELEGRAM_BOT_TOKEN  - token BotFather
  TELEGRAM_CHAT_ID    - @canale o ID numerico della chat
Se mancanti, e' un no-op silenzioso.
"""
import html
import json
import os
import re
import time
import urllib.request
from .posts import pick_text

PUBLIC_URL = "https://bastoncodebro.github.io/schedine-demo/"


def _mask(err):
    return re.sub(r"bot[^/\s]+", "bot***", str(err))


def _tg_post_json(token, method, body):
    req = urllib.request.Request(
        f"https://api.telegram.org/bot{token}/{method}",
        data=json.dumps(body).encode("utf-8"),
        method="POST",
        headers={"Content-Type": "application/json"},
    )
    with urllib.request.urlopen(req, timeout=20) as r:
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

    try:
        from . import usage
        hidden = usage.bots_hidden()
    except Exception:
        hidden = set()
    new_slips = [
        s for s in db.q(
            """SELECT s.id, s.bot_id, b.name AS bot_name, s.stake, s.total_odds, s.note
               FROM slips s JOIN bots b ON b.id=s.bot_id
               WHERE s.id > ? AND s.status='pending'
               ORDER BY s.id ASC LIMIT 12""",
            (last_slip,),
        )
        if s.get("bot_id") not in hidden
    ][:4]
    max_sent = last_slip
    for s in new_slips:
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
            res = _tg_post_json(token, "sendMessage", {"chat_id": chat_id, "text": msg, "parse_mode": "HTML", "disable_web_page_preview": True})
            if isinstance(res, dict) and res.get("ok"):
                max_sent = max(max_sent, s["id"])
            else:
                break  # ferma subito per non mandare doppioni al giro dopo
        except Exception as e:
            print(f"[telegram] sendMessage errore: {_mask(e)}")
            break
    if max_sent > last_slip:
        db.set_meta("tg_last_slip_id", max_sent)

    # 2. Schedine vinte (traccia gli ID gia' notificati cosi' quelle refertate fuori ordine non vanno mai perse)
    notified_won = db.get_meta("tg_notified_won_ids")
    if notified_won is None:
        old_last = db.get_meta("tg_last_won_id")
        if old_last is not None:
            seed_rows = db.q("SELECT id FROM slips WHERE status='won' AND id <= ? ORDER BY id DESC LIMIT 500", (int(old_last),))
        else:
            seed_rows = db.q("SELECT id FROM slips WHERE status='won' ORDER BY id DESC LIMIT 500")
        notified_won = [int(r["id"]) for r in reversed(seed_rows)]
        db.set_meta("tg_notified_won_ids", notified_won)
    notified_set = {int(x) for x in notified_won}
    # Esclude direttamente in SQL gli ID gia' notificati e i bot nascosti (nessun taglio prematuro a LIMIT 40!)
    if notified_set:
        ph = ",".join("?" * len(notified_set))
        won_sql = f"""SELECT s.id, s.bot_id, b.name AS bot_name, s.stake, s.payout, s.total_odds
                      FROM slips s JOIN bots b ON b.id=s.bot_id
                      WHERE s.status='won' AND s.payout > s.stake + 0.004
                        AND datetime(s.settled_at) >= datetime('now', '-7 days')
                        AND s.id NOT IN ({ph})
                      ORDER BY s.settled_at ASC, s.id ASC LIMIT 20"""
        won_args = tuple(notified_set)
    else:
        won_sql = """SELECT s.id, s.bot_id, b.name AS bot_name, s.stake, s.payout, s.total_odds
                     FROM slips s JOIN bots b ON b.id=s.bot_id
                     WHERE s.status='won' AND s.payout > s.stake + 0.004
                       AND datetime(s.settled_at) >= datetime('now', '-7 days')
                     ORDER BY s.settled_at ASC, s.id ASC LIMIT 20"""
        won_args = ()
    won_slips = [s for s in db.q(won_sql, won_args) if s.get("bot_id") not in hidden][:4]
    sent_won = False
    for s in won_slips:
        profit = s["payout"] - s["stake"]
        msg = (
            f"✅ <b>CASSA! {html.escape(s['bot_name'])} vince la #{s['id']:04d}</b>\n"
            f"💰 Incasso: <b>€{s['payout']:.2f}</b> (+€{profit:.2f} netti, quota {s['total_odds']:.2f})\n"
            f"🔗 <a href=\"{PUBLIC_URL}?bot={html.escape(s['bot_id'])}\">Apri profilo</a>"
        )
        try:
            res = _tg_post_json(token, "sendMessage", {"chat_id": chat_id, "text": msg, "parse_mode": "HTML", "disable_web_page_preview": True})
            if isinstance(res, dict) and res.get("ok"):
                notified_won.append(int(s["id"]))
                notified_set.add(int(s["id"]))
                sent_won = True
        except Exception as e:
            print(f"[telegram] sendMessage won errore: {_mask(e)}")
    if sent_won:
        db.set_meta("tg_notified_won_ids", notified_won[-500:])


def notify_health(db, health_data):
    """Avvisa su Telegram solo in caso di alert critici ('crit'), con cooldown di 6 ore per codice."""
    token = os.environ.get("TELEGRAM_BOT_TOKEN", "").strip()
    chat_id = os.environ.get("TELEGRAM_CHAT_ID", "").strip()
    if not token or not chat_id or not isinstance(health_data, dict):
        return
    crits = [a for a in (health_data.get("alerts") or []) if isinstance(a, dict) and a.get("level") == "crit"]
    if not crits:
        return
    now = time.time()
    sent_map = db.get_meta("tg_health_sent")
    sent_map = dict(sent_map) if isinstance(sent_map, dict) else {}
    due = [a for a in crits if now - float(sent_map.get(str(a.get("code") or ""), 0)) >= 6 * 3600]
    if not due:
        return
    lines = "\n".join(
        f"• <b>{html.escape(str(a.get('title') or a.get('code')))}</b>: {html.escape(str(a.get('detail') or '')[:160])}"
        for a in due[:5]
    )
    msg = f"🚨 <b>CombiBet Health Check ({html.escape(str(health_data.get('status') or 'crit'))})</b>\n{lines}"
    try:
        res = _tg_post_json(token, "sendMessage", {"chat_id": chat_id, "text": msg, "parse_mode": "HTML", "disable_web_page_preview": True})
        if isinstance(res, dict) and res.get("ok"):
            for a in due:
                sent_map[str(a.get("code") or "")] = now
            db.set_meta("tg_health_sent", sent_map)
    except Exception as e:
        print(f"[telegram] notify_health errore: {_mask(e)}")

