import type { Config } from './config.js';
import type { Ddb } from './db/dynamo.js';
import type { AuthDriver } from './auth/drivers.js';
import type { Sessions } from './auth/session.js';
import type { AppEvents } from './lib/events.js';
import type { MarketDataService } from './market/service.js';
import type { TradingEngine } from './trading/engine.js';
import type { PortfolioService } from './portfolio/service.js';
import type { GamificationService } from './gamification/service.js';

export interface AppContext {
  cfg: Config;
  ddb: Ddb;
  auth: AuthDriver;
  sessions: Sessions;
  events: AppEvents;
  market: MarketDataService;
  engine: TradingEngine;
  portfolio: PortfolioService;
  games: GamificationService;
  /** Application clock (pinnable in tests). */
  now: () => number;
}

export const AVATARS = ['🦊', '🐼', '🦁', '🐯', '🐸', '🐙', '🦄', '🐧', '🐨', '🦉', '🐬', '🦖', '🐝', '🐢', '🚀', '⭐'];
export const CONSENT_VERSION = '2026-11-v1';
