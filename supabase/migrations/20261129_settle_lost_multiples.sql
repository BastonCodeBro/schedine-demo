-- Una multipla (non sistema) con una selezione persa e' persa: settle_ready_slips la chiude subito,
-- senza aspettare la fine delle altre partite.
do $$
declare d text; n text;
begin
  d := pg_get_functiondef('public.settle_ready_slips'::regproc);
  n := replace(d,
    $o$      and not exists (select 1 from public.user_legs l where l.slip_id = s.id and l.status = 'pending')
    for update$o$,
    $n$      and (not exists (select 1 from public.user_legs l where l.slip_id = s.id and l.status = 'pending')
           or (s.system_json is null
               and exists (select 1 from public.user_legs l where l.slip_id = s.id and l.status = 'lost')))
    for update$n$);
  if n = d then raise exception 'settle_ready_slips: clausola non trovata'; end if;
  execute n;
end $$;
