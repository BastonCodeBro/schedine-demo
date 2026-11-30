-- Prestazioni (consigli del linter di Supabase, 30/11/2026):
-- auth.uid() nelle policy calcolato una volta per query invece che per ogni riga,
-- indici sulle chiavi esterne mancanti, classifica del periodo con un tetto di righe.

-- ------------------------------------------------------------------ policy: (select auth.uid())
ALTER POLICY slip_reactions_select_own ON public.slip_reactions USING ((SELECT auth.uid()) = user_id);
ALTER POLICY slip_reactions_insert_own ON public.slip_reactions WITH CHECK ((SELECT auth.uid()) = user_id);
ALTER POLICY slip_reactions_delete_own ON public.slip_reactions USING ((SELECT auth.uid()) = user_id);
ALTER POLICY "Commento a proprio nome" ON public.post_comments WITH CHECK ((SELECT auth.uid()) = user_id);
ALTER POLICY "Cancella i propri commenti" ON public.post_comments USING ((SELECT auth.uid()) = user_id);
ALTER POLICY "Condivisione a proprio nome" ON public.post_shares WITH CHECK ((SELECT auth.uid()) = user_id);
ALTER POLICY "Annulla le proprie condivisioni" ON public.post_shares USING ((SELECT auth.uid()) = user_id);
ALTER POLICY "Leggi le proprie notifiche" ON public.user_notifications USING ((SELECT auth.uid()) = user_id);
ALTER POLICY "Aggiorna le proprie notifiche" ON public.user_notifications
  USING ((SELECT auth.uid()) = user_id) WITH CHECK ((SELECT auth.uid()) = user_id);
ALTER POLICY "Elimina le proprie notifiche" ON public.user_notifications USING ((SELECT auth.uid()) = user_id);
ALTER POLICY "Segui a proprio nome" ON public.user_follows
  WITH CHECK ((SELECT auth.uid()) = follower AND target <> (SELECT auth.uid())::text);
ALTER POLICY "Smetti di seguire" ON public.user_follows USING ((SELECT auth.uid()) = follower);
ALTER POLICY "Pubblica a proprio nome" ON public.user_posts WITH CHECK ((SELECT auth.uid()) = user_id);
ALTER POLICY "Elimina i propri post" ON public.user_posts USING ((SELECT auth.uid()) = user_id);

-- ------------------------------------------------------------------ indici sulle chiavi esterne
CREATE INDEX IF NOT EXISTS push_link_codes_user_idx ON private.push_link_codes(user_id);
CREATE INDEX IF NOT EXISTS slip_reactions_user_idx ON public.slip_reactions(user_id);
-- user_notifications.actor_id e' coperto da user_notifications_actor_idx (20261130_security_hardening.sql)

-- ------------------------------------------------------------------ classifica del periodo: al massimo 1000 righe
CREATE OR REPLACE FUNCTION public.get_period_leaderboard(p_days integer DEFAULT 7)
 RETURNS TABLE(id uuid, username text, color text, reloads_count integer, n integer, won integer, lost integer,
               staked double precision, returned double precision, profit double precision, roi double precision)
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'public' AS $function$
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
$function$;
