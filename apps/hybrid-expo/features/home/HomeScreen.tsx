import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Keyboard,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SvgXml } from 'react-native-svg';
import { AppTopBarLogo } from '@/components/AppTopBar';
import { AvatarTrigger } from '@/components/AvatarTrigger';
import {
  KAMINO_MARK_SVG,
  METEORA_MARK_SVG,
  ORCA_MARK_SVG,
  PACIFICA_MARK_SVG,
  PHOENIX_MARK_SVG,
  POLYMARKET_MARK_SVG,
  RAYDIUM_MARK_SVG,
} from '@/features/home/marketBrandAssets';
import { HomeWalletOverview } from '@/features/wallet/HomeWalletOverview';
import { WalletSecondarySheet } from '@/features/wallet/WalletSecondarySheet';
import { HomeFeedOverview } from '@/features/home/components/HomeFeedOverview';
import { HomeNavigation, type HomeDestination } from '@/features/home/components/HomeNavigation';
import { DormantChainNotice } from '@/features/wallet/components/DormantChainNotice';
import {
  findFundedDormantChains,
  observeChains,
  reportFundedDormantChains,
} from '@/features/wallet/dormantBalance';
import { summaryEvmAddress } from '@/features/wallet/wallet-summary-evm';
import { computeSolanaChainTotal } from '@/features/wallet/wallet.totals';
import { useWalletSheet } from '@/features/wallet/WalletSheetProvider';
import { useEvmBalance } from '@/features/wallet/useEvmBalance';
import { useWalletSourcesFromSummary } from '@/features/wallet/useWalletSourcesFromSummary';
import { useWalletSummary } from '@/features/wallet/useWalletSummary';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { activeChains, useChainActivation } from '@/features/chain/activation';
import type { Chain } from '@/features/chain/chain.contract';
import { usePrivyEvmWallet } from '@/features/chain/usePrivyEvmWallet';
import { useWallet } from '@/hooks/useWallet';
import { semantic, tokens } from '@/theme';

const HEADER_SCROLL_DISTANCE = 920;

type MarketAppIcon = {
  xml: string;
  width: number;
  height: number;
};

type MarketHomeApp = {
  id: 'polymarket' | 'pacifica' | 'phoenix' | 'meteora' | 'orca' | 'raydium' | 'kamino';
  name: string;
  icon: MarketAppIcon;
  route?: '/markets/polymarket' | '/markets/pacifica' | '/markets/phoenix' | '/markets/meteora';
};

const MARKET_APPS: MarketHomeApp[] = [
  {
    id: 'polymarket',
    name: 'Polymarket',
    icon: { xml: POLYMARKET_MARK_SVG, width: 46, height: 50 },
    route: '/markets/polymarket',
  },
  {
    id: 'pacifica',
    name: 'Pacifica',
    icon: { xml: PACIFICA_MARK_SVG, width: 52, height: 52 },
    route: '/markets/pacifica',
  },
  {
    id: 'phoenix',
    name: 'Phoenix',
    icon: { xml: PHOENIX_MARK_SVG, width: 46, height: 50 },
    route: '/markets/phoenix',
  },
  {
    id: 'meteora',
    name: 'Meteora',
    icon: { xml: METEORA_MARK_SVG, width: 52, height: 52 },
    route: '/markets/meteora',
  },
  {
    id: 'orca',
    name: 'Orca',
    icon: { xml: ORCA_MARK_SVG, width: 54, height: 54 },
  },
  {
    id: 'raydium',
    name: 'Raydium',
    icon: { xml: RAYDIUM_MARK_SVG, width: 46, height: 52 },
  },
  {
    id: 'kamino',
    name: 'Kamino',
    icon: { xml: KAMINO_MARK_SVG, width: 56, height: 24 },
  },
];

