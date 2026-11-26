import type { ReactNode } from 'react';

export interface QuizQ { q: string; options: string[]; answer: number; why: string }
export interface LessonContent { body: ReactNode; quiz: QuizQ[] }

const P = ({ children }: { children: ReactNode }) => <p className="leading-relaxed">{children}</p>;
const Tip = ({ children }: { children: ReactNode }) => <div className="rounded-xl bg-accent/15 p-4">{children}</div>;

export const LESSON_CONTENT: Record<string, LessonContent> = {
  'what-is-a-stock': {
    body: (
      <>
        <P>A <b>stock</b> (also called a <b>share</b>) is a tiny piece of ownership in a company. If Apple were a giant pizza cut into about 15 billion slices, one share of Apple would be one slice.</P>
        <P>Companies sell shares to raise money to grow — to build factories, hire people, or invent new products. People who buy shares are called <b>shareholders</b>. They own part of the company!</P>
        <P>When a company does well and people expect it to keep growing, more investors want to buy its shares, so the <b>price</b> usually goes up. If the company struggles, the price can go down.</P>
        <Tip>🍕 <b>Fractional shares:</b> Some stocks cost hundreds of dollars. With fractional shares you can buy part of one share — like buying a bite of a pizza slice.</Tip>
      </>
    ),
    quiz: [
      { q: 'What do you own when you buy a share of a company?', options: ['A small piece of the company', 'A loan to the company', 'A coupon for its products'], answer: 0, why: 'A share is a small piece of ownership.' },
      { q: 'Why do companies sell shares?', options: ['To raise money to grow', 'Because they have to by law', 'To pay their customers'], answer: 0, why: 'Selling shares raises money for the company.' },
    ],
  },
  'how-the-market-works': {
    body: (
      <>
        <P>The <b>stock market</b> is where buyers and sellers meet. In the US, the biggest stock exchanges are the <b>New York Stock Exchange (NYSE)</b> and <b>Nasdaq</b>. Today almost all trading happens on computers.</P>
        <P>Regular trading hours are <b>9:30 AM to 4:00 PM Eastern Time</b>, Monday to Friday (except holidays). Some trading also happens before (<b>pre-market</b>) and after (<b>after-hours</b>).</P>
        <P>Every stock has two prices at any moment: the <b>bid</b> (the highest price a buyer will pay) and the <b>ask</b> (the lowest price a seller will accept). The small gap between them is the <b>spread</b>. When you buy right away, you usually pay the ask; when you sell, you get the bid.</P>
        <Tip>📡 StockSprout shows real prices from a market data provider. Look for the badge at the top — it tells you whether prices are real-time and which exchanges they come from.</Tip>
      </>
    ),
    quiz: [
      { q: 'What are regular US stock market hours?', options: ['9:30 AM – 4:00 PM Eastern', 'Midnight to noon', '24 hours a day'], answer: 0, why: 'The regular session runs 9:30 AM–4:00 PM ET on trading days.' },
      { q: 'The "ask" price is…', options: ['The lowest price a seller will accept', 'The highest price a buyer will pay', 'Yesterday’s price'], answer: 0, why: 'Buyers pay the ask; sellers receive the bid.' },
    ],
  },
  'market-vs-limit-orders': {
    body: (
      <>
        <P>A <b>market order</b> says: “Buy (or sell) right now at the best price available.” It happens fast, but the exact price can move a little between when you click and when it fills.</P>
        <P>A <b>limit order</b> says: “Only buy if the price is at or below my price” (or “only sell at or above my price”). You control the price, but the order might never happen if the market doesn’t reach it.</P>
        <Tip>🎯 Example: Apple is $200. You place a limit buy at $195. If Apple drops to $195 or lower, your order fills. If it never drops that far, nothing happens — and your cash is safe.</Tip>
        <P>In StockSprout, market orders only work while the market is open. Limit orders can be placed any time and wait for the market.</P>
      </>
    ),
    quiz: [
      { q: 'Which order lets you choose the exact maximum price you will pay?', options: ['Limit order', 'Market order'], answer: 0, why: 'A limit order sets your price.' },
      { q: 'What is the risk of a limit order?', options: ['It might never fill', 'It always costs more', 'It can only be used on weekends'], answer: 0, why: 'If the price never reaches your limit, the order does not fill.' },
    ],
  },
  risk: {
    body: (
      <>
        <P>Stock prices go up <i>and</i> down — sometimes a lot. How much a price jumps around is called <b>volatility</b>. Young, fast-growing companies are often more volatile than big, steady ones.</P>
        <P>Higher possible rewards usually come with higher risk. A stock that could double could also lose half its value.</P>
        <P>Smart investors only invest money they won’t need soon, don’t panic when prices dip, and never put everything into one bet.</P>
        <Tip>🎢 Think of risk like roller coasters: some are gentle, some are wild. Know which ride you’re getting on before you buy a ticket!</Tip>
      </>
    ),
    quiz: [
      { q: 'What does "volatility" mean?', options: ['How much a price moves up and down', 'How old a company is', 'How many shares exist'], answer: 0, why: 'Volatility measures how much prices swing.' },
      { q: 'Higher potential rewards usually come with…', options: ['Higher risk', 'No risk', 'Guaranteed profits'], answer: 0, why: 'Risk and reward go together.' },
    ],
  },
  diversification: {
    body: (
      <>
        <P><b>Diversification</b> means spreading your money across many different investments, so one bad surprise doesn’t ruin everything.</P>
        <P>If you only own one company and it has a bad year, your whole portfolio suffers. If you own 10 companies in different industries — technology, food, banks, entertainment — a bad year for one is balanced by others.</P>
        <Tip>🧺 Don’t put all your eggs in one basket! Earn the <b>Diversification Champion</b> badge by owning 5+ stocks from 3+ sectors with no single stock over 40%.</Tip>
        <P><b>Index funds</b> (like ones that track the S&amp;P 500) let you own hundreds of companies at once — instant diversification.</P>
      </>
    ),
    quiz: [
      { q: 'Which portfolio is more diversified?', options: ['8 companies in 4 industries', 'All money in 1 company', '3 video game companies'], answer: 0, why: 'More companies across more industries means more diversification.' },
      { q: 'Why diversify?', options: ['So one bad investment doesn’t hurt too much', 'To guarantee profits', 'To trade more often'], answer: 0, why: 'Diversification lowers the damage from any single loss.' },
    ],
  },
  dividends: {
    body: (
      <>
        <P>Some companies share part of their profits with shareholders. These payments are called <b>dividends</b>. Companies like Coca-Cola, JPMorgan and Apple pay dividends, usually every three months.</P>
        <P>The <b>dividend yield</b> tells you how much a company pays each year compared to its share price. A $100 stock that pays $3 a year has a 3% yield.</P>
        <P>Many long-term investors <b>reinvest</b> their dividends — using them to buy more shares, which then pay even more dividends.</P>
        <Tip>💵 Note: StockSprout does not simulate dividend payments yet, so focus on how prices change.</Tip>
      </>
    ),
    quiz: [
      { q: 'A dividend is…', options: ['A share of profits paid to shareholders', 'A fee you pay to trade', 'A type of stock exchange'], answer: 0, why: 'Dividends are profit payments to owners.' },
      { q: 'A $50 stock pays $2 per year. What is its yield?', options: ['4%', '2%', '25%'], answer: 0, why: '$2 ÷ $50 = 0.04 = 4%.' },
    ],
  },
  'compound-growth': {
    body: (
      <>
        <P><b>Compound growth</b> is when your earnings start earning too. If $100 grows 10% you have $110. Next year, 10% of $110 is $11, so you have $121 — your growth grows!</P>
        <P>The magic ingredient is <b>time</b>. The earlier you start, the more years compounding has to work.</P>
        <CompoundTable />
        <Tip>🚀 The “Rule of 72”: divide 72 by the yearly growth rate to estimate how many years it takes to double. At 8% a year, money doubles in about 9 years.</Tip>
      </>
    ),
    quiz: [
      { q: '$100 grows 10% per year for 2 years. How much do you have?', options: ['$121', '$120', '$110'], answer: 0, why: '$100 → $110 → $121.' },
      { q: 'What makes compound growth more powerful?', options: ['More time', 'Trading every day', 'Checking prices often'], answer: 0, why: 'Time is the key ingredient.' },
    ],
  },
  'long-term-investing': {
    body: (
      <>
        <P>Over long periods, the US stock market has historically grown, even though it has had many scary drops along the way. Investors who stayed patient were usually rewarded — but past results never guarantee the future.</P>
        <P>Trading in and out often usually backfires: it’s really hard to guess short-term moves, and each trade has costs.</P>
        <P>Long-term investors pick good companies, diversify, and hold on through ups and downs.</P>
        <Tip>🐢 Slow and steady! Hold a stock for 30 days to earn the <b>Long-Term Investor</b> badge.</Tip>
      </>
    ),
    quiz: [
      { q: 'What usually happens to people who trade very often?', options: ['They often do worse than patient investors', 'They always win', 'Nothing different'], answer: 0, why: 'Frequent trading is hard to get right and adds costs.' },
      { q: 'A long-term investor usually…', options: ['Holds through ups and downs', 'Sells at the first drop', 'Buys only one stock'], answer: 0, why: 'Patience is the long-term investor’s superpower.' },
    ],
  },
};

