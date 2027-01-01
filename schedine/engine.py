"""Motore: pubblica le partite, fa giocare i bot, referta le schedine."""
import json
import math
import os
import random
import sqlite3
import threading
import time
import traceback
from datetime import datetime, timezone

from . import systems
from .db import DB
from .markets import settle_leg
from .strategies import ALL_BOTS, build_candidates
from .silenzio import ignored


class Engine:
    def __init__(self, cfg):
        self.cfg = cfg
        self.db = DB(cfg["db_path"])
        self.tick_seconds = float(cfg.get("tick_seconds", 3))
        self.running = cfg.get("mode", "sim") == "sim"
        self.lock = threading.RLock()
        self.wake = threading.Event()
        self.ticks = 0
        self.last_error = None
        self._setup()

    def _setup(self):
        mode = self.cfg.get("mode", "sim")
        if mode == "real":
            from .providers.espn import EspnProvider
            self.provider = EspnProvider(self.db, self.cfg)
            self.running = True
            self.tick_seconds = float(self.cfg.get("real_tick_seconds", 1800))
        else:
            from .providers.sim import SimProvider
            self.provider = SimProvider(self.db, self.cfg.get("seed"))
        self.rng = random.Random()
        start = float(self.cfg.get("start_bankroll", 1000))
        # portafogli non piu' usati: rimossi con le loro schedine
        ids = [b.id for b in ALL_BOTS]
        marks = ",".join("?" * len(ids))
        old = [r["id"] for r in self.db.q(f"SELECT id FROM bots WHERE id NOT IN ({marks})", ids)]
        for oid in old:
            self.db.x("DELETE FROM slip_posts WHERE slip_id IN (SELECT id FROM slips WHERE bot_id=?)", (oid,))
            self.db.x("DELETE FROM legs WHERE slip_id IN (SELECT id FROM slips WHERE bot_id=?)", (oid,))
            self.db.x("DELETE FROM slips WHERE bot_id=?", (oid,))
            self.db.x("DELETE FROM history WHERE bot_id=?", (oid,))
            try:
                self.db.x("DELETE FROM agent_memory WHERE bot_id=?", (oid,))
            except sqlite3.OperationalError:
                pass
            self.db.x("DELETE FROM bots WHERE id=?", (oid,))
        for b in ALL_BOTS:
            if not self.db.one("SELECT 1 FROM bots WHERE id=?", (b.id,)):
                self.db.x("INSERT INTO bots(id, name, description, bankroll, start_bankroll, nick) "
                          "VALUES(?,?,?,?,?,?)", (b.id, b.name, b.description, start, start, b.nick))
                self.db.x("INSERT INTO history VALUES(?,?,?)", (b.id, self._now(), start))
            else:
                self.db.x("UPDATE bots SET name=?, description=?, nick=? WHERE id=?",
                          (b.name, b.description, b.nick, b.id))

    def _now(self):
        return self.provider.now().strftime("%Y-%m-%dT%H:%M:%S")

    def _note_error(self, who, exc):
        """L'errore di un agente o di un modulo non ferma il giro, ma deve arrivare agli avvisi (health.py)."""
        from . import health
        health.note_agent_error(self.db, who, exc)

    # --- un passo del ciclo --------------------------------------------------
    def tick(self, deadline=None):
        with self.lock:
            changed = False
            if self.provider.prepare():
                open_evs = self.db.open_events()
                self._update_closing_lines(open_evs)
                changed |= self._place_bets(open_evs, deadline=deadline)
            self.provider.resolve()
            corrected = self._resettle(getattr(self.provider, "corrected", None))
            self._sync_decision_scores()
            settled = self._settle() or corrected
            changed |= settled
            if settled and self.provider.name == "real":
                try:
                    from . import agent_memory
                    agent_memory.sync_factual_memory(self.db)
                except Exception as e:
                    print(f"[memoria] sync post-settle saltato: {type(e).__name__}: {e}")
            self.db.prune_events()
            if changed:
                self._snapshot()
            self.ticks += 1

    def _place_bets(self, open_evs=None, deadline=None):
        from .strategies.base import record_market_use
        all_open = open_evs if open_evs is not None else self.db.open_events()
        events = self.provider.bettable(all_open)
        if not events:
            return False
        cands = build_candidates(events)
        now = self._now()
        placed = False
        shared = self._shared_context(events, cands, open_evs=all_open, deadline=deadline)
        if self.provider.name == "real":
            updated_ids = self._refine_estimated_odds(all_open, shared)
            if updated_ids:
                ev_map = {e["id"]: e for e in all_open}
                changed_bettable = False
                for ev in events:
                    if ev["id"] in updated_ids and ev["id"] in ev_map:
                        ev["odds"] = ev_map[ev["id"]]["odds"]
                        ev["extra"] = ev_map[ev["id"]]["extra"]
                        changed_bettable = True
                if changed_bettable:
                    cands = build_candidates(events)
                    by_event = {}
                    for c in cands:
                        by_event.setdefault(c.event["id"], []).append(c)
                    shared["by_event"] = by_event
                    shared["_real_odds"] = {}
        try:
            from . import usage
            paused = usage.bots_paused()
        except Exception:
            paused = set()
        for bot in ALL_BOTS:
            if bot.id in paused:
                continue  # messo in pausa dalla dashboard admin
            row = self.db.one("SELECT bankroll FROM bots WHERE id=?", (bot.id,))
            bankroll = row["bankroll"]
            if bankroll < 1:
                continue  # bot al verde
            used = {r["event_id"] for r in self.db.q(
                """SELECT DISTINCT l.event_id FROM legs l JOIN slips s ON s.id=l.slip_id
                   WHERE s.bot_id=? AND l.status='pending'""", (bot.id,))}
            today = self.db.one("SELECT COUNT(*) AS n FROM slips WHERE bot_id=? AND substr(created_at,1,10)=?",
                                (bot.id, now[:10]))["n"]
            left = bot.daily_max - today
            if bot.id in ("ia", "decision") and os.environ.get("AI_FORCE", "").lower() == "true":
                left = max(left, 2)  # avvio manuale "forza IA": ignora il limite giornaliero
            if left <= 0:
                continue
            ctx = dict(shared, left=left)
            bot_sports = set(getattr(bot, "sports", ("soccer",)))
            bot_cands = [
                c for c in cands
                if (c.event.get("sport") or (c.event.get("extra") or {}).get("sport") or "soccer") in bot_sports
            ]
            if not bot_cands:
                continue
            try:
                slips = bot.make_slips(bot_cands, bankroll, self.rng, used, ctx)[:left]
            except Exception as e:  # un portafoglio con problemi non blocca gli altri
                print(f"[{bot.id}] errore: {type(e).__name__}: {e}")
                self._note_error(bot.name, e)
                continue
            for item in slips:
                if len(item) == 4:
                    stake, legs, note, sys_spec = item
                else:
                    stake, legs, note = item
                    sys_spec = None
                stake = round(min(stake, bankroll), 2)
                if stake < 1 or not legs:
                    continue
                # Guardia contro event_id duplicati nella stessa schedina o gia' usati dal bot
                dedup_legs, seen_in_slip = [], set()
                for c in legs:
                    eid = c.event["id"]
                    if eid in seen_in_slip or eid in used:
                        continue
                    seen_in_slip.add(eid)
                    dedup_legs.append(c)
                if not dedup_legs or (len(legs) >= 2 and len(dedup_legs) < 2):
                    continue
                legs = dedup_legs
                if sys_spec:
                    sys_spec = systems.respec_for_stake(sys_spec, [c.odds for c in legs], stake)
                    total = sys_spec["effective_odds"]
                    sys_json = json.dumps(sys_spec, ensure_ascii=False, separators=(",", ":"))
                else:
                    total = round(math.prod(c.odds for c in legs), 2)
                    sys_json = None
                with self.db.lock:
                    cur = self.db.conn.execute(
                        "INSERT INTO slips(bot_id, created_at, stake, total_odds, status, payout, note, system_json) "
                        "VALUES(?,?,?,?, 'pending', 0, ?, ?)", (bot.id, now, stake, total, note or None, sys_json))
                    sid = cur.lastrowid
                    self.db.conn.executemany(
                        "INSERT INTO legs(slip_id, event_id, market, selection, odds, bookmaker, prob, status) "
                        "VALUES(?,?,?,?,?,?,?, 'pending')",
                        [(sid, c.event["id"], c.market, c.sel, c.odds, c.book, round(c.prob, 4)) for c in legs])
                    self.db.conn.execute("UPDATE bots SET bankroll=bankroll-? WHERE id=?", (stake, bot.id))
                    self.db.conn.commit()
                bankroll -= stake
                placed = True
                record_market_use(shared, bot.id, legs)
                for c in legs:
                    used.add(c.event["id"])
        return placed

    def _update_closing_lines(self, open_evs=None):
        """Aggiorna quote di chiusura su events.closing_odds_json, sulle giocate aperte dei bot (CLV)
        e, se configurato, invia le closing lines a Supabase per il CLV degli utenti."""
        if self.provider.name != "real":
            return
        from .markets import EST_BOOK
        all_open = open_evs if open_evs is not None else self.db.open_events()
        if not all_open:
            return
        rows = self.db.q(
            """SELECT l.id, l.event_id, l.market, l.selection, l.bookmaker FROM legs l
               JOIN events e ON e.id=l.event_id
               WHERE l.status='pending' AND e.status='open'""")
        wanted = {r["event_id"] for r in rows}
        now = self.provider.now()
        if now.tzinfo is None:
            now = now.replace(tzinfo=timezone.utc)
        events = []
        closing_evs = []
        for ev in all_open:
            try:
                k = datetime.strptime(ev["kickoff"][:16], "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)
            except Exception as _ign:
                ignored("engine._update_closing_lines", _ign)
                continue
            mins = (k - now).total_seconds() / 60.0
            if ev["id"] in wanted and mins >= -10.0:
                events.append(ev)
            if -10.0 <= mins <= 90.0:
                closing_evs.append(ev)
        # Unione degli eventi su cui calcolare i candidati
        calc_map = {ev["id"]: ev for ev in events}
        for ev in closing_evs:
            calc_map[ev["id"]] = ev
        if not calc_map:
            return
        cands = build_candidates(list(calc_map.values()))
        lookup = {(c.event["id"], c.market, c.sel): c for c in cands}

        # 1. Aggiorna close_odds / close_prob sulle leg aperte dei bot
        updates = []
        for r in rows:
            if r.get("bookmaker") == EST_BOOK:
                continue  # le quote stimate incorporano 7-10% di aggio fisso: non inquinano il CLV reale
            c = lookup.get((r["event_id"], r["market"], r["selection"]))
            if c and c.real and c.book != EST_BOOK:
                updates.append((round(c.odds, 2), round(c.sharp or c.prob, 4), r["id"]))
        if updates:
            with self.db.lock:
                self.db.conn.executemany("UPDATE legs SET close_odds=?, close_prob=? WHERE id=?", updates)
                self.db.conn.commit()

        # 2. Salva closing_odds_json sugli eventi entro 90 min (o con leg aperte) con quote reali
        closing_ids = {ev["id"] for ev in closing_evs}
        closing_by_ev = {}
        sb_rows = []
        for c in cands:
            if not (c.real and c.book != EST_BOOK):
                continue
            eid = c.event["id"]
            if eid not in closing_ids and eid not in wanted:
                continue
            o_val = round(float(c.odds), 2)
            p_val = round(float(c.sharp or c.prob), 4)
            closing_by_ev.setdefault(eid, {}).setdefault(c.market, {})[c.sel] = {"o": o_val, "p": p_val}
            if eid in closing_ids:
                sb_rows.append({"event_id": eid, "market": c.market, "selection": c.sel, "close_odds": o_val, "close_prob": p_val})
        if closing_by_ev:
            ev_updates = [
                (json.dumps(val, ensure_ascii=False, separators=(",", ":")), eid)
                for eid, val in closing_by_ev.items()
            ]
            with self.db.lock:
                self.db.conn.executemany("UPDATE events SET closing_odds_json=? WHERE id=?", ev_updates)
                self.db.conn.commit()

        # 3. Sync opzionale delle closing lines verso Supabase per il CLV degli utenti (a chunk di 500)
        secret = (os.environ.get("CLOUD_SECRET") or "").strip()
        if secret and sb_rows:
            try:
                import urllib.request
                from .supabase_cfg import SB_KEY, SB_URL
                sb_url = (os.environ.get("SUPABASE_URL") or SB_URL or "").rstrip("/")
                sb_key = (os.environ.get("SUPABASE_ANON_KEY") or SB_KEY or "").strip()
                if sb_url and sb_key:
                    for i in range(0, len(sb_rows), 500):
                        chunk = sb_rows[i:i + 500]
                        payload = json.dumps({"p_secret": secret, "p_rows": chunk}).encode("utf-8")
                        req = urllib.request.Request(
                            f"{sb_url}/rest/v1/rpc/update_user_closing_lines",
                            data=payload,
                            method="POST",
                            headers={
                                "Content-Type": "application/json",
                                "apikey": sb_key,
                                "Authorization": f"Bearer {sb_key}",
                            },
                        )
                        with urllib.request.urlopen(req, timeout=10) as resp:
                            resp.read(256)
            except Exception as ex:
                print(f"[clv] sync Supabase saltato: {type(ex).__name__}: {ex}")

    def _shared_context(self, events, cands=None, open_evs=None, deadline=None):
        """Informazioni comuni a tutti i portafogli: modello statistico, dossier completo, notizie, apprendimento."""
        from . import learning

        class _LazyProfiles(dict):
            def __init__(self, db_ref):
                super().__init__()
                self._db = db_ref

            def get(self, bot_id, default=None):
                if bot_id not in self:
                    self[bot_id] = learning.BotProfile(self._db, bot_id)
                return self[bot_id]

        has_gem = bool(os.environ.get("GEMINI_API_KEY") or (self.cfg or {}).get("gemini_api_key"))
        ctx = {"db": self.db, "cfg": self.cfg, "ratings": None, "intel": {}, "dossiers": {},
               "decisions": {}, "has_gemini": has_gem, "oa_age_h": 0.0, "news_cache": {},
               "_real_odds": {}, "_view_cache": {}, "deadline": deadline,
               "intel_cal": learning.intel_calibration(self.db),
               "decision_cal": learning.decision_calibration(self.db),
               "profiles": _LazyProfiles(self.db)}
        by_event = {}
        for c in cands or ():
            by_event.setdefault(c.event["id"], []).append(c)
        ctx["by_event"] = by_event  # tutti i mercati di ogni partita (per scegliere quello giusto)
        if self.provider.name != "real":
            return ctx
        cache = self.db.get_meta("oa_cache") or {}
        ctx["oa_age_h"] = (time.time() - cache["t"]) / 3600 if cache.get("t") else 99.0
        try:
            cached_r = getattr(self.provider, "_ratings", None)
            if cached_r is not None:
                ctx["ratings"] = cached_r
            else:
                from .model import Ratings
                ctx["ratings"] = Ratings(self.db)
            print(f"[modello] campionati con abbastanza dati: {len(ctx['ratings'].leagues)}")
        except Exception as e:
            print(f"[modello] non disponibile: {type(e).__name__}: {e}")
            self._note_error("Modello statistico", e)
        open_evs = open_evs if open_evs is not None else self.db.open_events()
        af_data = {}
        fd_data = {}
        clubelo_data = {}
        if self.provider.name != "sim":
            try:
                from .providers import footballdata
                fd_data = footballdata.fetch_daily(self.db, open_evs)
            except Exception as e:
                print(f"[football-data] non disponibile: {type(e).__name__}: {e}")
            try:
                from .providers import clubelo
                clubelo_data = clubelo.fetch_daily(self.db, open_evs)
            except Exception as e:
                print(f"[clubelo] non disponibile: {type(e).__name__}: {e}")
        weather_map = {}
        try:
            from . import weather
            weather_map = weather.batch_weather(self.db, open_evs)
        except Exception as e:
            print(f"[weather] non disponibile: {type(e).__name__}: {e}")
        hist_idx = None
        try:
            from . import dossier
            hist_idx = dossier.TeamHistoryIndex(self.db)
            ctx["dossiers"] = dossier.build_dossiers(
                self.db, open_evs, ratings=ctx["ratings"], cfg=self.cfg,
                af_data=af_data, weather_map=weather_map, history_index=hist_idx,
                fd_data=fd_data, clubelo_data=clubelo_data,
            )
            print(f"[dossier] partite profilate: {len(ctx['dossiers'])}")
        except Exception as e:
            traceback.print_exc()
            print(f"[dossier] non disponibile: {type(e).__name__}: {e}")
            self._note_error("Dossier partite", e)
        similar_map = {}
        priority_ids = set()
        if cands:
            from .markets import market_probabilities
            mcache = {}
            for c in cands:
                eid = c.event["id"]
                if eid in priority_ids:
                    continue
                if c.sharp:
                    priority_ids.add(eid)
                    continue
                mp_ref = c.sharp or c.prob
                if c.real and c.market in ("1X2", "DNB") and 0.55 <= mp_ref <= 0.85:
                    priority_ids.add(eid)
                    continue
                if ctx["ratings"] and c.real and 1.4 <= c.odds <= 6:
                    if eid not in mcache:
                        lam = ctx["ratings"].predict(c.event)
                        mcache[eid] = market_probabilities(*lam) if lam else None
                    mp = mcache[eid] and mcache[eid].get(c.market, {}).get(c.sel)
                    if mp is not None and abs(mp - mp_ref) >= 0.035:
                        priority_ids.add(eid)
        try:
            from . import intel
            res = intel.update(self.db, open_evs, self.cfg, priority_ids=priority_ids, dossiers=ctx["dossiers"], af_data=af_data, deadline=deadline)
            ctx["intel"], summaries, af_data_upd = res
            if summaries or af_data_upd:
                from . import dossier
                dirty_ids = set(summaries or ()) | set(af_data_upd or ())
                dirty_evs = [ev for ev in open_evs if ev["id"] in dirty_ids]
                if dirty_evs:
                    upd_dos = dossier.build_dossiers(
                        self.db, dirty_evs, ratings=ctx["ratings"], cfg=self.cfg,
                        summaries=summaries, af_data=af_data_upd or af_data,
                        weather_map=weather_map, similar_map=similar_map, history_index=hist_idx,
                        fd_data=fd_data, clubelo_data=clubelo_data,
                    )
                    ctx["dossiers"].update(upd_dos)
        except Exception as e:
            traceback.print_exc()
            print(f"[intel] non disponibile: {type(e).__name__}: {e}")
            self._note_error("Notizie", e)
        # k-NN numerico locale sui dossier completi (dopo intel/summaries così rank_home/away sono popolati)
        try:
            from . import embeddings
            similar_map = embeddings.update_and_match(self.db, open_evs, ctx["dossiers"], cfg=self.cfg)
            if similar_map:
                sim_rows = []
                now_ts_sim = time.time()
                for eid, sim in similar_map.items():
                    if eid in ctx["dossiers"]:
                        ctx["dossiers"][eid]["similar_matches"] = sim
                        sim_rows.append((eid, now_ts_sim, json.dumps(ctx["dossiers"][eid], ensure_ascii=False, separators=(",", ":"))))
                if sim_rows:
                    with self.db.lock:
                        self.db.conn.executemany("INSERT OR REPLACE INTO dossiers VALUES(?,?,?)", sim_rows)
                        self.db.conn.commit()
        except Exception as e:
            print(f"[embeddings] non disponibile: {type(e).__name__}: {e}")
        try:
            from . import decision_agent
            raw = decision_agent.update(
                self.db, open_evs, self.cfg,
                priority_ids=priority_ids, dossiers=ctx["dossiers"], intel_map=ctx["intel"],
                deadline=deadline,
            )
            try:
                from . import esperto
                raw = esperto.update(
                    self.db, open_evs, self.cfg, raw, priority_ids=priority_ids,
                    dossiers=ctx["dossiers"], intel_map=ctx["intel"], deadline=deadline,
                )
            except Exception as e:
                print(f"[esperto] non disponibile: {type(e).__name__}: {e}")
                self._note_error("L'Esperto", e)
            # probabilita' corrette con la calibrazione imparata dai risultati (in tabella restano quelle grezze)
            ctx["decisions"] = decision_agent.calibrate_all(raw, ctx["decision_cal"])
        except Exception as e:
            traceback.print_exc()
            print(f"[decision] non disponibile: {type(e).__name__}: {e}")
            self._note_error("Valutazioni di Davide", e)
        return ctx

    def _refine_estimated_odds(self, open_evs, shared):
        """Raffina le quote stimate sugli eventi aperti dopo che Dossier e Decision Model calibrato sono pronti:
        1) Blend Elo/Dixon-Coles + Decision Model calibrato sulle partite calcio SENZA quote reali (con flag anti-circolarita').
        2) Affinamento marcatori con infortuni/formazioni Dossier + ruoli AI (rigoristi/rischio panchina) sui big match.
        Restituisce il set di event_id aggiornati in SQLite."""
        from . import decision_agent
        from .dossier import CORE_LEAGUES
        from .markets import blend_estimated_odds_with_decision, refine_scorers_with_dossier

        decisions = shared.get("decisions") or {}
        dossiers = shared.get("dossiers") or {}
        dcal = shared.get("decision_cal") or {}
        ratings = shared.get("ratings")
        now_dt = self.provider.now()
        if now_dt.tzinfo is None:
            now_dt = now_dt.replace(tzinfo=timezone.utc)

        updated_ids = set()
        ai_blend_n = 0
        scorer_upd_n = 0
        sc_budget = {"new_calls": 0, "max_new_calls": 8}
        odds_rows, extra_rows = [], []

        for ev in open_evs or ():
            if ev.get("provider") != "real":
                continue
            sp = ev.get("sport") or (ev.get("extra") or {}).get("sport") or "soccer"
            if sp != "soccer" or not isinstance(ev.get("odds"), dict):
                continue
            eid = ev["id"]
            ev_changed = False

            # 1. Blend Decision Model calibrato sulle partite calcio senza quote reali 1X2
            dec = decisions.get(eid)
            blend_changed = False
            if dec:
                try:
                    blend_changed = blend_estimated_odds_with_decision(
                        ev, dec, decision_cal=dcal, ratings=ratings,
                    )
                except Exception as ex:
                    print(f"[stime] blend AI saltato su {eid}: {type(ex).__name__}: {ex}")
                if blend_changed:
                    ev_changed = True
                    ai_blend_n += 1

            # 2. Affinamento marcatori con infortuni/formazioni Dossier + ruoli AI (Core League entro 36h)
            ex_dict = ev.get("extra") or {}
            if ex_dict.get("scorers"):
                dos = dossiers.get(eid)
                roles = {}
                if ev.get("league_key") in CORE_LEAGUES and shared.get("has_gemini"):
                    try:
                        ko = datetime.strptime(ev["kickoff"][:16], "%Y-%m-%dT%H:%M").replace(tzinfo=timezone.utc)
                        hours_to = (ko - now_dt).total_seconds() / 3600.0
                    except Exception:
                        hours_to = 99.0
                    if -0.2 <= hours_to <= 36.0:
                        try:
                            sc_src = ex_dict.get("scorers_base") or ex_dict["scorers"]
                            roles = decision_agent.evaluate_scorers(
                                self.db, ev, dos, sc_src, cfg=self.cfg, budget_state=sc_budget,
                            )
                        except Exception as ex:
                            print(f"[stime] ruoli marcatori AI saltati su {eid}: {type(ex).__name__}: {ex}")
                try:
                    new_sc = refine_scorers_with_dossier(
                        ev["odds"], ex_dict, dossier=dos, ai_roles=roles, force_reprice=blend_changed,
                    )
                except Exception as ex:
                    print(f"[stime] raffinamento marcatori saltato su {eid}: {type(ex).__name__}: {ex}")
                    new_sc = None
                if new_sc is not None:
                    ex_dict["scorers"] = new_sc
                    ev["extra"] = ex_dict
                    ev_changed = True
                    scorer_upd_n += 1

            if ev_changed:
                updated_ids.add(eid)
                odds_rows.append((json.dumps(ev["odds"], separators=(",", ":")), eid))
                extra_rows.append((json.dumps(ev["extra"]), eid))

        if updated_ids:
            with self.db.lock:
                self.db.conn.executemany("UPDATE event_odds SET odds_json=? WHERE event_id=?", odds_rows)
                self.db.conn.executemany("UPDATE events SET extra_json=? WHERE id=?", extra_rows)
                self.db.conn.commit()
            print(f"[stime] raffinate: {ai_blend_n} partite AI-blend, {scorer_upd_n} mercati marcatori")
        return updated_ids

    def _sync_decision_scores(self):
        """Copia lo score finale sulle partite valutate dal Decision Model prima del prune_events."""
        rows = self.db.q(
            """SELECT d.event_id, e.score_json FROM decisions d
               JOIN events e ON e.id=d.event_id
               WHERE d.score_json IS NULL AND e.status='finished' AND e.score_json IS NOT NULL"""
        )
        if rows:
            with self.db.lock:
                self.db.conn.executemany(
                    "UPDATE decisions SET score_json=? WHERE event_id=?",
                    [(r["score_json"], r["event_id"]) for r in rows],
                )
                self.db.conn.commit()

    def _settle(self):
        legs = self.db.q(
            """SELECT l.id, l.market, l.selection, e.status AS est, e.score_json
               FROM legs l JOIN events e ON e.id=l.event_id
               WHERE l.status='pending' AND e.status!='open'""")
        with self.db.lock:
            for l in legs:
                if l["est"] == "cancelled":
                    res = "void"
                else:
                    res = settle_leg(l["market"], l["selection"], json.loads(l["score_json"] or "null"))
                self.db.conn.execute("UPDATE legs SET status=? WHERE id=?", (res, l["id"]))
            self.db.conn.commit()
        now = self._now()
        slips = self.db.q(
            """SELECT s.id, s.bot_id, s.stake, s.system_json
               FROM slips s
               WHERE s.status='pending'
                 AND EXISTS (SELECT 1 FROM legs l WHERE l.slip_id=s.id)
                 AND (NOT EXISTS (SELECT 1 FROM legs l WHERE l.slip_id=s.id AND l.status='pending')
                      -- multipla (non sistema) con una selezione persa: e' persa, si chiude subito
                      OR (COALESCE(s.system_json, '') = ''
                          AND EXISTS (SELECT 1 FROM legs l WHERE l.slip_id=s.id AND l.status='lost')))""")
        with self.db.lock:
            for s in slips:
                legs_rows = [
                    dict(r) for r in self.db.conn.execute(
                        "SELECT id, odds, status FROM legs WHERE slip_id=? ORDER BY id ASC", (s["id"],)
                    ).fetchall()
                ]
                sys_spec = json.loads(s["system_json"]) if s.get("system_json") else None
                status, payout, settle_meta = systems.settle_slip(s["stake"], legs_rows, sys_spec)
                new_sys_json = s.get("system_json")
                if sys_spec and settle_meta:
                    sys_spec.update(settle_meta)
                    new_sys_json = json.dumps(sys_spec, ensure_ascii=False, separators=(",", ":"))
                self.db.conn.execute(
                    "UPDATE slips SET status=?, payout=?, settled_at=?, system_json=? WHERE id=?",
                    (status, payout, now, new_sys_json, s["id"]),
                )
                if payout:
                    self.db.conn.execute("UPDATE bots SET bankroll=bankroll+? WHERE id=?", (payout, s["bot_id"]))
            self.db.conn.commit()
        # anche senza selezioni nuove si chiudono le multiple gia' perse rimaste aperte
        return bool(legs or slips)

    def _resettle(self, event_ids):
        """Ricalcola le giocate su partite il cui risultato e' stato rettificato dopo la refertazione:
        aggiorna esito delle selezioni, stato e vincita delle schedine gia' chiuse e il saldo degli agenti
        (la differenza tra la vincita nuova e quella gia' pagata). Le schedine che tornano in gioco
        (una multipla chiusa persa la cui selezione persa ora e' vinta, con altre ancora da giocare) si riaprono."""
        if not event_ids:
            return False
        ids = sorted(event_ids)
        marks = ",".join("?" * len(ids))
        legs = self.db.q(
            f"""SELECT l.id, l.slip_id, l.market, l.selection, l.status, e.status AS est, e.score_json
                FROM legs l JOIN events e ON e.id=l.event_id WHERE l.event_id IN ({marks})""", ids)
        now = self._now()
        touched = set()
        with self.db.lock:
            # Propaga i punteggi rettificati anche a decisions, intel e results
            for eid in ids:
                erow = self.db.conn.execute("SELECT status, score_json FROM events WHERE id=?", (eid,)).fetchone()
                if not erow:
                    continue
                new_sc = erow["score_json"] if erow["status"] == "finished" else None
                for tbl in ("decisions", "intel"):
                    try:
                        self.db.conn.execute(f"UPDATE {tbl} SET score_json=? WHERE event_id=?", (new_sc, eid))
                    except sqlite3.OperationalError:
                        pass
                if new_sc:
                    try:
                        sc_d = json.loads(new_sc)
                        if sc_d.get("h") is not None and sc_d.get("a") is not None:
                            self.db.conn.execute(
                                "UPDATE results SET hg=?, ag=?, hth=COALESCE(?, hth), hta=COALESCE(?, hta) WHERE id=?",
                                (int(sc_d["h"]), int(sc_d["a"]), sc_d.get("hth"), sc_d.get("hta"), eid),
                            )
                    except Exception as _ign:
                        ignored("engine._resettle.results", _ign)
            for l in legs:
                if l["est"] == "open":
                    new = "pending"
                elif l["est"] == "cancelled":
                    new = "void"
                else:
                    new = settle_leg(l["market"], l["selection"], json.loads(l["score_json"] or "null"))
                if new != l["status"]:
                    self.db.conn.execute("UPDATE legs SET status=? WHERE id=?", (new, l["id"]))
                    touched.add(l["slip_id"])
            fixed = 0
            for sid in sorted(touched):
                s = self.db.conn.execute(
                    "SELECT id, bot_id, stake, status, payout, system_json FROM slips WHERE id=?", (sid,)).fetchone()
                if not s or s["status"] == "pending":
                    continue  # ancora in gioco: la chiude _settle con le selezioni aggiornate
                rows = [dict(r) for r in self.db.conn.execute(
                    "SELECT id, odds, status FROM legs WHERE slip_id=? ORDER BY id ASC", (sid,)).fetchall()]
                spec = json.loads(s["system_json"]) if s["system_json"] else None
                still_open = any(r["status"] == "pending" for r in rows)
                lost_combo = not spec and any(r["status"] == "lost" for r in rows)
                new_sys = s["system_json"]
                if still_open and not lost_combo:
                    status, payout, settled_at = "pending", 0.0, None
                else:
                    status, payout, meta = systems.settle_slip(s["stake"], rows, spec)
                    settled_at = now
                    if spec and meta:
                        spec.update(meta)
                        new_sys = json.dumps(spec, ensure_ascii=False, separators=(",", ":"))
                old_pay = float(s["payout"] or 0)
                delta = round(payout - old_pay, 2)
                if status == s["status"] and abs(delta) < 0.005:
                    continue
                self.db.conn.execute("UPDATE slips SET status=?, payout=?, settled_at=?, system_json=? WHERE id=?",
                                     (status, payout, settled_at, new_sys, sid))
                if delta:
                    self.db.conn.execute("UPDATE bots SET bankroll=bankroll+? WHERE id=?", (delta, s["bot_id"]))
                fixed += 1
                print(f"[rettifica] schedina {sid} ({s['bot_id']}): {s['status']} {old_pay:.2f} -> "
                      f"{status} {payout:.2f} (saldo {delta:+.2f})")
            self.db.conn.commit()
        print(f"[rettifica] {len(ids)} risultati corretti, {len(touched)} schedine toccate, {fixed} ricalcolate")
        return bool(touched)

    def _snapshot(self):
        now = self._now()
        rows = self.db.q(
            """SELECT b.id, b.bankroll + COALESCE((SELECT SUM(stake) FROM slips
                   WHERE bot_id=b.id AND status='pending'), 0) AS equity FROM bots b""")
        with self.db.lock:
            self.db.conn.executemany("INSERT INTO history VALUES(?,?,?)",
                                     [(r["id"], now, round(r["equity"], 2)) for r in rows])
            self.db.conn.commit()

    # --- controllo -------------------------------------------------------------
    def reset(self):
        with self.lock:
            self.db.wipe()
            self.ticks = 0
            self._setup()

    def reset_bets(self):
        """Azzera solo schedine, giocate e storico dei saldi, preservando risultati, notizie e cache quote."""
        with self.lock:
            now = self._now()
            with self.db.lock:
                for t in ("legs", "slips", "history"):
                    self.db.conn.execute(f"DELETE FROM {t}")
                self.db.conn.execute("DELETE FROM slip_posts")
                for t in ("social", "social_done", "social_tries", "agent_follows", "agent_memory"):
                    try:
                        self.db.conn.execute(f"DELETE FROM {t}")
                    except sqlite3.OperationalError:
                        pass  # tabelle create solo dal giro social
                self.db.conn.execute("DELETE FROM meta WHERE key = 'ai_next_call'")
                try:
                    from . import agent_memory
                    agent_memory.clear_all(self.db)
                except Exception as _ign:
                    ignored("engine.reset_bets.memory", _ign)
                self.db.conn.execute("UPDATE bots SET bankroll=start_bankroll")
                for b in ALL_BOTS:
                    row = self.db.conn.execute("SELECT start_bankroll FROM bots WHERE id=?", (b.id,)).fetchone()
                    if row:
                        self.db.conn.execute("INSERT INTO history VALUES(?,?,?)", (b.id, now, row["start_bankroll"]))
                self.db.conn.commit()

    def loop(self):
        while True:
            if self.running:
                try:
                    self.tick()
                    self.last_error = None
                    if self.provider.name == "real":
                        from . import posts
                        posts.update(self.db, self.cfg, budget_s=90)
                except Exception as e:
                    self.last_error = f"{type(e).__name__}: {e}"
                    traceback.print_exc()
            self.wake.wait(self.tick_seconds)
            self.wake.clear()

    def start(self):
        threading.Thread(target=self.loop, daemon=True).start()
