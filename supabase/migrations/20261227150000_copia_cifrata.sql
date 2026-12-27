-- Copia di sicurezza giornaliera di Supabase (27/12/2026).
-- 1) private.backup_sections: struttura e righe del database come script SQL pronto da rieseguire su un progetto vuoto.
-- 2) public.backup_export / backup_confirm: chiamate dal workflow backup.yml. Dal database esce SOLO testo cifrato (OpenPGP,
--    AES-256): la chiave nasce da STATE_KEY + SETTLE_SECRET insieme, quindi uno solo dei due segreti non basta a leggerla.
-- 3) private.cloud_watchdog avvisa anche se la copia manca da 36 ore.
-- Il ripristino e' in scripts/backup_supabase.py ed e' provato ogni settimana su un database vuoto.

-- ================================================================== Registro delle copie

CREATE TABLE IF NOT EXISTS private.backup_runs (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  started_at timestamptz NOT NULL DEFAULT now(),
  confirmed_at timestamptz,
  bytes integer NOT NULL DEFAULT 0,
  righe bigint NOT NULL DEFAULT 0,
  sha256 text NOT NULL DEFAULT ''
);
ALTER TABLE private.backup_runs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.backup_runs FROM PUBLIC, anon, authenticated;
-- riga di partenza: le 36 ore dell'avviso si contano dall'installazione
INSERT INTO private.backup_runs (bytes) SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM private.backup_runs);

-- ================================================================== 1) Il contenuto della copia

-- STABLE: tutte le letture vedono lo stesso istante, quindi le tabelle sono coerenti tra loro.
-- search_path = pg_catalog: ogni nome esce con il suo schema.
CREATE OR REPLACE FUNCTION private.backup_sections()
RETURNS TABLE (nome text, righe bigint, testo text)
LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog'
SET timezone TO 'UTC'
SET datestyle TO 'ISO, MDY'
SET extra_float_digits TO '1'
AS $function$
DECLARE
  k_schemi constant oid[] := ARRAY['public'::regnamespace::oid, 'private'::regnamespace::oid];
  k_ruoli constant text := 'PUBLIC, anon, authenticated, service_role';
  -- di queste si salva la struttura, non le righe: registri tecnici, codici a scadenza, chiavi che il giro ricopia da solo
  k_senza_righe constant text[] := ARRAY['private.api_runs', 'private.api_events', 'private.rate_limits', 'private.signup_tickets',
                                         'private.push_link_codes', 'private.llm_keys', 'private.backup_runs'];
  -- codici monouso di auth.users: mai copiati (stringa vuota, il servizio di accesso non accetta NULL)
  k_codici constant text[] := ARRAY['confirmation_token', 'recovery_token', 'email_change_token_new', 'email_change_token_current',
                                    'phone_change_token', 'reauthentication_token'];
  r record;
  v text;
  v_col text;
BEGIN
  -- meglio nessuna copia (con avviso) che una copia incompleta: qui ci si ferma se compare qualcosa che non sappiamo ricreare
  SELECT string_agg(c.oid::regclass::text || ' (' || c.relkind::text || ')', ', ') INTO v
    FROM pg_class c WHERE c.relnamespace = ANY (k_schemi) AND c.relkind NOT IN ('r', 'v', 'S', 'i');
  IF v IS NOT NULL THEN RAISE EXCEPTION 'Copia: oggetti non gestiti: %', v; END IF;
  SELECT string_agg(t.oid::regtype::text, ', ') INTO v
    FROM pg_type t WHERE t.typnamespace = ANY (k_schemi) AND t.typtype IN ('e', 'd', 'r', 'm');
  IF v IS NOT NULL THEN RAISE EXCEPTION 'Copia: tipi non gestiti: %', v; END IF;
  SELECT string_agg(p.oid::regprocedure::text, ', ') INTO v
    FROM pg_proc p WHERE p.pronamespace = ANY (k_schemi) AND p.prokind NOT IN ('f', 'p');
  IF v IS NOT NULL THEN RAISE EXCEPTION 'Copia: funzioni non gestite: %', v; END IF;

  -- ---------------------------------------------------------------- preparazione
  SELECT string_agg(format('CREATE EXTENSION IF NOT EXISTS %I WITH SCHEMA %s;', e.extname, e.extnamespace::regnamespace),
                    E'\n' ORDER BY e.extname) INTO v
    FROM pg_extension e WHERE e.extname <> 'plpgsql';
  nome := 'preparazione'; righe := 0;
  testo := $txt$SET statement_timeout = 0;
