import { resolve } from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const PORT = 4100;
const DDB = process.env.DYNAMODB_ENDPOINT ?? 'http://localhost:8000';

/**
 * End-to-end tests run the real API (serving the statically exported web app)
 * against DynamoDB Local. Market prices come from the test-only provider, which the
 * tests drive explicitly; it can only be enabled with NODE_ENV=test.
 */
export default defineConfig({
  testDir: './tests',
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  use: { baseURL: `http://localhost:${PORT}`, trace: 'off', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'pnpm --filter @stocksprout/api exec tsx src/server.ts',
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      NODE_ENV: 'test', PORT: String(PORT), DYNAMODB_ENDPOINT: DDB, DYNAMODB_TABLE: `stocksprout_e2e_${Date.now()}`, DYNAMODB_CREATE_TABLE: 'true', MARKET_DATA_PROVIDER: 'test', AUTH_DRIVER: 'local',
      SESSION_SECRET: 'e2e-secret-e2e-secret', SERVE_WEB_DIR: resolve(__dirname, '../apps/web/out'), PUBLIC_ORIGIN: `http://localhost:${PORT}`,
      MATCHER_INTERVAL_MS: '500', RATE_LIMIT_MAX: '10000', EXEC_SLIPPAGE_BPS: '0', POLL_INTERVAL_MS: '1000', LOG_LEVEL: 'warn',
    },
  },
});
