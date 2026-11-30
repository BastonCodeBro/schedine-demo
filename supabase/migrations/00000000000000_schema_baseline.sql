-- Schema completo del database Supabase di CombiBet (schemi public e private), generato dal catalogo di Postgres
-- il 30/11/2026 per poter ricostruire il database dal repository. Non contiene dati ne' segreti.
-- Prerequisiti gestiti da Supabase: schemi auth/storage/vault, estensioni pg_net, pg_cron, pgcrypto.
-- Le migrazioni successive a questa data vanno aggiunte come file separati.

CREATE SCHEMA IF NOT EXISTS private;


-- ------------------------------------------------------------------ TABELLE

CREATE TABLE IF NOT EXISTS private.admin_audit (
  id bigint DEFAULT nextval('private.admin_audit_id_seq'::regclass) NOT NULL,
  ts timestamp with time zone DEFAULT now() NOT NULL,
  admin_id uuid,
  action text NOT NULL,
  target text,
  details jsonb
);

CREATE TABLE IF NOT EXISTS private.admins (
  user_id uuid NOT NULL,
  added_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS private.api_daily (
  day date NOT NULL,
  source text NOT NULL,
  service text NOT NULL,
  model text DEFAULT ''::text NOT NULL,
  calls integer DEFAULT 0 NOT NULL,
  ok integer DEFAULT 0 NOT NULL,
  err integer DEFAULT 0 NOT NULL,
  r429 integer DEFAULT 0 NOT NULL,
  ms bigint DEFAULT 0 NOT NULL,
  bytes bigint DEFAULT 0 NOT NULL
);

CREATE TABLE IF NOT EXISTS private.api_events (
  id bigint DEFAULT nextval('private.api_events_id_seq'::regclass) NOT NULL,
  ts timestamp with time zone DEFAULT now() NOT NULL,
  source text NOT NULL,
  service text NOT NULL,
  model text,
  status integer,
  ok boolean,
  ms integer,
  user_id uuid
);

CREATE TABLE IF NOT EXISTS private.api_runs (
  id bigint DEFAULT nextval('private.api_runs_id_seq'::regclass) NOT NULL,
  ts timestamp with time zone DEFAULT now() NOT NULL,
  started_at timestamp with time zone,
  duration_s numeric,
  trigger text,
  run_id text,
  ok boolean,
  error text,
  data jsonb DEFAULT '{}'::jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS private.cron_secrets (
  key text NOT NULL,
  sha256_hex text NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS private.gemini_cooldowns (
  model text NOT NULL,
  until timestamp with time zone NOT NULL,
  reason text,
  source text,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS private.live_scores (
  event_id text NOT NULL,
  h integer NOT NULL,
  a integer NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS private.llm_keys (
  provider text NOT NULL,
  api_key text NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS private.push_link_codes (
  code text NOT NULL,
  user_id uuid NOT NULL,
  expires_at timestamp with time zone NOT NULL
);

CREATE TABLE IF NOT EXISTS private.rate_limits (
  bucket text NOT NULL,
  hits integer DEFAULT 0 NOT NULL,
  window_start timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS private.sessions (
  id bigint DEFAULT nextval('private.sessions_id_seq'::regclass) NOT NULL,
  sid text NOT NULL,
  visitor_id text NOT NULL,
  user_id uuid,
  started_at timestamp with time zone DEFAULT now() NOT NULL,
  last_at timestamp with time zone DEFAULT now() NOT NULL,
  hits integer DEFAULT 1 NOT NULL,
  tabs jsonb DEFAULT '{}'::jsonb NOT NULL,
  platform text,
  os text,
  os_ver text,
  browser text,
  browser_ver text,
  device text,
  model text,
  screen text,
  lang text,
  tz text,
  country text,
  region text,
  city text,
  isp text,
  referrer text,
  ref_host text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  landing text,
  standalone boolean,
  app_ver text
);

CREATE TABLE IF NOT EXISTS private.signup_tickets (
  email text NOT NULL,
  expires_at timestamp with time zone NOT NULL
);

CREATE TABLE IF NOT EXISTS private.user_meta (
  user_id uuid NOT NULL,
  first_seen timestamp with time zone DEFAULT now() NOT NULL,
  last_seen timestamp with time zone DEFAULT now() NOT NULL,
  sessions integer DEFAULT 0 NOT NULL,
  signup jsonb,
  last_device jsonb,
  banned_at timestamp with time zone,
  ban_reason text,
  note text
);

CREATE TABLE IF NOT EXISTS public.app_settings (
  key text NOT NULL,
  value jsonb NOT NULL,
  updated_at timestamp with time zone DEFAULT now() NOT NULL,
  updated_by uuid
);

CREATE TABLE IF NOT EXISTS public.post_comments (
  id bigint DEFAULT nextval('post_comments_id_seq'::regclass) NOT NULL,
  post_key text NOT NULL,
  parent_ref text,
  user_id uuid DEFAULT auth.uid() NOT NULL,
  body text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.post_shares (
  id bigint DEFAULT nextval('post_shares_id_seq'::regclass) NOT NULL,
  post_key text NOT NULL,
  user_id uuid DEFAULT auth.uid() NOT NULL,
  body text,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid NOT NULL,
  username text NOT NULL,
  color text DEFAULT '#6366f1'::text NOT NULL,
  bankroll numeric(12,2) DEFAULT 1000.00 NOT NULL,
  start_bankroll numeric(12,2) DEFAULT 1000.00 NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  reloads_count integer DEFAULT 0 NOT NULL,
  last_reload_at timestamp with time zone,
  avatar text,
  bio text,
  notif_prefs jsonb DEFAULT '{}'::jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  user_id uuid NOT NULL,
  endpoint text NOT NULL,
  p256dh text NOT NULL,
  auth text NOT NULL,
  platform text,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.slip_reactions (
  slip_key text NOT NULL,
  user_id uuid NOT NULL,
  emoji text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.user_follows (
  follower uuid DEFAULT auth.uid() NOT NULL,
  target text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.user_history (
  id bigint DEFAULT nextval('user_history_id_seq'::regclass) NOT NULL,
  user_id uuid NOT NULL,
  ts timestamp with time zone DEFAULT now() NOT NULL,
  equity numeric(12,2) NOT NULL
);

CREATE TABLE IF NOT EXISTS public.user_legs (
  id bigint DEFAULT nextval('user_legs_id_seq'::regclass) NOT NULL,
  slip_id bigint NOT NULL,
  event_id text NOT NULL,
  home text NOT NULL,
  away text NOT NULL,
  league text NOT NULL,
  country text NOT NULL,
  kickoff timestamp with time zone NOT NULL,
  market text NOT NULL,
  market_label text NOT NULL,
  selection text NOT NULL,
  odds numeric(10,2) NOT NULL,
  bookmaker text NOT NULL,
  estimated boolean DEFAULT false NOT NULL,
  status text DEFAULT 'pending'::text NOT NULL,
  score_json jsonb
);

CREATE TABLE IF NOT EXISTS public.user_notifications (
  id bigint DEFAULT nextval('user_notifications_id_seq'::regclass) NOT NULL,
  user_id uuid NOT NULL,
  kind text NOT NULL,
  actor_id uuid,
  actor_name text,
  actor_avatar text,
  actor_color text,
  post_key text NOT NULL,
  emoji text,
  preview text,
  read_at timestamp with time zone,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  ref text
);

CREATE TABLE IF NOT EXISTS public.user_posts (
  id bigint GENERATED ALWAYS AS IDENTITY NOT NULL,
  user_id uuid DEFAULT auth.uid() NOT NULL,
  body text NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE IF NOT EXISTS public.user_slips (
  id bigint DEFAULT nextval('user_slips_id_seq'::regclass) NOT NULL,
  user_id uuid NOT NULL,
  created_at timestamp with time zone DEFAULT now() NOT NULL,
  stake numeric(12,2) NOT NULL,
  total_odds numeric(12,2) NOT NULL,
  status text DEFAULT 'pending'::text NOT NULL,
  payout numeric(12,2) DEFAULT 0 NOT NULL,
  settled_at timestamp with time zone,
  note text,
  system_json jsonb
);


-- ------------------------------------------------------------------ VINCOLI

ALTER TABLE private.admin_audit ADD CONSTRAINT admin_audit_pkey PRIMARY KEY (id);
ALTER TABLE private.admins ADD CONSTRAINT admins_pkey PRIMARY KEY (user_id);
ALTER TABLE private.api_daily ADD CONSTRAINT api_daily_pkey PRIMARY KEY (day, source, service, model);
ALTER TABLE private.api_events ADD CONSTRAINT api_events_pkey PRIMARY KEY (id);
ALTER TABLE private.api_runs ADD CONSTRAINT api_runs_pkey PRIMARY KEY (id);
ALTER TABLE private.cron_secrets ADD CONSTRAINT cron_secrets_pkey PRIMARY KEY (key);
ALTER TABLE private.gemini_cooldowns ADD CONSTRAINT gemini_cooldowns_pkey PRIMARY KEY (model);
ALTER TABLE private.live_scores ADD CONSTRAINT live_scores_pkey PRIMARY KEY (event_id);
ALTER TABLE private.llm_keys ADD CONSTRAINT llm_keys_pkey PRIMARY KEY (provider);
ALTER TABLE private.push_link_codes ADD CONSTRAINT push_link_codes_pkey PRIMARY KEY (code);
ALTER TABLE private.rate_limits ADD CONSTRAINT rate_limits_pkey PRIMARY KEY (bucket);
ALTER TABLE private.sessions ADD CONSTRAINT sessions_pkey PRIMARY KEY (id);
ALTER TABLE private.sessions ADD CONSTRAINT sessions_sid_key UNIQUE (sid);
ALTER TABLE private.signup_tickets ADD CONSTRAINT signup_tickets_pkey PRIMARY KEY (email);
ALTER TABLE private.user_meta ADD CONSTRAINT user_meta_pkey PRIMARY KEY (user_id);
ALTER TABLE public.app_settings ADD CONSTRAINT app_settings_key_check CHECK ((key ~ '^[a-z_]{2,40}$'::text));
ALTER TABLE public.app_settings ADD CONSTRAINT app_settings_pkey PRIMARY KEY (key);
ALTER TABLE public.post_comments ADD CONSTRAINT post_comments_body_check CHECK (((char_length(TRIM(BOTH FROM body)) >= 1) AND (char_length(TRIM(BOTH FROM body)) <= 500)));
ALTER TABLE public.post_comments ADD CONSTRAINT post_comments_parent_ref_check CHECK (((parent_ref IS NULL) OR (parent_ref ~ '^[ua]:[0-9]{1,12}$'::text)));
ALTER TABLE public.post_comments ADD CONSTRAINT post_comments_pkey PRIMARY KEY (id);
ALTER TABLE public.post_comments ADD CONSTRAINT post_comments_post_key_check CHECK (((char_length(post_key) >= 3) AND (char_length(post_key) <= 80)));
ALTER TABLE public.post_shares ADD CONSTRAINT post_shares_body_check CHECK (((body IS NULL) OR (char_length(body) <= 280)));
ALTER TABLE public.post_shares ADD CONSTRAINT post_shares_pkey PRIMARY KEY (id);
ALTER TABLE public.post_shares ADD CONSTRAINT post_shares_post_key_check CHECK (((char_length(post_key) >= 3) AND (char_length(post_key) <= 80)));
ALTER TABLE public.post_shares ADD CONSTRAINT post_shares_post_key_user_id_key UNIQUE (post_key, user_id);
ALTER TABLE public.profiles ADD CONSTRAINT profiles_bankroll_check CHECK ((bankroll >= (0)::numeric));
ALTER TABLE public.profiles ADD CONSTRAINT profiles_bio_check CHECK (((bio IS NULL) OR (char_length(bio) <= 160)));
ALTER TABLE public.profiles ADD CONSTRAINT profiles_color_check CHECK ((color ~ '^#[0-9a-fA-F]{6}$'::text));
ALTER TABLE public.profiles ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);
ALTER TABLE public.profiles ADD CONSTRAINT profiles_username_check CHECK (((char_length(TRIM(BOTH FROM username)) >= 2) AND (char_length(TRIM(BOTH FROM username)) <= 24)));
ALTER TABLE public.push_subscriptions ADD CONSTRAINT push_subscriptions_endpoint_key UNIQUE (endpoint);
ALTER TABLE public.push_subscriptions ADD CONSTRAINT push_subscriptions_pkey PRIMARY KEY (id);
ALTER TABLE public.slip_reactions ADD CONSTRAINT slip_reactions_emoji_check CHECK ((emoji = ANY (ARRAY['fire'::text, 'clown'::text, 'clap'::text])));
ALTER TABLE public.slip_reactions ADD CONSTRAINT slip_reactions_pkey PRIMARY KEY (slip_key, user_id, emoji);
ALTER TABLE public.user_follows ADD CONSTRAINT user_follows_pkey PRIMARY KEY (follower, target);
ALTER TABLE public.user_follows ADD CONSTRAINT user_follows_target_check CHECK ((target ~ '^([a-z]{2,12}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$'::text));
ALTER TABLE public.user_history ADD CONSTRAINT user_history_pkey PRIMARY KEY (id);
ALTER TABLE public.user_legs ADD CONSTRAINT user_legs_odds_check CHECK (((odds > (1)::numeric) AND (odds <= (500)::numeric)));
ALTER TABLE public.user_legs ADD CONSTRAINT user_legs_pkey PRIMARY KEY (id);
ALTER TABLE public.user_legs ADD CONSTRAINT user_legs_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'won'::text, 'lost'::text, 'void'::text])));
ALTER TABLE public.user_notifications ADD CONSTRAINT user_notifications_kind_check CHECK ((kind = ANY (ARRAY['comment'::text, 'reply'::text, 'reaction'::text, 'share'::text, 'follow'::text, 'goal'::text, 'won'::text, 'lost'::text, 'system'::text, 'mention'::text])));
ALTER TABLE public.user_notifications ADD CONSTRAINT user_notifications_pkey PRIMARY KEY (id);
ALTER TABLE public.user_posts ADD CONSTRAINT user_posts_body_check CHECK (((char_length(btrim(body)) >= 1) AND (char_length(btrim(body)) <= 1000)));
ALTER TABLE public.user_posts ADD CONSTRAINT user_posts_pkey PRIMARY KEY (id);
ALTER TABLE public.user_slips ADD CONSTRAINT user_slips_note_len_check CHECK (((note IS NULL) OR (char_length(note) <= 300)));
ALTER TABLE public.user_slips ADD CONSTRAINT user_slips_pkey PRIMARY KEY (id);
ALTER TABLE public.user_slips ADD CONSTRAINT user_slips_stake_check CHECK ((stake >= (1)::numeric));
ALTER TABLE public.user_slips ADD CONSTRAINT user_slips_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'won'::text, 'lost'::text, 'void'::text])));
ALTER TABLE public.user_slips ADD CONSTRAINT user_slips_total_odds_check CHECK ((total_odds > (1)::numeric));

-- ------------------------------------------------------------------ CHIAVI ESTERNE

ALTER TABLE private.admins ADD CONSTRAINT admins_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE private.push_link_codes ADD CONSTRAINT push_link_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE private.sessions ADD CONSTRAINT sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;
ALTER TABLE private.user_meta ADD CONSTRAINT user_meta_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.post_comments ADD CONSTRAINT post_comments_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public.post_shares ADD CONSTRAINT post_shares_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public.profiles ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.push_subscriptions ADD CONSTRAINT push_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public.slip_reactions ADD CONSTRAINT slip_reactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;
ALTER TABLE public.user_follows ADD CONSTRAINT user_follows_follower_fkey FOREIGN KEY (follower) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public.user_history ADD CONSTRAINT user_history_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public.user_legs ADD CONSTRAINT user_legs_slip_id_fkey FOREIGN KEY (slip_id) REFERENCES user_slips(id) ON DELETE CASCADE;
ALTER TABLE public.user_notifications ADD CONSTRAINT user_notifications_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public.user_notifications ADD CONSTRAINT user_notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public.user_posts ADD CONSTRAINT user_posts_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
ALTER TABLE public.user_slips ADD CONSTRAINT user_slips_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

-- ------------------------------------------------------------------ INDICI

CREATE INDEX api_events_ts_idx ON private.api_events USING btree (ts DESC);
CREATE INDEX api_runs_ts_idx ON private.api_runs USING btree (ts DESC);
CREATE INDEX push_link_codes_user_idx ON private.push_link_codes USING btree (user_id);
CREATE INDEX sessions_started_idx ON private.sessions USING btree (started_at DESC);
CREATE INDEX sessions_user_idx ON private.sessions USING btree (user_id, started_at DESC);
CREATE INDEX sessions_visitor_idx ON private.sessions USING btree (visitor_id, started_at DESC);
CREATE INDEX ix_slip_reactions_key ON public.slip_reactions USING btree (slip_key);
CREATE INDEX ix_user_history_user_ts ON public.user_history USING btree (user_id, ts);
CREATE INDEX ix_user_legs_slip ON public.user_legs USING btree (slip_id);
CREATE INDEX ix_user_legs_status_kickoff ON public.user_legs USING btree (status, kickoff);
CREATE INDEX ix_user_slips_created ON public.user_slips USING btree (created_at DESC);
CREATE INDEX ix_user_slips_user_status ON public.user_slips USING btree (user_id, status);
CREATE INDEX post_comments_post_idx ON public.post_comments USING btree (post_key, id);
CREATE INDEX post_comments_user_idx ON public.post_comments USING btree (user_id, id DESC);
CREATE INDEX post_shares_user_idx ON public.post_shares USING btree (user_id, id DESC);
CREATE INDEX push_subscriptions_user ON public.push_subscriptions USING btree (user_id);
CREATE INDEX slip_reactions_user_idx ON public.slip_reactions USING btree (user_id);
CREATE INDEX user_follows_target_idx ON public.user_follows USING btree (target, created_at DESC);
CREATE INDEX user_notifications_actor_idx ON public.user_notifications USING btree (actor_id, user_id, created_at DESC);
CREATE UNIQUE INDEX user_notifications_once ON public.user_notifications USING btree (user_id, post_key) WHERE (kind = ANY (ARRAY['goal'::text, 'won'::text, 'lost'::text]));
CREATE INDEX user_notifications_unread_idx ON public.user_notifications USING btree (user_id) WHERE (read_at IS NULL);
CREATE INDEX user_notifications_user_idx ON public.user_notifications USING btree (user_id, id DESC);
CREATE INDEX user_posts_created_idx ON public.user_posts USING btree (created_at DESC);
CREATE INDEX user_posts_user_idx ON public.user_posts USING btree (user_id, created_at DESC);
CREATE UNIQUE INDEX ux_profiles_username_ci ON public.profiles USING btree (lower(username));

-- ------------------------------------------------------------------ FUNZIONI

CREATE OR REPLACE FUNCTION private.add_daily(p_day date, p_source text, p_service text, p_model text, s jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
  INSERT INTO private.api_daily AS d (day, source, service, model, calls, ok, err, r429, ms, bytes)
  VALUES (p_day, p_source, left(p_service, 60), left(COALESCE(p_model, ''), 80),
          COALESCE((s->>'calls')::int, 0), COALESCE((s->>'ok')::int, 0), COALESCE((s->>'err')::int, 0),
          COALESCE((s->>'r429')::int, 0), COALESCE((s->>'ms')::bigint, 0), COALESCE((s->>'bytes')::bigint, 0))
  ON CONFLICT (day, source, service, model) DO UPDATE SET
    calls = d.calls + EXCLUDED.calls, ok = d.ok + EXCLUDED.ok, err = d.err + EXCLUDED.err,
    r429 = d.r429 + EXCLUDED.r429, ms = d.ms + EXCLUDED.ms, bytes = d.bytes + EXCLUDED.bytes
$function$
;

CREATE OR REPLACE FUNCTION private.assert_admin()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
BEGIN
  IF NOT public.is_admin() THEN
    RAISE EXCEPTION 'Solo per l''amministratore' USING ERRCODE = '42501';
  END IF;
END $function$
;

CREATE OR REPLACE FUNCTION private.audit(p_action text, p_target text, p_details jsonb DEFAULT NULL::jsonb)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
  INSERT INTO private.admin_audit(admin_id, action, target, details) VALUES (auth.uid(), p_action, p_target, p_details)
$function$
;

CREATE OR REPLACE FUNCTION private.is_banned(p_uid uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
  SELECT EXISTS (SELECT 1 FROM private.user_meta WHERE user_id = p_uid AND banned_at IS NOT NULL)
$function$
;

CREATE OR REPLACE FUNCTION private.upsert_push_subscription(p_user uuid, p_endpoint text, p_p256dh text, p_auth text, p_platform text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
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
$function$
;

CREATE OR REPLACE FUNCTION public.admin_api(p_days integer DEFAULT 14)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
BEGIN
  PERFORM private.assert_admin();
  p_days := LEAST(GREATEST(COALESCE(p_days, 14), 1), 90);
  RETURN jsonb_build_object(
    'daily', (SELECT COALESCE(jsonb_agg(row_to_json(d)::jsonb ORDER BY d.day, d.service, d.model), '[]') FROM private.api_daily d
              WHERE d.day > (now() AT TIME ZONE 'Europe/Rome')::date - p_days),
    'runs', (SELECT COALESCE(jsonb_agg(row_to_json(r)::jsonb ORDER BY r.ts DESC), '[]') FROM (
              SELECT id, ts, started_at, duration_s, trigger, run_id, ok, error, data FROM private.api_runs ORDER BY ts DESC LIMIT 120) r),
    'events', (SELECT COALESCE(jsonb_agg(row_to_json(e)::jsonb ORDER BY e.id DESC), '[]') FROM (
              SELECT e.*, p.username FROM private.api_events e LEFT JOIN public.profiles p ON p.id = e.user_id ORDER BY e.id DESC LIMIT 150) e)
  );
END $function$
;

CREATE OR REPLACE FUNCTION public.admin_content(p_limit integer DEFAULT 150)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
BEGIN
  PERFORM private.assert_admin();
  p_limit := LEAST(GREATEST(COALESCE(p_limit, 150), 1), 1000);
  RETURN jsonb_build_object(
    'comments', (SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.id DESC), '[]') FROM (
       SELECT c.id, c.post_key, c.parent_ref, c.body, c.created_at, c.user_id, p.username FROM public.post_comments c JOIN public.profiles p ON p.id = c.user_id ORDER BY c.id DESC LIMIT p_limit) x),
    'shares', (SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.id DESC), '[]') FROM (
       SELECT s.id, s.post_key, s.body, s.created_at, s.user_id, p.username FROM public.post_shares s JOIN public.profiles p ON p.id = s.user_id ORDER BY s.id DESC LIMIT p_limit) x),
    'slips', (SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.id DESC), '[]') FROM (
       SELECT s.id, s.created_at, s.stake::float8 stake, s.total_odds::float8 total_odds, s.status, s.payout::float8 payout, s.user_id, p.username,
              (SELECT count(*) FROM public.user_legs l WHERE l.slip_id = s.id) legs,
              (SELECT count(*) FROM public.user_legs l WHERE l.slip_id = s.id AND l.status = 'pending') legs_pending,
              (SELECT min(kickoff) FROM public.user_legs l WHERE l.slip_id = s.id) first_kickoff,
              (SELECT string_agg(l.home || '-' || l.away || ' ' || l.market || ':' || l.selection, ' · ' ORDER BY l.id) FROM public.user_legs l WHERE l.slip_id = s.id) summary
       FROM public.user_slips s JOIN public.profiles p ON p.id = s.user_id ORDER BY s.id DESC LIMIT p_limit) x),
    'audit', (SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.id DESC), '[]') FROM (
       SELECT a.*, p.username AS admin_name FROM private.admin_audit a LEFT JOIN public.profiles p ON p.id = a.admin_id ORDER BY a.id DESC LIMIT 200) x)
  );