SET check_function_bodies = off;
SET client_min_messages = warning;
SELECT pg_catalog.set_config('search_path', '', false);
DO $do$ BEGIN
  IF to_regclass('public.profiles') IS NOT NULL THEN
    RAISE EXCEPTION 'Il database di destinazione contiene gia'' CombiBet: il ripristino si fa solo su un progetto vuoto' USING ERRCODE = '55000';
  END IF;
END $do$;
CREATE SCHEMA IF NOT EXISTS private;
CREATE FUNCTION pg_temp.carica(p_tab regclass, p_righe json) RETURNS bigint LANGUAGE plpgsql AS $do$
DECLARE v_col text; n bigint;
BEGIN
  SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) INTO v_col
    FROM pg_catalog.pg_attribute a
   WHERE a.attrelid = p_tab AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = ''
     AND a.attname IN (SELECT k FROM pg_catalog.json_object_keys(p_righe -> 0) k);
  EXECUTE format('INSERT INTO %s (%s) OVERRIDING SYSTEM VALUE SELECT %s FROM pg_catalog.json_populate_recordset(NULL::%s, $1)',
                 p_tab, v_col, v_col, p_tab) USING p_righe;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> json_array_length(p_righe) THEN RAISE EXCEPTION 'Righe mancanti in %', p_tab USING ERRCODE = 'P0004'; END IF;
  RETURN n;
