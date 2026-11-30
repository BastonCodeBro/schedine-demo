-- Il giro nel cloud usa un segreto suo (cloud_ingest, secret GitHub CLOUD_SECRET) per la dashboard,
-- le pause dei modelli Gemini e la chiave IA della chat, separato da quello dei referti (SETTLE_SECRET).
-- L'hash del nuovo segreto e' stato inserito a mano in private.cron_secrets (mai nel codice).
DO $$
DECLARE fn text; d text; n text;
BEGIN
  FOREACH fn IN ARRAY ARRAY['public.ingest_api_run(text, jsonb)', 'public.store_llm_key(text, text, text)',
                            'public.report_gemini_cooldown(text, timestamptz, text, text, text)'] LOOP
    d := pg_get_functiondef(fn::regprocedure);
    n := replace(d, 'verify_cron_secret(''settle_slips'', p_hash)', 'verify_cron_secret(''cloud_ingest'', p_hash)');
    IF n = d THEN RAISE EXCEPTION '%: controllo del segreto non trovato', fn; END IF;
    EXECUTE n;
  END LOOP;
END $$;
