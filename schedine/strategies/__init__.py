"""I 30 portafogli: trenta personaggi, trenta strategie, ognuna con il suo saldo virtuale
(6 seri, 4 stravaganti, 10 personaggi presi dalla vita vera, 5 che leggono il Decision Model ognuno a modo suo,
Bruno che gioca solo singole, Vera che compone la schedina ottimale col modello che sbaglia meno e 3 nuovi
specialisti multi-sport: Kobe sul Basket, Martina sul Tennis e Fabio il Tuttofare su Calcio+Basket+Tennis).
Orizzonte di 72 ore, Dossier Partita completo, Gatekeeper Gemini Decision 2 e `dossier_guardrail` condivisi.

Per ogni esito il programma conosce:
  odds   = la quota migliore disponibile e chi la offre (book)
  books  = tutte le quote dei bookmaker per quell'esito
  prob   = probabilita' "di mercato": media dei bookmaker senza margine (power method)
  sharp  = probabilita' secondo i bookmaker piu' precisi (Pinnacle, exchange), se disponibili
  real   = True se la quota e' di un bookmaker vero, False se e' una stima del modello

Il codice e' diviso per famiglie di portafogli:
  base.py              candidati, quote, puntate, modello delle probabilita' e la classe Bot
  seri.py              Marco, Giulia, Luca, Sofia, Andrea
  decision.py          il Decision Model (Gemini Decision 2) e Davide
  stravaganti.py       El Loco, Nonna Pina, Il Conte, Bastian Contrario
  personaggi.py        dieci personaggi presi dalla vita vera
  squadra_decision.py  cinque modi diversi di leggere il Decision Model
  ottimali.py          Bruno (solo singole) e Vera (schedina ottimale, torneo dei modelli)
  multisport_bots.py   Kobe (Basket), Martina (Tennis), Fabio (Tuttofare Calcio+Basket+Tennis)
"""
from . import stravaganti
from .base import Bot, Candidate, build_candidates
from .decision import Davide
from .multisport_bots import Fabio, Kobe, Martina
from .ottimali import Bruno, Vera
from .personaggi import Aurora, Chiara, Elena, Ettore, Franco, Gennaro, Matteo, Rocco, Sandro, Tommaso
from .seri import Andrea, Giulia, Luca, Marco, Sofia
from .squadra_decision import Gianna, Irene, Lorenza, Nicola, Ugo
from .stravaganti import BastianContrario, ElLoco, IlConte, NonnaPina

__all__ = ["ALL_BOTS", "Bot", "Candidate", "build_candidates"]

# BastianContrario e Matteo in fondo: nello stesso tick leggono le giocate degli altri 28 agenti
ALL_BOTS = [Marco(), Giulia(), Luca(), Sofia(), Andrea(), Davide(), ElLoco(), NonnaPina(), IlConte(),
            Gennaro(), Chiara(), Ettore(), Tommaso(), Elena(), Rocco(), Aurora(), Franco(), Sandro(),
            Ugo(), Lorenza(), Nicola(), Gianna(), Irene(), Bruno(), Vera(), Kobe(), Martina(), Fabio(),
            BastianContrario(), Matteo()]

# Bastian Contrario legge i nomi di tutti i portafogli
stravaganti.ALL_BOTS = ALL_BOTS
