-- Audit v3 (26/12/2026):
-- 1) Helper solo-lettura is_rate_limited, revoke_signup_ticket, live_pending_soccer_events
-- 2) Hardening rate-limit/anti-brute-force sulle 5 RPC cloud (pre-check prima di verify_cron_secret_raw + sleep 0.5s su fail)
-- 3) admin_reset_low_balances: lock ordinato FOR UPDATE separato prima della CTE di calcolo equity (anti MVCC/EPQ race)
-- 4) admin_settle_slip: ricalcolo esatto colonne/stato sui sistemi anche quando p_status='lost' o tutte void
-- 5) settle_ready_slips: unit_stake esatto (s.stake / n_cols) + notifiche chiare per rimborso/pareggio e parziale
-- 6) admin_overview: allineamento conteggio 'void' con payout = stake
-- 7) get_user_clv: check is_user_visible (fix RLS bypass) + validazione size/range in update_user_closing_lines
-- 8) record_live_score: pg_advisory_xact_lock per evento
-- 9) place_user_slip: cap 50M€ sul prodotto esatto (o max_payout dei sistemi)
-- 10) private.report_health_alert (finestra 120 min) e private.cloud_watchdog (v_last IS NULL)

-- ================================================================== 1) Nuovi helper RPC

CREATE OR REPLACE FUNCTION public.is_rate_limited(
  p_bucket text,
  p_limit integer,
  p_window_sec integer
) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'private', 'public'
AS $function$
  SELECT COALESCE(
    (SELECT rl.hits >= GREATEST(1, p_limit)
       AND rl.window_start > now() - make_interval(secs => GREATEST(1, p_window_sec))
     FROM private.rate_limits rl
     WHERE rl.bucket = p_bucket),
    false
  );