END $do$;
$txt$ || coalesce(v, '');
  RETURN NEXT;

  -- ---------------------------------------------------------------- sequenze (quelle delle colonne identity nascono con la tabella)
  SELECT string_agg(format('CREATE SEQUENCE %s AS %s START %s INCREMENT %s MINVALUE %s MAXVALUE %s CACHE %s%s;', s.seqrelid::regclass,
                           format_type(s.seqtypid, NULL), s.seqstart, s.seqincrement, s.seqmin, s.seqmax, s.seqcache,
                           CASE WHEN s.seqcycle THEN ' CYCLE' ELSE '' END), E'\n' ORDER BY s.seqrelid::regclass::text COLLATE "C") INTO v
    FROM pg_sequence s JOIN pg_class c ON c.oid = s.seqrelid
   WHERE c.relnamespace = ANY (k_schemi)
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'i');
  nome := 'sequenze'; righe := 0; testo := coalesce(v, '');
  RETURN NEXT;

  -- ---------------------------------------------------------------- tabelle
  SELECT string_agg(x.ddl, E'\n' ORDER BY x.tab COLLATE "C") INTO v FROM (
    SELECT c.oid::regclass::text AS tab,
           format(E'CREATE %sTABLE %s (\n%s\n)%s;', CASE WHEN c.relpersistence = 'u' THEN 'UNLOGGED ' ELSE '' END, c.oid::regclass,
             (SELECT string_agg(format('  %I %s%s%s%s%s', a.attname, format_type(a.atttypid, a.atttypmod),
                       CASE WHEN a.attcollation <> t.typcollation AND a.attcollation <> 0
                            THEN ' COLLATE ' || a.attcollation::regcollation::text ELSE '' END,
                       CASE WHEN a.attgenerated = 's' THEN format(' GENERATED ALWAYS AS (%s) STORED', pg_get_expr(ad.adbin, ad.adrelid)) ELSE '' END,
                       CASE a.attidentity
                         WHEN 'a' THEN format(' GENERATED ALWAYS AS IDENTITY (SEQUENCE NAME %s)', pg_get_serial_sequence(c.oid::regclass::text, a.attname))
                         WHEN 'd' THEN format(' GENERATED BY DEFAULT AS IDENTITY (SEQUENCE NAME %s)', pg_get_serial_sequence(c.oid::regclass::text, a.attname))
                         ELSE '' END,
                       CASE WHEN a.attnotnull THEN ' NOT NULL' ELSE '' END), E',\n' ORDER BY a.attnum)
                FROM pg_attribute a JOIN pg_type t ON t.oid = a.atttypid
                LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
               WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped),
             CASE WHEN c.reloptions IS NOT NULL THEN format(' WITH (%s)', array_to_string(c.reloptions, ', ')) ELSE '' END) AS ddl
      FROM pg_class c WHERE c.relnamespace = ANY (k_schemi) AND c.relkind = 'r') x;
  nome := 'tabelle'; righe := 0; testo := v;
  RETURN NEXT;

  -- ---------------------------------------------------------------- funzioni (escluse quelle delle estensioni)
  SELECT string_agg(pg_get_functiondef(p.oid) || ';', E'\n' ORDER BY p.oid::regprocedure::text COLLATE "C") INTO v
    FROM pg_proc p WHERE p.pronamespace = ANY (k_schemi)
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e');
  nome := 'funzioni'; righe := 0; testo := coalesce(v, '');
  RETURN NEXT;

  -- ---------------------------------------------------------------- valori predefiniti e proprieta' delle sequenze
  SELECT string_agg(x.ddl, E'\n' ORDER BY x.ddl COLLATE "C") INTO v FROM (
    SELECT format('ALTER TABLE %s ALTER COLUMN %I SET DEFAULT %s;', c.oid::regclass, a.attname, pg_get_expr(ad.adbin, ad.adrelid)) AS ddl
      FROM pg_attrdef ad JOIN pg_class c ON c.oid = ad.adrelid JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = ad.adnum
     WHERE c.relnamespace = ANY (k_schemi) AND c.relkind = 'r' AND a.attgenerated = ''
    UNION ALL
    SELECT format('ALTER SEQUENCE %s OWNED BY %s.%I;', d.objid::regclass, d.refobjid::regclass, a.attname)
      FROM pg_depend d JOIN pg_class s ON s.oid = d.objid AND s.relkind = 'S' JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
     WHERE d.classid = 'pg_class'::regclass AND d.refclassid = 'pg_class'::regclass AND d.deptype = 'a' AND s.relnamespace = ANY (k_schemi)) x;
  nome := 'valori_predefiniti'; righe := 0; testo := coalesce(v, '');
  RETURN NEXT;

  -- ---------------------------------------------------------------- righe: prima gli account, poi il resto (i vincoli arrivano dopo)
  FOR r IN
    SELECT x.tab, x.tab::text AS etichetta
      FROM (SELECT to_regclass('auth.users') AS tab, 1 AS ord UNION ALL SELECT to_regclass('auth.identities'), 2
            UNION ALL SELECT to_regclass('storage.buckets'), 3
            UNION ALL SELECT c.oid::regclass, 4 FROM pg_class c WHERE c.relnamespace = ANY (k_schemi) AND c.relkind = 'r') x
     WHERE x.tab IS NOT NULL AND NOT x.tab::text = ANY (k_senza_righe)
     ORDER BY x.ord, x.tab::text COLLATE "C"
  LOOP
    SELECT string_agg(CASE WHEN r.etichetta = 'auth.users' AND a.attname = ANY (k_codici)
                           THEN format('''''::text AS %I', a.attname) ELSE format('q.%I', a.attname) END, ', ' ORDER BY a.attnum) INTO v_col
      FROM pg_attribute a WHERE a.attrelid = r.tab AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = '';
    EXECUTE format('SELECT count(*), string_agg(j.riga, E'',\n'' ORDER BY j.riga COLLATE "C") '
                   || 'FROM (SELECT to_json(t)::text AS riga FROM (SELECT %s FROM %s q) t) j', v_col, r.tab) INTO righe, v;
    nome := 'righe:' || r.etichetta;
    -- il delimitatore contiene l'impronta del testo: nessun contenuto scritto da una persona puo' chiuderlo prima
    testo := CASE WHEN righe = 0 THEN '' ELSE
      format('SELECT pg_temp.carica(%L, $j%s$[%s]$j%s$);', r.etichetta, md5(v), v, md5(v)) END;
    RETURN NEXT;
  END LOOP;

  -- ---------------------------------------------------------------- vincoli: prima chiavi e controlli, poi i collegamenti tra tabelle
  SELECT string_agg(format('ALTER TABLE %s ADD CONSTRAINT %I %s;', c.conrelid::regclass, c.conname, pg_get_constraintdef(c.oid)), E'\n'
                    ORDER BY (c.contype = 'f'), c.conrelid::regclass::text COLLATE "C", c.conname::text COLLATE "C") INTO v
    FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
   WHERE t.relnamespace = ANY (k_schemi) AND c.contype IN ('p', 'u', 'c', 'x', 'f');
  nome := 'vincoli'; righe := 0; testo := coalesce(v, '');
  RETURN NEXT;

  SELECT string_agg(pg_get_indexdef(i.indexrelid) || ';', E'\n' ORDER BY i.indexrelid::regclass::text COLLATE "C") INTO v
    FROM pg_index i JOIN pg_class t ON t.oid = i.indrelid
   WHERE t.relnamespace = ANY (k_schemi)
     AND NOT EXISTS (SELECT 1 FROM pg_constraint c WHERE c.conindid = i.indexrelid AND c.contype IN ('p', 'u', 'x'));
  nome := 'indici'; righe := 0; testo := coalesce(v, '');
  RETURN NEXT;

  -- ordine di creazione: una vista puo' usarne un'altra solo se quella esisteva gia'
  SELECT string_agg(format(E'CREATE VIEW %s%s AS\n%s', c.oid::regclass,
                           CASE WHEN c.reloptions IS NOT NULL THEN format(' WITH (%s)', array_to_string(c.reloptions, ', ')) ELSE '' END,
                           pg_get_viewdef(c.oid)), E'\n' ORDER BY c.oid) INTO v
    FROM pg_class c WHERE c.relnamespace = ANY (k_schemi) AND c.relkind = 'v';
  nome := 'viste'; righe := 0; testo := coalesce(v, '');
  RETURN NEXT;

  SELECT string_agg(format('SELECT pg_catalog.setval(%L, %s);', format('%I.%I', s.schemaname, s.sequencename), s.last_value), E'\n'
                    ORDER BY s.schemaname::text COLLATE "C", s.sequencename::text COLLATE "C") INTO v
    FROM pg_sequences s WHERE s.schemaname IN ('public', 'private') AND s.last_value IS NOT NULL;
  nome := 'contatori'; righe := 0; testo := coalesce(v, '');
  RETURN NEXT;

  -- ---------------------------------------------------------------- trigger, anche i nostri sulle tabelle di accesso: dopo le righe,
  -- cosi' il ripristino non crea profili doppi e non viene fermato dal controllo sulle iscrizioni
  SELECT string_agg(pg_get_triggerdef(t.oid) || ';' ||
                    CASE WHEN t.tgenabled = 'D' THEN format(E'\nALTER TABLE %s DISABLE TRIGGER %I;', t.tgrelid::regclass, t.tgname) ELSE '' END, E'\n'
                    ORDER BY t.tgrelid::regclass::text COLLATE "C", t.tgname::text COLLATE "C") INTO v
    FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid WHERE NOT t.tgisinternal AND p.pronamespace = ANY (k_schemi);
  nome := 'automatismi'; righe := 0; testo := coalesce(v, '');
  RETURN NEXT;

  -- ---------------------------------------------------------------- sicurezza per riga
  SELECT string_agg(x.ddl, E'\n' ORDER BY x.ord, x.ddl COLLATE "C") INTO v FROM (
    SELECT 1 AS ord, format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY;', c.oid::regclass) AS ddl
      FROM pg_class c WHERE c.relnamespace = ANY (k_schemi) AND c.relkind = 'r' AND c.relrowsecurity
    UNION ALL
    SELECT 2, format('ALTER TABLE %s FORCE ROW LEVEL SECURITY;', c.oid::regclass)
      FROM pg_class c WHERE c.relnamespace = ANY (k_schemi) AND c.relkind = 'r' AND c.relforcerowsecurity
    UNION ALL
    SELECT 3, format('CREATE POLICY %I ON %I.%I AS %s FOR %s TO %s%s%s;', p.policyname, p.schemaname, p.tablename, p.permissive, p.cmd,
                     (SELECT string_agg(CASE WHEN u = 'public' THEN 'PUBLIC' ELSE quote_ident(u) END, ', ') FROM unnest(p.roles) u),
                     CASE WHEN p.qual IS NOT NULL THEN format(' USING (%s)', p.qual) ELSE '' END,
                     CASE WHEN p.with_check IS NOT NULL THEN format(' WITH CHECK (%s)', p.with_check) ELSE '' END)
      FROM pg_policies p WHERE p.schemaname IN ('public', 'private') OR (p.schemaname = 'storage' AND p.tablename = 'objects')) x;
  nome := 'sicurezza_righe'; righe := 0; testo := coalesce(v, '');
  RETURN NEXT;

  -- ---------------------------------------------------------------- permessi: si azzera e si riscrive, un progetto nuovo parte piu' aperto
  WITH oggetti AS (
    SELECT 1 AS ord, 'SCHEMA' AS tipo, quote_ident(n.nspname) AS ident, coalesce(n.nspacl, acldefault('n', n.nspowner)) AS acl, n.nspowner AS padrone, '' AS colonna
      FROM pg_namespace n WHERE n.nspname = 'private'
    UNION ALL
    SELECT 2, CASE c.relkind WHEN 'S' THEN 'SEQUENCE' ELSE 'TABLE' END, c.oid::regclass::text,
           coalesce(c.relacl, acldefault(CASE c.relkind WHEN 'S' THEN 's'::"char" ELSE 'r'::"char" END, c.relowner)), c.relowner, ''
      FROM pg_class c WHERE c.relnamespace = ANY (k_schemi) AND c.relkind IN ('r', 'v', 'S')
    UNION ALL
    SELECT 3, 'TABLE', c.oid::regclass::text, a.attacl, c.relowner, format(' (%I)', a.attname)
      FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid
     WHERE c.relnamespace = ANY (k_schemi) AND a.attacl IS NOT NULL AND NOT a.attisdropped
    UNION ALL
    SELECT 4, 'ROUTINE', p.oid::regprocedure::text, coalesce(p.proacl, acldefault('f', p.proowner)), p.proowner, ''
      FROM pg_proc p WHERE p.pronamespace = ANY (k_schemi)
       AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
  ), concessi AS (
    SELECT o.ord, o.tipo, o.ident, o.colonna, CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(x.grantee)) END AS a_chi,
           x.is_grantable, string_agg(x.privilege_type || o.colonna, ', ' ORDER BY x.privilege_type) AS cosa
      FROM oggetti o, aclexplode(o.acl) x WHERE x.grantee <> o.padrone GROUP BY 1, 2, 3, 4, 5, 6
  ), predefiniti AS (
    SELECT quote_ident(d.defaclnamespace::regnamespace::text) AS schema_, d.defaclacl AS acl, d.defaclrole AS padrone,
           CASE d.defaclobjtype WHEN 'r' THEN 'TABLES' WHEN 'S' THEN 'SEQUENCES' WHEN 'f' THEN 'ROUTINES' END AS tipo
      FROM pg_default_acl d
     WHERE d.defaclnamespace = ANY (k_schemi) AND pg_get_userbyid(d.defaclrole) = 'postgres' AND d.defaclobjtype IN ('r', 'S', 'f')
  )
  SELECT string_agg(x.ddl, E'\n' ORDER BY x.ord, x.ddl COLLATE "C") INTO v FROM (
    SELECT 0 AS ord, format('REVOKE ALL ON %s %s FROM %s;', o.tipo, o.ident, k_ruoli) AS ddl FROM oggetti o WHERE o.colonna = ''
    UNION ALL
    SELECT c.ord, format('GRANT %s ON %s %s TO %s%s;', c.cosa, c.tipo, c.ident, c.a_chi, CASE WHEN c.is_grantable THEN ' WITH GRANT OPTION' ELSE '' END)
      FROM concessi c
    UNION ALL
    SELECT 5, format('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA %s REVOKE ALL ON %s FROM %s;', p.schema_, p.tipo, k_ruoli) FROM predefiniti p
    UNION ALL
    SELECT 6, format('ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA %s GRANT %s ON %s TO %s;', p.schema_,
                     string_agg(x.privilege_type, ', ' ORDER BY x.privilege_type), p.tipo,
                     CASE WHEN x.grantee = 0 THEN 'PUBLIC' ELSE quote_ident(pg_get_userbyid(x.grantee)) END)
      FROM predefiniti p, aclexplode(p.acl) x WHERE x.grantee <> p.padrone GROUP BY p.schema_, p.tipo, x.grantee) x;
  nome := 'permessi'; righe := 0; testo := coalesce(v, '');
  RETURN NEXT;

  -- ---------------------------------------------------------------- lavori programmati: ricreati SPENTI. Contengono l'indirizzo di questo
  -- progetto: si accendono a mano dopo averlo aggiornato, altrimenti la copia chiamerebbe il sito vero
  v := NULL;
  IF to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE $q$SELECT string_agg(format('SELECT cron.alter_job(cron.schedule(%L, %L, %L), active := false);', j.jobname, j.schedule, j.command),
                                 E'\n' ORDER BY j.jobname COLLATE "C") FROM cron.job j WHERE j.jobname IS NOT NULL$q$ INTO v;
  END IF;
  nome := 'programmati'; righe := 0; testo := coalesce(v, '');
  RETURN NEXT;
END;
$function$;
REVOKE ALL ON FUNCTION private.backup_sections() FROM PUBLIC, anon, authenticated, service_role;

-- ================================================================== 2) Consegna cifrata e conferma

-- PostgREST applica statement_timeout della funzione alla richiesta: i 3 secondi di "anon" non basterebbero.
CREATE OR REPLACE FUNCTION public.backup_export(p_secret text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'private', 'public', 'extensions'
SET statement_timeout TO '60s'
AS $function$
DECLARE
  k_spazi constant text := E' \t\r\n';
  v_chiave text;
  v_sql text;
  v_righe bigint;
  v_sezioni integer;
  v_cifrato text;
  v_sha text;
  v_id bigint;
BEGIN
  IF NOT public.verify_cron_secret_raw('settle_slips', p_secret) THEN
    PERFORM pg_sleep(0.5);
    RAISE EXCEPTION 'Non autorizzato' USING ERRCODE = '42501';
  END IF;
  IF NOT public.check_rate_limit('cron_ok:backup_export', 12, 3600) THEN
    RAISE EXCEPTION 'Troppe richieste' USING ERRCODE = '54000';
  END IF;
  SELECT btrim(decrypted_secret, k_spazi) INTO v_chiave FROM vault.decrypted_secrets WHERE name = 'combibet_state_key';
  IF length(coalesce(v_chiave, '')) < 32 THEN
    RAISE EXCEPTION 'Chiave della copia mancante in Vault' USING ERRCODE = '55000';
  END IF;

  -- WITH ORDINALITY: le sezioni vanno rieseguite nello stesso ordine in cui escono
  SELECT format(E'-- CombiBet, copia di Supabase, formato 1, %s\n', to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
         || string_agg(format(E'-- @sezione %s %s %s\n%s\n', s.nome, md5(s.testo), s.righe, s.testo), '' ORDER BY s.n),
         sum(s.righe), count(*)
    INTO v_sql, v_righe, v_sezioni
    FROM private.backup_sections() WITH ORDINALITY AS s(nome, righe, testo, n);

  v_chiave := encode(digest(v_chiave || ':' || btrim(p_secret, k_spazi), 'sha256'), 'hex');
  -- _bytea: in modalita' testo gpg cambierebbe i fine riga dentro le funzioni
  v_cifrato := armor(pgp_sym_encrypt_bytea(convert_to(v_sql, 'UTF8'), v_chiave, 'cipher-algo=aes256, compress-algo=2, compress-level=9, s2k-digest-algo=sha256'));
  v_sha := encode(digest(v_cifrato, 'sha256'), 'hex');

  DELETE FROM private.backup_runs WHERE started_at < now() - interval '90 days';
  INSERT INTO private.backup_runs (bytes, righe, sha256) VALUES (length(v_cifrato), v_righe, v_sha) RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'sha256', v_sha, 'sezioni', v_sezioni, 'righe', v_righe, 'copia', v_cifrato);
END;
$function$;

-- Il workflow conferma solo dopo aver riaperto la copia e averla messa al sicuro: senza conferma parte l'avviso.
CREATE OR REPLACE FUNCTION public.backup_confirm(p_secret text, p_id bigint, p_sha256 text) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'private', 'public', 'extensions'
AS $function$
BEGIN
  IF NOT public.verify_cron_secret_raw('settle_slips', p_secret) THEN
    PERFORM pg_sleep(0.5);
    RAISE EXCEPTION 'Non autorizzato' USING ERRCODE = '42501';
  END IF;
  UPDATE private.backup_runs SET confirmed_at = now()
   WHERE id = p_id AND sha256 = p_sha256 AND length(p_sha256) = 64 AND started_at > now() - interval '6 hours';
  RETURN FOUND;
END;
$function$;
REVOKE ALL ON FUNCTION public.backup_export(text) FROM PUBLIC, authenticated;
REVOKE ALL ON FUNCTION public.backup_confirm(text, bigint, text) FROM PUBLIC, authenticated;
GRANT EXECUTE ON FUNCTION public.backup_export(text) TO anon, service_role;
GRANT EXECUTE ON FUNCTION public.backup_confirm(text, bigint, text) TO anon, service_role;

-- ================================================================== 3) Avviso se la copia manca

CREATE OR REPLACE FUNCTION private.cloud_watchdog()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'private', 'public'
AS $function$
DECLARE
  v_last timestamptz := (SELECT max(ts) FROM private.api_runs);
  v_copia timestamptz := (SELECT greatest(max(confirmed_at), min(started_at)) FROM private.backup_runs);
BEGIN
  IF v_last IS NULL THEN
    PERFORM private.report_health_alert(
      'cloud_stopped',
      'Nessun giro cloud registrato',
      'La tabella api_runs è vuota: verifica il Worker Cloudflare e il workflow GitHub Actions.',
      interval '90 minutes'
    );
  ELSIF v_last < now() - interval '2 hours' THEN
    PERFORM private.report_health_alert(
      'cloud_stopped',
      'Il giro nel cloud è fermo',
      'Ultimo giro finito alle ' || to_char(v_last AT TIME ZONE 'Europe/Rome', 'HH24:MI "del" DD/MM') || ': schedine e risultati non si aggiornano.',
      interval '0'
    );
  END IF;
  IF v_copia IS NULL OR v_copia < now() - interval '36 hours' THEN
    PERFORM private.report_health_alert(
      'backup_missing',
      'Manca la copia di sicurezza',
      'Ultima copia riuscita: ' || coalesce(to_char(v_copia AT TIME ZONE 'Europe/Rome', 'HH24:MI "del" DD/MM'), 'nessuna')
        || '. Controlla il workflow "Copia di Supabase" su GitHub.',
      interval '0'
    );
  END IF;
END;
$function$;
REVOKE ALL ON FUNCTION private.cloud_watchdog() FROM public, anon, authenticated;
