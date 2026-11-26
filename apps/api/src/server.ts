import { loadConfig } from './config.js';
import { buildApp } from './app.js';
import { clock } from './lib/clock.js';

const cfg = loadConfig();
const { app } = await buildApp(cfg, { now: clock.now });

const shutdown = async (signal: string) => {
  app.log.info(`${signal} received, shutting down`);
  await app.close();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ port: cfg.PORT, host: cfg.HOST });
