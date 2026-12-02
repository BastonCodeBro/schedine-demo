-- Tag con @ anche nel testo delle condivisioni.
-- 1) il testo salvato contiene "@[Nome](uuid)": 280 caratteri visibili + i tag codificati non ci stavano
-- 2) chi viene taggato in una condivisione riceve la notifica "ti ha taggato"
-- 3) la notifica "ha ricondiviso" mostra i tag come "@Nome", non come markup

ALTER TABLE public.post_shares DROP CONSTRAINT IF EXISTS post_shares_body_check;
ALTER TABLE public.post_shares ADD CONSTRAINT post_shares_body_check
  CHECK ((body IS NULL) OR (char_length(body) <= 600));

CREATE OR REPLACE FUNCTION public.notify_on_post_share()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
  VALUES (v_owner, 'share', NEW.user_id, COALESCE(v_actor.username, 'Giocatore'), v_actor.avatar, v_actor.color, NEW.post_key,
          left(public.plain_mentions(COALESCE(NEW.body, '')), 140));
  RETURN NEW;
END $function$;

CREATE OR REPLACE FUNCTION public.post_shares_mentions()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.body IS NOT NULL THEN
    PERFORM public.notify_mentions(NEW.body, NEW.user_id, NEW.post_key, NULL);
  END IF;
  RETURN NEW;
END $function$;
REVOKE ALL ON FUNCTION public.post_shares_mentions() FROM public, anon, authenticated;

DROP TRIGGER IF EXISTS trg_post_shares_mentions ON public.post_shares;
CREATE TRIGGER trg_post_shares_mentions AFTER INSERT ON public.post_shares
  FOR EACH ROW EXECUTE FUNCTION public.post_shares_mentions();
