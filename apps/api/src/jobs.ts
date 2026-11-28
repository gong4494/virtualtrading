import type { Context } from 'aws-lambda';
import { loadConfig } from './config.js';
import { buildApp } from './app.js';
import { loadSecretsIntoEnv, refreshMarketKeysIfNeeded } from './aws-secrets.js';
import type { AppContext } from './context.js';

/**
 * Scheduled every minute by EventBridge. During the regular session it checks
 * open limit orders against live quotes every few seconds for ~50 s, expires
 * day orders after the close, and records end-of-day portfolio snapshots.
 */
let ctxP: Promise<AppContext> | null = null;

async function init(): Promise<AppContext> {
  await loadSecretsIntoEnv();
  const { ctx } = await buildApp(loadConfig(), { background: false, websocket: false });
  return ctx;
}

export const tick = async (_event: unknown, context: Context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  ctxP ??= init().catch((e) => {
    ctxP = null;
    throw e;
  });
  const ctx = await ctxP;
  await refreshMarketKeysIfNeeded(ctx);
  const deadline = Date.now() + Math.min(50_000, context.getRemainingTimeInMillis() - 8_000);
  let fills = 0;
  let rounds = 0;
  do {
    rounds++;
    fills += await ctx.engine.matchOpenOrders();
    if (!ctx.market.calendar.isRegularSessionOpen()) break;
    await new Promise((r) => setTimeout(r, 5_000));
  } while (Date.now() < deadline);
  await ctx.portfolio.maybeSnapshot();
  const result = { fills, rounds, session: ctx.market.marketStatus().session, feed: ctx.market.feed.feed, verified: ctx.market.feed.verified };
  console.log(JSON.stringify({ msg: 'jobs tick', ...result }));
  return result;
};
