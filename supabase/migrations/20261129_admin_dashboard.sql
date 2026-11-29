-- Dashboard di amministrazione (admin.html): tracciamento visite/dispositivi/provenienza,
-- monitoraggio delle API, impostazioni modificabili e azioni manuali.
-- I dati sensibili stanno nello schema "private" (non esposto dalle API pubbliche):
-- si leggono solo con le funzioni admin_* che controllano is_admin().
-- L'amministratore si aggiunge a mano: INSERT INTO private.admins(user_id) VALUES ('<uuid>');

CREATE SCHEMA IF NOT EXISTS private;

-- ---------------------------------------------------------------- tabelle
CREATE TABLE IF NOT EXISTS private.admins (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  added_at timestamptz NOT NULL DEFAULT now()
);

-- Una riga per sessione (apertura dell'app/sito), anche per chi non e' iscritto
CREATE TABLE IF NOT EXISTS private.sessions (
  id bigserial PRIMARY KEY,
  sid text NOT NULL UNIQUE,
  visitor_id text NOT NULL,
  user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_at timestamptz NOT NULL DEFAULT now(),
  hits integer NOT NULL DEFAULT 1,
  tabs jsonb NOT NULL DEFAULT '{}'::jsonb,
  platform text, os text, os_ver text, browser text, browser_ver text,
  device text, model text, screen text, lang text, tz text,
  country text, region text, city text, isp text,
  referrer text, ref_host text, utm_source text, utm_medium text, utm_campaign text,
  landing text, standalone boolean, app_ver text
);
CREATE INDEX IF NOT EXISTS sessions_started_idx ON private.sessions(started_at DESC);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON private.sessions(user_id, started_at DESC);
CREATE INDEX IF NOT EXISTS sessions_visitor_idx ON private.sessions(visitor_id, started_at DESC);

-- Dati riservati per persona iscritta (non nel profilo pubblico)
CREATE TABLE IF NOT EXISTS private.user_meta (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  first_seen timestamptz NOT NULL DEFAULT now(),
  last_seen timestamptz NOT NULL DEFAULT now(),
  sessions integer NOT NULL DEFAULT 0,
  signup jsonb,               -- provenienza al primo accesso (utm, referrer, piattaforma, paese...)
  last_device jsonb,
  banned_at timestamptz,
  ban_reason text,
  note text
);

-- Un giro del cloud (GitHub Actions): chiamate per servizio, modelli Gemini, quote residue
CREATE TABLE IF NOT EXISTS private.api_runs (
  id bigserial PRIMARY KEY,
  ts timestamptz NOT NULL DEFAULT now(),
  started_at timestamptz,
  duration_s numeric,
  trigger text,
  run_id text,
  ok boolean,
  error text,
  data jsonb NOT NULL DEFAULT '{}'::jsonb
);
CREATE INDEX IF NOT EXISTS api_runs_ts_idx ON private.api_runs(ts DESC);

-- Totali giornalieri per servizio/modello (storico lungo e leggero)
CREATE TABLE IF NOT EXISTS private.api_daily (
  day date NOT NULL,
  source text NOT NULL,       -- 'cloud' oppure nome della funzione (chat-sofia, settle-slips...)
  service text NOT NULL,      -- espn, gemini, oddsapi...
  model text NOT NULL DEFAULT '',
  calls integer NOT NULL DEFAULT 0,
  ok integer NOT NULL DEFAULT 0,
  err integer NOT NULL DEFAULT 0,
  r429 integer NOT NULL DEFAULT 0,
  ms bigint NOT NULL DEFAULT 0,
  bytes bigint NOT NULL DEFAULT 0,
  PRIMARY KEY (day, source, service, model)
);

-- Chiamate fatte dalle funzioni Supabase (chat-sofia, settle-slips)
CREATE TABLE IF NOT EXISTS private.api_events (
  id bigserial PRIMARY KEY,
  ts timestamptz NOT NULL DEFAULT now(),
  source text NOT NULL,
  service text NOT NULL,
  model text,
  status integer,
  ok boolean,
  ms integer,
  user_id uuid
);
CREATE INDEX IF NOT EXISTS api_events_ts_idx ON private.api_events(ts DESC);

-- Registro delle azioni fatte dalla dashboard
CREATE TABLE IF NOT EXISTS private.admin_audit (
  id bigserial PRIMARY KEY,
  ts timestamptz NOT NULL DEFAULT now(),
  admin_id uuid,
  action text NOT NULL,
  target text,
  details jsonb
);

-- Impostazioni modificabili dalla dashboard, lette dall'app e dal giro nel cloud
CREATE TABLE IF NOT EXISTS public.app_settings (
  key text PRIMARY KEY CHECK (key ~ '^[a-z_]{2,40}$'),
  value jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid
);
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Lettura pubblica impostazioni" ON public.app_settings;
CREATE POLICY "Lettura pubblica impostazioni" ON public.app_settings FOR SELECT TO anon, authenticated USING (true);
GRANT SELECT ON public.app_settings TO anon, authenticated;

INSERT INTO public.app_settings(key, value) VALUES
  ('announcement', '{"text": "", "level": "info"}'),
  ('maintenance', 'false'),
  ('signups_enabled', 'true'),
  ('slips_enabled', 'true'),
  ('comments_enabled', 'true'),
  ('signup_bonus', '1000'),
  ('reload', '{"amount": 250, "threshold": 50, "cooldown_days": 7}'),
  ('max_pending_slips', '30'),
  ('bots_paused', '[]'),
  ('ai_paused', 'false'),
  ('social_paused', 'false')
ON CONFLICT (key) DO NOTHING;

-- ---------------------------------------------------------------- utilita'
CREATE OR REPLACE FUNCTION public.setting(p_key text, p_default jsonb DEFAULT NULL)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT COALESCE((SELECT value FROM public.app_settings WHERE key = p_key), p_default)
$$;

CREATE OR REPLACE FUNCTION public.is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
  SELECT auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM private.admins WHERE user_id = auth.uid())
$$;
REVOKE ALL ON FUNCTION public.is_admin() FROM public;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated;

CREATE OR REPLACE FUNCTION private.assert_admin() RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Solo per l''amministratore' USING ERRCODE = '42501';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION private.audit(p_action text, p_target text, p_details jsonb DEFAULT NULL) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
  INSERT INTO private.admin_audit(admin_id, action, target, details) VALUES (auth.uid(), p_action, p_target, p_details)
$$;

