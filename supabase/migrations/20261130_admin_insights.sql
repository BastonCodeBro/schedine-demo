-- Dashboard admin v3: parametri "facili da leggere" per la Panoramica.
-- admin_insights(p_days) restituisce:
--   compare   numeri del periodo attuale e di quello precedente (stessa durata) per mostrare le frecce ▲▼
--   funnel    percorso dei nuovi iscritti del periodo: visitatori -> iscritti -> hanno giocato -> tornati
--   loyalty   stato di tutti gli iscritti: attivi (7 giorni), a rischio (8-30 giorni), dormienti (30+ giorni)
--   at_risk   le persone piu' attive che non si vedono da 8-30 giorni (da richiamare)
--   heatmap   sessioni per giorno della settimana e ora (ora italiana)
--   new_ret   visitatori nuovi e di ritorno, giorno per giorno
--   economy   giocatori, persone sopra il saldo iniziale, schedine per giocatore
-- Solo per l'amministratore (private.assert_admin), come le altre admin_*.

create or replace function public.admin_insights(p_days int default 30)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now  timestamptz := now();
  v_from timestamptz;
  v_prev timestamptz;
  r jsonb;
begin
  perform private.assert_admin();
  p_days := least(greatest(coalesce(p_days, 30), 1), 365);
  v_from := v_now - make_interval(days => p_days);
  v_prev := v_from - make_interval(days => p_days);

  with per as (
    select 'cur'::text p, v_from a, v_now b
    union all
    select 'prev', v_prev, v_from
  )
  select jsonb_build_object(
    'days', p_days,
    'compare', (select jsonb_object_agg(per.p, jsonb_build_object(
        'signups', (select count(*) from public.profiles x where x.created_at >= per.a and x.created_at < per.b),
        'active', (select count(distinct coalesce(s.user_id::text, s.visitor_id)) from private.sessions s where s.last_at >= per.a and s.started_at < per.b),
        'active_users', (select count(distinct s.user_id) from private.sessions s where s.user_id is not null and s.last_at >= per.a and s.started_at < per.b),
        'sessions', (select count(*) from private.sessions s where s.started_at >= per.a and s.started_at < per.b),
        'avg_session_s', (select round(avg(extract(epoch from s.last_at - s.started_at))) from private.sessions s where s.started_at >= per.a and s.started_at < per.b),
        'slips', (select count(*) from public.user_slips x where x.created_at >= per.a and x.created_at < per.b),
        'players', (select count(distinct x.user_id) from public.user_slips x where x.created_at >= per.a and x.created_at < per.b),
        'staked', (select coalesce(sum(x.stake), 0) from public.user_slips x where x.created_at >= per.a and x.created_at < per.b),
        'won_pct', (select round(100.0 * count(*) filter (where x.status = 'won') / nullif(count(*) filter (where x.status in ('won', 'lost')), 0), 1)
                    from public.user_slips x where x.created_at >= per.a and x.created_at < per.b),
        'comments', (select count(*) from public.post_comments x where x.created_at >= per.a and x.created_at < per.b),
        'posts', (select count(*) from public.user_posts x where x.created_at >= per.a and x.created_at < per.b),
        'reactions', (select count(*) from public.slip_reactions x where x.created_at >= per.a and x.created_at < per.b),
        'follows', (select count(*) from public.user_follows x where x.created_at >= per.a and x.created_at < per.b),
        'shares', (select count(*) from public.post_shares x where x.created_at >= per.a and x.created_at < per.b)
      )) from per),

    'funnel', (
      select jsonb_build_object(
        'visitors', (select count(distinct s.visitor_id) from private.sessions s where s.started_at >= v_from),
        'signups', count(*),
        'played', count(*) filter (where exists (select 1 from public.user_slips s where s.user_id = p.id)),
        'played_24h', count(*) filter (where exists (select 1 from public.user_slips s where s.user_id = p.id and s.created_at < p.created_at + interval '1 day')),
        'social', count(*) filter (where exists (select 1 from public.post_comments c where c.user_id = p.id)
                                     or exists (select 1 from public.user_posts c where c.user_id = p.id)
                                     or exists (select 1 from public.user_follows c where c.follower = p.id)
                                     or exists (select 1 from public.slip_reactions c where c.user_id = p.id)),
        'returned', count(*) filter (where exists (select 1 from private.sessions s where s.user_id = p.id
                                                     and (s.last_at at time zone 'Europe/Rome')::date > (p.created_at at time zone 'Europe/Rome')::date)),
        'returned_7d_base', count(*) filter (where p.created_at < v_now - interval '7 days'),
        'returned_7d', count(*) filter (where p.created_at < v_now - interval '7 days'
                                          and exists (select 1 from private.sessions s where s.user_id = p.id and s.last_at >= p.created_at + interval '7 days')),
        'median_first_slip_h', (
          select round((percentile_cont(0.5) within group (order by extract(epoch from f.first_slip - f.created_at) / 3600.0))::numeric, 1)
          from (select q.created_at, (select min(s.created_at) from public.user_slips s where s.user_id = q.id) first_slip
                from public.profiles q where q.created_at >= v_from) f
          where f.first_slip is not null)
      )
      from public.profiles p where p.created_at >= v_from),

    'loyalty', (
      select jsonb_build_object(
        'active', count(*) filter (where l.seen >= v_now - interval '7 days'),
        'at_risk', count(*) filter (where l.seen < v_now - interval '7 days' and l.seen >= v_now - interval '30 days'),
        'dormant', count(*) filter (where l.seen < v_now - interval '30 days'),
        'total', count(*))
      from (select coalesce(m.last_seen, p.created_at) seen
            from public.profiles p left join private.user_meta m on m.user_id = p.id) l),

    'at_risk', (
      select coalesce(jsonb_agg(t order by t->>'score' desc), '[]'::jsonb) from (
        select jsonb_build_object(
          'id', p.id, 'username', p.username, 'avatar', p.avatar, 'color', p.color,
          'last_seen', m.last_seen, 'sessions', coalesce(m.sessions, 0),
          'slips', (select count(*) from public.user_slips s where s.user_id = p.id),
          'score', lpad((coalesce(m.sessions, 0) + 3 * (select count(*) from public.user_slips s where s.user_id = p.id))::text, 8, '0')) t
        from public.profiles p join private.user_meta m on m.user_id = p.id
        where m.last_seen < v_now - interval '7 days' and m.last_seen >= v_now - interval '30 days'
          and m.banned_at is null
        order by coalesce(m.sessions, 0) + 3 * (select count(*) from public.user_slips s where s.user_id = p.id) desc
        limit 12) z),

    'heatmap', (
      select coalesce(jsonb_agg(jsonb_build_object('w', w, 'h', h, 'n', n)), '[]'::jsonb) from (
        select extract(isodow from s.started_at at time zone 'Europe/Rome')::int w,
               extract(hour from s.started_at at time zone 'Europe/Rome')::int h,
               count(*) n
        from private.sessions s where s.started_at >= v_from group by 1, 2) hm),

    'new_ret', (
      select coalesce(jsonb_agg(jsonb_build_object('d', d, 'new', nw, 'ret', rt) order by d), '[]'::jsonb) from (
        select dd.d, count(*) filter (where dd.first_day = dd.d) nw, count(*) filter (where dd.first_day < dd.d) rt
        from (
          select (s.started_at at time zone 'Europe/Rome')::date d, s.visitor_id,
                 min((fv.first_at at time zone 'Europe/Rome')::date) first_day
          from private.sessions s
          join (select visitor_id, min(started_at) first_at from private.sessions group by visitor_id) fv on fv.visitor_id = s.visitor_id
          where s.started_at >= v_from
          group by 1, 2) dd
        group by dd.d) nr),

    'economy', jsonb_build_object(
      'players_ever', (select count(distinct user_id) from public.user_slips),
      'in_profit', (select count(*) from public.profiles p
                    where p.bankroll + coalesce((select sum(s.stake) from public.user_slips s where s.user_id = p.id and s.status = 'pending'), 0) > p.start_bankroll),
      'broke', (select count(*) from public.profiles p where p.bankroll < 1
                and not exists (select 1 from public.user_slips s where s.user_id = p.id and s.status = 'pending')),
      'onboarded', (select count(*) from public.profiles p where p.onboarded_at is not null))
  ) into r;
  return r;
end $$;

revoke all on function public.admin_insights(int) from public, anon;
grant execute on function public.admin_insights(int) to authenticated;
