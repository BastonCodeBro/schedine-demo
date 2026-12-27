-- «Password dimenticata»: come entra di solito l'account con questa email.
-- La usa solo la funzione auth-password (service_role): dal browser non si puo' chiedere se un'email e' iscritta.
-- metodo: 'password' (gli si manda il link per sceglierne una nuova), 'google' o 'facebook' (gli si ricorda il pulsante giusto).
-- Nessuna riga se l'account non esiste o e' sospeso.
CREATE OR REPLACE FUNCTION public.password_recovery_target(p_email text)
RETURNS TABLE(username text, metodo text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p.username,
         CASE WHEN COALESCE(u.encrypted_password, '') <> ''
                OR EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = u.id AND i.provider = 'email')
                OR NOT EXISTS (SELECT 1 FROM auth.identities i WHERE i.user_id = u.id AND i.provider IN ('google', 'facebook'))
              THEN 'password'
              ELSE (SELECT i.provider FROM auth.identities i WHERE i.user_id = u.id AND i.provider IN ('google', 'facebook')
                    ORDER BY i.last_sign_in_at DESC NULLS LAST LIMIT 1) END
  FROM auth.users u
  LEFT JOIN public.profiles p ON p.id = u.id
  WHERE u.email = lower(btrim(p_email)) AND u.deleted_at IS NULL AND NOT private.is_banned(u.id)
  LIMIT 1
$$;
REVOKE ALL ON FUNCTION public.password_recovery_target(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.password_recovery_target(text) TO service_role;
