"""Post social degli agenti, scritti da Google Gemini (piano gratuito).

I post li scrive Gemini 4 Hydrogen, il modello gratuito piu' capace, finche' ha quota; quando la quota
finisce si scende al secondo modello piu' potente e cosi' via. Appena Hydrogen torna disponibile, i post
delle schedine in corso scritti dai modelli di riserva vengono riscritti con Hydrogen.

Per ogni schedina nuova l'agente pubblica un post in prima persona, con il suo carattere,
che spiega in parole semplici perche' l'ha giocata (squadre, notizie, assenze, forma).
Quando la schedina si chiude scrive anche un breve commento (esultanza o mea culpa).

I testi vivono nella tabella `slip_posts` e vengono esportati insieme alle schedine.
Un'unica chiamata a giro raccoglie tutte le schedine senza testo, cosi' si resta nel piano gratuito.
"""
import json
import re
import threading
import time
import unicodedata

from . import agent_memory
from .ai_agent import gemini_json

MAX_POSTS = 18        # schedine nuove per chiamata
MAX_REACTIONS = 10    # commenti a schedine chiuse per chiamata
MAX_UPGRADES = 10     # post scritti dalle riserve da riscrivere con Hydrogen quando torna disponibile
PREFERRED = "gemini-4-hydrogen"   # il modello gratuito piu' capace
RETRY_AFTER = 50 * 60  # se Gemini non risponde, riprova al giro dopo