export default function HomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const focused = useIsFocused();
  const [destination, setDestination] = useState<HomeDestination>('feed');
  // #807: the Spot row's Swap button comes back here with the token to prefill.
  // #866: a market screen's strip comes back here with the app to open.
  const { prefillMint, openApp } = useLocalSearchParams<{ prefillMint?: string; openApp?: string }>();
  useEffect(() => {
    if (prefillMint) setDestination('wallet');
  }, [prefillMint]);
  useEffect(() => {
    if (openApp) setDestination('wallet');
  }, [openApp]);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [surfaceVersion, setSurfaceVersion] = useState(0);
  const scrollY = useRef(new Animated.Value(0)).current;
  const wallet = useWallet();
  const evm = usePrivyEvmWallet();
  // Restores the single mobile-owned SecureClient for previously enabled
  // accounts, so app restarts do not depend on an API-held trading session.
  const polymarket = usePolymarketWallet();
  const { balanceUsd: evmBalanceUsd } = useEvmBalance(evm.address, polymarket.client);
  const { activation, activate } = useChainActivation();
  const connectSheet = useWalletSheet();
  const walletAddress = wallet.connected ? wallet.address : null;
  // Home's total comes from the wallet summary — one `GET /wallet/summary` for
  // every app, keyed on the Solana address plus the Polymarket deposit wallet
  // as `evm` (#912, #1005) — not from the phone-side fetchers
  // (CombinedPortfolioScreen still uses those).
  // `summaryEvm` is the deposit wallet `usePolymarketWallet` resolves; null
  // until restored/enabled (server then answers Polymarket `not_connected`).
  // The owner address stays on `chainAddress`: chain row, Receive. Move's
  // balances read the summary, so Move takes `summaryEvm` too.
  const summaryEvm = summaryEvmAddress(polymarket.tradingAddress);
  // #1013: the one `useWalletSummary` call for Home and the Portfolio — the
  // result feeds the sources mapping below and travels down through
  // HomeWalletOverview to PortfolioSection, so pull-to-refresh and any Retry
  // (either view, any row) refetch both from the same state.
  const walletSummary = useWalletSummary(walletAddress, summaryEvm);
  const {
    totals: walletTotals,
    sources: walletSources,
    retry: retryWalletSummary,
  } = useWalletSourcesFromSummary(walletAddress, summaryEvm, walletSummary);
  const walletSectionVisible = focused && destination === 'wallet';
  const [walletRefreshing, setWalletRefreshing] = useState(false);

  const backgroundColor = scrollY.interpolate({
    inputRange: [0, HEADER_SCROLL_DISTANCE],
    // One background (#797): the feed screens sit on the mock's #031F2C from
    // scroll top; no blue band before the first scroll.
    outputRange: [tokens.colors.walletCore, tokens.colors.walletCore],
    extrapolate: 'clamp',
  });

  const handleWalletRefresh = useCallback(() => {
    setWalletRefreshing(true);
    // The summary is one server call for every app: pull-to-refresh and a
    // per-app retry are the same refetch (#912).
    retryWalletSummary();
    // Purely visual — this just gives the pull a brief acknowledgement rather
    // than tracking the summary fetch's settle.
    setTimeout(() => setWalletRefreshing(false), 700);
  }, [retryWalletSummary]);

  const handleMarketAppPress = useCallback(
    (app: MarketHomeApp) => {
      if (!app.route) return;
      router.push(app.route);
    },
    [router],
  );

  /**
   * The Wallet surface forks on *activation*, not on `wallet.connected`.
   * A user who logged in through an EVM application has an active EVM chain and
   * a dormant Solana one, and must see EVM only — forking on the Solana
   * accessor would have shown them nothing (spec, "Dormancy").
   */
  const chains = activeChains(activation);

  const chainAddress = useCallback(
    (chain: Chain): string | null =>
      chain === 'solana' ? (wallet.connected ? wallet.address : null) : evm.address,
    [wallet.connected, wallet.address, evm.address],
  );

  // Solana is what sits on Solana (Spot, Meteora, Phoenix, Pacifica); EVM is the
  // Polymarket cash on Polygon. Polymarket is not counted under Solana, so the
  // same dollars never show under both chains (the portfolio total still counts
  // every venue once). Null means unknown — still loading, or the read failed —
  // and renders the unavailable marker rather than a zero we did not measure.
  const solanaChainUsd = useMemo(() => computeSolanaChainTotal(walletSources), [walletSources]);
  const chainBalance = useCallback(
    (chain: Chain): number | null => (chain === 'solana' ? solanaChainUsd : evmBalanceUsd),
    [solanaChainUsd, evmBalanceUsd],
  );

  // Only chains with a real address render. An active chain whose wallet has not
  // hydrated yet is omitted rather than shown with a placeholder address.
  const displayChains = chains.filter((chain) => chainAddress(chain) !== null);

  /**
   * Safety net for a chain that was provisioned without the user asking and is
   * holding funds. Deferred provisioning means this cannot happen — a dormant
   * chain has no wallet and no address — so anything found here is a
   * provisioning bug, not an expected state (spec, "Dormancy").
   *
   * Provisioning is only *observed* here: `wallet.connected` and
   * `evm.isProvisioned` are already read above for rendering. Nothing on this
   * path calls `create()`, so checking cannot itself provision a chain.
   *
   * EVM's balance is null because no client-side EVM balance source exists yet
   * (#261), so an EVM entry can never qualify today — a fabricated zero would
   * assert the funded case away rather than detect it. Solana works.
   */
  const fundedDormantChains = useMemo(
    () =>
      findFundedDormantChains(
        observeChains({
          activation,
          provisioned: {
            solana: wallet.connected && !!wallet.address,
            evm: evm.isProvisioned && !!evm.address,
          },
          addresses: {
            solana: wallet.connected ? wallet.address : null,
            evm: evm.address,
          },
          balancesUsd: {
            solana: solanaChainUsd,
            evm: evmBalanceUsd,
          },
        }),
      ),
    [
      activation,
      wallet.connected,
      wallet.address,
      evm.isProvisioned,
      evm.address,
      solanaChainUsd,
      evmBalanceUsd,
    ],
  );

  // Log on transition into the funded-dormant state rather than every render, so
  // a regression is one visible line per chain instead of scroll-rate noise.
  const reportedDormantRef = useRef<string>('');
  useEffect(() => {
    const key = fundedDormantChains
      .map((entry) => entry.chain)
      .sort()
      .join(',');
    if (key === reportedDormantRef.current) return;
    reportedDormantRef.current = key;
    if (fundedDormantChains.length > 0) reportFundedDormantChains(fundedDormantChains);
  }, [fundedDormantChains]);

  const handleActivateDormantChain = useCallback(
    (chain: Chain) => {
      // Activating moves the chain into `activeChains`, so its balance renders in
      // the normal ChainRow and this notice stops matching.
      void activate(chain);
    },
    [activate],
  );

  /**
   * Disconnect goes through the wallet sheet, which owns the confirmation step.
   *
   * It deliberately does not use `Alert.alert`: that renders nothing on React
   * Native Web, so a confirm-then-act flow built on it silently never acts.
   */
  const handleDisconnectChain = useCallback(
    (chain: Chain) => {
      Keyboard.dismiss();
      setSurfaceVersion((key) => key + 1);
      connectSheet.open(chain);
    },
    [connectSheet],
  );

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior="padding"
    >
      {focused ? <StatusBar style={destination === 'wallet' ? 'dark' : 'light'} /> : null}
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: destination === 'wallet' ? tokens.colors.primaryDim : backgroundColor,
          },
        ]}
      />
      <View
        style={[
          styles.header,
          { paddingTop: insets.top + 4 },
          destination === 'wallet' && styles.headerWallet,
        ]}
      >
        <AppTopBarLogo
          tintColor={destination === 'wallet' ? '#021B26' : undefined}
          logoHeight={destination === 'wallet' ? 30 : undefined}
        />
        <View style={styles.headerSpacer} />
        <Pressable
          style={styles.headerAction}
          accessibilityRole="button"
          accessibilityLabel="Notifications"
          onPress={() => {
            Keyboard.dismiss();
            setSurfaceVersion((key) => key + 1);
            setNotificationsOpen(true);
          }}
        >
          <MaterialIcons
            name="notifications-none"
            size={destination === 'wallet' ? 20 : 24}
            color={destination === 'wallet' ? tokens.colors.walletCore : semantic.text.primary}
          />
        </Pressable>
        <AvatarTrigger
          tone={destination === 'wallet' ? 'wallet' : undefined}
          onBeforeOpen={() => {
            Keyboard.dismiss();
            setSurfaceVersion((key) => key + 1);
          }}
        />
      </View>

      <View style={[styles.destination, destination !== 'feed' && styles.hiddenDestination]}>
        <HomeFeedOverview
          active={focused && destination === 'feed'}
          onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: false })}
          bottomPadding={Math.max(insets.bottom, 18) + 24}
        />
      </View>

      <View style={[styles.destination, destination !== 'apps' && styles.hiddenDestination]}>
        <Animated.ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={[styles.content, { paddingBottom: 24 }]}
        >
          <HomeSectionTitle title="Apps" />
          <MarketsHomeLauncher apps={MARKET_APPS} onAppPress={handleMarketAppPress} />
        </Animated.ScrollView>
      </View>

      <View style={[styles.destination, destination !== 'wallet' && styles.hiddenDestination]}>
        <HomeWalletOverview
          active={walletSectionVisible}
          surfaceVersion={surfaceVersion}
          chains={displayChains}
          chainAddress={chainAddress}
          chainBalance={chainBalance}
          summaryEvm={summaryEvm}
          walletSummary={walletSummary}
          solanaConnected={wallet.connected}
          onDisconnectChain={handleDisconnectChain}
          walletTotals={walletTotals}
          walletSources={walletSources}
          walletRefreshing={walletRefreshing}
          onWalletRefresh={handleWalletRefresh}
          onRetrySource={retryWalletSummary}
          onOpenMeteora={() => router.push('/markets/meteora/profile')}
          onOpenPhoenix={() => router.push('/markets/phoenix/profile')}
          onOpenPacifica={() => router.push('/markets/pacifica/profile')}
          onOpenPolymarket={() => router.push('/markets/polymarket/profile')}
          onOpenSpot={() => router.push('/spot' as never)}
          prefillMint={prefillMint}
          onPrefillHandled={() => router.setParams({ prefillMint: undefined })}
          openApp={openApp}
          onOpenAppHandled={() => router.setParams({ openApp: undefined })}
          onConnect={() => {
            Keyboard.dismiss();
            setSurfaceVersion((key) => key + 1);
            connectSheet.open('solana');
          }}
          dormantNotices={fundedDormantChains.map((entry) => (
            <DormantChainNotice
              key={entry.chain}
              chain={entry.chain}
              balanceUsd={entry.balanceUsd}
              onActivate={handleActivateDormantChain}
            />
          ))}
        />
      </View>
      <HomeNavigation
        selected={destination}
        bottomInset={insets.bottom}
        onSelect={(next) => {
          Keyboard.dismiss();
          setSurfaceVersion((key) => key + 1);
          setDestination(next);
        }}
      />
      <WalletSecondarySheet
        visible={focused && notificationsOpen}
        title="Notifications"
        onClose={() => setNotificationsOpen(false)}
      >
        <Text style={styles.notificationText}>Notifications are not available yet.</Text>
      </WalletSecondarySheet>

    </KeyboardAvoidingView>
  );
}

