-- Memoria condivisa dello stato dei modelli Gemini tra il giro nel cloud (GitHub Actions) e le funzioni
-- Supabase (chat di Sofia): la quota gratuita e' per progetto Google, quindi se uno dei due scopre che un
-- modello ha finito la quota del giorno, e' sovraccarico (503) o non risponde, l'altro lo salta subito
-- invece di sprecare chiamate e secondi.
CREATE TABLE IF NOT EXISTS private.gemini_cooldowns (
  model text PRIMARY KEY,
  until timestamptz NOT NULL,
  reason text,
  source text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Lettura: solo nomi di modelli e scadenze, nessun dato personale.
CREATE OR REPLACE FUNCTION public.gemini_cooldowns() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
  SELECT COALESCE(jsonb_object_agg(model, jsonb_build_object(
           'until', extract(epoch FROM until), 'reason', reason, 'source', source)), '{}'::jsonb)
  FROM private.gemini_cooldowns WHERE until > now()
$$;
REVOKE ALL ON FUNCTION public.gemini_cooldowns() FROM public;
GRANT EXECUTE ON FUNCTION public.gemini_cooldowns() TO anon, authenticated, service_role;

-- Scrittura: le funzioni Supabase (service_role) oppure il cloud con il segreto gia' usato per i referti.
-- p_until nel passato = il modello e' tornato a funzionare, si toglie la pausa.
CREATE OR REPLACE FUNCTION public.report_gemini_cooldown(p_model text, p_until timestamptz, p_reason text,
    p_source text, p_hash text DEFAULT NULL) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'private', 'public' AS $$
BEGIN
  IF COALESCE(auth.role(), '') <> 'service_role' AND NOT public.verify_cron_secret('settle_slips', p_hash) THEN
    RAISE EXCEPTION 'Non autorizzato' USING ERRCODE = '42501';
  END IF;
  IF p_model IS NULL OR length(p_model) > 80 THEN
    RETURN;
  END IF;
  IF p_until <= now() THEN
    DELETE FROM private.gemini_cooldowns WHERE model = p_model;
    RETURN;
  END IF;
  p_until := LEAST(p_until, now() + interval '30 hours');
  INSERT INTO private.gemini_cooldowns(model, until, reason, source, updated_at)
  VALUES (p_model, p_until, left(p_reason, 60), left(p_source, 40), now())
  ON CONFLICT (model) DO UPDATE
    SET until = GREATEST(CASE WHEN private.gemini_cooldowns.until > now() THEN private.gemini_cooldowns.until END, EXCLUDED.until),
        reason = CASE WHEN EXCLUDED.until >= private.gemini_cooldowns.until THEN EXCLUDED.reason ELSE private.gemini_cooldowns.reason END,
        source = EXCLUDED.source, updated_at = now();
  DELETE FROM private.gemini_cooldowns WHERE until < now() - interval '2 days';
END $$;
REVOKE ALL ON FUNCTION public.report_gemini_cooldown(text, timestamptz, text, text, text) FROM public;
GRANT EXECUTE ON FUNCTION public.report_gemini_cooldown(text, timestamptz, text, text, text) TO anon, authenticated, service_role;
