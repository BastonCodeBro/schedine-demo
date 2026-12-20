-- Vinte e perse "in soldi": una schedina e' vinta solo se incassa piu' di quanto giocato.
-- Un sistema con qualche colonna giusta ma incasso sotto la puntata conta come persa;
-- incasso pari alla puntata conta come rimborsata (ne' vinta ne' persa).
-- Lo stato della schedina (status) non cambia: cambiano solo i conteggi.

CREATE OR REPLACE VIEW public.leaderboard_users WITH (security_invoker = true) AS
 SELECT p.id,
    p.username,
    p.color,
    p.bankroll::double precision AS bankroll,
    p.start_bankroll::double precision AS start_bankroll,
    p.created_at,
    COALESCE(a.n, 0::bigint)::integer AS n,
    COALESCE(a.won, 0::bigint)::integer AS won,
    COALESCE(a.lost, 0::bigint)::integer AS lost,
    COALESCE(a.pending, 0::bigint)::integer AS pending,
    COALESCE(a.at_risk, 0::numeric)::double precision AS at_risk,
    COALESCE(a.staked, 0::numeric)::double precision AS staked,
    COALESCE(a.returned, 0::numeric)::double precision AS returned,
    COALESCE(a.best, 0::numeric)::double precision AS best,
    round(p.bankroll + COALESCE(a.at_risk, 0::numeric), 2)::double precision AS equity,
    round(COALESCE(a.returned, 0::numeric) - COALESCE(a.staked, 0::numeric), 2)::double precision AS profit,
        CASE
            WHEN COALESCE(a.staked, 0::numeric) > 0::numeric THEN round(100.0 * (COALESCE(a.returned, 0::numeric) - COALESCE(a.staked, 0::numeric)) / a.staked, 2)::double precision
            ELSE 0.0::double precision
        END AS roi,
    p.reloads_count,
    p.last_reload_at,
    p.avatar,
    p.bio
   FROM profiles p
     LEFT JOIN LATERAL ( SELECT count(*) AS n,
            count(*) FILTER (WHERE x.st = 'won'::text) AS won,
            count(*) FILTER (WHERE x.st = 'lost'::text) AS lost,
            count(*) FILTER (WHERE x.st = 'pending'::text) AS pending,
            COALESCE(sum(x.stake) FILTER (WHERE x.st = 'pending'::text), 0::numeric) AS at_risk,
            COALESCE(sum(x.stake) FILTER (WHERE x.st <> 'pending'::text), 0::numeric) AS staked,
            COALESCE(sum(x.payout) FILTER (WHERE x.st <> 'pending'::text), 0::numeric) AS returned,
            COALESCE(max(x.payout), 0::numeric) AS best
           FROM ( SELECT s.stake,
                    s.payout,
                        CASE
                            WHEN s.status = 'pending'::text AND s.system_json IS NULL AND (EXISTS ( SELECT 1
                               FROM user_legs l
                              WHERE l.slip_id = s.id AND l.status = 'lost'::text)) THEN 'lost'::text
                            WHEN s.status = 'won'::text AND s.payout < s.stake THEN 'lost'::text
                            WHEN s.status = 'won'::text AND s.payout = s.stake THEN 'void'::text
                            ELSE s.status
                        END AS st
                   FROM user_slips s
                  WHERE s.user_id = p.id) x) a ON true;

CREATE OR REPLACE FUNCTION public.get_period_leaderboard(p_days integer DEFAULT 7)
 RETURNS TABLE(id uuid, username text, color text, reloads_count integer, n integer, won integer, lost integer, staked double precision, returned double precision, profit double precision, roi double precision)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT
    p.id, p.username, p.color, p.reloads_count,
    COUNT(s.id)::integer AS n,
    COUNT(s.id) FILTER (WHERE s.status = 'won' AND s.payout > s.stake)::integer AS won,
    COUNT(s.id) FILTER (WHERE s.status = 'lost' OR (s.status = 'won' AND s.payout < s.stake))::integer AS lost,
    COALESCE(SUM(s.stake), 0)::double precision AS staked,
    COALESCE(SUM(s.payout), 0)::double precision AS returned,
    ROUND(COALESCE(SUM(s.payout - s.stake), 0), 2)::double precision AS profit,
    CASE WHEN COALESCE(SUM(s.stake), 0) > 0
         THEN ROUND(100.0 * SUM(s.payout - s.stake) / SUM(s.stake), 2)::double precision
         ELSE 0.0::double precision END AS roi
  FROM public.profiles p
  JOIN public.user_slips s ON s.user_id = p.id
  WHERE s.status <> 'pending'
    AND public.is_user_visible(p.id)
    AND s.settled_at >= now() - make_interval(days => GREATEST(1, LEAST(p_days, 365)))
  GROUP BY p.id, p.username, p.color, p.reloads_count
  ORDER BY profit DESC, roi DESC, n DESC
  LIMIT 1000;
$function$;

-- Dashboard admin: stessi conteggi, sostituendo solo le righe che contano vinte e perse.
DO $mig$
DECLARE
  v_def text;
  v_new text;
  r record;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    ('admin_overview',
     $a$'won', (SELECT count(*) FROM public.user_slips WHERE status = 'won'),$a$,
     $a$'won', (SELECT count(*) FROM public.user_slips WHERE status = 'won' AND payout > stake),$a$),
    ('admin_overview',
     $a$'lost', (SELECT count(*) FROM public.user_slips WHERE status = 'lost'),$a$,
     $a$'lost', (SELECT count(*) FROM public.user_slips WHERE status = 'lost' OR (status = 'won' AND payout < stake)),$a$),
    ('admin_users',
     $a$count(*) filter (where status = 'won') won, count(*) filter (where status = 'lost') lost,$a$,
     $a$count(*) filter (where status = 'won' and payout > stake) won, count(*) filter (where status = 'lost' or (status = 'won' and payout < stake)) lost,$a$),
    ('admin_insights',
     $a$count(*) filter (where x.status = 'won') / nullif(count(*) filter (where x.status in ('won', 'lost')), 0)$a$,
     $a$count(*) filter (where x.status = 'won' and x.payout > x.stake) / nullif(count(*) filter (where x.status in ('won', 'lost') and x.payout <> x.stake), 0)$a$)
  ) AS t(fn, old_txt, new_txt)
  LOOP
    SELECT pg_get_functiondef(p.oid) INTO v_def
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = r.fn;
    IF v_def IS NULL THEN
      RAISE NOTICE 'funzione % assente: saltata', r.fn;
      CONTINUE;
    END IF;
    IF strpos(v_def, r.new_txt) > 0 THEN
      CONTINUE;  -- gia' aggiornata
    END IF;
    IF strpos(v_def, r.old_txt) = 0 THEN
      RAISE EXCEPTION 'funzione %: testo da sostituire non trovato', r.fn;
    END IF;
    v_new := replace(v_def, r.old_txt, r.new_txt);
    EXECUTE v_new;
  END LOOP;
END
$mig$;