function HomeSectionTitle({ title }: { title: string }) {
  return (
    <View style={styles.sectionHead}>
      <Text style={styles.sectionTitle}>{title}</Text>
    </View>
  );
}

function MarketsHomeLauncher({
  apps,
  onAppPress,
}: {
  apps: MarketHomeApp[];
  onAppPress: (app: MarketHomeApp) => void;
}) {
  return (
    <View style={styles.marketsLauncher}>
      <View style={styles.marketAppGrid}>
        {apps.map((app) => (
          <MarketAppTile key={app.id} app={app} onPress={() => onAppPress(app)} />
        ))}
      </View>
    </View>
  );
}

function MarketAppTile({ app, onPress }: { app: MarketHomeApp; onPress: () => void }) {
  const disabled = !app.route;

  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={disabled ? `${app.name} unavailable` : `Open ${app.name}`}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        styles.marketAppTile,
        disabled && styles.marketAppTileDisabled,
        pressed && !disabled && styles.pressed,
      ]}
    >
      <View style={styles.marketAppIcon}>
        <MarketAppBrandIcon icon={app.icon} />
      </View>
      <Text style={styles.marketAppName} numberOfLines={1}>
        {app.name}
      </Text>
    </Pressable>
  );
}

function MarketAppBrandIcon({ icon }: { icon: MarketAppIcon }) {
  return <SvgXml xml={icon.xml} width={icon.width} height={icon.height} />;
}

