-- Audit v2: sicurezza RPC cloud anti-DoS, fix RLS user_follows, classifica periodo utenti nascosti,
-- race condition admin_reset_low_balances, coerenza admin_settle_slip, gol nei primi minuti in record_live_score,
-- username riservato 'leo', guardie parent_ref/place_user_slip, timeout pg_net push_on_notification e indici mancanti.

-- ================================================================== 1) Anti-DoS RPC cloud (verifica segreto prima del bucket condiviso)

CREATE OR REPLACE FUNCTION public.store_llm_key(p_secret text, p_provider text, p_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public', 'extensions' AS $function$
DECLARE
  v_name text;
  v_id uuid;
  v_cur text;
BEGIN
  IF NOT public.verify_cron_secret_raw('cloud_ingest', p_secret) THEN
    PERFORM public.check_rate_limit('cron_fail:store_llm_key', 120, 3600);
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
  IF NOT public.verify_cron_secret_raw('cloud_ingest', p_secret) THEN
    PERFORM public.check_rate_limit('cron_fail:ingest_api_run', 120, 3600);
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
    IF NOT public.verify_cron_secret_raw('cloud_ingest', p_secret) THEN
      PERFORM public.check_rate_limit('cron_fail:report_cooldown', 120, 3600);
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
    IF NOT public.verify_cron_secret_raw('cloud_ingest', p_secret) THEN
      PERFORM public.check_rate_limit('cron_fail:gemini_cooldowns', 120, 3600);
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


-- ================================================================== 2) Policy RLS user_follows (CASE WHEN sicuro contro 22P02)

ALTER POLICY "Lettura pubblica seguaci" ON public.user_follows
  USING (
    public.is_user_visible(follower)
    AND CASE
      WHEN target ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
        THEN public.is_user_visible(target::uuid)
      ELSE true
    END
  );


-- ================================================================== 3) get_period_leaderboard: filtra utenti nascosti

CREATE OR REPLACE FUNCTION public.get_period_leaderboard(p_days integer DEFAULT 7)
 RETURNS TABLE(id uuid, username text, color text, reloads_count integer, n integer, won integer, lost integer,
               staked double precision, returned double precision, profit double precision, roi double precision)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
  SELECT
    p.id, p.username, p.color, p.reloads_count,
    COUNT(s.id)::integer AS n,
    COUNT(s.id) FILTER (WHERE s.status = 'won')::integer AS won,
    COUNT(s.id) FILTER (WHERE s.status = 'lost')::integer AS lost,
    COALESCE(SUM(s.stake), 0)::double precision AS staked,
    COALESCE(SUM(s.payout), 0)::double precision AS returned,
    ROUND(COALESCE(SUM(s.payout - s.stake), 0), 2)::double precision AS profit,
    CASE WHEN COALESCE(SUM(s.stake), 0) > 0
         THEN ROUND(100.0 * SUM(s.payout - s.stake) / SUM(s.stake), 2)::double precision
         ELSE 0.0::double precision END AS roi
  FROM public.profiles p
  JOIN public.user_slips s ON s.user_id = p.id
  WHERE s.status <> 'pending'
    AND public.is_user_visible(p.id)
    AND s.settled_at >= now() - make_interval(days => GREATEST(1, LEAST(p_days, 365)))
  GROUP BY p.id, p.username, p.color, p.reloads_count
  ORDER BY profit DESC, roi DESC, n DESC
  LIMIT 1000;
$function$;


-- ================================================================== 4) admin_reset_low_balances: anti race condition con FOR UPDATE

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

  -- Locka i profili candidati per evitare di sovrascrivere vincite accreditate concorrentemente da settle_ready_slips
  WITH locked AS (
    SELECT p.id, p.username, p.bankroll
    FROM public.profiles p
    LEFT JOIN private.user_meta m ON m.user_id = p.id
    WHERE m.banned_at IS NULL AND p.bankroll < v_target
    FOR UPDATE OF p
  ),
  eligible AS (
    SELECT l.id, l.username,
           l.bankroll + COALESCE((SELECT sum(s.stake) FROM public.user_slips s WHERE s.user_id = l.id AND s.status = 'pending'), 0) AS equity
    FROM locked l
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


-- ================================================================== 5) admin_settle_slip: evita 'won' incoerente con leg perse

