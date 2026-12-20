-- Sistemi "vinti in parte": almeno una colonna giusta ma incasso sotto la puntata.
-- Restano status 'won' (l'incasso si accredita come prima), ma la notifica dice chiaramente
-- quanto si e' incassato, quanto si era giocato e quanto si e' perso, invece di "Hai vinto X €".
CREATE OR REPLACE FUNCTION public.settle_ready_slips()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  s record;
  v_n integer;
  v_lost integer;
  v_void integer;
  v_mult numeric;
  v_status text;
  v_payout numeric(12,2);
  v_count integer := 0;
  v_eq numeric(12,2);
  v_statuses text[];
  v_odds numeric[];
  v_cols jsonb;
  v_col jsonb;
  v_idx_el jsonb;
  v_idx integer;
  v_unit numeric;
  v_col_mult numeric;
  v_col_lost boolean;
  v_col_all_void boolean;
  v_tot_pay numeric;
  v_won_cols integer;
  v_void_cols integer;
  v_n_cols integer;
  v_num text;
  v_title text;
  v_text text;
BEGIN
  FOR s IN
    SELECT sl.id, sl.user_id, sl.stake, sl.system_json
    FROM public.user_slips sl
    WHERE sl.status = 'pending'
      AND (NOT EXISTS (SELECT 1 FROM public.user_legs l WHERE l.slip_id = sl.id AND l.status = 'pending')
           OR (sl.system_json IS NULL
               AND EXISTS (SELECT 1 FROM public.user_legs l WHERE l.slip_id = sl.id AND l.status = 'lost')))
    FOR UPDATE
  LOOP
    BEGIN
      SELECT count(*),
             count(*) FILTER (WHERE status = 'lost'),
             count(*) FILTER (WHERE status = 'void'),
             COALESCE(exp(sum(ln(odds)) FILTER (WHERE status = 'won')), 1),
             array_agg(status ORDER BY id ASC),
             array_agg(odds ORDER BY id ASC)
        INTO v_n, v_lost, v_void, v_mult, v_statuses, v_odds
        FROM public.user_legs WHERE slip_id = s.id;

      IF v_void = v_n AND v_n > 0 THEN
        v_status := 'void';
        v_payout := s.stake;
      ELSIF s.system_json IS NOT NULL AND jsonb_typeof(s.system_json->'cols') = 'array' THEN
        v_cols := s.system_json->'cols';
        v_n_cols := jsonb_array_length(v_cols);
        v_unit := COALESCE((s.system_json->>'unit_stake')::numeric, s.stake / GREATEST(1, v_n_cols));
        v_tot_pay := 0;
        v_won_cols := 0;
        v_void_cols := 0;
        FOR v_col IN SELECT * FROM jsonb_array_elements(v_cols)
        LOOP
          v_col_mult := 1;
          v_col_lost := false;
          v_col_all_void := true;
          FOR v_idx_el IN SELECT * FROM jsonb_array_elements(v_col)
          LOOP
            v_idx := (v_idx_el::text)::integer + 1;
            IF v_idx < 1 OR v_idx > v_n OR v_statuses[v_idx] = 'lost' THEN
              v_col_lost := true;
              v_col_all_void := false;
              EXIT;
            ELSIF v_statuses[v_idx] = 'won' THEN
              v_col_mult := v_col_mult * v_odds[v_idx];
              v_col_all_void := false;
            END IF;
          END LOOP;
          IF NOT v_col_lost THEN
            IF v_col_all_void THEN
              v_tot_pay := v_tot_pay + v_unit;
              v_void_cols := v_void_cols + 1;
            ELSE
              v_tot_pay := v_tot_pay + (v_unit * v_col_mult);
              v_won_cols := v_won_cols + 1;
            END IF;
          END IF;
        END LOOP;
        v_payout := round(v_tot_pay, 2);
        IF v_won_cols = 0 AND v_void_cols = v_n_cols THEN
          v_status := 'void';
        ELSIF v_won_cols = 0 AND v_void_cols < v_n_cols THEN
          v_status := 'lost';
        ELSE
          v_status := 'won';
        END IF;
      ELSE
        IF v_lost > 0 THEN
          v_status := 'lost';
          v_payout := 0;
        ELSE
          v_status := 'won';
          v_payout := round(s.stake * v_mult, 2);
        END IF;
      END IF;

      UPDATE public.user_slips SET status = v_status, payout = v_payout, settled_at = now() WHERE id = s.id;

      IF v_payout > 0 THEN
        UPDATE public.profiles SET bankroll = round(bankroll + v_payout, 2) WHERE id = s.user_id;
      END IF;

      SELECT round(p.bankroll + COALESCE((SELECT sum(stake) FROM public.user_slips WHERE user_id = p.id AND status = 'pending'), 0), 2)
        INTO v_eq FROM public.profiles p WHERE p.id = s.user_id;
      INSERT INTO public.user_history (user_id, equity) VALUES (s.user_id, v_eq);

      v_num := lpad(s.id::text, 4, '0');
      IF v_status IN ('won', 'lost') THEN
        IF v_status = 'won' AND v_payout < s.stake THEN
          v_title := '🟠 Sistema vinto in parte';
          v_text := 'La schedina #' || v_num || ' ha incassato '
            || replace(to_char(v_payout, 'FM999999990.00'), '.', ',') || ' € su '
            || replace(to_char(s.stake, 'FM999999990.00'), '.', ',') || ' € giocati: in perdita di '
            || replace(to_char(s.stake - v_payout, 'FM999999990.00'), '.', ',') || ' €.';
        ELSIF v_status = 'won' THEN
          v_title := '🏆 Schedina vinta!';
          v_text := 'Hai vinto ' || replace(to_char(v_payout, 'FM999999990.00'), '.', ',') || ' € con la schedina #' || v_num
            || ' (+' || replace(to_char(v_payout - s.stake, 'FM999999990.00'), '.', ',') || ' € netti): sono già nel tuo saldo.';
        ELSE
          v_title := 'Schedina persa';
          v_text := 'La schedina #' || v_num || ' non è andata. Ritenta!';
        END IF;
        INSERT INTO public.user_notifications (user_id, kind, post_key, actor_name, preview)
        VALUES (s.user_id, v_status, s.user_id::text || ':' || s.id, v_title, v_text)
        ON CONFLICT DO NOTHING;
      END IF;
      v_count := v_count + 1;
    EXCEPTION WHEN OTHERS THEN
      RAISE WARNING 'settle_ready_slips slip %: %', s.id, SQLERRM;
    END;
  END LOOP;
  RETURN v_count;
END;
$function$;
