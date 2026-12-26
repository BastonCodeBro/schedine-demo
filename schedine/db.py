"""Archivio SQLite: eventi, schedine, selezioni, storico del saldo."""
import json
import sqlite3
import threading

# Esito "in soldi" di una schedina chiusa: vinta solo se incassa piu' di quanto giocato; un sistema con qualche
# colonna giusta ma incasso sotto la puntata e' persa; incasso pari alla puntata conta come rimborsata.
ESITO_SQL = ("(CASE WHEN status='won' AND payout > stake + 0.004 THEN 'won' "
             "WHEN status='lost' OR (status='won' AND payout < stake - 0.004) THEN 'lost' "
             "WHEN status='pending' THEN 'pending' ELSE 'void' END)")

SCHEMA = """
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS bots (
    id TEXT PRIMARY KEY, name TEXT, description TEXT,
    bankroll REAL, start_bankroll REAL
);
CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY, provider TEXT, league_key TEXT, league TEXT, country TEXT,
    home TEXT, away TEXT, kickoff TEXT, status TEXT, score_json TEXT, extra_json TEXT,
    closing_odds_json TEXT, lineups_json TEXT
);
CREATE INDEX IF NOT EXISTS ix_events_status ON events(status);
CREATE TABLE IF NOT EXISTS event_odds (event_id TEXT PRIMARY KEY, odds_json TEXT);
CREATE TABLE IF NOT EXISTS slips (
    id INTEGER PRIMARY KEY AUTOINCREMENT, bot_id TEXT, created_at TEXT,
    stake REAL, total_odds REAL, status TEXT, payout REAL, settled_at TEXT
);
CREATE INDEX IF NOT EXISTS ix_slips_bot ON slips(bot_id, status);
CREATE INDEX IF NOT EXISTS ix_slips_settled ON slips(settled_at);
CREATE TABLE IF NOT EXISTS legs (
    id INTEGER PRIMARY KEY AUTOINCREMENT, slip_id INTEGER, event_id TEXT,
    market TEXT, selection TEXT, odds REAL, bookmaker TEXT, prob REAL, status TEXT
);
CREATE INDEX IF NOT EXISTS ix_legs_slip ON legs(slip_id);
CREATE INDEX IF NOT EXISTS ix_legs_event ON legs(event_id, status);
CREATE TABLE IF NOT EXISTS history (bot_id TEXT, ts TEXT, equity REAL);
CREATE TABLE IF NOT EXISTS results (
    id TEXT PRIMARY KEY, day TEXT, league_key TEXT, home_id TEXT, away_id TEXT,
    home TEXT, away TEXT, hg INTEGER, ag INTEGER,
    xg_h REAL, xg_a REAL, sot_h INTEGER, sot_a INTEGER,
    hth INTEGER, hta INTEGER
);
CREATE INDEX IF NOT EXISTS ix_results_league ON results(league_key, day);
CREATE TABLE IF NOT EXISTS intel (event_id TEXT PRIMARY KEY, at REAL, data TEXT, score_json TEXT, extra_json TEXT);
CREATE TABLE IF NOT EXISTS dossiers (event_id TEXT PRIMARY KEY, at REAL, data TEXT);
CREATE TABLE IF NOT EXISTS decisions (
    event_id TEXT PRIMARY KEY, at REAL, model TEXT, input_tokens INTEGER,
    data TEXT, score_json TEXT, home TEXT, away TEXT, league TEXT, kickoff TEXT
);
CREATE INDEX IF NOT EXISTS ix_decisions_at ON decisions(at);
CREATE TABLE IF NOT EXISTS match_embeddings (
    event_id TEXT PRIMARY KEY, day TEXT, league_key TEXT,
    home TEXT, away TEXT, score_json TEXT, vec BLOB, at REAL
);
CREATE INDEX IF NOT EXISTS ix_emb_day ON match_embeddings(day);
CREATE TABLE IF NOT EXISTS assets (
    key TEXT PRIMARY KEY, mime TEXT, data BLOB, at REAL
);
CREATE INDEX IF NOT EXISTS ix_history_bot ON history(bot_id);
CREATE TABLE IF NOT EXISTS slip_posts (
    slip_id INTEGER PRIMARY KEY, post TEXT, reaction TEXT, model TEXT, at REAL, tries INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS decision_cls (key TEXT PRIMARY KEY, at REAL, data TEXT);
CREATE TABLE IF NOT EXISTS agent_memory (
    bot_id TEXT PRIMARY KEY, mood TEXT, episodic_json TEXT, people_json TEXT,
    teams_json TEXT, rivals_json TEXT, bio_diary TEXT, updated_at REAL
);
"""


