-- Messa in sicurezza dopo la revisione del 30/11/2026.
-- 1) Registrazioni via email solo dalla funzione auth-signup (biglietto monouso emesso dal server):
--    chi chiama direttamente /auth/v1/signup non salta piu' i controlli (password rubate, limiti, nickname).
-- 2) Pre-occupazione degli account: quando a un account email si collega un accesso Google (stessa email),
--    la password scelta da chi ha creato l'account si annulla e le sue sessioni si chiudono.
-- 3) Notifiche: al massimo 20 all'ora dalla stessa persona alla stessa persona; commenti, condivisioni e
--    reazioni solo su post che esistono; le risposte solo a commenti dello stesso post.
-- 4) Notifiche push solo verso i servizi push veri (niente URL arbitrari chiamati dal server).
-- 5) Profili: le preferenze di notifica non sono piu' leggibili da tutti (permessi per colonna).
-- 6) Viste con i permessi di chi le legge; funzioni con search_path fisso; funzioni dei trigger non chiamabili via API.
-- (Il segreto separato del giro nel cloud e' in 20261130_cloud_secret.sql.)

-- ------------------------------------------------------------------ 1) biglietti di registrazione
CREATE TABLE IF NOT EXISTS private.signup_tickets (
  email text PRIMARY KEY,
  expires_at timestamptz NOT NULL
);
REVOKE ALL ON private.signup_tickets FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.issue_signup_ticket(p_email text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
  DELETE FROM private.signup_tickets WHERE expires_at < now() - interval '1 hour';
  INSERT INTO private.signup_tickets(email, expires_at) VALUES (lower(btrim(p_email)), now() + interval '2 minutes')
  ON CONFLICT (email) DO UPDATE SET expires_at = EXCLUDED.expires_at;
$$;
REVOKE ALL ON FUNCTION public.issue_signup_ticket(text) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.issue_signup_ticket(text) TO service_role;

CREATE OR REPLACE FUNCTION public.guard_email_signup() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
BEGIN
  -- Google e gli altri provider passano; le registrazioni email solo con il biglietto di auth-signup
  IF COALESCE(NEW.raw_app_meta_data->>'provider', 'email') <> 'email' OR NEW.email IS NULL THEN
    RETURN NEW;
  END IF;
  DELETE FROM private.signup_tickets WHERE email = lower(NEW.email) AND expires_at > now();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Registrazione consentita solo dall''app CombiBet' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS guard_email_signup ON auth.users;
CREATE TRIGGER guard_email_signup BEFORE INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.guard_email_signup();

-- ------------------------------------------------------------------ 2) collegamento Google a un account email
CREATE OR REPLACE FUNCTION public.secure_identity_link() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.provider = 'email' THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = NEW.user_id AND i.provider = 'email' AND i.id <> NEW.id) THEN
    -- l'email era stata registrata senza prova di possesso: vale solo chi dimostra di averla (Google)
    UPDATE auth.users SET encrypted_password = '' WHERE id = NEW.user_id;
    DELETE FROM auth.refresh_tokens WHERE user_id = NEW.user_id::text;
    DELETE FROM auth.sessions WHERE user_id = NEW.user_id;
    RAISE LOG 'secure_identity_link: password annullata e sessioni chiuse per %', NEW.user_id;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS secure_identity_link ON auth.identities;
CREATE TRIGGER secure_identity_link AFTER INSERT ON auth.identities
  FOR EACH ROW EXECUTE FUNCTION public.secure_identity_link();

-- ------------------------------------------------------------------ 3) notifiche e post
CREATE INDEX IF NOT EXISTS user_notifications_actor_idx ON public.user_notifications(actor_id, user_id, created_at DESC);

CREATE OR REPLACE FUNCTION public.user_notifications_throttle() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NEW.actor_id IS NOT NULL AND NEW.kind IN ('comment', 'reply', 'mention', 'share', 'follow', 'reaction')
     AND (SELECT count(*) FROM public.user_notifications
          WHERE actor_id = NEW.actor_id AND user_id = NEW.user_id AND created_at > now() - interval '1 hour') >= 20 THEN
    RETURN NULL;  -- troppe dalla stessa persona: la notifica (e la push) si salta in silenzio
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS user_notifications_throttle ON public.user_notifications;
CREATE TRIGGER user_notifications_throttle BEFORE INSERT ON public.user_notifications
  FOR EACH ROW EXECUTE FUNCTION public.user_notifications_throttle();

-- Un post di una persona e' "<uuid>:<id schedina>" o "<uuid>:p<id post>" e deve esistere davvero;
-- quelli degli agenti e dei contenuti del sito ("value:12", "st:influ:3", "upd:5", "audio:...") hanno un formato libero.
CREATE OR REPLACE FUNCTION public.valid_post_key(p text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT CASE
    WHEN p ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:p[0-9]{1,12}$' THEN
      EXISTS (SELECT 1 FROM public.user_posts WHERE id = substring(p FROM ':p([0-9]+)$')::bigint AND user_id = split_part(p, ':', 1)::uuid)
    WHEN p ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]{1,12}$' THEN
      EXISTS (SELECT 1 FROM public.user_slips WHERE id = split_part(p, ':', 2)::bigint AND user_id = split_part(p, ':', 1)::uuid)
    WHEN p ~ '^[0-9a-f]{8}-' THEN false
    ELSE COALESCE(p ~ '^[A-Za-z0-9_.:-]{3,80}$', false)
  END
