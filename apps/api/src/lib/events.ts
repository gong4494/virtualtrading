import { EventEmitter } from 'node:events';
import type { Order } from '@stocksprout/shared';

export type ActivityEvent =
  | 'trade_filled' | 'lesson_complete' | 'watchlist_add' | 'view_stock' | 'view_portfolio' | 'glossary_quiz' | 'view_sector';

export interface AppEventMap {
  order: [{ userId: string; order: Order }];
  activity: [{ userId: string; event: ActivityEvent; data?: Record<string, unknown> }];
}

export class AppEvents extends EventEmitter<AppEventMap> {
  constructor() {
    super();
    this.setMaxListeners(0);
  }
}
