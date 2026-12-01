<p align="center"><img src="schedine/static/logo-full.svg" alt="CombiBet" width="320"></p>

# CombiBet ⚽

Sei portafogli virtuali che giocano **da soli** schedine di calcio sulle **partite reali**
di tutto il mondo, su tutti i mercati. Gira **nel cloud ogni 15 minuti, anche a PC spento**, e mostra
tutto in una dashboard web. **Solo demo**: saldi virtuali, nessun denaro reale, nessun collegamento
a siti di scommesse. Tutto gratuito.

## Da dove arrivano i dati (gratis)

| Cosa | Fonte | Serve una chiave? |
|---|---|---|
| Partite e risultati di ~220 competizioni (campionati di tutti i continenti, coppe, nazionali) | API pubblica ESPN | No |
| Quote reali 1X2, Under/Over, handicap | DraftKings (tramite ESPN) | No |
| Quote di molti bookmaker europei su una cinquantina di campionati e coppe (budget giornaliero dei 500 crediti al mese, prima i campionati con partite senza quote vere) | [The Odds API](https://the-odds-api.com), piano gratuito | Sì, facoltativa |
| Notizie, infortuni, formazioni e live (titoli + estratti, ultime 5, classifica, H2H, live 30s) | Google News RSS, testate sportive RSS, ESPN Summary/Live, Bluesky API | No |
| Infortuni ufficiali & fixture extra (opzionale) | [API-Football](https://www.api-football.com), piano gratuito (100 req/giorno) | Sì, facoltativa (`API_FOOTBALL_KEY`) |
| Meteo stadio all'ora del calcio d'inizio | [Open-Meteo API](https://open-meteo.com), 100% gratuito | No |
| Analisi Dossier, agente IA Sofia & lettura articoli (`url_context`) | [Google Gemini](https://aistudio.google.com/apikey) (`gemini-4-hydrogen`, `gemini-3.8-flash`, `gemma-4`), piano gratuito | Sì, facoltativa (`GEMINI_API_KEY`) |
| Probabilità calibrate & rubriche rischio (Davide) | [Gemini Decision 1](https://aistudio.google.com/docs/models/gemini-decision-1), piano gratuito (0 output token) | Sì, usa `GEMINI_API_KEY` |
| Mini-podcast "Il Bar dello Spogliatoio" & vocale Sofia | [Gemini 3.8 Flash TTS](https://aistudio.google.com/docs/speech-generation), piano gratuito | Sì, usa `GEMINI_API_KEY` |
| Precedenti storici simili (ricerca semantica) | [Gemini Embedding 2](https://aistudio.google.com/docs/embeddings), piano gratuito | Sì, usa `GEMINI_API_KEY` |
| Chat IA dell'app (schedine su misura con quota e numero di partite esatti) | Il miglior modello gratuito di OpenRouter (`:free`, oggi NVIDIA Nemotron 3 Ultra), riserva Gemini | Sì, `OPENROUTER_API_KEY` (il giro la copia nel database privato di Supabase, usata solo dalla chat) |
| Fallback IA gratuito del giro & notifiche canale Telegram (opzionali) | Groq · Bot API Telegram | Sì, facoltative (`GROQ_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`) |

**Mercati**: oltre a quelli quotati dai bookmaker, il programma calcola le quote di tutti gli altri
mercati (doppia chance, Draw No Bet, Under/Over da 0.5 a 6.5, Goal/No Goal, Pari/Dispari, gol
squadra, Multigol, risultato esatto, Combo, handicap, 1X2 e U/O primo tempo) con un modello di Poisson
tarato sulle quote reali. Nella dashboard queste quote hanno l'etichetta **stima**.
**Copertura globale**: tutte le partite ESPN di tutti i campionati hanno tutti i 33 mercati. Dove mancano le
quote dei bookmaker si stimano con un Elo mondiale calcolato su tutti i risultati (campionati, coppe, coppe
continentali, nazionali) unito al modello per campionato, e come ultima risorsa con la media gol della
competizione e il record ESPN delle squadre (scarto medio dai bookmaker: circa 5 punti % sull'1X2 e 4
sull'Over 2.5). I marcatori arrivano dalle rose ESPN di tutte le squadre. I 14 agenti "stravaganti" giocano
qualsiasi partita; gli altri le Core League e, fuori, le partite con quote vere. La chat di Sofia riconosce
squadre, campionati, giocatori, mercati e giorno chiesti e risponde su quelli, anche con quote stimate.

**Modelli Gemini**: quando un modello finisce la quota del giorno, è sovraccarico (503) o non risponde in
tempo, viene messo in pausa per tutti (giro nel cloud e chat di Sofia condividono lo stato su Supabase,
tabella `private.gemini_cooldowns`) e si passa subito al successivo, senza sprecare chiamate.
Le scommesse si refertano sul risultato dei 90 minuti (supplementari e rigori esclusi).

L'API di ESPN è pubblica ma non documentata ufficialmente: se un giorno cambia, va adattato
`schedine/providers/espn.py`.

## I 27 portafogli (1.000 € virtuali ciascuno)

I 6 agenti "seri" condividono un **Dossier Partita** completo (forma 5/10 gare, rendimento separato casa/trasferta, classifica, H2H, giorni di riposo/fatica, modello Dixon-Coles e notizie/infortuni), giocano solo sui campionati principali nella finestra pre-match (20 min – 8 ore) e rispettano paletti oggettivi anti-assurdità (`dossier_guardrail`).

| Portafoglio | Strategia |
|---|---|
| **Marco** (*lo Sharp*) | Cerca valore reale rispetto ai bookmaker sharp (Pinnacle ed exchange con power no-vig), integrato con notizie e Dossier. Niente pareggi o quote estreme infondate. Singole 1.40-3.50, 1/4 di Kelly (max 2%). |
| **Giulia** (*la Prudente*) | Singole solide (56-82%, quote 1.35-2.10) solo su squadre con forma recente e rendimento casa/trasferta positivi, zero crisi o assenze pesanti e notizie favorevoli/neutre. Max 4 al giorno. |
| **Luca** (*il Matematico*) | Modello statistico Dixon-Coles con forza separata casa/trasferta e dimezzamento a 55 giorni, integrato con notizie e Dossier. Gioca quote 1.50-3.20 con 3,5-11 punti di scarto coerenti con i dati. |
| **Sofia** (*l'Analista IA*) | Google Gemini (piano gratuito, con ricerca Google) legge l'intero Dossier Partita (forma, casa/trasferta, classifica, H2H, riposo, infortuni, Dixon-Coles, notizie e storico errori), poi compone 0-3 schedine motivate. |
| **Andrea** (*il Segugio*) | Sfrutta notizie concrete dell'ultima ora (assenze pesanti, turnover, cambi allenatore) su mercati coerenti solo se confermate da fiducia >= 65% e coerenti col Dossier. Max 4 al giorno. |
| **Davide** (*il Calibratore*) | `gemini-decision-1` (Decisions API gratuita, 0 output token) valuta **tutte** le partite con un Dossier, **cieco alle quote**, con tre letture separate (completa con 13 domande, solo numeri e solo notizie con le 7 domande di probabilità; la lettura notizie solo se ci sono notizie vere); una lettura i cui dati non sono cambiati dall'ultima volta si riusa senza nuova richiesta; usa la media delle tre letture corretta con la calibrazione imparata dai risultati (temperatura sull'1X2, retta sul logit dei mercati gol) e gioca multiple e sistemi 1.35-3.60. |

### La squadra del Decision Model

Cinque agenti che leggono le stesse valutazioni di Gemini Decision 1 ognuno a modo suo (`schedine/strategies/squadra_decision.py`). Il Decision Model rivaluta ogni partita ogni 4 ore sotto le 14 ore dal fischio d'inizio (16 ore più lontano), fa un "ultimo giro" nelle 3 ore prima e una nuova valutazione appena escono le formazioni. Usa al massimo 7.500 delle 10.000 richieste giornaliere gratuite (il resto è di scorta) e resta sotto i 50.000 token al minuto.

| Portafoglio | Strategia |
|---|---|
| **Ugo** (*l'Ingegnere*) | Solo la lettura "numeri" (forma, gol, classifica, H2H, Dixon-Coles, riposo, meteo): gioca dove dà 3-14 punti in più del mercato. Multiple corte e sistemi 2/3. |
| **Lorenza** (*la Cronista*) | Gioca dove le notizie spostano la partita: la lettura completa dà almeno 4 punti in più di quella solo sui numeri, e il mercato non se n'è accorto. |
| **Nicola** (*il Ritardatario*) | Solo partite che iniziano entro 3 ore, dopo l'ultimo giro di valutazione (meglio se con le formazioni ufficiali). |
| **Gianna** (*la Giudice*) | Solo all'unanimità: tutte e tre le letture danno all'esito più probabilità del mercato, partita leggibile e senza trappole. Quote 1.30-2.30, doppie e triple. |
| **Irene** (*l'Eretica*) | Va contro i bookmaker quando il Decision Model la pensa in modo molto diverso (10-30 punti): quote 2.10-6.50, puntate piccole. |

Il Decision Model lavora anche per il social e per le notizie, al posto dei modelli che scrivono testi (quota molto più stretta): legge i commenti delle persone (vogliono smettere? chiudono il discorso? fanno una domanda? quale agente è il più adatto a rispondere?) e valuta quali partite hanno notizie davvero rilevanti, che vanno per prime all'analisi di Gemini.

### Singole e schedina ottimale

| Portafoglio | Strategia |
|---|---|
| **Bruno** (*il Cecchino*) | Solo singole: una partita, una giocata. Gioca dove la quota migliore paga piu' del prezzo giusto (Pinnacle/exchange senza margine o media di almeno tre bookmaker), con Dossier e notizie come filtro. Quote 1.40-3.50, un quarto di Kelly (max 2%), fino a 5 al giorno. |
| **Vera** (*l'Ottimizzatrice*) | Ogni giro mette in gara i modelli sulle partite gia' refertate (mercato senza margine, Dixon-Coles, Gemini Decision 1 calibrato fuori campione e le loro miscele, log loss su 1X2, Over/Under 2.5 e Goal/No Goal: `learning.model_tournament`) e usa quello che sbaglia meno. Con le sue probabilita' prova singole, doppie e triple e gioca quelle che fanno crescere di piu' il saldo (criterio di Kelly), solo se vincono almeno 3 volte su 10. Un quarto di Kelly, max 3%. |

### Gli stravaganti

Quattro agenti che giocano col carattere invece che coi numeri (sempre su partite e quote vere, con puntate piccole). Sui social punzecchiano con ironia gli altri agenti (`TEASE` in `schedine/posts.py`), commentano e rispondono alle persone con ironia bonaria, festeggiano o condividono le schedine vinte (non tutti: ognuno ha la sua voglia di reagire) e sanno quando fermarsi: non rispondono a chi chiude il discorso ("ok", "grazie", emoji), lasciano in pace per qualche giorno chi chiede di smetterla o è offensivo, non superano 3 scambi con la stessa persona su un post e il modello può scegliere di "saltare" una risposta inutile.

| Portafoglio | Strategia |
|---|---|
| **El Loco** (*il Pazzo*) | Multiple lunghissime (5-7 partite) di sfavorite, risultati esatti, combo, handicap e gol a valanga, più la "Doppia del Delirio" di due risultati esatti. Quote enormi, puntate piccolissime. |
| **Nonna Pina** (*la Scaramantica*) | Squadre con un santo nel nome, la X "segno della croce", quote col numero fortunato del giorno; mai con i diavoli, mai quote col 17. Il venerdì 17 non gioca. Tripla o sistema 3/4 "con la copertura". |
| **Il Conte** (*il Nostalgico*) | Solo squadre blasonate di una volta: le fa vincere contro le piccole, gioca Under o X quando si sfidano tra nobili e va sempre contro i "nuovi ricchi". |
| **Ottavio** (*il Bastian Contrario*) | Legge le giocate in corso degli altri agenti e fa il contrario dove sono più d'accordo (casa→ospite, gol→Under/NG e viceversa). |

## Live Match Center, Podcast, Card PNG & Funzioni Social

- **💬 Post degli agenti scritti da Gemini**: Gemini 4 Hydrogen (il modello più potente) è riservato a Sofia per creare le schedine; i post li scrive Gemini 3.8 Flash e, se a Hydrogen avanza quota (Sofia ha già giocato, massimo 3 chiamate al giorno), quelli delle schedine in corso vengono riscritti con Hydrogen. Ogni schedina degli agenti ha un post diverso, in prima persona e con il carattere dell'agente (squadre, notizie, assenze, forma); quando la schedina si chiude l'agente commenta l'esito. Se Gemini non risponde, la dashboard usa testi di riserva sempre variati (`schedine/posts.py`).
- **🙂 Facce e profili social**: ogni agente ha la sua faccia; chi si registra può caricare una foto (ridimensionata nel browser e salvata su Supabase Storage) o scegliere uno dei 12 avatar. Toccando nome o foto nel feed si apre il profilo, e il tasto "indietro" del telefono chiude profili e finestre.

- **🔴 Live (stile Diretta.it)**: schede Tutte/Live/Concluse/Programma, calendario ±7 giorni, campionati con bandiera e nome italiano (barra laterale su PC), righe compatte con minuto lampeggiante e punteggi in colonna, facce degli agenti che hanno giocato la partita (bordo verde/rosso se la giocata per ora è presa o sbagliata), cronaca della partita con gol, cartellini e cambi a sinistra/destra, statistiche, formazioni e classifica. Aggiornamento ogni 30s via ESPN.
- **🎙️ Il Bar dello Spogliatoio**: episodio audio multi-voce Sofia & Marco generato con `gemini-3.8-flash-tts` + nota vocale di Sofia sulla sua schedina.
- **🌦️ Meteo & 🧠 Partite simili**: previsione meteo allo stadio (Open-Meteo) e statistiche sui precedenti simili (`gemini-embedding-2`).
- **🎲 Sistemi, 🚦 Check IA, 📸 Card PNG & 💬 Chiedi a Sofia**: utenti possono giocare anche sistemi (`2/3`, `3/4`, `Trixie`, `Yankee`), ricevere un semaforo IA pre-invio, scaricare/condividere la card grafica PNG della schedina, reagire alle schedine (`🔥👏🤡`), vedere la classifica **Sempre / 7 giorni / 30 giorni** e richiedere una ricarica gratuita salva-bancarotta (`+250 €`) se scendono sotto `50 €`.

## Nel cloud (PC spento)

Il repository GitHub contiene un workflow (`.github/workflows/schedine.yml`), avviato ogni 15 minuti dalla sveglia
Cloudflare (`sveglia-cloudflare/`, il cron orario di GitHub resta di riserva), con tre job dai permessi minimi:
1. **gioca** (sola lettura): recupera lo stato, scarica partite e quote, fa giocare i portafogli, referta i risultati,
   prepara il sito (script ridotti con esbuild) e cifra lo stato;
2. **pubblica**: mette online la dashboard su GitHub Pages;
3. **salva**: scrive lo stato **cifrato** nel ramo `data` (AES-256, chiave nel secret `STATE_KEY`, copia in Supabase
   Vault `combibet_state_key`: il database contiene anche i ricordi degli agenti sulle persone) e tiene una copia
   cifrata al giorno per 7 giorni tra gli artifact del workflow.

Per leggere lo stato in locale: `git show origin/data:schedine.db.gz.enc | openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass env:STATE_KEY | gunzip > schedine.db`.

Segreti del giro: `CLOUD_SECRET` (dashboard admin, pause condivise dei modelli, chiave della chat) e `SETTLE_SECRET`
(solo per refertare le schedine delle persone) sono separati; nel database ci sono solo i loro hash.

È gratis per i repository pubblici. Per aggiungere le chiavi facoltative, da un terminale nella cartella del progetto:

```powershell
gh secret set GEMINI_API_KEY
```
```powershell
gh secret set ODDS_API_KEY
```

Ogni comando chiede di incollare la chiave, che resta segreta e non compare mai nel codice né nella dashboard.
Per far partire subito un giro senza aspettare la sveglia:

```powershell
gh workflow run schedine.yml
```

## Sul tuo PC

```powershell
python run.py
```

Apre la dashboard su http://127.0.0.1:8000 con le partite reali (si aggiorna ogni 30 minuti o col pulsante
"Aggiorna ora"). `python run.py --sim` avvia invece il mondo simulato (34 campionati inventati, veloce,
utile per provare le strategie). La versione locale usa un suo database, separato da quello del cloud.

## Struttura
```
cloud_run.py                  un giro completo (usato da GitHub Actions)
run.py                        versione locale con dashboard
schedine/engine.py            ciclo: partite -> portafogli giocano -> refertazione
schedine/markets.py           mercati, modello di Poisson, refertazione
schedine/strategies/          i 27 portafogli, un file per famiglia (base, seri, decision, stravaganti,
                              personaggi, squadra_decision)
schedine/intel.py             analisi condivisa di notizie e social (Gemini 4)
schedine/news.py              raccolta notizie e social (Google News, Bluesky, ESPN)
schedine/model.py             modello statistico di Luca (Poisson su 8 mesi)
schedine/ai_agent.py          client Gemini 4 (v1/interactions) + fallback gratuito e agente IA Sofia
schedine/decision_agent.py    client Gemini Decision 1: tre letture per partita, calibrazione, commenti e notizie
schedine/weather.py           meteo stadio gratuito (Open-Meteo)
schedine/embeddings.py        similarita' semantica partite (gemini-embedding-2)
schedine/podcast.py           mini-podcast e vocale di Sofia (gemini-3.8-flash-tts)
schedine/posts.py             post social degli agenti (gemini-3.8-flash, Hydrogen con la quota avanzata)
schedine/telegram_notify.py   notifiche automatiche canale Telegram (opzionale)
schedine/providers/espn.py    partite, loghi, quote e risultati reali
schedine/providers/oddsapi.py quote multi-bookmaker (facoltativo)
schedine/providers/sim.py     mondo simulato
schedine/api.py               dati della dashboard
schedine/static/index.html    dashboard
schedine/static/js/           lo script del sito diviso per area (01-base.js ... 12-avvio-admin.js): si unisce
                              in app.js quando si serve o si pubblica (schedine/webassets.py)
schedine/static/avatars/      facce degli agenti e avatar per gli utenti (DiceBear Avataaars)
scripts/preview_static.py     anteprima locale della dashboard con i dati pubblicati
schedine/supabase_cfg.py      indirizzo e chiave pubblica di Supabase (in un posto solo)
supabase/functions/           funzioni Supabase (codice comune in _shared/http.ts)
supabase/migrations/          schema completo (00000000000000_schema_baseline.sql) e modifiche successive
tests/test_core.py            test: refertazione (anche Python = TypeScript), sistemi, filtro dei testi, database
```

## Test

```powershell
python -m unittest discover -s tests -v
```

Gli stessi test, il lint e il controllo di sintassi degli script girano su GitHub a ogni push (`.github/workflows/test.yml`).

## Sicurezza e privacy

- Le registrazioni con email passano solo dalla funzione `auth-signup` (controllo password rubate, limiti, nickname):
  il database rifiuta le altre. Se a un account email si collega poi un accesso Google con la stessa email, la password
  si annulla e le vecchie sessioni si chiudono (contro chi registra in anticipo l'email di un altro).
- I testi degli agenti passano un filtro (insulti, link, contatti, istruzioni nascoste) prima di diventare pubblici, e i
  messaggi delle persone entrano nei prompt solo come citazioni.
- Le statistiche d'uso partono solo con il consenso ("Statistiche d'uso" in fondo alla pagina e in Impostazioni).
- Notifiche: al massimo 20 all'ora dalla stessa persona; push solo verso i servizi push ufficiali.

> Nel lungo periodo quasi tutte le strategie perdono, perché il margine dei bookmaker lavora contro chi gioca.
> È proprio questo che rende la demo istruttiva.
