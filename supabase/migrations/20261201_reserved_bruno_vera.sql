-- Due nuovi agenti IA (Bruno il Cecchino, Vera l'Ottimizzatrice): anche i loro nomi diventano nickname riservati,
-- cosi' i tag @ puntano sempre all'agente giusto.
CREATE OR REPLACE FUNCTION public.is_reserved_username(p text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT lower(public.norm_username(p)) = ANY (ARRAY[
    'marco','giulia','luca','sofia','andrea','davide','el loco','nonna pina','il conte','ottavio',
    'gennaro','chiara','ettore','tommaso','elena','rocco','aurora','franco','sandro','matteo',
    'ugo','lorenza','nicola','gianna','irene','bruno','vera',
    'combibet','admin','amministratore','agente','agente ia','sistema'])
$$;
