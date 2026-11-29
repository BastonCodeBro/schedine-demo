-- Avvisi nativi dell'app Android (Firebase Cloud Messaging).
-- Il token del telefono si salva in push_subscriptions con endpoint 'fcm:<token>':
-- send-push lo riconosce e manda la notifica via FCM invece che via Web Push.

create or replace function public.save_app_push_token(p_token text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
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
  -- con l'app che riceve da sola, l'iscrizione fatta in Chrome dall'app vecchia farebbe arrivare tutto due volte
  delete from public.push_subscriptions where user_id = v_uid and platform = 'android';
  delete from public.push_subscriptions where id in (
    select id from public.push_subscriptions where user_id = v_uid order by created_at desc offset 10);
  select count(*) into v_n from public.push_subscriptions where user_id = v_uid;
  return jsonb_build_object('ok', true, 'devices', v_n);
end;
$function$;

create or replace function public.delete_app_push_token(p_token text)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'public'
as $function$
begin
  if auth.uid() is null then raise exception 'Accesso richiesto' using errcode = '42501'; end if;
  delete from public.push_subscriptions where endpoint = 'fcm:' || p_token and user_id = auth.uid();
  return jsonb_build_object('ok', true);
end;
$function$;

revoke all on function public.save_app_push_token(text) from public, anon;
revoke all on function public.delete_app_push_token(text) from public, anon;
grant execute on function public.save_app_push_token(text) to authenticated;
grant execute on function public.delete_app_push_token(text) to authenticated;
