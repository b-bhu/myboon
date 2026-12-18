// Shared fixtures adapted from the 17–18 December Feed. Prices illustrate Replay only.
const sampleUpdates = [
  {
    id:'bitcoin-etf', slug:'bitcoin', name:'Bitcoin', age:'56m ago',
    title:'Bitcoin ETF outflows continue at $89.4M as whale buying offsets institutional selling',
    body:'US spot bitcoin ETFs recorded a net outflow of $89.4 million in yesterday’s US session (December 17). Whale buying offset some of the institutional selling.',
    symbol:'BTC', cutoff:Date.UTC(2026,11,18,5),
    before:[44974,44986,45060,45020,45070,44840,44860,45070,45050,45290,45170,45140,45420,45450,45570,45390,45470,45370,45250,44730,45010,45000,44600,44670,44578],
    after:[44578,44720,44680,44883]
  },
  {
    id:'lazarus', name:'North Korean crypto hacking', age:'57m ago',
    title:'Lazarus is running a fake AI startup called Bros Labs to target crypto job seekers',
    body:'SlowMist has put a name to a North Korean recruitment scam. The Lazarus Group is operating a fake AI startup called Bros Labs.'
  },
  {
    id:'sui', name:'Sui', age:'57m ago',
    title:'Sui passes 5.8 billion total transactions as daily pace roughly triples',
    body:'Sui has passed 5.8 billion cumulative transactions, with the daily pace roughly tripling.'
  },
  {
    id: 'bitcoin', name: 'Vitalik Buterin', age: '4h ago',
    title: "Vitalik says Satoshi's early Bitcoin may not be recoverable with seed phrases",
    body: "Vitalik Buterin said on Thursday morning, December 17 IST, that the Bitcoin Satoshi created in the network’s early days may have been stored using a different approach to recovery.\n\nEarly Bitcoin wallets predate the seed phrases that people use today."
  },
  {
    id: 'ethereum', name: 'Ethereum', age: '4h ago',
    title: 'Dormant whales stake 4,235 ETH as ETF outflow streak ends',
    body: "Wallets that had sat untouched for about a year have transferred and staked roughly 4,235 ETH, landing shortly after ether snapped its slide and climbed back above $1,400. After a stretch defined by whale exits and loss-taking, long-silent holders locking coins into staking marks a turn toward holding over selling.\n\nThe ETF flows picture turned too. Ethereum’s spot ETFs took in $13.99 million in net inflows, with BlackRock’s ETHA the only fund recording buying — the first net-positive session after nine straight sessions of outflows.\n\nThe slide’s cost is still being tallied. One ether lending whale has now been liquidated for a cumulative 221,000 ETH over 11 days, forced to repay roughly $289 million in loans. And while Ethereum’s burn mechanism has permanently removed about 4.65 million ETH, issuance has outpaced the burns, leaving total supply still climbing.",
    before: [1401.74,1408,1406,1391,1394,1378,1366,1364,1372,1374,1367,1330,1305,1301,1304,1335,1346,1349,1345,1351,1358,1366,1391,1390,1395.71],
    after: [1395.71,1399,1405,1401,1408,1404,1406.83]
  },
  {
    id: 'japan', name: 'Japan', age: '4h ago',
    title: 'Japan to issue about 40 trillion yen in new bonds in fiscal 2027',
    body: 'Japan is preparing to issue about 40 trillion yen in new government bonds to finance next year’s budget.'
  },
  {
    id: 'hyperliquid', name: 'Hyperliquid', age: '5h ago',
    title: 'US HYPE ETFs log a $2.85 million net-inflow day as 27,780 HYPE are burned',
    body: 'US spot ETFs holding HYPE took in about $2.85 million of net inflows in a single day, the latest reading in the daily series.'
  },
  {
    id: 'bithumb', name: 'Bithumb', age: '5h ago',
    title: 'Bithumb to list GEN on Korean won market',
    body: 'Bithumb is adding a GEN/KRW trading pair, the Korean exchange announced on Thursday, December 17.'
  },
  {
    id: 'solana', name: 'Solana', age: '5h ago',
    title: 'SOL slips back below $60 after two brief recoveries',
    body: 'SOL held above $60 for a full day on Orca. Over the next day, 17 of 24 hourly closes fell below that level.\n\nBoth attempts to reclaim $60 lasted just an hour.'
  },
  {
    id: 'jupiter', name: 'Jupiter', age: '5h ago',
    title: 'Jupiter lets borrowers repay loans with collateral',
    body: 'Borrowers can now sell part of a deposit to pay down debt without moving funds between apps.'
  },
  {
    id: 'fed', name: 'Federal Reserve', age: '6h ago',
    title: 'Traders look past the rate decision to the Fed’s next signal',
    body: 'The latest rate decision left traders looking to the next inflation release for clues about future policy.'
  }
];