$function$;
REVOKE ALL ON FUNCTION public.is_rate_limited(text, integer, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_rate_limited(text, integer, integer) TO service_role;

CREATE OR REPLACE FUNCTION public.revoke_signup_ticket(p_email text) RETURNS void
LANGUAGE sql SECURITY DEFINER
SET search_path TO 'private', 'public'
AS $function$
  DELETE FROM private.signup_tickets
  WHERE lower(email) = lower(trim(COALESCE(p_email, '')));
$function$;
REVOKE ALL ON FUNCTION public.revoke_signup_ticket(text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_signup_ticket(text) TO service_role;

CREATE OR REPLACE FUNCTION public.live_pending_soccer_events(
  p_from timestamptz,
  p_to timestamptz
) RETURNS TABLE(event_id text, kickoff timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path TO 'public'
AS $function$
  SELECT l.event_id, MIN(l.kickoff) AS kickoff
  FROM public.user_legs l
  JOIN public.user_slips s ON s.id = l.slip_id
  WHERE l.status = 'pending'
    AND s.status = 'pending'
    AND l.kickoff >= p_from
    AND l.kickoff <= p_to
  GROUP BY l.event_id
  ORDER BY MIN(l.kickoff) ASC
  LIMIT 500;
$function$;
REVOKE ALL ON FUNCTION public.live_pending_soccer_events(timestamptz, timestamptz) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.live_pending_soccer_events(timestamptz, timestamptz) TO service_role;


-- ================================================================== 2) Hardening RPC cloud (anti-brute-force)

CREATE OR REPLACE FUNCTION public.store_llm_key(p_secret text, p_provider text, p_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public', 'extensions' AS $function$
DECLARE
  v_name text;
  v_id uuid;
  v_cur text;
BEGIN
  IF public.is_rate_limited('cron_fail:store_llm_key', 120, 3600) THEN
    RAISE EXCEPTION 'Troppe richieste' USING ERRCODE = '54000';
  END IF;
  IF NOT public.verify_cron_secret_raw('cloud_ingest', p_secret) THEN
    PERFORM pg_sleep(0.5);
    RAISE EXCEPTION 'Non autorizzato' USING ERRCODE = '42501';
  END IF;
  IF NOT public.check_rate_limit('cron_ok:store_llm_key', 60, 3600) THEN
    RAISE EXCEPTION 'Troppe richieste' USING ERRCODE = '54000';
  END IF;
  IF p_provider NOT IN ('openrouter', 'groq', 'nvidia') OR char_length(COALESCE(p_key, '')) < 10 OR char_length(p_key) > 300 THEN
    RAISE EXCEPTION 'Dati non validi';
  END IF;
  v_name := 'llm_key_' || p_provider;
  SELECT id, decrypted_secret INTO v_id, v_cur FROM vault.decrypted_secrets WHERE name = v_name;
  IF v_id IS NULL THEN
    PERFORM vault.create_secret(p_key, v_name, 'Chiave API LLM per ' || p_provider);
  ELSIF v_cur IS DISTINCT FROM p_key THEN
    PERFORM vault.update_secret(v_id, p_key, v_name, 'Chiave API LLM per ' || p_provider);
  END IF;
  INSERT INTO private.llm_keys(provider, api_key, updated_at) VALUES (p_provider, '', now())
  ON CONFLICT (provider) DO UPDATE SET api_key = '', updated_at = now();
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.store_llm_key(text, text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.store_llm_key(text, text, text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.ingest_api_run(p_secret text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public', 'extensions' AS $function$
DECLARE
  v_day date := (now() AT TIME ZONE 'Europe/Rome')::date;
  k text;
  v jsonb;
  m text;
  mv jsonb;
BEGIN
  IF public.is_rate_limited('cron_fail:ingest_api_run', 120, 3600) THEN
    RAISE EXCEPTION 'Troppe richieste' USING ERRCODE = '54000';
  END IF;
  IF NOT public.verify_cron_secret_raw('cloud_ingest', p_secret) THEN
    PERFORM pg_sleep(0.5);
    RAISE EXCEPTION 'Non autorizzato' USING ERRCODE = '42501';
  END IF;
  IF NOT public.check_rate_limit('cron_ok:ingest_api_run', 60, 3600) THEN
    RAISE EXCEPTION 'Troppe richieste' USING ERRCODE = '54000';
  END IF;
  IF pg_column_size(p) > 300000 THEN
    RAISE EXCEPTION 'Dati troppo grandi';
  END IF;
  INSERT INTO private.api_runs(started_at, duration_s, trigger, run_id, ok, error, data)
  VALUES ((p->>'started_at')::timestamptz, (p->>'duration_s')::numeric, left(p->>'trigger', 40), left(p->>'run_id', 40),
          COALESCE((p->>'ok')::boolean, true), left(p->>'error', 2000), p);
  FOR k, v IN SELECT * FROM jsonb_each(COALESCE(p->'services', '{}'::jsonb)) LOOP
    IF k <> 'gemini' AND NOT (COALESCE(p->'llm', '{}'::jsonb) ? k) THEN
      PERFORM private.add_daily(v_day, 'cloud', k, '', v);
    END IF;
  END LOOP;
  FOR k, v IN SELECT * FROM jsonb_each(COALESCE(p->'gemini', '{}'::jsonb)) LOOP
    PERFORM private.add_daily(v_day, 'cloud', 'gemini', k, v);
  END LOOP;
  FOR k, v IN SELECT * FROM jsonb_each(COALESCE(p->'llm', '{}'::jsonb)) LOOP
    FOR m, mv IN SELECT * FROM jsonb_each(COALESCE(v, '{}'::jsonb)) LOOP
      PERFORM private.add_daily(v_day, 'cloud', left(k, 40), left(m, 120), mv);
    END LOOP;
  END LOOP;
  DELETE FROM private.api_runs WHERE ts < now() - interval '30 days';
  DELETE FROM private.api_events WHERE ts < now() - interval '60 days';
  DELETE FROM private.sessions WHERE started_at < now() - interval '365 days';
  -- un avviso che non parte non deve far perdere il riepilogo del giro
  BEGIN
    IF jsonb_typeof(p->'health'->'alerts') = 'array' THEN
      PERFORM private.report_health_alert(a->>'code', a->>'title', a->>'detail')
      FROM jsonb_array_elements(p->'health'->'alerts') a
      WHERE a->>'level' = 'crit' AND COALESCE(a->>'code', '') <> '';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'avvisi di guasto non inviati: %', SQLERRM;
  END;
  RETURN jsonb_build_object('ok', true);
END $function$;
REVOKE ALL ON FUNCTION public.ingest_api_run(text, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.ingest_api_run(text, jsonb) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.report_gemini_cooldown(
  p_model text,
  p_until timestamptz,
  p_reason text,
  p_source text,
  p_secret text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public', 'extensions' AS $function$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    IF public.is_rate_limited('cron_fail:report_cooldown', 120, 3600) THEN
      RAISE EXCEPTION 'Troppe richieste' USING ERRCODE = '54000';
    END IF;
    IF NOT public.verify_cron_secret_raw('cloud_ingest', p_secret) THEN
      PERFORM pg_sleep(0.5);
      RAISE EXCEPTION 'Non autorizzato' USING ERRCODE = '42501';
    END IF;
    IF NOT public.check_rate_limit('cron_ok:report_cooldown', 120, 3600) THEN
      RAISE EXCEPTION 'Troppe richieste' USING ERRCODE = '54000';
    END IF;
  END IF;
  IF p_model IS NULL OR length(p_model) > 80 THEN
    RETURN;
  END IF;
  IF p_until <= now() THEN
    DELETE FROM private.gemini_cooldowns WHERE model = p_model;
    RETURN;
  END IF;
  p_until := LEAST(p_until, now() + interval '30 hours');
  INSERT INTO private.gemini_cooldowns(model, until, reason, source, updated_at)
  VALUES (p_model, p_until, left(p_reason, 60), left(p_source, 40), now())
  ON CONFLICT (model) DO UPDATE
    SET until = GREATEST(CASE WHEN private.gemini_cooldowns.until > now() THEN private.gemini_cooldowns.until END, EXCLUDED.until),
        reason = CASE WHEN EXCLUDED.until >= private.gemini_cooldowns.until THEN EXCLUDED.reason ELSE private.gemini_cooldowns.reason END,
        source = EXCLUDED.source, updated_at = now();
  DELETE FROM private.gemini_cooldowns WHERE until < now() - interval '2 days';
END $function$;
REVOKE ALL ON FUNCTION public.report_gemini_cooldown(text, timestamptz, text, text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.report_gemini_cooldown(text, timestamptz, text, text, text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.gemini_cooldowns(p_secret text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public', 'extensions'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') NOT IN ('authenticated', 'service_role') THEN
    IF public.is_rate_limited('cron_fail:gemini_cooldowns', 120, 3600) THEN
      RAISE EXCEPTION 'Troppe richieste' USING ERRCODE = '54000';
    END IF;
    IF NOT public.verify_cron_secret_raw('cloud_ingest', p_secret) THEN
      PERFORM pg_sleep(0.5);
      RAISE EXCEPTION 'Non autorizzato' USING ERRCODE = '42501';
    END IF;
    IF NOT public.check_rate_limit('cron_ok:gemini_cooldowns', 120, 3600) THEN
      RAISE EXCEPTION 'Troppe richieste' USING ERRCODE = '54000';
    END IF;
  END IF;
  RETURN (
    SELECT COALESCE(
      jsonb_object_agg(
        model,
        jsonb_build_object('until', extract(epoch FROM until), 'reason', reason, 'source', source)
      ),
      '{}'::jsonb
    )
    FROM private.gemini_cooldowns
    WHERE until > now()
  );
END $function$;
REVOKE ALL ON FUNCTION public.gemini_cooldowns(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gemini_cooldowns(text) TO anon, authenticated, service_role;


-- ================================================================== 3) admin_reset_low_balances (lock separato anti-race)

CREATE OR REPLACE FUNCTION public.admin_reset_low_balances(p_below numeric, p_to numeric, p_notify boolean default true,
                                                           p_dry_run boolean default false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'private', 'public'
AS $function$
DECLARE
  v_n integer := 0;
  v_list jsonb;
  v_target numeric(12,2);
BEGIN
  PERFORM private.assert_admin();
  IF p_below IS NULL OR p_to IS NULL OR p_below <= 0 OR p_to <= 0 OR p_to > 100000 THEN
    RAISE EXCEPTION 'Valori non validi';
  END IF;
  v_target := round(p_to, 2);

  IF p_dry_run THEN
    WITH eq AS (
      SELECT p.id, p.username, p.bankroll,
             p.bankroll + COALESCE((SELECT sum(s.stake) FROM public.user_slips s WHERE s.user_id = p.id AND s.status = 'pending'), 0) AS equity
      FROM public.profiles p
      LEFT JOIN private.user_meta m ON m.user_id = p.id
      WHERE m.banned_at IS NULL
    )
    SELECT COALESCE(jsonb_agg(jsonb_build_object('id', id, 'username', username, 'equity', round(equity, 2)) ORDER BY equity), '[]'::jsonb)
    INTO v_list FROM eq WHERE equity < p_below AND bankroll < v_target;
    RETURN jsonb_build_object('ok', true, 'n', jsonb_array_length(v_list), 'users', v_list, 'dry_run', true);
  END IF;

  -- Acquisisce il lock ordinato in uno statement separato prima del calcolo equity (evita race MVCC/EPQ)
  PERFORM 1
  FROM public.profiles p
  LEFT JOIN private.user_meta m ON m.user_id = p.id
  WHERE m.banned_at IS NULL AND p.bankroll < v_target
  ORDER BY p.id
  FOR UPDATE OF p;

  WITH eligible AS (
    SELECT p.id, p.username, p.bankroll,
           p.bankroll + COALESCE((SELECT sum(s.stake) FROM public.user_slips s WHERE s.user_id = p.id AND s.status = 'pending'), 0) AS equity
    FROM public.profiles p
    LEFT JOIN private.user_meta m ON m.user_id = p.id
    WHERE m.banned_at IS NULL AND p.bankroll < v_target
  ),
  updated AS (
    UPDATE public.profiles p
    SET bankroll = v_target
    FROM eligible e
    WHERE p.id = e.id AND e.equity < p_below AND p.bankroll < v_target
    RETURNING p.id, p.username, round(e.equity, 2) AS equity
  )
  SELECT COALESCE(jsonb_agg(jsonb_build_object('id', id, 'username', username, 'equity', equity) ORDER BY equity), '[]'::jsonb)
  INTO v_list FROM updated;

  v_n := jsonb_array_length(v_list);
  IF v_n = 0 THEN
    RETURN jsonb_build_object('ok', true, 'n', 0, 'users', v_list);
  END IF;

  INSERT INTO public.user_history(user_id, equity)
  SELECT p.id, round(p.bankroll + COALESCE((SELECT sum(s.stake) FROM public.user_slips s WHERE s.user_id = p.id AND s.status = 'pending'), 0), 2)
  FROM public.profiles p
  WHERE p.id IN (SELECT (x->>'id')::uuid FROM jsonb_array_elements(v_list) x);

  IF p_notify THEN
    INSERT INTO public.user_notifications(user_id, kind, actor_name, post_key, preview)
    SELECT (x->>'id')::uuid, 'system', 'Crediti ripristinati', 'system',
           'Ti abbiamo ricaricato il saldo a € ' || to_char(v_target, 'FM999G999D00') || ': buon divertimento!'
    FROM jsonb_array_elements(v_list) x;
  END IF;

  PERFORM private.audit('reset_low_balances', 'tutti', jsonb_build_object('below', p_below, 'to', v_target, 'n', v_n, 'notify', p_notify));
  RETURN jsonb_build_object('ok', true, 'n', v_n, 'users', v_list);
END $function$;
REVOKE ALL ON FUNCTION public.admin_reset_low_balances(numeric, numeric, boolean, boolean) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_reset_low_balances(numeric, numeric, boolean, boolean) TO authenticated;


-- ================================================================== 4) admin_settle_slip (ricalcolo esatto sistemi)

CREATE OR REPLACE FUNCTION public.admin_settle_slip(p_id bigint, p_status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE
  s record;
  v_final_status text;
  v_payout numeric(12,2);
  v_eq numeric;
  v_mult numeric;
  v_n integer;
  v_lost integer;
  v_void integer;
  v_statuses text[];
  v_odds numeric[];
  v_cols jsonb;
  v_col jsonb;
  v_idx_el jsonb;
  v_idx integer;
  v_n_cols integer;
  v_unit numeric;
  v_col_mult numeric;
  v_col_lost boolean;
  v_col_all_void boolean;
  v_won_cols integer;
  v_void_cols integer;
  v_tot_pay numeric;
BEGIN
  PERFORM private.assert_admin();
  IF p_status NOT IN ('void', 'won', 'lost') THEN RAISE EXCEPTION 'Esito non valido'; END IF;
  SELECT * INTO s FROM public.user_slips WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Schedina non trovata'; END IF;
  IF s.status <> 'pending' THEN RAISE EXCEPTION 'La schedina è già chiusa (%)', s.status; END IF;

  IF p_status = 'won' AND s.system_json IS NULL THEN
    SELECT count(*) INTO v_lost FROM public.user_legs WHERE slip_id = p_id AND status = 'lost';
    IF v_lost > 0 THEN
      RAISE EXCEPTION 'Impossibile forzare vinta: esistono selezioni già perse';
    END IF;
  END IF;

  UPDATE public.user_legs SET status = p_status WHERE slip_id = p_id AND status = 'pending';
  v_final_status := p_status;

  IF p_status = 'void' THEN
    v_payout := s.stake;
  ELSIF s.system_json IS NOT NULL AND jsonb_typeof(s.system_json->'cols') = 'array' THEN
    -- Sui sistemi ricalcoliamo sempre dalle colonne (cosi' le colonne gia' vinte pagano anche se le pendenti perdono)
    SELECT count(*), count(*) FILTER (WHERE status = 'void'),
           array_agg(status ORDER BY id ASC), array_agg(odds ORDER BY id ASC)
      INTO v_n, v_void, v_statuses, v_odds
      FROM public.user_legs WHERE slip_id = p_id;
    v_cols := s.system_json->'cols';
    v_n_cols := jsonb_array_length(v_cols);
    v_unit := s.stake / GREATEST(1, v_n_cols);
    v_tot_pay := 0;
    v_won_cols := 0;
    v_void_cols := 0;
    FOR v_col IN SELECT * FROM jsonb_array_elements(v_cols) LOOP
      v_col_mult := 1;
      v_col_lost := false;
      v_col_all_void := true;
      FOR v_idx_el IN SELECT * FROM jsonb_array_elements(v_col) LOOP
        v_idx := (v_idx_el::text)::integer + 1;
        IF v_idx < 1 OR v_idx > v_n OR v_statuses[v_idx] = 'lost' THEN
          v_col_lost := true;
          v_col_all_void := false;
          EXIT;
        ELSIF v_statuses[v_idx] = 'won' THEN
          v_col_mult := v_col_mult * v_odds[v_idx];
          v_col_all_void := false;
        END IF;
      END LOOP;
      IF NOT v_col_lost THEN
        IF v_col_all_void THEN
          v_tot_pay := v_tot_pay + v_unit;
          v_void_cols := v_void_cols + 1;
        ELSE
          v_tot_pay := v_tot_pay + (v_unit * v_col_mult);
          v_won_cols := v_won_cols + 1;
        END IF;
      END IF;
    END LOOP;
    v_payout := round(v_tot_pay, 2);
    IF p_status = 'won' AND v_won_cols = 0 AND v_void_cols < v_n_cols THEN
      RAISE EXCEPTION 'Impossibile forzare vinta: tutte le colonne del sistema risultano perse';
    END IF;
    IF v_won_cols = 0 AND v_void_cols = v_n_cols THEN
      v_final_status := 'void';
    ELSIF v_won_cols = 0 THEN
      v_final_status := 'lost';
    ELSE
      v_final_status := 'won';
    END IF;
  ELSIF p_status = 'lost' THEN
    v_payout := 0;
  ELSE
    SELECT count(*), count(*) FILTER (WHERE status = 'void'),
           COALESCE(exp(sum(ln(odds)) FILTER (WHERE status = 'won')), 1)
      INTO v_n, v_void, v_mult
      FROM public.user_legs WHERE slip_id = p_id;
    IF v_void = v_n AND v_n > 0 THEN
      v_final_status := 'void';
      v_payout := s.stake;
    ELSE
      v_payout := round(s.stake * v_mult, 2);
    END IF;
  END IF;

  UPDATE public.user_slips SET status = v_final_status, payout = v_payout, settled_at = now() WHERE id = p_id;
  IF v_payout > 0 THEN UPDATE public.profiles SET bankroll = round(bankroll + v_payout, 2) WHERE id = s.user_id; END IF;
  SELECT round(p.bankroll + COALESCE((SELECT sum(stake) FROM public.user_slips WHERE user_id = p.id AND status = 'pending'), 0), 2)
    INTO v_eq FROM public.profiles p WHERE p.id = s.user_id;
  INSERT INTO public.user_history(user_id, equity) VALUES (s.user_id, v_eq);
  PERFORM private.audit('settle_slip', s.user_id::text, jsonb_build_object('slip_id', p_id, 'status', v_final_status, 'payout', v_payout));
  RETURN jsonb_build_object('ok', true, 'status', v_final_status, 'payout', v_payout);
END $$;
REVOKE ALL ON FUNCTION public.admin_settle_slip(bigint, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_settle_slip(bigint, text) TO authenticated, service_role;


-- ================================================================== 5) settle_ready_slips (unit_stake esatto + notifiche chiare)

CREATE OR REPLACE FUNCTION public.settle_ready_slips()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  s record;
  v_n integer;
  v_lost integer;
  v_void integer;
  v_mult numeric;
  v_status text;
  v_payout numeric(12,2);
  v_count integer := 0;
  v_eq numeric(12,2);
  v_statuses text[];
  v_odds numeric[];
  v_cols jsonb;
  v_col jsonb;
  v_idx_el jsonb;
  v_idx integer;
  v_unit numeric;
  v_col_mult numeric;
  v_col_lost boolean;
  v_col_all_void boolean;
  v_tot_pay numeric;
  v_won_cols integer;
  v_void_cols integer;
  v_n_cols integer;
  v_num text;
  v_title text;
  v_text text;
BEGIN
  FOR s IN
    SELECT sl.id, sl.user_id, sl.stake, sl.system_json
    FROM public.user_slips sl
    WHERE sl.status = 'pending'
      AND (NOT EXISTS (SELECT 1 FROM public.user_legs l WHERE l.slip_id = sl.id AND l.status = 'pending')
           OR (sl.system_json IS NULL
               AND EXISTS (SELECT 1 FROM public.user_legs l WHERE l.slip_id = sl.id AND l.status = 'lost')))
    FOR UPDATE
  LOOP
    BEGIN
      SELECT count(*),
             count(*) FILTER (WHERE status = 'lost'),
             count(*) FILTER (WHERE status = 'void'),
             COALESCE(exp(sum(ln(odds)) FILTER (WHERE status = 'won')), 1),
             array_agg(status ORDER BY id ASC),
             array_agg(odds ORDER BY id ASC)
        INTO v_n, v_lost, v_void, v_mult, v_statuses, v_odds
        FROM public.user_legs WHERE slip_id = s.id;

      IF v_void = v_n AND v_n > 0 THEN
        v_status := 'void';
        v_payout := s.stake;
      ELSIF s.system_json IS NOT NULL AND jsonb_typeof(s.system_json->'cols') = 'array' THEN
        v_cols := s.system_json->'cols';
        v_n_cols := jsonb_array_length(v_cols);
        v_unit := s.stake / GREATEST(1, v_n_cols);
        v_tot_pay := 0;
        v_won_cols := 0;
        v_void_cols := 0;
        FOR v_col IN SELECT * FROM jsonb_array_elements(v_cols)
        LOOP
          v_col_mult := 1;
          v_col_lost := false;
          v_col_all_void := true;
          FOR v_idx_el IN SELECT * FROM jsonb_array_elements(v_col)
          LOOP
            v_idx := (v_idx_el::text)::integer + 1;
            IF v_idx < 1 OR v_idx > v_n OR v_statuses[v_idx] = 'lost' THEN
              v_col_lost := true;
              v_col_all_void := false;
              EXIT;
            ELSIF v_statuses[v_idx] = 'won' THEN
              v_col_mult := v_col_mult * v_odds[v_idx];
              v_col_all_void := false;
            END IF;
          END LOOP;
          IF NOT v_col_lost THEN
            IF v_col_all_void THEN
              v_tot_pay := v_tot_pay + v_unit;
              v_void_cols := v_void_cols + 1;
            ELSE
              v_tot_pay := v_tot_pay + (v_unit * v_col_mult);
              v_won_cols := v_won_cols + 1;
            END IF;
          END IF;
        END LOOP;
        v_payout := round(v_tot_pay, 2);
        IF v_won_cols = 0 AND v_void_cols = v_n_cols THEN
          v_status := 'void';
        ELSIF v_won_cols = 0 AND v_void_cols < v_n_cols THEN
          v_status := 'lost';
        ELSE
          v_status := 'won';
        END IF;
      ELSE
        IF v_lost > 0 THEN
          v_status := 'lost';
          v_payout := 0;
        ELSE
          v_status := 'won';
          v_payout := round(s.stake * v_mult, 2);
        END IF;
      END IF;

      UPDATE public.user_slips SET status = v_status, payout = v_payout, settled_at = now() WHERE id = s.id;

      IF v_payout > 0 THEN
        UPDATE public.profiles SET bankroll = round(bankroll + v_payout, 2) WHERE id = s.user_id;
      END IF;

      SELECT round(p.bankroll + COALESCE((SELECT sum(stake) FROM public.user_slips WHERE user_id = p.id AND status = 'pending'), 0), 2)
        INTO v_eq FROM public.profiles p WHERE p.id = s.user_id;
      INSERT INTO public.user_history (user_id, equity) VALUES (s.user_id, v_eq);

      v_num := lpad(s.id::text, 4, '0');
      IF v_status IN ('won', 'lost') THEN
        IF v_status = 'won' AND v_payout < s.stake THEN
          v_title := '🟠 Sistema vinto in parte';
          v_text := 'La schedina #' || v_num || ' ha incassato '
            || replace(to_char(v_payout, 'FM999999990.00'), '.', ',') || ' € su '
            || replace(to_char(s.stake, 'FM999999990.00'), '.', ',') || ' € giocati: in perdita di '
            || replace(to_char(s.stake - v_payout, 'FM999999990.00'), '.', ',') || ' €.';
        ELSIF v_status = 'won' AND v_payout = s.stake THEN
          v_title := '↩️ Schedina in pareggio';
          v_text := 'La schedina #' || v_num || ' ti ha rimborsato esattamente '
            || replace(to_char(v_payout, 'FM999999990.00'), '.', ',') || ' €.';
        ELSIF v_status = 'won' THEN
          v_title := '🏆 Schedina vinta!';
          v_text := 'Hai vinto ' || replace(to_char(v_payout, 'FM999999990.00'), '.', ',') || ' € con la schedina #' || v_num
            || ' (+' || replace(to_char(v_payout - s.stake, 'FM999999990.00'), '.', ',') || ' € netti): sono già nel tuo saldo.';
        ELSIF v_payout > 0 THEN
          v_title := '🟠 Sistema con rimborso parziale';
          v_text := 'La schedina #' || v_num || ' ha rimborsato '
            || replace(to_char(v_payout, 'FM999999990.00'), '.', ',') || ' € su '
            || replace(to_char(s.stake, 'FM999999990.00'), '.', ',') || ' € giocati.';
        ELSE
          v_title := 'Schedina persa';
          v_text := 'La schedina #' || v_num || ' non è andata. Ritenta!';
        END IF;
        INSERT INTO public.user_notifications (user_id, kind, post_key, actor_name, preview)
        VALUES (s.user_id, v_status, s.user_id::text || ':' || s.id, v_title, v_text)
        ON CONFLICT DO NOTHING;
      END IF;
      v_count := v_count + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'settle_ready_slips slip %: %', s.id, SQLERRM;
    END;
  END LOOP;
  RETURN v_count;
END;
$function$;


-- ================================================================== 6) admin_overview ('void' allineato con payout = stake)

DO $mig$
DECLARE
  v_def text;
  v_old text := $a$'void', (SELECT count(*) FROM public.user_slips WHERE status = 'void'),$a$;
  v_new text := $a$'void', (SELECT count(*) FROM public.user_slips WHERE status = 'void' OR (status = 'won' AND payout = stake)),$a$;
BEGIN
  SELECT pg_get_functiondef(p.oid) INTO v_def
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public' AND p.proname = 'admin_overview';
  IF v_def IS NOT NULL AND strpos(v_def, v_new) = 0 AND strpos(v_def, v_old) > 0 THEN
    EXECUTE replace(v_def, v_old, v_new);
  END IF;
END
$mig$;


-- ================================================================== 7) CLV: visibilita' utente e validazione payload

CREATE OR REPLACE FUNCTION public.update_user_closing_lines(p_secret text, p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'private', 'public', 'extensions'
AS $function$
DECLARE
  v_updated integer := 0;
BEGIN
  IF public.is_rate_limited('cron_fail:user_clv', 120, 3600) THEN
    RAISE EXCEPTION 'Troppe richieste' USING ERRCODE = '54000';
  END IF;
  IF NOT public.verify_cron_secret_raw('cloud_ingest', p_secret) THEN
    PERFORM pg_sleep(0.5);
    RAISE EXCEPTION 'Non autorizzato' USING ERRCODE = '42501';
  END IF;
  IF NOT public.check_rate_limit('cron_ok:user_clv', 60, 3600) THEN
    RAISE EXCEPTION 'Troppe richieste' USING ERRCODE = '54000';
  END IF;

  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RETURN 0;
  END IF;
  IF pg_column_size(p_rows) > 300000 THEN
    RAISE EXCEPTION 'Dati troppo grandi';
  END IF;

  WITH src AS (
    SELECT
      (r->>'event_id')::text AS event_id,
      (r->>'market')::text AS market,
      (r->>'selection')::text AS selection,
      (r->>'close_odds')::numeric(10,2) AS close_odds,
      (r->>'close_prob')::numeric(6,4) AS close_prob
    FROM jsonb_array_elements(p_rows) AS r
    WHERE r ? 'event_id' AND r ? 'market' AND r ? 'selection'
      AND (r->>'close_odds') IS NOT NULL
      AND (r->>'close_odds')::numeric > 1.0
      AND (r->>'close_odds')::numeric <= 500.0
      AND ((r->>'close_prob') IS NULL OR ((r->>'close_prob')::numeric >= 0 AND (r->>'close_prob')::numeric <= 1))
  )
  UPDATE public.user_legs ul
  SET close_odds = src.close_odds,
      close_prob = src.close_prob
  FROM src
  WHERE ul.status = 'pending'
    AND NOT ul.estimated
    AND coalesce(ul.bookmaker, '') <> 'Stima (modello)'
    AND ul.event_id = src.event_id
    AND ul.market = src.market
    AND ul.selection = src.selection;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$function$;
REVOKE ALL ON FUNCTION public.update_user_closing_lines(text, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.update_user_closing_lines(text, jsonb) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_user_clv(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'private', 'public', 'extensions'
AS $function$
DECLARE
  v_n integer := 0;
  v_clv numeric := NULL;
BEGIN
  IF p_user_id IS NULL OR NOT public.is_user_visible(p_user_id) THEN
    RETURN NULL;
  END IF;
  SELECT
    count(*)::integer,
    round((avg((ul.odds / ul.close_odds) - 1.0) * 100.0)::numeric, 2)
  INTO v_n, v_clv
  FROM public.user_legs ul
  JOIN public.user_slips us ON us.id = ul.slip_id
  WHERE us.user_id = p_user_id
    AND ul.close_odds IS NOT NULL
    AND ul.close_odds > 1.0
    AND ul.odds > 1.0
    AND NOT ul.estimated
    AND coalesce(ul.bookmaker, '') <> 'Stima (modello)';

  RETURN jsonb_build_object('clv', v_clv, 'n', coalesce(v_n, 0));
END;
$function$;
REVOKE ALL ON FUNCTION public.get_user_clv(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.get_user_clv(uuid) TO anon, authenticated, service_role;


-- ================================================================== 8) record_live_score (advisory lock per evento)

CREATE OR REPLACE FUNCTION public.record_live_score(p_event_id text, p_h integer, p_a integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'private' AS $function$
DECLARE
  v_ph integer;
  v_pa integer;
  v_had boolean;
  v_recent_ko boolean := false;
  v_n integer := 0;
  r record;
  v_scorer text;
BEGIN
  IF p_event_id IS NULL OR p_h IS NULL OR p_a IS NULL THEN RETURN 0; END IF;
  PERFORM pg_advisory_xact_lock(hashtext('live:' || p_event_id));
  SELECT h, a INTO v_ph, v_pa FROM private.live_scores WHERE event_id = p_event_id;
  v_had := FOUND;
  INSERT INTO private.live_scores (event_id, h, a, updated_at) VALUES (p_event_id, p_h, p_a, now())
    ON CONFLICT (event_id) DO UPDATE SET h = EXCLUDED.h, a = EXCLUDED.a, updated_at = now();

  IF NOT v_had THEN
    IF (p_h + p_a) <= 0 THEN RETURN 0; END IF;
    SELECT EXISTS (
      SELECT 1 FROM public.user_legs
      WHERE event_id = p_event_id AND status = 'pending'
        AND kickoff >= now() - interval '35 minutes'
    ) INTO v_recent_ko;
    IF NOT v_recent_ko THEN RETURN 0; END IF;
    v_ph := 0;
    v_pa := 0;
  ELSIF (p_h + p_a) <= (v_ph + v_pa) THEN
    RETURN 0;
  END IF;

  FOR r IN
    SELECT DISTINCT ON (s.user_id) s.user_id, l.home, l.away, l.market_label, l.selection
    FROM public.user_legs l JOIN public.user_slips s ON s.id = l.slip_id
    WHERE l.event_id = p_event_id AND l.status = 'pending' AND s.status = 'pending'
    ORDER BY s.user_id, s.id DESC
  LOOP
    v_scorer := CASE WHEN p_h > v_ph AND p_a = v_pa THEN r.home
                     WHEN p_a > v_pa AND p_h = v_ph THEN r.away
                     ELSE r.home || ' – ' || r.away END;
    INSERT INTO public.user_notifications (user_id, kind, post_key, actor_name, preview)
    VALUES (r.user_id, 'goal', 'goal:' || p_event_id || ':' || p_h || '-' || p_a,
            '⚽ Gol ' || v_scorer || '!',
            r.home || ' ' || p_h || '–' || p_a || ' ' || r.away || ' · La tua giocata: '
              || trim(COALESCE(r.market_label, '') || ' ' || COALESCE(r.selection, '')))
    ON CONFLICT DO NOTHING;
    IF FOUND THEN
      v_n := v_n + 1;
    END IF;
  END LOOP;
  DELETE FROM private.live_scores WHERE updated_at < now() - interval '2 days';
  RETURN v_n;
END;
$function$;
REVOKE ALL ON FUNCTION public.record_live_score(text, integer, integer) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_live_score(text, integer, integer) TO service_role;


-- ================================================================== 9) place_user_slip (cap 50M€ sul prodotto esatto)

CREATE OR REPLACE FUNCTION public.place_user_slip(
  p_user_id uuid,
  p_stake numeric,
  p_legs jsonb,
  p_note text DEFAULT NULL::text,
  p_system_json jsonb DEFAULT NULL::jsonb
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_bankroll numeric(12,2);
  v_stake numeric(12,2);
  v_raw_odds numeric;
  v_total_odds numeric(12,4) := 1;
  v_prod numeric := 1;
  v_pot_max numeric;
  v_leg jsonb;
  v_leg_odds numeric;
  v_slip_id bigint;
  v_new_bankroll numeric(12,2);
  v_at_risk numeric(12,2);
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
    IF p_system_json IS NULL AND v_prod > 100000 THEN
      RAISE EXCEPTION 'Quota totale massima superata (max 100.000)';
    END IF;
  END LOOP;
  IF p_system_json IS NOT NULL THEN
    v_raw_odds := round(COALESCE((p_system_json->>'effective_odds')::numeric, 0), 2);
    v_pot_max := COALESCE((p_system_json->>'max_payout')::numeric, v_stake * v_raw_odds);
  ELSE
    v_raw_odds := round(v_prod, 2);
    v_pot_max := v_stake * v_prod;
  END IF;
  IF v_raw_odds <= 1 OR v_raw_odds > 100000 THEN
    RAISE EXCEPTION 'Quota totale non valida (max 100.000)';
  END IF;
  IF round(v_pot_max, 2) > 50000000 THEN
    RAISE EXCEPTION 'Vincita potenziale massima superata (max 50.000.000 €)';
  END IF;
  v_total_odds := v_raw_odds;
  INSERT INTO public.user_slips (user_id, stake, total_odds, status, payout, note, system_json)
  VALUES (p_user_id, v_stake, v_total_odds, 'pending', 0, NULLIF(trim(COALESCE(p_note, '')), ''), p_system_json)
  RETURNING id INTO v_slip_id;
  INSERT INTO public.user_legs (slip_id, event_id, home, away, league, country, kickoff, market, market_label, selection, odds, bookmaker, estimated, status)
  SELECT v_slip_id, x->>'event_id', x->>'home', x->>'away', COALESCE(x->>'league', ''), COALESCE(x->>'country', ''), (x->>'kickoff')::timestamptz,
         x->>'market', COALESCE(x->>'market_label', x->>'market'), x->>'selection', (x->>'odds')::numeric(10,2), COALESCE(x->>'bookmaker', ''),
         COALESCE((x->>'estimated')::boolean, false), 'pending'
  FROM jsonb_array_elements(p_legs) AS x;
  v_new_bankroll := round(v_bankroll - v_stake, 2);
  UPDATE public.profiles SET bankroll = v_new_bankroll WHERE id = p_user_id;
  SELECT COALESCE(SUM(stake), 0) INTO v_at_risk FROM public.user_slips WHERE user_id = p_user_id AND status = 'pending';
  INSERT INTO public.user_history (user_id, equity) VALUES (p_user_id, round(v_new_bankroll + v_at_risk, 2));
  RETURN jsonb_build_object('slip_id', v_slip_id, 'bankroll', v_new_bankroll::float8, 'total_odds', v_total_odds::float8);
END;
$function$;
REVOKE ALL ON FUNCTION public.place_user_slip(uuid, numeric, jsonb, text, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_user_slip(uuid, numeric, jsonb, text, jsonb) TO service_role;


-- ================================================================== 10) report_health_alert & cloud_watchdog

CREATE OR REPLACE FUNCTION private.report_health_alert(p_code text, p_title text, p_detail text, p_after interval default '90 minutes')
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
DECLARE
  v private.health_alerts;
BEGIN
  INSERT INTO private.health_alerts AS h (code) VALUES (left(p_code, 60))
  ON CONFLICT (code) DO UPDATE
    SET first_seen = CASE WHEN h.last_seen < now() - interval '120 minutes' THEN now() ELSE h.first_seen END,
        last_seen = now()
  RETURNING * INTO v;
  IF now() - v.first_seen < p_after OR v.sent_at > now() - interval '24 hours' THEN
    RETURN false;
  END IF;
  INSERT INTO public.user_notifications(user_id, kind, actor_name, post_key, preview)
  SELECT a.user_id, 'system', left('⚠️ ' || coalesce(nullif(trim(p_title), ''), p_code), 80), 'system', left(coalesce(p_detail, ''), 300)
  FROM private.admins a JOIN public.profiles p ON p.id = a.user_id;
  UPDATE private.health_alerts SET sent_at = now() WHERE code = v.code;
  RETURN true;
END;
$function$;
REVOKE ALL ON FUNCTION private.report_health_alert(text, text, text, interval) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION private.cloud_watchdog()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
DECLARE
  v_last timestamptz := (SELECT max(ts) FROM private.api_runs);
BEGIN
  IF v_last IS NULL THEN
    PERFORM private.report_health_alert(
      'cloud_stopped',
      'Nessun giro cloud registrato',
      'La tabella api_runs è vuota: verifica il Worker Cloudflare e il workflow GitHub Actions.',
      interval '90 minutes'
    );
  ELSIF v_last < now() - interval '2 hours' THEN
    PERFORM private.report_health_alert(
      'cloud_stopped',
      'Il giro nel cloud è fermo',
      'Ultimo giro finito alle ' || to_char(v_last AT TIME ZONE 'Europe/Rome', 'HH24:MI "del" DD/MM') || ': schedine e risultati non si aggiornano.',
      interval '0'
    );
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION private.cloud_watchdog() FROM public, anon, authenticated;
