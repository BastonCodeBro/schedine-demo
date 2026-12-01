-- Hardening e ottimizzazioni da audit di sicurezza e prestazioni (01/12/2026).
-- 1) Fix Pass-the-Hash sui segreti cloud (hashing SHA-256 lato server) + cifratura chiavi LLM in Supabase Vault.
-- 2) Fix valid_post_key case-insensitive su UUID e validazione esplicita di cm:u:<id>.
-- 3) Copertura completa ban/manutenzione (user_posts, update_my_profile, set_my_bio, set_my_avatar, check_my_ban, is_user_banned).
-- 4) Hardening di track_session (limite payload, whitelist tab e first_touch, guardia ownership sessione).
-- 5) Hardening slip_reactions (solo via RPC con lock + rate limit), rate limit post_shares, colonna read_at su user_notifications,
--    permessi schema private e gemini_cooldowns.
-- 6) Fix bug in place_user_slip, settle_ready_slips, admin_settle_slip, secure_identity_link, notify_on_slip_reaction, record_live_score.
-- 7) Nuovi indici, rimozione indice ridondante, ottimizzazione CTE su admin_overview / admin_extra e p_limit su admin_users.

-- ================================================================== 1) Pass-the-Hash + Vault per chiavi LLM

-- Verifica del segreto grezzo: l'hash SHA-256 viene calcolato sul server, mai accettato dal client.
CREATE OR REPLACE FUNCTION public.verify_cron_secret_raw(p_key text, p_secret text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, private, extensions AS $$
DECLARE
  v_hash text;
BEGIN
  IF p_secret IS NULL OR length(p_secret) = 0 OR length(p_secret) > 512 THEN
    RETURN false;
  END IF;
  v_hash := encode(extensions.digest(p_secret, 'sha256'), 'hex');
  RETURN public.verify_cron_secret(p_key, v_hash);
END $$;
REVOKE ALL ON FUNCTION public.verify_cron_secret_raw(text, text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_cron_secret_raw(text, text) TO service_role;

-- Migrazione delle chiavi LLM eventualmente gia' salvate in chiaro dentro vault.secrets
DO $$
DECLARE
  r record;
  v_id uuid;
  v_name text;
BEGIN
  FOR r IN SELECT provider, api_key FROM private.llm_keys WHERE length(COALESCE(api_key, '')) > 0 LOOP
    v_name := 'llm_key_' || r.provider;
    SELECT id INTO v_id FROM vault.secrets WHERE name = v_name;
    IF v_id IS NULL THEN
      PERFORM vault.create_secret(r.api_key, v_name, 'Chiave API LLM per ' || r.provider);
    ELSE
      PERFORM vault.update_secret(v_id, r.api_key, v_name, 'Chiave API LLM per ' || r.provider);
    END IF;
  END LOOP;
  -- Svuota i valori in chiaro in private.llm_keys
  UPDATE private.llm_keys SET api_key = '', updated_at = now() WHERE api_key <> '';
END $$;

-- Ricrea store_llm_key con p_secret text (rimuovendo la vecchia firma p_hash) e salvataggio in Vault
DROP FUNCTION IF EXISTS public.store_llm_key(text, text, text);
CREATE FUNCTION public.store_llm_key(p_secret text, p_provider text, p_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public', 'extensions' AS $function$
DECLARE
  v_name text;
  v_id uuid;
  v_cur text;
BEGIN
  IF NOT public.check_rate_limit('cron:store_llm_key', 60, 3600) THEN
    RAISE EXCEPTION 'Troppe richieste' USING ERRCODE = '54000';
  END IF;
  IF NOT public.verify_cron_secret_raw('cloud_ingest', p_secret) THEN
    RAISE EXCEPTION 'Non autorizzato' USING ERRCODE = '42501';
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

-- Lettura chiave LLM decifrata dal Vault (solo service_role)
CREATE OR REPLACE FUNCTION public.get_llm_key(p_provider text) RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
  SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'llm_key_' || p_provider LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.get_llm_key(text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_llm_key(text) TO service_role;

-- Ricrea ingest_api_run con p_secret text (rimuovendo la vecchia firma p_hash)
DROP FUNCTION IF EXISTS public.ingest_api_run(text, jsonb);
CREATE FUNCTION public.ingest_api_run(p_secret text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public', 'extensions' AS $function$
DECLARE
  v_day date := (now() AT TIME ZONE 'Europe/Rome')::date;
  k text;
  v jsonb;
  m text;
  mv jsonb;
BEGIN
  IF NOT public.check_rate_limit('cron:ingest_api_run', 60, 3600) THEN
    RAISE EXCEPTION 'Troppe richieste' USING ERRCODE = '54000';
  END IF;
  IF NOT public.verify_cron_secret_raw('cloud_ingest', p_secret) THEN
    RAISE EXCEPTION 'Non autorizzato' USING ERRCODE = '42501';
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

-- Ricrea report_gemini_cooldown con p_secret text (rimuovendo la vecchia firma p_hash)
DROP FUNCTION IF EXISTS public.report_gemini_cooldown(text, timestamptz, text, text, text);
CREATE FUNCTION public.report_gemini_cooldown(
  p_model text,
  p_until timestamptz,
  p_reason text,
  p_source text,
  p_secret text DEFAULT NULL
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public', 'extensions' AS $function$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' THEN
    IF NOT public.check_rate_limit('cron:report_cooldown', 120, 3600) THEN
      RAISE EXCEPTION 'Troppe richieste' USING ERRCODE = '54000';
    END IF;
    IF NOT public.verify_cron_secret_raw('cloud_ingest', p_secret) THEN
      RAISE EXCEPTION 'Non autorizzato' USING ERRCODE = '42501';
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


-- ================================================================== 2) valid_post_key case-insensitive + cm:u:<id>

CREATE OR REPLACE FUNCTION public.valid_post_key(p text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE
    WHEN p IS NULL THEN false
    WHEN p ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:p[0-9]{1,12}$' THEN
      EXISTS (SELECT 1 FROM public.user_posts WHERE id = substring(p FROM ':p([0-9]+)$')::bigint AND user_id = split_part(p, ':', 1)::uuid)
    WHEN p ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]{1,12}$' THEN
      EXISTS (SELECT 1 FROM public.user_slips WHERE id = split_part(p, ':', 2)::bigint AND user_id = split_part(p, ':', 1)::uuid)
    WHEN p ~* '^[0-9a-f]{8}-' THEN false
    WHEN p ~ '^cm:u:[0-9]{1,12}$' THEN
      EXISTS (SELECT 1 FROM public.post_comments WHERE id = substring(p FROM 6)::bigint)
    WHEN p ~ '^cm:u:' THEN false
    ELSE COALESCE(p ~ '^[A-Za-z0-9_.:-]{3,80}$', false)
  END
$$;
REVOKE ALL ON FUNCTION public.valid_post_key(text) FROM public, anon, authenticated;


-- ================================================================== 3) Ban, manutenzione, profili e nickname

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
  IF TG_TABLE_NAME IN ('post_comments', 'post_shares', 'user_posts') AND public.setting('comments_enabled', 'true') = 'false'::jsonb THEN
    RAISE EXCEPTION 'Post, commenti e condivisioni sono momentaneamente sospesi' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.guard_user_actions() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS guard_user_actions ON public.user_posts;
CREATE TRIGGER guard_user_actions BEFORE INSERT ON public.user_posts
  FOR EACH ROW EXECUTE FUNCTION public.guard_user_actions();

-- Controllo leggero dello stato ban (usato dal frontend quando il consenso analytics e' rifiutato)
CREATE OR REPLACE FUNCTION public.check_my_ban() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, private AS $$
  SELECT jsonb_build_object('banned', auth.uid() IS NOT NULL AND private.is_banned(auth.uid()))
$$;
REVOKE ALL ON FUNCTION public.check_my_ban() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.check_my_ban() TO authenticated;

-- Helper server-side (service_role) per Edge Functions (es. chat-sofia)
CREATE OR REPLACE FUNCTION public.is_user_banned(p_uid uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, private AS $$
  SELECT p_uid IS NOT NULL AND private.is_banned(p_uid)
$$;
REVOKE ALL ON FUNCTION public.is_user_banned(uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.is_user_banned(uuid) TO service_role;

-- Profilo: blocco utenti bannati e supporto coerente alle lettere accentate nei nickname
CREATE OR REPLACE FUNCTION public.update_my_profile(p_username text, p_color text) RETURNS json
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'private' AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_name text := public.norm_username(p_username);
  v_color text := COALESCE(p_color, '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Accesso richiesto' USING ERRCODE = '42501';
  END IF;
  IF private.is_banned(v_uid) THEN
    RAISE EXCEPTION 'Account sospeso' USING ERRCODE = '42501';
  END IF;
  IF v_name !~ '^[[:alnum:]À-ÖØ-öø-ÿ _.-]{2,24}$' THEN
    RAISE EXCEPTION 'Il nickname deve avere tra 2 e 24 caratteri validi' USING ERRCODE = '22023';
  END IF;
  IF v_color !~ '^#[0-9a-fA-F]{6}$' THEN
    v_color := '#6366f1';
  END IF;
  BEGIN
    UPDATE public.profiles SET username = v_name, color = v_color WHERE id = v_uid;
  EXCEPTION WHEN unique_violation THEN
    IF SQLERRM LIKE 'Questo nickname%' THEN RAISE EXCEPTION '%', SQLERRM USING ERRCODE = '23505'; END IF;
    RAISE EXCEPTION 'Questo nickname è già in uso, scegline un altro' USING ERRCODE = '23505';
  END;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profilo non trovato' USING ERRCODE = 'P0002';
  END IF;
  RETURN json_build_object('ok', true, 'username', v_name, 'color', v_color);
END;
$function$;
REVOKE ALL ON FUNCTION public.update_my_profile(text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.update_my_profile(text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.username_status(p_name text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v text := public.norm_username(p_name);
BEGIN
  IF v !~ '^[[:alnum:]À-ÖØ-öø-ÿ _.-]{2,24}$' THEN RETURN 'non_valido'; END IF;
  IF public.is_reserved_username(v) THEN RETURN 'agente'; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE lower(username) = lower(v) AND id IS DISTINCT FROM auth.uid()) THEN
    RETURN 'preso';
  END IF;
  RETURN 'ok';
END $$;
REVOKE ALL ON FUNCTION public.username_status(text) FROM public;
GRANT EXECUTE ON FUNCTION public.username_status(text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.set_my_bio(p_bio text) RETURNS json
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'private' AS $$
DECLARE v_uid uuid := auth.uid(); v_bio text := nullif(trim(COALESCE(p_bio, '')), '');
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Accesso richiesto' USING ERRCODE = '42501'; END IF;
  IF private.is_banned(v_uid) THEN RAISE EXCEPTION 'Account sospeso' USING ERRCODE = '42501'; END IF;
  IF v_bio IS NOT NULL AND char_length(v_bio) > 160 THEN v_bio := left(v_bio, 160); END IF;
  UPDATE public.profiles SET bio = v_bio WHERE id = v_uid;
  RETURN json_build_object('ok', true, 'bio', v_bio);
END $$;
REVOKE ALL ON FUNCTION public.set_my_bio(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_my_bio(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.set_my_avatar(p_avatar text) RETURNS json
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'private' AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_av text := trim(COALESCE(p_avatar, ''));
  v_prefix text;
  v_tail text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Accesso richiesto' USING ERRCODE = '42501';
  END IF;
  IF private.is_banned(v_uid) THEN
    RAISE EXCEPTION 'Account sospeso' USING ERRCODE = '42501';
  END IF;
  v_prefix := 'https://xhlhsiltxykujgsvewlj.supabase.co/storage/v1/object/public/avatars/' || v_uid::text || '/';
  IF v_av = '' THEN
    v_av := NULL;
  ELSIF v_av ~ '^preset:[a-z0-9-]{1,32}$' THEN
    NULL;
  ELSIF left(v_av, length(v_prefix)) = v_prefix THEN
    v_tail := substr(v_av, length(v_prefix) + 1);
    IF position('..' IN v_tail) > 0 OR v_tail !~ '^[A-Za-z0-9_.-]{1,64}(\?v=[0-9]{1,16})?$' THEN
      RAISE EXCEPTION 'Avatar non valido' USING ERRCODE = '22023';
    END IF;
  ELSE
    RAISE EXCEPTION 'Avatar non valido' USING ERRCODE = '22023';
  END IF;
  UPDATE public.profiles SET avatar = v_av WHERE id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profilo non trovato' USING ERRCODE = 'P0002';
  END IF;
  RETURN json_build_object('ok', true, 'avatar', v_av);
END;
$function$;
REVOKE ALL ON FUNCTION public.set_my_avatar(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_my_avatar(text) TO authenticated;


-- ================================================================== 4) Hardening track_session

CREATE OR REPLACE FUNCTION public.track_session(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_sid text;
  v_vid text;
  v_tab text;
  v_standalone boolean;
  v_ft jsonb;
  v_dev jsonb;
  v_new boolean := false;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' OR pg_column_size(p) > 4096 THEN
    RETURN jsonb_build_object('ok', false);
  END IF;
  v_sid := left(COALESCE(p->>'sid', ''), 64);
  v_vid := left(COALESCE(p->>'vid', ''), 64);
  IF char_length(v_sid) < 8 OR char_length(v_vid) < 8 THEN
    RETURN jsonb_build_object('ok', false);
  END IF;
  IF NOT public.check_rate_limit('trk:' || v_vid, 240, 3600) THEN
    RETURN jsonb_build_object('ok', false, 'limited', true);
  END IF;

  v_tab := CASE
    WHEN COALESCE(p->>'tab', '') = ANY (ARRAY['dash', 'live', 'play', 'rank', 'chat', 'intel', 'feed', 'me', 'profile'])
    THEN p->>'tab'
    ELSE ''
  END;
  v_standalone := CASE WHEN p->>'standalone' IN ('true', 'false') THEN (p->>'standalone')::boolean ELSE NULL END;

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
      v_standalone, left(p->>'app_ver', 24))
  ON CONFLICT (sid) DO UPDATE SET
      last_at = now(),
      hits = s.hits + 1,
      user_id = COALESCE(v_uid, s.user_id),
      tabs = CASE WHEN v_tab <> '' THEN s.tabs || jsonb_build_object(v_tab, COALESCE((s.tabs->>v_tab)::int, 0) + 1) ELSE s.tabs END,
      country = COALESCE(s.country, EXCLUDED.country),
      region = COALESCE(s.region, EXCLUDED.region),
      city = COALESCE(s.city, EXCLUDED.city),
      isp = COALESCE(s.isp, EXCLUDED.isp)
  WHERE s.visitor_id = EXCLUDED.visitor_id AND (s.user_id IS NULL OR s.user_id = v_uid)
  RETURNING (xmax = 0) INTO v_new;

  v_new := COALESCE(v_new, false);

  IF v_uid IS NOT NULL THEN
    v_ft := CASE
      WHEN jsonb_typeof(p->'first_touch') = 'object' THEN
        jsonb_strip_nulls(jsonb_build_object(
          'utm_source', left(p->'first_touch'->>'utm_source', 60),
          'utm_medium', left(p->'first_touch'->>'utm_medium', 60),
          'utm_campaign', left(p->'first_touch'->>'utm_campaign', 80),
          'ref_host', left(p->'first_touch'->>'ref_host', 80),
          'platform', left(p->'first_touch'->>'platform', 24),
          'landing', left(p->'first_touch'->>'landing', 200)
        ))
      ELSE '{}'::jsonb
    END;
    v_dev := jsonb_strip_nulls(jsonb_build_object(
      'platform', left(p->>'platform', 24), 'os', left(p->>'os', 24), 'os_ver', left(p->>'os_ver', 24),
      'browser', left(p->>'browser', 24), 'device', left(p->>'device', 16), 'model', left(p->>'model', 60),
      'screen', left(p->>'screen', 16), 'lang', left(p->>'lang', 16), 'tz', left(p->>'tz', 48),
      'country', left(upper(p->>'country'), 2), 'region', left(p->>'region', 60), 'city', left(p->>'city', 60),
      'isp', left(p->>'isp', 80), 'standalone', v_standalone, 'app_ver', left(p->>'app_ver', 24)));
    INSERT INTO private.user_meta AS m (user_id, sessions, signup, last_device)
    VALUES (v_uid, 1,
      jsonb_strip_nulls(v_ft || v_dev || jsonb_build_object('at', now())),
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


-- ================================================================== 5) slip_reactions, post_shares, user_notifications, private, gemini_cooldowns

-- Revoca scritture dirette su slip_reactions: si passa solo da set_my_reaction (SECURITY DEFINER + advisory lock + rate limit)
REVOKE INSERT, DELETE ON public.slip_reactions FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_my_reaction(p_key text, p_emoji text) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'private' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_had text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Accedi per reagire' USING ERRCODE = '28000'; END IF;
  IF private.is_banned(v_uid) THEN RAISE EXCEPTION 'Il tuo account è sospeso' USING ERRCODE = '42501'; END IF;
  IF p_key IS NULL OR char_length(p_key) NOT BETWEEN 3 AND 80 THEN
    RAISE EXCEPTION 'Post non valido' USING ERRCODE = '22023';
  END IF;
  IF p_emoji IS NOT NULL AND p_emoji <> '' AND p_emoji <> ALL (ARRAY['like','love','haha','wow','sad','angry']) THEN
    RAISE EXCEPTION 'Reazione non valida' USING ERRCODE = '22023';
  END IF;
  IF NOT public.check_rate_limit('react:' || v_uid::text, 120, 3600) THEN
    RAISE EXCEPTION 'Stai reagendo troppo velocemente, riprova tra poco' USING ERRCODE = '54000';
  END IF;

  -- Serializza i doppi tap concorrenti dello stesso utente sullo stesso post
  PERFORM pg_advisory_xact_lock(hashtext('react:' || v_uid::text), hashtext(p_key));

  SELECT emoji INTO v_had FROM public.slip_reactions WHERE slip_key = p_key AND user_id = v_uid LIMIT 1;
  DELETE FROM public.slip_reactions WHERE slip_key = p_key AND user_id = v_uid;
  IF p_emoji IS NULL OR p_emoji = '' OR v_had IS NOT DISTINCT FROM p_emoji THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.slip_reactions(slip_key, user_id, emoji) VALUES (p_key, v_uid, p_emoji);
  RETURN p_emoji;
END $$;
REVOKE ALL ON FUNCTION public.set_my_reaction(text, text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_my_reaction(text, text) TO authenticated;

-- Rate limit su post_shares
CREATE OR REPLACE FUNCTION public.post_shares_rate_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF (SELECT count(*) FROM public.post_shares WHERE user_id = NEW.user_id AND created_at > now() - interval '1 hour') >= 20
     OR (SELECT count(*) FROM public.post_shares WHERE user_id = NEW.user_id AND created_at > now() - interval '1 day') >= 80 THEN
    RAISE EXCEPTION 'Stai condividendo troppo velocemente, riprova tra poco' USING ERRCODE = '54000';
  END IF;
  IF NEW.body IS NOT NULL THEN
    NEW.body := NULLIF(btrim(NEW.body), '');
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.post_shares_rate_limit() FROM public, anon, authenticated;
DROP TRIGGER IF EXISTS post_shares_rate_limit ON public.post_shares;
CREATE TRIGGER post_shares_rate_limit BEFORE INSERT ON public.post_shares
  FOR EACH ROW EXECUTE FUNCTION public.post_shares_rate_limit();

-- user_notifications: authenticated puo' aggiornare solo read_at
REVOKE UPDATE ON public.user_notifications FROM authenticated;
GRANT UPDATE (read_at) ON public.user_notifications TO authenticated;

-- Permessi schema private e gemini_cooldowns
REVOKE ALL ON SCHEMA private FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.gemini_cooldowns() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.gemini_cooldowns() TO authenticated, service_role;


-- ================================================================== 6) Fix bug core (schedine, identity link, notifiche, live score)

-- place_user_slip: tetto quota totale (100.000) e vincita potenziale (50.000.000 €)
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
REVOKE ALL ON FUNCTION public.place_user_slip(uuid, numeric, jsonb, text, jsonb) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.place_user_slip(uuid, numeric, jsonb, text, jsonb) TO service_role;

-- settle_ready_slips: isolamento errori per singola schedina + allineamento regola sistemi (void_cols vs won_cols)
CREATE OR REPLACE FUNCTION public.settle_ready_slips() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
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
        v_unit := COALESCE((s.system_json->>'unit_stake')::numeric, s.stake / GREATEST(1, v_n_cols));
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
        INSERT INTO public.user_notifications (user_id, kind, post_key, actor_name, preview)
        VALUES (s.user_id, v_status, s.user_id::text || ':' || s.id,
                CASE WHEN v_status = 'won' THEN '🏆 Schedina vinta!' ELSE 'Schedina persa' END,
                CASE WHEN v_status = 'won'
                     THEN 'Hai vinto ' || replace(to_char(v_payout, 'FM999999990.00'), '.', ',') || ' € con la schedina #' || v_num || ': sono già nel tuo saldo.'
                     ELSE 'La schedina #' || v_num || ' non è andata. Ritenta!' END)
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
REVOKE ALL ON FUNCTION public.settle_ready_slips() FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.settle_ready_slips() TO service_role;

-- admin_settle_slip: calcola v_payout sulle user_legs effettive (escludendo le leg void)
CREATE OR REPLACE FUNCTION public.admin_settle_slip(p_id bigint, p_status text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE
  s record;
  v_payout numeric(12,2);
  v_eq numeric;
  v_mult numeric;
  v_n integer;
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

-- secure_identity_link: azzera password/sessioni solo se l'account email NON era confermato
CREATE OR REPLACE FUNCTION public.secure_identity_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.provider = 'email' THEN RETURN NEW; END IF;
  IF EXISTS (
    SELECT 1 FROM auth.identities i
    JOIN auth.users u ON u.id = i.user_id
    WHERE i.user_id = NEW.user_id
      AND i.provider = 'email'
      AND i.id <> NEW.id
      AND u.email_confirmed_at IS NULL
  ) THEN
    UPDATE auth.users SET encrypted_password = '' WHERE id = NEW.user_id AND email_confirmed_at IS NULL;
    DELETE FROM auth.refresh_tokens WHERE user_id = NEW.user_id::text;
    DELETE FROM auth.sessions WHERE user_id = NEW.user_id;
    RAISE LOG 'secure_identity_link: password annullata e sessioni chiuse per % (email non confermata)', NEW.user_id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.secure_identity_link() FROM public, anon, authenticated;

-- notify_on_slip_reaction: anteprima commento con plain_mentions
CREATE OR REPLACE FUNCTION public.notify_on_slip_reaction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_actor record;
  v_owner uuid;
  v_post text := NEW.slip_key;
  v_ref text := NULL;
  v_prev text := NULL;
BEGIN
  IF NEW.slip_key ~ '^cm:u:[0-9]{1,12}$' THEN
    SELECT c.user_id, c.post_key, left(public.plain_mentions(c.body), 140) INTO v_owner, v_post, v_prev
      FROM public.post_comments c WHERE c.id = substring(NEW.slip_key FROM 6)::bigint;
    v_ref := substring(NEW.slip_key FROM 4);
  ELSIF NEW.slip_key LIKE 'cm:%' THEN
    RETURN NEW;
  ELSE
    v_owner := public.try_post_owner_uuid(NEW.slip_key);
  END IF;
  IF v_owner IS NULL OR v_owner = NEW.user_id THEN RETURN NEW; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_owner) THEN RETURN NEW; END IF;
  IF EXISTS (
    SELECT 1 FROM public.user_notifications
    WHERE user_id = v_owner AND actor_id = NEW.user_id AND kind = 'reaction'
      AND post_key = v_post AND COALESCE(ref, '') = COALESCE(v_ref, '')
      AND created_at > now() - interval '10 minutes'
  ) THEN
    RETURN NEW;
  END IF;
  SELECT username, avatar, color INTO v_actor FROM public.profiles WHERE id = NEW.user_id;
  INSERT INTO public.user_notifications(user_id, kind, actor_id, actor_name, actor_avatar, actor_color, post_key, emoji, ref, preview)
  VALUES (v_owner, 'reaction', NEW.user_id, COALESCE(v_actor.username, 'Giocatore'), v_actor.avatar, v_actor.color, v_post, NEW.emoji, v_ref, v_prev);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.notify_on_slip_reaction() FROM public, anon, authenticated;

-- record_live_score: incrementa v_n solo se l'insert ha inserito davvero una riga
CREATE OR REPLACE FUNCTION public.record_live_score(p_event_id text, p_h integer, p_a integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'private' AS $function$
DECLARE
  v_ph integer;
  v_pa integer;
  v_had boolean;
  v_n integer := 0;
  r record;
  v_scorer text;
BEGIN
  IF p_event_id IS NULL OR p_h IS NULL OR p_a IS NULL THEN RETURN 0; END IF;
  SELECT h, a INTO v_ph, v_pa FROM private.live_scores WHERE event_id = p_event_id;
  v_had := FOUND;
  INSERT INTO private.live_scores (event_id, h, a, updated_at) VALUES (p_event_id, p_h, p_a, now())
    ON CONFLICT (event_id) DO UPDATE SET h = EXCLUDED.h, a = EXCLUDED.a, updated_at = now();
  IF NOT v_had OR (p_h + p_a) <= (v_ph + v_pa) THEN RETURN 0; END IF;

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


-- ================================================================== 7) Indici e ottimizzazione RPC admin

CREATE INDEX IF NOT EXISTS ix_user_slips_pending ON public.user_slips (user_id, id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS ix_user_legs_event_pending ON public.user_legs (event_id, slip_id) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS ix_user_slips_settled ON public.user_slips (settled_at DESC) WHERE status <> 'pending';
CREATE INDEX IF NOT EXISTS sessions_last_at_idx ON private.sessions (last_at DESC);
CREATE INDEX IF NOT EXISTS post_comments_user_created_idx ON public.post_comments (user_id, created_at DESC);
DROP INDEX IF EXISTS public.ix_slip_reactions_key;

-- admin_overview: by_day con CTE GROUP BY sargable (al posto delle 6 subquery per giorno)
CREATE OR REPLACE FUNCTION public.admin_overview(p_days integer DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE
  v_from timestamptz;
  v_today_rome date := (now() AT TIME ZONE 'Europe/Rome')::date;
  v_day_from date;
  v_day_ts timestamptz;
  r jsonb;
BEGIN
  PERFORM private.assert_admin();
  p_days := LEAST(GREATEST(COALESCE(p_days, 30), 1), 365);
  v_from := now() - make_interval(days => p_days);
  v_day_from := v_today_rome - (p_days - 1);
  v_day_ts := (v_day_from::timestamp AT TIME ZONE 'Europe/Rome');

  WITH s AS (SELECT * FROM private.sessions WHERE started_at >= v_from),
       who AS (SELECT COALESCE(user_id::text, visitor_id) AS k, user_id, started_at, last_at
               FROM private.sessions WHERE last_at > now() - interval '30 days'),
       days AS (SELECT g::date AS d FROM generate_series(v_day_from, v_today_rome, interval '1 day') g),
       d_su AS (SELECT (created_at AT TIME ZONE 'Europe/Rome')::date AS d, count(*) AS n
                FROM public.profiles WHERE created_at >= v_day_ts GROUP BY 1),
       d_act AS (SELECT (last_at AT TIME ZONE 'Europe/Rome')::date AS d,
                        count(DISTINCT visitor_id) AS vi,
                        count(DISTINCT user_id) FILTER (WHERE user_id IS NOT NULL) AS us
                 FROM private.sessions WHERE last_at >= v_day_ts GROUP BY 1),
       d_se AS (SELECT (started_at AT TIME ZONE 'Europe/Rome')::date AS d, count(*) AS n
                FROM private.sessions WHERE started_at >= v_day_ts GROUP BY 1),
       d_sl AS (SELECT (created_at AT TIME ZONE 'Europe/Rome')::date AS d, count(*) AS n
                FROM public.user_slips WHERE created_at >= v_day_ts GROUP BY 1),
       d_co AS (SELECT (created_at AT TIME ZONE 'Europe/Rome')::date AS d, count(*) AS n
                FROM public.post_comments WHERE created_at >= v_day_ts GROUP BY 1)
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
    'by_day', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                  'd', days.d,
                  'signups', COALESCE(d_su.n, 0),
                  'visitors', COALESCE(d_act.vi, 0),
                  'users', COALESCE(d_act.us, 0),
                  'sessions', COALESCE(d_se.n, 0),
                  'slips', COALESCE(d_sl.n, 0),
                  'comments', COALESCE(d_co.n, 0)) ORDER BY days.d), '[]')
               FROM days
               LEFT JOIN d_su ON d_su.d = days.d
               LEFT JOIN d_act ON d_act.d = days.d
               LEFT JOIN d_se ON d_se.d = days.d
               LEFT JOIN d_sl ON d_sl.d = days.d
               LEFT JOIN d_co ON d_co.d = days.d),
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
REVOKE ALL ON FUNCTION public.admin_overview(integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_overview(integer) TO authenticated, service_role;

-- admin_extra: top_users con CTE pre-aggregate + stato chiavi LLM letto da vault.secrets
CREATE OR REPLACE FUNCTION public.admin_extra(p_days integer DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE
  v_from timestamptz;
  r jsonb;
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  PERFORM private.assert_admin();
  p_days := LEAST(GREATEST(COALESCE(p_days, 30), 1), 365);
  v_from := now() - make_interval(days => p_days);

  WITH
    tu_sess AS (
      SELECT user_id, count(*) AS sessions, COALESCE(sum(hits), 0) AS hits,
             COALESCE(sum(extract(epoch FROM last_at - started_at)), 0)::int AS seconds
      FROM private.sessions WHERE user_id IS NOT NULL AND started_at >= v_from GROUP BY user_id
    ),
    tu_slips AS (
      SELECT user_id, count(*) AS slips
      FROM public.user_slips WHERE created_at >= v_from GROUP BY user_id
    ),
    tu_comm AS (
      SELECT user_id, count(*) AS comments
      FROM public.post_comments WHERE created_at >= v_from GROUP BY user_id
    ),
    tu_posts AS (
      SELECT user_id, count(*) AS posts
      FROM public.user_posts WHERE created_at >= v_from GROUP BY user_id
    ),
    tu_react AS (
      SELECT user_id, count(*) AS reactions
      FROM public.slip_reactions WHERE created_at >= v_from GROUP BY user_id
    )
  SELECT jsonb_build_object(
    'agents_people', (SELECT COALESCE(jsonb_object_agg(k, v), '{}'::jsonb) FROM (
        SELECT k, jsonb_build_object(
          'comments', COALESCE(sum(c), 0), 'commenters', COALESCE(max(cu), 0), 'reactions', COALESCE(sum(re), 0),
          'followers', COALESCE(sum(fo), 0), 'shares', COALESCE(sum(sh), 0), 'last', max(la)) v
        FROM (
          SELECT private.post_owner(post_key) k, count(*) c, count(DISTINCT user_id) cu, 0 re, 0 fo, 0 sh, max(created_at) la
            FROM public.post_comments GROUP BY 1
          UNION ALL
          SELECT private.post_owner(slip_key), 0, 0, count(*), 0, 0, max(created_at) FROM public.slip_reactions GROUP BY 1
          UNION ALL
          SELECT target, 0, 0, 0, count(*), 0, max(created_at) FROM public.user_follows GROUP BY 1
          UNION ALL
          SELECT private.post_owner(post_key), 0, 0, 0, 0, count(*), max(created_at) FROM public.post_shares GROUP BY 1
        ) x WHERE k !~ uuid_re AND k ~ '^[a-z]{2,12}$' AND k NOT IN ('audio', 'daily')
        GROUP BY k) y),
    'people_posts', jsonb_build_object(
      'total', (SELECT count(*) FROM public.user_posts),
      'period', (SELECT count(*) FROM public.user_posts WHERE created_at >= v_from),
      'authors', (SELECT count(DISTINCT user_id) FROM public.user_posts WHERE created_at >= v_from),
      'recent', (SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.id DESC), '[]') FROM (
          SELECT p.id, p.user_id, p.body, p.created_at, pr.username,
                 (SELECT count(*) FROM public.post_comments c WHERE c.post_key IN ('p:' || p.id, p.user_id || ':p' || p.id)) AS comments
          FROM public.user_posts p JOIN public.profiles pr ON pr.id = p.user_id ORDER BY p.id DESC LIMIT 150) x)),
    'push', jsonb_build_object(
      'devices', (SELECT count(*) FROM public.push_subscriptions),
      'users', (SELECT count(DISTINCT user_id) FROM public.push_subscriptions),
      'new_7d', (SELECT count(*) FROM public.push_subscriptions WHERE created_at > now() - interval '7 days'),
      'by_type', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', k, 'n', n) ORDER BY n DESC), '[]') FROM (
          SELECT CASE WHEN endpoint LIKE 'fcm:%' THEN 'App Android (FCM)'
                      WHEN endpoint LIKE '%apple.com%' THEN 'iPhone/Safari'
                      WHEN endpoint LIKE '%mozilla%' THEN 'Firefox'
                      WHEN endpoint LIKE '%windows.com%' OR endpoint LIKE '%notify.windows%' THEN 'Edge'
                      ELSE 'Chrome / web' END k, count(*) n
          FROM public.push_subscriptions GROUP BY 1) x),
      'pct_users', (SELECT round(100.0 * count(DISTINCT s.user_id) / NULLIF((SELECT count(*) FROM public.profiles), 0), 1) FROM public.push_subscriptions s)),
    'notifications', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', kind, 'n', n, 'read_pct', rp) ORDER BY n DESC), '[]') FROM (
        SELECT kind, count(*) n, round(100.0 * count(*) FILTER (WHERE read_at IS NOT NULL) / NULLIF(count(*), 0), 1) rp
        FROM public.user_notifications WHERE created_at >= v_from GROUP BY 1) x),
    'cooldowns', (SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.until DESC), '[]') FROM (
        SELECT model, until, reason, source, updated_at FROM private.gemini_cooldowns WHERE until > now() - interval '1 day') x),
    'llm_keys', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                   'provider', substring(name FROM '^llm_key_(.+)$'),
                   'present', COALESCE(length(secret), 0) > 0,
                   'updated_at', updated_at) ORDER BY name), '[]')
                 FROM vault.secrets WHERE name LIKE 'llm_key_%'),
    'top_users', (SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.score DESC), '[]') FROM (
        SELECT p.id, p.username, p.color, p.avatar,
               COALESCE(ts.sessions, 0) AS sessions,
               COALESCE(ts.hits, 0) AS hits,
               COALESCE(ts.seconds, 0) AS seconds,
               COALESCE(sl.slips, 0) AS slips,
               COALESCE(cm.comments, 0) AS comments,
               COALESCE(po.posts, 0) AS posts,
               COALESCE(re.reactions, 0) AS reactions,
               COALESCE(ts.sessions, 0) + 3 * COALESCE(sl.slips, 0)
                 + 2 * COALESCE(cm.comments, 0) + 2 * COALESCE(po.posts, 0) AS score
        FROM public.profiles p
        LEFT JOIN tu_sess ts ON ts.user_id = p.id
        LEFT JOIN tu_slips sl ON sl.user_id = p.id
        LEFT JOIN tu_comm cm ON cm.user_id = p.id
        LEFT JOIN tu_posts po ON po.user_id = p.id
        LEFT JOIN tu_react re ON re.user_id = p.id
        ORDER BY score DESC LIMIT 15) x),
    'cohorts', (SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.week DESC), '[]') FROM (
        SELECT date_trunc('week', p.created_at AT TIME ZONE 'Europe/Rome')::date AS week, count(*) AS users,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM private.sessions s WHERE s.user_id = p.id
                    AND s.last_at >= p.created_at + interval '1 day' AND s.last_at < p.created_at + interval '8 days')) AS w1,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM private.sessions s WHERE s.user_id = p.id
                    AND s.last_at >= p.created_at + interval '8 days' AND s.last_at < p.created_at + interval '15 days')) AS w2,
               count(*) FILTER (WHERE EXISTS (SELECT 1 FROM private.sessions s WHERE s.user_id = p.id
                    AND s.last_at >= p.created_at + interval '22 days' AND s.last_at < p.created_at + interval '36 days')) AS w4,
               bool_and(p.created_at < now() - interval '8 days') AS w1_ready,
               bool_and(p.created_at < now() - interval '15 days') AS w2_ready,
               bool_and(p.created_at < now() - interval '36 days') AS w4_ready
        FROM public.profiles p WHERE p.created_at > now() - interval '12 weeks' GROUP BY 1) x),
    'follows', jsonb_build_object(
      'people_to_agents', (SELECT count(*) FROM public.user_follows WHERE target !~ uuid_re),
      'people_to_people', (SELECT count(*) FROM public.user_follows WHERE target ~ uuid_re),
      'period', (SELECT count(*) FROM public.user_follows WHERE created_at >= v_from))
  ) INTO r;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.admin_extra(integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_extra(integer) TO authenticated, service_role;

-- admin_users: parametro opzionale p_limit (droppando prima la firma a 0 argomenti per evitare ambiguita')
DROP FUNCTION IF EXISTS public.admin_users();
CREATE OR REPLACE FUNCTION public.admin_users(p_limit integer DEFAULT 500) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE
  v_lim integer := LEAST(GREATEST(COALESCE(p_limit, 500), 1), 2000);
  r jsonb;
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
    FROM (SELECT * FROM public.profiles ORDER BY created_at DESC LIMIT v_lim) p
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
REVOKE ALL ON FUNCTION public.admin_users(integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_users(integer) TO authenticated, service_role;