const styles = StyleSheet.create({
  destination: { flex: 1 },
  hiddenDestination: { display: 'none' },
  walletContent: { flexGrow: 1, backgroundColor: tokens.colors.walletCore },
  headerAction: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  notificationText: { color: semantic.text.dim, fontSize: 14, lineHeight: 20 },
  screen: {
    flex: 1,
    backgroundColor: '#010B12',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: tokens.spacing.lg,
    paddingBottom: 6,
  },
  // Wallet gold top flood, mock frame group 1 "Swap (default)" (wallet.html):
  // .gold padding 12px sides, 12px bottom; the safe-area inset stays above.
  headerWallet: {
    backgroundColor: tokens.colors.primaryDim,
    paddingHorizontal: 12,
    paddingBottom: 12,
  },
  headerSpacer: {
    flex: 1,
  },
  content: {
    paddingHorizontal: tokens.spacing.lg,
  },
  sectionHead: {
    minHeight: 120,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionTitle: {
    color: semantic.text.primary,
    fontSize: 54,
    lineHeight: 56,
    fontWeight: '800',
    letterSpacing: 0,
  },
  marketsLauncher: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(24,90,112,0.78)',
    backgroundColor: 'rgba(6,51,67,0.62)',
    padding: 10,
  },
  marketAppGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 9,
  },
  marketAppTile: {
    flexBasis: '31%',
    flexGrow: 1,
    minWidth: 0,
    minHeight: 128,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(24,90,112,0.74)',
    backgroundColor: 'rgba(3,31,44,0.46)',
    paddingHorizontal: 8,
    paddingVertical: 14,
    gap: 11,
  },
  marketAppTileDisabled: {
    opacity: 0.58,
  },
  marketAppIcon: {
    width: 70,
    height: 70,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: 'rgba(245,250,252,0.10)',
    backgroundColor: 'rgba(1,11,18,0.34)',
  },
  marketAppName: {
    color: semantic.text.primary,
    fontSize: 12,
    lineHeight: 15,
    fontWeight: '800',
    textAlign: 'center',
  },
  pressed: {
    opacity: 0.82,
  },
});
