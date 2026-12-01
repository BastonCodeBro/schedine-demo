"""Mondo calcistico simulato: 34 campionati di tutto il mondo, 5 bookmaker virtuali.

Ogni squadra ha una forza nascosta (attacco/difesa) che cambia lentamente.
I bookmaker la stimano con un errore e applicano un margine: chi confronta le
quote di piu' bookmaker puo' trovare quote di valore, come nella realta'.
Le squadre e i bookmaker sono inventati.
"""
import math
import random
from datetime import datetime, timedelta, timezone

from ..markets import market_probabilities

LEAGUES = [
    ("Italia", "Serie A (sim)", "it", "Torino Milano Genova Napoli Roma Firenze Bologna Venezia Bari Palermo"),
    ("Italia", "Serie B (sim)", "it", "Verona Parma Lecce Cagliari Udine Bergamo Brescia Modena Perugia Pisa"),
    ("Inghilterra", "Premier (sim)", "en", "London Manchester Liverpool Leeds Birmingham Newcastle Bristol Sheffield Nottingham Leicester"),
    ("Inghilterra", "Championship (sim)", "en", "Southampton Brighton Norwich Derby Hull Reading Coventry Plymouth Ipswich Sunderland"),
    ("Spagna", "Primera (sim)", "es", "Madrid Barcelona Sevilla Valencia Bilbao Malaga Zaragoza Vigo Gijon Cadiz"),
    ("Germania", "Bundesliga (sim)", "de", "Berlin Hamburg Munchen Koln Frankfurt Stuttgart Dortmund Bremen Leipzig Hannover"),
    ("Francia", "Ligue 1 (sim)", "fr", "Paris Lyon Marseille Lille Nice Nantes Bordeaux Rennes Lens Toulouse"),
    ("Olanda", "Eredivisie (sim)", "xx", "Amsterdam Rotterdam Eindhoven Utrecht Groningen Enschede Arnhem Alkmaar Breda Zwolle"),
    ("Portogallo", "Primeira (sim)", "pt", "Lisboa Porto Braga Coimbra Faro Setubal Guimaraes Aveiro Funchal Leiria"),
    ("Belgio", "Pro League (sim)", "xx", "Bruxelles Antwerpen Gent Brugge Liege Charleroi Genk Mechelen Leuven Oostende"),
    ("Turchia", "Super Lig (sim)", "xx", "Istanbul Ankara Izmir Bursa Trabzon Konya Antalya Kayseri Adana Samsun"),
    ("Scozia", "Premiership (sim)", "en", "Glasgow Edinburgh Aberdeen Dundee Inverness Perth Kilmarnock Motherwell Paisley Stirling"),
    ("Svizzera", "Super League (sim)", "de", "Zurich Basel Bern Geneve Lugano Luzern St.Gallen Sion Thun Winterthur"),
    ("Austria", "Bundesliga AT (sim)", "de", "Wien Salzburg Graz Linz Innsbruck Klagenfurt Altach Wolfsberg Hartberg Ried"),
    ("Grecia", "Super League GR (sim)", "xx", "Athens Thessaloniki Piraeus Heraklion Patras Volos Larissa Ioannina Tripoli Xanthi"),
    ("Norvegia", "Eliteserien (sim)", "xx", "Oslo Bergen Trondheim Stavanger Bodo Tromso Molde Drammen Kristiansand Sarpsborg"),
    ("Svezia", "Allsvenskan (sim)", "xx", "Stockholm Goteborg Malmo Uppsala Norrkoping Helsingborg Kalmar Boras Varberg Sundsvall"),
    ("Danimarca", "Superliga (sim)", "xx", "Kobenhavn Aarhus Odense Aalborg Brondby Randers Silkeborg Viborg Horsens Vejle"),
    ("Polonia", "Ekstraklasa (sim)", "xx", "Warszawa Krakow Poznan Gdansk Wroclaw Lodz Szczecin Lublin Bialystok Katowice"),
    ("Rep. Ceca", "Liga CZ (sim)", "xx", "Praha Brno Ostrava Plzen Olomouc Liberec Zlin Jablonec Teplice Pardubice"),
    ("Brasile", "Brasileirao (sim)", "pt", "SaoPaulo Rio Belo Porto.Alegre Salvador Recife Curitiba Fortaleza Goiania Floripa"),
    ("Argentina", "Liga AR (sim)", "es", "BuenosAires Rosario Cordoba LaPlata Mendoza Tucuman SantaFe MarDelPlata Salta Avellaneda"),
    ("Cile", "Primera CL (sim)", "es", "Santiago Valparaiso Concepcion Antofagasta LaSerena Temuco Rancagua Talca Iquique PuertoMontt"),
    ("Colombia", "Liga CO (sim)", "es", "Bogota Medellin Cali Barranquilla Cartagena Bucaramanga Pereira Manizales Ibague Pasto"),
    ("USA", "Major League (sim)", "en", "NewYork LosAngeles Chicago Seattle Atlanta Miami Houston Portland Denver Boston"),
    ("Messico", "Liga MX (sim)", "es", "Mexico Guadalajara Monterrey Puebla Toluca Leon Tijuana Queretaro Pachuca Torreon"),
    ("Giappone", "J-League (sim)", "xx", "Tokyo Osaka Yokohama Nagoya Kobe Sapporo Fukuoka Hiroshima Kawasaki Sendai"),
    ("Corea del Sud", "K-League (sim)", "xx", "Seoul Busan Incheon Daegu Daejeon Gwangju Ulsan Suwon Jeonju Pohang"),
    ("Cina", "Super League CN (sim)", "xx", "Beijing Shanghai Guangzhou Shenzhen Chengdu Wuhan Tianjin Dalian Qingdao Chongqing"),
    ("Australia", "A-League (sim)", "en", "Sydney Melbourne Brisbane Perth Adelaide Newcastle.AU Wellington GoldCoast Canberra Geelong"),
    ("Arabia Saudita", "Pro League SA (sim)", "xx", "Riyadh Jeddah Dammam Abha Taif Buraidah Khobar Tabuk Hail Najran"),
    ("Egitto", "Premier EG (sim)", "xx", "Cairo Alexandria Giza PortSaid Ismailia Suez Mansoura Aswan Luxor Tanta"),
    ("Sudafrica", "Premiership ZA (sim)", "en", "Johannesburg CapeTown Durban Pretoria Gqeberha Bloemfontein Polokwane Rustenburg Nelspruit Kimberley"),
    ("Marocco", "Botola (sim)", "xx", "Casablanca Rabat Marrakech Fes Tanger Agadir Oujda Meknes Tetouan Safi"),
]