CREATE OR REPLACE FUNCTION private.is_banned(p_uid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
  SELECT EXISTS (SELECT 1 FROM private.user_meta WHERE user_id = p_uid AND banned_at IS NOT NULL)
$$;

-- ---------------------------------------------------------------- blocchi (ban, manutenzione, interruttori)
CREATE OR REPLACE FUNCTION public.guard_user_actions() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE v_uid uuid := COALESCE((to_jsonb(NEW)->>'user_id')::uuid, (to_jsonb(NEW)->>'follower')::uuid);
BEGIN
  IF v_uid IS NOT NULL AND private.is_banned(v_uid) THEN
    RAISE EXCEPTION 'Il tuo account è sospeso' USING ERRCODE = '42501';
  END IF;
  IF public.setting('maintenance', 'false') = 'true'::jsonb THEN
    RAISE EXCEPTION 'CombiBet è in manutenzione, riprova tra poco' USING ERRCODE = '55000';
  END IF;
  IF TG_TABLE_NAME = 'user_slips' AND public.setting('slips_enabled', 'true') = 'false'::jsonb THEN
    RAISE EXCEPTION 'Le giocate sono momentaneamente sospese' USING ERRCODE = '55000';
  END IF;
  IF TG_TABLE_NAME IN ('post_comments', 'post_shares') AND public.setting('comments_enabled', 'true') = 'false'::jsonb THEN
    RAISE EXCEPTION 'Commenti e condivisioni sono momentaneamente sospesi' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS guard_user_actions ON public.user_slips;
CREATE TRIGGER guard_user_actions BEFORE INSERT ON public.user_slips FOR EACH ROW EXECUTE FUNCTION public.guard_user_actions();
DROP TRIGGER IF EXISTS guard_user_actions ON public.post_comments;
CREATE TRIGGER guard_user_actions BEFORE INSERT ON public.post_comments FOR EACH ROW EXECUTE FUNCTION public.guard_user_actions();
DROP TRIGGER IF EXISTS guard_user_actions ON public.post_shares;
CREATE TRIGGER guard_user_actions BEFORE INSERT ON public.post_shares FOR EACH ROW EXECUTE FUNCTION public.guard_user_actions();
DROP TRIGGER IF EXISTS guard_user_actions ON public.user_follows;
CREATE TRIGGER guard_user_actions BEFORE INSERT ON public.user_follows FOR EACH ROW EXECUTE FUNCTION public.guard_user_actions();
DROP TRIGGER IF EXISTS guard_user_actions ON public.slip_reactions;
CREATE TRIGGER guard_user_actions BEFORE INSERT ON public.slip_reactions FOR EACH ROW EXECUTE FUNCTION public.guard_user_actions();

-- Notifiche di sistema mandate dalla dashboard
ALTER TABLE public.user_notifications DROP CONSTRAINT IF EXISTS user_notifications_kind_check;
ALTER TABLE public.user_notifications ADD CONSTRAINT user_notifications_kind_check
  CHECK (kind IN ('comment', 'reply', 'reaction', 'share', 'follow', 'goal', 'won', 'lost', 'system'));

-- ---------------------------------------------------------------- tracciamento (chiamato dall'app)
CREATE OR REPLACE FUNCTION public.track_session(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sid text := left(COALESCE(p->>'sid', ''), 64);
  v_vid text := left(COALESCE(p->>'vid', ''), 64);
  v_tab text := left(COALESCE(p->>'tab', ''), 24);
  v_dev jsonb;
  v_new boolean;
BEGIN
  IF char_length(v_sid) < 8 OR char_length(v_vid) < 8 THEN
    RETURN jsonb_build_object('ok', false);
  END IF;
  IF NOT public.check_rate_limit('trk:' || v_vid, 240, 3600) THEN
    RETURN jsonb_build_object('ok', false, 'limited', true);
  END IF;

  INSERT INTO private.sessions AS s (sid, visitor_id, user_id, tabs, platform, os, os_ver, browser, browser_ver, device, model,
      screen, lang, tz, country, region, city, isp, referrer, ref_host, utm_source, utm_medium, utm_campaign, landing,
      standalone, app_ver)
  VALUES (v_sid, v_vid, v_uid,
      CASE WHEN v_tab <> '' THEN jsonb_build_object(v_tab, 1) ELSE '{}'::jsonb END,
      left(p->>'platform', 24), left(p->>'os', 24), left(p->>'os_ver', 24), left(p->>'browser', 24),
      left(p->>'browser_ver', 24), left(p->>'device', 16), left(p->>'model', 60), left(p->>'screen', 16),
      left(p->>'lang', 16), left(p->>'tz', 48), left(upper(p->>'country'), 2), left(p->>'region', 60),
      left(p->>'city', 60), left(p->>'isp', 80), left(p->>'referrer', 300), left(p->>'ref_host', 80),
      left(p->>'utm_source', 60), left(p->>'utm_medium', 60), left(p->>'utm_campaign', 80), left(p->>'landing', 200),
      (p->>'standalone')::boolean, left(p->>'app_ver', 24))
  ON CONFLICT (sid) DO UPDATE SET
      last_at = now(),
      hits = s.hits + 1,
      user_id = COALESCE(v_uid, s.user_id),
      tabs = CASE WHEN v_tab <> '' THEN s.tabs || jsonb_build_object(v_tab, COALESCE((s.tabs->>v_tab)::int, 0) + 1) ELSE s.tabs END,
      country = COALESCE(s.country, EXCLUDED.country),
      region = COALESCE(s.region, EXCLUDED.region),
      city = COALESCE(s.city, EXCLUDED.city),
      isp = COALESCE(s.isp, EXCLUDED.isp)
  RETURNING (xmax = 0) INTO v_new;

  IF v_uid IS NOT NULL THEN
    v_dev := jsonb_strip_nulls(jsonb_build_object(
      'platform', p->>'platform', 'os', p->>'os', 'os_ver', p->>'os_ver', 'browser', p->>'browser',
      'device', p->>'device', 'model', p->>'model', 'screen', p->>'screen', 'lang', p->>'lang', 'tz', p->>'tz',
      'country', upper(p->>'country'), 'region', p->>'region', 'city', p->>'city', 'isp', p->>'isp',
      'standalone', (p->>'standalone')::boolean, 'app_ver', p->>'app_ver'));
    INSERT INTO private.user_meta AS m (user_id, sessions, signup, last_device)
    VALUES (v_uid, 1,
      jsonb_strip_nulls(COALESCE(p->'first_touch', '{}'::jsonb) || v_dev || jsonb_build_object('at', now())),
      v_dev)
    ON CONFLICT (user_id) DO UPDATE SET
      last_seen = now(),
      sessions = m.sessions + CASE WHEN v_new THEN 1 ELSE 0 END,
      signup = COALESCE(m.signup, EXCLUDED.signup),
      last_device = CASE WHEN v_new THEN EXCLUDED.last_device ELSE m.last_device END;
  END IF;

  RETURN jsonb_build_object('ok', true, 'banned', v_uid IS NOT NULL AND private.is_banned(v_uid));
END $$;
REVOKE ALL ON FUNCTION public.track_session(jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.track_session(jsonb) TO anon, authenticated;

-- ---------------------------------------------------------------- ingestione dati API
CREATE OR REPLACE FUNCTION private.add_daily(p_day date, p_source text, p_service text, p_model text, s jsonb) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
  INSERT INTO private.api_daily AS d (day, source, service, model, calls, ok, err, r429, ms, bytes)
  VALUES (p_day, p_source, left(p_service, 60), left(COALESCE(p_model, ''), 80),
          COALESCE((s->>'calls')::int, 0), COALESCE((s->>'ok')::int, 0), COALESCE((s->>'err')::int, 0),
          COALESCE((s->>'r429')::int, 0), COALESCE((s->>'ms')::bigint, 0), COALESCE((s->>'bytes')::bigint, 0))
  ON CONFLICT (day, source, service, model) DO UPDATE SET
    calls = d.calls + EXCLUDED.calls, ok = d.ok + EXCLUDED.ok, err = d.err + EXCLUDED.err,
    r429 = d.r429 + EXCLUDED.r429, ms = d.ms + EXCLUDED.ms, bytes = d.bytes + EXCLUDED.bytes
$$;

-- Chiamata dal giro nel cloud: p_hash = sha256 esadecimale di SETTLE_SECRET
CREATE OR REPLACE FUNCTION public.ingest_api_run(p_hash text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE v_day date := (now() AT TIME ZONE 'Europe/Rome')::date; k text; v jsonb;
BEGIN
  IF NOT public.verify_cron_secret('settle_slips', p_hash) THEN
    RAISE EXCEPTION 'Non autorizzato' USING ERRCODE = '42501';
  END IF;
  IF pg_column_size(p) > 300000 THEN
    RAISE EXCEPTION 'Dati troppo grandi';
  END IF;
  INSERT INTO private.api_runs(started_at, duration_s, trigger, run_id, ok, error, data)
  VALUES ((p->>'started_at')::timestamptz, (p->>'duration_s')::numeric, left(p->>'trigger', 40), left(p->>'run_id', 40),
          COALESCE((p->>'ok')::boolean, true), left(p->>'error', 2000), p);
  FOR k, v IN SELECT * FROM jsonb_each(COALESCE(p->'services', '{}'::jsonb)) LOOP
    IF k <> 'gemini' THEN PERFORM private.add_daily(v_day, 'cloud', k, '', v); END IF;
  END LOOP;
  FOR k, v IN SELECT * FROM jsonb_each(COALESCE(p->'gemini', '{}'::jsonb)) LOOP
    PERFORM private.add_daily(v_day, 'cloud', 'gemini', k, v);
  END LOOP;
  DELETE FROM private.api_runs WHERE ts < now() - interval '30 days';
  DELETE FROM private.api_events WHERE ts < now() - interval '60 days';
  DELETE FROM private.sessions WHERE started_at < now() - interval '365 days';
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.ingest_api_run(text, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.ingest_api_run(text, jsonb) TO anon, authenticated, service_role;

-- Chiamata dalle funzioni Supabase (service_role)
CREATE OR REPLACE FUNCTION public.log_api_event(p_source text, p_service text, p_model text, p_status integer,
    p_ok boolean, p_ms integer, p_user uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
BEGIN
  INSERT INTO private.api_events(source, service, model, status, ok, ms, user_id)
  VALUES (left(p_source, 40), left(p_service, 40), left(p_model, 80), p_status, p_ok, p_ms, p_user);
  PERFORM private.add_daily((now() AT TIME ZONE 'Europe/Rome')::date, left(p_source, 40), left(p_service, 40), COALESCE(p_model, ''),
    jsonb_build_object('calls', 1, 'ok', CASE WHEN p_ok THEN 1 ELSE 0 END, 'err', CASE WHEN p_ok THEN 0 ELSE 1 END,
                       'r429', CASE WHEN p_status = 429 THEN 1 ELSE 0 END, 'ms', COALESCE(p_ms, 0)));
END $$;
REVOKE ALL ON FUNCTION public.log_api_event(text, text, text, integer, boolean, integer, uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_api_event(text, text, text, integer, boolean, integer, uuid) TO service_role;

-- ---------------------------------------------------------------- impostazioni usate dalle regole esistenti
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_raw text; v_base text; v_candidate text; v_suffix integer := 0;
  v_colors text[] := ARRAY['#6366f1','#10b981','#f97316','#3b82f6','#ec4899','#14b8a6'];
  v_color text;
  v_bonus numeric := COALESCE((public.setting('signup_bonus', '1000') #>> '{}')::numeric, 1000);
BEGIN
  IF COALESCE(NEW.raw_app_meta_data->>'provider', 'email') = 'email' THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = NEW.id) THEN RETURN NEW; END IF;
  IF public.setting('signups_enabled', 'true') = 'false'::jsonb OR public.setting('maintenance', 'false') = 'true'::jsonb THEN
    RAISE EXCEPTION 'Le nuove iscrizioni sono momentaneamente chiuse';
  END IF;
  v_raw := COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data->>'given_name'), ''),
    NULLIF(split_part(trim(COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', '')), ' ', 1), ''),
    NULLIF(split_part(COALESCE(NEW.email, ''), '@', 1), ''),
    'Giocatore');
  v_base := trim(regexp_replace(v_raw, '[^[:alnum:] _.-]+', '', 'g'));
  IF char_length(v_base) < 2 THEN v_base := 'Giocatore'; END IF;
  v_base := left(v_base, 20);
  v_color := v_colors[1 + (abs(hashtext(NEW.id::text)) % array_length(v_colors, 1))];
  LOOP
    v_candidate := CASE WHEN v_suffix = 0 THEN v_base ELSE left(v_base, 20 - length(v_suffix::text)) || v_suffix::text END;
    BEGIN
      INSERT INTO public.profiles (id, username, color, bankroll, start_bankroll) VALUES (NEW.id, v_candidate, v_color, v_bonus, v_bonus);
      INSERT INTO public.user_history (user_id, equity) VALUES (NEW.id, v_bonus);
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF EXISTS (SELECT 1 FROM public.profiles WHERE id = NEW.id) THEN EXIT; END IF;
      v_suffix := v_suffix + 1;
      IF v_suffix > 9999 THEN
        v_candidate := 'User_' || left(replace(NEW.id::text, '-', ''), 8);
        INSERT INTO public.profiles (id, username, color, bankroll, start_bankroll) VALUES (NEW.id, v_candidate, v_color, v_bonus, v_bonus)
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.user_history (user_id, equity) VALUES (NEW.id, v_bonus);
        EXIT;
      END IF;
    END;
  END LOOP;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.claim_bankroll_reload()
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_bankroll numeric(12,2); v_pending numeric(12,2); v_reloads integer; v_last timestamptz; v_new_bankroll numeric(12,2);
  v_cfg jsonb := public.setting('reload', '{"amount": 250, "threshold": 50, "cooldown_days": 7}');
  v_amount numeric := COALESCE((v_cfg->>'amount')::numeric, 250);
  v_threshold numeric := COALESCE((v_cfg->>'threshold')::numeric, 50);
  v_days integer := COALESCE((v_cfg->>'cooldown_days')::integer, 7);
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Accesso richiesto' USING ERRCODE = '42501'; END IF;
  IF private.is_banned(v_uid) THEN RAISE EXCEPTION 'Il tuo account è sospeso' USING ERRCODE = '42501'; END IF;
  SELECT bankroll, reloads_count, last_reload_at INTO v_bankroll, v_reloads, v_last FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Profilo non trovato'; END IF;
  SELECT COALESCE(SUM(stake), 0) INTO v_pending FROM public.user_slips WHERE user_id = v_uid AND status = 'pending';
  IF v_bankroll + v_pending >= v_threshold THEN
    RAISE EXCEPTION 'La ricarica si attiva solo quando il saldo totale scende sotto % €', v_threshold;
  END IF;
  IF v_last IS NOT NULL AND v_last > now() - make_interval(days => v_days) THEN
    RAISE EXCEPTION 'Puoi richiedere una ricarica gratuita una volta ogni % giorni', v_days;
  END IF;
  v_new_bankroll := round(v_bankroll + v_amount, 2);
  v_reloads := v_reloads + 1;
  UPDATE public.profiles SET bankroll = v_new_bankroll, reloads_count = v_reloads, last_reload_at = now() WHERE id = v_uid;
  INSERT INTO public.user_history (user_id, equity) VALUES (v_uid, round(v_new_bankroll + v_pending, 2));
  RETURN jsonb_build_object('ok', true, 'bankroll', v_new_bankroll::float8, 'reloads_count', v_reloads);
END;
$function$;

-- Limite di schedine in corso configurabile (il resto di place_user_slip e' invariato)
CREATE OR REPLACE FUNCTION public.place_user_slip(p_user_id uuid, p_stake numeric, p_legs jsonb, p_note text DEFAULT NULL::text, p_system_json jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_bankroll numeric(12,2); v_stake numeric(12,2); v_total_odds numeric(12,4) := 1; v_prod numeric := 1;
  v_leg jsonb; v_leg_odds numeric; v_slip_id bigint; v_new_bankroll numeric(12,2); v_at_risk numeric(12,2);
  v_pending_n integer;
  v_max_pending integer := COALESCE((public.setting('max_pending_slips', '30') #>> '{}')::integer, 30);
BEGIN
  IF p_legs IS NULL OR jsonb_typeof(p_legs) != 'array' OR jsonb_array_length(p_legs) NOT BETWEEN 1 AND 12 THEN
    RAISE EXCEPTION 'Numero di selezioni non valido (1-12)';
  END IF;
  v_stake := round(p_stake, 2);
  IF v_stake IS NULL OR v_stake < 1 OR v_stake > 1000000 THEN RAISE EXCEPTION 'Importo non valido'; END IF;
  SELECT bankroll INTO v_bankroll FROM public.profiles WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Profilo non trovato'; END IF;
  IF v_stake > v_bankroll THEN RAISE EXCEPTION 'Saldo insufficiente'; END IF;
  SELECT COUNT(*) INTO v_pending_n FROM public.user_slips WHERE user_id = p_user_id AND status = 'pending';
  IF v_pending_n >= v_max_pending THEN RAISE EXCEPTION 'Troppe schedine in corso (max %)', v_max_pending; END IF;
  FOR v_leg IN SELECT * FROM jsonb_array_elements(p_legs) LOOP
    v_leg_odds := (v_leg->>'odds')::numeric;
    IF v_leg_odds IS NULL OR v_leg_odds <= 1 OR v_leg_odds > 500 THEN RAISE EXCEPTION 'Quota selezione non valida'; END IF;
    v_prod := v_prod * v_leg_odds;
  END LOOP;
  IF p_system_json IS NOT NULL THEN
    v_total_odds := round(COALESCE((p_system_json->>'effective_odds')::numeric, 0), 2);
  ELSE
    v_total_odds := round(v_prod, 2);
  END IF;
  IF v_total_odds <= 1 THEN RAISE EXCEPTION 'Quota totale non valida'; END IF;
  INSERT INTO public.user_slips (user_id, stake, total_odds, status, payout, note, system_json)
  VALUES (p_user_id, v_stake, v_total_odds, 'pending', 0, NULLIF(trim(COALESCE(p_note, '')), ''), p_system_json)
  RETURNING id INTO v_slip_id;
  INSERT INTO public.user_legs (slip_id, event_id, home, away, league, country, kickoff, market, market_label, selection, odds, bookmaker, estimated, status)
  SELECT v_slip_id, x->>'event_id', x->>'home', x->>'away', x->>'league', x->>'country', (x->>'kickoff')::timestamptz,
         x->>'market', x->>'market_label', x->>'selection', (x->>'odds')::numeric(10,2), x->>'bookmaker',
         COALESCE((x->>'estimated')::boolean, false), 'pending'
  FROM jsonb_array_elements(p_legs) AS x;
  v_new_bankroll := round(v_bankroll - v_stake, 2);
  UPDATE public.profiles SET bankroll = v_new_bankroll WHERE id = p_user_id;
  SELECT COALESCE(SUM(stake), 0) INTO v_at_risk FROM public.user_slips WHERE user_id = p_user_id AND status = 'pending';
  INSERT INTO public.user_history (user_id, equity) VALUES (p_user_id, round(v_new_bankroll + v_at_risk, 2));
  RETURN jsonb_build_object('slip_id', v_slip_id, 'bankroll', v_new_bankroll::float8, 'total_odds', v_total_odds::float8);
END;
$function$;

-- ---------------------------------------------------------------- letture per la dashboard
CREATE OR REPLACE FUNCTION public.admin_overview(p_days integer DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE v_from timestamptz; r jsonb;
BEGIN
  PERFORM private.assert_admin();
  p_days := LEAST(GREATEST(COALESCE(p_days, 30), 1), 365);
  v_from := now() - make_interval(days => p_days);
  WITH s AS (SELECT * FROM private.sessions WHERE started_at >= v_from),
       who AS (SELECT COALESCE(user_id::text, visitor_id) AS k, user_id, started_at, last_at FROM private.sessions)
  SELECT jsonb_build_object(
    'days', p_days,
    'now', now(),
    'users', jsonb_build_object(
      'total', (SELECT count(*) FROM public.profiles),
      'new_1d', (SELECT count(*) FROM public.profiles WHERE created_at > now() - interval '1 day'),
      'new_7d', (SELECT count(*) FROM public.profiles WHERE created_at > now() - interval '7 days'),
      'new_30d', (SELECT count(*) FROM public.profiles WHERE created_at > now() - interval '30 days'),
      'banned', (SELECT count(*) FROM private.user_meta WHERE banned_at IS NOT NULL),
      'signed_in_1d', (SELECT count(*) FROM auth.users WHERE last_sign_in_at > now() - interval '1 day'),
      'providers', (SELECT jsonb_object_agg(k, n) FROM (SELECT COALESCE(raw_app_meta_data->>'provider', 'email') k, count(*) n FROM auth.users GROUP BY 1) x),
      'never_played', (SELECT count(*) FROM public.profiles p WHERE NOT EXISTS (SELECT 1 FROM public.user_slips s2 WHERE s2.user_id = p.id)),
      'reloads', (SELECT COALESCE(sum(reloads_count), 0) FROM public.profiles)),
    'active', jsonb_build_object(
      'dau', (SELECT count(DISTINCT k) FROM who WHERE last_at > now() - interval '1 day'),
      'wau', (SELECT count(DISTINCT k) FROM who WHERE last_at > now() - interval '7 days'),
      'mau', (SELECT count(DISTINCT k) FROM who WHERE last_at > now() - interval '30 days'),
      'dau_users', (SELECT count(DISTINCT user_id) FROM who WHERE user_id IS NOT NULL AND last_at > now() - interval '1 day'),
      'wau_users', (SELECT count(DISTINCT user_id) FROM who WHERE user_id IS NOT NULL AND last_at > now() - interval '7 days'),
      'mau_users', (SELECT count(DISTINCT user_id) FROM who WHERE user_id IS NOT NULL AND last_at > now() - interval '30 days'),
      'online_now', (SELECT count(DISTINCT k) FROM who WHERE last_at > now() - interval '5 minutes'),
      'sessions', (SELECT count(*) FROM s),
      'visitors', (SELECT count(DISTINCT visitor_id) FROM s),
      'anon_visitors', (SELECT count(DISTINCT visitor_id) FROM s WHERE user_id IS NULL
                          AND visitor_id NOT IN (SELECT visitor_id FROM private.sessions WHERE user_id IS NOT NULL)),
      'avg_session_s', (SELECT round(avg(extract(epoch FROM last_at - started_at))) FROM s),
      'avg_hits', (SELECT round(avg(hits)::numeric, 1) FROM s),
      'bounce_pct', (SELECT round(100.0 * count(*) FILTER (WHERE hits <= 1) / NULLIF(count(*), 0), 1) FROM s)),
    'by_day', (SELECT COALESCE(jsonb_agg(jsonb_build_object('d', d, 'signups', su, 'visitors', vi, 'users', us, 'sessions', se, 'slips', sl, 'comments', co) ORDER BY d), '[]')
               FROM (SELECT g::date d,
                       (SELECT count(*) FROM public.profiles WHERE (created_at AT TIME ZONE 'Europe/Rome')::date = g::date) su,
                       (SELECT count(DISTINCT visitor_id) FROM private.sessions WHERE (last_at AT TIME ZONE 'Europe/Rome')::date = g::date) vi,
                       (SELECT count(DISTINCT user_id) FROM private.sessions WHERE user_id IS NOT NULL AND (last_at AT TIME ZONE 'Europe/Rome')::date = g::date) us,
                       (SELECT count(*) FROM private.sessions WHERE (started_at AT TIME ZONE 'Europe/Rome')::date = g::date) se,
                       (SELECT count(*) FROM public.user_slips WHERE (created_at AT TIME ZONE 'Europe/Rome')::date = g::date) sl,
                       (SELECT count(*) FROM public.post_comments WHERE (created_at AT TIME ZONE 'Europe/Rome')::date = g::date) co
                     FROM generate_series((now() AT TIME ZONE 'Europe/Rome')::date - (p_days - 1), (now() AT TIME ZONE 'Europe/Rome')::date, interval '1 day') g) x),
    'hours', (SELECT COALESCE(jsonb_agg(jsonb_build_object('h', h, 'n', n) ORDER BY h), '[]')
              FROM (SELECT extract(hour FROM started_at AT TIME ZONE 'Europe/Rome')::int h, count(*) n FROM s GROUP BY 1) x),
    'breakdown', jsonb_build_object(
      'platform', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT COALESCE(platform, '?') k, count(DISTINCT visitor_id) n FROM s GROUP BY 1) x),
      'os', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT COALESCE(os, '?') k, count(DISTINCT visitor_id) n FROM s GROUP BY 1) x),
      'browser', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT COALESCE(browser, '?') k, count(DISTINCT visitor_id) n FROM s GROUP BY 1) x),
      'device', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT COALESCE(device, '?') k, count(DISTINCT visitor_id) n FROM s GROUP BY 1) x),
      'model', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT model k, count(DISTINCT visitor_id) n FROM s WHERE model IS NOT NULL AND model <> '' GROUP BY 1 ORDER BY 2 DESC LIMIT 15) x),
      'country', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT COALESCE(country, '?') k, count(DISTINCT visitor_id) n FROM s GROUP BY 1 ORDER BY 2 DESC LIMIT 25) x),
      'city', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT city || COALESCE(' (' || country || ')', '') k, count(DISTINCT visitor_id) n FROM s WHERE city IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 25) x),
      'lang', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT COALESCE(lang, '?') k, count(DISTINCT visitor_id) n FROM s GROUP BY 1 ORDER BY 2 DESC LIMIT 15) x),
      'screen', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT COALESCE(screen, '?') k, count(DISTINCT visitor_id) n FROM s GROUP BY 1 ORDER BY 2 DESC LIMIT 12) x),
      'isp', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT isp k, count(DISTINCT visitor_id) n FROM s WHERE isp IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 12) x),
      'referrer', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT COALESCE(NULLIF(ref_host, ''), 'diretto') k, count(DISTINCT visitor_id) n FROM s GROUP BY 1 ORDER BY 2 DESC LIMIT 20) x),
      'utm', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT concat_ws(' / ', utm_source, utm_medium, utm_campaign) k, count(DISTINCT visitor_id) n FROM s WHERE utm_source IS NOT NULL GROUP BY 1 ORDER BY 2 DESC LIMIT 20) x),
      'standalone', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT CASE WHEN standalone THEN 'installata' ELSE 'browser' END k, count(DISTINCT visitor_id) n FROM s GROUP BY 1) x),
      'tabs', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT t.key k, sum(t.value::int) n FROM s, jsonb_each_text(s.tabs) t GROUP BY 1) x),
      'signup_source', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (
          SELECT COALESCE(NULLIF(signup->>'utm_source', ''), NULLIF(signup->>'ref_host', ''), 'diretto') k, count(*) n FROM private.user_meta GROUP BY 1) x),
      'signup_platform', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (
          SELECT COALESCE(signup->>'platform', '?') k, count(*) n FROM private.user_meta GROUP BY 1) x)),
    'retention', jsonb_build_object(
      'returning_users', (SELECT count(*) FROM (SELECT user_id FROM private.sessions WHERE user_id IS NOT NULL GROUP BY 1 HAVING count(DISTINCT (started_at AT TIME ZONE 'Europe/Rome')::date) >= 2) x),
      'd1_pct', (SELECT round(100.0 * count(*) FILTER (WHERE m.last_seen > p.created_at + interval '1 day') / NULLIF(count(*), 0), 1)
                 FROM public.profiles p JOIN private.user_meta m ON m.user_id = p.id WHERE p.created_at < now() - interval '1 day'),
      'd7_pct', (SELECT round(100.0 * count(*) FILTER (WHERE m.last_seen > p.created_at + interval '7 days') / NULLIF(count(*), 0), 1)
                 FROM public.profiles p JOIN private.user_meta m ON m.user_id = p.id WHERE p.created_at < now() - interval '7 days'),
      'visitor_to_signup_pct', (SELECT round(100.0 * count(DISTINCT visitor_id) FILTER (WHERE user_id IS NOT NULL) / NULLIF(count(DISTINCT visitor_id), 0), 1) FROM private.sessions)),
    'game', jsonb_build_object(
      'slips', (SELECT count(*) FROM public.user_slips),
      'pending', (SELECT count(*) FROM public.user_slips WHERE status = 'pending'),
      'won', (SELECT count(*) FROM public.user_slips WHERE status = 'won'),
      'lost', (SELECT count(*) FROM public.user_slips WHERE status = 'lost'),
      'void', (SELECT count(*) FROM public.user_slips WHERE status = 'void'),
      'staked', (SELECT COALESCE(sum(stake), 0) FROM public.user_slips WHERE status <> 'pending'),
      'returned', (SELECT COALESCE(sum(payout), 0) FROM public.user_slips WHERE status <> 'pending'),
      'at_risk', (SELECT COALESCE(sum(stake), 0) FROM public.user_slips WHERE status = 'pending'),
      'avg_stake', (SELECT round(avg(stake), 2) FROM public.user_slips),
      'avg_odds', (SELECT round(avg(total_odds), 2) FROM public.user_slips),
      'avg_legs', (SELECT round(avg(n), 2) FROM (SELECT count(*) n FROM public.user_legs GROUP BY slip_id) x),
      'systems', (SELECT count(*) FROM public.user_slips WHERE system_json IS NOT NULL),
      'bankroll_total', (SELECT COALESCE(sum(bankroll), 0) FROM public.profiles),
      'markets', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT market k, count(*) n FROM public.user_legs GROUP BY 1 ORDER BY 2 DESC LIMIT 15) x),
      'leagues', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT league k, count(*) n FROM public.user_legs GROUP BY 1 ORDER BY 2 DESC LIMIT 15) x)),
    'social', jsonb_build_object(
      'comments', (SELECT count(*) FROM public.post_comments),
      'shares', (SELECT count(*) FROM public.post_shares),
      'follows', (SELECT count(*) FROM public.user_follows),
      'reactions', (SELECT count(*) FROM public.slip_reactions),
      'notifications', (SELECT count(*) FROM public.user_notifications),
      'unread', (SELECT count(*) FROM public.user_notifications WHERE read_at IS NULL),
      'avatars', (SELECT count(*) FROM public.profiles WHERE avatar IS NOT NULL AND avatar <> ''),
      'bios', (SELECT count(*) FROM public.profiles WHERE bio IS NOT NULL),
      'top_followed', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (SELECT target k, count(*) n FROM public.user_follows GROUP BY 1 ORDER BY 2 DESC LIMIT 10) x)),
    'system', jsonb_build_object(
      'db_bytes', pg_database_size(current_database()),
      'storage_files', (SELECT count(*) FROM storage.objects),
      'storage_bytes', (SELECT COALESCE(sum((metadata->>'size')::bigint), 0) FROM storage.objects),
      'tables', (SELECT jsonb_agg(jsonb_build_object('k', n.nspname || '.' || c.relname, 'rows', c.reltuples::bigint, 'bytes', pg_total_relation_size(c.oid)) ORDER BY pg_total_relation_size(c.oid) DESC)
                 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE c.relkind = 'r' AND n.nspname IN ('public', 'private')),
      'auth_users', (SELECT count(*) FROM auth.users),
      'unconfirmed', (SELECT count(*) FROM auth.users WHERE email_confirmed_at IS NULL))
  ) INTO r;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.admin_users() RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE r jsonb;
