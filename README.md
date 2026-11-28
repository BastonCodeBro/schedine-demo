<p align="center"><img src="schedine/static/logo-full.svg" alt="CombiBet" width="320"></p>

# CombiBet ⚽

Sei portafogli virtuali che giocano **da soli** schedine di calcio sulle **partite reali**
di tutto il mondo, su tutti i mercati. Gira **nel cloud ogni ora, anche a PC spento**, e mostra
tutto in una dashboard web. **Solo demo**: saldi virtuali, nessun denaro reale, nessun collegamento
a siti di scommesse. Tutto gratuito.

## Da dove arrivano i dati (gratis)

| Cosa | Fonte | Serve una chiave? |
|---|---|---|
| Partite e risultati di ~220 competizioni (campionati di tutti i continenti, coppe, nazionali) | API pubblica ESPN | No |
| Quote reali 1X2, Under/Over, handicap | DraftKings (tramite ESPN) | No |
| Quote di molti bookmaker europei (Serie A, Premier, LaLiga, Bundesliga, Ligue 1, Champions) | [The Odds API](https://the-odds-api.com), piano gratuito | Sì, facoltativa |
| Notizie, infortuni, formazioni e live (titoli + estratti, ultime 5, classifica, H2H, live 30s) | Google News RSS, testate sportive RSS, ESPN Summary/Live, Bluesky API | No |
| Infortuni ufficiali & fixture extra (opzionale) | [API-Football](https://www.api-football.com), piano gratuito (100 req/giorno) | Sì, facoltativa (`API_FOOTBALL_KEY`) |
| Analisi Dossier & agente IA Sofia | [Google Gemini](https://aistudio.google.com/apikey), piano gratuito | Sì, facoltativa (`GEMINI_API_KEY`) |
| Probabilità calibrate & rubriche rischio (Davide) | [Gemini Decision 1](https://aistudio.google.com/docs/models/gemini-decision-1), piano gratuito (0 output token) | Sì, usa `GEMINI_API_KEY` |

**Mercati**: oltre a quelli quotati dai bookmaker, il programma calcola le quote di tutti gli altri
mercati (doppia chance, Draw No Bet, Under/Over da 0.5 a 6.5, Goal/No Goal, Pari/Dispari, gol
squadra, Multigol, risultato esatto, Combo, handicap, 1X2 e U/O primo tempo) con un modello di Poisson
tarato sulle quote reali. Nella dashboard queste quote hanno l'etichetta **stima**.
Le scommesse si refertano sul risultato dei 90 minuti (supplementari e rigori esclusi).

L'API di ESPN è pubblica ma non documentata ufficialmente: se un giorno cambia, va adattato
`schedine/providers/espn.py`.

## I 6 portafogli (1.000 € virtuali ciascuno)

Tutti e 6 gli agenti condividono un **Dossier Partita** completo (forma 5/10 gare, rendimento separato casa/trasferta, classifica, H2H, giorni di riposo/fatica, modello Dixon-Coles e notizie/infortuni), giocano solo sui campionati principali nella finestra pre-match (20 min – 8 ore) e rispettano paletti oggettivi anti-assurdità (`dossier_guardrail`).

| Portafoglio | Strategia |
|---|---|
| **Marco** (*lo Sharp*) | Cerca valore reale rispetto ai bookmaker sharp (Pinnacle ed exchange con power no-vig), integrato con notizie e Dossier. Niente pareggi o quote estreme infondate. Singole 1.40-3.50, 1/4 di Kelly (max 2%). |
| **Giulia** (*la Prudente*) | Singole solide (56-82%, quote 1.35-2.10) solo su squadre con forma recente e rendimento casa/trasferta positivi, zero crisi o assenze pesanti e notizie favorevoli/neutre. Max 4 al giorno. |
| **Luca** (*il Matematico*) | Modello statistico Dixon-Coles con forza separata casa/trasferta e dimezzamento a 55 giorni, integrato con notizie e Dossier. Gioca quote 1.50-3.20 con 3,5-11 punti di scarto coerenti con i dati. |
| **Sofia** (*l'Analista IA*) | Google Gemini (piano gratuito, con ricerca Google) legge l'intero Dossier Partita (forma, casa/trasferta, classifica, H2H, riposo, infortuni, Dixon-Coles, notizie e storico errori), poi compone 0-3 schedine motivate. |
| **Andrea** (*il Segugio*) | Sfrutta notizie concrete dell'ultima ora (assenze pesanti, turnover, cambi allenatore) su mercati coerenti solo se confermate da fiducia >= 65% e coerenti col Dossier. Max 4 al giorno. |
| **Davide** (*il Calibratore*) | `gemini-decision-1` (Decisions API gratuita, 0 output token) valuta il Dossier **cieco alle quote** con 10 domande calibrate in parallelo, confronta con il mercato, si auto-calibra su Brier Score/Log-Loss e gioca singole 1.45-3.40 con 1/6 di Kelly (max 2%). |

## Live Match Center (stile Diretta.it)

La dashboard include una vista **🔴 Live** in tempo reale (aggiornamento ogni 30 secondi direttamente via ESPN anche su GitHub Pages) con minuti, marcatori, cartellini rossi, flash sui gol, preferiti ⭐, filtro "In schedina" con stato live delle scommesse e pannello unificato con Dossier, Cronaca/Stats live, Formazioni e Classifica.

## Nel cloud (PC spento)

Il repository GitHub contiene un workflow (`.github/workflows/schedine.yml`) che ogni ora:
1. recupera lo stato (il database è nel ramo `data`);
2. scarica partite e quote, fa giocare i portafogli, referta i risultati;
3. salva lo stato e pubblica la dashboard su GitHub Pages.

È gratis per i repository pubblici. Per aggiungere le chiavi facoltative, da un terminale nella cartella del progetto:

```powershell
gh secret set GEMINI_API_KEY
```
```powershell
gh secret set ODDS_API_KEY
```

Ogni comando chiede di incollare la chiave, che resta segreta e non compare mai nel codice né nella dashboard.
Per far partire subito un giro senza aspettare l'ora successiva:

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
schedine/strategies.py        i 6 portafogli (Marco, Giulia, Luca, Sofia, Andrea, Davide)
schedine/intel.py             analisi condivisa di notizie e social (Gemini 4)
schedine/news.py              raccolta notizie e social (Google News, Bluesky, ESPN)
schedine/model.py             modello statistico di Luca (Poisson su 8 mesi)
schedine/ai_agent.py          client Gemini 4 e agente IA Sofia
schedine/decision_agent.py    client Gemini Decision 1 e agente calibrato Davide
schedine/providers/espn.py    partite, quote e risultati reali
schedine/providers/oddsapi.py quote multi-bookmaker (facoltativo)
schedine/providers/sim.py     mondo simulato
schedine/api.py               dati della dashboard
schedine/static/index.html    dashboard
```

> Nel lungo periodo quasi tutte le strategie perdono, perché il margine dei bookmaker lavora contro chi gioca.
> È proprio questo che rende la demo istruttiva.
