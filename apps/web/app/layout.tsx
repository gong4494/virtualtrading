import type { Metadata, Viewport } from 'next';
import '@fontsource-variable/nunito';
import './globals.css';
import { AuthProvider } from '@/lib/auth';
import { themeScript } from '@/lib/theme';

export const metadata: Metadata = {
  title: 'StockSprout — learn investing with real stock prices',
  description: 'A kid-friendly virtual stock market. Real US stock prices, virtual money, family accounts and lessons.',
  icons: { icon: '/favicon.svg' },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [{ media: '(prefers-color-scheme: light)', color: '#F6F5FB' }, { media: '(prefers-color-scheme: dark)', color: '#0E0D1A' }],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="font-sans">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
