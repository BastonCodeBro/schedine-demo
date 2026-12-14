// Dichiarazioni condivise per i moduli frontend in schedine/static/js/*.js
// (Estensione .d.ts: esclusa automaticamente da webassets.py)

interface BotSummary {
  id: string;
  name: string;
  nick?: string;
  description?: string;
  bankroll: number;
  start_bankroll: number;
  equity: number;
  profit: number;
  roi: number;
  win_rate?: number;
  n: number;
  won: number;
  lost: number;
  pending: number;
  at_risk: number;
  best: number;
  clv?: number | null;
  clv_n?: number;
}

interface SlipLeg {
  id?: number;
  event_id: string;
  espn_id?: string;
  home: string;
  away: string;
  home_logo?: string;
  away_logo?: string;
  league: string;
  country?: string;
  kickoff: string;
  market: string;
  market_label?: string;
  selection: string;
  odds: number;
  bookmaker?: string;
  estimated?: boolean;
  status: "pending" | "won" | "lost" | "void";
  score?: { h: number; a: number; hth?: number; hta?: number } | null;
}

interface SlipItem {
  id: number;
  bot_id: string;
  bot_name: string;
  created_at: string;
  settled_at?: string | null;
  stake: number;
  total_odds: number;
  status: "pending" | "won" | "lost" | "void";
  payout: number;
  note?: string;
  reaction?: string;
  system?: { short?: string; ks?: number[]; banks?: number[] } | null;
  legs: SlipLeg[];
}

interface CalibrationPayload {
  updated_at: string;
  tournament: {
    samples?: number;
    best?: string;
    logloss_best?: number;
    logloss_market?: number;
    ranking?: Array<{ name: string; logloss: number }>;
  };
  decision_cal: {
    samples: number;
    evaluated_total: number;
    brier_decision?: number | null;
    brier_calibrated?: number | null;
    brier_market?: number | null;
    beats_market_pct?: number | null;
    bins?: Array<{ label: string; n: number; pred_avg: number | null; obs_rate: number | null }>;
    note?: string;
  };
  intel_cal?: { samples?: number; note?: string };
  bots_clv?: Array<{ id: string; name: string; roi: number; win_rate: number; settled: number; clv: number | null; clv_n: number }>;
  xg_stats?: { total_results: number; with_xg: number; with_sot: number };
}

declare const SB_URL: string;
declare const PUBLIC_URL: string;
declare let S: { bots: BotSummary[]; updated_at?: string; running?: boolean; provider?: string } | null;
declare let CATALOG: { labels: Record<string, string>; events: Array<Record<string, any>> };
declare let DOSSIERS: Record<string, any>;
declare let CALIBRATION: CalibrationPayload | null;
declare let BOOKMARKS: Set<string>;
declare let CART: Array<Record<string, any>>;
declare let ME: Record<string, any> | null;
declare function $(id: string): HTMLElement | null;
declare function api(path: string, body?: Record<string, any>): Promise<any>;
declare function esc(v: any): string;
