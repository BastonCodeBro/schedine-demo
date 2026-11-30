-- La chiave API di Brevo (email di conferma della registrazione) si disattiva dopo 90 giorni senza chiamate:
-- ogni lunedi' alle 04:23 UTC il database chiama auth-signup con il segreto interno, che fa una lettura leggera su Brevo.
SELECT cron.unschedule('combibet-brevo-keepalive') WHERE EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'combibet-brevo-keepalive');
SELECT cron.schedule('combibet-brevo-keepalive', '23 4 * * 1', $cron$
  select net.http_post(
    url := 'https://xhlhsiltxykujgsvewlj.supabase.co/functions/v1/auth-signup',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-secret',
      (select decrypted_secret from vault.decrypted_secrets where name = 'combibet_internal')),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000);
$cron$);