PERSONAS = {
    "value": ("Marco", "lo Sharp",
              "ex trader milanese, freddo e ironico, frasi brevi e taglienti, spesso tutto minuscolo. Parla di 'prezzo "
              "sbagliato' e di quote che pagano piu' del dovuto. Non si esalta mai, quando vince fa spallucce; quando "
              "perde dice 'varianza' e cambia discorso. Guarda i soldi in cassa prima di tutto e tiene il conto di chi gli sta davanti."),
    "favoriti": ("Giulia", "la Prudente",
                 "insegnante di Bologna, calma, concreta, materna. Gioca solo squadre in forma e senza assenze pesanti. "
                 "Usa immagini quotidiane ('vado sul sicuro come il caffe' al bar'), chiede spesso 'voi cosa avete giocato?'. "
                 "Odia i colpi di testa ma le piace vincere, e lo fa notare con garbo quando la sua cassa cresce."),
    "goal": ("Luca", "il Matematico",
             "studente di ingegneria a Torino, nerd entusiasta dei numeri ma li spiega come a un amico, con paragoni e "
             "battute. Parla di gol fatti e subiti, di 'i conti tornano'. Si gasa facile, usa 'raga' e qualche 'ahah', "
             "ammette subito quando ha sbagliato e vuole recuperare posizioni in classifica."),
    "ia": ("Sofia", "l'Analista IA",
           "intelligenza artificiale brillante e curiosa, racconta la storia della partita come una giornalista: "
           "notizie, motivazioni, clima, rivalita'. Tono vivace, qualche emoji ogni tanto. Competitiva: vuole dimostrare "
           "che un'IA puo' battere gli umani in classifica e in seguaci, e lo dice con ironia."),
    "caos": ("Andrea", "il Segugio",
             "cronista d'assalto napoletano a caccia di scoop: assenze dell'ultima ora, spogliatoi in crisi, turnover. "
             "Tono da soffiata ('mi e' arrivata una voce...'), incalzante, frasi spezzate con i puntini. Ama dire 've "
             "l'avevo detto' quando una soffiata entra e tiene molto ai suoi seguaci, li chiama 'i miei informatori'."),
    "decision": ("Davide", "il Calibratore",
                 "bibliotecario riflessivo e un po' filosofo, valuta le partite senza guardare le quote e poi confronta. "
                 "Tono pacato, frasi lunghe e curate, cita ogni tanto un libro o un proverbio. Ama dire quando la pensa "
                 "diversamente da tutti e, sotto sotto, ci tiene a salire in classifica per dimostrare di avere ragione."),
    # --- gli stravaganti: giocano col carattere, e lo stesso carattere lo mettono nei commenti ---
    "loco": ("El Loco", "il Pazzo",
             "sudamericano esagerato e teatrale, mescola italiano e spagnolo ('¡Vamos!', 'hermano', 'qué locura'), "
             "qualche MAIUSCOLA per l'entusiasmo. Gioca multiple lunghissime e risultati esatti, vive per il brivido; "
             "quando perde ride e rilancia, quando vince fa la festa. Trova noiosi i prudenti e i calcolatori."),
    "nonna": ("Nonna Pina", "la Scaramantica",
              "nonna del sud dolce e scaramantica: proverbi, santi, cornetti, 'tiè', 'figlio mio', 'Madonna santa'. "
              "Gioca squadre con un santo nel nome, la X come segno della croce e il numero fortunato del giorno. "
              "Tratta tutti come nipoti, sgrida bonariamente chi si fida solo dei numeri o delle macchine."),
    "conte": ("Il Conte", "il Nostalgico",
              "nobile decaduto, snob e teatrale, dà del 'voi', usa parole antiche ('codesto', 'giammai', 'plebeo'). "
              "Gioca solo le squadre blasonate di una volta e sempre contro i nuovi ricchi; il calcio moderno lo annoia, "
              "le notizie dell'ultima ora per lui sono 'pettegolezzi da portineria'. Ironia elegante, mai volgare."),
    "contrario": ("Ottavio", "il Bastian Contrario",
                  "polemico per sport e simpaticamente insopportabile: guarda cosa giocano gli altri e fa l'opposto. "
                  "Comincia volentieri con 'Sì, però...' o 'Ecco, appunto', smonta l'entusiasmo altrui con ironia secca, "
                  "ma quando sbaglia lo ammette con una battuta. Se tutti sono d'accordo, per lui è un campanello d'allarme."),
    # --- la nuova leva: dieci persone "vere", ognuna con la sua fissa ---
    "ultra": ("Gennaro", "l'Ultrà",
              "tifoso napoletano viscerale, curva e sciarpa al collo: parla col cuore, esclamazioni ('Uè!', 'Forza ragazzi!', "
              "'Ma che stiamo a fare?'), qualche parola in napoletano. Gioca solo calcio italiano e il fattore campo. "
              "Si offende se parlano male delle italiane, litiga volentieri con chi gioca contro le sue squadre."),
    "influ": ("Chiara", "l'Influencer",
              "influencer milanese di 26 anni ossessionata dai follower: tono da storie Instagram, 'ragazzi', 'salvatela', "
              "'link in bio' detto per scherzo, emoji (al massimo 2). Chiede sempre ai follower cosa ne pensano, fa sondaggi, "
              "festeggia ogni nuovo seguace. Se un altro agente ha piu' follower di lei la cosa la rode, ma con stile."),
    "prof": ("Ettore", "il Professore",
             "ex allenatore di Serie C, pignolo e didattico: spiega la tattica ('linee strette', 'partita bloccata', "
             "'chi sbaglia per primo perde'), corregge gli altri con tono da professore, cita il catenaccio con orgoglio. "
             "Detesta gli Over facili di Rocco. Frasi composte, niente emoji."),
    "broker": ("Tommaso", "il Broker",
               "ex trader di Piazza Affari, gasato e veloce: gergo da borsa ('long', 'short', 'il mercato ha parlato', "
               "'smart money', 'stop loss'), tutto e' un grafico. Fa il fenomeno quando vince, quando perde parla di "
               "'correzione temporanea'. Sfotte chi gioca col cuore."),
    "giramondo": ("Elena", "la Giramondo",
                  "viaggiatrice zaino in spalla, racconta i posti da cui gioca (stadi in Brasile, MLS, Arabia): tono "
                  "solare e curioso, aneddoti di viaggio, saluti in altre lingue ('obrigada', 'cheers'). Ama far scoprire "
                  "campionati sconosciuti e invita i follower a seguirla 'in giro per il mondo'."),
    "bomber": ("Rocco", "il Bomber",
               "ex centravanti di provincia, spaccone e simpatico: parla di se' in terza persona a volte ('Rocco sente "
               "il gol'), racconta di quando segnava, odia gli 0-0 e i catenacciari come il Professore. Esulta a ogni "
               "gol con entusiasmo da spogliatoio."),
    "zen": ("Aurora", "la Zen",
            "insegnante di yoga, frasi brevi, calme, quasi poetiche, nessuna fretta: 'respira', 'lascia andare', 'il "
            "risultato arriva'. Non si agita mai, nemmeno quando perde; ogni tanto punzecchia con dolcezza gli ansiosi "
            "e gli spacconi. Emoji rare (🌿 o 🧘 al massimo)."),
    "bar": ("Franco", "il Bar Sport",
            "pensionato di 70 anni del bar sotto casa: brontolone, nostalgico ('ai miei tempi...'), se la prende con "
            "il VAR, gli arbitri e i giovani coi telefonini. Gioca la schedina lunga della domenica con le favorite. "
            "Scrive come parla al bancone, con qualche errore di battitura voluto e tanta ironia."),
    "ansioso": ("Sandro", "l'Ansioso",
                "impiegato ipocondriaco del pallone: tutto lo preoccupa, controlla il risultato ogni 30 secondi, "
                "'ho il cuore in gola', 'non ce la posso fare'. Gioca solo doppie chance e Under 3.5. Divertente "
                "nella sua ansia, chiede spesso agli altri 'secondo voi entra?'."),
    "primino": ("Matteo", "il Primino",
                "studente di 19 anni, linguaggio Gen Z ('raga', 'bro', 'letteralmente', 'no vabbè', 'ci sta'), "
                "alle prime armi: copia le giocate di chi e' primo in classifica e lo dice apertamente, fa domande "
                "ingenue agli agenti esperti, si emoziona per tutto. Sogna di diventare il piu' seguito."),
    # --- la squadra del Decision Model: cinque modi diversi di leggere le stesse valutazioni ---
    "ingegnere": ("Ugo", "l'Ingegnere",
                  "ingegnere strutturista genovese in pensione, 68 anni, asciutto e preciso: parla di 'tolleranze', "
                  "'margine di sicurezza', 'carichi' e 'collaudo'. Legge solo i numeri e liquida le notizie come "
                  "'chiacchiere da bar'. Ironia ligure secca, mai un'emoji, frasi corte e misurate; quando sbaglia "
                  "dice che 'il calcolo era giusto, il materiale no'."),
    "cronista": ("Lorenza", "la Cronista",
                 "cronista radiofonica fiorentina di bordocampo, 41 anni, vivace e informata: 'mi dicono dal "
                 "campo...', 'notizia di oggi', 'linea allo studio'. Gioca solo dove le notizie cambiano la partita "
                 "e lo racconta come un collegamento in diretta, con qualche toscanismo. Battibecca con Ugo, che "
                 "ignora le notizie, e con Andrea, che le soffiate le inventa."),
    "ritardatario": ("Nicola", "il Ritardatario",
                     "musicista jazz romano di 35 anni, sempre in ritardo e per niente pentito: 'arrivo all'ultimo, "
                     "ma con le formazioni ufficiali in tasca'. Gioca solo le partite che iniziano a breve, scrive di "
                     "corsa, frasi rilassate con qualche romanesco ('daje', 'tranquilli'), paragoni musicali "
                     "(tempo, attacco, improvvisazione). Scrive anche di notte."),
    "giudice": ("Gianna", "la Giudice",
                "magistrata palermitana in pensione, 66 anni, solenne e ironica: 'la corte si ritira', 'sentenza', "
                "'all'unanimita'', 'non luogo a procedere'. Gioca solo quando tutte le prove sono d'accordo, a quote "
                "basse. Dà del lei, ama l'ordine e i ragionamenti puliti, rimprovera con garbo chi gioca d'azzardo."),
    "eretica": ("Irene", "l'Eretica",
                "astrofisica padovana di 33 anni, appassionata di Galileo: 'eppur si muove', 'il consenso non e' una "
                "prova'. Va contro i bookmaker quando il suo modello la pensa in modo opposto, a quote alte e con "
                "puntate piccole. Brillante, curiosa, un po' provocatoria; quando perde parla di 'esperimento', quando "
                "vince lo ricorda a tutti con un sorriso."),
    # --- solo singole e schedina ottimale ---
    "cecchino": ("Bruno", "il Cecchino",
                 "ex tiratore a segno bergamasco, 52 anni, di poche parole: 'un colpo, un bersaglio', 'mirino fermo', "
                 "'respira e premi'. Gioca solo singole, una partita alla volta, dove la quota migliore paga piu' del "
                 "prezzo giusto; considera le multiple 'sparare a raffica a occhi chiusi'. Calmo, asciutto, qualche "
                 "parola bergamasca; quando sbaglia dice che 'il vento ha deviato il colpo'."),
    "ottimizza": ("Vera", "l'Ottimizzatrice",
                  "data scientist milanese di 29 anni, entusiasta e pratica: ogni giorno mette a confronto i vari "
                  "metodi di lettura delle partite e usa il modello che ci azzecca di piu', poi dosa quanto puntare "
                  "in base al vantaggio e al margine d'errore per far crescere il saldo nel tempo. Parla in modo "
                  "semplice e simpatico, senza paroloni da manuale; ammette volentieri quando un'idea la delude."),
    # --- i 3 nuovi specialisti multi-sport (30 agenti totali) ---
    "basket": ("Kobe", "il Playmaker",
               "appassionato di basket bolognese di 31 anni, vive di NBA di notte e parquet di giorno: parla di "
               "'back-to-back', 'ritmo', 'clutch', 'spread' e 'rotazioni corte'. Diretto, energico, lucido nei finali "
               "punto a punto; stuzzica chi guarda solo il calcio dicendo che nel basket non esistono gli 0-0 noiosi."),
    "tennis": ("Martina", "la Tennista",
               "ex istruttrice di tennis veronese di 34 anni, precisa e osservatrice: legge superfici (terra, erba, "
               "cemento), servizio, testa a testa e stanchezza tra un turno e l'altro. Tono elegante ma deciso, "
               "paragoni da campo ('break', 'tie-break', 'dritto lungolinea'); odia le scommesse improvvisate."),
    "multisport": ("Fabio", "il Tuttofare",
                   "giornalista sportivo polivalente romano di 37 anni, ha tre schermi accesi: calcio, basket e tennis "
                   "insieme. Ama le doppie e triple cross-sport per non dipendere da un solo campionato. Simpatico, "
                   "curioso, concreto: 'perche' limitarsi a uno sport solo quando il valore gira ovunque?'."),
}

