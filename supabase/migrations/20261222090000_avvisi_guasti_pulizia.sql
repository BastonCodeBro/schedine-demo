-- 1. Avvisi di guasto: prima passavano solo da Telegram, che non e' configurato, e quindi non arrivavano a nessuno.
--    Ora sono notifiche normali (con push sul telefono) per gli account amministratori.
-- 2. Se il giro nel cloud si ferma del tutto, se ne accorge il database (controllo ogni 30 minuti).
-- 3. Pulizia del registro di pg_cron: una riga al minuto, mai cancellata (21 dei 47 MB del database).
-- 4. RLS: auth.uid() calcolato una volta per richiesta e non per ogni riga.

create table if not exists private.health_alerts (
  code       text primary key,
  first_seen timestamptz not null default now(),
  last_seen  timestamptz not null default now(),
  sent_at    timestamptz
);
alter table private.health_alerts enable row level security;
revoke all on private.health_alerts from public, anon, authenticated;

-- Segnala un guasto: la notifica parte solo se dura da almeno p_after e al massimo una volta al giorno per codice
create or replace function private.report_health_alert(p_code text, p_title text, p_detail text, p_after interval default '90 minutes')
 returns boolean
 language plpgsql
 security definer
 set search_path to 'private', 'public'
as $function$
declare
  v private.health_alerts;
begin
  insert into private.health_alerts as h (code) values (left(p_code, 60))
  on conflict (code) do update
    set first_seen = case when h.last_seen < now() - interval '75 minutes' then now() else h.first_seen end,
        last_seen = now()
  returning * into v;
  if now() - v.first_seen < p_after or v.sent_at > now() - interval '24 hours' then
    return false;
  end if;
  insert into public.user_notifications(user_id, kind, actor_name, post_key, preview)
  select a.user_id, 'system', left('⚠️ ' || coalesce(nullif(trim(p_title), ''), p_code), 80), 'system', left(coalesce(p_detail, ''), 300)
  from private.admins a join public.profiles p on p.id = a.user_id;
  update private.health_alerts set sent_at = now() where code = v.code;
  return true;
end;
$function$;
revoke all on function private.report_health_alert(text, text, text, interval) from public, anon, authenticated;

create or replace function private.cloud_watchdog()
 returns void
 language plpgsql
 security definer
 set search_path to 'private', 'public'
as $function$
declare
  v_last timestamptz := (select max(ts) from private.api_runs);
begin
  if v_last < now() - interval '2 hours' then
    perform private.report_health_alert('cloud_stopped', 'Il giro nel cloud è fermo',
      'Ultimo giro finito alle ' || to_char(v_last at time zone 'Europe/Rome', 'HH24:MI "del" DD/MM') || ': schedine e risultati non si aggiornano.',
      interval '0');
  end if;
end;
$function$;
revoke all on function private.cloud_watchdog() from public, anon, authenticated;

create or replace function private.purge_cron_log()
 returns void
 language sql
 security definer
 set search_path to 'cron', 'private'
as $function$
  delete from cron.job_run_details
  where start_time < now() - case when status = 'failed' then interval '14 days' else interval '3 days' end;
$function$;
revoke all on function private.purge_cron_log() from public, anon, authenticated;

select cron.schedule('combibet-cloud-watchdog', '7,37 * * * *', 'select private.cloud_watchdog()');
select cron.schedule('combibet-purge-cron-log', '41 3 * * *', 'select private.purge_cron_log()');

create or replace function public.ingest_api_run(p_secret text, p jsonb)
 returns jsonb
 language plpgsql
 security definer
 set search_path to 'private', 'public', 'extensions'
as $function$
DECLARE
  v_day date := (now() AT TIME ZONE 'Europe/Rome')::date;
  k text;
  v jsonb;
  m text;
  mv jsonb;
BEGIN
  IF NOT public.verify_cron_secret_raw('cloud_ingest', p_secret) THEN
    PERFORM public.check_rate_limit('cron_fail:ingest_api_run', 120, 3600);
    RAISE EXCEPTION 'Non autorizzato' USING ERRCODE = '42501';
  END IF;
  IF NOT public.check_rate_limit('cron_ok:ingest_api_run', 60, 3600) THEN
    RAISE EXCEPTION 'Troppe richieste' USING ERRCODE = '54000';
  END IF;
  IF pg_column_size(p) > 300000 THEN
    RAISE EXCEPTION 'Dati troppo grandi';
  END IF;
  INSERT INTO private.api_runs(started_at, duration_s, trigger, run_id, ok, error, data)
  VALUES ((p->>'started_at')::timestamptz, (p->>'duration_s')::numeric, left(p->>'trigger', 40), left(p->>'run_id', 40),
          COALESCE((p->>'ok')::boolean, true), left(p->>'error', 2000), p);
  FOR k, v IN SELECT * FROM jsonb_each(COALESCE(p->'services', '{}'::jsonb)) LOOP
    IF k <> 'gemini' AND NOT (COALESCE(p->'llm', '{}'::jsonb) ? k) THEN
      PERFORM private.add_daily(v_day, 'cloud', k, '', v);
    END IF;
  END LOOP;
  FOR k, v IN SELECT * FROM jsonb_each(COALESCE(p->'gemini', '{}'::jsonb)) LOOP
    PERFORM private.add_daily(v_day, 'cloud', 'gemini', k, v);
  END LOOP;
  FOR k, v IN SELECT * FROM jsonb_each(COALESCE(p->'llm', '{}'::jsonb)) LOOP
    FOR m, mv IN SELECT * FROM jsonb_each(COALESCE(v, '{}'::jsonb)) LOOP
      PERFORM private.add_daily(v_day, 'cloud', left(k, 40), left(m, 120), mv);
    END LOOP;
  END LOOP;
  DELETE FROM private.api_runs WHERE ts < now() - interval '30 days';
  DELETE FROM private.api_events WHERE ts < now() - interval '60 days';
  DELETE FROM private.sessions WHERE started_at < now() - interval '365 days';
  -- un avviso che non parte non deve far perdere il riepilogo del giro
  BEGIN
    IF jsonb_typeof(p->'health'->'alerts') = 'array' THEN
      PERFORM private.report_health_alert(a->>'code', a->>'title', a->>'detail')
      FROM jsonb_array_elements(p->'health'->'alerts') a
      WHERE a->>'level' = 'crit' AND COALESCE(a->>'code', '') <> '';
    END IF;
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'avvisi di guasto non inviati: %', SQLERRM;
  END;
  RETURN jsonb_build_object('ok', true);
END $function$;

alter policy chat_messages_self_select on public.chat_messages using ((select auth.uid()) = user_id);
alter policy chat_messages_self_delete on public.chat_messages using ((select auth.uid()) = user_id);
alter policy chat_agent_memory_self_select on public.chat_agent_memory using ((select auth.uid()) = user_id);
