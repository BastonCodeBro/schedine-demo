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
| Notizie e social (titoli, post, ultime 5 gare, classifica) | Google News RSS, Bluesky API, riepilogo ESPN | No |
| Analisi notizie e agente IA | [Google Gemini](https://aistudio.google.com/apikey), piano gratuito | Sì, facoltativa |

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
| **Marco** (*lo Sharp*) | Parte dal prezzo "giusto" dei bookmaker più precisi (Pinnacle ed exchange), lo corregge con le notizie e scommette solo se un altro bookmaker paga almeno il 2,5% in più. Prende anche le surebet. Singole, 1/4 di Kelly (max 2% del saldo). |
| **Giulia** (*la Prudente*) | Singole sulle favorite (55-85%) solo se notizie e social sono a loro favore o neutri: scarta quelle con assenze o problemi. Sceglie la quota migliore disponibile. Puntata fissa 1,5% del saldo, max 4 al giorno. |
| **Luca** (*il Matematico*) | Modello statistico (Poisson pesato su 8 mesi di risultati reali) corretto con le notizie. Scommette quando il modello vede 4-15 punti di scarto rispetto al mercato e il valore supera il 3%. Singole, 1/8 di Kelly (max 1,5%). |
| **Sofia** (*l'Analista IA*) | Google Gemini 4 (piano gratuito, con ricerca Google) legge notizie, social, forma, classifica, modello di Luca e i propri errori passati, poi compone 0-3 schedine e spiega il perché. Ogni 4 ore, max 4 schedine al giorno. |
| **Andrea** (*il Segugio*) | Segue notizie e movimento delle quote: quando una notizia importante non è ancora prezzata o il mercato si muove nella stessa direzione, anticipa il mercato. Singole, puntata 1-2% in base alla fiducia. |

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
schedine/strategies.py        i 5 portafogli (Marco, Giulia, Luca, Sofia, Andrea)
schedine/intel.py             analisi condivisa di notizie e social (Gemini 4)
schedine/news.py              raccolta notizie e social (Google News, Bluesky, ESPN)
schedine/model.py             modello statistico di Luca (Poisson su 8 mesi)
schedine/ai_agent.py          client Gemini 4 e agente IA Sofia
schedine/providers/espn.py    partite, quote e risultati reali
schedine/providers/oddsapi.py quote multi-bookmaker (facoltativo)
schedine/providers/sim.py     mondo simulato
schedine/api.py               dati della dashboard
schedine/static/index.html    dashboard
```

> Nel lungo periodo quasi tutte le strategie perdono, perché il margine dei bookmaker lavora contro chi gioca.
> È proprio questo che rende la demo istruttiva.