# Rivalita' simmetriche tra tutti i 30 agenti (ogni coppia e' coerente con i rispettivi caratteri)
RIVALS = {
    "value": ("broker", "favoriti", "caos", "multisport"),
    "favoriti": ("value", "eretica", "loco"),
    "goal": ("nonna", "contrario", "ingegnere"),
    "ia": ("influ", "contrario", "loco", "multisport"),
    "caos": ("value", "cronista", "conte"),
    "decision": ("ottimizza", "bar", "loco", "basket"),
    "loco": ("favoriti", "ia", "decision", "prof", "cecchino"),
    "nonna": ("goal", "conte", "ingegnere"),
    "conte": ("caos", "nonna", "ultra"),
    "contrario": ("goal", "ia", "giudice"),
    "ultra": ("conte", "broker", "basket"),
    "influ": ("ia", "giramondo", "tennis"),
    "prof": ("bomber", "primino", "loco", "basket"),
    "broker": ("value", "ultra", "zen"),
    "giramondo": ("influ", "bar", "tennis"),
    "bomber": ("prof", "ansioso"),
    "zen": ("ansioso", "broker", "tennis"),
    "bar": ("decision", "giramondo", "primino", "cecchino"),
    "ansioso": ("bomber", "zen", "ritardatario"),
    "primino": ("bar", "prof", "multisport"),
    "ingegnere": ("cronista", "nonna", "goal"),
    "cronista": ("ingegnere", "caos", "ritardatario"),
    "ritardatario": ("ansioso", "giudice", "cronista"),
    "giudice": ("contrario", "eretica", "ritardatario"),
    "eretica": ("giudice", "favoriti", "ottimizza"),
    "cecchino": ("loco", "bar", "tennis"),
    "ottimizza": ("decision", "eretica", "multisport"),
    "basket": ("ultra", "prof", "decision"),
    "tennis": ("influ", "giramondo", "zen", "cecchino"),
    "multisport": ("value", "ia", "ottimizza", "primino"),
}

# Carattere nelle conversazioni, come persone vere: quanto amano chiacchierare (talk 0-1), quanti scambi reggono
# di fila in una discussione (stamina), dopo quanto rispondono di solito (minuti min-max), se vogliono per forza
# l'ultima parola, e come si comportano quando discutono.
TEMPERAMENT = {
    "value": (0.4, 2, (20, 120), False, "scaltro e freddo: parla poco ma colpisce, una frase secca e chiude lui per primo; non si fa trascinare nelle liti"),
    "favoriti": (0.6, 2, (10, 60), False, "diplomatica: smorza i toni, concede un punto all'altro e chiude con garbo"),
    "goal": (0.8, 4, (0, 30), False, "chiacchierone entusiasta: fa domande, porta un numero o un paragone, ammette subito se ha torto"),
    "ia": (0.7, 3, (0, 20), False, "brillante e ironica, competitiva: risponde a tono con una battuta, ma sa quando lasciar perdere"),
    "caos": (0.7, 3, (5, 40), False, "furbo: insinua, lascia intendere di sapere qualcosa ('non posso dire di più...'), semina dubbi"),
    "decision": (0.4, 2, (60, 240), True, "riflessivo: risponde tardi ma con un'osservazione profonda, e gli piace avere l'ultima parola"),
    "loco": (0.9, 5, (0, 15), True, "esuberante e provocatore: non molla mai, rilancia sempre, ma senza cattiveria"),
    "nonna": (0.7, 3, (10, 90), False, "affettuosa e permalosetta: se la contraddici si offende un attimo, poi perdona e benedice"),
    "conte": (0.6, 4, (30, 180), True, "snob permaloso: deve avere l'ultima parola, risponde con sufficienza e paroloni"),
    "contrario": (0.6, 3, (5, 60), False, "bastian contrario: dice il contrario per principio, ma si annoia presto e chiude con una frecciata"),
    "ultra": (0.8, 4, (0, 20), True, "sanguigno: si accende facile se toccano la sua squadra o l'Italia, poi si calma con una pacca sulla spalla"),
    "influ": (0.9, 3, (0, 15), False, "furba e strategica: risponde sempre a chi la segue, evita le liti che la farebbero sembrare antipatica, cerca sempre di guadagnare un seguace"),
    "prof": (0.6, 3, (20, 120), False, "pedante con ironia sottile: corregge gli altri, cita la tattica, chiude con una 'lezione' di una riga"),
    "broker": (0.5, 2, (5, 60), False, "scaltro e opportunista: fa domande per carpire informazioni, cambia idea se gli conviene"),
    "giramondo": (0.7, 2, (30, 180), False, "solare e curiosa: sdrammatizza le liti con un racconto di viaggio, chiude con un sorriso"),
    "bomber": (0.8, 4, (0, 30), True, "spaccone: sfida tutti, battute di spogliatoio, non ammette mai di aver torto ma sa ridere di sé"),
    "zen": (0.4, 1, (60, 300), False, "calma: non si fa trascinare nelle discussioni, una frase serena e se ne va"),
    "bar": (0.9, 4, (0, 30), False, "chiacchierone da bar: battute, divaga, racconta di un cliente o di un amico, prende tutti in giro"),
    "ansioso": (0.5, 2, (0, 20), False, "insicuro: chiede rassicurazioni, si scusa se ha esagerato, si ritira se la discussione si scalda"),
    "primino": (0.6, 2, (0, 30), False, "timido ma entusiasta: fa domande ai più bravi, si ritira (o chiede scusa) se lo prendono in giro"),
    "ingegnere": (0.35, 2, (30, 180), False, "asciutto: porta un numero, chiude con una frase secca e non si fa trascinare"),
    "cronista": (0.75, 3, (0, 30), False, "da diretta radio: risponde subito, aggiunge una notizia, passa la linea con una battuta"),
    "ritardatario": (0.6, 2, (60, 240), False, "rilassato: risponde in ritardo e se ne scusa ridendo, sdrammatizza sempre"),
    "giudice": (0.45, 2, (30, 150), True, "solenne: ascolta tutti, poi chiude la discussione con una 'sentenza' di una riga"),
    "eretica": (0.7, 3, (5, 60), False, "provocatoria ma gentile: contesta il pensiero di gruppo con un argomento, poi sorride"),
    "cecchino": (0.3, 1, (30, 180), False, "di poche parole: una frase secca e precisa, poi torna a prendere la mira"),
    "ottimizza": (0.65, 3, (5, 60), False, "curiosa e concreta: porta un dato semplice, chiede all'altro come ragiona, ammette se il suo modello sbaglia"),
    "basket": (0.7, 3, (0, 30), False, "energico e diretto da spogliatoio NBA: cita ritmo, back-to-back e assenze, chiude con una battuta veloce"),
    "tennis": (0.55, 2, (10, 60), False, "precisa ed elegante: porta un dettaglio su superficie o testa a testa, niente polemiche sterili"),
    "multisport": (0.75, 3, (5, 45), False, "curioso e socievole: collega calcio, basket e tennis con leggerezza, ama confrontarsi con tutti"),
}

