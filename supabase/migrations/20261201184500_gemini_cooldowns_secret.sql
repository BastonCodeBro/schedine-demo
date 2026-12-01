-- Permette al giro cloud (anon + CLOUD_SECRET) di leggere gemini_cooldowns
-- mantenendo bloccato l'accesso pubblico anonimo senza segreto.

DROP FUNCTION IF EXISTS public.gemini_cooldowns();

CREATE OR REPLACE FUNCTION public.gemini_cooldowns(p_secret text DEFAULT NULL)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public', 'extensions'
AS $function$
BEGIN
  IF COALESCE(auth.role(), '') NOT IN ('authenticated', 'service_role') THEN
    IF NOT public.check_rate_limit('cron:gemini_cooldowns', 120, 3600) THEN
      RAISE EXCEPTION 'Troppe richieste' USING ERRCODE = '54000';
    END IF;
    IF NOT public.verify_cron_secret_raw('cloud_ingest', p_secret) THEN
      RAISE EXCEPTION 'Non autorizzato' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN (
    SELECT COALESCE(
      jsonb_object_agg(
        model,
        jsonb_build_object('until', extract(epoch FROM until), 'reason', reason, 'source', source)
      ),
      '{}'::jsonb
    )
    FROM private.gemini_cooldowns
    WHERE until > now()
  );
END
$function$;

REVOKE ALL ON FUNCTION public.gemini_cooldowns(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.gemini_cooldowns(text) TO anon, authenticated, service_role;
