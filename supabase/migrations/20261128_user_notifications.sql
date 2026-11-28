-- Notifiche in-app per le persone iscritte: commenti, risposte, reazioni e condivisioni
-- ricevute sui propri post e commenti. Popolate automaticamente via trigger.

CREATE TABLE IF NOT EXISTS public.user_notifications (
  id bigserial PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('comment', 'reply', 'reaction', 'share')),
  actor_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  actor_name text,
  actor_avatar text,
  actor_color text,
  post_key text NOT NULL,
  emoji text,
  preview text,
  read_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS user_notifications_user_idx ON public.user_notifications(user_id, id DESC);
CREATE INDEX IF NOT EXISTS user_notifications_unread_idx ON public.user_notifications(user_id) WHERE read_at IS NULL;

ALTER TABLE public.user_notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Leggi le proprie notifiche" ON public.user_notifications;
CREATE POLICY "Leggi le proprie notifiche" ON public.user_notifications
  FOR SELECT TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Aggiorna le proprie notifiche" ON public.user_notifications;
CREATE POLICY "Aggiorna le proprie notifiche" ON public.user_notifications
  FOR UPDATE TO authenticated USING (auth.uid() = user_id) WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Elimina le proprie notifiche" ON public.user_notifications;
CREATE POLICY "Elimina le proprie notifiche" ON public.user_notifications
  FOR DELETE TO authenticated USING (auth.uid() = user_id);

GRANT SELECT, UPDATE, DELETE ON public.user_notifications TO authenticated;

CREATE OR REPLACE FUNCTION public.try_post_owner_uuid(p_key text) RETURNS uuid
LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  v_part text := split_part(COALESCE(p_key, ''), ':', 1);
BEGIN
  IF v_part ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN v_part::uuid;
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION public.notify_on_post_comment() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_actor record;
  v_owner uuid;
  v_parent_uid uuid;
BEGIN
  SELECT username, avatar, color INTO v_actor FROM public.profiles WHERE id = NEW.user_id;
  v_owner := public.try_post_owner_uuid(NEW.post_key);

  IF v_owner IS NOT NULL AND v_owner <> NEW.user_id
     AND EXISTS (SELECT 1 FROM public.profiles WHERE id = v_owner) THEN
    INSERT INTO public.user_notifications(user_id, kind, actor_id, actor_name, actor_avatar, actor_color, post_key, preview)
    VALUES (v_owner, 'comment', NEW.user_id, COALESCE(v_actor.username, 'Giocatore'), v_actor.avatar, v_actor.color, NEW.post_key, left(NEW.body, 140));
  END IF;

  IF NEW.parent_ref IS NOT NULL AND NEW.parent_ref LIKE 'u:%' THEN
    SELECT user_id INTO v_parent_uid FROM public.post_comments
      WHERE id = substring(NEW.parent_ref FROM 3)::bigint;
    IF v_parent_uid IS NOT NULL AND v_parent_uid <> NEW.user_id
       AND (v_owner IS NULL OR v_parent_uid <> v_owner)
       AND EXISTS (SELECT 1 FROM public.profiles WHERE id = v_parent_uid) THEN
      INSERT INTO public.user_notifications(user_id, kind, actor_id, actor_name, actor_avatar, actor_color, post_key, preview)
      VALUES (v_parent_uid, 'reply', NEW.user_id, COALESCE(v_actor.username, 'Giocatore'), v_actor.avatar, v_actor.color, NEW.post_key, left(NEW.body, 140));
    END IF;
  END IF;

  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_notify_post_comment ON public.post_comments;
CREATE TRIGGER trg_notify_post_comment AFTER INSERT ON public.post_comments
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_post_comment();

CREATE OR REPLACE FUNCTION public.notify_on_slip_reaction() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_actor record;
  v_owner uuid;
BEGIN
  v_owner := public.try_post_owner_uuid(NEW.slip_key);
  IF v_owner IS NULL OR v_owner = NEW.user_id THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_owner) THEN
    RETURN NEW;
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.user_notifications
    WHERE user_id = v_owner AND actor_id = NEW.user_id AND kind = 'reaction'
      AND post_key = NEW.slip_key AND emoji = NEW.emoji
      AND created_at > now() - interval '10 minutes'
  ) THEN
    RETURN NEW;
  END IF;
  SELECT username, avatar, color INTO v_actor FROM public.profiles WHERE id = NEW.user_id;
  INSERT INTO public.user_notifications(user_id, kind, actor_id, actor_name, actor_avatar, actor_color, post_key, emoji)
  VALUES (v_owner, 'reaction', NEW.user_id, COALESCE(v_actor.username, 'Giocatore'), v_actor.avatar, v_actor.color, NEW.slip_key, NEW.emoji);
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_notify_slip_reaction ON public.slip_reactions;
CREATE TRIGGER trg_notify_slip_reaction AFTER INSERT ON public.slip_reactions
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_slip_reaction();

CREATE OR REPLACE FUNCTION public.notify_on_post_share() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE
  v_actor record;
  v_owner uuid;
BEGIN
  v_owner := public.try_post_owner_uuid(NEW.post_key);
  IF v_owner IS NULL OR v_owner = NEW.user_id THEN
    RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_owner) THEN
    RETURN NEW;
  END IF;
  SELECT username, avatar, color INTO v_actor FROM public.profiles WHERE id = NEW.user_id;
  INSERT INTO public.user_notifications(user_id, kind, actor_id, actor_name, actor_avatar, actor_color, post_key, preview)
  VALUES (v_owner, 'share', NEW.user_id, COALESCE(v_actor.username, 'Giocatore'), v_actor.avatar, v_actor.color, NEW.post_key, left(COALESCE(NEW.body, ''), 140));
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS trg_notify_post_share ON public.post_shares;
CREATE TRIGGER trg_notify_post_share AFTER INSERT ON public.post_shares
  FOR EACH ROW EXECUTE FUNCTION public.notify_on_post_share();