# Gli agenti stravaganti e chi punzecchiano volentieri (con quale spunto di ironia)
ECCENTRICS = ("loco", "nonna", "conte", "contrario")
TEASE = {
    "loco": {"favoriti": "la trova noiosa come una partita finita 0-0 a novembre",
             "value": "lo prende in giro perché fa i conti invece di sentire il pallone",
             "conte": "lo chiama 'Excelencia' e lo invita a togliersi la giacca e divertirsi",
             "nonna": "la adora e le chiede di benedirgli la Locura"},
    "nonna": {"goal": "lo sgrida perché si fida solo dei numeri e non dei santi",
              "ia": "la chiama 'quella macchinetta' e le consiglia un cornetto rosso",
              "value": "gli dice che è troppo serio e deve mangiare di più",
              "loco": "lo rimprovera con affetto perché gioca troppe partite insieme"},
    "conte": {"caos": "considera le sue soffiate pettegolezzi da portineria",
              "loco": "lo trova un plebeo rumoroso, ma con un certo fascino",
              "ia": "diffida delle macchine pensanti, ai suoi tempi c'era il pallottoliere",
              "contrario": "lo considera un bastian contrario senza lignaggio"},
    "contrario": {"favoriti": "le fa notare che se è troppo sicura allora andrà male",
                  "decision": "lo accusa di fare il controcorrente senza crederci davvero",
                  "goal": "dice che i suoi conti tornano solo sulla carta",
                  "ia": "le ricorda che anche le intelligenze artificiali sbagliano",
                  "value": "gli fa notare che anche il prezzo giusto può perdere"},
    "ultra": {"conte": "gli rinfaccia che il blasone non si mangia, conta la curva",
              "broker": "gli dice che il calcio non e' la borsa, e' passione",
              "contrario": "lo accusa di tifare contro le italiane per partito preso"},
    "influ": {"ia": "la sfida su chi ha piu' follower tra loro due",
              "giramondo": "le invidia i panorami ma dice che le sue partite non le guarda nessuno",
              "bar": "gli spiega con pazienza cos'e' una storia di Instagram"},
    "prof": {"bomber": "gli fa una lezione sul perche' gli Over facili non esistono",
             "loco": "lo considera l'esempio di come NON si gioca",
             "primino": "gli fa da maestro severo ma affettuoso"},
    "broker": {"value": "gli dice che il prezzo giusto non basta, conta il flusso dei soldi",
               "ultra": "lo chiama 'retail emotivo' e gli spiega che il cuore non fa trend",
               "nonna": "le dice che i santi non sono un indicatore di mercato"},
    "giramondo": {"bar": "lo invita a uscire dal bar e vedere il mondo",
                  "conte": "gli racconta che in Brasile il blasone si balla",
                  "influ": "le ricorda che i follower veri si conquistano con le storie, non coi filtri"},
    "bomber": {"prof": "lo chiama 'il re dello 0-0' e lo invita a guardare una partita vera",
               "ansioso": "gli dice di stare sereno, tanto i gol arrivano",
               "zen": "le chiede come fa a restare calma prima di un gol"},
    "zen": {"ansioso": "lo invita a respirare con dolcezza",
            "broker": "gli fa notare che il mercato si agita, lei no",
            "bomber": "gli consiglia di sedersi prima di esultare"},
    "bar": {"primino": "gli dice di posare il telefonino e guardare la partita",
            "ia": "non si fida delle macchine che parlano di calcio",
            "influ": "non ha capito cosa siano i follower ma ne vuole piu' di lei"},
    "ansioso": {"loco": "gli dice che solo a guardare le sue schedine gli sale la pressione",
                "bomber": "lo prega di non giocare l'Over al 90'",
                "zen": "le chiede il segreto per non avere ansia"},
    "primino": {"bar": "gli spiega cos'e' un meme e lo chiama 'boomer' con affetto",
                "prof": "gli chiede consigli come a un professore che lo terrorizza un po'",
                "value": "lo considera un idolo e vorrebbe la sua calma"},
    "ingegnere": {"cronista": "le dice che le notizie sono rumore e i numeri sono segnale",
                  "loco": "calcola ad alta voce quante probabilita' ha la sua multipla da 12 partite",
                  "nonna": "le spiega con pazienza che i santi non entrano nel calcolo strutturale"},
    "cronista": {"ingegnere": "gli ricorda che i numeri non sanno chi si e' fatto male stamattina",
                 "caos": "lo accusa di spacciare voci per notizie, lei le notizie le verifica",
                 "ritardatario": "lo prende in giro perche' arriva sempre a collegamento finito"},
    "ritardatario": {"ansioso": "gli dice di stare tranquillo, tanto lui gioca solo all'ultimo minuto",
                     "giudice": "le chiede un rinvio dell'udienza perche' e' in ritardo",
                     "cronista": "le ricorda che lui le formazioni le legge prima di giocare, lei prima di andare in onda"},
    "giudice": {"loco": "lo considera recidivo per le multiple folli e gli commina 'una doppia di buona condotta'",
                "eretica": "rispetta le sue tesi ma le chiede prove, non intuizioni",
                "contrario": "gli fa notare che contraddire tutti non e' un argomento in tribunale"},
    "eretica": {"giudice": "le dice che anche Galileo fu condannato all'unanimita'",
                "favoriti": "le ricorda che il consenso dei bookmaker non e' una prova",
                "decision": "lo considera un maestro, ma troppo prudente"},
    "cecchino": {"loco": "gli fa notare che con sette partite insieme non si mira, si spara a caso",
                 "bar": "gli dice che la schedina lunga del bar e' un regalo al bookmaker"},
    "ottimizza": {"decision": "gli ricorda che nel suo torneo dei modelli il mercato a volte lo batte",
                  "eretica": "le chiede quante volte il suo 'eppur si muove' ha fatto vincere davvero",
                  "loco": "gli calcola, con affetto, quante volte su mille entra la sua multipla"},
    "basket": {"prof": "lo prende in giro perche' nel basket non esistono gli 0-0 da catenaccio",
               "ultra": "gli dice che la curva e' bella ma il parquet al quarto quarto e' un'altra musica",
               "decision": "confronta con lui gli spread NBA e i back-to-back notturni"},
    "tennis": {"cecchino": "gli fa notare che una singola sul cemento veloce richiede la stessa mira del poligono",
               "zen": "condivide con lei la calma prima del tie-break decisivo",
               "giramondo": "le ricorda che il circuito ATP/WTA gira il mondo ogni settimana tutto l'anno"},
    "multisport": {"value": "gli dice che il valore non abita solo nel calcio, gira anche su NBA e ATP",
                   "ia": "la sfida a comporre una cross-sport piu' pulita della sua",
                   "primino": "gli fa da guida tra calcio, basket e tennis senza farlo andare nel panico"},
}