END $function$
;

CREATE OR REPLACE FUNCTION public.admin_delete_content(p_kind text, p_id bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
DECLARE v_row jsonb;
BEGIN
  PERFORM private.assert_admin();
  IF p_kind = 'comment' THEN
    DELETE FROM public.post_comments WHERE id = p_id RETURNING to_jsonb(post_comments.*) INTO v_row;
  ELSIF p_kind = 'share' THEN
    DELETE FROM public.post_shares WHERE id = p_id RETURNING to_jsonb(post_shares.*) INTO v_row;
  ELSE
    RAISE EXCEPTION 'Tipo non valido';
  END IF;
  PERFORM private.audit('delete_' || p_kind, v_row->>'user_id', v_row);
  RETURN jsonb_build_object('ok', v_row IS NOT NULL);
END $function$
;

CREATE OR REPLACE FUNCTION public.admin_delete_user(p_uid uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public', 'auth'
AS $function$
DECLARE v_name text;
BEGIN
  PERFORM private.assert_admin();
  IF p_uid = auth.uid() THEN RAISE EXCEPTION 'Non puoi eliminare il tuo account da qui'; END IF;
  SELECT username INTO v_name FROM public.profiles WHERE id = p_uid;
  PERFORM private.audit('delete_user', p_uid::text, jsonb_build_object('username', v_name));
  DELETE FROM auth.users WHERE id = p_uid;
  DELETE FROM public.profiles WHERE id = p_uid;
  RETURN jsonb_build_object('ok', true);
END $function$
;

CREATE OR REPLACE FUNCTION public.admin_log_action(p_action text, p_target text, p_details jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
BEGIN
  PERFORM private.assert_admin();
  PERFORM private.audit(left(p_action, 40), left(p_target, 80), p_details);
END $function$
;

CREATE OR REPLACE FUNCTION public.admin_notify(p_uid uuid, p_title text, p_body text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
DECLARE v_n integer;
BEGIN
  PERFORM private.assert_admin();
  IF char_length(trim(COALESCE(p_title, ''))) < 1 THEN RAISE EXCEPTION 'Serve un titolo'; END IF;
  INSERT INTO public.user_notifications(user_id, kind, actor_name, post_key, preview)
  SELECT p.id, 'system', left(trim(p_title), 80), 'system', left(trim(COALESCE(p_body, '')), 300)
  FROM public.profiles p WHERE p_uid IS NULL OR p.id = p_uid;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  PERFORM private.audit('notify', COALESCE(p_uid::text, 'tutti'), jsonb_build_object('title', p_title, 'body', p_body, 'n', v_n));
  RETURN jsonb_build_object('ok', true, 'sent', v_n);
END $function$
;

CREATE OR REPLACE FUNCTION public.admin_overview(p_days integer DEFAULT 30)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
DECLARE v_from timestamptz; r jsonb;
BEGIN
  PERFORM private.assert_admin();
  p_days := LEAST(GREATEST(COALESCE(p_days, 30), 1), 365);
  v_from := now() - make_interval(days => p_days);
  WITH s AS (SELECT * FROM private.sessions WHERE started_at >= v_from),
       who AS (SELECT COALESCE(user_id::text, visitor_id) AS k, user_id, started_at, last_at FROM private.sessions)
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
    'by_day', (SELECT COALESCE(jsonb_agg(jsonb_build_object('d', d, 'signups', su, 'visitors', vi, 'users', us, 'sessions', se, 'slips', sl, 'comments', co) ORDER BY d), '[]')
               FROM (SELECT g::date d,
                       (SELECT count(*) FROM public.profiles WHERE (created_at AT TIME ZONE 'Europe/Rome')::date = g::date) su,
                       (SELECT count(DISTINCT visitor_id) FROM private.sessions WHERE (last_at AT TIME ZONE 'Europe/Rome')::date = g::date) vi,
                       (SELECT count(DISTINCT user_id) FROM private.sessions WHERE user_id IS NOT NULL AND (last_at AT TIME ZONE 'Europe/Rome')::date = g::date) us,
                       (SELECT count(*) FROM private.sessions WHERE (started_at AT TIME ZONE 'Europe/Rome')::date = g::date) se,
                       (SELECT count(*) FROM public.user_slips WHERE (created_at AT TIME ZONE 'Europe/Rome')::date = g::date) sl,
                       (SELECT count(*) FROM public.post_comments WHERE (created_at AT TIME ZONE 'Europe/Rome')::date = g::date) co
                     FROM generate_series((now() AT TIME ZONE 'Europe/Rome')::date - (p_days - 1), (now() AT TIME ZONE 'Europe/Rome')::date, interval '1 day') g) x),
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
END $function$
;

CREATE OR REPLACE FUNCTION public.admin_sessions(p_limit integer DEFAULT 300)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
BEGIN
  PERFORM private.assert_admin();
  RETURN (SELECT COALESCE(jsonb_agg(row_to_json(x)::jsonb ORDER BY x.last_at DESC), '[]') FROM (
    SELECT s.*, p.username FROM private.sessions s LEFT JOIN public.profiles p ON p.id = s.user_id
    ORDER BY s.last_at DESC LIMIT LEAST(GREATEST(COALESCE(p_limit, 300), 1), 2000)) x);
END $function$
;

CREATE OR REPLACE FUNCTION public.admin_set_ban(p_uid uuid, p_banned boolean, p_reason text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
BEGIN
  PERFORM private.assert_admin();
  IF p_uid = auth.uid() THEN RAISE EXCEPTION 'Non puoi sospendere te stesso'; END IF;
  INSERT INTO private.user_meta(user_id, banned_at, ban_reason)
  VALUES (p_uid, CASE WHEN p_banned THEN now() END, CASE WHEN p_banned THEN left(p_reason, 300) END)
  ON CONFLICT (user_id) DO UPDATE SET banned_at = EXCLUDED.banned_at, ban_reason = EXCLUDED.ban_reason;
  PERFORM private.audit(CASE WHEN p_banned THEN 'ban' ELSE 'unban' END, p_uid::text, jsonb_build_object('reason', p_reason));
  RETURN jsonb_build_object('ok', true);
END $function$
;

CREATE OR REPLACE FUNCTION public.admin_set_setting(p_key text, p_value jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
BEGIN
  PERFORM private.assert_admin();
  INSERT INTO public.app_settings(key, value, updated_at, updated_by) VALUES (p_key, p_value, now(), auth.uid())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now(), updated_by = auth.uid();
  PERFORM private.audit('setting', p_key, jsonb_build_object('value', p_value));
  RETURN jsonb_build_object('ok', true);
END $function$
;

CREATE OR REPLACE FUNCTION public.admin_settle_slip(p_id bigint, p_status text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
DECLARE s record; v_payout numeric; v_eq numeric;
BEGIN
  PERFORM private.assert_admin();
  IF p_status NOT IN ('void', 'won', 'lost') THEN RAISE EXCEPTION 'Esito non valido'; END IF;
  SELECT * INTO s FROM public.user_slips WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Schedina non trovata'; END IF;
  IF s.status <> 'pending' THEN RAISE EXCEPTION 'La schedina è già chiusa (%)', s.status; END IF;
  v_payout := CASE p_status WHEN 'void' THEN s.stake WHEN 'won' THEN round(s.stake * s.total_odds, 2) ELSE 0 END;
  UPDATE public.user_legs SET status = p_status WHERE slip_id = p_id AND status = 'pending' AND p_status <> 'won';
  UPDATE public.user_legs SET status = 'won' WHERE slip_id = p_id AND status = 'pending' AND p_status = 'won';
  UPDATE public.user_slips SET status = p_status, payout = v_payout, settled_at = now() WHERE id = p_id;
  IF v_payout > 0 THEN UPDATE public.profiles SET bankroll = round(bankroll + v_payout, 2) WHERE id = s.user_id; END IF;
  SELECT round(p.bankroll + COALESCE((SELECT sum(stake) FROM public.user_slips WHERE user_id = p.id AND status = 'pending'), 0), 2)
    INTO v_eq FROM public.profiles p WHERE p.id = s.user_id;
  INSERT INTO public.user_history(user_id, equity) VALUES (s.user_id, v_eq);
  PERFORM private.audit('settle_slip', s.user_id::text, jsonb_build_object('slip_id', p_id, 'status', p_status, 'payout', v_payout));
  RETURN jsonb_build_object('ok', true, 'payout', v_payout);
END $function$
;

CREATE OR REPLACE FUNCTION public.admin_update_user(p_uid uuid, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
DECLARE v_pending numeric; v_bank numeric; v_name text;
BEGIN
  PERFORM private.assert_admin();
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_uid) THEN RAISE EXCEPTION 'Persona non trovata'; END IF;
  IF p ? 'username' THEN
    v_name := trim(p->>'username');
    IF char_length(v_name) NOT BETWEEN 2 AND 24 THEN RAISE EXCEPTION 'Il nickname deve avere 2-24 caratteri'; END IF;
    IF EXISTS (SELECT 1 FROM public.profiles WHERE lower(username) = lower(v_name) AND id <> p_uid) THEN RAISE EXCEPTION 'Nickname già in uso'; END IF;
    UPDATE public.profiles SET username = v_name WHERE id = p_uid;
  END IF;
  IF p ? 'color' THEN UPDATE public.profiles SET color = p->>'color' WHERE id = p_uid; END IF;
  IF p ? 'bio' THEN UPDATE public.profiles SET bio = NULLIF(left(trim(p->>'bio'), 160), '') WHERE id = p_uid; END IF;
  IF p ? 'avatar' THEN UPDATE public.profiles SET avatar = NULLIF(p->>'avatar', '') WHERE id = p_uid; END IF;
  IF p ? 'start_bankroll' THEN UPDATE public.profiles SET start_bankroll = round((p->>'start_bankroll')::numeric, 2) WHERE id = p_uid; END IF;
  IF COALESCE((p->>'reset_reloads')::boolean, false) THEN UPDATE public.profiles SET reloads_count = 0, last_reload_at = NULL WHERE id = p_uid; END IF;
  IF p ? 'bankroll' OR p ? 'add_bankroll' THEN
    SELECT bankroll INTO v_bank FROM public.profiles WHERE id = p_uid FOR UPDATE;
    v_bank := CASE WHEN p ? 'bankroll' THEN (p->>'bankroll')::numeric ELSE v_bank + (p->>'add_bankroll')::numeric END;
    IF v_bank < 0 THEN RAISE EXCEPTION 'Il saldo non può essere negativo'; END IF;
    UPDATE public.profiles SET bankroll = round(v_bank, 2) WHERE id = p_uid;
    SELECT COALESCE(sum(stake), 0) INTO v_pending FROM public.user_slips WHERE user_id = p_uid AND status = 'pending';
    INSERT INTO public.user_history(user_id, equity) VALUES (p_uid, round(v_bank + v_pending, 2));
  END IF;
  IF p ? 'note' THEN
    INSERT INTO private.user_meta(user_id, note) VALUES (p_uid, NULLIF(p->>'note', ''))
    ON CONFLICT (user_id) DO UPDATE SET note = EXCLUDED.note;
  END IF;
  PERFORM private.audit('update_user', p_uid::text, p);
  RETURN jsonb_build_object('ok', true);
END $function$
;

CREATE OR REPLACE FUNCTION public.admin_user_detail(p_uid uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
BEGIN
  PERFORM private.assert_admin();
  RETURN jsonb_build_object(
    'sessions', (SELECT COALESCE(jsonb_agg(row_to_json(s)::jsonb ORDER BY s.started_at DESC), '[]') FROM (SELECT * FROM private.sessions WHERE user_id = p_uid ORDER BY started_at DESC LIMIT 100) s),
    'slips', (SELECT COALESCE(jsonb_agg(jsonb_build_object('id', s.id, 'created_at', s.created_at, 'stake', s.stake, 'total_odds', s.total_odds,
                 'status', s.status, 'payout', s.payout, 'settled_at', s.settled_at, 'system', s.system_json IS NOT NULL,
                 'legs', (SELECT jsonb_agg(jsonb_build_object('home', l.home, 'away', l.away, 'market', l.market, 'selection', l.selection, 'odds', l.odds, 'status', l.status, 'kickoff', l.kickoff) ORDER BY l.id) FROM public.user_legs l WHERE l.slip_id = s.id))
                 ORDER BY s.id DESC), '[]') FROM (SELECT * FROM public.user_slips WHERE user_id = p_uid ORDER BY id DESC LIMIT 100) s),
    'comments', (SELECT COALESCE(jsonb_agg(row_to_json(c)::jsonb ORDER BY c.id DESC), '[]') FROM (SELECT id, post_key, parent_ref, body, created_at FROM public.post_comments WHERE user_id = p_uid ORDER BY id DESC LIMIT 100) c),
    'history', (SELECT COALESCE(jsonb_agg(jsonb_build_object('ts', ts, 'equity', equity) ORDER BY ts), '[]') FROM public.user_history WHERE user_id = p_uid),
    'audit', (SELECT COALESCE(jsonb_agg(row_to_json(a)::jsonb ORDER BY a.id DESC), '[]') FROM (SELECT * FROM private.admin_audit WHERE target = p_uid::text ORDER BY id DESC LIMIT 50) a)
  );
END $function$
;

CREATE OR REPLACE FUNCTION public.admin_users()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
DECLARE r jsonb;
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
    FROM public.profiles p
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
END $function$
;

CREATE OR REPLACE FUNCTION public.check_rate_limit(p_bucket text, p_limit integer, p_window_sec integer)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
DECLARE
  v_hits integer;
BEGIN
  INSERT INTO private.rate_limits(bucket, hits, window_start)
  VALUES (p_bucket, 1, now())
  ON CONFLICT (bucket) DO UPDATE
    SET hits = CASE
          WHEN private.rate_limits.window_start + make_interval(secs => p_window_sec) < now() THEN 1
          ELSE private.rate_limits.hits + 1
        END,
        window_start = CASE
          WHEN private.rate_limits.window_start + make_interval(secs => p_window_sec) < now() THEN now()
          ELSE private.rate_limits.window_start
        END
  RETURNING hits INTO v_hits;

  DELETE FROM private.rate_limits WHERE window_start < now() - interval '24 hours';
  RETURN v_hits <= p_limit;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.claim_bankroll_reload()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_bankroll numeric(12,2); v_pending numeric(12,2); v_reloads integer; v_last timestamptz; v_new_bankroll numeric(12,2);
  v_cfg jsonb := public.setting('reload', '{"amount": 250, "threshold": 50, "cooldown_days": 7}');
  v_amount numeric := COALESCE((v_cfg->>'amount')::numeric, 250);
  v_threshold numeric := COALESCE((v_cfg->>'threshold')::numeric, 50);
  v_days integer := COALESCE((v_cfg->>'cooldown_days')::integer, 7);
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Accesso richiesto' USING ERRCODE = '42501'; END IF;
  IF private.is_banned(v_uid) THEN RAISE EXCEPTION 'Il tuo account è sospeso' USING ERRCODE = '42501'; END IF;
  SELECT bankroll, reloads_count, last_reload_at INTO v_bankroll, v_reloads, v_last FROM public.profiles WHERE id = v_uid FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Profilo non trovato'; END IF;
  SELECT COALESCE(SUM(stake), 0) INTO v_pending FROM public.user_slips WHERE user_id = v_uid AND status = 'pending';
  IF v_bankroll + v_pending >= v_threshold THEN
    RAISE EXCEPTION 'La ricarica si attiva solo quando il saldo totale scende sotto % €', v_threshold;
  END IF;
  IF v_last IS NOT NULL AND v_last > now() - make_interval(days => v_days) THEN
    RAISE EXCEPTION 'Puoi richiedere una ricarica gratuita una volta ogni % giorni', v_days;
  END IF;
  v_new_bankroll := round(v_bankroll + v_amount, 2);
  v_reloads := v_reloads + 1;
  UPDATE public.profiles SET bankroll = v_new_bankroll, reloads_count = v_reloads, last_reload_at = now() WHERE id = v_uid;
  INSERT INTO public.user_history (user_id, equity) VALUES (v_uid, round(v_new_bankroll + v_pending, 2));
  RETURN jsonb_build_object('ok', true, 'bankroll', v_new_bankroll::float8, 'reloads_count', v_reloads);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.create_push_link_code()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private', 'extensions'
AS $function$
declare v_uid uuid := auth.uid(); v_code text;
begin
  if v_uid is null then raise exception 'Accedi per attivare gli avvisi' using errcode = '42501'; end if;
  delete from private.push_link_codes where expires_at < now() or user_id = v_uid;
  v_code := encode(extensions.gen_random_bytes(18), 'hex');
  insert into private.push_link_codes (code, user_id, expires_at) values (v_code, v_uid, now() + interval '10 minutes');
  return v_code;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.delete_app_push_token(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if auth.uid() is null then raise exception 'Accesso richiesto' using errcode = '42501'; end if;
  delete from public.push_subscriptions where endpoint = 'fcm:' || p_token and user_id = auth.uid();
  return jsonb_build_object('ok', true);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.delete_my_push_devices(p_platform text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_n integer;
begin
  if auth.uid() is null then raise exception 'Accesso richiesto' using errcode = '42501'; end if;
  delete from public.push_subscriptions where user_id = auth.uid() and (p_platform is null or platform = p_platform);
  get diagnostics v_n = row_count;
  return v_n;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.delete_push_subscription(p_endpoint text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
  return jsonb_build_object('ok', true);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.gemini_cooldowns()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
  SELECT COALESCE(jsonb_object_agg(model, jsonb_build_object(
           'until', extract(epoch FROM until), 'reason', reason, 'source', source)), '{}'::jsonb)
  FROM private.gemini_cooldowns WHERE until > now()
$function$
;

CREATE OR REPLACE FUNCTION public.get_llm_key(p_provider text)
 RETURNS text
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
  SELECT api_key FROM private.llm_keys WHERE provider = p_provider
$function$
;

CREATE OR REPLACE FUNCTION public.get_my_notif_prefs()
 RETURNS jsonb
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select coalesce((select notif_prefs from public.profiles where id = auth.uid()), '{}'::jsonb);
$function$
;

CREATE OR REPLACE FUNCTION public.get_period_leaderboard(p_days integer DEFAULT 7)
 RETURNS TABLE(id uuid, username text, color text, reloads_count integer, n integer, won integer, lost integer, staked double precision, returned double precision, profit double precision, roi double precision)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    p.id, p.username, p.color, p.reloads_count,
    COUNT(s.id)::integer AS n,
    COUNT(s.id) FILTER (WHERE s.status = 'won')::integer AS won,
    COUNT(s.id) FILTER (WHERE s.status = 'lost')::integer AS lost,
    COALESCE(SUM(s.stake), 0)::double precision AS staked,
    COALESCE(SUM(s.payout), 0)::double precision AS returned,
    ROUND(COALESCE(SUM(s.payout - s.stake), 0), 2)::double precision AS profit,
    CASE WHEN COALESCE(SUM(s.stake), 0) > 0
         THEN ROUND(100.0 * SUM(s.payout - s.stake) / SUM(s.stake), 2)::double precision
         ELSE 0.0::double precision END AS roi
  FROM public.profiles p
  JOIN public.user_slips s ON s.user_id = p.id
  WHERE s.status <> 'pending'
    AND s.settled_at >= now() - make_interval(days => GREATEST(1, LEAST(p_days, 365)))
  GROUP BY p.id, p.username, p.color, p.reloads_count
  ORDER BY profit DESC, roi DESC, n DESC
  LIMIT 1000;
$function$
;

CREATE OR REPLACE FUNCTION public.guard_email_signup()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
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
END $function$
;

CREATE OR REPLACE FUNCTION public.guard_user_actions()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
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
  IF TG_TABLE_NAME IN ('post_comments', 'post_shares') AND public.setting('comments_enabled', 'true') = 'false'::jsonb THEN
    RAISE EXCEPTION 'Commenti e condivisioni sono momentaneamente sospesi' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END $function$
;

CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_raw text; v_base text; v_candidate text; v_suffix integer := 0;
  v_colors text[] := ARRAY['#6366f1','#10b981','#f97316','#3b82f6','#ec4899','#14b8a6'];
  v_color text;
  v_bonus numeric := COALESCE((public.setting('signup_bonus', '1000') #>> '{}')::numeric, 1000);
BEGIN
  IF COALESCE(NEW.raw_app_meta_data->>'provider', 'email') = 'email' THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = NEW.id) THEN RETURN NEW; END IF;
  IF public.setting('signups_enabled', 'true') = 'false'::jsonb OR public.setting('maintenance', 'false') = 'true'::jsonb THEN
    RAISE EXCEPTION 'Le nuove iscrizioni sono momentaneamente chiuse';
  END IF;
  v_raw := COALESCE(
    NULLIF(trim(NEW.raw_user_meta_data->>'given_name'), ''),
    NULLIF(split_part(trim(COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'name', '')), ' ', 1), ''),
    NULLIF(split_part(COALESCE(NEW.email, ''), '@', 1), ''),
    'Giocatore');
  v_base := trim(regexp_replace(v_raw, '[^[:alnum:] _.-]+', '', 'g'));
  IF char_length(v_base) < 2 THEN v_base := 'Giocatore'; END IF;
  v_base := left(v_base, 20);
  v_color := v_colors[1 + (abs(hashtext(NEW.id::text)) % array_length(v_colors, 1))];
  LOOP
    v_candidate := CASE WHEN v_suffix = 0 THEN v_base ELSE left(v_base, 20 - length(v_suffix::text)) || v_suffix::text END;
    BEGIN
      INSERT INTO public.profiles (id, username, color, bankroll, start_bankroll) VALUES (NEW.id, v_candidate, v_color, v_bonus, v_bonus);
      INSERT INTO public.user_history (user_id, equity) VALUES (NEW.id, v_bonus);
      EXIT;
    EXCEPTION WHEN unique_violation THEN
      IF EXISTS (SELECT 1 FROM public.profiles WHERE id = NEW.id) THEN EXIT; END IF;
      v_suffix := v_suffix + 1;
      IF v_suffix > 9999 THEN
        v_candidate := 'User_' || left(replace(NEW.id::text, '-', ''), 8);
        INSERT INTO public.profiles (id, username, color, bankroll, start_bankroll) VALUES (NEW.id, v_candidate, v_color, v_bonus, v_bonus)
        ON CONFLICT (id) DO NOTHING;
        INSERT INTO public.user_history (user_id, equity) VALUES (NEW.id, v_bonus);
        EXIT;
      END IF;
    END;
  END LOOP;
  RETURN NEW;
END;
$function$
;

CREATE OR REPLACE FUNCTION public.ingest_api_run(p_hash text, p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
DECLARE v_day date := (now() AT TIME ZONE 'Europe/Rome')::date; k text; v jsonb;
BEGIN
  IF NOT public.verify_cron_secret('settle_slips', p_hash) THEN
    RAISE EXCEPTION 'Non autorizzato' USING ERRCODE = '42501';
  END IF;
  IF pg_column_size(p) > 300000 THEN
    RAISE EXCEPTION 'Dati troppo grandi';
  END IF;
  INSERT INTO private.api_runs(started_at, duration_s, trigger, run_id, ok, error, data)
  VALUES ((p->>'started_at')::timestamptz, (p->>'duration_s')::numeric, left(p->>'trigger', 40), left(p->>'run_id', 40),
          COALESCE((p->>'ok')::boolean, true), left(p->>'error', 2000), p);
  FOR k, v IN SELECT * FROM jsonb_each(COALESCE(p->'services', '{}'::jsonb)) LOOP
    IF k <> 'gemini' THEN PERFORM private.add_daily(v_day, 'cloud', k, '', v); END IF;
  END LOOP;
  FOR k, v IN SELECT * FROM jsonb_each(COALESCE(p->'gemini', '{}'::jsonb)) LOOP
    PERFORM private.add_daily(v_day, 'cloud', 'gemini', k, v);
  END LOOP;
  DELETE FROM private.api_runs WHERE ts < now() - interval '30 days';
  DELETE FROM private.api_events WHERE ts < now() - interval '60 days';
  DELETE FROM private.sessions WHERE started_at < now() - interval '365 days';
  RETURN jsonb_build_object('ok', true);
END $function$
;

CREATE OR REPLACE FUNCTION public.is_admin()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
  SELECT auth.uid() IS NOT NULL AND EXISTS (SELECT 1 FROM private.admins WHERE user_id = auth.uid())
$function$
;

CREATE OR REPLACE FUNCTION public.is_reserved_username(p text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT lower(public.norm_username(p)) = ANY (ARRAY[
    'marco','giulia','luca','sofia','andrea','davide','el loco','nonna pina','il conte','ottavio',
    'gennaro','chiara','ettore','tommaso','elena','rocco','aurora','franco','sandro','matteo',
    'ugo','lorenza','nicola','gianna','irene',
    'combibet','admin','amministratore','agente','agente ia','sistema'])
$function$
;

CREATE OR REPLACE FUNCTION public.issue_signup_ticket(p_email text)
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
  DELETE FROM private.signup_tickets WHERE expires_at < now() - interval '1 hour';
  INSERT INTO private.signup_tickets(email, expires_at) VALUES (lower(btrim(p_email)), now() + interval '2 minutes')
  ON CONFLICT (email) DO UPDATE SET expires_at = EXCLUDED.expires_at;
$function$
;

CREATE OR REPLACE FUNCTION public.log_api_event(p_source text, p_service text, p_model text, p_status integer, p_ok boolean, p_ms integer, p_user uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
BEGIN
  INSERT INTO private.api_events(source, service, model, status, ok, ms, user_id)
  VALUES (left(p_source, 40), left(p_service, 40), left(p_model, 80), p_status, p_ok, p_ms, p_user);
  PERFORM private.add_daily((now() AT TIME ZONE 'Europe/Rome')::date, left(p_source, 40), left(p_service, 40), COALESCE(p_model, ''),
    jsonb_build_object('calls', 1, 'ok', CASE WHEN p_ok THEN 1 ELSE 0 END, 'err', CASE WHEN p_ok THEN 0 ELSE 1 END,
                       'r429', CASE WHEN p_status = 429 THEN 1 ELSE 0 END, 'ms', COALESCE(p_ms, 0)));
END $function$
;

CREATE OR REPLACE FUNCTION public.my_push_devices()
 RETURNS integer
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  select count(*)::integer from public.push_subscriptions where user_id = auth.uid();
$function$
;

CREATE OR REPLACE FUNCTION public.norm_username(p text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$ SELECT btrim(regexp_replace(COALESCE(p, ''), '\s+', ' ', 'g')) $function$
;

CREATE OR REPLACE FUNCTION public.notify_mentions(p_body text, p_actor uuid, p_post_key text, p_ref text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
END $function$
;

CREATE OR REPLACE FUNCTION public.notify_on_follow()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
END $function$
;

CREATE OR REPLACE FUNCTION public.notify_on_post_comment()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
END $function$
;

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
  VALUES (v_owner, 'share', NEW.user_id, COALESCE(v_actor.username, 'Giocatore'), v_actor.avatar, v_actor.color, NEW.post_key, left(COALESCE(NEW.body, ''), 140));
  RETURN NEW;
END $function$
;

CREATE OR REPLACE FUNCTION public.notify_on_slip_reaction()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
END $function$
;

CREATE OR REPLACE FUNCTION public.place_user_slip(p_user_id uuid, p_stake numeric, p_legs jsonb, p_note text DEFAULT NULL::text, p_system_json jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_bankroll numeric(12,2); v_stake numeric(12,2); v_total_odds numeric(12,4) := 1; v_prod numeric := 1;
  v_leg jsonb; v_leg_odds numeric; v_slip_id bigint; v_new_bankroll numeric(12,2); v_at_risk numeric(12,2);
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
  END LOOP;
  IF p_system_json IS NOT NULL THEN
    v_total_odds := round(COALESCE((p_system_json->>'effective_odds')::numeric, 0), 2);
  ELSE
    v_total_odds := round(v_prod, 2);
  END IF;
  IF v_total_odds <= 1 THEN RAISE EXCEPTION 'Quota totale non valida'; END IF;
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
$function$
;

CREATE OR REPLACE FUNCTION public.plain_mentions(p text)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
  SELECT regexp_replace(COALESCE(p, ''), '@\[([^\]]{1,40})\]\([^)]{1,40}\)', '@\1', 'g')
$function$
;

CREATE OR REPLACE FUNCTION public.post_comments_mentions()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.notify_mentions(NEW.body, NEW.user_id, NEW.post_key, 'u:' || NEW.id);
  RETURN NEW;
END $function$
;

CREATE OR REPLACE FUNCTION public.post_comments_rate_limit()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
END $function$
;

CREATE OR REPLACE FUNCTION public.post_key_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NOT public.valid_post_key(CASE WHEN TG_TABLE_NAME = 'slip_reactions' THEN to_jsonb(NEW)->>'slip_key' ELSE to_jsonb(NEW)->>'post_key' END) THEN
    RAISE EXCEPTION 'Questo post non esiste più' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $function$
;

CREATE OR REPLACE FUNCTION public.profiles_username_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  NEW.username := public.norm_username(NEW.username);
  IF public.is_reserved_username(NEW.username) THEN
    RAISE EXCEPTION 'Questo nickname è il nome di un agente IA, scegline un altro' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END $function$
;

CREATE OR REPLACE FUNCTION public.push_on_notification()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'extensions'
AS $function$
declare v_secret text;
begin
  if not exists (select 1 from public.push_subscriptions where user_id = new.user_id) then return new; end if;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'combibet_internal';
  perform net.http_post(
    url := 'https://xhlhsiltxykujgsvewlj.supabase.co/functions/v1/send-push',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret', v_secret),
    body := jsonb_build_object('id', new.id));
  return new;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.reaction_counts()
 RETURNS TABLE(slip_key text, emoji text, cnt integer)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT r.slip_key, r.emoji, count(*)::integer FROM public.slip_reactions r GROUP BY r.slip_key, r.emoji
$function$
;

CREATE OR REPLACE FUNCTION public.record_live_score(p_event_id text, p_h integer, p_a integer)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
declare
  v_ph integer;
  v_pa integer;
  v_had boolean;
  v_n integer := 0;
  r record;
  v_scorer text;
begin
  if p_event_id is null or p_h is null or p_a is null then return 0; end if;
  select h, a into v_ph, v_pa from private.live_scores where event_id = p_event_id;
  v_had := found;
  insert into private.live_scores (event_id, h, a, updated_at) values (p_event_id, p_h, p_a, now())
    on conflict (event_id) do update set h = excluded.h, a = excluded.a, updated_at = now();
  if not v_had or (p_h + p_a) <= (v_ph + v_pa) then return 0; end if;

  for r in
    select distinct on (s.user_id) s.user_id, l.home, l.away, l.market_label, l.selection
    from public.user_legs l join public.user_slips s on s.id = l.slip_id
    where l.event_id = p_event_id and l.status = 'pending' and s.status = 'pending'
    order by s.user_id, s.id desc
  loop
    v_scorer := case when p_h > v_ph and p_a = v_pa then r.home
                     when p_a > v_pa and p_h = v_ph then r.away
                     else r.home || ' – ' || r.away end;
    insert into public.user_notifications (user_id, kind, post_key, actor_name, preview)
    values (r.user_id, 'goal', 'goal:' || p_event_id || ':' || p_h || '-' || p_a,
            '⚽ Gol ' || v_scorer || '!',
            r.home || ' ' || p_h || '–' || p_a || ' ' || r.away || ' · La tua giocata: '
              || trim(coalesce(r.market_label, '') || ' ' || coalesce(r.selection, '')))
    on conflict do nothing;
    v_n := v_n + 1;
  end loop;
  delete from private.live_scores where updated_at < now() - interval '2 days';
  return v_n;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.report_gemini_cooldown(p_model text, p_until timestamp with time zone, p_reason text, p_source text, p_hash text DEFAULT NULL::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.verify_cron_secret('settle_slips', p_hash) THEN
    RAISE EXCEPTION 'Non autorizzato' USING ERRCODE = '42501';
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
END $function$
;

CREATE OR REPLACE FUNCTION public.save_app_push_token(p_token text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_n integer;
begin
  if v_uid is null then raise exception 'Accedi per attivare gli avvisi' using errcode = '42501'; end if;
  if p_token is null or length(p_token) not between 20 and 4096 or p_token !~ '^[A-Za-z0-9_:.\-]+$' then
    raise exception 'Token di notifica non valido';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, platform)
  values (v_uid, 'fcm:' || p_token, 'fcm', 'fcm', 'app')
  on conflict (endpoint) do update set user_id = excluded.user_id, platform = 'app', created_at = now();
  delete from public.push_subscriptions where user_id = v_uid and platform = 'android';
  delete from public.push_subscriptions where id in (
    select id from public.push_subscriptions where user_id = v_uid order by created_at desc offset 10);
  select count(*) into v_n from public.push_subscriptions where user_id = v_uid;
  return jsonb_build_object('ok', true, 'devices', v_n);
end;
$function$
;

CREATE OR REPLACE FUNCTION public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_platform text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Accedi per attivare gli avvisi' using errcode = '42501'; end if;
  return jsonb_build_object('ok', true, 'devices', private.upsert_push_subscription(v_uid, p_endpoint, p_p256dh, p_auth, p_platform));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.save_push_subscription_with_code(p_code text, p_endpoint text, p_p256dh text, p_auth text, p_platform text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'private'
AS $function$
declare v_uid uuid;
begin
  select user_id into v_uid from private.push_link_codes where code = p_code and expires_at > now();
  if v_uid is null then raise exception 'Il collegamento è scaduto: riprova dall''app'; end if;
  delete from private.push_link_codes where code = p_code;
  return jsonb_build_object('ok', true, 'devices', private.upsert_push_subscription(v_uid, p_endpoint, p_p256dh, p_auth, p_platform));
end;
$function$
;

CREATE OR REPLACE FUNCTION public.secure_identity_link()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
END $function$
;

CREATE OR REPLACE FUNCTION public.set_my_avatar(p_avatar text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_av text := trim(COALESCE(p_avatar, ''));
  v_prefix text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Accesso richiesto' USING ERRCODE = '42501';
  END IF;
  v_prefix := 'https://xhlhsiltxykujgsvewlj.supabase.co/storage/v1/object/public/avatars/' || v_uid::text || '/';
  IF v_av = '' THEN
    v_av := NULL;
  ELSIF v_av ~ '^preset:[a-z0-9-]{1,32}$' THEN
    NULL;
  ELSIF left(v_av, length(v_prefix)) = v_prefix AND substr(v_av, length(v_prefix) + 1) ~ '^[A-Za-z0-9_.-]{1,64}(\?v=[0-9]{1,16})?$' THEN
    NULL;
  ELSE
    RAISE EXCEPTION 'Avatar non valido' USING ERRCODE = '22023';
  END IF;
  UPDATE public.profiles SET avatar = v_av WHERE id = v_uid;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profilo non trovato' USING ERRCODE = 'P0002';
  END IF;
  RETURN json_build_object('ok', true, 'avatar', v_av);
END;
$function$
;

CREATE OR REPLACE FUNCTION public.set_my_bio(p_bio text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_uid uuid := auth.uid(); v_bio text := nullif(trim(COALESCE(p_bio, '')), '');
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Accesso richiesto' USING ERRCODE = '42501'; END IF;
  IF v_bio IS NOT NULL AND char_length(v_bio) > 160 THEN v_bio := left(v_bio, 160); END IF;
  UPDATE public.profiles SET bio = v_bio WHERE id = v_uid;
  RETURN json_build_object('ok', true, 'bio', v_bio);
END $function$
;

CREATE OR REPLACE FUNCTION public.set_my_notif_prefs(p_prefs jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_uid uuid := auth.uid(); v_clean jsonb := '{}'::jsonb; k text;
begin
  if v_uid is null then raise exception 'Accesso richiesto' using errcode = '42501'; end if;
  if p_prefs is null or jsonb_typeof(p_prefs) <> 'object' then raise exception 'Preferenze non valide'; end if;
  foreach k in array array['goal','result','comment','reaction','follow','system'] loop
    if jsonb_typeof(p_prefs->k) = 'boolean' then v_clean := v_clean || jsonb_build_object(k, p_prefs->k); end if;
  end loop;
  update public.profiles set notif_prefs = v_clean where id = v_uid;
  return v_clean;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.setting(p_key text, p_default jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT COALESCE((SELECT value FROM public.app_settings WHERE key = p_key), p_default)
$function$
;

CREATE OR REPLACE FUNCTION public.settle_ready_slips()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  r record;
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
  v_tot_pay numeric;
  v_won_cols integer;
  v_num text;
begin
  for r in
    select s.id, s.user_id, s.stake, s.system_json
    from public.user_slips s
    where s.status = 'pending'
      and (not exists (select 1 from public.user_legs l where l.slip_id = s.id and l.status = 'pending')
           or (s.system_json is null
               and exists (select 1 from public.user_legs l where l.slip_id = s.id and l.status = 'lost')))
    for update
  loop
    select count(*),
           count(*) filter (where status = 'lost'),
           count(*) filter (where status = 'void'),
           coalesce(exp(sum(ln(odds)) filter (where status = 'won')), 1),
           array_agg(status order by id asc),
           array_agg(odds order by id asc)
      into v_n, v_lost, v_void, v_mult, v_statuses, v_odds
      from public.user_legs where slip_id = r.id;

    if v_void = v_n and v_n > 0 then
      v_status := 'void';
      v_payout := r.stake;
    elsif r.system_json is not null and jsonb_typeof(r.system_json->'cols') = 'array' then
      v_cols := r.system_json->'cols';
      v_unit := coalesce((r.system_json->>'unit_stake')::numeric, r.stake / greatest(1, jsonb_array_length(v_cols)));
      v_tot_pay := 0;
      v_won_cols := 0;
      for v_col in select * from jsonb_array_elements(v_cols)
      loop
        v_col_mult := 1;
        v_col_lost := false;
        for v_idx_el in select * from jsonb_array_elements(v_col)
        loop
          v_idx := (v_idx_el::text)::integer + 1;
          if v_idx < 1 or v_idx > v_n or v_statuses[v_idx] = 'lost' then
            v_col_lost := true;
            exit;
          elsif v_statuses[v_idx] = 'won' then
            v_col_mult := v_col_mult * v_odds[v_idx];
          end if;
        end loop;
        if not v_col_lost then
          v_tot_pay := v_tot_pay + (v_unit * v_col_mult);
          v_won_cols := v_won_cols + 1;
        end if;
      end loop;
      v_payout := round(v_tot_pay, 2);
      v_status := case when v_payout > 0 then 'won' else 'lost' end;
    else
      if v_lost > 0 then
        v_status := 'lost';
        v_payout := 0;
      else
        v_status := 'won';
        v_payout := round(r.stake * v_mult, 2);
      end if;
    end if;

    update public.user_slips set status = v_status, payout = v_payout, settled_at = now() where id = r.id;

    if v_payout > 0 then
      update public.profiles set bankroll = round(bankroll + v_payout, 2) where id = r.user_id;
    end if;

    select round(p.bankroll + coalesce((select sum(stake) from public.user_slips where user_id = p.id and status = 'pending'), 0), 2)
      into v_eq from public.profiles p where p.id = r.user_id;
    insert into public.user_history (user_id, equity) values (r.user_id, v_eq);

    v_num := lpad(r.id::text, 4, '0');
    if v_status in ('won', 'lost') then
      insert into public.user_notifications (user_id, kind, post_key, actor_name, preview)
      values (r.user_id, v_status, r.user_id::text || ':' || r.id,
              case when v_status = 'won' then '🏆 Schedina vinta!' else 'Schedina persa' end,
              case when v_status = 'won'
                   then 'Hai vinto ' || replace(to_char(v_payout, 'FM999999990.00'), '.', ',') || ' € con la schedina #' || v_num || ': sono già nel tuo saldo.'
                   else 'La schedina #' || v_num || ' non è andata. Ritenta!' end)
      on conflict do nothing;
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$function$
;

CREATE OR REPLACE FUNCTION public.store_llm_key(p_hash text, p_provider text, p_key text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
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
END $function$
;

CREATE OR REPLACE FUNCTION public.track_session(p jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_sid text := left(COALESCE(p->>'sid', ''), 64);
  v_vid text := left(COALESCE(p->>'vid', ''), 64);
  v_tab text := left(COALESCE(p->>'tab', ''), 24);
  v_dev jsonb;
  v_new boolean;
BEGIN
  IF char_length(v_sid) < 8 OR char_length(v_vid) < 8 THEN
    RETURN jsonb_build_object('ok', false);
  END IF;
  IF NOT public.check_rate_limit('trk:' || v_vid, 240, 3600) THEN
    RETURN jsonb_build_object('ok', false, 'limited', true);
  END IF;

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
      (p->>'standalone')::boolean, left(p->>'app_ver', 24))
  ON CONFLICT (sid) DO UPDATE SET
      last_at = now(),
      hits = s.hits + 1,
      user_id = COALESCE(v_uid, s.user_id),
      tabs = CASE WHEN v_tab <> '' THEN s.tabs || jsonb_build_object(v_tab, COALESCE((s.tabs->>v_tab)::int, 0) + 1) ELSE s.tabs END,
      country = COALESCE(s.country, EXCLUDED.country),
      region = COALESCE(s.region, EXCLUDED.region),
      city = COALESCE(s.city, EXCLUDED.city),
      isp = COALESCE(s.isp, EXCLUDED.isp)
  RETURNING (xmax = 0) INTO v_new;

  IF v_uid IS NOT NULL THEN
    v_dev := jsonb_strip_nulls(jsonb_build_object(
      'platform', p->>'platform', 'os', p->>'os', 'os_ver', p->>'os_ver', 'browser', p->>'browser',
      'device', p->>'device', 'model', p->>'model', 'screen', p->>'screen', 'lang', p->>'lang', 'tz', p->>'tz',
      'country', upper(p->>'country'), 'region', p->>'region', 'city', p->>'city', 'isp', p->>'isp',
      'standalone', (p->>'standalone')::boolean, 'app_ver', p->>'app_ver'));
    INSERT INTO private.user_meta AS m (user_id, sessions, signup, last_device)
    VALUES (v_uid, 1,
      jsonb_strip_nulls(COALESCE(p->'first_touch', '{}'::jsonb) || v_dev || jsonb_build_object('at', now())),
      v_dev)
    ON CONFLICT (user_id) DO UPDATE SET
      last_seen = now(),
      sessions = m.sessions + CASE WHEN v_new THEN 1 ELSE 0 END,
      signup = COALESCE(m.signup, EXCLUDED.signup),
      last_device = CASE WHEN v_new THEN EXCLUDED.last_device ELSE m.last_device END;
  END IF;

  RETURN jsonb_build_object('ok', true, 'banned', v_uid IS NOT NULL AND private.is_banned(v_uid));
END $function$
;

CREATE OR REPLACE FUNCTION public.try_post_owner_uuid(p_key text)
 RETURNS uuid
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'public'
AS $function$
DECLARE
  v_part text := split_part(COALESCE(p_key, ''), ':', 1);
BEGIN
  IF v_part ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    RETURN v_part::uuid;
  END IF;
  RETURN NULL;
END $function$
;

CREATE OR REPLACE FUNCTION public.update_my_profile(p_username text, p_color text)
 RETURNS json
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_name text := public.norm_username(p_username);
  v_color text := COALESCE(p_color, '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Accesso richiesto' USING ERRCODE = '42501';
  END IF;
  IF v_name !~ '^[[:alnum:] _.-]{2,24}$' THEN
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
$function$
;

CREATE OR REPLACE FUNCTION public.user_follows_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF (SELECT count(*) FROM public.user_follows WHERE follower = NEW.follower AND created_at > now() - interval '1 hour') >= 60 THEN
    RAISE EXCEPTION 'Troppi "Segui" in poco tempo, riprova tra poco' USING ERRCODE = '54000';
  END IF;
  NEW.created_at := now();
  RETURN NEW;
END $function$
;

CREATE OR REPLACE FUNCTION public.user_notifications_throttle()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.actor_id IS NOT NULL AND NEW.kind IN ('comment', 'reply', 'mention', 'share', 'follow', 'reaction')
     AND (SELECT count(*) FROM public.user_notifications
          WHERE actor_id = NEW.actor_id AND user_id = NEW.user_id AND created_at > now() - interval '1 hour') >= 20 THEN
    RETURN NULL;  -- troppe dalla stessa persona: la notifica (e la push) si salta in silenzio
  END IF;
  RETURN NEW;
END $function$
;

CREATE OR REPLACE FUNCTION public.user_posts_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  IF (SELECT count(*) FROM public.user_posts WHERE user_id = NEW.user_id AND created_at > now() - interval '1 hour') >= 10 THEN
    RAISE EXCEPTION 'Hai pubblicato molti post in poco tempo, riprova tra poco' USING ERRCODE = '54000';
  END IF;
  NEW.body := btrim(NEW.body);
  NEW.created_at := now();
  RETURN NEW;
END $function$
;

CREATE OR REPLACE FUNCTION public.user_posts_mentions()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
BEGIN
  PERFORM public.notify_mentions(NEW.body, NEW.user_id, NEW.user_id::text || ':p' || NEW.id::text, NULL);
  RETURN NEW;
END $function$
;

CREATE OR REPLACE FUNCTION public.username_status(p_name text)
 RETURNS text
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v text := public.norm_username(p_name);
BEGIN
  IF v !~ '^[[:alnum:] _.-]{2,24}$' THEN RETURN 'non_valido'; END IF;
  IF public.is_reserved_username(v) THEN RETURN 'agente'; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE lower(username) = lower(v) AND id IS DISTINCT FROM auth.uid()) THEN
    RETURN 'preso';
  END IF;
  RETURN 'ok';
END $function$
;

CREATE OR REPLACE FUNCTION public.valid_post_key(p text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT CASE
    WHEN p ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:p[0-9]{1,12}$' THEN
      EXISTS (SELECT 1 FROM public.user_posts WHERE id = substring(p FROM ':p([0-9]+)$')::bigint AND user_id = split_part(p, ':', 1)::uuid)
    WHEN p ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[0-9]{1,12}$' THEN
      EXISTS (SELECT 1 FROM public.user_slips WHERE id = split_part(p, ':', 2)::bigint AND user_id = split_part(p, ':', 1)::uuid)
    WHEN p ~ '^[0-9a-f]{8}-' THEN false
    ELSE COALESCE(p ~ '^[A-Za-z0-9_.:-]{3,80}$', false)
  END
$function$
;

CREATE OR REPLACE FUNCTION public.verify_cron_secret(p_key text, p_sha256_hex text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
DECLARE
  v_expected text;
  v_diff integer := 0;
  i integer;
BEGIN
  IF p_sha256_hex IS NULL OR length(p_sha256_hex) != 64 THEN
    RETURN false;
  END IF;
  SELECT sha256_hex INTO v_expected FROM private.cron_secrets WHERE key = p_key;
  IF v_expected IS NULL OR length(v_expected) != 64 THEN
    RETURN false;
  END IF;
  FOR i IN 1..64 LOOP
    v_diff := v_diff | (ascii(substr(lower(p_sha256_hex), i, 1)) # ascii(substr(lower(v_expected), i, 1)));
  END LOOP;
  RETURN v_diff = 0;
END;
$function$
;


-- ------------------------------------------------------------------ VISTE

CREATE OR REPLACE VIEW public.community_consensus WITH (security_invoker=true) AS
 SELECT event_id,
    market,
    selection,
    (count(*))::integer AS picks
   FROM user_legs
  WHERE ((status = 'pending'::text) AND (kickoff > (now() - '03:00:00'::interval)))
  GROUP BY event_id, market, selection;

CREATE OR REPLACE VIEW public.follow_counts WITH (security_invoker=true) AS
 SELECT target,
    (count(*))::integer AS followers,
    max(created_at) AS last_at
   FROM user_follows
  GROUP BY target;

CREATE OR REPLACE VIEW public.leaderboard_users WITH (security_invoker=true) AS
 SELECT p.id,
    p.username,
    p.color,
    (p.bankroll)::double precision AS bankroll,
    (p.start_bankroll)::double precision AS start_bankroll,
    p.created_at,
    (COALESCE(a.n, (0)::bigint))::integer AS n,
    (COALESCE(a.won, (0)::bigint))::integer AS won,
    (COALESCE(a.lost, (0)::bigint))::integer AS lost,
    (COALESCE(a.pending, (0)::bigint))::integer AS pending,
    (COALESCE(a.at_risk, (0)::numeric))::double precision AS at_risk,
    (COALESCE(a.staked, (0)::numeric))::double precision AS staked,
    (COALESCE(a.returned, (0)::numeric))::double precision AS returned,
    (COALESCE(a.best, (0)::numeric))::double precision AS best,
    (round((p.bankroll + COALESCE(a.at_risk, (0)::numeric)), 2))::double precision AS equity,
    (round((COALESCE(a.returned, (0)::numeric) - COALESCE(a.staked, (0)::numeric)), 2))::double precision AS profit,
        CASE
            WHEN (COALESCE(a.staked, (0)::numeric) > (0)::numeric) THEN (round(((100.0 * (COALESCE(a.returned, (0)::numeric) - COALESCE(a.staked, (0)::numeric))) / a.staked), 2))::double precision
            ELSE (0.0)::double precision
        END AS roi,
    p.reloads_count,
    p.last_reload_at,
    p.avatar,
    p.bio
   FROM (profiles p
     LEFT JOIN LATERAL ( SELECT count(*) AS n,
            count(*) FILTER (WHERE (x.st = 'won'::text)) AS won,
            count(*) FILTER (WHERE (x.st = 'lost'::text)) AS lost,
            count(*) FILTER (WHERE (x.st = 'pending'::text)) AS pending,
            COALESCE(sum(x.stake) FILTER (WHERE (x.st = 'pending'::text)), (0)::numeric) AS at_risk,
            COALESCE(sum(x.stake) FILTER (WHERE (x.st <> 'pending'::text)), (0)::numeric) AS staked,
            COALESCE(sum(x.payout) FILTER (WHERE (x.st <> 'pending'::text)), (0)::numeric) AS returned,
            COALESCE(max(x.payout), (0)::numeric) AS best
           FROM ( SELECT s.stake,
                    s.payout,
                        CASE
                            WHEN ((s.status = 'pending'::text) AND (s.system_json IS NULL) AND (EXISTS ( SELECT 1
                               FROM user_legs l
                              WHERE ((l.slip_id = s.id) AND (l.status = 'lost'::text))))) THEN 'lost'::text
                            ELSE s.status
                        END AS st
                   FROM user_slips s
                  WHERE (s.user_id = p.id)) x) a ON (true));

CREATE OR REPLACE VIEW public.slip_reaction_counts WITH (security_invoker=true) AS
 SELECT slip_key,
    emoji,
    cnt
   FROM reaction_counts() reaction_counts(slip_key, emoji, cnt);

CREATE OR REPLACE VIEW public.social_comments WITH (security_invoker=true) AS
 SELECT c.id,
    c.post_key,
    c.parent_ref,
    c.user_id,
    c.body,
    c.created_at,
    p.username,
    p.avatar,
    p.color
   FROM (post_comments c
     JOIN profiles p ON ((p.id = c.user_id)));

CREATE OR REPLACE VIEW public.social_shares WITH (security_invoker=true) AS
 SELECT s.id,
    s.post_key,
    s.user_id,
    s.body,
    s.created_at,
    p.username,
    p.avatar,
    p.color
   FROM (post_shares s
     JOIN profiles p ON ((p.id = s.user_id)));


-- ------------------------------------------------------------------ TRIGGER

CREATE TRIGGER secure_identity_link AFTER INSERT ON auth.identities FOR EACH ROW EXECUTE FUNCTION secure_identity_link();
CREATE TRIGGER guard_email_signup BEFORE INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION guard_email_signup();
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_auth_user();
CREATE TRIGGER guard_user_actions BEFORE INSERT ON public.post_comments FOR EACH ROW EXECUTE FUNCTION guard_user_actions();
CREATE TRIGGER post_comments_rate_limit BEFORE INSERT ON public.post_comments FOR EACH ROW EXECUTE FUNCTION post_comments_rate_limit();
CREATE TRIGGER trg_notify_post_comment AFTER INSERT ON public.post_comments FOR EACH ROW EXECUTE FUNCTION notify_on_post_comment();
CREATE TRIGGER trg_post_comments_mentions AFTER INSERT ON public.post_comments FOR EACH ROW EXECUTE FUNCTION post_comments_mentions();
CREATE TRIGGER guard_user_actions BEFORE INSERT ON public.post_shares FOR EACH ROW EXECUTE FUNCTION guard_user_actions();
CREATE TRIGGER post_key_guard BEFORE INSERT ON public.post_shares FOR EACH ROW EXECUTE FUNCTION post_key_guard();
CREATE TRIGGER trg_notify_post_share AFTER INSERT ON public.post_shares FOR EACH ROW EXECUTE FUNCTION notify_on_post_share();
CREATE TRIGGER profiles_username_guard BEFORE INSERT OR UPDATE OF username ON public.profiles FOR EACH ROW EXECUTE FUNCTION profiles_username_guard();
CREATE TRIGGER guard_user_actions BEFORE INSERT ON public.slip_reactions FOR EACH ROW EXECUTE FUNCTION guard_user_actions();
CREATE TRIGGER post_key_guard BEFORE INSERT ON public.slip_reactions FOR EACH ROW EXECUTE FUNCTION post_key_guard();
CREATE TRIGGER trg_notify_slip_reaction AFTER INSERT ON public.slip_reactions FOR EACH ROW EXECUTE FUNCTION notify_on_slip_reaction();
CREATE TRIGGER guard_user_actions BEFORE INSERT ON public.user_follows FOR EACH ROW EXECUTE FUNCTION guard_user_actions();
CREATE TRIGGER trg_notify_follow AFTER INSERT ON public.user_follows FOR EACH ROW EXECUTE FUNCTION notify_on_follow();
CREATE TRIGGER user_follows_guard BEFORE INSERT ON public.user_follows FOR EACH ROW EXECUTE FUNCTION user_follows_guard();
CREATE TRIGGER user_notifications_push AFTER INSERT ON public.user_notifications FOR EACH ROW EXECUTE FUNCTION push_on_notification();
CREATE TRIGGER user_notifications_throttle BEFORE INSERT ON public.user_notifications FOR EACH ROW EXECUTE FUNCTION user_notifications_throttle();
CREATE TRIGGER trg_user_posts_mentions AFTER INSERT ON public.user_posts FOR EACH ROW EXECUTE FUNCTION user_posts_mentions();
CREATE TRIGGER user_posts_guard BEFORE INSERT ON public.user_posts FOR EACH ROW EXECUTE FUNCTION user_posts_guard();
CREATE TRIGGER guard_user_actions BEFORE INSERT ON public.user_slips FOR EACH ROW EXECUTE FUNCTION guard_user_actions();

-- ------------------------------------------------------------------ ROW LEVEL SECURITY

ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.slip_reactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_legs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_slips ENABLE ROW LEVEL SECURITY;

-- ------------------------------------------------------------------ POLICY

CREATE POLICY "Lettura pubblica impostazioni" ON public.app_settings AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Cancella i propri commenti" ON public.post_comments AS PERMISSIVE FOR DELETE TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Commento a proprio nome" ON public.post_comments AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Lettura pubblica commenti" ON public.post_comments AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Annulla le proprie condivisioni" ON public.post_shares AS PERMISSIVE FOR DELETE TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Condivisione a proprio nome" ON public.post_shares AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Lettura pubblica condivisioni" ON public.post_shares AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Lettura pubblica profili" ON public.profiles AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY slip_reactions_delete_own ON public.slip_reactions AS PERMISSIVE FOR DELETE TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY slip_reactions_insert_own ON public.slip_reactions AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY slip_reactions_select_own ON public.slip_reactions AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Lettura pubblica seguaci" ON public.user_follows AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Segui a proprio nome" ON public.user_follows AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((( SELECT auth.uid() AS uid) = follower) AND (target <> (( SELECT auth.uid() AS uid))::text)));
CREATE POLICY "Smetti di seguire" ON public.user_follows AS PERMISSIVE FOR DELETE TO authenticated USING ((( SELECT auth.uid() AS uid) = follower));
CREATE POLICY "Lettura pubblica storico" ON public.user_history AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Lettura pubblica selezioni" ON public.user_legs AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Aggiorna le proprie notifiche" ON public.user_notifications AS PERMISSIVE FOR UPDATE TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id)) WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Elimina le proprie notifiche" ON public.user_notifications AS PERMISSIVE FOR DELETE TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Leggi le proprie notifiche" ON public.user_notifications AS PERMISSIVE FOR SELECT TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Elimina i propri post" ON public.user_posts AS PERMISSIVE FOR DELETE TO authenticated USING ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Post leggibili da tutti" ON public.user_posts AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Pubblica a proprio nome" ON public.user_posts AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK ((( SELECT auth.uid() AS uid) = user_id));
CREATE POLICY "Lettura pubblica schedine" ON public.user_slips AS PERMISSIVE FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY avatars_delete_own ON storage.objects AS PERMISSIVE FOR DELETE TO authenticated USING (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (( SELECT auth.uid() AS uid))::text)));
CREATE POLICY avatars_insert_own ON storage.objects AS PERMISSIVE FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (( SELECT auth.uid() AS uid))::text)));
CREATE POLICY avatars_select_own ON storage.objects AS PERMISSIVE FOR SELECT TO authenticated USING (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (( SELECT auth.uid() AS uid))::text)));
CREATE POLICY avatars_update_own ON storage.objects AS PERMISSIVE FOR UPDATE TO authenticated USING (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (( SELECT auth.uid() AS uid))::text))) WITH CHECK (((bucket_id = 'avatars'::text) AND ((storage.foldername(name))[1] = (( SELECT auth.uid() AS uid))::text)));

-- ------------------------------------------------------------------ PERMESSI SULLE FUNZIONI

GRANT EXECUTE ON FUNCTION public.admin_api(p_days integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_api(p_days integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_content(p_limit integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_content(p_limit integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_delete_content(p_kind text, p_id bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_content(p_kind text, p_id bigint) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_delete_user(p_uid uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_user(p_uid uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_log_action(p_action text, p_target text, p_details jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_log_action(p_action text, p_target text, p_details jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_notify(p_uid uuid, p_title text, p_body text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_notify(p_uid uuid, p_title text, p_body text) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_overview(p_days integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_overview(p_days integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_sessions(p_limit integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_sessions(p_limit integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_ban(p_uid uuid, p_banned boolean, p_reason text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_ban(p_uid uuid, p_banned boolean, p_reason text) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_setting(p_key text, p_value jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_setting(p_key text, p_value jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_settle_slip(p_id bigint, p_status text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_settle_slip(p_id bigint, p_status text) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_user(p_uid uuid, p jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_user(p_uid uuid, p jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_user_detail(p_uid uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_user_detail(p_uid uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.admin_users() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_users() TO service_role;
GRANT EXECUTE ON FUNCTION public.check_rate_limit(p_bucket text, p_limit integer, p_window_sec integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_bankroll_reload() TO authenticated;
GRANT EXECUTE ON FUNCTION public.claim_bankroll_reload() TO service_role;
GRANT EXECUTE ON FUNCTION public.create_push_link_code() TO authenticated;
GRANT EXECUTE ON FUNCTION public.create_push_link_code() TO service_role;
GRANT EXECUTE ON FUNCTION public.delete_app_push_token(p_token text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_app_push_token(p_token text) TO service_role;
GRANT EXECUTE ON FUNCTION public.delete_my_push_devices(p_platform text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_my_push_devices(p_platform text) TO service_role;
GRANT EXECUTE ON FUNCTION public.delete_push_subscription(p_endpoint text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_push_subscription(p_endpoint text) TO service_role;
GRANT EXECUTE ON FUNCTION public.gemini_cooldowns() TO anon;
GRANT EXECUTE ON FUNCTION public.gemini_cooldowns() TO authenticated;
GRANT EXECUTE ON FUNCTION public.gemini_cooldowns() TO service_role;
GRANT EXECUTE ON FUNCTION public.get_llm_key(p_provider text) TO service_role;
GRANT EXECUTE ON FUNCTION public.get_my_notif_prefs() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_my_notif_prefs() TO service_role;
GRANT EXECUTE ON FUNCTION public.get_period_leaderboard(p_days integer) TO anon;
GRANT EXECUTE ON FUNCTION public.get_period_leaderboard(p_days integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_period_leaderboard(p_days integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.guard_email_signup() TO service_role;
GRANT EXECUTE ON FUNCTION public.guard_user_actions() TO service_role;
GRANT EXECUTE ON FUNCTION public.handle_new_auth_user() TO service_role;
GRANT EXECUTE ON FUNCTION public.ingest_api_run(p_hash text, p jsonb) TO anon;
GRANT EXECUTE ON FUNCTION public.ingest_api_run(p_hash text, p jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ingest_api_run(p_hash text, p jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.is_admin() TO anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_admin() TO service_role;
GRANT EXECUTE ON FUNCTION public.is_reserved_username(p text) TO anon;
GRANT EXECUTE ON FUNCTION public.is_reserved_username(p text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_reserved_username(p text) TO service_role;
GRANT EXECUTE ON FUNCTION public.issue_signup_ticket(p_email text) TO service_role;
GRANT EXECUTE ON FUNCTION public.log_api_event(p_source text, p_service text, p_model text, p_status integer, p_ok boolean, p_ms integer, p_user uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.my_push_devices() TO authenticated;
GRANT EXECUTE ON FUNCTION public.my_push_devices() TO service_role;
GRANT EXECUTE ON FUNCTION public.norm_username(p text) TO anon;
GRANT EXECUTE ON FUNCTION public.norm_username(p text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.norm_username(p text) TO service_role;
GRANT EXECUTE ON FUNCTION public.notify_mentions(p_body text, p_actor uuid, p_post_key text, p_ref text) TO service_role;
GRANT EXECUTE ON FUNCTION public.notify_on_follow() TO service_role;
GRANT EXECUTE ON FUNCTION public.notify_on_post_comment() TO service_role;
GRANT EXECUTE ON FUNCTION public.notify_on_post_share() TO service_role;
GRANT EXECUTE ON FUNCTION public.notify_on_slip_reaction() TO service_role;
GRANT EXECUTE ON FUNCTION public.place_user_slip(p_user_id uuid, p_stake numeric, p_legs jsonb, p_note text, p_system_json jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.plain_mentions(p text) TO anon;
GRANT EXECUTE ON FUNCTION public.plain_mentions(p text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.plain_mentions(p text) TO service_role;
GRANT EXECUTE ON FUNCTION public.post_comments_mentions() TO service_role;
GRANT EXECUTE ON FUNCTION public.post_comments_rate_limit() TO service_role;
GRANT EXECUTE ON FUNCTION public.post_key_guard() TO service_role;
GRANT EXECUTE ON FUNCTION public.profiles_username_guard() TO service_role;
GRANT EXECUTE ON FUNCTION public.push_on_notification() TO service_role;
GRANT EXECUTE ON FUNCTION public.reaction_counts() TO anon;
GRANT EXECUTE ON FUNCTION public.reaction_counts() TO authenticated;
GRANT EXECUTE ON FUNCTION public.reaction_counts() TO service_role;
GRANT EXECUTE ON FUNCTION public.record_live_score(p_event_id text, p_h integer, p_a integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.report_gemini_cooldown(p_model text, p_until timestamp with time zone, p_reason text, p_source text, p_hash text) TO anon;
GRANT EXECUTE ON FUNCTION public.report_gemini_cooldown(p_model text, p_until timestamp with time zone, p_reason text, p_source text, p_hash text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.report_gemini_cooldown(p_model text, p_until timestamp with time zone, p_reason text, p_source text, p_hash text) TO service_role;
GRANT EXECUTE ON FUNCTION public.save_app_push_token(p_token text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_app_push_token(p_token text) TO service_role;
GRANT EXECUTE ON FUNCTION public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_platform text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_platform text) TO service_role;
GRANT EXECUTE ON FUNCTION public.save_push_subscription_with_code(p_code text, p_endpoint text, p_p256dh text, p_auth text, p_platform text) TO anon;
GRANT EXECUTE ON FUNCTION public.save_push_subscription_with_code(p_code text, p_endpoint text, p_p256dh text, p_auth text, p_platform text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.save_push_subscription_with_code(p_code text, p_endpoint text, p_p256dh text, p_auth text, p_platform text) TO service_role;
GRANT EXECUTE ON FUNCTION public.secure_identity_link() TO service_role;
GRANT EXECUTE ON FUNCTION public.set_my_avatar(p_avatar text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_my_avatar(p_avatar text) TO service_role;
GRANT EXECUTE ON FUNCTION public.set_my_bio(p_bio text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_my_bio(p_bio text) TO service_role;
GRANT EXECUTE ON FUNCTION public.set_my_notif_prefs(p_prefs jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_my_notif_prefs(p_prefs jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.setting(p_key text, p_default jsonb) TO anon;
GRANT EXECUTE ON FUNCTION public.setting(p_key text, p_default jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.setting(p_key text, p_default jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.settle_ready_slips() TO service_role;
GRANT EXECUTE ON FUNCTION public.store_llm_key(p_hash text, p_provider text, p_key text) TO anon;
GRANT EXECUTE ON FUNCTION public.store_llm_key(p_hash text, p_provider text, p_key text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.store_llm_key(p_hash text, p_provider text, p_key text) TO service_role;
GRANT EXECUTE ON FUNCTION public.track_session(p jsonb) TO anon;
GRANT EXECUTE ON FUNCTION public.track_session(p jsonb) TO authenticated;
GRANT EXECUTE ON FUNCTION public.track_session(p jsonb) TO service_role;
GRANT EXECUTE ON FUNCTION public.try_post_owner_uuid(p_key text) TO anon;
GRANT EXECUTE ON FUNCTION public.try_post_owner_uuid(p_key text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.try_post_owner_uuid(p_key text) TO service_role;
GRANT EXECUTE ON FUNCTION public.update_my_profile(p_username text, p_color text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.update_my_profile(p_username text, p_color text) TO service_role;
GRANT EXECUTE ON FUNCTION public.user_follows_guard() TO service_role;
GRANT EXECUTE ON FUNCTION public.user_notifications_throttle() TO service_role;
GRANT EXECUTE ON FUNCTION public.user_posts_guard() TO service_role;
GRANT EXECUTE ON FUNCTION public.user_posts_mentions() TO service_role;
GRANT EXECUTE ON FUNCTION public.username_status(p_name text) TO anon;
GRANT EXECUTE ON FUNCTION public.username_status(p_name text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.username_status(p_name text) TO service_role;
GRANT EXECUTE ON FUNCTION public.valid_post_key(p text) TO service_role;
GRANT EXECUTE ON FUNCTION public.verify_cron_secret(p_key text, p_sha256_hex text) TO service_role;

-- ------------------------------------------------------------------ CONTROLLO DI OGNI MINUTO (pg_cron)
-- Il segreto sta in Vault (combibet_internal), mai qui.
SELECT cron.schedule('combibet-live-tick', '* * * * *', $cron$
  select net.http_post(
    url := 'https://xhlhsiltxykujgsvewlj.supabase.co/functions/v1/settle-slips',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'combibet_internal')),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000);
$cron$);
