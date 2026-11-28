-- Foto profilo / avatar degli utenti (applicata al progetto Supabase il 2026-11-28)
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS avatar text;
-- La vista leaderboard_users espone anche p.avatar (ultima colonna).

-- set_my_avatar(p_avatar): accetta '' (solo iniziale), 'preset:uNN' oppure l'URL pubblico
-- del bucket avatars nella cartella dell'utente (avatars/<uid>/...). SECURITY DEFINER, solo authenticated.

-- Bucket pubblico 'avatars' (max 1 MB, jpeg/png/webp) con policy: ogni utente puo'
-- scrivere/aggiornare/cancellare solo i file nella propria cartella <uid>/.
