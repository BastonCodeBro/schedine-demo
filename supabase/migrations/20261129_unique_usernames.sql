-- Nickname unici, cosi' i tag @ puntano sempre alla persona giusta:
-- niente doppioni (ignorando maiuscole, minuscole e spazi in piu') e niente nomi degli agenti IA.

CREATE OR REPLACE FUNCTION public.norm_username(p text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT btrim(regexp_replace(COALESCE(p, ''), '\s+', ' ', 'g')) $$;

CREATE OR REPLACE FUNCTION public.is_reserved_username(p text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(public.norm_username(p)) = ANY (ARRAY[
    'marco','giulia','luca','sofia','andrea','davide','el loco','nonna pina','il conte','ottavio',
    'gennaro','chiara','ettore','tommaso','elena','rocco','aurora','franco','sandro','matteo',
    'combibet','admin','amministratore','agente','agente ia','sistema'])
$$;

CREATE OR REPLACE FUNCTION public.profiles_username_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path TO 'public' AS $$
BEGIN
  NEW.username := public.norm_username(NEW.username);
  IF public.is_reserved_username(NEW.username) THEN
    RAISE EXCEPTION 'Questo nickname è il nome di un agente IA, scegline un altro' USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS profiles_username_guard ON public.profiles;
CREATE TRIGGER profiles_username_guard BEFORE INSERT OR UPDATE OF username ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.profiles_username_guard();

-- l'indice unico c'era gia' (lower(username)); con il trigger i nomi sono anche senza spazi in piu'

-- Il messaggio giusto quando si cambia nickname dal profilo
CREATE OR REPLACE FUNCTION public.update_my_profile(p_username text, p_color text)
 RETURNS json LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $function$
DECLARE
  v_uid uuid := auth.uid();
  v_name text := public.norm_username(p_username);
  v_color text := COALESCE(p_color, '');
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Accesso richiesto' USING ERRCODE = '42501';
  END IF;
  IF v_name !~ '^[[:alnum:] _.-]{2,24}$' THEN
    RAISE EXCEPTION 'Il nickname deve avere tra 2 e 24 caratteri validi' USING ERRCODE = '22023';
  END IF;
  IF v_color !~ '^#[0-9a-fA-F]{6}$' THEN
    v_color := '#6366f1';
  END IF;
  BEGIN
    UPDATE public.profiles SET username = v_name, color = v_color WHERE id = v_uid;
  EXCEPTION WHEN unique_violation THEN
    IF SQLERRM LIKE 'Questo nickname%' THEN RAISE EXCEPTION '%', SQLERRM USING ERRCODE = '23505'; END IF;
    RAISE EXCEPTION 'Questo nickname è già in uso, scegline un altro' USING ERRCODE = '23505';
  END;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Profilo non trovato' USING ERRCODE = 'P0002';
  END IF;
  RETURN json_build_object('ok', true, 'username', v_name, 'color', v_color);
END;
$function$;

-- Disponibilita' mentre si scrive: 'ok', 'preso', 'agente' o 'non_valido' (i nickname sono gia' pubblici)
CREATE OR REPLACE FUNCTION public.username_status(p_name text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
DECLARE v text := public.norm_username(p_name);
BEGIN
  IF v !~ '^[[:alnum:] _.-]{2,24}$' THEN RETURN 'non_valido'; END IF;
  IF public.is_reserved_username(v) THEN RETURN 'agente'; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE lower(username) = lower(v) AND id IS DISTINCT FROM auth.uid()) THEN
    RETURN 'preso';
  END IF;
  RETURN 'ok';
END $$;
GRANT EXECUTE ON FUNCTION public.username_status(text) TO anon, authenticated;