BEGIN
  PERFORM private.assert_admin();
  SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.created_at DESC), '[]') INTO r FROM (
    SELECT p.id, p.username, p.color, p.avatar, p.bio, p.created_at,
           p.bankroll::float8 AS bankroll, p.start_bankroll::float8 AS start_bankroll, p.reloads_count, p.last_reload_at,
           u.email, COALESCE(u.raw_app_meta_data->>'provider', 'email') AS provider, u.last_sign_in_at, u.email_confirmed_at,
           (SELECT true FROM private.admins a WHERE a.user_id = p.id) AS is_admin,
           m.first_seen, m.last_seen, m.sessions, m.signup, m.last_device, m.banned_at, m.ban_reason, m.note,
           st.n, st.won, st.lost, st.pending, st.at_risk, st.staked, st.returned,
           round(p.bankroll + COALESCE(st.at_risk, 0)::numeric, 2)::float8 AS equity,
           (SELECT count(*) FROM public.post_comments c WHERE c.user_id = p.id) AS comments,
           (SELECT count(*) FROM public.post_shares sh WHERE sh.user_id = p.id) AS shares,
           (SELECT count(*) FROM public.user_follows f WHERE f.follower = p.id) AS following,
           (SELECT count(*) FROM public.user_follows f WHERE f.target = p.id::text) AS followers,
           (SELECT count(DISTINCT s.visitor_id) FROM private.sessions s WHERE s.user_id = p.id) AS devices
    FROM public.profiles p
    LEFT JOIN auth.users u ON u.id = p.id
    LEFT JOIN private.user_meta m ON m.user_id = p.id
    LEFT JOIN LATERAL (
      SELECT count(*) n, count(*) FILTER (WHERE status = 'won') won, count(*) FILTER (WHERE status = 'lost') lost,
             count(*) FILTER (WHERE status = 'pending') pending,
             COALESCE(sum(stake) FILTER (WHERE status = 'pending'), 0)::float8 at_risk,
             COALESCE(sum(stake) FILTER (WHERE status <> 'pending'), 0)::float8 staked,
             COALESCE(sum(payout) FILTER (WHERE status <> 'pending'), 0)::float8 returned
      FROM public.user_slips s WHERE s.user_id = p.id) st ON true
  ) x;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.admin_user_detail(p_uid uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
BEGIN
  PERFORM private.assert_admin();
  RETURN jsonb_build_object(
    'sessions', (SELECT COALESCE(jsonb_agg(row_to_json(s)::jsonb ORDER BY s.started_at DESC), '[]') FROM (SELECT * FROM private.sessions WHERE user_id = p_uid ORDER BY started_at DESC LIMIT 100) s),
    'slips', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'created_at', s.created_at, 'stake', s.stake, 'total_odds', s.total_odds,
                 'status', s.status, 'payout', s.payout, 'settled_at', s.settled_at, 'system', s.system_json IS NOT NULL,
                 'legs', (SELECT jsonb_agg(jsonb_build_object('home', l.home, 'away', l.away, 'market', l.market, 'selection', l.selection, 'odds', l.odds, 'status', l.status, 'kickoff', l.kickoff) ORDER BY l.id) FROM public.user_legs l WHERE l.slip_id = s.id))
                 ORDER BY s.id DESC), '[]') FROM (SELECT * FROM public.user_slips WHERE user_id = p_uid ORDER BY id DESC LIMIT 100) s),
    'comments', (SELECT COALESCE(jsonb_agg(row_to_json(c)::jsonb ORDER BY c.id DESC), '[]') FROM (SELECT id, post_key, parent_ref, body, created_at FROM public.post_comments WHERE user_id = p_uid ORDER BY id DESC LIMIT 100) c),
    'history', (SELECT COALESCE(jsonb_agg(jsonb_build_object('ts', ts, 'equity', equity) ORDER BY ts), '[]') FROM public.user_history WHERE user_id = p_uid),
    'audit', (SELECT COALESCE(jsonb_agg(row_to_json(a)::jsonb ORDER BY a.id DESC), '[]') FROM (SELECT * FROM private.admin_audit WHERE target = p_uid::text ORDER BY id DESC LIMIT 50) a)
  );
