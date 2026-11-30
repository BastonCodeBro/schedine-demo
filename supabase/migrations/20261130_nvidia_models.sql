-- Modelli IA gratuiti di NVIDIA (build.nvidia.com) per il giro nel cloud e la chat dell'app.
-- 1) la chiave NVIDIA si puo' condividere con la chat come quella di OpenRouter (resta nel database privato)
-- 2) il riepilogo del giro conta le chiamate per modello anche per NVIDIA, Groq e OpenRouter (p->'llm')

create or replace function public.store_llm_key(p_hash text, p_provider text, p_key text)
returns jsonb
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
begin
  if not public.verify_cron_secret('cloud_ingest', p_hash) then
    raise exception 'Non autorizzato' using errcode = '42501';
  end if;
  if p_provider not in ('openrouter', 'groq', 'nvidia') or char_length(coalesce(p_key, '')) < 10 or char_length(p_key) > 300 then
    raise exception 'Dati non validi';
  end if;
  insert into private.llm_keys(provider, api_key, updated_at) values (p_provider, p_key, now())
  on conflict (provider) do update set api_key = excluded.api_key, updated_at = now()
  where private.llm_keys.api_key is distinct from excluded.api_key;
  return jsonb_build_object('ok', true);
end $function$;

create or replace function public.ingest_api_run(p_hash text, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path to 'private', 'public'
as $function$
declare v_day date := (now() at time zone 'Europe/Rome')::date; k text; v jsonb; m text; mv jsonb;
begin
  if not public.verify_cron_secret('cloud_ingest', p_hash) then
    raise exception 'Non autorizzato' using errcode = '42501';
  end if;
  if pg_column_size(p) > 300000 then
    raise exception 'Dati troppo grandi';
  end if;
  insert into private.api_runs(started_at, duration_s, trigger, run_id, ok, error, data)
  values ((p->>'started_at')::timestamptz, (p->>'duration_s')::numeric, left(p->>'trigger', 40), left(p->>'run_id', 40),
          coalesce((p->>'ok')::boolean, true), left(p->>'error', 2000), p);
  for k, v in select * from jsonb_each(coalesce(p->'services', '{}'::jsonb)) loop
    -- gemini e i servizi IA con il dettaglio per modello si contano sotto, modello per modello
    if k <> 'gemini' and not (coalesce(p->'llm', '{}'::jsonb) ? k) then
      perform private.add_daily(v_day, 'cloud', k, '', v);
    end if;
  end loop;
  for k, v in select * from jsonb_each(coalesce(p->'gemini', '{}'::jsonb)) loop
    perform private.add_daily(v_day, 'cloud', 'gemini', k, v);
  end loop;
  for k, v in select * from jsonb_each(coalesce(p->'llm', '{}'::jsonb)) loop
    for m, mv in select * from jsonb_each(coalesce(v, '{}'::jsonb)) loop
      perform private.add_daily(v_day, 'cloud', left(k, 40), left(m, 120), mv);
    end loop;
  end loop;
  delete from private.api_runs where ts < now() - interval '30 days';
  delete from private.api_events where ts < now() - interval '60 days';
  delete from private.sessions where started_at < now() - interval '365 days';
  return jsonb_build_object('ok', true);
end $function$;
