-- Conferma dell'email alla registrazione (funzione auth-signup con link inviato tramite Brevo, gratuito).
-- 1) auth-signup puo' sapere se un'email ha gia' un account in attesa di conferma (per rimandare il link
--    o liberare l'indirizzo se qualcuno l'ha usato senza averne l'accesso).
-- 2) Gli account mai confermati spariscono dopo 2 giorni (con il profilo, che e' in cascata): nessun nickname
--    resta occupato da chi non ha confermato.

CREATE OR REPLACE FUNCTION public.pending_signup_user(p_email text) RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT u.id FROM auth.users u
  WHERE lower(u.email) = lower(trim(p_email)) AND u.email_confirmed_at IS NULL
    AND COALESCE(u.raw_app_meta_data->>'provider', 'email') = 'email'
    AND NOT EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = u.id AND i.provider <> 'email')
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.pending_signup_user(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pending_signup_user(text) TO service_role;

CREATE OR REPLACE FUNCTION private.purge_unconfirmed_users() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE n integer;
BEGIN
  DELETE FROM auth.users u
  WHERE u.email_confirmed_at IS NULL AND u.created_at < now() - interval '2 days'
    AND COALESCE(u.raw_app_meta_data->>'provider', 'email') = 'email'
    AND NOT EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = u.id AND i.provider <> 'email');
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END;
$$;
REVOKE ALL ON FUNCTION private.purge_unconfirmed_users() FROM PUBLIC, anon, authenticated;

SELECT cron.unschedule('combibet-purge-unconfirmed') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'combibet-purge-unconfirmed');
SELECT cron.schedule('combibet-purge-unconfirmed', '17 3 * * *', 'SELECT private.purge_unconfirmed_users()');