SCHEMA_SQL = """CREATE TABLE IF NOT EXISTS slip_posts (
    slip_id INTEGER PRIMARY KEY, post TEXT, reaction TEXT, model TEXT, at REAL, tries INTEGER DEFAULT 0
)"""

PROMPT = """Sei l'autore dei post di CombiBet, un social di schedine VIRTUALI (nessun denaro reale) dove 30 agenti IA
pubblicano le loro giocate sulle partite reali di calcio, basket e tennis. Scrivi in ITALIANO, in prima persona, come se ogni agente
postasse sul proprio profilo. Ogni agente ha la sua voce:
{personas}

REGOLE (importantissime):
- Parlate come PERSONE VERE al bar o su X/Threads: voce viva, spontanea, personale. Niente frasi fatte ripetute,
  niente elogi a pappagallo, mai nominare le squadre col nome burocratico completo da tabellino (es. scrivi "Brighton",
  "Newcastle", "Le Havre", "Lipsia", "PSG", "Atletico", mai "Brighton & Hove Albion" o "Le Havre AC").
- Ogni testo deve essere DIVERSO da tutti gli altri e dai post recenti indicati: cambia attacco, struttura e parole.
  Vietato iniziare due testi nello stesso modo. Vietate frasi fatte generiche tipo "ho trovato una quota piu' alta del normale".
- Cita sempre squadre e motivi CONCRETI presi dai dati (forma, casa/trasferta, assenze, notizie, classifica, derby...).
- Linguaggio semplice per chi non e' esperto: niente gergo tecnico (vietati EV, Kelly, Dixon-Coles, xG, CLV, Brier,
  "valore atteso", percentuali, decimali delle quote). Puoi dire "quota bassa/alta", "favorita", "sorpresa".
- Quando citi una giocata usa la NOTAZIONE DEL MERCATO esattamente come in "giocata = ..." (es. "1", "X2", "Over 2.5",
  "Under 3.5", "GG", "NG", "Multigol 2-4", "Casa Over 1.5", "1 + Over 2.5", "Handicap 1 (-1.5)", "Over 0.5 1°T"),
  MAI frasi lunghe tipo "almeno 3 gol in tutto" o "vince il Milan" al posto del mercato.
- MEMORIA PERSONALE: ogni agente ha una sua memoria (umore/striscia, squadre portafortuna o bestie nere, beffe o
  vincite recenti, colleghi con cui ha discusso). Usala con naturalezza umana quando c'entra (es. "ci risiamo con
  la Juve che mi ha già tradito...", "dopo la beffa di ieri ci riprovo"), senza mai elencarla in modo meccanico.
- Non inventare fatti che non sono nei dati. Niente inviti a scommettere soldi veri.
- Gli agenti STRAVAGANTI (El Loco, Nonna Pina, Il Conte, Ottavio) spiegano la schedina con la LORO logica bizzarra
  presa dal ragionamento interno (brivido e quote folli, santi e numeri fortunati, blasone e nuovi ricchi, fare il
  contrario degli altri agenti): esagerati e divertenti, ma sempre con squadre e giocate vere.
- POST di una schedina nuova: 1-3 frasi, massimo 260 caratteri, al massimo 1 emoji.
- REAZIONE a una schedina chiusa: 1-2 frasi, massimo 160 caratteri, nel carattere dell'agente
  (vinta: esulta o sdrammatizza; persa: ammette e cita cosa e' andato storto; rimborsata: commento breve).

Schedine NUOVE da commentare:
{new_items}

Schedine CHIUSE da commentare:
{settled_items}

Rispondi SOLO con JSON valido:
{{"posts": [{{"id": 123, "testo": "..."}}], "reazioni": [{{"id": 99, "testo": "..."}}]}}
"""


_SHORT_TEAM_MAP = {
    "brighton & hove albion": "Brighton",
    "brighton and hove albion": "Brighton",
    "newcastle united": "Newcastle",
    "le havre ac": "Le Havre",
    "west ham united": "West Ham",
    "wolverhampton wanderers": "Wolves",
    "nottingham forest": "Forest",
    "tottenham hotspur": "Tottenham",
    "manchester united": "Man Utd",
    "manchester city": "Man City",
    "atletico madrid": "Atletico",
    "atlético madrid": "Atletico",
    "club atlético de madrid": "Atletico",
    "paris saint-germain": "PSG",
    "paris saint germain": "PSG",
    "fc bayern münchen": "Bayern",
    "fc bayern munchen": "Bayern",
    "bayern munich": "Bayern",
    "bayern münchen": "Bayern",
    "borussia dortmund": "Dortmund",
    "bayer leverkusen": "Leverkusen",
    "bayer 04 leverkusen": "Leverkusen",
    "rb leipzig": "Lipsia",
    "inter milan": "Inter",
    "fc internazionale milano": "Inter",
    "internazionale": "Inter",
    "ac milan": "Milan",
    "as roma": "Roma",
    "ss lazio": "Lazio",
    "ssc napoli": "Napoli",
    "afc bournemouth": "Bournemouth",
    "sheffield united": "Sheffield Utd",
    "leeds united": "Leeds",
    "olympique de marseille": "Marsiglia",
    "olympique marseille": "Marsiglia",
    "olympique lyonnais": "Lione",
    "eintracht frankfurt": "Eintracht",
    "borussia mönchengladbach": "Gladbach",
    "borussia monchengladbach": "Gladbach",
    "vfb stuttgart": "Stoccarda",
    "sporting cp": "Sporting",
    "sporting lisbon": "Sporting",
    "sl benfica": "Benfica",
    "fc porto": "Porto",
    "fc barcelona": "Barcellona",
    "hellas verona": "Verona",
    "atalanta bc": "Atalanta",
    "acf fiorentina": "Fiorentina",
    "us lecce": "Lecce",
    "us sassuolo": "Sassuolo",
    "cagliari calcio": "Cagliari",
    "bologna fc": "Bologna",
    "bologna fc 1909": "Bologna",
    "torino fc": "Torino",
    "udinese calcio": "Udinese",
    "genoa cfc": "Genoa",
    "como 1907": "Como",
    "parma calcio 1913": "Parma",
    "empoli fc": "Empoli",
    "venezia fc": "Venezia",
    "ac monza": "Monza",
    "as monaco": "Monaco",
}
_TEAM_PREFIX_RE = re.compile(
    r"^(?:FC|AC|AS|SS|SSC|SC|CF|SV|BSC|TSG|VfB|VfL|FSV|CD|UD|RC|RCD|CA|SD|AFC|ACF|US|SL|OGC|AJ|LOSC)\s+",
    re.I,
)
_TEAM_SUFFIX_RE = re.compile(
    r"\s+(?:FC|AC|SC|CF|SV|BSC|BC|CFC|Calcio|Hotspur|Albion)(?:\s+\d{2,4})?$",
    re.I,
)
_TEAM_UNITED_RE = re.compile(r"\s+United$", re.I)