CREATE OR REPLACE FUNCTION public.admin_settle_slip(p_id bigint, p_status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE
  s record;
  v_payout numeric(12,2);
  v_eq numeric;
  v_mult numeric;
  v_n integer;
  v_lost integer;
  v_statuses text[];
  v_odds numeric[];
  v_cols jsonb;
  v_col jsonb;
  v_idx_el jsonb;
  v_idx integer;
  v_unit numeric;
  v_col_mult numeric;
  v_col_lost boolean;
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

  IF p_status = 'void' THEN
    v_payout := s.stake;
  ELSIF p_status = 'lost' THEN
    v_payout := 0;
  ELSE
    IF s.system_json IS NOT NULL AND jsonb_typeof(s.system_json->'cols') = 'array' THEN
      SELECT count(*), array_agg(status ORDER BY id ASC), array_agg(odds ORDER BY id ASC)
        INTO v_n, v_statuses, v_odds
        FROM public.user_legs WHERE slip_id = p_id;
      v_cols := s.system_json->'cols';
      v_unit := COALESCE((s.system_json->>'unit_stake')::numeric, s.stake / GREATEST(1, jsonb_array_length(v_cols)));
      v_tot_pay := 0;
      FOR v_col IN SELECT * FROM jsonb_array_elements(v_cols) LOOP
        v_col_mult := 1;
        v_col_lost := false;
        FOR v_idx_el IN SELECT * FROM jsonb_array_elements(v_col) LOOP
          v_idx := (v_idx_el::text)::integer + 1;
          IF v_idx < 1 OR v_idx > v_n OR v_statuses[v_idx] = 'lost' THEN
            v_col_lost := true;
            EXIT;
          ELSIF v_statuses[v_idx] = 'won' THEN
            v_col_mult := v_col_mult * v_odds[v_idx];
          END IF;
        END LOOP;
        IF NOT v_col_lost THEN
          v_tot_pay := v_tot_pay + (v_unit * v_col_mult);
        END IF;
      END LOOP;
      v_payout := round(v_tot_pay, 2);
      IF v_payout <= 0 THEN
        RAISE EXCEPTION 'Impossibile forzare vinta: tutte le colonne del sistema risultano perse';
      END IF;
    ELSE
      SELECT COALESCE(exp(sum(ln(odds)) FILTER (WHERE status = 'won')), 1)
        INTO v_mult
        FROM public.user_legs WHERE slip_id = p_id;
      v_payout := round(s.stake * v_mult, 2);
    END IF;
  END IF;

  UPDATE public.user_slips SET status = p_status, payout = v_payout, settled_at = now() WHERE id = p_id;
  IF v_payout > 0 THEN UPDATE public.profiles SET bankroll = round(bankroll + v_payout, 2) WHERE id = s.user_id; END IF;
  SELECT round(p.bankroll + COALESCE((SELECT sum(stake) FROM public.user_slips WHERE user_id = p.id AND status = 'pending'), 0), 2)
    INTO v_eq FROM public.profiles p WHERE p.id = s.user_id;
  INSERT INTO public.user_history(user_id, equity) VALUES (s.user_id, v_eq);
  PERFORM private.audit('settle_slip', s.user_id::text, jsonb_build_object('slip_id', p_id, 'status', p_status, 'payout', v_payout));
  RETURN jsonb_build_object('ok', true, 'payout', v_payout);
END $$;
REVOKE ALL ON FUNCTION public.admin_settle_slip(bigint, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_settle_slip(bigint, text) TO authenticated, service_role;


-- ================================================================== 6) record_live_score: notifica anche i gol nei primi minuti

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


-- ================================================================== 7) Username riservato 'leo'

