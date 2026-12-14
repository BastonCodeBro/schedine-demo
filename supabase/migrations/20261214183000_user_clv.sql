-- Closing Line Value (CLV) per le giocate degli utenti su Supabase

ALTER TABLE public.user_legs
  ADD COLUMN IF NOT EXISTS close_odds numeric(10,2),
  ADD COLUMN IF NOT EXISTS close_prob numeric(6,4);

CREATE OR REPLACE FUNCTION public.update_user_closing_lines(p_secret text, p_rows jsonb)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'private', 'public', 'extensions'
AS $function$
DECLARE
  v_updated integer := 0;
BEGIN
  IF NOT public.verify_cron_secret_raw('cloud_ingest', p_secret) THEN
    PERFORM public.check_rate_limit('cron_fail:user_clv', 120, 3600);
    RAISE EXCEPTION 'Non autorizzato' USING ERRCODE = '42501';
  END IF;
  IF NOT public.check_rate_limit('cron_ok:user_clv', 60, 3600) THEN
    RAISE EXCEPTION 'Troppe richieste' USING ERRCODE = '54000';
  END IF;

  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' THEN
    RETURN 0;
  END IF;

  WITH src AS (
    SELECT
      (r->>'event_id')::text AS event_id,
      (r->>'market')::text AS market,
      (r->>'selection')::text AS selection,
      (r->>'close_odds')::numeric(10,2) AS close_odds,
      (r->>'close_prob')::numeric(6,4) AS close_prob
    FROM jsonb_array_elements(p_rows) AS r
    WHERE r ? 'event_id' AND r ? 'market' AND r ? 'selection'
      AND (r->>'close_odds') IS NOT NULL
  )
  UPDATE public.user_legs ul
  SET close_odds = src.close_odds,
      close_prob = src.close_prob
  FROM src
  WHERE ul.status = 'pending'
    AND NOT ul.estimated
    AND coalesce(ul.bookmaker, '') <> 'Stima (modello)'
    AND ul.event_id = src.event_id
    AND ul.market = src.market
    AND ul.selection = src.selection;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated;
END;
$function$;

REVOKE ALL ON FUNCTION public.update_user_closing_lines(text, jsonb) FROM public;
GRANT EXECUTE ON FUNCTION public.update_user_closing_lines(text, jsonb) TO anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION public.get_user_clv(p_user_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'private', 'public', 'extensions'
AS $function$
DECLARE
  v_n integer := 0;
  v_clv numeric := NULL;
BEGIN
  SELECT
    count(*)::integer,
    round((avg((ul.odds / ul.close_odds) - 1.0) * 100.0)::numeric, 2)
  INTO v_n, v_clv
  FROM public.user_legs ul
  JOIN public.user_slips us ON us.id = ul.slip_id
  WHERE us.user_id = p_user_id
    AND ul.close_odds IS NOT NULL
    AND ul.close_odds > 1.0
    AND ul.odds > 1.0
    AND NOT ul.estimated
    AND coalesce(ul.bookmaker, '') <> 'Stima (modello)';

  RETURN jsonb_build_object('clv', v_clv, 'n', coalesce(v_n, 0));
END;
$function$;

REVOKE ALL ON FUNCTION public.get_user_clv(uuid) FROM public;
GRANT EXECUTE ON FUNCTION public.get_user_clv(uuid) TO anon, authenticated, service_role;