STYLES = {
    "it": ["{c} Calcio", "Sporting {c}", "Virtus {c}", "Atletico {c}", "Pro {c}", "Unione {c}", "Olimpia {c}", "Dinamo {c}"],
    "en": ["{c} Rovers", "{c} Athletic", "{c} Town", "{c} Wanderers", "{c} Albion", "{c} Rangers", "{c} Borough", "{c} Harriers"],
    "es": ["Deportivo {c}", "Atletico {c}", "CD {c}", "Racing {c}", "Union {c}", "Sporting {c}", "Club {c}", "Real Club {c}"],
    "de": ["FC {c}", "SV {c}", "Viktoria {c}", "Dynamo {c}", "SC {c}", "Fortuna {c}", "Rot-Weiss {c}", "VfR {c}"],
    "fr": ["Olympique {c}", "AS {c}", "Stade {c}", "FC {c}", "Racing {c}", "US {c}", "SC {c}", "Etoile {c}"],
    "pt": ["Sporting {c}", "{c} FC", "Uniao {c}", "Atletico {c}", "Esporte {c}", "Clube {c}", "Desportivo {c}", "Academica {c}"],
    "xx": ["FC {c}", "{c} SC", "Sporting {c}", "Dynamo {c}", "{c} United", "Athletic {c}", "Olympic {c}", "{c} City"],
}

# nome, margine, imprecisione propria della stima.
# Come nella realta' i bookmaker si copiano: l'errore comune (MARKET_ERR) pesa piu'
# delle differenze tra loro, quindi le quote di valore esistono ma sono rare e piccole.
BOOKMAKERS = [
    ("DemoBet", 0.050, 0.015),
    ("SimBook", 0.065, 0.020),
    ("PaperPlay", 0.080, 0.025),
    ("VirtuaQuote", 0.045, 0.012),
    ("FakeOdds", 0.060, 0.022),
]
MARKET_ERR = 0.09

KICKOFFS = ["12:30", "15:00", "18:00", "20:45"]


def _poisson(rng, lam):
    L, k, p = math.exp(-lam), 0, 1.0
    while True:
        p *= rng.random()
        if p <= L:
            return k
        k += 1


