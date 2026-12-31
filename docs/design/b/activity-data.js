// Public MyBoon API responses captured on 31 Dec 2026. Each source keeps its own timestamp.
// GET /market/activity/timeline, /market/token-heatmap?interval=24h and /market/indicators/sentiment.
// The ETF endpoint returned 503 and supplies no sample in this study.
window.bActivity = {
  "sentiment": {
    "provider": "CoinGecko",
    "attribution": "Data by Coingecko API",
    "scope": "Global crypto market",
    "asOf": "2026-12-30T00:00:00.000Z",
    "updatedAt": "2026-12-31T14:11:24.597Z",
    "stale": false,
    "items": [
      {
        "observedAt": "2026-12-30T00:00:00.000Z",
        "classification": "Extreme fear",
        "value": 28,
        "scale": "0–100",
        "priorChange": 8
      }
    ]
  },
  "timeline": {
    "items": [
      {
        "id": "sectors_1798726284927",
        "signal": "sectors_DeFi",
        "kind": "sectors",
        "observedAt": "2026-12-31T14:11:24.927Z",
        "headline": "DeFi leads turnover in the Solana sample",
        "window": "24h",
        "subject": "Solana · 21 sampled pools",
        "metric": {
          "label": "DeFi turnover",
          "unit": "usd",
          "value": 14405809.440998565
        },
        "sectors": [
          {
            "categoryId": "defi",
            "name": "DeFi",
            "volumeUsd": 14405809.440998565
          },
          {
            "categoryId": "ai",
            "name": "AI",
            "volumeUsd": 3523522.780030431
          },
          {
            "categoryId": "meme",
            "name": "Memecoins",
            "volumeUsd": 2189160.189847229
          }
        ],
        "facts": [
          {
            "label": "MM/SOL · PumpSwap",
            "value": "$3.72M",
            "mint": "7LpRAe2eSVZeEtJkFJafofWxBL6w5Jt8ZqSLKey8pump"
          },
          {
            "label": "MAGMA/SOL · raydium-clmm",
            "value": "$3.24M",
            "mint": "CLE7fSR5n4h9JL1Duc4aS5SZFSXmp9XJotMyAe5KZAu3"
          },
          {
            "label": "MAGMA/USDC · raydium-clmm",
            "value": "$2.99M",
            "mint": "J87uySct74gjjmu6Tg86rpLmYPMaQZVXYYWHsxjVna2u"
          },
          {
            "label": "MET/SOL · meteora",
            "value": "$1.26M",
            "mint": "METvsvVRapdj9cFLzq4Tr43xK4tAjQfwX76z3n6mWQL"
          },
          {
            "label": "MAGMA/SOL · raydium-clmm",
            "value": "$1.17M",
            "mint": "GJVyeEsfgXhLMRAJVfRNVXyeqGBm5XdPb5S478i9A46K"
          },
          {
            "label": "MET/SOL · meteora",
            "value": "$1.1M",
            "mint": "METvsvVRapdj9cFLzq4Tr43xK4tAjQfwX76z3n6mWQL"
          },
          {
            "label": "STONK/SOL · meteora",
            "value": "$936.78K",
            "mint": "6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx"
          }
        ],
        "summary": "Across the sampled sectors, $20.12M changed hands. Overlapping pools count once in that total. The breakdown below covers DeFi.",
        "coverage": "Solana pools among the first 20 global pools by turnover in each tracked sector. Missing values are excluded. These are sample totals.",
        "attribution": "Data by Coingecko API"
      },
      {
        "id": "search_F5unn2bLmvsvYVCtgT9Qbnw2fDam1rZ1cTYHawkLN95P_1798726284748",
        "signal": "search_F5unn2bLmvsvYVCtgT9Qbnw2fDam1rZ1cTYHawkLN95P",
        "kind": "discovery",
        "observedAt": "2026-12-31T14:11:24.748Z",
        "mint": "GLcWAav7RkCSppapEqaAe2r9WReYb4k2ZuuWsS7Xpump",
        "quoteMint": "So11111111111111111111111111111111111111112",
        "dex": "pumpswap",
        "pool": "F5unn2bLmvsvYVCtgT9Qbnw2fDam1rZ1cTYHawkLN95P",
        "symbol": "PRIME",
        "subject": "PumpSwap · PRIME/SOL",
        "window": "Search snapshot",
        "headline": "PRIME/SOL ranks #5 in pool searches",
        "metric": {
          "label": "Search rank",
          "value": 5,
          "unit": "rank"
        },
        "summary": "Traders exchanged $6.43K in this pool over the last day. Turnover includes both buying and selling.",
        "coverage": "Searches across all networks at observation time. Rank and turnover measure different things.",
        "attribution": "Data by Coingecko API",
        "facts": [
          {
            "label": "Cross-network search rank",
            "value": "#5"
          },
          {
            "label": "Turnover · 24h",
            "value": "$6.43K"
          },
          {
            "label": "Liquidity",
            "value": "$9.98K"
          },
          {
            "label": "Pool created",
            "value": "2026-12-29"
          }
        ]
      },
      {
        "id": "trending-8hQmHW8rAgQ9DfkQGJVr7qTr9WgAUG5MazYw3963phL8-1798726284706",
        "signal": "trending-8hQmHW8rAgQ9DfkQGJVr7qTr9WgAUG5MazYw3963phL8",
        "kind": "discovery",
        "pool": "8hQmHW8rAgQ9DfkQGJVr7qTr9WgAUG5MazYw3963phL8",
        "mint": "kYviW4zcJdkZ4ChbCurxr1aZPKCtSgWwLgqceqjpump",
        "quoteMint": "So11111111111111111111111111111111111111112",
        "dex": "pumpswap",
        "symbol": "AINN",
        "observedAt": "2026-12-31T14:11:24.706Z",
        "subject": "PumpSwap · Solana",
        "window": "24h",
        "headline": "AINN/SOL ranks #2 among trending Solana pools",
        "metric": {
          "label": "24h turnover",
          "value": 4191452.99056176,
          "unit": "usd"
        },
        "summary": "CoinGecko ranks this pool in its Solana trending list. Search interest is measured separately.",
        "coverage": "Solana · first page of trending pools",
        "facts": [
          {
            "label": "Snapshot",
            "value": "2026-12-31T14:11:24.706Z"
          },
          {
            "label": "Trending rank",
            "value": "#2"
          },
          {
            "label": "Pool opened",
            "value": "2026-12-30T04:45:50.000Z"
          },
          {
            "label": "Liquidity",
            "value": "$104.22K"
          },
          {
            "label": "Turnover · 24h",
            "value": "$4.19M"
          }
        ],
        "attribution": "Data by Coingecko API"
      },
      {
        "id": "new-Q6ptVET6XihejFTV6bYaph9M6jEU9ykhGyfWTZptbKJ-1798726267000",
        "signal": "new-Q6ptVET6XihejFTV6bYaph9M6jEU9ykhGyfWTZptbKJ",
        "kind": "discovery",
        "pool": "Q6ptVET6XihejFTV6bYaph9M6jEU9ykhGyfWTZptbKJ",
        "mint": "rVmKGZHXkAcscFKp3EKe6ehDsn9uNmbeE9EtgHspump",
        "quoteMint": "So11111111111111111111111111111111111111112",
        "dex": "pumpswap",
        "symbol": "P27",
        "observedAt": "2026-12-31T14:11:07.000Z",
        "subject": "PumpSwap · Solana",
        "window": "Since open",
        "headline": "A new P27/SOL pool opens on PumpSwap",
        "metric": {
          "label": "Liquidity",
          "value": 760018.84453,
          "unit": "usd"
        },
        "summary": "The opening date belongs to the pool. The tokens may have traded elsewhere before it opened.",
        "coverage": "Solana · first page of new pools",
        "facts": [
          {
            "label": "Snapshot",
            "value": "2026-12-31T14:11:24.686Z"
          },
          {
            "label": "Pool opened",
            "value": "2026-12-31T14:11:07.000Z"
          },
          {
            "label": "Liquidity",
            "value": "$760.02K"
          },
          {
            "label": "Turnover since open",
            "value": "$25.31K"
          }
        ],
        "attribution": "Data by Coingecko API"
      },
      {
        "id": "search_F5unn2bLmvsvYVCtgT9Qbnw2fDam1rZ1cTYHawkLN95P_1798694634325",
        "signal": "search_F5unn2bLmvsvYVCtgT9Qbnw2fDam1rZ1cTYHawkLN95P",
        "kind": "discovery",
        "observedAt": "2026-12-31T05:23:54.325Z",
        "mint": "GLcWAav7RkCSppapEqaAe2r9WReYb4k2ZuuWsS7Xpump",
        "quoteMint": "So11111111111111111111111111111111111111112",
        "dex": "pumpswap",
        "pool": "F5unn2bLmvsvYVCtgT9Qbnw2fDam1rZ1cTYHawkLN95P",
        "symbol": "PRIME",
        "subject": "PumpSwap · PRIME/SOL",
        "window": "Search snapshot",
        "headline": "PRIME/SOL ranks #5 in pool searches",
        "metric": {
          "label": "Search rank",
          "value": 5,
          "unit": "rank"
        },
        "summary": "Traders exchanged $25.62K in this pool over the last day. Turnover includes both buying and selling.",
        "coverage": "Searches across all networks at observation time. Rank and turnover measure different things.",
        "attribution": "Data by Coingecko API",
        "facts": [
          {
            "label": "Cross-network search rank",
            "value": "#5"
          },
          {
            "label": "Turnover · 24h",
            "value": "$25.62K"
          },
          {
            "label": "Liquidity",
            "value": "$10.32K"
          },
          {
            "label": "Pool created",
            "value": "2026-12-29"
          }
        ]
      },
      {
        "id": "sectors_1798694634157",
        "signal": "sectors_DeFi",
        "kind": "sectors",
        "observedAt": "2026-12-31T05:23:54.157Z",
        "headline": "DeFi leads turnover in the Solana sample",
        "window": "24h",
        "subject": "Solana · 21 sampled pools",
        "metric": {
          "label": "DeFi turnover",
          "unit": "usd",
          "value": 14178930.3418477
        },
        "sectors": [
          {
            "categoryId": "defi",
            "name": "DeFi",
            "volumeUsd": 14178930.3418477
          },
          {
            "categoryId": "ai",
            "name": "AI",
            "volumeUsd": 4142701.0509001673
          },
          {
            "categoryId": "meme",
            "name": "Memecoins",
            "volumeUsd": 1251501.268373576
          }
        ],
        "facts": [
          {
            "label": "MM/SOL · PumpSwap",
            "value": "$3.85M",
            "mint": "7LpRAe2eSVZeEtJkFJafofWxBL6w5Jt8ZqSLKey8pump"
          },
          {
            "label": "MAGMA/USDC · raydium-clmm",
            "value": "$2.37M",
            "mint": "J87uySct74gjjmu6Tg86rpLmYPMaQZVXYYWHsxjVna2u"
          },
          {
            "label": "MAGMA/SOL · raydium-clmm",
            "value": "$1.91M",
            "mint": "CLE7fSR5n4h9JL1Duc4aS5SZFSXmp9XJotMyAe5KZAu3"
          },
          {
            "label": "STONK/SOL · meteora",
            "value": "$1.36M",
            "mint": "6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx"
          },
          {
            "label": "MAGMA/SOL · raydium-clmm",
            "value": "$1.28M",
            "mint": "GJVyeEsfgXhLMRAJVfRNVXyeqGBm5XdPb5S478i9A46K"
          },
          {
            "label": "STONK/SOL · orca",
            "value": "$1.27M",
            "mint": "6GmAFSYs4gk3FDao5FzzySQpPZaWsa4rUJHacpMpUNgx"
          },
          {
            "label": "MET/SOL · meteora",
            "value": "$1.21M",
            "mint": "METvsvVRapdj9cFLzq4Tr43xK4tAjQfwX76z3n6mWQL"
          },
          {
            "label": "PCM/SOL · PumpSwap",
            "value": "$919.1K",
            "mint": "2yNFmsZHuBs2brYfTiuwmsGdkpAdevrKGw3ABvoEsSHX"
          }
        ],
        "summary": "Across the sampled sectors, $19.57M changed hands. Overlapping pools count once in that total. The breakdown below covers DeFi.",
        "coverage": "Solana pools among the first 20 global pools by turnover in each tracked sector. Missing values are excluded. These are sample totals.",
        "attribution": "Data by Coingecko API"
      },
      {
        "id": "sentiment_2026-12-30",
        "signal": "sentiment_2026-12-30",
        "kind": "macro",
        "observedAt": "2026-12-31T00:00:00.000Z",
        "headline": "Fear & Greed rises 8 points",
        "subject": "Global crypto market",
        "window": "Daily",
        "metric": {
          "label": "Fear & Greed",
          "value": 28,
          "unit": "score"
        },
        "summary": "The global index moved from 20 to 28 in one day.",
        "coverage": "Global daily observation for 2026-12-30 UTC. The index spans extreme fear (0) to extreme greed (100).",
        "facts": [
          {
            "label": "Previous day",
            "value": "20"
          },
          {
            "label": "Daily change",
            "value": "+8"
          }
        ],
        "attribution": "Data by Coingecko API"
      }
    ],
    "nextCursor": null,
    "asOf": "2026-12-31T14:11:25.541Z",
    "partial": false
  },
  "heatmap": {
    "chain": "solana",
    "source": "coingecko",
    "limit": 20,
    "interval": "24h",
    "scope": "Solana trending pool base tokens",
    "attribution": "Data by Coingecko API",
    "nextRefreshAt": null,
    "tokens": [
      {
        "address": "A7bdiYdS5GjqGFtxf17ppRHtDKPkkRqbKtR27dxvQXaS",
        "symbol": "ZEC",
        "name": "Zcash",
        "volumeUsd": 29327144.2610939,
        "volumeScope": "token",
        "priceChangePct": 11.12,
        "changeScope": "top pool",
        "priceUsd": 1066.1631318693,
        "marketCapUsd": 103545852.889232,
        "liquidityUsd": 4728314.366294345
      },
      {
        "address": "6n4ev4EuFt4E782kJm4kg4D1ENVJmPCzwSA9WiqaGrHh",
        "symbol": "Max",
        "name": "Pope Leo XIV Dog",
        "volumeUsd": 6884866.64960401,
        "volumeScope": "token",
        "priceChangePct": 26.707,
        "changeScope": "top pool",
        "priceUsd": 0.004116545484,
        "marketCapUsd": null,
        "liquidityUsd": 122811.87224269897
      },
      {
        "address": "6Hk8DBCo4XBVBVQSCcLEDZfTqU6bRdP6GxL5pVtVpump",
        "symbol": "faucet",
        "name": "self-replicating faucet",
        "volumeUsd": 6054908.99874742,
        "volumeScope": "token",
        "priceChangePct": 1817.477,
        "changeScope": "top pool",
        "priceUsd": 0.0004706752018,
        "marketCapUsd": null,
        "liquidityUsd": 46762.23967252504
      },
      {
        "address": "kYviW4zcJdkZ4ChbCurxr1aZPKCtSgWwLgqceqjpump",
        "symbol": "AINN",
        "name": "AI News Network",
        "volumeUsd": 6044656.80577425,
        "volumeScope": "token",
        "priceChangePct": 107.342,
        "changeScope": "top pool",
        "priceUsd": 0.001554911839,
        "marketCapUsd": 1502248.84842279,
        "liquidityUsd": 71260.13220922583
      },
      {
        "address": "7GCihgDB8fe6KNjn2MYtkzZcRjQy3t9GHdC8uHYmW2hr",
        "symbol": "POPCAT",
        "name": "POPCAT",
        "volumeUsd": 5748291.76884979,
        "volumeScope": "token",
        "priceChangePct": 6.604,
        "changeScope": "top pool",
        "priceUsd": 0.02560067699,
        "marketCapUsd": 25088117.3843623,
        "liquidityUsd": 4125265.5258734133
      },
      {
        "address": "7LpRAe2eSVZeEtJkFJafofWxBL6w5Jt8ZqSLKey8pump",
        "symbol": "MM",
        "name": "Market Maker",
        "volumeUsd": 4929261.15813736,
        "volumeScope": "token",
        "priceChangePct": 79.603,
        "changeScope": "top pool",
        "priceUsd": 0.000147083174,
        "marketCapUsd": null,
        "liquidityUsd": 16711.875544786155
      },
      {
        "address": "Acz33FxfQW3FVQepu2S9rtVQP8i7XDLU8VYUqDRzmHB6",
        "symbol": "YUTO",
        "name": "YUTOCOIN",
        "volumeUsd": 4239844.40432285,
        "volumeScope": "token",
        "priceChangePct": 7.35,
        "changeScope": "top pool",
        "priceUsd": 0.0000276352499,
        "marketCapUsd": null,
        "liquidityUsd": 8098.962239444571
      },
      {
        "address": "3dCmpCZN7SZPenzih9JaR7x5kHJ8Qkmhndrm6zxYpump",
        "symbol": "RAT",
        "name": "rat-sdk",
        "volumeUsd": 2727990.02677024,
        "volumeScope": "token",
        "priceChangePct": 282.789,
        "changeScope": "top pool",
        "priceUsd": 0.00009285050927,
        "marketCapUsd": null,
        "liquidityUsd": 12125.211279474104
      },
      {
        "address": "2ALBRvXAjbbSjC8YgfRq117jDUFrvqoajuxgbGQ8pump",
        "symbol": "PNN",
        "name": "Pixel News Network",
        "volumeUsd": 2606464.44193875,
        "volumeScope": "token",
        "priceChangePct": 74.624,
        "changeScope": "top pool",
        "priceUsd": 0.0000430324339,
        "marketCapUsd": null,
        "liquidityUsd": 7610.750807375633
      },
      {
        "address": "8LfGm2V7n27JRxdNuJsWoWJxHCwtDGZUxU3SU1wpump",
        "symbol": "2027",
        "name": "Live Until 2027",
        "volumeUsd": 2475504.16890203,
        "volumeScope": "token",
        "priceChangePct": -3.031,
        "changeScope": "top pool",
        "priceUsd": 0.0008575770991,
        "marketCapUsd": 824234.492613035,
        "liquidityUsd": 64415.27074878216
      },
      {
        "address": "9D1vMKCHxfQBju7bqTCMuYQTetGdkRZT4NZ3buHUpump",
        "symbol": "SIR",
        "name": "Self-Improving Replicator",
        "volumeUsd": 2065740.43065535,
        "volumeScope": "token",
        "priceChangePct": 4260.882,
        "changeScope": "top pool",
        "priceUsd": 0.0003781490278,
        "marketCapUsd": null,
        "liquidityUsd": 28334.050619087502
      },
      {
        "address": "Dz9mQ9NzkBcCsuGPFJ3r1bS4wgqKMHBPiVuniW8Mbonk",
        "symbol": "USELESS",
        "name": "USELESS COIN",
        "volumeUsd": 1860197.53589239,
        "volumeScope": "token",
        "priceChangePct": 3.913,
        "changeScope": "top pool",
        "priceUsd": 0.1183783964,
        "marketCapUsd": 118371336.594501,
        "liquidityUsd": 2522012.315331961
      },
      {
        "address": "9Dhqtqn6CbMobNBcEZVDD6MUNJjsxdx4RNrtKWAUSoLC",
        "symbol": "SOLC",
        "name": "Solana Classic",
        "volumeUsd": 1222891.91245062,
        "volumeScope": "token",
        "priceChangePct": 28.343,
        "changeScope": "top pool",
        "priceUsd": 0.001617528552,
        "marketCapUsd": null,
        "liquidityUsd": 155570.53732642968
      },
      {
        "address": "FeMbDoX7R1Psc4GEcvJdsbNbZA3bfztcyDCatJVJpump",
        "symbol": "three",
        "name": "three.ws",
        "volumeUsd": 891220.615346272,
        "volumeScope": "token",
        "priceChangePct": 61.235,
        "changeScope": "top pool",
        "priceUsd": 0.00138476649,
        "marketCapUsd": 1380059.48833361,
        "liquidityUsd": 128343.7062466476
      },
      {
        "address": "5UUH9RTDiSpq6HKS6bp4NdU9PNJpXRXuiw6ShBTBhgH2",
        "symbol": "TROLL",
        "name": "TROLL",
        "volumeUsd": 702494.385615117,
        "volumeScope": "token",
        "priceChangePct": -1.359,
        "changeScope": "top pool",
        "priceUsd": 0.02891803096,
        "marketCapUsd": 28881654.6133328,
        "liquidityUsd": 1223470.1575163226
      },
      {
        "address": "2j5SaS7xy776qCBpyPQbZjyQSAtKiFgrwjfErthnW2ZM",
        "symbol": "CLAUDIA",
        "name": "Claudia",
        "volumeUsd": 559874.724301259,
        "volumeScope": "token",
        "priceChangePct": -4.87,
        "changeScope": "top pool",
        "priceUsd": 0.006901553615,
        "marketCapUsd": 6523417.65407003,
        "liquidityUsd": 332653.0787337667
      },
      {
        "address": "5yC9BM8KUsJTPbWPLfA2N8qH1s9V8DQ3Vcw1G6Jdpump",
        "symbol": "AgenC",
        "name": "AgenC",
        "volumeUsd": 513977.886099492,
        "volumeScope": "token",
        "priceChangePct": -8.313,
        "changeScope": "top pool",
        "priceUsd": 0.002323495604,
        "marketCapUsd": 2321318.99029908,
        "liquidityUsd": 194510.15637853643
      },
      {
        "address": "NV2RYH954cTJ3ckFUpvfqaQXU4ARqqDH3562nFSpump",
        "symbol": "Punch",
        "name": "パンチ",
        "volumeUsd": 429101.841257448,
        "volumeScope": "token",
        "priceChangePct": 26.208,
        "changeScope": "top pool",
        "priceUsd": 0.001072225892,
        "marketCapUsd": 1071853.05119786,
        "liquidityUsd": 258149.1634065434
      },
      {
        "address": "GHichsGq8aPnqJyz6Jp1ASTK4PNLpB5KrD6XrfDjpump",
        "symbol": "$1",
        "name": "just buy $1 worth of this coin",
        "volumeUsd": 292701.822201125,
        "volumeScope": "token",
        "priceChangePct": 55.413,
        "changeScope": "top pool",
        "priceUsd": 0.001371828618,
        "marketCapUsd": 1371744.726041,
        "liquidityUsd": 256730.25903692388
      },
      {
        "address": "GLcWAav7RkCSppapEqaAe2r9WReYb4k2ZuuWsS7Xpump",
        "symbol": "PRIME",
        "name": "PRIME",
        "volumeUsd": 6403.9281347814,
        "volumeScope": "token",
        "priceChangePct": 12.525,
        "changeScope": "top pool",
        "priceUsd": 0.00002788684222,
        "marketCapUsd": null,
        "liquidityUsd": 5524.76574437734
      }
    ],
    "stale": false,
    "partial": false,
    "fetchedAt": "2026-12-31T14:15:23.752Z",
    "status": "ready"
  }
}

