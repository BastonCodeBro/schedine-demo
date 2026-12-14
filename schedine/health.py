"""Controllo automatico di salute del sistema, degli agenti IA e dei provider API."""
import time
from datetime import datetime, timezone


def compute_health(
    db,
    *,
    errors=None,
    duration_s=0.0,
    filter_rejects=0,
    has_gemini=True,
    open_events=0,
    llm_all_blocked=False,
    unsettled_6h=None,
):
    """Calcola lo stato di salute complessivo ('ok', 'warn', 'crit') e gli avvisi attivi."""
    now = time.time()
    alerts = []
    raw_streaks = db.get_meta("health_streaks")
    streaks = dict(raw_streaks) if isinstance(raw_streaks, dict) else {}

    # 1. Freschezza analisi intel
    intel_age_h = None
    try:
        has_tbl = bool(db.one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='intel'"))
        if has_tbl:
            row = db.one("SELECT MAX(at) AS m FROM intel")
            if row and row.get("m") is not None:
                intel_age_h = round(max(0.0, (now - float(row["m"])) / 3600.0), 1)
    except Exception:
        intel_age_h = None
    if has_gemini and (open_events or 0) > 0:
        if intel_age_h is None or intel_age_h > 12.0:
            alerts.append({
                "level": "crit",
                "code": "intel_stale",
                "title": "Analisi partite (intel) ferma",
                "detail": "Nessuna analisi recente nelle ultime 12 ore" if intel_age_h is None else f"Ultima analisi {intel_age_h:.1f}h fa",
            })
        elif intel_age_h > 6.0:
            alerts.append({
                "level": "warn",
                "code": "intel_lag",
                "title": "Analisi partite in ritardo",
                "detail": f"Ultima analisi {intel_age_h:.1f}h fa",
            })

    # 2. Stato API-Football
    af_cache = db.get_meta("af_cache")
    af_cache = af_cache if isinstance(af_cache, dict) else {}
    af_suspended = bool(af_cache.get("suspended"))
    af_rem_raw = db.get_meta("af_remaining")
    af_remaining = af_rem_raw.get("remaining") if isinstance(af_rem_raw, dict) else af_rem_raw
    if af_suspended:
        alerts.append({
            "level": "crit",
            "code": "apifootball_suspended",
            "title": "API-Football sospeso",
            "detail": str(af_cache.get("suspend_reason") or "Errore chiave o account sospeso"),
        })
    elif af_remaining is not None:
        try:
            rem_f = float(af_remaining)
            if rem_f <= 10:
                alerts.append({
                    "level": "warn",
                    "code": "apifootball_low",
                    "title": "Quota API-Football quasi esaurita",
                    "detail": f"Rimaste {int(rem_f)} richieste oggi",
                })
        except (TypeError, ValueError):
            pass

    # 3. Modelli LLM in pausa / errori ripetuti
    raw_blocked = db.get_meta("ai_blocked")
    ai_blocked = {str(m): float(t) for m, t in raw_blocked.items() if float(t or 0) > now} if isinstance(raw_blocked, dict) else {}
    raw_strikes = db.get_meta("ai_err_strikes")
    err_strikes = {str(k): int(v) for k, v in raw_strikes.items() if int(v or 0) >= 3} if isinstance(raw_strikes, dict) else {}
    if err_strikes:
        top_bad = ", ".join(f"{k} ({v}x)" for k, v in sorted(err_strikes.items(), key=lambda kv: -kv[1])[:3])
        alerts.append({
            "level": "warn",
            "code": "llm_err_strikes",
            "title": "Modello IA in errore ripetuto",
            "detail": top_bad,
        })
    blocked_gemini = [m for m in ai_blocked if m.startswith("gemini-")]
    if len(blocked_gemini) >= 5:
        alerts.append({
            "level": "warn",
            "code": "gemini_exhausted",
            "title": "Quasi tutti i modelli Gemini in pausa",
            "detail": f"{len(blocked_gemini)} modelli Gemini bloccati fino al reset quota",
        })

    # 4. Scarti dal filtro contenuti (es. rifiuti sicurezza LLM)
    frej = int(filter_rejects or 0)
    if frej >= 3:
        alerts.append({
            "level": "warn",
            "code": "content_filter",
            "title": "Scarti ripetuti dal filtro contenuti",
            "detail": f"{frej} testi bloccati in questo giro",
        })

    # 5. Errori e durata del giro
    err_list = [str(e) for e in (errors or []) if e]
    dur = round(float(duration_s or 0.0), 1)
    if err_list:
        alerts.append({
            "level": "crit",
            "code": "run_errors",
            "title": "Errori nel giro cloud",
            "detail": "; ".join(err_list)[:260],
        })
    elif dur > 900.0:
        alerts.append({
            "level": "warn",
            "code": "run_slow",
            "title": "Giro lento (>15 min)",
            "detail": f"Durata complessiva {dur:.0f}s",
        })

    # 6. Monitoraggio fallimenti silenziosi (streak su giri consecutivi)
    if (open_events or 0) == 0:
        streaks["espn_zero"] = int(streaks.get("espn_zero") or 0) + 1
    else:
        streaks["espn_zero"] = 0
    if streaks["espn_zero"] >= 2:
        alerts.append({
            "level": "crit",
            "code": "espn_zero_events",
            "title": "Nessuna partita aperta da ESPN",
            "detail": f"0 partite aperte per {streaks['espn_zero']} giri consecutivi",
        })

    if unsettled_6h is None:
        unsettled_6h = 0
        try:
            has_legs = bool(db.one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='legs'"))
            has_evs = bool(db.one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='events'"))
            if has_legs and has_evs:
                cut6 = datetime.fromtimestamp(now - 6 * 3600, timezone.utc).strftime("%Y-%m-%dT%H:%M")
                row_u = db.one(
                    """SELECT COUNT(DISTINCT l.event_id) AS n
                       FROM legs l JOIN events e ON e.id=l.event_id
                       WHERE l.status='pending' AND substr(e.kickoff, 1, 16) < ?""",
                    (cut6,),
                )
                unsettled_6h = int((row_u or {}).get("n") or 0)
        except Exception:
            unsettled_6h = 0
    else:
        unsettled_6h = int(unsettled_6h or 0)

    if unsettled_6h >= 3:
        streaks["unsettled_backlog"] = int(streaks.get("unsettled_backlog") or 0) + 1
    else:
        streaks["unsettled_backlog"] = 0
    if streaks["unsettled_backlog"] >= 2:
        alerts.append({
            "level": "crit",
            "code": "unsettled_backlog",
            "title": "Refertazione schedine bloccata",
            "detail": f"{unsettled_6h} partite con giocate aperte da oltre 6 ore ({streaks['unsettled_backlog']} giri)",
        })

    blocked_ext = [m for m in ai_blocked if not m.startswith("gemini-")]
    if llm_all_blocked or (len(blocked_gemini) >= 6 and len(blocked_ext) >= 2):
        alerts.append({
            "level": "crit",
            "code": "all_llm_cooldown",
            "title": "Tutti i modelli LLM in cooldown",
            "detail": f"{len(blocked_gemini)} Gemini e {len(blocked_ext)} fallback esterni bloccati",
        })

    try:
        db.set_meta("health_streaks", streaks)
    except Exception:
        pass

    status = "crit" if any(a["level"] == "crit" for a in alerts) else ("warn" if alerts else "ok")
    return {
        "status": status,
        "checked_at": datetime.fromtimestamp(now, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "alerts": alerts,
        "metrics": {
            "intel_age_h": intel_age_h,
            "af_remaining": af_remaining,
            "af_suspended": af_suspended,
            "blocked_models": len(ai_blocked),
            "err_strikes": err_strikes,
            "filter_rejects": frej,
            "duration_s": dur,
            "open_events": int(open_events or 0),
            "unsettled_6h": unsettled_6h,
            "streaks": streaks,
        },
    }
