-- Preferenze avvisi per tipo (Impostazioni → Avvisi): le notifiche restano nell'elenco, cambia solo la push
alter table public.profiles add column if not exists notif_prefs jsonb not null default '{}'::jsonb;

create or replace function public.get_my_notif_prefs()
 returns jsonb
 language sql
 security definer
 set search_path to 'public'
as $function$
  select coalesce((select notif_prefs from public.profiles where id = auth.uid()), '{}'::jsonb);
$function$;

create or replace function public.set_my_notif_prefs(p_prefs jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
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
$function$;

revoke all on function public.get_my_notif_prefs() from public, anon;
revoke all on function public.set_my_notif_prefs(jsonb) from public, anon;
grant execute on function public.get_my_notif_prefs() to authenticated;
grant execute on function public.set_my_notif_prefs(jsonb) to authenticated;

-- Impostazioni → spegni gli avvisi dall'app Android: l'iscrizione vive in Chrome, quindi si toglie per piattaforma
create or replace function public.delete_my_push_devices(p_platform text default null)
 returns integer
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
declare v_n integer;
begin
  if auth.uid() is null then raise exception 'Accesso richiesto' using errcode = '42501'; end if;
  delete from public.push_subscriptions where user_id = auth.uid() and (p_platform is null or platform = p_platform);
  get diagnostics v_n = row_count;
  return v_n;
end;
$function$;
revoke all on function public.delete_my_push_devices(text) from public, anon;
grant execute on function public.delete_my_push_devices(text) to authenticated;
