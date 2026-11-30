-- Dashboard admin, seconda versione: interazioni delle persone con gli agenti IA, post delle persone,
-- dispositivi con le notifiche push, notifiche per tipo, pause condivise dei modelli Gemini,
-- chiavi IA di riserva (solo se presenti, mai il valore), utenti piu' attivi e coorti di ritorno.

-- Chiave di un post/schedina -> autore ("value:143" -> value, "st:broker:17959" -> broker, "<uuid>:7" -> uuid)
CREATE OR REPLACE FUNCTION private.post_owner(p_key text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = '' AS $$
  SELECT CASE WHEN split_part(p_key, ':', 1) IN ('st', 'upd', 'sha', 'p') THEN split_part(p_key, ':', 2)
              ELSE split_part(p_key, ':', 1) END
$$;

CREATE OR REPLACE FUNCTION public.admin_extra(p_days integer DEFAULT 30) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE v_from timestamptz; r jsonb;
  uuid_re constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  PERFORM private.assert_admin();
  p_days := LEAST(GREATEST(COALESCE(p_days, 30), 1), 365);
  v_from := now() - make_interval(days => p_days);
  SELECT jsonb_build_object(
    -- quanto le persone interagiscono con ogni agente IA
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
    -- post scritti dalle persone (stile Facebook)
    'people_posts', jsonb_build_object(
      'total', (SELECT count(*) FROM public.user_posts),
      'period', (SELECT count(*) FROM public.user_posts WHERE created_at >= v_from),
      'authors', (SELECT count(DISTINCT user_id) FROM public.user_posts WHERE created_at >= v_from),
      'recent', (SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.id DESC), '[]') FROM (
          SELECT p.id, p.user_id, p.body, p.created_at, pr.username,
                 (SELECT count(*) FROM public.post_comments c WHERE c.post_key IN ('p:' || p.id, p.user_id || ':p' || p.id)) AS comments
          FROM public.user_posts p JOIN public.profiles pr ON pr.id = p.user_id ORDER BY p.id DESC LIMIT 150) x)),
    -- dispositivi con le notifiche push attive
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
    -- notifiche in-app per tipo nel periodo
    'notifications', (SELECT COALESCE(jsonb_agg(jsonb_build_object('k', kind, 'n', n, 'read_pct', rp) ORDER BY n DESC), '[]') FROM (
        SELECT kind, count(*) n, round(100.0 * count(*) FILTER (WHERE read_at IS NOT NULL) / NULLIF(count(*), 0), 1) rp
        FROM public.user_notifications WHERE created_at >= v_from GROUP BY 1) x),
    -- pause dei modelli Gemini condivise tra giro nel cloud e chat (ultime 24 ore)
    'cooldowns', (SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.until DESC), '[]') FROM (
        SELECT model, until, reason, source, updated_at FROM private.gemini_cooldowns WHERE until > now() - interval '1 day') x),
    -- chiavi delle IA di riserva: solo se ci sono e quando sono state aggiornate
    'llm_keys', (SELECT COALESCE(jsonb_agg(jsonb_build_object('provider', provider, 'present', COALESCE(length(api_key), 0) > 0, 'updated_at', updated_at)), '[]')
                 FROM private.llm_keys),
    -- le persone piu' attive nel periodo
    'top_users', (SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.score DESC), '[]') FROM (
        SELECT p.id, p.username, p.color, p.avatar,
               (SELECT count(*) FROM private.sessions s WHERE s.user_id = p.id AND s.started_at >= v_from) sessions,
               (SELECT COALESCE(sum(hits), 0) FROM private.sessions s WHERE s.user_id = p.id AND s.started_at >= v_from) hits,
               (SELECT COALESCE(sum(extract(epoch FROM last_at - started_at)), 0)::int FROM private.sessions s WHERE s.user_id = p.id AND s.started_at >= v_from) seconds,
               (SELECT count(*) FROM public.user_slips s WHERE s.user_id = p.id AND s.created_at >= v_from) slips,
               (SELECT count(*) FROM public.post_comments c WHERE c.user_id = p.id AND c.created_at >= v_from) comments,
               (SELECT count(*) FROM public.user_posts c WHERE c.user_id = p.id AND c.created_at >= v_from) posts,
               (SELECT count(*) FROM public.slip_reactions c WHERE c.user_id = p.id AND c.created_at >= v_from) reactions,
               (SELECT count(*) FROM private.sessions s WHERE s.user_id = p.id AND s.started_at >= v_from)
                 + 3 * (SELECT count(*) FROM public.user_slips s WHERE s.user_id = p.id AND s.created_at >= v_from)
                 + 2 * (SELECT count(*) FROM public.post_comments c WHERE c.user_id = p.id AND c.created_at >= v_from)
                 + 2 * (SELECT count(*) FROM public.user_posts c WHERE c.user_id = p.id AND c.created_at >= v_from) AS score
        FROM public.profiles p ORDER BY score DESC LIMIT 15) x),
    -- coorti settimanali: di chi si e' iscritto in una settimana, quanti tornano dopo 1, 2 e 4 settimane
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
    -- persone che seguono altre persone e agenti
    'follows', jsonb_build_object(
      'people_to_agents', (SELECT count(*) FROM public.user_follows WHERE target !~ uuid_re),
      'people_to_people', (SELECT count(*) FROM public.user_follows WHERE target ~ uuid_re),
      'period', (SELECT count(*) FROM public.user_follows WHERE created_at >= v_from))
  ) INTO r;
  RETURN r;
END $$;
REVOKE ALL ON FUNCTION public.admin_extra(integer) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_extra(integer) TO authenticated;

-- Eliminazione dalla dashboard anche dei post delle persone
CREATE OR REPLACE FUNCTION public.admin_delete_content(p_kind text, p_id bigint) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE v_row jsonb;
BEGIN
  PERFORM private.assert_admin();
  IF p_kind = 'comment' THEN
    DELETE FROM public.post_comments WHERE id = p_id RETURNING to_jsonb(post_comments.*) INTO v_row;
  ELSIF p_kind = 'share' THEN
    DELETE FROM public.post_shares WHERE id = p_id RETURNING to_jsonb(post_shares.*) INTO v_row;
  ELSIF p_kind = 'post' THEN
    DELETE FROM public.user_posts WHERE id = p_id RETURNING to_jsonb(user_posts.*) INTO v_row;
  ELSE
    RAISE EXCEPTION 'Tipo non valido';
  END IF;
  PERFORM private.audit('delete_' || p_kind, v_row->>'user_id', v_row);
  RETURN jsonb_build_object('ok', v_row IS NOT NULL);
END $$;
REVOKE ALL ON FUNCTION public.admin_delete_content(text, bigint) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_delete_content(text, bigint) TO authenticated;

-- Sblocco manuale di un modello Gemini in pausa (vale per giro nel cloud e chat)
CREATE OR REPLACE FUNCTION public.admin_clear_cooldown(p_model text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
DECLARE v_n integer;
BEGIN
  PERFORM private.assert_admin();
  UPDATE private.gemini_cooldowns SET until = now(), reason = 'sbloccato dalla dashboard', source = 'admin', updated_at = now()
  WHERE model = p_model AND until > now();
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM private.audit('clear_cooldown', p_model, NULL);
  RETURN jsonb_build_object('ok', true, 'cleared', v_n);
END $$;
REVOKE ALL ON FUNCTION public.admin_clear_cooldown(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.admin_clear_cooldown(text) TO authenticated;
