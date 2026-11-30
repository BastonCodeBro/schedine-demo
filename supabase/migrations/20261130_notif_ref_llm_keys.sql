-- 1) Le notifiche ricordano anche QUALE commento le ha generate (ref "u:<id>"):
--    toccando la notifica si apre il post e si arriva proprio a quel commento.
ALTER TABLE public.user_notifications ADD COLUMN IF NOT EXISTS ref text;

CREATE OR REPLACE FUNCTION public.notify_on_post_comment()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_actor record;
  v_owner uuid;
  v_parent_uid uuid;
BEGIN
  SELECT username, avatar, color INTO v_actor FROM public.profiles WHERE id = NEW.user_id;
  v_owner := public.try_post_owner_uuid(NEW.post_key);

  IF v_owner IS NOT NULL AND v_owner <> NEW.user_id
     AND EXISTS (SELECT 1 FROM public.profiles WHERE id = v_owner) THEN
    INSERT INTO public.user_notifications(user_id, kind, actor_id, actor_name, actor_avatar, actor_color, post_key, preview, ref)
    VALUES (v_owner, 'comment', NEW.user_id, COALESCE(v_actor.username, 'Giocatore'), v_actor.avatar, v_actor.color, NEW.post_key,
            left(public.plain_mentions(NEW.body), 140), 'u:' || NEW.id);
  END IF;

  IF NEW.parent_ref IS NOT NULL AND NEW.parent_ref LIKE 'u:%' THEN
    SELECT user_id INTO v_parent_uid FROM public.post_comments
      WHERE id = substring(NEW.parent_ref FROM 3)::bigint;
    IF v_parent_uid IS NOT NULL AND v_parent_uid <> NEW.user_id
       AND (v_owner IS NULL OR v_parent_uid <> v_owner)
       AND EXISTS (SELECT 1 FROM public.profiles WHERE id = v_parent_uid) THEN
      INSERT INTO public.user_notifications(user_id, kind, actor_id, actor_name, actor_avatar, actor_color, post_key, preview, ref)
      VALUES (v_parent_uid, 'reply', NEW.user_id, COALESCE(v_actor.username, 'Giocatore'), v_actor.avatar, v_actor.color, NEW.post_key,
              left(public.plain_mentions(NEW.body), 140), 'u:' || NEW.id);
    END IF;
  END IF;

  RETURN NEW;
END $function$;

DROP FUNCTION IF EXISTS public.notify_mentions(text, uuid, text);
CREATE OR REPLACE FUNCTION public.notify_mentions(p_body text, p_actor uuid, p_post_key text, p_ref text DEFAULT NULL)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE v_actor record; v_uid uuid;
BEGIN
  SELECT username, avatar, color INTO v_actor FROM public.profiles WHERE id = p_actor;
  FOR v_uid IN
    SELECT DISTINCT m[1]::uuid FROM regexp_matches(COALESCE(p_body, ''),
      '@\[[^\]]{1,40}\]\(([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') AS m
    LIMIT 10
  LOOP
    IF v_uid <> p_actor AND EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid) THEN
      INSERT INTO public.user_notifications(user_id, kind, actor_id, actor_name, actor_avatar, actor_color, post_key, preview, ref)
      VALUES (v_uid, 'mention', p_actor, COALESCE(v_actor.username, 'Giocatore'), v_actor.avatar, v_actor.color,
              p_post_key, left(public.plain_mentions(p_body), 140), p_ref);
    END IF;
  END LOOP;
END $function$;
REVOKE ALL ON FUNCTION public.notify_mentions(text, uuid, text, text) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.post_comments_mentions()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  PERFORM public.notify_mentions(NEW.body, NEW.user_id, NEW.post_key, 'u:' || NEW.id);
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.user_posts_mentions()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
BEGIN
  PERFORM public.notify_mentions(NEW.body, NEW.user_id, NEW.user_id::text || ':p' || NEW.id::text, NULL);
  RETURN NEW;
END $function$;

-- 2) Chiavi gratuite dei modelli IA (OpenRouter) per la chat: il giro nel cloud le copia qui dai segreti
--    di GitHub (autenticato con l'hash di SETTLE_SECRET); solo le funzioni Supabase possono rileggerle.
CREATE TABLE IF NOT EXISTS private.llm_keys (
  provider text PRIMARY KEY,
  api_key text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON private.llm_keys FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.store_llm_key(p_hash text, p_provider text, p_key text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
BEGIN
  IF NOT public.verify_cron_secret('settle_slips', p_hash) THEN
    RAISE EXCEPTION 'Non autorizzato' USING ERRCODE = '42501';
  END IF;
  IF p_provider NOT IN ('openrouter', 'groq') OR char_length(COALESCE(p_key, '')) < 10 OR char_length(p_key) > 300 THEN
    RAISE EXCEPTION 'Dati non validi';
  END IF;
  INSERT INTO private.llm_keys(provider, api_key, updated_at) VALUES (p_provider, p_key, now())
  ON CONFLICT (provider) DO UPDATE SET api_key = EXCLUDED.api_key, updated_at = now()
  WHERE private.llm_keys.api_key IS DISTINCT FROM EXCLUDED.api_key;
  RETURN jsonb_build_object('ok', true);
END $$;
REVOKE ALL ON FUNCTION public.store_llm_key(text, text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.store_llm_key(text, text, text) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_llm_key(p_provider text) RETURNS text
LANGUAGE sql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
  SELECT api_key FROM private.llm_keys WHERE provider = p_provider
$$;
REVOKE ALL ON FUNCTION public.get_llm_key(text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_llm_key(text) TO service_role;
