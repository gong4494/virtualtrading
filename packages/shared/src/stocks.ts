// Static, non-price reference data. NO prices live here — every price shown
// in the app comes from the configured market data provider.

export interface StockReference {
  symbol: string;
  name: string;
  sector: string;
  website: string;
  description: string;
  kidFact: string;
  /**
   * Approximate shares outstanding (from company filings, 2025). Used ONLY to
   * estimate market cap = live price x shares when the provider does not
   * supply market cap. Always labelled "estimated" in the UI.
   */
  sharesOutstanding?: number;
  color: string;
}

export const POPULAR_STOCKS: StockReference[] = [
  {
    symbol: 'AAPL', name: 'Apple Inc.', sector: 'Technology', website: 'apple.com', color: '#555555',
    sharesOutstanding: 14_840_000_000,
    description: 'Apple designs iPhones, iPads, Mac computers, Apple Watch and services like the App Store, iCloud and Apple Music.',
    kidFact: 'Apple started in a garage in 1976. Today more than a billion iPhones are in use around the world!',
  },
  {
    symbol: 'NVDA', name: 'NVIDIA Corporation', sector: 'Technology', website: 'nvidia.com', color: '#76B900',
    sharesOutstanding: 24_300_000_000,
    description: 'NVIDIA makes graphics chips (GPUs) used for video games and for training artificial intelligence.',
    kidFact: 'The chips that make video games look amazing are also great at powering AI.',
  },
  {
    symbol: 'MSFT', name: 'Microsoft Corporation', sector: 'Technology', website: 'microsoft.com', color: '#00A4EF',
    sharesOutstanding: 7_430_000_000,
    description: 'Microsoft makes Windows, Office, the Azure cloud and the Xbox game console.',
    kidFact: 'Microsoft owns Minecraft, one of the best-selling video games ever made.',
  },
  {
    symbol: 'GOOGL', name: 'Alphabet Inc. (Google)', sector: 'Communication', website: 'abc.xyz', color: '#4285F4',
    sharesOutstanding: 12_100_000_000,
    description: 'Alphabet is the parent company of Google Search, YouTube, Android, Google Maps and Waymo self-driving cars.',
    kidFact: 'People search on Google billions of times every single day.',
  },
  {
    symbol: 'AMZN', name: 'Amazon.com, Inc.', sector: 'Consumer', website: 'amazon.com', color: '#FF9900',
    sharesOutstanding: 10_700_000_000,
    description: 'Amazon runs a giant online store, Prime Video, and Amazon Web Services (AWS), which powers many websites.',
    kidFact: 'Amazon began as an online bookstore in 1994.',
  },
  {
    symbol: 'TSLA', name: 'Tesla, Inc.', sector: 'Consumer', website: 'tesla.com', color: '#CC0000',
    sharesOutstanding: 3_220_000_000,
    description: 'Tesla builds electric cars, batteries and solar energy products.',
    kidFact: 'Tesla stock is famous for big swings up AND down — a great example of risk.',
  },
  {
    symbol: 'META', name: 'Meta Platforms, Inc.', sector: 'Communication', website: 'meta.com', color: '#0866FF',
    sharesOutstanding: 2_510_000_000,
    description: 'Meta owns Facebook, Instagram, WhatsApp and makes Quest virtual reality headsets.',
    kidFact: 'Most of Meta’s money comes from showing ads.',
  },
  {
    symbol: 'NFLX', name: 'Netflix, Inc.', sector: 'Communication', website: 'netflix.com', color: '#E50914',
    sharesOutstanding: 4_230_000_000,
    description: 'Netflix is a streaming service with movies, shows and games, and it creates its own originals.',
    kidFact: 'Netflix used to mail DVDs in red envelopes before streaming took over.',
  },
  {
    symbol: 'DIS', name: 'The Walt Disney Company', sector: 'Communication', website: 'disney.com', color: '#113CCF',
    sharesOutstanding: 1_800_000_000,
    description: 'Disney makes movies (Pixar, Marvel, Star Wars), runs theme parks and the Disney+ streaming service.',
    kidFact: 'Disney earns money from movies, theme parks, toys AND streaming — that is diversification!',
  },
  {
    symbol: 'JPM', name: 'JPMorgan Chase & Co.', sector: 'Financials', website: 'jpmorganchase.com', color: '#117ACA',
    sharesOutstanding: 2_750_000_000,
    description: 'JPMorgan Chase is the largest bank in the United States. It handles savings, loans and credit cards.',
    kidFact: 'Banks make money by lending out money and charging interest.',
  },
];

export const POPULAR_SYMBOLS = POPULAR_STOCKS.map((s) => s.symbol);

/** Sector lookup for diversification badges and allocation colouring. */
export const SECTOR_BY_SYMBOL: Record<string, string> = {
  ...Object.fromEntries(POPULAR_STOCKS.map((s) => [s.symbol, s.sector])),
  GOOG: 'Communication', AMD: 'Technology', INTC: 'Technology', ORCL: 'Technology', CRM: 'Technology',
  ADBE: 'Technology', IBM: 'Technology', AVGO: 'Technology', CSCO: 'Technology', QCOM: 'Technology',
  KO: 'Consumer Staples', PEP: 'Consumer Staples', PG: 'Consumer Staples', WMT: 'Consumer Staples',
  COST: 'Consumer Staples', MCD: 'Consumer', NKE: 'Consumer', SBUX: 'Consumer', HD: 'Consumer',
  TGT: 'Consumer Staples', JNJ: 'Health Care', PFE: 'Health Care', UNH: 'Health Care', LLY: 'Health Care',
  MRK: 'Health Care', ABBV: 'Health Care', BAC: 'Financials', WFC: 'Financials', GS: 'Financials',
  V: 'Financials', MA: 'Financials', PYPL: 'Financials', XOM: 'Energy', CVX: 'Energy', BA: 'Industrials',
  CAT: 'Industrials', GE: 'Industrials', UPS: 'Industrials', T: 'Communication', VZ: 'Communication',
  RBLX: 'Communication', SPOT: 'Communication', SONY: 'Consumer', NTDOY: 'Communication', EA: 'Communication',
  TTWO: 'Communication', SPY: 'Index Fund', VOO: 'Index Fund', QQQ: 'Index Fund', VTI: 'Index Fund',
};

export function sectorOf(symbol: string): string {
  return SECTOR_BY_SYMBOL[symbol.toUpperCase()] ?? 'Other';
}

export function popularRef(symbol: string): StockReference | undefined {
  return POPULAR_STOCKS.find((s) => s.symbol === symbol.toUpperCase());
}

/** Valid US equity ticker format (e.g. AAPL, BRK.B). */
export const SYMBOL_RE = /^[A-Z]{1,5}([.-][A-Z]{1,2})?$/;
