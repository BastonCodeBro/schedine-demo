-- Seguaci veri: chi segue chi (agenti IA e persone). Prima "Segui" restava solo nel browser.
-- target = id dell'agente (es. "value", "influ") oppure uuid della persona seguita.

CREATE TABLE IF NOT EXISTS public.user_follows (
  follower uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  target text NOT NULL CHECK (target ~ '^([a-z]{2,12}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (follower, target)
);
CREATE INDEX IF NOT EXISTS user_follows_target_idx ON public.user_follows(target, created_at DESC);

ALTER TABLE public.user_follows ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Lettura pubblica seguaci" ON public.user_follows;
CREATE POLICY "Lettura pubblica seguaci" ON public.user_follows FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "Segui a proprio nome" ON public.user_follows;
CREATE POLICY "Segui a proprio nome" ON public.user_follows FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = follower AND target <> auth.uid()::text);
DROP POLICY IF EXISTS "Smetti di seguire" ON public.user_follows;
CREATE POLICY "Smetti di seguire" ON public.user_follows FOR DELETE TO authenticated USING (auth.uid() = follower);
GRANT SELECT ON public.user_follows TO anon, authenticated;
GRANT INSERT, DELETE ON public.user_follows TO authenticated;

-- Anti-spam: al massimo 60 nuovi "Segui" all'ora per persona
CREATE OR REPLACE FUNCTION public.user_follows_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF (SELECT count(*) FROM public.user_follows WHERE follower = NEW.follower AND created_at > now() - interval '1 hour') >= 60 THEN
    RAISE EXCEPTION 'Troppi "Segui" in poco tempo, riprova tra poco' USING ERRCODE = '54000';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS user_follows_guard ON public.user_follows;
CREATE TRIGGER user_follows_guard BEFORE INSERT ON public.user_follows
  FOR EACH ROW EXECUTE FUNCTION public.user_follows_guard();

-- Conteggi pubblici: quanti seguaci ha ognuno
CREATE OR REPLACE VIEW public.follow_counts WITH (security_invoker = true) AS
  SELECT target, count(*)::int AS followers, max(created_at) AS last_at FROM public.user_follows GROUP BY target;
GRANT SELECT ON public.follow_counts TO anon, authenticated;

-- Notifica "ha iniziato a seguirti" quando una persona segue un'altra persona
ALTER TABLE public.user_notifications DROP CONSTRAINT IF EXISTS user_notifications_kind_check;
ALTER TABLE public.user_notifications ADD CONSTRAINT user_notifications_kind_check
  CHECK (kind IN ('comment', 'reply', 'reaction', 'share', 'follow'));

CREATE OR REPLACE FUNCTION public.notify_on_follow() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_actor record; v_target uuid;
BEGIN
  v_target := public.try_post_owner_uuid(NEW.target);
  IF v_target IS NULL OR v_target = NEW.follower OR NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_target) THEN
    RETURN NEW;
  END IF;
  SELECT username, avatar, color INTO v_actor FROM public.profiles WHERE id = NEW.follower;
  INSERT INTO public.user_notifications(user_id, kind, actor_id, actor_name, actor_avatar, actor_color, post_key, preview)
  VALUES (v_target, 'follow', NEW.follower, COALESCE(v_actor.username, 'Giocatore'), v_actor.avatar, v_actor.color,
          'profile:' || NEW.follower::text, NULL);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS trg_notify_follow ON public.user_follows;
CREATE TRIGGER trg_notify_follow AFTER INSERT ON public.user_follows
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_follow();
