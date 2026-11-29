-- Notifiche push su tutti i dispositivi + soldi delle schedine vinte subito (controllo ogni minuto).

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

-- 1) Nuovi tipi di notifica: gol nella tua schedina, schedina vinta, schedina persa
alter table public.user_notifications drop constraint if exists user_notifications_kind_check;
alter table public.user_notifications add constraint user_notifications_kind_check
  check (kind = any (array['comment','reply','reaction','share','follow','goal','won','lost','system']));
create unique index if not exists user_notifications_once
  on public.user_notifications (user_id, post_key) where kind in ('goal','won','lost');

-- 2) Refertazione: oltre ad accreditare la vincita, avvisa il giocatore
create or replace function public.settle_ready_slips()
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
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
      and not exists (select 1 from public.user_legs l where l.slip_id = s.id and l.status = 'pending')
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
$function$;

-- 3) Gol in diretta nelle schedine delle persone (chiamata dal controllo di ogni minuto)
create table if not exists private.live_scores (
  event_id text primary key,
  h integer not null,
  a integer not null,
  updated_at timestamptz not null default now()
);

create or replace function public.record_live_score(p_event_id text, p_h integer, p_a integer)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public', 'private'
as $function$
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
$function$;
revoke all on function public.record_live_score(text, integer, integer) from public, anon, authenticated;

-- 4) Iscrizioni alle notifiche push (browser, app installata dalla Home, Chrome per l'app Android)
create table if not exists public.push_subscriptions (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  platform text,
  created_at timestamptz not null default now()
);
alter table public.push_subscriptions enable row level security;
create index if not exists push_subscriptions_user on public.push_subscriptions (user_id);

create table if not exists private.push_link_codes (
  code text primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  expires_at timestamptz not null
);

create or replace function private.upsert_push_subscription(p_user uuid, p_endpoint text, p_p256dh text, p_auth text, p_platform text)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public', 'private'
as $function$
declare v_n integer;
begin
  if p_endpoint is null or p_endpoint !~ '^https://' or length(p_endpoint) > 1000
     or coalesce(length(p_p256dh), 0) not between 20 and 200 or coalesce(length(p_auth), 0) not between 8 and 100 then
    raise exception 'Iscrizione alle notifiche non valida';
  end if;
  insert into public.push_subscriptions (user_id, endpoint, p256dh, auth, platform)
  values (p_user, p_endpoint, p_p256dh, p_auth, left(p_platform, 40))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh,
    auth = excluded.auth, platform = excluded.platform, created_at = now();
  -- massimo 10 dispositivi per persona: i piu' vecchi escono
  delete from public.push_subscriptions where id in (
    select id from public.push_subscriptions where user_id = p_user order by created_at desc offset 10);
  select count(*) into v_n from public.push_subscriptions where user_id = p_user;
  return v_n;
end;
$function$;
revoke all on function private.upsert_push_subscription(uuid, text, text, text, text) from public, anon, authenticated;

create or replace function public.save_push_subscription(p_endpoint text, p_p256dh text, p_auth text, p_platform text default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'private'
as $function$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Accedi per attivare gli avvisi' using errcode = '42501'; end if;
  return jsonb_build_object('ok', true, 'devices', private.upsert_push_subscription(v_uid, p_endpoint, p_p256dh, p_auth, p_platform));
end;
$function$;

create or replace function public.delete_push_subscription(p_endpoint text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  delete from public.push_subscriptions where endpoint = p_endpoint and user_id = auth.uid();
  return jsonb_build_object('ok', true);
end;
$function$;

create or replace function public.my_push_devices()
 returns integer
 language sql
 security definer
 set search_path to 'public'
as $function$
  select count(*)::integer from public.push_subscriptions where user_id = auth.uid();
$function$;

-- L'app Android non ha le notifiche web: apre Chrome con un codice monouso (10 minuti) legato all'account
create or replace function public.create_push_link_code()
 returns text
 language plpgsql
 security definer
 set search_path to 'public', 'private', 'extensions'
as $function$
declare v_uid uuid := auth.uid(); v_code text;
begin
  if v_uid is null then raise exception 'Accedi per attivare gli avvisi' using errcode = '42501'; end if;
  delete from private.push_link_codes where expires_at < now() or user_id = v_uid;
  v_code := encode(extensions.gen_random_bytes(18), 'hex');
  insert into private.push_link_codes (code, user_id, expires_at) values (v_code, v_uid, now() + interval '10 minutes');
  return v_code;
end;
$function$;

create or replace function public.save_push_subscription_with_code(p_code text, p_endpoint text, p_p256dh text, p_auth text, p_platform text default null)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public', 'private'
as $function$
declare v_uid uuid;
begin
  select user_id into v_uid from private.push_link_codes where code = p_code and expires_at > now();
  if v_uid is null then raise exception 'Il collegamento è scaduto: riprova dall''app'; end if;
  delete from private.push_link_codes where code = p_code;
  return jsonb_build_object('ok', true, 'devices', private.upsert_push_subscription(v_uid, p_endpoint, p_p256dh, p_auth, p_platform));
end;
$function$;

revoke all on function public.save_push_subscription(text, text, text, text) from public, anon;
revoke all on function public.delete_push_subscription(text) from public, anon;
revoke all on function public.my_push_devices() from public, anon;
revoke all on function public.create_push_link_code() from public, anon;
grant execute on function public.save_push_subscription(text, text, text, text) to authenticated;
grant execute on function public.delete_push_subscription(text) to authenticated;
grant execute on function public.my_push_devices() to authenticated;
grant execute on function public.create_push_link_code() to authenticated;
grant execute on function public.save_push_subscription_with_code(text, text, text, text, text) to anon, authenticated;

-- 5) Segreto interno (nel vault) per far chiamare le funzioni dal database
do $$
declare v text;
begin
  if not exists (select 1 from vault.secrets where name = 'combibet_internal') then
    v := encode(extensions.gen_random_bytes(32), 'hex');
    perform vault.create_secret(v, 'combibet_internal', 'Chiamate interne del database alle funzioni CombiBet');
    insert into private.cron_secrets (key, sha256_hex, updated_at)
    values ('internal', encode(extensions.digest(v, 'sha256'), 'hex'), now())
    on conflict (key) do update set sha256_hex = excluded.sha256_hex, updated_at = now();
  end if;
end $$;

-- 6) Ogni nuova notifica parte subito come push verso i dispositivi della persona
create or replace function public.push_on_notification()
 returns trigger
 language plpgsql
 security definer
 set search_path to 'public', 'extensions'
as $function$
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
$function$;
drop trigger if exists user_notifications_push on public.user_notifications;
create trigger user_notifications_push after insert on public.user_notifications
  for each row execute function public.push_on_notification();

-- 7) Ogni minuto: gol in diretta e refertazione (vincite accreditate appena la partita finisce)
select cron.unschedule('combibet-live-tick') where exists (select 1 from cron.job where jobname = 'combibet-live-tick');
select cron.schedule('combibet-live-tick', '* * * * *', $cron$
  select net.http_post(
    url := 'https://xhlhsiltxykujgsvewlj.supabase.co/functions/v1/settle-slips',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'combibet_internal')),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000);
$cron$);
