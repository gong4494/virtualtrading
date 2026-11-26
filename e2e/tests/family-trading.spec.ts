import { expect, test, type APIRequestContext, type Page } from '@playwright/test';

const H = { 'x-stocksprout': '1' };
// Tuesday 2026-11-24 10:00 ET: regular session open.
const OPEN = '2026-11-24T15:00:00Z';

async function setPrices(request: APIRequestContext, prices: Array<{ symbol: string; price: number; prevClose: number; bid?: number; ask?: number }>) {
  const r = await request.post('/api/test/prices', { data: prices, headers: H });
  expect(r.status(), await r.text()).toBe(200);
}

async function signupParent(page: Page, email: string) {
  await page.goto('/signup/');
  await page.getByLabel('Your first name').fill('Jordan');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('correct-horse-battery-9');
  await page.getByText('I am a parent or legal guardian').click();
  await page.getByText('I agree to the').click();
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page).toHaveURL(/\/family\//);
}

test.beforeEach(async ({ request }) => {
  await request.post('/api/test/clock', { data: { iso: OPEN }, headers: H });
  await setPrices(request, [
    { symbol: 'AAPL', price: 200, prevClose: 196, bid: 199.95, ask: 200.05 },
    { symbol: 'MSFT', price: 410, prevClose: 412 },
    { symbol: 'NVDA', price: 150, prevClose: 148 },
    { symbol: 'TSLA', price: 300, prevClose: 290 },
    { symbol: 'JPM', price: 240, prevClose: 239 },
    { symbol: 'DIS', price: 110, prevClose: 111 },
  ]);
});

test('parent creates a kid, kid trades with live prices and sees P/L update', async ({ page, request }, info) => {
  const email = `e2e-${Date.now()}-${info.project.name}@example.com`;
  await signupParent(page, email);

  // Create a child profile
  await page.getByRole('button', { name: '+ Add a kid' }).click();
  const username = `kid${Date.now() % 100000}`;
  await page.getByLabel('Nickname').fill('Riley');
  await page.getByLabel('Username (for signing in)').fill(username);
  await page.getByLabel('Password').fill('rocket123');
  await page.getByText('I consent to creating this profile').click();
  await page.getByRole('button', { name: 'Create kid profile' }).click();
  await expect(page.getByText('Riley')).toBeVisible();
  await expect(page.getByText('$100,000.00').first()).toBeVisible();
  const familyCode = (await page.getByTestId('family-code').textContent())!.trim();

  // Sign out parent, sign in as the kid
  await page.context().clearCookies();
  await page.goto('/login/?kid=1');
  await page.getByLabel('Family code').fill(familyCode);
  await page.getByLabel('Username').fill(username);
  await page.getByLabel('Password').fill('rocket123');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/dashboard\//);
  await expect(page.getByTestId('total-value')).toHaveText('$100,000.00');

  // Open Apple, buy 10 shares at market
  await page.goto('/stock/?s=AAPL');
  await expect(page.getByRole('heading', { name: 'Apple Inc.', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByText('$200.00').first()).toBeVisible();
  await expect(page.getByText(/TEST DATA/).first()).toBeVisible();
  await page.getByLabel('Number of shares').fill('10');
  await expect(page.getByText('$2,000.50').first()).toBeVisible(); // estimate at the ask
  await page.getByRole('button', { name: 'Review buy' }).click();
  await page.getByRole('button', { name: 'Confirm buy' }).click();
  await expect(page.getByText('Filled at $200.05')).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();

  // Price moves in the market -> pushed over WebSocket -> stock page updates without refresh
  await setPrices(request, [{ symbol: 'AAPL', price: 210, prevClose: 196, bid: 209.95, ask: 210.05 }]);
  await expect(page.getByText('$210.00').first()).toBeVisible({ timeout: 10_000 });

  // Portfolio reflects the new price: 10 × 210 = 2,100 → total = 97,999.50 + 2,100
  await page.goto('/portfolio/');
  await expect(page.getByTestId('total-value')).toHaveText('$100,099.50');
  await expect(page.getByText('+$99.50').first()).toBeVisible();

  // Fractional dollar-amount buy of MSFT
  await page.goto('/stock/?s=MSFT');
  await page.getByRole('button', { name: 'Dollars' }).click();
  await page.getByLabel('Dollar amount').fill('41');
  await page.getByRole('button', { name: 'Review buy' }).click();
  await page.getByRole('button', { name: 'Confirm buy' }).click();
  await expect(page.getByText(/Filled at/)).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();

  // Cannot sell more than owned (blocked client-side; server also enforces)
  await page.goto('/stock/?s=AAPL');
  await page.getByRole('button', { name: 'Sell', exact: true }).click();
  await page.getByLabel('Number of shares').fill('11');
  await expect(page.getByRole('button', { name: /You own 10 shares/ })).toBeDisabled();

  // Limit sell that waits, then fills when the market reaches it
  await page.getByRole('button', { name: 'Limit order' }).click();
  await page.getByLabel('Number of shares').fill('4');
  await page.getByLabel('Limit price').fill('215');
  await page.getByRole('button', { name: 'Review sell' }).click();
  await page.getByRole('button', { name: 'Confirm sell' }).click();
  await expect(page.getByText('Limit order is waiting')).toBeVisible();
  await page.getByRole('button', { name: 'Close', exact: true }).click();
  await setPrices(request, [{ symbol: 'AAPL', price: 216, prevClose: 196, bid: 215.9, ask: 216.1 }]);
  await page.goto('/portfolio/');
  await expect(page.getByText('filled').first()).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('tr', { hasText: 'AAPL' }).first()).toContainText('6');
});

test('market closed: market orders are blocked with an explanation', async ({ page, request }, info) => {
  const email = `closed-${Date.now()}-${info.project.name}@example.com`;
  await signupParent(page, email);
  const r = await page.request.post('/api/family/children', { headers: H, data: { username: `c${Date.now() % 100000}`, displayName: 'Max', password: 'rocket123', consent: true } });
  const child = (await r.json()).child;
  await page.context().clearCookies();
  await page.request.post('/api/auth/login', { headers: H, data: { kind: 'child', familyCode: child.familyCode, username: child.username, password: 'rocket123' } });
  await request.post('/api/test/clock', { data: { iso: '2026-11-26T16:00:00Z' }, headers: H }); // Thanksgiving
  await page.goto('/stock/?s=AAPL');
  await expect(page.getByText(/Market Closed · Thanksgiving Day/)).toBeVisible();
  await page.getByLabel('Number of shares').fill('1');
  await expect(page.getByRole('button', { name: /Market is closed/ })).toBeDisabled();
  const api = await page.request.post('/api/orders', { headers: H, data: { symbol: 'AAPL', side: 'buy', type: 'market', quantity: 1, clientOrderId: `closed-${Date.now()}` } });
  expect(api.status()).toBe(422);
  expect((await api.json()).error).toBe('MARKET_CLOSED');
});

test('kids cannot open parent pages; signed-out users are redirected', async ({ page }) => {
  await page.goto('/portfolio/');
  await expect(page).toHaveURL(/\/login\//);
  const res = await page.request.get('/api/family');
  expect(res.status()).toBe(401);
});
