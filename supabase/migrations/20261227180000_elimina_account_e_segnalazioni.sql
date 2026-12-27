-- Segnalazioni degli utenti e pulizia dati per eliminazione account in autonomia (self-service).

CREATE TABLE IF NOT EXISTS private.content_reports (
  id bigserial PRIMARY KEY,
  reporter_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  target_kind text NOT NULL CHECK (target_kind IN ('post', 'comment', 'user', 'slip')),
  target_ref text NOT NULL CHECK (char_length(btrim(target_ref)) BETWEEN 1 AND 160),
  reason text NOT NULL CHECK (reason IN ('offensivo', 'spam', 'contenuto_inappropriato', 'altro')),
  note text NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  resolved_by uuid
);

ALTER TABLE private.content_reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE private.content_reports FROM PUBLIC, anon, authenticated;

CREATE UNIQUE INDEX IF NOT EXISTS content_reports_open_uniq
  ON private.content_reports (reporter_id, target_kind, target_ref)
  WHERE status = 'open' AND reporter_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS ix_content_reports_status_created
  ON private.content_reports (status, created_at DESC);

CREATE OR REPLACE FUNCTION public.report_content(
  p_kind text,
  p_ref text,
  p_reason text,
  p_note text DEFAULT ''
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = private, public
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_kind text := lower(btrim(COALESCE(p_kind, '')));
  v_ref text := btrim(COALESCE(p_ref, ''));
  v_reason text := lower(btrim(COALESCE(p_reason, '')));
  v_note text := left(btrim(COALESCE(p_note, '')), 300);
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'Devi accedere per inviare una segnalazione' USING ERRCODE = '28000';
  END IF;
  IF private.is_banned(v_uid) THEN
    RAISE EXCEPTION 'Il tuo account è sospeso' USING ERRCODE = '42501';
  END IF;
  IF v_kind NOT IN ('post', 'comment', 'user', 'slip') THEN
    RAISE EXCEPTION 'Tipo di contenuto non valido' USING ERRCODE = '22023';
  END IF;
  IF char_length(v_ref) < 1 OR char_length(v_ref) > 160 THEN
    RAISE EXCEPTION 'Riferimento contenuto non valido' USING ERRCODE = '22023';
  END IF;
  IF v_reason NOT IN ('offensivo', 'spam', 'contenuto_inappropriato', 'altro') THEN
    RAISE EXCEPTION 'Motivo segnalazione non valido' USING ERRCODE = '22023';
  END IF;
  IF NOT public.check_rate_limit('report:' || v_uid::text, 10, 3600) THEN
    RAISE EXCEPTION 'Hai inviato troppe segnalazioni: riprova tra un''ora' USING ERRCODE = '42901';
  END IF;

  INSERT INTO private.content_reports (reporter_id, target_kind, target_ref, reason, note)
  VALUES (v_uid, v_kind, v_ref, v_reason, v_note)
  ON CONFLICT DO NOTHING;

  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.report_content(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.report_content(text, text, text, text) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_list_reports(p_limit integer DEFAULT 50)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = private, public
AS $$
DECLARE
  v_lim integer := LEAST(GREATEST(COALESCE(p_limit, 50), 1), 200);
BEGIN
  PERFORM private.assert_admin();
  RETURN COALESCE((
    SELECT jsonb_agg(row_to_json(x)::jsonb)
    FROM (
      SELECT r.id, r.reporter_id, p.username AS reporter_username,
             r.target_kind, r.target_ref, r.reason, r.note,
             r.status, r.created_at, r.resolved_at
      FROM private.content_reports r
      LEFT JOIN public.profiles p ON p.id = r.reporter_id
      ORDER BY (r.status <> 'open'), r.created_at DESC
      LIMIT v_lim
    ) x
  ), '[]'::jsonb);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_list_reports(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_list_reports(integer) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.admin_resolve_report(p_id bigint, p_status text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = private, public
AS $$
DECLARE
  v_st text := lower(btrim(COALESCE(p_status, '')));
  v_row private.content_reports%ROWTYPE;
BEGIN
  PERFORM private.assert_admin();
  IF v_st NOT IN ('resolved', 'dismissed') THEN
    RAISE EXCEPTION 'Stato non valido' USING ERRCODE = '22023';
  END IF;
  UPDATE private.content_reports
  SET status = v_st, resolved_at = now(), resolved_by = auth.uid()
  WHERE id = p_id
  RETURNING * INTO v_row;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Segnalazione non trovata' USING ERRCODE = 'P0002';
  END IF;
  PERFORM private.audit(
    'resolve_report',
    p_id::text,
    jsonb_build_object('status', v_st, 'kind', v_row.target_kind, 'ref', v_row.target_ref)
  );
  RETURN jsonb_build_object('ok', true, 'id', p_id, 'status', v_st);
END;
$$;
REVOKE ALL ON FUNCTION public.admin_resolve_report(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_resolve_report(bigint, text) TO authenticated, service_role;

-- Pulizia completa dei dati dell'utente (chiamabile solo da delete-account tramite service_role).
-- Rifiuta l'eliminazione degli account admin per sicurezza.
CREATE OR REPLACE FUNCTION public.cleanup_user_data(p_uid uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = private, public
AS $$
BEGIN
  IF p_uid IS NULL THEN
    RAISE EXCEPTION 'Utente non valido' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM private.admins WHERE user_id = p_uid) THEN
    RAISE EXCEPTION 'Un account amministratore non può essere eliminato da qui' USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.chat_messages WHERE user_id = p_uid;
  DELETE FROM public.chat_agent_memory WHERE user_id = p_uid;
  DELETE FROM public.slip_reactions WHERE user_id = p_uid;
  DELETE FROM public.user_follows WHERE target = p_uid::text OR follower = p_uid;
  DELETE FROM public.user_notifications WHERE actor_id = p_uid OR user_id = p_uid;
  DELETE FROM private.push_link_codes WHERE user_id = p_uid;
  DELETE FROM private.user_meta WHERE user_id = p_uid;
  UPDATE private.content_reports SET reporter_id = NULL WHERE reporter_id = p_uid;
  UPDATE private.sessions SET user_id = NULL WHERE user_id = p_uid;
  UPDATE private.api_events SET user_id = NULL WHERE user_id = p_uid;
  DELETE FROM public.profiles WHERE id = p_uid;

  RETURN jsonb_build_object('ok', true);
END;
$$;
REVOKE ALL ON FUNCTION public.cleanup_user_data(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.cleanup_user_data(uuid) TO service_role;
