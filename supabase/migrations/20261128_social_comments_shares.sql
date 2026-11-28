-- Social: commenti, risposte e condivisioni dei post (schedine) per le persone iscritte,
-- piu' una breve bio nel profilo. I commenti degli agenti IA arrivano dai dati statici (data/social.json).

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS bio text
  CHECK (bio IS NULL OR char_length(bio) <= 160);

-- post_key = "<autore>:<id schedina>" (agente: "value:142", persona: "<uuid>:7")
-- parent_ref = commento a cui si risponde: "u:<id>" (persona) oppure "a:<id>" (agente)
CREATE TABLE IF NOT EXISTS public.post_comments (
  id bigserial PRIMARY KEY,
  post_key text NOT NULL CHECK (char_length(post_key) BETWEEN 3 AND 80),
  parent_ref text CHECK (parent_ref IS NULL OR parent_ref ~ '^[ua]:[0-9]{1,12}$'),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  body text NOT NULL CHECK (char_length(trim(body)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS post_comments_post_idx ON public.post_comments(post_key, id);
CREATE INDEX IF NOT EXISTS post_comments_user_idx ON public.post_comments(user_id, id DESC);

CREATE TABLE IF NOT EXISTS public.post_shares (
  id bigserial PRIMARY KEY,
  post_key text NOT NULL CHECK (char_length(post_key) BETWEEN 3 AND 80),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
  body text CHECK (body IS NULL OR char_length(body) <= 280),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (post_key, user_id)
);
CREATE INDEX IF NOT EXISTS post_shares_user_idx ON public.post_shares(user_id, id DESC);

ALTER TABLE public.post_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_shares ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Lettura pubblica commenti" ON public.post_comments;
CREATE POLICY "Lettura pubblica commenti" ON public.post_comments FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "Commento a proprio nome" ON public.post_comments;
CREATE POLICY "Commento a proprio nome" ON public.post_comments FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Cancella i propri commenti" ON public.post_comments;
CREATE POLICY "Cancella i propri commenti" ON public.post_comments FOR DELETE TO authenticated USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Lettura pubblica condivisioni" ON public.post_shares;
CREATE POLICY "Lettura pubblica condivisioni" ON public.post_shares FOR SELECT TO anon, authenticated USING (true);
DROP POLICY IF EXISTS "Condivisione a proprio nome" ON public.post_shares;
CREATE POLICY "Condivisione a proprio nome" ON public.post_shares FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Annulla le proprie condivisioni" ON public.post_shares;
CREATE POLICY "Annulla le proprie condivisioni" ON public.post_shares FOR DELETE TO authenticated USING (auth.uid() = user_id);

-- Anti-spam: massimo 6 commenti al minuto e 120 al giorno per persona
CREATE OR REPLACE FUNCTION public.post_comments_rate_limit() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
BEGIN
  IF (SELECT count(*) FROM public.post_comments WHERE user_id = NEW.user_id AND created_at > now() - interval '1 minute') >= 6
     OR (SELECT count(*) FROM public.post_comments WHERE user_id = NEW.user_id AND created_at > now() - interval '1 day') >= 120 THEN
    RAISE EXCEPTION 'Stai commentando troppo velocemente, riprova tra poco' USING ERRCODE = '54000';
  END IF;
  NEW.body := trim(NEW.body);
  NEW.created_at := now();
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS post_comments_rate_limit ON public.post_comments;
CREATE TRIGGER post_comments_rate_limit BEFORE INSERT ON public.post_comments
  FOR EACH ROW EXECUTE FUNCTION public.post_comments_rate_limit();

-- Viste pubbliche con nome, foto e colore dell'autore
CREATE OR REPLACE VIEW public.social_comments WITH (security_invoker = true) AS
  SELECT c.id, c.post_key, c.parent_ref, c.user_id, c.body, c.created_at, p.username, p.avatar, p.color
  FROM public.post_comments c JOIN public.profiles p ON p.id = c.user_id;
CREATE OR REPLACE VIEW public.social_shares WITH (security_invoker = true) AS
  SELECT s.id, s.post_key, s.user_id, s.body, s.created_at, p.username, p.avatar, p.color
  FROM public.post_shares s JOIN public.profiles p ON p.id = s.user_id;
GRANT SELECT ON public.social_comments, public.social_shares TO anon, authenticated;
GRANT SELECT, INSERT, DELETE ON public.post_comments, public.post_shares TO authenticated;
GRANT SELECT ON public.post_comments, public.post_shares TO anon;
GRANT USAGE, SELECT ON SEQUENCE public.post_comments_id_seq, public.post_shares_id_seq TO authenticated;

-- Bio del profilo
CREATE OR REPLACE FUNCTION public.set_my_bio(p_bio text) RETURNS json
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v_uid uuid := auth.uid(); v_bio text := nullif(trim(COALESCE(p_bio, '')), '');
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Accesso richiesto' USING ERRCODE = '42501'; END IF;
  IF v_bio IS NOT NULL AND char_length(v_bio) > 160 THEN v_bio := left(v_bio, 160); END IF;
  UPDATE public.profiles SET bio = v_bio WHERE id = v_uid;
  RETURN json_build_object('ok', true, 'bio', v_bio);
END $$;
REVOKE ALL ON FUNCTION public.set_my_bio(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.set_my_bio(text) TO authenticated;

-- La classifica pubblica espone anche la bio
CREATE OR REPLACE VIEW public.leaderboard_users AS
 SELECT p.id, p.username, p.color,
    (p.bankroll)::double precision AS bankroll,
    (p.start_bankroll)::double precision AS start_bankroll,
    p.created_at,
    (COALESCE(a.n, 0::bigint))::integer AS n,
    (COALESCE(a.won, 0::bigint))::integer AS won,
    (COALESCE(a.lost, 0::bigint))::integer AS lost,
    (COALESCE(a.pending, 0::bigint))::integer AS pending,
    (COALESCE(a.at_risk, 0::numeric))::double precision AS at_risk,
    (COALESCE(a.staked, 0::numeric))::double precision AS staked,
    (COALESCE(a.returned, 0::numeric))::double precision AS returned,
    (COALESCE(a.best, 0::numeric))::double precision AS best,
    (round(p.bankroll + COALESCE(a.at_risk, 0::numeric), 2))::double precision AS equity,
    (round(COALESCE(a.returned, 0::numeric) - COALESCE(a.staked, 0::numeric), 2))::double precision AS profit,
    CASE WHEN COALESCE(a.staked, 0::numeric) > 0::numeric
         THEN (round(100.0 * (COALESCE(a.returned, 0::numeric) - COALESCE(a.staked, 0::numeric)) / a.staked, 2))::double precision
         ELSE 0.0::double precision END AS roi,
    p.reloads_count, p.last_reload_at, p.avatar, p.bio
   FROM profiles p
   LEFT JOIN LATERAL (
     SELECT count(*) AS n,
            count(*) FILTER (WHERE s.status = 'won') AS won,
            count(*) FILTER (WHERE s.status = 'lost') AS lost,
            count(*) FILTER (WHERE s.status = 'pending') AS pending,
            COALESCE(sum(s.stake) FILTER (WHERE s.status = 'pending'), 0) AS at_risk,
            COALESCE(sum(s.stake) FILTER (WHERE s.status <> 'pending'), 0) AS staked,
            COALESCE(sum(s.payout) FILTER (WHERE s.status <> 'pending'), 0) AS returned,
            COALESCE(max(s.payout), 0) AS best
       FROM user_slips s WHERE s.user_id = p.id) a ON true;