CREATE OR REPLACE FUNCTION public.is_reserved_username(p text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT lower(public.norm_username(p)) = ANY (ARRAY[
    'marco','giulia','luca','sofia','andrea','davide','el loco','nonna pina','il conte','ottavio',
    'gennaro','chiara','ettore','tommaso','elena','rocco','aurora','franco','sandro','matteo',
    'ugo','lorenza','nicola','gianna','irene','bruno','vera','leo',
    'combibet','admin','amministratore','agente','agente ia','sistema'])
$$;


-- ================================================================== 8) post_comments_rate_limit: valida formato parent_ref prima del cast

CREATE OR REPLACE FUNCTION public.post_comments_rate_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF (SELECT count(*) FROM public.post_comments WHERE user_id = NEW.user_id AND created_at > now() - interval '1 minute') >= 6
     OR (SELECT count(*) FROM public.post_comments WHERE user_id = NEW.user_id AND created_at > now() - interval '1 day') >= 120 THEN
    RAISE EXCEPTION 'Stai commentando troppo velocemente, riprova tra poco' USING ERRCODE = '54000';
  END IF;
  IF NOT public.valid_post_key(NEW.post_key) THEN
    RAISE EXCEPTION 'Questo post non esiste più' USING ERRCODE = '22023';
  END IF;
  IF NEW.parent_ref LIKE 'u:%' THEN
    IF NEW.parent_ref !~ '^u:[0-9]{1,12}$' OR NOT EXISTS (
        SELECT 1 FROM public.post_comments WHERE id = substring(NEW.parent_ref FROM 3)::bigint AND post_key = NEW.post_key) THEN
      RAISE EXCEPTION 'Il commento a cui rispondi non esiste più' USING ERRCODE = '22023';
    END IF;
  END IF;
  NEW.body := trim(NEW.body);
  NEW.created_at := now();
  RETURN NEW;
END $$;


-- ================================================================== 9) place_user_slip: COALESCE su country e bookmaker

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
  ELSE
    v_raw_odds := round(v_prod, 2);
  END IF;
  IF v_raw_odds <= 1 OR v_raw_odds > 100000 THEN
    RAISE EXCEPTION 'Quota totale non valida (max 100.000)';
  END IF;
  IF round(v_stake * v_raw_odds, 2) > 50000000 THEN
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


-- ================================================================== 10) push_on_notification: timeout 15s + filtro notif_prefs

CREATE OR REPLACE FUNCTION public.push_on_notification()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_secret text;
  v_prefs jsonb;
  v_group text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.push_subscriptions WHERE user_id = NEW.user_id) THEN RETURN NEW; END IF;
  v_group := CASE NEW.kind
    WHEN 'goal' THEN 'goal'
    WHEN 'won' THEN 'result'
    WHEN 'lost' THEN 'result'
    WHEN 'comment' THEN 'comment'
    WHEN 'reply' THEN 'comment'
    WHEN 'mention' THEN 'comment'
    WHEN 'reaction' THEN 'reaction'
    WHEN 'share' THEN 'reaction'
    WHEN 'follow' THEN 'follow'
    WHEN 'system' THEN 'system'
    ELSE ''
  END;
  IF v_group <> '' THEN
    SELECT notif_prefs INTO v_prefs FROM public.profiles WHERE id = NEW.user_id;
    IF v_prefs IS NOT NULL AND (v_prefs->>v_group) = 'false' THEN
      RETURN NEW;
    END IF;
  END IF;
  SELECT decrypted_secret INTO v_secret FROM vault.decrypted_secrets WHERE name = 'combibet_internal';
  PERFORM net.http_post(
    url := 'https://xhlhsiltxykujgsvewlj.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body := jsonb_build_object('id', NEW.id),
    timeout_milliseconds := 15000);
  RETURN NEW;
END;
$function$;


-- ================================================================== 11) Indici compositi mancanti

CREATE INDEX IF NOT EXISTS ix_user_slips_user_created ON public.user_slips (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS ix_post_shares_user_created ON public.post_shares (user_id, created_at DESC);
