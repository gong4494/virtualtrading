const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const usd0 = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });

export function money(n: number | null | undefined, opts: { whole?: boolean; sign?: boolean } = {}): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const s = (opts.whole ? usd0 : usd).format(Math.abs(n));
  if (opts.sign) return `${n > 0 ? '+' : n < 0 ? '−' : ''}${s}`;
  return n < 0 ? `−${s}` : s;
}

/** Prices: 2 decimals, or 4 for sub-dollar stocks. */
export function price(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: n < 1 ? 4 : 2 }).format(n);
}

export function pct(n: number | null | undefined, sign = true): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return `${sign && n > 0 ? '+' : n < 0 ? '−' : ''}${Math.abs(n).toFixed(2)}%`;
}

export function compact(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  return new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 2 }).format(n);
}

export function shares(n: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 6 }).format(n);
}

export function tone(n: number | null | undefined): string {
  if (!n) return 'text-muted';
  return n > 0 ? 'text-up' : 'text-down';
}

export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'unknown';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function dateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' });
}
