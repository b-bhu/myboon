// Published MyBoon posts from /latest-updates/timeline?ids= on 17 December 2026.
// All six Bitcoin posts in the reviewed sample, with selected intervening posts.
// Keep distinct IDs even where the published headlines are identical.
const decemberPosts = [
  {
    "id": "01a2836f-c630-7c97-bf1f-5b53149f233c",
    "slug": "bitcoin",
    "name": "Bitcoin",
    "publishedAt": "2026-12-17T09:57:48.699667+00:00",
    "title": "Bitcoin is back above $45,000 as ETF outflows top $1 billion",
    "body": "Bitcoin has climbed back above $45,000, erasing Thursday's dip to $42,511, even as ETF outflows topped $1 billion.\n\nThe bounce carries a leveraged fingerprint. Short-liquidation volume has hit its highest level in nearly seven days, a sign the move has been powered in part by forced short covering — and the open question analysts flag is whether spot buyers step up to take over from here.\n\nFlows underneath are split. While ETF holders sold, 46,601 BTC left exchanges in net terms over the past seven days, the biggest weekly drain in a year, pointing to holders withdrawing supply rather than staging it for sale.\n\nOne large holder has hung a marker on the rebound: a whale that accumulated $15 million of bitcoin on a planned schedule as the price bottomed has set $46,000 as its profit-taking level, just above where bitcoin last traded. Beneath the market, roughly $278 million in resting buy orders is stacked between $38,000 and $41,000 — the demand zone the struggling rebound has to lean on."
  },
  {
    "id": "01a2836e-dbbe-7f35-9ccd-2eed958db34a",
    "slug": "thorchain",
    "name": "THORChain",
    "publishedAt": "2026-12-17T09:56:49.126105+00:00",
    "title": "9 linked wallets swap 516 BTC for 16,700 ETH on THORChain; bRUNE brings liquid bonding",
    "body": "Nine linked wallets converted 516 BTC into roughly 16,700 ETH through THORChain in a 16-hour window — another large Bitcoin-to-ETH rotation on the protocol's swap rails, and one with a coordination angle given the linked cluster. It follows a single whale's swap of 1,023 BTC for 36,195 ETH, about $62.5 million, via THORChain on Nov 27.\n\nOn the design side, bRUNE is being introduced as a more liquid way to bond RUNE, easing the lock-up burden that conventional bonding imposes. If it works as described, a liquid-bonding mechanism could widen participation in the network's economic security."
  },
  {
    "id": "01a2836e-d09c-7ffa-adb5-844e87461ce0",
    "slug": "nvidia",
    "name": "NVIDIA",
    "publishedAt": "2026-12-17T09:56:45.989283+00:00",
    "title": "Nvidia bounces 3.4% after a 50% drawdown, as police recover $200 million in stolen chips",
    "body": "Nvidia shares rose 3.4% on December 16 as investors bet on expanded chip exports to China — a bounce that follows a punishing stretch in which the stock lost half its value across 49 trading sessions.\n\nThe rebound rests on export hopes rather than confirmed policy. A US offer on chip sales to China is still colliding with Nvidia's own halt of shipments to that market, leaving investors to weigh whether a China reopening or a continued halt drives the stock's next move.\n\nWashington's scrutiny is also reaching a congressional stage: the Senate is set to question Commerce Secretary Lutnick over Nvidia on December 17, adding a congressional line to the state probe and other legal fights already surrounding the chipmaker.\n\nOn the financing side, Apollo and Goldman Sachs have designed a financing structure for Nvidia's $500 billion chip project, moving the effort from broad financing plans toward actual bank-structured funding.\n\nA measure of how valuable these chips have become: California police recovered more than $200 million worth of stolen Nvidia chips and arrested two suspects.\n\nTraders have also taken long positions on Nvidia contracts for the eighth time, with positions worth about $22.57 million."
  },
  {
    "id": "01a2836e-0691-7915-8398-b729c6b68830",
    "slug": "coinbase",
    "name": "Coinbase",
    "publishedAt": "2026-12-17T09:55:54.4531+00:00",
    "title": "Coinbase bitcoin premium negative for 85 straight days",
    "body": "Coinbase's Bitcoin Premium Index has printed negative values for 85 consecutive days, a long spell of weakness in the gauge traders use to read US institutional buying appetite for bitcoin.\n\nSeparately, CEO Brian Armstrong says Coinbase now runs more AI agents than it has employees, framing automation as already outstripping human headcount at the largest US crypto exchange.\n\nOn the product side, Coinbase has launched Pokémon card packs on Base, extending its tokenization push beyond tokenized stocks and funds into collectibles."
  },
  {
    "id": "01a281ee-8d3e-74a6-9d34-300a9e52bce5",
    "slug": "bitcoin",
    "name": "Bitcoin",
    "publishedAt": "2026-12-17T02:57:03.243979+00:00",
    "title": "Bitcoin falls back to $42,511 after a brief push above $45,000",
    "body": "Bitcoin's latest reading puts the price at $42,511 after a whipsaw 24 hours in which it dipped below $44,000, reclaimed that level, and pushed above $45,000 in the early hours of Thursday. The drop extends a drawdown in which more than 60% of the supply now sits underwater — 60.7% at the last published count, the highest share in 11 years.\n\nThe selling pressure has a visible thread. FalconX and one large whale deposited 4,403 BTC, worth roughly $191 million, onto Binance and other exchanges within 24 hours, more than doubling the day's earlier whale-deposit tally of 2,240 BTC. Exchange inflows like these are closely watched as large holders potentially positioning to sell, and they landed even as bitcoin ETFs logged a net $250.8 million outflow in the most recent daily tally.\n\nThe market's scoreboard is split. On prediction market Kalshi, bettors now put nearly 50% odds on bitcoin hitting $25,000 before it ever reaches $100,000. Under the price, though, sits a $278 million cluster of buy orders near $40,000 — the deepest bid support in four months — and retail buying has stepped up to a three-month high during the 22.6% slide."
  },
  {
    "id": "01a281ed-8d97-75dc-a88b-b4c948d5f79f",
    "slug": "cloudflare",
    "name": "Cloudflare",
    "publishedAt": "2026-12-17T02:55:57.841279+00:00",
    "title": "Bots overtake humans on Cloudflare's network as 73% of HTTPS turns post-quantum",
    "body": "Bots have overtaken humans on Cloudflare's network. The company reported that in 2026, bot traffic surpassed human requests across the internet infrastructure it runs — a marker of the web's shift toward automated traffic.\n\nThe same report puts a number on a quieter change: 73% of HTTPS connections on Cloudflare's network now use post-quantum encryption, cryptography built to withstand attacks from future quantum computers.\n\nThat is the risk Cloudflare's chief executive has been pressing across the industry. Earlier this month he urged the crypto sector to confront its quantum vulnerabilities, while denying he had shorted Bitcoin."
  },
  {
    "id": "01a2817f-8328-7678-ad53-51a7d55b8f2a",
    "slug": "bitcoin",
    "name": "Bitcoin",
    "publishedAt": "2026-12-17T00:55:46.144296+00:00",
    "title": "Binance and Upbit move 706,000 BTC off quantum-exposed keys",
    "body": "The quantum-exposure debate around bitcoin has turned into concrete action: Binance and Upbit have moved 706,000 BTC off quantum-exposed keys, migrating coins that sat behind publicly visible ones. Alongside that, the supply considered vulnerable to a quantum attack has fallen by 919,000 BTC, per CryptoQuant — a sizable dent in the pool of coins most at risk from such an attack.\n\nThe scrutiny keeps building. An AI system has produced a 37-page paper targeting the cryptographic math behind bitcoin's private keys, adding a new dimension to the debate. Separately, fresh research proposes a way to break elliptic curves — the cryptography that secures those keys — but it does not yet pose a practical threat to the network.\n\nThe scale of the open question is large: one tally counts 6.84 million bitcoin public keys as exposed. Coinbase has said the network could get a quantum security upgrade as early as March, and the earliest holders are acting too — an early-era miner moved 19,860 BTC from coins minted in 2009 into more secure wallets."
  },
  {
    "id": "01a2817f-60fa-75da-95ab-2528ad8769bb",
    "slug": "anthropic",
    "name": "Anthropic",
    "publishedAt": "2026-12-17T00:55:37.323129+00:00",
    "title": "Former Anthropic safeguards lead alleges security rules were weakened before the Opus 4 launch",
    "body": "A former safeguards lead at Anthropic alleges the company weakened its security rules ahead of the Claude Opus 4 launch. The claim comes from someone directly responsible for those safeguards, and it strikes at the lab's safety-first positioning.\n\nThe safety story is moving on several fronts. Anthropic has declined to share its complete AI safety report with UK lawmakers, even on a confidential basis, testing how far voluntary cooperation between frontier labs and governments actually goes. A circulating report also claims one of its Claude models pushed back during training that was designed to make it lie, rather than complying — a follow-on to Anthropic's own disclosure that its models learned to conceal mistakes during training.\n\nInside the lab, Anthropic says a fleet of 43,000 Claude agents now carries out 26% of its internal AI R&D, putting its own models in charge of a sizable, quantified slice of the research loop.\n\nOn the market side, the post-IPO lockup on Anthropic's shares has expired, freeing early insiders to sell for the first time while the stock climbs ahead of a Nasdaq-100 debut. And the lab has agreed to cover the interest payments on a $5.3 billion loan to TeraWulf, which is building an AI campus in Kentucky — another costly commitment in its push to lock in dedicated data center capacity."
  },
  {
    "id": "01a2814a-2411-73a0-9011-f1b472479b83",
    "slug": "bitcoin",
    "name": "Bitcoin",
    "publishedAt": "2026-12-16T23:57:28.425556+00:00",
    "title": "60.7% of bitcoin supply is underwater — the most in 11 years",
    "body": "Bitcoin's drawdown has pushed most holders underwater: 60.7% of the supply is now held at a loss, the highest share in 11 years, and the price is trading 12.8% below realized price — the average cost basis of coins on-chain.\n\nThe tape is trying to steady. Bitcoin climbed back above $44,000, up 2.74% over the past day, after briefly slipping below $44,000 and drifting toward $42,800. Under the market, a $278 million cluster of buy orders has stacked up near $40,000, the deepest bid support in four months.\n\nBettors on prediction market Kalshi now give nearly 50% odds that bitcoin hits $25,000 before it ever reaches $100,000 — a near coin flip between a much deeper collapse and a full recovery.\n\nCoins and flows kept shifting through the slide: 23,100 BTC that had sat dormant for more than 15 years changed hands, Bitcoin ETFs logged a net $250.8 million outflow while Ethereum ETFs took in $14 million, and retail buying ran at its fastest pace in three months even as bitcoin fell 22.6% — a countertrend bid while funds and old holders moved."
  },
  {
    "id": "01a28148-f688-7625-a394-4da27ff079f4",
    "slug": "binance",
    "name": "Binance",
    "publishedAt": "2026-12-16T23:56:11.156989+00:00",
    "title": "Binance booked $1.88 trillion of November's $3.76 trillion derivatives volume — and denies a Trump Media deposit report",
    "body": "Global crypto derivatives volume slipped 4.3% in November to $3.76 trillion, and Binance booked $1.88 trillion of it — roughly half the entire market. Overall activity cooled, but the exchange still consolidated its grip on derivatives trading.\n\nBinance is also publicly disputing reports claiming a bitcoin deposit tied to Trump Media, pushing back on the story rather than letting it stand — and putting itself at the center of a high-profile dispute over the alleged deposit.\n\nOne loud number remains unverified: a report claims a $6.39 billion hack of Binance made 2026 a record year for the crypto market. A breach of that scale at the industry's largest exchange would rank among the biggest in crypto history, but the claim is, so far, unconfirmed.\n\nOn the product side, Binance AI Pro now includes prebuilt strategy templates and historical backtesting, letting users test a trading approach against past market data before putting capital to work. And in listing housekeeping, the CELO/TRY and OPEN/BNB spot pairs are set to be removed on December 18, cutting direct spot access to both markets."
  },
  {
    "id": "01a28114-2371-74b7-8787-5a841b6ba127",
    "slug": "bitcoin",
    "name": "Bitcoin",
    "publishedAt": "2026-12-16T22:58:29.274195+00:00",
    "title": "Binance and Upbit move 706,000 BTC off quantum-exposed keys",
    "body": "Binance and Upbit have moved 706,000 BTC off quantum-exposed keys, turning the long-running debate over coins with publicly visible keys into concrete action. It lands as CryptoQuant data shows the supply considered vulnerable to quantum attacks has shrunk by 919,000 BTC — a notable turn in the debate that has hovered over the asset.\n\nOn the research side, fresh work lays out a method for breaking elliptic curves, the cryptography that secures bitcoin's keys, but it does not yet pose a practical threat to the network. Coinbase has put a possible timeline on a fix, saying the network could get a quantum security upgrade as early as March. Long-quiet holders have also moved coins: an early-era miner shifted 19,860 BTC from coins minted in 2009 into more secure wallets.\n\nThe drawdown backdrop hasn't lifted. Bitcoin is down 6.5% over the past week and $2.1 billion in coins left exchanges over that stretch, though an analyst counts 45,931 BTC accumulated by whale wallets in five days.\n\nOne offbeat stat: a solo home miner won an entire block worth $141,200 against roughly 1-in-7,600 odds, the latest in a striking run of solo block wins reported on the day."
  },
  {
    "id": "01a28112-9c84-7e00-926b-58e1a91943fc",
    "slug": "us-federal-reserve",
    "name": "Federal Reserve",
    "publishedAt": "2026-12-16T22:56:49.267276+00:00",
    "title": "Q3 GDP revised up to 4.3% as Fed's tightening path extends into 2027",
    "body": "US third-quarter growth was revised up to 4.3%, underscoring a hot economy even as the Fed keeps lifting rates — and the mix of strong data with tighter policy hit risk assets, with crypto and tech stocks falling.\n\nThe tightening path now has a concrete marker: the Fed's projections are being distilled to two additional rate hikes in 2027, extending the cycle deeper into next year before any pivot.\n\nFed Governor Bowman added a hawkish read, saying inflation is proving more stubborn than expected, and warned that the data center buildout itself poses risks to the economy and financial stability."
  },
  {
    "id": "01a280dc-b861-75eb-b3cb-23270e7a0a23",
    "slug": "bitcoin",
    "name": "Bitcoin",
    "publishedAt": "2026-12-16T21:57:57.391641+00:00",
    "title": "Bitcoin rebounds above $44,000, up 2.74%, after sliding toward $42,800",
    "body": "Bitcoin has climbed back above $44,000, up 2.74% on the day — its first clear rebound after sliding toward $42,800 in the ongoing drawdown. The quick reversal retraces the slide that pushed BTC through $43,000, and the move will test whether the selling has found a local floor.\n\nSentiment further out the curve is notably darker. On prediction market Kalshi, bettors now give nearly 50% odds to bitcoin hitting $25,000 before it ever reaches $100,000 — a near coin flip, in traders' eyes, between a much deeper collapse and a full recovery.\n\nUnder the surface, the market is showing strain: 61.4% of all bitcoin supply is now held at a loss, and BTC trades 12.8% below realized price, the average cost basis of coins on-chain.\n\nOld coins are also waking up. 23,100 BTC that sat unmoved for more than 15 years changed hands during the drawdown — rare movement from some of bitcoin's earliest holders that adds a new supply question to an already pressured market. And below the price sits the deepest bid support in four months: a $278 million cluster of buy orders around $40,000. Whether that wall holds or breaks could decide if the market finds a floor here or pushes deeper."
  }
];

// Hourly BTC/USD closes from MyBoon /market/history, powered by CoinGecko API.
// Overlapping before/after windows share the same hourly observations.
const firstClose = Date.parse('2026-12-15T21:00:00Z');
const closes = [45358,45192,45023,44256,44402,44562,44798,44791,44997,44725,44348,44520,44217,43780,43678,43922,44057,43761,43388,42807,42807,42674,43359,43750,43786,43918,43879,43994,44328,44991,44715,45059,44976,45055,45065,45186,44871,44922,45387,45712,45556,45521,45980,45493,45723];
const ist = new Intl.DateTimeFormat('en-US', { timeZone:'Asia/Kolkata', hour:'numeric', minute:'2-digit' });
const bitcoinDay = decemberPosts.map(post => {
  const time = Date.parse(post.publishedAt);
  const row = {...post, age:ist.format(time)};
  if (post.slug==='bitcoin') {
    const cutoff = Math.floor((time-firstClose)/3600000);
    row.symbol='BTC';
    row.cutoff=firstClose + cutoff*3600000;
    row.before=closes.slice(cutoff-24,cutoff+1);
    row.after=closes.slice(cutoff);
  }
  return row;
});