END $$;

CREATE OR REPLACE FUNCTION public.admin_sessions(p_limit integer DEFAULT 300) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
BEGIN
  PERFORM private.assert_admin();
  RETURN (SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.last_at DESC), '[]') FROM (
    SELECT s.*, p.username FROM private.sessions s LEFT JOIN public.profiles p ON p.id = s.user_id
    ORDER BY s.last_at DESC LIMIT LEAST(GREATEST(COALESCE(p_limit, 300), 1), 2000)) x);
END $$;

CREATE OR REPLACE FUNCTION public.admin_api(p_days integer DEFAULT 14) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
BEGIN
  PERFORM private.assert_admin();
  p_days := LEAST(GREATEST(COALESCE(p_days, 14), 1), 90);
  RETURN jsonb_build_object(
    'daily', (SELECT COALESCE(jsonb_agg(row_to_json(d)::jsonb ORDER BY d.day, d.service, d.model), '[]') FROM private.api_daily d
              WHERE d.day > (now() AT TIME ZONE 'Europe/Rome')::date - p_days),
    'runs', (SELECT COALESCE(jsonb_agg(row_to_json(r)::jsonb ORDER BY r.ts DESC), '[]') FROM (
              SELECT id, ts, started_at, duration_s, trigger, run_id, ok, error, data FROM private.api_runs ORDER BY ts DESC LIMIT 120) r),
    'events', (SELECT COALESCE(jsonb_agg(row_to_json(e)::jsonb ORDER BY e.id DESC), '[]') FROM (
              SELECT e.*, p.username FROM private.api_events e LEFT JOIN public.profiles p ON p.id = e.user_id ORDER BY e.id DESC LIMIT 150) e)
  );
