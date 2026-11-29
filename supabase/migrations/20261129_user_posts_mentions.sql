-- Post delle persone (come su Facebook) e tag con @ nei post e nei commenti.
-- Un tag nel testo e' "@[Nome](id)": id = agente IA (es. "loco") oppure uuid della persona.
-- La chiave del post per commenti, reazioni e condivisioni e' "<uuid autore>:p<id>".

CREATE TABLE IF NOT EXISTS public.user_posts (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(btrim(body)) BETWEEN 1 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS user_posts_created_idx ON public.user_posts(created_at DESC);
CREATE INDEX IF NOT EXISTS user_posts_user_idx ON public.user_posts(user_id, created_at DESC);

ALTER TABLE public.user_posts ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Post leggibili da tutti" ON public.user_posts;
CREATE POLICY "Post leggibili da tutti" ON public.user_posts FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "Pubblica a proprio nome" ON public.user_posts;
CREATE POLICY "Pubblica a proprio nome" ON public.user_posts FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Elimina i propri post" ON public.user_posts;
CREATE POLICY "Elimina i propri post" ON public.user_posts FOR DELETE TO authenticated USING (auth.uid() = user_id);
GRANT SELECT ON public.user_posts TO anon, authenticated;
GRANT INSERT, DELETE ON public.user_posts TO authenticated;

-- Anti-spam: al massimo 10 post all'ora per persona; data decisa dal server
CREATE OR REPLACE FUNCTION public.user_posts_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF (SELECT count(*) FROM public.user_posts WHERE user_id = NEW.user_id AND created_at > now() - interval '1 hour') >= 10 THEN
    RAISE EXCEPTION 'Hai pubblicato molti post in poco tempo, riprova tra poco' USING ERRCODE = '54000';
  END IF;
  NEW.body := btrim(NEW.body);
  NEW.created_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS user_posts_guard ON public.user_posts;
CREATE TRIGGER user_posts_guard BEFORE INSERT ON public.user_posts FOR EACH ROW EXECUTE FUNCTION public.user_posts_guard();

-- Notifica "ti ha taggato"
ALTER TABLE public.user_notifications DROP CONSTRAINT IF EXISTS user_notifications_kind_check;
ALTER TABLE public.user_notifications ADD CONSTRAINT user_notifications_kind_check
  CHECK (kind IN ('comment', 'reply', 'reaction', 'share', 'follow', 'goal', 'won', 'lost', 'system', 'mention'));

-- Testo leggibile: "@[Nome](id)" -> "@Nome"
CREATE OR REPLACE FUNCTION public.plain_mentions(p text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT regexp_replace(COALESCE(p, ''), '@\[([^\]]{1,40})\]\([^)]{1,40}\)', '@\1', 'g')
$$;

CREATE OR REPLACE FUNCTION public.notify_mentions(p_body text, p_actor uuid, p_post_key text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_actor record; v_uid uuid;
BEGIN
  SELECT username, avatar, color INTO v_actor FROM public.profiles WHERE id = p_actor;
  FOR v_uid IN
    SELECT DISTINCT m[1]::uuid FROM regexp_matches(COALESCE(p_body, ''),
      '@\[[^\]]{1,40}\]\(([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)', 'g') AS m
    LIMIT 10
  LOOP
    IF v_uid <> p_actor AND EXISTS (SELECT 1 FROM public.profiles WHERE id = v_uid) THEN
      INSERT INTO public.user_notifications(user_id, kind, actor_id, actor_name, actor_avatar, actor_color, post_key, preview)
      VALUES (v_uid, 'mention', p_actor, COALESCE(v_actor.username, 'Giocatore'), v_actor.avatar, v_actor.color,
              p_post_key, left(public.plain_mentions(p_body), 140));
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.notify_mentions(text, uuid, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.user_posts_mentions() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  PERFORM public.notify_mentions(NEW.body, NEW.user_id, NEW.user_id::text || ':p' || NEW.id::text);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_user_posts_mentions ON public.user_posts;
CREATE TRIGGER trg_user_posts_mentions AFTER INSERT ON public.user_posts FOR EACH ROW EXECUTE FUNCTION public.user_posts_mentions();

CREATE OR REPLACE FUNCTION public.post_comments_mentions() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  PERFORM public.notify_mentions(NEW.body, NEW.user_id, NEW.post_key);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_post_comments_mentions ON public.post_comments;
CREATE TRIGGER trg_post_comments_mentions AFTER INSERT ON public.post_comments FOR EACH ROW EXECUTE FUNCTION public.post_comments_mentions();
