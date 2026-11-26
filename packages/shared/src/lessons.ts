import type { Lesson } from './index';

export const LESSONS: Lesson[] = [
  { slug: 'what-is-a-stock', title: 'What is a stock?', emoji: '🧩', minutes: 4, summary: 'Owning a tiny piece of a real company.' },
  { slug: 'how-the-market-works', title: 'How the stock market works', emoji: '🏛️', minutes: 5, summary: 'Exchanges, market hours, bid and ask prices.' },
  { slug: 'market-vs-limit-orders', title: 'Market orders vs. limit orders', emoji: '🎯', minutes: 4, summary: 'Two ways to buy and sell, and when to use each.' },
  { slug: 'risk', title: 'Risk: why prices go up and down', emoji: '🎢', minutes: 5, summary: 'Volatility, and why you should never risk what you cannot lose.' },
  { slug: 'diversification', title: "Diversification: don't put all your eggs in one basket", emoji: '🧺', minutes: 4, summary: 'Spreading money across many companies and industries.' },
  { slug: 'dividends', title: 'Dividends: getting paid to own', emoji: '💵', minutes: 4, summary: 'How some companies share their profits with owners.' },
  { slug: 'compound-growth', title: 'The magic of compound growth', emoji: '🚀', minutes: 5, summary: 'How time turns small amounts into big ones.' },
  { slug: 'long-term-investing', title: 'Thinking long-term', emoji: '🐢', minutes: 4, summary: 'Why patient investors usually beat fast traders.' },
];

export const LESSON_SLUGS = LESSONS.map((l) => l.slug);