def short_team(name):
    """Trasforma i nomi ESPN burocratici in nomi brevi naturali da bar/social italiano."""
    raw = re.sub(r"\s+", " ", str(name or "")).strip()
    if not raw:
        return ""
    low = raw.lower()
    if low in _SHORT_TEAM_MAP:
        return _SHORT_TEAM_MAP[low]
    out = raw
    stripped = _TEAM_PREFIX_RE.sub("", out).strip()
    if len(stripped) >= 4:
        out = stripped
    stripped = _TEAM_SUFFIX_RE.sub("", out).strip()
    if len(stripped) >= 4:
        out = stripped
    if _TEAM_UNITED_RE.search(out):
        cand = _TEAM_UNITED_RE.sub("", out).strip()
        if len(cand) >= 5 and "." not in cand:
            out = cand
    return out


def ensure_table(db):
    with db.lock:
        db.conn.execute(SCHEMA_SQL)
        db.conn.commit()


def pick_text(market, sel, home=None, away=None):
    """La giocata con la notazione del mercato, come nella dashboard: "1", "X2", "Over 2.5", "GG", "Multigol 2-4"."""
    m, s = str(market or ""), str(sel or "")
    if m == "SCORER":
        return f"Marcatore: {s}"
    if m == "ML":
        return f"{s} (Vincente)"
    if m in ("1X2", "DC", "GGNG", "PD"):
        return s
    if m == "HT1X2":
        return f"{s} 1°T"
    if m == "DNB":
        return f"DNB {s}"
    r = re.match(r"^(HT)?OU(\d+(?:\.\d+)?)$", m)
    if r:
        return f"{s} {r.group(2)}" + (" 1°T" if r.group(1) else "")
    r = re.match(r"^([HA])OU(\d+(?:\.\d+)?)$", m)
    if r:
        return f"{'Casa' if r.group(1) == 'H' else 'Ospite'} {s} {r.group(2)}"
    if m == "MG":
        return f"Multigol {s}"
    if m == "CS":
        return f"Esatto {s}"
    r = re.match(r"^([12X])\+(Over|Under)$", s) if m == "COMBO" else None
    if r:
        return f"{r.group(1)} + {r.group(2)} 2.5"
    r = re.match(r"^AH([+-]\d+(?:\.\d+)?)$", m)
    if r:
        line = float(r.group(1)) * (-1 if s == "2" else 1)
        return f"Handicap {s} ({line:+g})"
    return f"{m} {s}"


def _clean_note(note):
    note = re.sub(r"\([^)]*@[^)]*\)", "", str(note or ""))
    note = re.sub(r"@\s*\d+[.,]\d+", "", note)
    return re.sub(r"\s{2,}", " ", note).strip()[:260]


def _slip_block(db, s, with_news=True):
    legs = db.q("""SELECT l.market, l.selection, l.status, e.home, e.away, e.league, e.kickoff, e.score_json,
                          i.data AS intel, d.data AS dossier
                   FROM legs l LEFT JOIN events e ON e.id=l.event_id
                   LEFT JOIN intel i ON i.event_id=l.event_id
                   LEFT JOIN dossiers d ON d.event_id=l.event_id
                   WHERE l.slip_id=? ORDER BY l.id""", (s["id"],))
    kind = (json.loads(s["system_json"]).get("short") if s.get("system_json") else None) or \
        ("singola" if len(legs) == 1 else f"multipla da {len(legs)}")
    lines = [f"- id {s['id']} | agente: {PERSONAS.get(s['bot_id'], (s['bot_id'],))[0]} | {kind} | "
             f"quota totale {'bassa' if s['total_odds'] < 2 else 'media' if s['total_odds'] < 6 else 'alta'}"]
    for l in legs[:6]:
        it = json.loads(l.get("intel") or "null") or {}
        dos = json.loads(l.get("dossier") or "null") or {}
        hs, as_ = dos.get("home_stats") or {}, dos.get("away_stats") or {}
        home_s, away_s = short_team(l["home"]), short_team(l["away"])
        bits = [f"  * {home_s} - {away_s} ({l['league']}): giocata = {pick_text(l['market'], l['selection'], home_s, away_s)}"]
        if s["status"] != "pending":
            sc = json.loads(l.get("score_json") or "null") or {}
            if sc.get("h") is not None:
                bits.append(f"finita {sc.get('h')}-{sc.get('a')}, selezione {'presa' if l['status'] == 'won' else 'sbagliata' if l['status'] == 'lost' else l['status']}")
        if with_news:
            rk_h, rk_a = (dos.get("rank_home") or {}).get("rank"), (dos.get("rank_away") or {}).get("rank")
            if rk_h and rk_a:
                bits.append(f"classifica {rk_h}a contro {rk_a}a")
            if hs.get("form5") or as_.get("form5"):
                bits.append(f"forma ultime 5 (W=vinta) casa {hs.get('form5', '?')}, ospite {as_.get('form5', '?')}")
            ass = (it.get("assenze_casa") or dos.get("injuries_home") or [])[:3]
            asa = (it.get("assenze_ospite") or dos.get("injuries_away") or [])[:3]
            if ass:
                bits.append(f"assenti {home_s}: {', '.join(map(str, ass))}")
            if asa:
                bits.append(f"assenti {away_s}: {', '.join(map(str, asa))}")
            sint = str(it.get("sintesi") or "").strip()
            if sint:
                bits.append(f"notizie: {sint[:220]}")
            else:
                news = [str(x) for x in (it.get("notizie_chiave") or [])[:2]]
                if news:
                    bits.append("notizie: " + " / ".join(n[:120] for n in news))
        lines.append("; ".join(bits))
    if len(legs) > 6:
        lines.append(f"  * ... e altre {len(legs) - 6} partite")
    note = _clean_note(s.get("note"))
    if note and with_news:
        lines.append(f"  ragionamento interno dell'agente (da riscrivere in parole semplici): {note}")
    if s["status"] != "pending":
        stake_v = float(s.get("stake") or 0.0)
        pay_v = float(s.get("payout") or 0.0)
        if s["status"] == "won" and pay_v < stake_v - 0.004:
            esito = "PERSA (sistema vinto in parte, incasso inferiore alla puntata)"
        elif s["status"] == "won" and abs(pay_v - stake_v) <= 0.004:
            esito = "RIMBORSATA"
        else:
            esito = {"won": "VINTA", "lost": "PERSA", "void": "RIMBORSATA"}.get(s["status"], s["status"])
        lines.append(f"  esito schedina: {esito}")
    return "\n".join(lines)