END $$;

CREATE OR REPLACE FUNCTION public.admin_content(p_limit integer DEFAULT 150) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
BEGIN
  PERFORM private.assert_admin();
  p_limit := LEAST(GREATEST(COALESCE(p_limit, 150), 1), 1000);
  RETURN jsonb_build_object(
    'comments', (SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.id DESC), '[]') FROM (
       SELECT c.id, c.post_key, c.parent_ref, c.body, c.created_at, c.user_id, p.username FROM public.post_comments c JOIN public.profiles p ON p.id = c.user_id ORDER BY c.id DESC LIMIT p_limit) x),
    'shares', (SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.id DESC), '[]') FROM (
       SELECT s.id, s.post_key, s.body, s.created_at, s.user_id, p.username FROM public.post_shares s JOIN public.profiles p ON p.id = s.user_id ORDER BY s.id DESC LIMIT p_limit) x),
    'slips', (SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.id DESC), '[]') FROM (
       SELECT s.id, s.created_at, s.stake::float8 stake, s.total_odds::float8 total_odds, s.status, s.payout::float8 payout, s.user_id, p.username,
              (SELECT count(*) FROM public.user_legs l WHERE l.slip_id = s.id) legs,
              (SELECT count(*) FROM public.user_legs l WHERE l.slip_id = s.id AND l.status = 'pending') legs_pending,
              (SELECT min(kickoff) FROM public.user_legs l WHERE l.slip_id = s.id) first_kickoff,
              (SELECT string_agg(l.home || '-' || l.away || ' ' || l.market || ':' || l.selection, ' · ' ORDER BY l.id) FROM public.user_legs l WHERE l.slip_id = s.id) summary
       FROM public.user_slips s JOIN public.profiles p ON p.id = s.user_id ORDER BY s.id DESC LIMIT p_limit) x),
    'audit', (SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.id DESC), '[]') FROM (
       SELECT a.*, p.username AS admin_name FROM private.admin_audit a LEFT JOIN public.profiles p ON p.id = a.admin_id ORDER BY a.id DESC LIMIT 200) x)
  );