$$;
REVOKE ALL ON FUNCTION public.valid_post_key(text) FROM public, anon, authenticated;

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
  IF NEW.parent_ref LIKE 'u:%' AND NOT EXISTS (
      SELECT 1 FROM public.post_comments WHERE id = substring(NEW.parent_ref FROM 3)::bigint AND post_key = NEW.post_key) THEN
    RAISE EXCEPTION 'Il commento a cui rispondi non esiste più' USING ERRCODE = '22023';
  END IF;
  NEW.body := trim(NEW.body);
  NEW.created_at := now();
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.post_key_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF NOT public.valid_post_key(CASE WHEN TG_TABLE_NAME = 'slip_reactions' THEN to_jsonb(NEW)->>'slip_key' ELSE to_jsonb(NEW)->>'post_key' END) THEN
    RAISE EXCEPTION 'Questo post non esiste più' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS post_key_guard ON public.post_shares;
CREATE TRIGGER post_key_guard BEFORE INSERT ON public.post_shares FOR EACH ROW EXECUTE FUNCTION public.post_key_guard();
DROP TRIGGER IF EXISTS post_key_guard ON public.slip_reactions;
CREATE TRIGGER post_key_guard BEFORE INSERT ON public.slip_reactions FOR EACH ROW EXECUTE FUNCTION public.post_key_guard();

-- ------------------------------------------------------------------ 4) iscrizioni push
CREATE OR REPLACE FUNCTION private.upsert_push_subscription(p_user uuid, p_endpoint text, p_p256dh text, p_auth text, p_platform text)
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public', 'private' AS $function$
declare v_n integer;
begin
  if p_endpoint is null or length(p_endpoint) > 1000
     or p_endpoint !~ '^https://(fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9.-]+\.notify\.windows\.com|web\.push\.apple\.com|[a-z0-9.-]+\.push\.apple\.com)/'
     or coalesce(length(p_p256dh), 0) not between 20 and 200 or coalesce(length(p_auth), 0) not between 8 and 100 then
    raise exception 'Iscrizione alle notifiche non valida';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, platform)
  values (p_user, p_endpoint, p_p256dh, p_auth, left(p_platform, 40))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh,
    auth = excluded.auth, platform = excluded.platform, created_at = now();
  delete from public.push_subscriptions where id in (
    select id from public.push_subscriptions where user_id = p_user order by created_at desc offset 10);
  select count(*) into v_n from public.push_subscriptions where user_id = p_user;
  return v_n;
end;
$function$;

-- ------------------------------------------------------------------ 5) colonne pubbliche dei profili
REVOKE SELECT ON public.profiles FROM anon, authenticated;
GRANT SELECT (id, username, color, bankroll, start_bankroll, created_at, reloads_count, last_reload_at, avatar, bio)
  ON public.profiles TO anon, authenticated;

-- ------------------------------------------------------------------ 6) viste, search_path, funzioni dei trigger
ALTER VIEW public.leaderboard_users SET (security_invoker = true);
ALTER VIEW public.community_consensus SET (security_invoker = true);

-- le reazioni restano private (ognuno vede le sue), i conteggi sono pubblici tramite una funzione
CREATE OR REPLACE FUNCTION public.reaction_counts() RETURNS TABLE(slip_key text, emoji text, cnt integer)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
  SELECT r.slip_key, r.emoji, count(*)::integer FROM public.slip_reactions r GROUP BY r.slip_key, r.emoji
$$;
REVOKE ALL ON FUNCTION public.reaction_counts() FROM public;
GRANT EXECUTE ON FUNCTION public.reaction_counts() TO anon, authenticated;
CREATE OR REPLACE VIEW public.slip_reaction_counts WITH (security_invoker = true) AS
  SELECT slip_key, emoji, cnt FROM public.reaction_counts();
GRANT SELECT ON public.slip_reaction_counts TO anon, authenticated;

ALTER FUNCTION public.try_post_owner_uuid(text) SET search_path TO 'public';
ALTER FUNCTION public.plain_mentions(text) SET search_path TO 'public';
ALTER FUNCTION public.norm_username(text) SET search_path TO 'public';
ALTER FUNCTION public.is_reserved_username(text) SET search_path TO 'public';

-- i trigger non hanno bisogno del permesso EXECUTE: nessuno deve poterli chiamare come RPC
DO $$
DECLARE f record;
BEGIN
  FOR f IN SELECT p.oid::regprocedure AS sig FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.prorettype = 'trigger'::regtype LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM public, anon, authenticated', f.sig);
  END LOOP;
END $$;

-- la ricarica gratuita serve solo a chi ha fatto l'accesso
REVOKE ALL ON FUNCTION public.claim_bankroll_reload() FROM public, anon;
GRANT EXECUTE ON FUNCTION public.claim_bankroll_reload() TO authenticated;
