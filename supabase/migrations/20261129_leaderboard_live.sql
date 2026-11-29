-- Classifica in tempo reale: una multipla (non sistema) con una selezione gia' persa e' persa anche se
-- le altre partite non sono finite. Il saldo in classifica la conta subito come persa, senza aspettare
-- l'ultima partita (la refertazione ufficiale arriva dopo con lo stesso risultato).
create or replace view public.leaderboard_users as
 SELECT p.id, p.username, p.color,
    p.bankroll::double precision AS bankroll,
    p.start_bankroll::double precision AS start_bankroll,
    p.created_at,
    COALESCE(a.n, 0::bigint)::integer AS n,
    COALESCE(a.won, 0::bigint)::integer AS won,
    COALESCE(a.lost, 0::bigint)::integer AS lost,
    COALESCE(a.pending, 0::bigint)::integer AS pending,
    COALESCE(a.at_risk, 0::numeric)::double precision AS at_risk,
    COALESCE(a.staked, 0::numeric)::double precision AS staked,
    COALESCE(a.returned, 0::numeric)::double precision AS returned,
    COALESCE(a.best, 0::numeric)::double precision AS best,
    round(p.bankroll + COALESCE(a.at_risk, 0::numeric), 2)::double precision AS equity,
    round(COALESCE(a.returned, 0::numeric) - COALESCE(a.staked, 0::numeric), 2)::double precision AS profit,
    CASE WHEN COALESCE(a.staked, 0::numeric) > 0::numeric
         THEN round(100.0 * (COALESCE(a.returned, 0::numeric) - COALESCE(a.staked, 0::numeric)) / a.staked, 2)::double precision
         ELSE 0.0::double precision END AS roi,
    p.reloads_count, p.last_reload_at, p.avatar, p.bio
   FROM profiles p
     LEFT JOIN LATERAL ( SELECT count(*) AS n,
            count(*) FILTER (WHERE x.st = 'won') AS won,
            count(*) FILTER (WHERE x.st = 'lost') AS lost,
            count(*) FILTER (WHERE x.st = 'pending') AS pending,
            COALESCE(sum(x.stake) FILTER (WHERE x.st = 'pending'), 0::numeric) AS at_risk,
            COALESCE(sum(x.stake) FILTER (WHERE x.st <> 'pending'), 0::numeric) AS staked,
            COALESCE(sum(x.payout) FILTER (WHERE x.st <> 'pending'), 0::numeric) AS returned,
            COALESCE(max(x.payout), 0::numeric) AS best
           FROM ( SELECT s.stake, s.payout,
                    CASE WHEN s.status = 'pending' AND s.system_json IS NULL
                          AND EXISTS (SELECT 1 FROM user_legs l WHERE l.slip_id = s.id AND l.status = 'lost')
                         THEN 'lost' ELSE s.status END AS st
                   FROM user_slips s
                  WHERE s.user_id = p.id) x) a ON true;
