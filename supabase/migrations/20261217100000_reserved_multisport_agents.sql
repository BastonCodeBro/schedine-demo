-- Tre nuovi agenti IA multi-sport (Kobe il Playmaker, Martina la Tennista, Fabio il Tuttofare):
-- i loro nomi diventano nickname riservati cosi' nessuno puo' spacciarsi per loro.
CREATE OR REPLACE FUNCTION public.is_reserved_username(p text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path TO 'public' AS $$
  SELECT lower(public.norm_username(p)) = ANY (ARRAY[
    'marco','giulia','luca','sofia','andrea','davide','el loco','nonna pina','il conte','ottavio',
    'gennaro','chiara','ettore','tommaso','elena','rocco','aurora','franco','sandro','matteo',
    'ugo','lorenza','nicola','gianna','irene','bruno','vera','kobe','martina','fabio','leo',
    'combibet','admin','amministratore','agente','agente ia','sistema'])
$$;
