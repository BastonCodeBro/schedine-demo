-- Dashboard admin: nascondere una persona (resta tutto, ma gli altri non la vedono piu': classifica, feed,
-- commenti, condivisioni, follow) e ripristinare i crediti di chi ne ha pochi, a tutti insieme.
-- Gli agenti IA si nascondono con l'impostazione app_settings.bots_hidden (letta dal giro nel cloud).

alter table private.user_meta add column if not exists hidden_at timestamptz;

-- true se la persona e' visibile a chi legge: sempre a se' stessa, agli altri solo se non e' nascosta
create or replace function public.is_user_visible(p_uid uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select p_uid is null
      or p_uid = (select auth.uid())
      or not exists (select 1 from private.user_meta m where m.user_id = p_uid and m.hidden_at is not null)
$$;
revoke all on function public.is_user_visible(uuid) from public;
grant execute on function public.is_user_visible(uuid) to anon, authenticated, service_role;

alter policy "Lettura pubblica profili" on public.profiles using (public.is_user_visible(id));
alter policy "Lettura pubblica schedine" on public.user_slips using (public.is_user_visible(user_id));
alter policy "Lettura pubblica selezioni" on public.user_legs
  using (exists (select 1 from public.user_slips s where s.id = slip_id and public.is_user_visible(s.user_id)));
alter policy "Lettura pubblica storico" on public.user_history using (public.is_user_visible(user_id));
alter policy "Lettura pubblica commenti" on public.post_comments using (public.is_user_visible(user_id));
alter policy "Lettura pubblica condivisioni" on public.post_shares using (public.is_user_visible(user_id));
alter policy "Post leggibili da tutti" on public.user_posts using (public.is_user_visible(user_id));
alter policy "Lettura pubblica seguaci" on public.user_follows
  using (public.is_user_visible(follower)
         and (target !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              or public.is_user_visible(target::uuid)));

create or replace function public.admin_set_hidden(p_uid uuid, p_hidden boolean)
returns jsonb
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
begin
  perform private.assert_admin();
  if not exists (select 1 from public.profiles where id = p_uid) then raise exception 'Persona non trovata'; end if;
  insert into private.user_meta(user_id, hidden_at) values (p_uid, case when p_hidden then now() end)
  on conflict (user_id) do update set hidden_at = excluded.hidden_at;
  perform private.audit(case when p_hidden then 'hide' else 'unhide' end, p_uid::text, null);
  return jsonb_build_object('ok', true);
end $function$;
revoke all on function public.admin_set_hidden(uuid, boolean) from public, anon;
grant execute on function public.admin_set_hidden(uuid, boolean) to authenticated;

-- Ripristino dei crediti: chi ha un patrimonio (saldo + puntate in corso) sotto p_below torna a p_to di saldo.
-- Le schedine in corso restano valide; facoltativa una notifica a chi viene ricaricato.
create or replace function public.admin_reset_low_balances(p_below numeric, p_to numeric, p_notify boolean default true,
                                                           p_dry_run boolean default false)
returns jsonb
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare v_n integer := 0; v_list jsonb;
begin
  perform private.assert_admin();
  if p_below is null or p_to is null or p_below <= 0 or p_to <= 0 or p_to > 100000 then
    raise exception 'Valori non validi';
  end if;
  with eq as (
    select p.id, p.username, p.bankroll,
           p.bankroll + coalesce((select sum(s.stake) from public.user_slips s where s.user_id = p.id and s.status = 'pending'), 0) as equity
    from public.profiles p
    left join private.user_meta m on m.user_id = p.id
    where m.banned_at is null
  )
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'username', username, 'equity', round(equity, 2)) order by equity), '[]'::jsonb)
  into v_list from eq where equity < p_below and bankroll < p_to;
  v_n := jsonb_array_length(v_list);
  if p_dry_run or v_n = 0 then
    return jsonb_build_object('ok', true, 'n', v_n, 'users', v_list, 'dry_run', p_dry_run);
  end if;
  update public.profiles p set bankroll = round(p_to, 2)
  where p.id in (select (x->>'id')::uuid from jsonb_array_elements(v_list) x);
  insert into public.user_history(user_id, equity)
  select p.id, round(p.bankroll + coalesce((select sum(s.stake) from public.user_slips s where s.user_id = p.id and s.status = 'pending'), 0), 2)
  from public.profiles p where p.id in (select (x->>'id')::uuid from jsonb_array_elements(v_list) x);
  if p_notify then
    insert into public.user_notifications(user_id, kind, actor_name, post_key, preview)
    select (x->>'id')::uuid, 'system', 'Crediti ripristinati',  'system',
           'Ti abbiamo ricaricato il saldo a € ' || to_char(p_to, 'FM999G999D00') || ': buon divertimento!'
    from jsonb_array_elements(v_list) x;
  end if;
  perform private.audit('reset_low_balances', 'tutti', jsonb_build_object('below', p_below, 'to', p_to, 'n', v_n, 'notify', p_notify));
  return jsonb_build_object('ok', true, 'n', v_n, 'users', v_list);
end $function$;
revoke all on function public.admin_reset_low_balances(numeric, numeric, boolean, boolean) from public, anon;
grant execute on function public.admin_reset_low_balances(numeric, numeric, boolean, boolean) to authenticated;

-- l'elenco delle persone nella dashboard dice anche chi e' nascosto
create or replace function public.admin_users(p_limit integer default 500)
returns jsonb
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare
  v_lim integer := least(greatest(coalesce(p_limit, 500), 1), 2000);
  r jsonb;
begin
  perform private.assert_admin();
  select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.created_at desc), '[]') into r from (
    select p.id, p.username, p.color, p.avatar, p.bio, p.created_at,
           p.bankroll::float8 as bankroll, p.start_bankroll::float8 as start_bankroll, p.reloads_count, p.last_reload_at,
           u.email, coalesce(u.raw_app_meta_data->>'provider', 'email') as provider, u.last_sign_in_at, u.email_confirmed_at,
           (select true from private.admins a where a.user_id = p.id) as is_admin,
           m.first_seen, m.last_seen, m.sessions, m.signup, m.last_device, m.banned_at, m.ban_reason, m.note, m.hidden_at,
           st.n, st.won, st.lost, st.pending, st.at_risk, st.staked, st.returned,
           round(p.bankroll + coalesce(st.at_risk, 0)::numeric, 2)::float8 as equity,
           (select count(*) from public.post_comments c where c.user_id = p.id) as comments,
           (select count(*) from public.post_shares sh where sh.user_id = p.id) as shares,
           (select count(*) from public.user_follows f where f.follower = p.id) as following,
           (select count(*) from public.user_follows f where f.target = p.id::text) as followers,
           (select count(distinct s.visitor_id) from private.sessions s where s.user_id = p.id) as devices
    from (select * from public.profiles order by created_at desc limit v_lim) p
    left join auth.users u on u.id = p.id
    left join private.user_meta m on m.user_id = p.id
    left join lateral (
      select count(*) n, count(*) filter (where status = 'won') won, count(*) filter (where status = 'lost') lost,
             count(*) filter (where status = 'pending') pending,
             coalesce(sum(stake) filter (where status = 'pending'), 0)::float8 at_risk,
             coalesce(sum(stake) filter (where status <> 'pending'), 0)::float8 staked,
             coalesce(sum(payout) filter (where status <> 'pending'), 0)::float8 returned
      from public.user_slips s where s.user_id = p.id) st on true
  ) x;
  return r;
end $function$;
