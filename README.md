# MyBoon

**Crypto intelligence that lets you act.** Follow a developing story, see how the market moved around each update, and open a Solana market from the same screen.

[Download the signed Android APK](https://github.com/b-bhu/myboon/releases/download/v1.0.6-long-tail/MyBoon-1.0.6-7.apk) · [Release notes and checksum](https://github.com/b-bhu/myboon/releases/tag/v1.0.6-long-tail) · [Project wiki](https://github.com/b-bhu/myboon/wiki)

## Try it on Android

Install the APK on a Seeker or another compatible Android device. The beta connects to MyBoon's hosted API and Solana mainnet. You can explore the Feed without connecting a wallet. You don't need Expo Go, Metro or an API key.

1. Open **Feed → Latest** and pick an update with a price chart. Switch between **Before update** and **After update**. Drag the Replay cursor to see the price at each point.
2. Open the developing story. Tap a chart marker to read what happened at that point in the story. Calendar puts upcoming events alongside earlier releases.
3. In **Activity**, change the Solana heatmap interval and open a token. Check turnover and liquidity before opening a supported market from **Take action**.
4. To try signing, install an Android wallet that supports Mobile Wallet Adapter. Choose the external wallet option in MyBoon, authorize the connection and review the sign-in message in your wallet. Signing in requires no transfer. On an emulator, use the [Solana Mobile Fake Wallet](https://github.com/solana-mobile/mobile-wallet-adapter/releases) with a disposable account. Never put real funds in a test wallet.

## What we built from 1 December 2026

MyBoon already had a mobile app, an editorial feed and wallet connectivity. Our Long Tail feature is **market context attached to a story over time**. MyBoon now links updates to identified assets, anchors price history to publication, and lets readers compare that history with what followed. The Activity timeline surfaces Solana pool activity that readers can explore independently of the news.

[CoinGecko client](https://github.com/b-bhu/myboon/pull/1187) · [Market integration](https://github.com/b-bhu/myboon/pull/1263) · [Publication context](https://github.com/b-bhu/myboon/pull/1318) · [Replay](https://github.com/b-bhu/myboon/pull/1320) · [SOL price selection](https://github.com/b-bhu/myboon/pull/1337)

| Stories | Chart markers |
| --- | --- |
| ![Stories arranged by topic in the MyBoon mosaic](.github/long-tail/stories.jpg) | ![Opening a Bitcoin update from the price chart](.github/long-tail/story-chart.jpg) |
| **Calendar** | **Solana activity** |
| ![Retail sales event and previous releases](.github/long-tail/calendar.jpg) | ![Solana heatmap with price changes and volume](.github/long-tail/activity.jpg) |

*Screen excerpts from the MyBoon demo. Prices and rankings reflect the recording.*

## How CoinGecko API is used

- The [server-side client](packages/api/src/coingecko/client.ts) holds the provider key, caches requests and limits outbound calls. The mobile app requests data from MyBoon.
- [Charts](packages/api/src/coingecko/charts.ts) use price history for the selected asset. A general SOL story uses global SOL/USD. A story about a specific pool can instead show that pool's market. The publication timestamp separates the two Replay views.
- The [Activity engine](packages/api/src/activity-engine/engine.ts) turns market observations into a timeline. The Solana heatmap sizes tiles by volume and colors them by price change. Pool liquidity and turnover help readers distinguish a busy market from a large percentage move on thin volume.

[Powered by CoinGecko API](https://www.coingecko.com/en/api)

## How Solana Mobile is used

The [React Native app](apps/hybrid-expo) connects to an external Android wallet through [Mobile Wallet Adapter](apps/hybrid-expo/hooks/useWallet.native.ts). [Sign In With Solana](apps/hybrid-expo/hooks/usePrivySiws.native.ts) asks that wallet to sign a message for a Privy session. Transaction approval happens separately in the wallet. Email sign-in through Privy is also available.

## Run from source

Use Node.js 22 or newer, pnpm 10.28.0, a JDK compatible with the Android Gradle plugin, Android SDK 36 and a connected Android device or emulator.

```sh
git clone https://github.com/b-bhu/myboon.git
cd myboon
pnpm install --frozen-lockfile
cd apps/hybrid-expo
cp .env.example .env
```

In the [mobile environment file](apps/hybrid-expo/.env.example), set `EXPO_PUBLIC_API_BASE_URL` to `https://api.myboon.tech` and provide the public `EXPO_PUBLIC_PRIVY_APP_ID` and `EXPO_PUBLIC_PRIVY_CLIENT_ID` for your Privy project. For a push-enabled build, set `GOOGLE_SERVICES_JSON` to the path of your Android Firebase client configuration. Leave it unset to skip that integration.

Run `pnpm android` from `apps/hybrid-expo`. This builds the native app and starts Metro. If you host your own API, keep `COINGECKO_API_KEY` exclusively in the [server environment](packages/api/.env.example). Never put a provider secret in an `EXPO_PUBLIC_` variable.
