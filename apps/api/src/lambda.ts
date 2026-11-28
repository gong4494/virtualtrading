import awsLambdaFastify from '@fastify/aws-lambda';
import type { APIGatewayProxyEventV2, Context } from 'aws-lambda';
import { loadConfig } from './config.js';
import { buildApp } from './app.js';
import { loadSecretsIntoEnv, refreshMarketKeysIfNeeded } from './aws-secrets.js';
import type { AppContext } from './context.js';

/**
 * API Gateway (HTTP API, payload v2) → Fastify. The app instance, DB pool and
 * market-data cache are created once per Lambda container and reused.
 */
type Handler = (event: APIGatewayProxyEventV2, context: Context) => Promise<unknown>;
let handler: Promise<Handler> | null = null;
let appCtx: AppContext | null = null;

async function init(): Promise<Handler> {
  await loadSecretsIntoEnv();
  const cfg = loadConfig();
  const { app, ctx } = await buildApp(cfg, { background: false, websocket: false });
  appCtx = ctx;
  const proxy = awsLambdaFastify(app, {
    decorateRequest: false,
    serializeLambdaArguments: false,
    // When the Lambda also serves the static site (no-CDN mode), binary assets must be base64-encoded.
    binaryMimeTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/x-icon', 'font/woff', 'font/woff2', 'application/octet-stream'],
  });
  await app.ready();
  return proxy as unknown as Handler;
}

export const api = async (event: APIGatewayProxyEventV2, context: Context) => {
  context.callbackWaitsForEmptyEventLoop = false;
  handler ??= init().catch((e) => {
    handler = null;
    throw e;
  });
  const h = await handler;
  if (appCtx) await refreshMarketKeysIfNeeded(appCtx);
  return h(event, context);
};
