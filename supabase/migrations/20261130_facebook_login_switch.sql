-- Interruttore della dashboard per il pulsante "Continua con Facebook": spento finche' Meta non pubblica l'app
INSERT INTO public.app_settings(key, value) VALUES ('facebook_login', 'false') ON CONFLICT (key) DO NOTHING;