class DB:
    def __init__(self, path):
        self.path = path
        self.lock = threading.RLock()
        self.conn = sqlite3.connect(path, check_same_thread=False)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA journal_mode=WAL")
        self.conn.executescript(SCHEMA)
        cols = {r[1] for r in self.conn.execute("PRAGMA table_info(slips)")}
        if "note" not in cols:
            self.conn.execute("ALTER TABLE slips ADD COLUMN note TEXT")
        if "system_json" not in cols:
            self.conn.execute("ALTER TABLE slips ADD COLUMN system_json TEXT")
        bcols = {r[1] for r in self.conn.execute("PRAGMA table_info(bots)")}
        if "nick" not in bcols:
            self.conn.execute("ALTER TABLE bots ADD COLUMN nick TEXT")
        lcols = {r[1] for r in self.conn.execute("PRAGMA table_info(legs)")}
        if "close_odds" not in lcols:
            self.conn.execute("ALTER TABLE legs ADD COLUMN close_odds REAL")
        if "close_prob" not in lcols:
            self.conn.execute("ALTER TABLE legs ADD COLUMN close_prob REAL")
        dcols = {r[1] for r in self.conn.execute("PRAGMA table_info(decisions)")}
        for col_name, col_type in (
            ("at", "REAL"), ("model", "TEXT"), ("input_tokens", "INTEGER"),
            ("data", "TEXT"), ("score_json", "TEXT"), ("home", "TEXT"),
            ("away", "TEXT"), ("league", "TEXT"), ("kickoff", "TEXT"),
        ):
            if col_name not in dcols:
                self.conn.execute(f"ALTER TABLE decisions ADD COLUMN {col_name} {col_type}")
        icols = {r[1] for r in self.conn.execute("PRAGMA table_info(intel)")}
        if "score_json" not in icols:
            self.conn.execute("ALTER TABLE intel ADD COLUMN score_json TEXT")
        if "extra_json" not in icols:
            self.conn.execute("ALTER TABLE intel ADD COLUMN extra_json TEXT")
        rcols = {r[1] for r in self.conn.execute("PRAGMA table_info(results)")}
        for col_name, col_type in (
            ("xg_h", "REAL"), ("xg_a", "REAL"), ("sot_h", "INTEGER"), ("sot_a", "INTEGER"),
            ("hth", "INTEGER"), ("hta", "INTEGER"),
        ):
            if col_name not in rcols:
                self.conn.execute(f"ALTER TABLE results ADD COLUMN {col_name} {col_type}")
        ecols = {r[1] for r in self.conn.execute("PRAGMA table_info(events)")}
        for col_name, col_type in (("closing_odds_json", "TEXT"), ("lineups_json", "TEXT")):
            if col_name not in ecols:
                self.conn.execute(f"ALTER TABLE events ADD COLUMN {col_name} {col_type}")
        self.conn.commit()

    # --- helpers -------------------------------------------------------
    def q(self, sql, args=()):
        with self.lock:
            return [dict(r) for r in self.conn.execute(sql, args).fetchall()]

    def one(self, sql, args=()):
        rows = self.q(sql, args)
        return rows[0] if rows else None

    def x(self, sql, args=()):
        with self.lock:
            cur = self.conn.execute(sql, args)
            self.conn.commit()
            return cur.lastrowid

    def get_meta(self, key, default=None):
        r = self.one("SELECT value FROM meta WHERE key=?", (key,))
        return json.loads(r["value"]) if r else default

    def set_meta(self, key, value):
        self.x("INSERT OR REPLACE INTO meta(key, value) VALUES(?, ?)", (key, json.dumps(value)))

    def wipe(self):
        with self.lock:
            for t in ("meta", "bots", "events", "event_odds", "slips", "legs", "history", "results", "intel", "dossiers", "decisions", "match_embeddings", "assets", "slip_posts", "agent_memory"):
                self.conn.execute(f"DELETE FROM {t}")
            for t in ("social", "social_done", "social_tries", "agent_follows", "decision_cls"):
                try:
                    self.conn.execute(f"DELETE FROM {t}")
                except sqlite3.OperationalError:
                    pass  # tabelle create solo dal giro social e dal Decision Model
            self.conn.commit()
            self.conn.execute("VACUUM")

    # --- eventi ----------------------------------------------------------
    def upsert_event(self, ev, commit=True):
        with self.lock:
            cur = self.conn.execute(
                """INSERT INTO events(id, provider, league_key, league, country, home, away,
                       kickoff, status, score_json, extra_json)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?)
                   ON CONFLICT(id) DO UPDATE SET
                       kickoff=excluded.kickoff,
                       extra_json=excluded.extra_json,
                       home=excluded.home,
                       away=excluded.away,
                       league=excluded.league
                   WHERE events.status='open'""",
                (ev["id"], ev["provider"], ev.get("league_key", ""), ev["league"],
                 ev.get("country", ""), ev["home"], ev["away"], ev["kickoff"], "open",
                 None, json.dumps(ev.get("extra") or {})))
            if cur.rowcount:  # evento nuovo o ancora aperto: aggiorna le quote
                self.conn.execute("INSERT OR REPLACE INTO event_odds VALUES(?, ?)",
                                  (ev["id"], json.dumps(ev["odds"], separators=(",", ":"))))
            if commit:
                self.conn.commit()

    def commit(self):
        with self.lock:
            self.conn.commit()

    def open_events(self):
        rows = self.q("""SELECT e.*, o.odds_json FROM events e
                         LEFT JOIN event_odds o ON o.event_id=e.id WHERE e.status='open'""")
        for r in rows:
            r["odds"] = json.loads(r.pop("odds_json") or "{}")
            r["extra"] = json.loads(r.pop("extra_json") or "{}")
            r["sport"] = r["extra"].get("sport") or "soccer"
        return rows

    def finish_event(self, event_id, score, status="finished", commit=True):
        with self.lock:
            self.conn.execute("UPDATE events SET status=?, score_json=? WHERE id=?",
                              (status, json.dumps(score) if score else None, event_id))
            if commit:
                self.conn.commit()

    def prune_events(self):
        """Libera spazio: le quote degli eventi chiusi non servono piu'. Preserva storico decisions e intel per calibrazione."""
        with self.lock:
            self.conn.execute(
                """UPDATE intel
                   SET score_json = COALESCE(score_json, (SELECT e.score_json FROM events e WHERE e.id=intel.event_id AND e.status='finished')),
                       extra_json = COALESCE(extra_json, (SELECT e.extra_json FROM events e WHERE e.id=intel.event_id))
                   WHERE score_json IS NULL
                     AND event_id IN (SELECT id FROM events WHERE status='finished' AND score_json IS NOT NULL)"""
            )
            self.conn.execute(
                """DELETE FROM intel
                   WHERE event_id NOT IN (SELECT event_id FROM intel ORDER BY at DESC LIMIT 1000)
                     AND event_id NOT IN (SELECT id FROM events WHERE status='open')
                     AND event_id NOT IN (SELECT DISTINCT event_id FROM legs)""")
            self.conn.execute("DELETE FROM dossiers WHERE event_id NOT IN (SELECT id FROM events WHERE status='open') "
                              "AND event_id NOT IN (SELECT DISTINCT event_id FROM legs)")
            self.conn.execute(
                """DELETE FROM decisions
                   WHERE event_id NOT IN (SELECT event_id FROM decisions ORDER BY at DESC LIMIT 2000)
                     AND event_id NOT IN (SELECT id FROM events WHERE status='open')""")
            self.conn.execute(
                """DELETE FROM match_embeddings
                   WHERE event_id NOT IN (SELECT event_id FROM match_embeddings ORDER BY at DESC LIMIT 1500)
                     AND event_id NOT IN (SELECT id FROM events WHERE status='open')""")
            self.conn.execute(
                """DELETE FROM events WHERE status!='open'
                   AND id NOT IN (SELECT DISTINCT event_id FROM legs)""")
            self.conn.execute(
                "DELETE FROM event_odds WHERE event_id NOT IN "
                "(SELECT id FROM events WHERE status='open')")
            try:
                import time as _t
                self.conn.execute("DELETE FROM decision_cls WHERE at < ?", (_t.time() - 30 * 86400,))
            except sqlite3.OperationalError:
                pass
            self.conn.commit()