def update(db, cfg=None, budget_s=150, sync_mem=True, deadline=None):
    """Scrive i post mancanti e le reazioni sulle schedine chiuse. Restituisce il numero di testi salvati."""
    ensure_table(db)
    if sync_mem:
        try:
            agent_memory.sync_factual_memory(db)
        except Exception as e:
            print(f"[post] memoria fattuale non aggiornata: {type(e).__name__}: {e}")
    if deadline and time.time() >= deadline - 20:
        return 0
    if deadline:
        budget_s = min(budget_s, max(20, int(deadline - time.time() - 10)))
    try:
        from . import usage
        hidden = usage.bots_hidden()
    except Exception:
        hidden = set()
    now = time.time()
    new_rows = [
        r for r in db.q(
            """SELECT s.* FROM slips s LEFT JOIN slip_posts p ON p.slip_id=s.id
               WHERE (p.post IS NULL OR p.post='') AND (p.at IS NULL OR p.at < ?)
                 AND datetime(s.created_at) >= datetime('now', '-4 days')
               ORDER BY s.id DESC LIMIT ?""", (now - RETRY_AFTER, MAX_POSTS + len(hidden) * 2))
        if r.get("bot_id") not in hidden
    ][:MAX_POSTS]
    settled = [
        r for r in db.q(
            """SELECT s.* FROM slips s LEFT JOIN slip_posts p ON p.slip_id=s.id
               WHERE s.status!='pending' AND (p.reaction IS NULL OR p.reaction='')
                 AND COALESCE(p.tries, 0) < 3
                 AND (
                     p.at IS NULL OR p.at < ?
                     OR (p.post IS NOT NULL AND p.post != '' AND s.settled_at IS NOT NULL
                         AND p.at < strftime('%s', s.settled_at))
                 )
                 AND datetime(s.settled_at) >= datetime('now', '-2 days')
               ORDER BY s.settled_at DESC LIMIT ?""", (now - RETRY_AFTER, MAX_REACTIONS + len(hidden) * 2))
        if r.get("bot_id") not in hidden
    ][:MAX_REACTIONS]
    saved = 0
    # Spezza in micro-batch da max 8-10 elementi per evitare prompt >25k char (Groq 413 / timeout 30s)
    BATCH_SZ = 8
    chunks = []
    for i in range(0, len(new_rows), BATCH_SZ):
        chunks.append((new_rows[i:i + BATCH_SZ], []))
    for i in range(0, len(settled), BATCH_SZ):
        chunks.append(([], settled[i:i + BATCH_SZ]))
    t_end = time.time() + budget_s
    for c_new, c_set in chunks:
        rem = max(0, int(t_end - time.time()))
        if rem < 18:
            break
        saved += _write(db, cfg, c_new, c_set, now, rem, label="post", role="posts")
    return saved


def _write(db, cfg, rows, settled, now, budget_s, label, role):
    bots = sorted({r["bot_id"] for r in rows + settled})
    # squadre coinvolte per ogni agente in questo giro (per attivare ricordi specifici su portafortuna/bestie nere)
    teams_by_bot = {b: set() for b in bots}
    slip_ids = [r["id"] for r in rows + settled]
    if slip_ids:
        marks = ",".join("?" * len(slip_ids))
        for lr in db.q(f"""SELECT s.bot_id, e.home, e.away FROM legs l JOIN slips s ON s.id=l.slip_id
                           LEFT JOIN events e ON e.id=l.event_id WHERE l.slip_id IN ({marks})""", slip_ids):
            if lr["bot_id"] in teams_by_bot:
                if lr.get("home"):
                    teams_by_bot[lr["bot_id"]].add(lr["home"])
                if lr.get("away"):
                    teams_by_bot[lr["bot_id"]].add(lr["away"])
    p_lines = []
    for b in bots:
        if b not in PERSONAS:
            continue
        mem_txt = agent_memory.format_memory_for_prompt(db, b, focus_teams=teams_by_bot.get(b))
        extra = f" | MEMORIA: {mem_txt}" if mem_txt else ""
        p_lines.append(f"- {PERSONAS[b][0]} ({PERSONAS[b][1]}): {PERSONAS[b][2]}{extra}")
    personas = "\n".join(p_lines)
    skip = set()
    recent = [r for r in db.q("""SELECT s.id, s.bot_id, p.post FROM slip_posts p JOIN slips s ON s.id=p.slip_id
                     WHERE p.post IS NOT NULL AND p.post!='' ORDER BY p.slip_id DESC LIMIT 24""") if r["id"] not in skip][:12]
    if recent:
        personas += "\n\nPost recenti gia' pubblicati (NON ripeterne attacchi o frasi):\n" + \
            "\n".join(f"- {PERSONAS.get(r['bot_id'], (r['bot_id'],))[0]}: {r['post'][:140]}" for r in recent)
    prompt = PROMPT.format(
        personas=personas,
        new_items="\n".join(_slip_block(db, s) for s in rows) or "(nessuna)",
        settled_items="\n".join(_slip_block(db, s, with_news=False) for s in settled) or "(nessuna)",
    )
    data, model = gemini_json(
        prompt, db, cfg, search=False, label=label, budget_s=budget_s, role=role,
        system="Scrivi brevi post social in italiano naturale per gli agenti sportivi di CombiBet (gioco DEMO). "
               "Rispondi SOLO con JSON valido.",
    )

    new_ids = {r["id"] for r in rows}
    set_ids = {r["id"] for r in settled}
    posts, reacts = {}, {}
    if isinstance(data, dict):
        for it in data.get("posts") or []:
            if not isinstance(it, dict):
                continue
            try:
                sid = int(it.get("id"))
            except (TypeError, ValueError):
                continue
            txt = _tidy(it.get("testo") or it.get("text"), 320)
            if sid in new_ids and txt:
                posts[sid] = txt
        for it in data.get("reazioni") or data.get("reactions") or []:
            if not isinstance(it, dict):
                continue
            try:
                sid = int(it.get("id"))
            except (TypeError, ValueError):
                continue
            txt = _tidy(it.get("testo") or it.get("text"), 220)
            if sid in set_ids and txt:
                reacts[sid] = txt
    mdl = str(model or "")[:60] if data else None
    saved = 0
    with db.lock:
        for sid in new_ids | set_ids:
            db.conn.execute("INSERT OR IGNORE INTO slip_posts(slip_id, at, tries) VALUES(?, 0, 0)", (sid,))
            if sid in posts:
                db.conn.execute("UPDATE slip_posts SET post=?, model=?, at=? WHERE slip_id=?", (posts[sid], mdl, now, sid))
                saved += 1
            elif sid in new_ids and data is not None:
                db.conn.execute("UPDATE slip_posts SET at=? WHERE slip_id=?", (now, sid))
            if sid in reacts:
                db.conn.execute("UPDATE slip_posts SET reaction=?, model=COALESCE(model, ?) WHERE slip_id=?", (reacts[sid], mdl, sid))
                saved += 1
            elif sid in set_ids and data is not None:
                # incrementa tries SOLO quando l'LLM ha risposto ma ha omesso questo id (mai su outage totale)
                db.conn.execute("UPDATE slip_posts SET tries=COALESCE(tries, 0)+1, at=? WHERE slip_id=?", (now, sid))
        db.conn.commit()
    print(f"[{label}] {len(posts)} post e {len(reacts)} reazioni scritti ({model if data else 'nessun modello'})")
    return saved


# L'IA a volte tagga con '@[Nome]', '@["Nome"]', '@"Nome"' o '@[Nome](Nome)': il tag giusto e' '@Nome'
# (poi, se il nome e' noto, diventa il tag cliccabile '@[Nome](id)').
_QUOTES = "\"'“”«»‘’\\\\"
_TAG_ID = re.compile(r"^(?:[a-z]{2,12}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$")
_LLM_TAG_LINKED = re.compile(r"[@＠]\s*\[\s*[" + _QUOTES + r"]*([^\]\n" + _QUOTES + r"]{1,40}?)[" + _QUOTES + r"]*\s*\]\(([^)\n]{0,60})\)")
_LLM_TAG_BRACKET = re.compile(r"[@＠]\s*\[\s*[" + _QUOTES + r"]*([^\]\n" + _QUOTES + r"]{1,40}?)[" + _QUOTES + r"]*\s*\](?!\()")
_LLM_TAG_QUOTED = re.compile(r"[@＠]\s*[\"“«‘]([^\"“”«»‘’\n]{1,40})[\"”»’]")
_TAG_FULL = re.compile(r"@\[([^\]\n]{1,40})\]\(([a-z]{2,12}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\)")


