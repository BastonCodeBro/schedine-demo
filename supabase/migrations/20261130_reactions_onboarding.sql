-- Reazioni stile social (Mi piace, Adoro, Ahah, Wow, Triste, Grr) su schedine, post, condivisioni e commenti,
-- una sola reazione per persona su ogni elemento; tutorial dopo la registrazione (foto, colore, giro guidato).

-- 1) nuove reazioni (le vecchie fire/clap/clown restano valide per i dati gia' salvati)
ALTER TABLE public.slip_reactions DROP CONSTRAINT IF EXISTS slip_reactions_emoji_check;
ALTER TABLE public.slip_reactions ADD CONSTRAINT slip_reactions_emoji_check
  CHECK (emoji = ANY (ARRAY['like','love','haha','wow','sad','angry','fire','clap','clown']));

-- 2) una reazione per persona: tocca la stessa per toglierla, un'altra per cambiarla
CREATE OR REPLACE FUNCTION public.set_my_reaction(p_key text, p_emoji text) RETURNS text
LANGUAGE plpgsql SECURITY INVOKER SET search_path TO 'public' AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_had text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Accedi per reagire' USING ERRCODE = '28000'; END IF;
  IF p_emoji IS NOT NULL AND p_emoji <> '' AND p_emoji <> ALL (ARRAY['like','love','haha','wow','sad','angry']) THEN
    RAISE EXCEPTION 'Reazione non valida' USING ERRCODE = '22023';
  END IF;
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

-- 3) notifica anche a chi riceve una reazione su un proprio commento ("cm:u:<id commento>")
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
    SELECT c.user_id, c.post_key, left(c.body, 140) INTO v_owner, v_post, v_prev
      FROM public.post_comments c WHERE c.id = substring(NEW.slip_key FROM 6)::bigint;
    v_ref := substring(NEW.slip_key FROM 4);
  ELSIF NEW.slip_key LIKE 'cm:%' THEN
    RETURN NEW;  -- commenti degli agenti: nessuno da avvisare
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

-- 4) tutorial dopo la registrazione: chi c'era gia' l'ha "fatto"
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS onboarded_at timestamptz;
UPDATE public.profiles SET onboarded_at = COALESCE(onboarded_at, now()) WHERE created_at < now() - interval '10 minutes';

CREATE OR REPLACE FUNCTION public.my_onboarding() RETURNS timestamptz
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT onboarded_at FROM public.profiles WHERE id = auth.uid()
$$;
CREATE OR REPLACE FUNCTION public.finish_onboarding() RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'public' AS $$
  UPDATE public.profiles SET onboarded_at = COALESCE(onboarded_at, now()) WHERE id = auth.uid()
$$;
REVOKE ALL ON FUNCTION public.my_onboarding() FROM public, anon;
REVOKE ALL ON FUNCTION public.finish_onboarding() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.my_onboarding() TO authenticated;
GRANT EXECUTE ON FUNCTION public.finish_onboarding() TO authenticated;