// First pages from GET /market/discovery/solana/{pool}/liquidity?eventId={id}.
// Keyed by event ID. Only the public movement fields used by Activity are retained.
window.bActivityLiquidity = {
  "search_F5unn2bLmvsvYVCtgT9Qbnw2fDam1rZ1cTYHawkLN95P_1798726284748": {
    "scope": "solana",
    "coverage": "page",
    "asOf": "2026-12-31T14:30:24.708Z",
    "attribution": "Data by Coingecko API",
    "nextCursor": null,
    "items": []
  },
  "trending-8hQmHW8rAgQ9DfkQGJVr7qTr9WgAUG5MazYw3963phL8-1798726284706": {
    "scope": "solana",
    "coverage": "page",
    "asOf": "2026-12-31T14:30:19.951Z",
    "attribution": "Data by Coingecko API",
    "nextCursor": null,
    "items": [
      {
        "id": "solana_488144658_3mkXZJQ4kEK7zTNUaRSnQhjPQWWkK4rYH7xmTUa5okYgYD7ZdmsUES9PWKiYK782bG7nSCJPtYeSpVuwNKwpyNah_10_1798709499",
        "kind": "remove",
        "observedAt": "2026-12-31T09:31:39Z",
        "volumeUsd": 1.0564019771185034
      },
      {
        "id": "solana_488121460_5XXsp9Gdqjz9WLq1sa57X9WfnZHro6E9NqsdKoGp7gk4NKk74V75H1hzU59A6ha4ZcMZuHVcEZco4tJzYzx4GZ4v_40_1798704478",
        "kind": "add",
        "observedAt": "2026-12-31T08:07:58Z",
        "volumeUsd": 1.2224973984495136
      },
      {
        "id": "solana_488030498_4TYYdvhvichbaUbnwZMTLpvC9vJ9fFRFSXNqnRDzi7RkLfuaCJMWLBEAUegjZpxgwCoz8nKhwTv49M4B9sxNc175_10_1798684826",
        "kind": "remove",
        "observedAt": "2026-12-31T02:40:26Z",
        "volumeUsd": 2.000874885191617
      },
      {
        "id": "solana_487963809_285ERctS3F1cTkwNA9SSnyB58SshZqusfzwTbZdQXPrPXi8U6ti8FW76B5gTZ2VTWEfHnoA6Vfh3tVfW1FNVh2Kk_40_1798670397",
        "kind": "add",
        "observedAt": "2026-12-30T22:39:57Z",
        "volumeUsd": 1.1398609915959217
      },
      {
        "id": "solana_487906610_3uLfFnEktx8o46ZWRG18Uh9aPLHR7cP6jthu4AKhGd8QY2hKTYVyMGF2CVhtmw5Nn7bY97PsHF4sAdGZUMPEBaMv_10_1798658009",
        "kind": "remove",
        "observedAt": "2026-12-30T19:13:29Z",
        "volumeUsd": 0.9823297851684276
      },
      {
        "id": "solana_487901946_2UQcKuxDot55uZuFm9TNNYH9uPfum8FVuhfeT7zuUYyVpSHzWbWj6TBFTsiDLfsDtThMkv9TW7GfvQ58Kp6wDgnt_40_1798656993",
        "kind": "add",
        "observedAt": "2026-12-30T18:56:33Z",
        "volumeUsd": 1.139424483242531
      },
      {
        "id": "solana_487823800_4ZefxyJuiostmk71mCn498UD9D4smtGqhuCPytgpGncCXrBM2VqYK7qs61pikpg7CRgYfSPX3FNLSq3bycnPdWK3_10_1798640073",
        "kind": "remove",
        "observedAt": "2026-12-30T14:14:33Z",
        "volumeUsd": 1.0204471548474006
      },
      {
        "id": "solana_487797950_4aenQAeF8LCzPz4KWw1xqaLkFrqU21k1Asue2EY1GGzSNC3beiDhVzRRLRXqFvuhnViyZUrNyXPBtsLye3S23JGz_40_1798634484",
        "kind": "add",
        "observedAt": "2026-12-30T12:41:24Z",
        "volumeUsd": 1.2225771357449404
      }
    ]
  },
  "new-Q6ptVET6XihejFTV6bYaph9M6jEU9ykhGyfWTZptbKJ-1798726267000": {
    "scope": "solana",
    "coverage": "page",
    "asOf": "2026-12-31T14:30:25.254Z",
    "attribution": "Data by Coingecko API",
    "nextCursor": "f0ce873a-5c81-4a5a-86c7-7c656a7ae627",
    "items": [
      {
        "id": "solana_488223173_5xHN591rGMP5RhSeR6JLrJXE9eiietNgbAFi7pbbFhUAb2MjW1BMFXRNYNwhAsHhcv8ph7bicHR1zE5D7dVMvDwL_20_1798726464",
        "kind": "remove",
        "observedAt": "2026-12-31T14:14:24Z",
        "volumeUsd": 24.128034946554884
      },
      {
        "id": "solana_488223169_2MvNyvex4aEszg7hUEZp3Zf8e5LvQdaaAjbLNZdqf1HawYNYhyHZ2oc6wA1aaLepoNuLKCwoa1qmap1DC7nCrnhr_40_1798726463",
        "kind": "remove",
        "observedAt": "2026-12-31T14:14:23Z",
        "volumeUsd": 34.311871256659046
      },
      {
        "id": "solana_488223166_3X1XdfHJQ99Yi7oKSWZXR7KBieb6teu6RoCZJE5Pai2KgW9SC1jtVMcw7xBCDDMcSqLPvSFQP2aCYZ7VJ7XTf74p_40_1798726463",
        "kind": "remove",
        "observedAt": "2026-12-31T14:14:23Z",
        "volumeUsd": 26.432377260089787
      },
      {
        "id": "solana_488223164_5FiSyGNH9GUKKrGrTtgtcDq5o7JRm6BWmaCHHNGgtqvczMX2BKDLyvVHDKA7dkuHyQxWp1YpuDxkpGfR5LoJjAxs_40_1798726462",
        "kind": "remove",
        "observedAt": "2026-12-31T14:14:22Z",
        "volumeUsd": 144.26520508400753
      },
      {
        "id": "solana_488223163_5mMkr2cVvbchVKi6dZSSmTTQyWKrdZMmgY2uk8fhcvA2wXTDQYyaAE8oh7Xvfi1ef5z56pm3aTD5gYJ16bydskyu_40_1798726462",
        "kind": "remove",
        "observedAt": "2026-12-31T14:14:22Z",
        "volumeUsd": 98.8878160655979
      },
      {
        "id": "solana_488223163_5dFfNwkoUBTQALnXCsF7gN11H5d53xEqikX8uNEAqeZufRqnaMGDL8EKpknQDLdi6GL4uNxW3FtUHyHSaNVGK5a3_10_1798726462",
        "kind": "remove",
        "observedAt": "2026-12-31T14:14:22Z",
        "volumeUsd": 33.505012563314175
      },
      {
        "id": "solana_488223162_4SW2rW9SiEDog5SYYzbTjf9kjdWVrZS5hsN69h6ZfbrhrP3asUCD7mVBfYBFAEK97fTJyLyAujscMAMqw3UWMqm1_20_1798726462",
        "kind": "remove",
        "observedAt": "2026-12-31T14:14:22Z",
        "volumeUsd": 1920.0918301335416
      },
      {
        "id": "solana_488223162_2ojpCvf2W6wQrJ1uEDgw3fmL9bdfWG9EUWvGTaH2jpQjf88ekMxzZ4Ni36368NdiyXXQddE6LW7XXr7Chio7a4gz_30_1798726462",
        "kind": "remove",
        "observedAt": "2026-12-31T14:14:22Z",
        "volumeUsd": 6.687858489601004
      },
      {
        "id": "solana_488223162_2cztXW2X5rfUR9ZxAQ51C9SvVGXAH59m4PRexwZMrWyVnCKZsZrumRfnv3WK6N6mRAYcoRMp2TGaZAUZP8rnUhcN_20_1798726462",
        "kind": "remove",
        "observedAt": "2026-12-31T14:14:22Z",
        "volumeUsd": 809.8399103941789
      },
      {
        "id": "solana_488223161_5tvKWTCxvfFzt9wVHwCPNSXyanrn5ViXgEZsp1L4dGDwQeKqqopSLDB1hrg49bJUnvm7BDTSUUTUGcjivZQTNshj_20_1798726462",
        "kind": "remove",
        "observedAt": "2026-12-31T14:14:22Z",
        "volumeUsd": 953.9059171384454
      },
      {
        "id": "solana_488223161_4rWcQnFkkKLp9Pq3L85kurypHw1KGLFsYG5KuzjB8Abd37WfsqCSsK65g587xTcTdzorGzuqzekuoxtFZUjPXHHL_30_1798726462",
        "kind": "remove",
        "observedAt": "2026-12-31T14:14:22Z",
        "volumeUsd": 824291.8635238502
      },
      {
        "id": "solana_488223161_4joMsD96MArEXqYvq5rLHU6j6jLwzfjCd5aEmyPJdKY5xWZemFJFmySzq3Z71B4M1c96tGdsyevxThy4iDGQgQLK_20_1798726462",
        "kind": "remove",
        "observedAt": "2026-12-31T14:14:22Z",
        "volumeUsd": 948.061540538475
      },
      {
        "id": "solana_488223161_2iNwpGVpJPXPWA3QAtQ7H2x6GYCxXgm3hfCCwmek9u5Kzu6cdvYGqMppiYwdhMWRS3E42dfrASiWgjibTXHdYcLv_20_1798726462",
        "kind": "remove",
        "observedAt": "2026-12-31T14:14:22Z",
        "volumeUsd": 799.4493962294804
      },
      {
        "id": "solana_488222490_2uQPh64qSvYkwTcdAembvEuhczoPG3gTAUA4rCY4XPAbhWwGvi9BZdERLYyb6WzdA1wtMDTCdoExdNph4QkPhMBv_40_1798726316",
        "kind": "add",
        "observedAt": "2026-12-31T14:11:56Z",
        "volumeUsd": 752.6715876058151
      },
      {
        "id": "solana_488222429_Etb8GsGBRqJAp744fb4GsWa6F7gAZorYajvreNU8rjZz4yPkn4Fj2Fhft7MQeHZpwbeG5eLtWR1UvsuYdgmMN6t_90_1798726302",
        "kind": "add",
        "observedAt": "2026-12-31T14:11:42Z",
        "volumeUsd": 6.22591206033547
      },
      {
        "id": "solana_488222414_65JV8CUNcsfwS7vNrspRbjPPkXheU2S4KbNEaAuNiLA37F6c7P1LDGzyxCrxpQMMQW9SR8hto3MEH85LDJTvG6Pn_40_1798726299",
        "kind": "add",
        "observedAt": "2026-12-31T14:11:39Z",
        "volumeUsd": 751.9884175151931
      },
      {
        "id": "solana_488222308_4R53RM3usx95psAFKC4wCZmB75xzjshkS9EZKwyVHYA5Dr6xbX46msnEntQC5PkE9FcRFp7YUrrZgXE49QGbch3z_20_1798726277",
        "kind": "remove",
        "observedAt": "2026-12-31T14:11:17Z",
        "volumeUsd": 94.06680091076699
      },
      {
        "id": "solana_488222308_3rmRogfASiT4yzW7ivCab7DEgbMx2XcKS4Bwn1eD16JXqyVpnnTUrhhsaCE66Fn6VM2geGP6JigKaGXQibKCeXAD_20_1798726277",
        "kind": "remove",
        "observedAt": "2026-12-31T14:11:17Z",
        "volumeUsd": 107.56919716243738
      },
      {
        "id": "solana_488222307_5JGVvmDhjXpcpf3UWghmLsBvAJuoWhf55rUMgFPa3EioAtMSsXF6wnGJP755F5KDCeBUaLUKj8GKcCWb1LkdjjWe_20_1798726276",
        "kind": "remove",
        "observedAt": "2026-12-31T14:11:16Z",
        "volumeUsd": 99.7722962089767
      },
      {
        "id": "solana_488222306_oFgk7RHfkBDkceZbGBGJCqFhkhSVuRJmSXQzJUVotda24k1MajusSXNE5CYjx8e5WAp4kD3hG1PgdBhB5CDTi3W_30_1798726276",
        "kind": "remove",
        "observedAt": "2026-12-31T14:11:16Z",
        "volumeUsd": 15.525888146103606
      }
    ]
  },
  "search_F5unn2bLmvsvYVCtgT9Qbnw2fDam1rZ1cTYHawkLN95P_1798694634325": {
    "scope": "solana",
    "coverage": "page",
    "asOf": "2026-12-31T14:30:24.708Z",
    "attribution": "Data by Coingecko API",
    "nextCursor": null,
    "items": []
  }
}