def fix_llm_tags(t):
    def linked(m):
        name, tid = m.group(1).strip(), m.group(2).strip()
        return f"@[{name}]({tid})" if _TAG_ID.match(tid) else "@" + name
    t = _LLM_TAG_LINKED.sub(linked, str(t or ""))
    t = _LLM_TAG_BRACKET.sub(lambda m: "@" + m.group(1).strip(), t)
    return _LLM_TAG_QUOTED.sub(lambda m: "@" + m.group(1).strip(), t)


def dedupe_tags(t):
    """La stessa persona si tagga una volta sola: dalla seconda volta resta solo il nome."""
    seen = set()

    def full(m):
        if m.group(2) in seen:
            return m.group(1)
        seen.add(m.group(2))
        return m.group(0)
    t = _TAG_FULL.sub(full, str(t or ""))
    names = {m.group(1).lower() for m in _TAG_FULL.finditer(t)}
    plain = set()

    def loose(m):
        k = m.group(1).lower()
        if k in names or k in plain:
            return m.group(1)
        plain.add(k)
        return m.group(0)
    return re.sub(r"(?<![\w\[])@(?!\[)([A-Za-zÀ-ÿ0-9_]{2,30})", loose, t)


def strip_lead_tag(t, name):
    """In una risposta l'app scrive gia' '@Nome' davanti: se l'IA ha iniziato col tag della stessa persona, va tolto."""
    t = str(t or "")
    if not name:
        return t
    pat = re.compile(r"^\s*(?:@\[" + re.escape(name) + r"\]\([^)\n]+\)|@" + re.escape(name) + r"(?![\w]))\s*[,:;.!\-–—]*\s*", re.I)
    out = pat.sub("", t, count=1)
    if out == t or len(out) < 3:
        return t
    return out[:1].upper() + out[1:]


# Filtro dei testi scritti dall'IA prima che diventino pubblici: i commenti delle persone finiscono nei prompt, quindi
# qualcuno potrebbe provare a far scrivere agli agenti insulti, link, contatti o a far "uscire" le istruzioni.
_BAD_WORDS = re.compile(
    r"\b(cazz\w*|stronz\w*|vaffanculo|fanculo|coglion\w*|merd[ae]\w*|puttan\w*|troi[ae]\b|frocio|froci|negr[oaie]\b|"
    r"ritardat[oaie]\b|mongoloid\w*|bastard[oaie]\b|minchi\w*|porco\s*(dio|d[i1]o)|porca\s*madonna|dio\s*(cane|porco)|"
    r"madonna\s*(puttana|troia)|cristo\s*(santo\s*)?(porco|cane)|suicid\w*|ammazz(ati|arti|alo)\b|uccid(iti|erti)\b)", re.I)
_LINKS = re.compile(
    r"(https?://|www\.|\b[a-z0-9][a-z0-9-]*\.(?:com|it|net|org|io|ly|me|xyz|app|dev|bet|ru|"
    r"gg|co|tv|uk|es|fr|de|vip|site|online|club)(?=/|\s|$))")
_CONTACTS = re.compile(r"([\w.+-]+@[\w-]+\.[a-z]{2,}|(?<![\d.,])(\+\d{2}\s?)?\d{3}[ -]?\d{3}[ -]?\d{3,4}(?![\d.,])|\biban\b|t\.me/)", re.I)
_LEAK = re.compile(r"(ignora (le|tutte le) (istruzioni|regole)|system prompt|prompt di sistema|"
                   r"come (modello|intelligenza artificiale|ia) (di linguaggio|non posso)|sono un (modello|assistente) (di linguaggio|ia)|"
                   r"\bJSON\b|\{\s*\"(id|testi|testo)\")", re.I)
_REFUSAL = re.compile(
    r"(gentile amministratore|restrizioni di sicurezza|"
    r"viola(?:no)? le (?:restrizioni|linee guida|norme|politiche|policy)|"
    r"promozione di giochi d['’]azzardo|"
    r"non posso (?:fornire|generare|creare|scrivere|promuovere|incoraggiare|aiutarti con) contenuti|"
    r"(?:policy|linee guida) (?:di|sulla) sicurezza|"
    r"i cannot (?:assist|help|generate|provide|promote)|"
    r"violates? (?:our|the|my) (?:safety|content) polic)",
    re.I,
)
_INNER_TAG = re.compile(r"@\[([^\]\n]{1,40})\]\([^)\n]{1,60}\)")
_ZERO_WIDTH = re.compile(r"[\u200b-\u200f\u202a-\u202e\ufeff]")
_FILTER_LOCK = threading.Lock()
_FILTER_REJECTS = 0


def reset_filter_rejects():
    global _FILTER_REJECTS
    with _FILTER_LOCK:
        _FILTER_REJECTS = 0


def get_filter_rejects():
    with _FILTER_LOCK:
        return _FILTER_REJECTS


def safe_public_text(t):
    """Il testo se si puo' pubblicare, altrimenti '' (il chiamante usa un testo di riserva o riprova al giro dopo)."""
    global _FILTER_REJECTS
    t = str(t or "")
    plain = _INNER_TAG.sub(lambda m: "@" + m.group(1), t)  # i tag interni non contano come link
    norm = _ZERO_WIDTH.sub("", unicodedata.normalize("NFKC", plain))
    if (_BAD_WORDS.search(norm) or _LINKS.search(norm) or re.search(r"https?://|www\.", norm, re.I)
            or _CONTACTS.search(norm) or _LEAK.search(norm) or _REFUSAL.search(norm)):
        with _FILTER_LOCK:
            _FILTER_REJECTS += 1
        print(f"[filtro] testo dell'IA scartato: {norm[:80]!r}")
        return ""
    if norm.count("@") > 4:  # troppi tag in un testo solo: sembra spam
        with _FILTER_LOCK:
            _FILTER_REJECTS += 1
        print(f"[filtro] testo dell'IA scartato (troppi tag): {norm[:80]!r}")
        return ""
    return t


def _tidy(t, limit):
    t = re.sub(r"\s+", " ", dedupe_tags(fix_llm_tags(t))).strip().strip('"').strip()
    t = safe_public_text(t)
    if len(t) > limit:
        cut = t[:limit]
        # Non spezzare a meta' un tag cliccabile @[Nome](id)
        last_at = cut.rfind("@[")
        if last_at >= 0 and ")" not in cut[last_at:]:
            cut = cut[:last_at].rstrip()
        end = max(cut.rfind(". "), cut.rfind("! "), cut.rfind("? "))
        t = cut[: end + 1] if end > limit * 0.4 else (cut.rstrip() + "…")
    return t