function CompoundTable() {
  const rows = [1, 5, 10, 20, 30].map((y) => ({ y, v: 1000 * 1.08 ** y }));
  return (
    <div className="overflow-hidden rounded-xl border border-line">
      <table className="w-full text-sm">
        <thead className="bg-raised"><tr><th className="p-2 text-left">Years</th><th className="p-2 text-right">$1,000 growing 8% a year</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.y} className="border-t border-line"><td className="p-2">{r.y}</td><td className="tabular p-2 text-right font-bold">${Math.round(r.v).toLocaleString()}</td></tr>)}</tbody>
      </table>
    </div>
  );
}

export const GLOSSARY: Array<{ term: string; def: string }> = [
  { term: 'Stock / Share', def: 'A small piece of ownership in a company.' },
  { term: 'Ticker symbol', def: 'A short code for a stock, like AAPL for Apple or DIS for Disney.' },
  { term: 'Stock exchange', def: 'A marketplace where stocks are bought and sold, like the NYSE or Nasdaq.' },
  { term: 'Portfolio', def: 'All the investments you own, plus your cash.' },
  { term: 'Market order', def: 'An order to buy or sell right away at the best available price.' },
  { term: 'Limit order', def: 'An order to buy at or below (or sell at or above) a price you choose.' },
  { term: 'Bid', def: 'The highest price a buyer is willing to pay right now.' },
  { term: 'Ask', def: 'The lowest price a seller is willing to accept right now.' },
  { term: 'Spread', def: 'The small difference between the bid and ask prices.' },
  { term: 'Slippage', def: 'When your trade fills at a slightly different price than you expected because prices moved.' },
  { term: 'Volume', def: 'How many shares were traded during a period, like today.' },
  { term: 'Market cap', def: 'The total value of all a company’s shares: share price × number of shares.' },
  { term: 'Previous close', def: 'The price of a stock at the end of the last trading day.' },
  { term: 'Day high / low', def: 'The highest and lowest price a stock traded at today.' },
  { term: 'Bull market', def: 'A time when prices are generally rising. 🐂' },
  { term: 'Bear market', def: 'A time when prices have fallen 20% or more from a high. 🐻' },
  { term: 'Dividend', def: 'A payment some companies make to shareholders from their profits.' },
  { term: 'Diversification', def: 'Spreading money across many investments to lower risk.' },
  { term: 'Volatility', def: 'How much and how quickly a price moves up and down.' },
  { term: 'Risk', def: 'The chance that an investment loses value.' },
  { term: 'Return', def: 'How much your investment gained or lost, often shown as a percentage.' },
  { term: 'Profit / Loss (P/L)', def: 'How much money you made or lost.' },
  { term: 'Unrealized gain', def: 'Profit on paper from a stock you still own.' },
  { term: 'Realized gain', def: 'Profit you locked in by selling.' },
  { term: 'Compound growth', def: 'When your earnings also start earning, so growth snowballs over time.' },
  { term: 'Index fund', def: 'A fund that owns many companies at once, like all 500 in the S&P 500.' },
  { term: 'Fractional share', def: 'Part of one share, so you can invest with less money.' },
  { term: 'Pre-market / After-hours', def: 'Trading that happens before 9:30 AM or after 4:00 PM Eastern.' },
  { term: 'Sector', def: 'A group of companies in the same type of business, like technology or banking.' },
  { term: 'IPO', def: 'Initial Public Offering — when a company first sells its shares to the public.' },
];