END $$;

-- ---------------------------------------------------------------- azioni manuali
CREATE OR REPLACE FUNCTION public.admin_update_user(p_uid uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE v_pending numeric; v_bank numeric; v_name text;
BEGIN
  PERFORM private.assert_admin();
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_uid) THEN RAISE EXCEPTION 'Persona non trovata'; END IF;
  IF p ? 'username' THEN
    v_name := trim(p->>'username');
    IF char_length(v_name) NOT BETWEEN 2 AND 24 THEN RAISE EXCEPTION 'Il nickname deve avere 2-24 caratteri'; END IF;
    IF EXISTS (SELECT 1 FROM public.profiles WHERE lower(username) = lower(v_name) AND id <> p_uid) THEN RAISE EXCEPTION 'Nickname già in uso'; END IF;
    UPDATE public.profiles SET username = v_name WHERE id = p_uid;
  END IF;
  IF p ? 'color' THEN UPDATE public.profiles SET color = p->>'color' WHERE id = p_uid; END IF;
  IF p ? 'bio' THEN UPDATE public.profiles SET bio = NULLIF(left(trim(p->>'bio'), 160), '') WHERE id = p_uid; END IF;
  IF p ? 'avatar' THEN UPDATE public.profiles SET avatar = NULLIF(p->>'avatar', '') WHERE id = p_uid; END IF;
  IF p ? 'start_bankroll' THEN UPDATE public.profiles SET start_bankroll = round((p->>'start_bankroll')::numeric, 2) WHERE id = p_uid; END IF;
  IF COALESCE((p->>'reset_reloads')::boolean, false) THEN UPDATE public.profiles SET reloads_count = 0, last_reload_at = NULL WHERE id = p_uid; END IF;
  IF p ? 'bankroll' OR p ? 'add_bankroll' THEN
    SELECT bankroll INTO v_bank FROM public.profiles WHERE id = p_uid FOR UPDATE;
    v_bank := CASE WHEN p ? 'bankroll' THEN (p->>'bankroll')::numeric ELSE v_bank + (p->>'add_bankroll')::numeric END;
    IF v_bank < 0 THEN RAISE EXCEPTION 'Il saldo non può essere negativo'; END IF;
    UPDATE public.profiles SET bankroll = round(v_bank, 2) WHERE id = p_uid;
    SELECT COALESCE(sum(stake), 0) INTO v_pending FROM public.user_slips WHERE user_id = p_uid AND status = 'pending';
    INSERT INTO public.user_history(user_id, equity) VALUES (p_uid, round(v_bank + v_pending, 2));
  END IF;
  IF p ? 'note' THEN
    INSERT INTO private.user_meta(user_id, note) VALUES (p_uid, NULLIF(p->>'note', ''))
    ON CONFLICT (user_id) DO UPDATE SET note = EXCLUDED.note;
  END IF;
  PERFORM private.audit('update_user', p_uid::text, p);
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_ban(p_uid uuid, p_banned boolean, p_reason text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
BEGIN
  PERFORM private.assert_admin();
  IF p_uid = auth.uid() THEN RAISE EXCEPTION 'Non puoi sospendere te stesso'; END IF;
  INSERT INTO private.user_meta(user_id, banned_at, ban_reason)
  VALUES (p_uid, CASE WHEN p_banned THEN now() END, CASE WHEN p_banned THEN left(p_reason, 300) END)
  ON CONFLICT (user_id) DO UPDATE SET banned_at = EXCLUDED.banned_at, ban_reason = EXCLUDED.ban_reason;
  PERFORM private.audit(CASE WHEN p_banned THEN 'ban' ELSE 'unban' END, p_uid::text, jsonb_build_object('reason', p_reason));
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.admin_delete_user(p_uid uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public', 'auth' AS $$
DECLARE v_name text;
BEGIN
  PERFORM private.assert_admin();
  IF p_uid = auth.uid() THEN RAISE EXCEPTION 'Non puoi eliminare il tuo account da qui'; END IF;
  SELECT username INTO v_name FROM public.profiles WHERE id = p_uid;
  PERFORM private.audit('delete_user', p_uid::text, jsonb_build_object('username', v_name));
  DELETE FROM auth.users WHERE id = p_uid;
  DELETE FROM public.profiles WHERE id = p_uid;
  RETURN jsonb_build_object('ok', true);
END $$;

-- Annulla una schedina in corso e restituisce la puntata, oppure la chiude a mano come vinta/persa
CREATE OR REPLACE FUNCTION public.admin_settle_slip(p_id bigint, p_status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE s record; v_payout numeric; v_eq numeric;
BEGIN
  PERFORM private.assert_admin();
  IF p_status NOT IN ('void', 'won', 'lost') THEN RAISE EXCEPTION 'Esito non valido'; END IF;
  SELECT * INTO s FROM public.user_slips WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Schedina non trovata'; END IF;
  IF s.status <> 'pending' THEN RAISE EXCEPTION 'La schedina è già chiusa (%)', s.status; END IF;
  v_payout := CASE p_status WHEN 'void' THEN s.stake WHEN 'won' THEN round(s.stake * s.total_odds, 2) ELSE 0 END;
  UPDATE public.user_legs SET status = p_status WHERE slip_id = p_id AND status = 'pending' AND p_status <> 'won';
  UPDATE public.user_legs SET status = 'won' WHERE slip_id = p_id AND status = 'pending' AND p_status = 'won';
  UPDATE public.user_slips SET status = p_status, payout = v_payout, settled_at = now() WHERE id = p_id;
  IF v_payout > 0 THEN UPDATE public.profiles SET bankroll = round(bankroll + v_payout, 2) WHERE id = s.user_id; END IF;
  SELECT round(p.bankroll + COALESCE((SELECT sum(stake) FROM public.user_slips WHERE user_id = p.id AND status = 'pending'), 0), 2)
    INTO v_eq FROM public.profiles p WHERE p.id = s.user_id;
  INSERT INTO public.user_history(user_id, equity) VALUES (s.user_id, v_eq);
  PERFORM private.audit('settle_slip', s.user_id::text, jsonb_build_object('slip_id', p_id, 'status', p_status, 'payout', v_payout));
  RETURN jsonb_build_object('ok', true, 'payout', v_payout);
END $$;

CREATE OR REPLACE FUNCTION public.admin_delete_content(p_kind text, p_id bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE v_row jsonb;
BEGIN
  PERFORM private.assert_admin();
  IF p_kind = 'comment' THEN
    DELETE FROM public.post_comments WHERE id = p_id RETURNING to_jsonb(post_comments.*) INTO v_row;
  ELSIF p_kind = 'share' THEN
    DELETE FROM public.post_shares WHERE id = p_id RETURNING to_jsonb(post_shares.*) INTO v_row;
  ELSE
    RAISE EXCEPTION 'Tipo non valido';
  END IF;
  PERFORM private.audit('delete_' || p_kind, v_row->>'user_id', v_row);
  RETURN jsonb_build_object('ok', v_row IS NOT NULL);
END $$;

-- Notifica di sistema a una persona (p_uid) o a tutti (p_uid NULL)
CREATE OR REPLACE FUNCTION public.admin_notify(p_uid uuid, p_title text, p_body text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE v_n integer;
BEGIN
  PERFORM private.assert_admin();
  IF char_length(trim(COALESCE(p_title, ''))) < 1 THEN RAISE EXCEPTION 'Serve un titolo'; END IF;
  INSERT INTO public.user_notifications(user_id, kind, actor_name, post_key, preview)
  SELECT p.id, 'system', left(trim(p_title), 80), 'system', left(trim(COALESCE(p_body, '')), 300)
  FROM public.profiles p WHERE p_uid IS NULL OR p.id = p_uid;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM private.audit('notify', COALESCE(p_uid::text, 'tutti'), jsonb_build_object('title', p_title, 'body', p_body, 'n', v_n));
  RETURN jsonb_build_object('ok', true, 'sent', v_n);
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_setting(p_key text, p_value jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
BEGIN
  PERFORM private.assert_admin();
  INSERT INTO public.app_settings(key, value, updated_at, updated_by) VALUES (p_key, p_value, now(), auth.uid())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = auth.uid();
  PERFORM private.audit('setting', p_key, jsonb_build_object('value', p_value));
  RETURN jsonb_build_object('ok', true);
END $$;

CREATE OR REPLACE FUNCTION public.admin_log_action(p_action text, p_target text, p_details jsonb) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
BEGIN
  PERFORM private.assert_admin();
  PERFORM private.audit(left(p_action, 40), left(p_target, 80), p_details);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'admin_overview(integer)', 'admin_users()', 'admin_user_detail(uuid)', 'admin_sessions(integer)', 'admin_api(integer)',
    'admin_content(integer)', 'admin_update_user(uuid, jsonb)', 'admin_set_ban(uuid, boolean, text)', 'admin_delete_user(uuid)',
    'admin_settle_slip(bigint, text)', 'admin_delete_content(text, bigint)', 'admin_notify(uuid, text, text)',
    'admin_set_setting(text, jsonb)', 'admin_log_action(text, text, jsonb)']
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM public, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
  END LOOP;
END $$;

REVOKE ALL ON FUNCTION public.setting(text, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.setting(text, jsonb) TO anon, authenticated, service_role;

-- Sicurezza: place_user_slip accetta un p_user_id qualsiasi, quindi la chiama solo la funzione place-slip (service_role)
REVOKE ALL ON FUNCTION public.place_user_slip(uuid, numeric, jsonb, text, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_user_slip(uuid, numeric, jsonb, text, jsonb) TO service_role;
REVOKE ALL ON FUNCTION public.guard_user_actions() FROM public, anon, authenticated;