def _round_robin(n):
    """Calendario all'italiana andata e ritorno (metodo del cerchio)."""
    teams = list(range(n))
    rounds = []
    for _ in range(n - 1):
        rounds.append([(teams[i], teams[n - 1 - i]) for i in range(n // 2)])
        teams = [teams[0]] + [teams[-1]] + teams[1:-1]
    return rounds + [[(b, a) for a, b in r] for r in rounds]


class SimProvider:
    name = "sim"
    label = "Simulazione"

    def __init__(self, db, seed=None):
        self.db = db
        self.state = db.get_meta("sim_state")
        if self.state is None:
            self.state = self._new_world(seed if seed is not None else random.randrange(10**9))
            db.set_meta("sim_state", self.state)
        self.rng = random.Random(self.state["seed"] + self.state["tick"])

    # --- mondo -------------------------------------------------------------
    def _new_world(self, seed):
        rng = random.Random(seed)
        leagues = []
        for country, name, style, cities in LEAGUES:
            cities = [c.replace(".", " ") for c in cities.split()]
            patterns = STYLES[style][:]
            rng.shuffle(patterns)
            teams = []
            for i, c in enumerate(cities):
                teams.append({
                    "name": patterns[i % len(patterns)].format(c=c),
                    "att": rng.gauss(0, 0.22), "def": rng.gauss(0, 0.22),
                })
            leagues.append({
                "country": country, "name": name, "teams": teams,
                "base": math.log(1.30) + rng.gauss(0, 0.08),
                "home": rng.uniform(0.12, 0.30),
                "schedule": self._schedule(rng, len(teams)),
            })
        return {"seed": seed, "tick": 0, "season": 1, "matchday": 0,
                "date": datetime.now(timezone.utc).strftime("%Y-%m-%d"), "leagues": leagues}

    def _schedule(self, rng, n):
        order = list(range(n))
        rng.shuffle(order)
        return [[[order[a], order[b]] for a, b in rnd] for rnd in _round_robin(n)]

    def now(self):
        return datetime.strptime(self.state["date"], "%Y-%m-%d").replace(tzinfo=timezone.utc)

    def clock_label(self):
        s = self.state
        total = len(s["leagues"][0]["schedule"])
        return f"Stagione {s['season']} - giornata {min(s['matchday'] + 1, total)}/{total} - {s['date']}"

    def _lambdas(self, lg, h, a):
        th, ta = lg["teams"][h], lg["teams"][a]
        lh = math.exp(lg["base"] + lg["home"] + th["att"] - ta["def"])
        la = math.exp(lg["base"] + ta["att"] - th["def"])
        return lh, la

    def _odds(self, lh, la):
        rng = self.rng
        ch, ca = rng.gauss(0, MARKET_ERR), rng.gauss(0, MARKET_ERR)  # errore comune
        odds = {}
        for book, margin, sigma in BOOKMAKERS:
            bh = lh * math.exp(ch + rng.gauss(0, sigma))
            ba = la * math.exp(ca + rng.gauss(0, sigma))
            probs = market_probabilities(bh, ba)
            for mkt, sels in probs.items():
                for sel, p in sels.items():
                    if p < 0.004:
                        continue
                    price = 1 / (p * (1 + margin))
                    if price < 1.01:
                        price = 1.01
                    odds.setdefault(mkt, {}).setdefault(sel, {})[book] = round(min(price, 250.0), 2)
        return odds

    # --- ciclo -------------------------------------------------------------
    def prepare(self):
        """Pubblica le partite della prossima giornata con le quote. Restituisce True."""
        s = self.state
        if self.db.one("SELECT 1 FROM events WHERE status='open' AND provider='sim'"):
            return True  # giornata gia' pubblicata (es. riavvio)
        md = s["matchday"]
        for li, lg in enumerate(s["leagues"]):
            for gi, (h, a) in enumerate(lg["schedule"][md]):
                lh, la = self._lambdas(lg, h, a)
                self.db.upsert_event({
                    "id": f"sim-{s['season']}-{li}-{md}-{gi}",
                    "provider": "sim", "league_key": str(li),
                    "league": lg["name"], "country": lg["country"],
                    "home": lg["teams"][h]["name"], "away": lg["teams"][a]["name"],
                    "kickoff": f"{s['date']}T{self.rng.choice(KICKOFFS)}:00",
                    "odds": self._odds(lh, la),
                    "extra": {"lh": lh, "la": la},
                }, commit=False)
        self.db.commit()
        return True

    def bettable(self, events):
        return events

    def resolve(self):
        """Gioca le partite aperte e passa alla giornata successiva."""
        rng = self.rng
        for ev in self.db.open_events():
            if ev["provider"] != "sim":
                continue
            lh, la = ev["extra"].get("lh", 1.3), ev["extra"].get("la", 1.1)
            hth, hta = _poisson(rng, lh * 0.45), _poisson(rng, la * 0.45)
            h = hth + _poisson(rng, lh * 0.55)
            a = hta + _poisson(rng, la * 0.55)
            self.db.finish_event(ev["id"], {"h": h, "a": a, "hth": hth, "hta": hta}, commit=False)
        self.db.commit()
        self._advance()

    def _advance(self):
        s = self.state
        rng = self.rng
        for lg in s["leagues"]:
            for t in lg["teams"]:  # forma: la forza cambia lentamente
                t["att"] += rng.gauss(0, 0.015)
                t["def"] += rng.gauss(0, 0.015)
        s["matchday"] += 1
        s["tick"] += 1
        s["date"] = (self.now() + timedelta(days=1)).strftime("%Y-%m-%d")
        if s["matchday"] >= len(s["leagues"][0]["schedule"]):
            s["season"] += 1
            s["matchday"] = 0
            for lg in s["leagues"]:
                for t in lg["teams"]:  # mercato estivo
                    t["att"] = t["att"] * 0.7 + rng.gauss(0, 0.12)
                    t["def"] = t["def"] * 0.7 + rng.gauss(0, 0.12)
                lg["schedule"] = self._schedule(rng, len(lg["teams"]))
        self.db.set_meta("sim_state", s)

    def status(self):
        return {"leagues": len(self.state["leagues"]),
                "bookmakers": [b[0] for b in BOOKMAKERS]}
