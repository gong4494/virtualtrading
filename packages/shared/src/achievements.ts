// Achievements reward learning, patience and diversification — never
// risky behaviour such as trading volume, concentration or leverage.

export interface AchievementDef {
  code: string;
  title: string;
  description: string;
  emoji: string;
}

export const ACHIEVEMENTS: AchievementDef[] = [
  { code: 'FIRST_PURCHASE', title: 'First Stock Purchase', description: 'You bought your very first share. Welcome, investor!', emoji: '🌱' },
  { code: 'FIRST_LESSON', title: 'Curious Mind', description: 'Finished your first lesson in the Learn center.', emoji: '📚' },
  { code: 'WATCHLIST_5', title: 'Market Watcher', description: 'Added 5 companies to your watchlist to research.', emoji: '👀' },
  { code: 'LIMIT_ORDER', title: 'Patient Planner', description: 'Had a limit order filled at the price you chose.', emoji: '🎯' },
  { code: 'DIVERSIFIED', title: 'Diversification Champion', description: 'Own 5+ stocks from 3+ sectors with no stock over 40% of your holdings.', emoji: '🌈' },
  { code: 'PROFIT_1000', title: 'First $1,000 Profit', description: 'Your portfolio grew by $1,000 or more.', emoji: '💰' },
  { code: 'LONG_TERM', title: 'Long-Term Investor', description: 'Held a stock for 30 days or more.', emoji: '🐢' },
  { code: 'TEN_TRADES', title: '10 Successful Trades', description: 'Completed 10 filled trades.', emoji: '🔟' },
  { code: 'SCHOLAR', title: 'Market Scholar', description: 'Finished every lesson in the Learn center.', emoji: '🎓' },
  { code: 'STREAK_5', title: 'Challenge Streak', description: 'Completed 5 daily challenges.', emoji: '🔥' },
];

export const ACHIEVEMENT_BY_CODE = Object.fromEntries(ACHIEVEMENTS.map((a) => [a.code, a]));

export interface ChallengeDef {
  code: string;
  title: string;
  description: string;
  emoji: string;
  href: string;
  /** Event that completes the challenge (recorded server-side). */
  event: 'lesson_complete' | 'watchlist_add' | 'view_stock' | 'view_portfolio' | 'glossary_quiz' | 'view_sector';
}

export const CHALLENGES: ChallengeDef[] = [
  { code: 'READ_LESSON', title: 'Learn something new', description: 'Finish any lesson in the Learn center.', emoji: '📖', href: '/learn/', event: 'lesson_complete' },
  { code: 'WATCH_ONE', title: 'Research a company', description: 'Add a company you are curious about to your watchlist.', emoji: '⭐', href: '/explore/', event: 'watchlist_add' },
  { code: 'VIEW_STOCK', title: 'Read a stock page', description: 'Open a stock page and read about the company.', emoji: '🔎', href: '/explore/', event: 'view_stock' },
  { code: 'CHECK_PORTFOLIO', title: 'Check-up time', description: 'Look at your portfolio and find your biggest holding.', emoji: '🩺', href: '/portfolio/', event: 'view_portfolio' },
  { code: 'GLOSSARY_QUIZ', title: 'Word of the day', description: 'Answer the glossary word-of-the-day quiz.', emoji: '🧠', href: '/learn/glossary/', event: 'glossary_quiz' },
];
