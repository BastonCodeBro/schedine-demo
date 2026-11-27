# Schedine Demo ⚽

Cinque portafogli virtuali che giocano **da soli** schedine di calcio sulle **partite reali**
di tutto il mondo, su tutti i mercati. Gira **nel cloud ogni ora, anche a PC spento**, e mostra
tutto in una dashboard web. **Solo demo**: saldi virtuali, nessun denaro reale, nessun collegamento
a siti di scommesse. Tutto gratuito.

## Da dove arrivano i dati (gratis)

| Cosa | Fonte | Serve una chiave? |
|---|---|---|
| Partite e risultati di ~220 competizioni (campionati di tutti i continenti, coppe, nazionali) | API pubblica ESPN | No |
| Quote reali 1X2, Under/Over, handicap | DraftKings (tramite ESPN) | No |
| Quote di molti bookmaker europei (Serie A, Premier, LaLiga, Bundesliga, Ligue 1, Champions) | [The Odds API](https://the-odds-api.com), piano gratuito | Sì, facoltativa |
| Agente IA | [Google Gemini](https://aistudio.google.com/apikey), piano gratuito | Sì, facoltativa |

**Mercati**: oltre a quelli quotati dai bookmaker, il programma calcola le quote di tutti gli altri
mercati (doppia chance, Draw No Bet, Under/Over da 0.5 a 6.5, Goal/No Goal, Pari/Dispari, gol
squadra, Multigol, risultato esatto, Combo, handicap, 1X2 e U/O primo tempo) con un modello di Poisson
tarato sulle quote reali. Nella dashboard queste quote hanno l'etichetta **stima**.
Le scommesse si refertano sul risultato dei 90 minuti (supplementari e rigori esclusi).

L'API di ESPN è pubblica ma non documentata ufficialmente: se un giorno cambia, va adattato
`schedine/providers/espn.py`.

## I 5 portafogli (1.000 € virtuali ciascuno)

| Portafoglio | Strategia |
|---|---|
| **Value Hunter** | Singole solo su quote reali che superano di almeno il 3% la quota "giusta" (media dei bookmaker senza margine). Puntata: 1/4 di Kelly, max 2% del saldo. Ha bisogno della chiave The Odds API: con un solo bookmaker non c'è nulla da confrontare. |
| **Multipla Favoriti** | Multiple da 4 esiti molto probabili (≥ 72%, quote 1.15-1.50). Max 2 al giorno. |
| **Goal Hunter** | Multiple da 3 su Over 2.5, Goal o Multigol 2-4. Max 3 al giorno. |
| **Agente IA (Gemini)** | L'IA riceve le partite del giorno con quote e probabilità, compone le schedine e spiega il perché. Ogni 4 ore, max 4 schedine al giorno. |
| **Tutti i Mercati** | Schedine casuali su qualsiasi mercato e campionato: il termine di paragone. |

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
schedine/strategies.py        i 5 portafogli
schedine/ai_agent.py          agente IA (Gemini)
schedine/providers/espn.py    partite, quote e risultati reali
schedine/providers/oddsapi.py quote multi-bookmaker (facoltativo)
schedine/providers/sim.py     mondo simulato
schedine/api.py               dati della dashboard
schedine/static/index.html    dashboard
```

> Nel lungo periodo quasi tutte le strategie perdono, perché il margine dei bookmaker lavora contro chi gioca.
> È proprio questo che rende la demo istruttiva.
