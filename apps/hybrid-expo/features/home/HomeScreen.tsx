import Motion, { useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { AppsLanding } from './components/AppsLanding';
import type { CatalogEntry } from './apps-catalog';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppTopBarLogo } from '@/components/AppTopBar';
import { AvatarTrigger } from '@/components/AvatarTrigger';
import { AlertSettings } from '@/features/feed/components/feed-notifications';
import { useBalancePrivacy } from '@/features/wallet/wallet-visibility';
import { homeRows, type WalletEntry } from '@/features/wallet/wallet-layout';
import { HomeWalletOverview } from '@/features/wallet/HomeWalletOverview';
import { WalletActivity } from '@/features/wallet/components/WalletActivity';
import { WalletDialogHost, WalletSecondarySheet } from '@/features/wallet/WalletSecondarySheet';
import { HomeFeedOverview } from '@/features/home/components/HomeFeedOverview';
import { HomeNavigation, type HomeDestination } from '@/features/home/components/HomeNavigation';
import { DormantChainNotice } from '@/features/wallet/components/DormantChainNotice';
import {
  findFundedDormantChains,
  observeChains,
  reportFundedDormantChains,
} from '@/features/wallet/dormantBalance';
import { summaryEvmAddress } from '@/features/wallet/wallet-summary-evm';
import { compactBalanceLabel, type PortfolioBalance } from '@/features/wallet/value-history';
import { computeSolanaChainTotal, portfolioScope } from '@/features/wallet/wallet.totals';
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

function CompactBalance({
  balance,
  hidden,
  onPress,
}: {
  balance: PortfolioBalance | null;
  hidden: boolean;
  onPress: () => void;
}) {
  const [width, setWidth] = useState(0);
  const { fontScale } = useWindowDimensions();
  const cue = !hidden && balance?.cue;
  const text = hidden ? '••••' : balance?.text ?? '—';
  // Budget one line for the cue. If the amount cannot fit above it,
  // the button still reads both and takes the user to the full value.
  const cueOnly = cue && (text.length * 11 * fontScale > width || fontScale > 1.2);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={compactBalanceLabel(balance, hidden)}
      onPress={onPress}
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
      style={{ minHeight: 44, justifyContent: 'center' }}
    >
      {!cueOnly && (
        <Text adjustsFontSizeToFit numberOfLines={1} style={styles.compactWalletTotalText}>
          {text}
        </Text>
      )}
      {!!cue && (
        <Text adjustsFontSizeToFit numberOfLines={1} style={styles.compactCue}>{cue}</Text>
      )}
    </Pressable>
  );
}

export default function HomeScreen() {
  return <WalletDialogHost><HomeContent /></WalletDialogHost>;
}

function HomeContent() {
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
  const [searchApps, setSearchApps] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [activityOpen, setActivityOpen] = useState(false);
  const [hidden, togglePrivacy] = useBalancePrivacy();
  const [entry, setEntry] = useState<WalletEntry>(null);
  const rows = homeRows(focused && destination === 'wallet' ? entry : null);
  const [walletCovered,setWalletCovered]=useState(false);
  const compactProgress=useSharedValue(0);
  const compactStyle=useAnimatedStyle(()=>({opacity:compactProgress.value,transform:[{translateY:12*(1-compactProgress.value)}]}));
  const [walletScrolled, setWalletScrolled] = useState(false);
  const [compactPortfolioValue, setCompactPortfolioValue] = useState<{ identity: string; value: PortfolioBalance } | null>(null);
  const walletScrollToTopRef = useRef<(() => void) | null>(null);
  const [surfaceVersion, setSurfaceVersion] = useState(0);
  const scrollY = useRef(new Animated.Value(0)).current;
  const wallet = useWallet();
  const evm = usePrivyEvmWallet();
  // Restores the single mobile-owned SecureClient for previously enabled
  // accounts, so app restarts do not depend on an API-held trading session.
  const polymarket = usePolymarketWallet();
  const { activation, activate } = useChainActivation();
  const connectSheet = useWalletSheet();
  const walletAddress = wallet.connected ? wallet.address : null;
  // Home's total comes from the wallet summary — one `GET /wallet/summary` for
  // every app, keyed on the Solana address plus the Polymarket deposit wallet
  // as `evm` (#912, #1005) — not from the phone-side fetchers.
  // `summaryEvm` is the deposit wallet `usePolymarketWallet` resolves; null
  // until restored/enabled (server then answers Polymarket `not_connected`).
  // The owner address stays on `chainAddress`: chain row, Receive. Move's
  // balances read the summary, so Move takes `summaryEvm` too.
  const owner = evm.address?.trim().toLowerCase();
  const summaryEvm = summaryEvmAddress(
    polymarket.isReady && owner && polymarket.polygonAddress?.trim().toLowerCase() === owner
      ? polymarket.tradingAddress
      : null,
  );
  const { balanceUsd: evmBalanceUsd, refresh: refreshEvm } =
    useEvmBalance(evm.address, polymarket.client, summaryEvm);
  // #1013: the one `useWalletSummary` call for Home and the Portfolio — the
  // result feeds the sources mapping below and travels down through
  // HomeWalletOverview to PortfolioSection, so pull-to-refresh and any Retry
  // (either view, any row) refetch both from the same state.
  const walletSectionVisible = focused && destination === 'wallet';
  const walletSummary = useWalletSummary(walletAddress, summaryEvm, walletSectionVisible);
  const {
    mapped, sources: rawSources,
    retry: retryWalletSummary,
  } = useWalletSourcesFromSummary(walletAddress, summaryEvm, walletSummary);
  const identity=[walletAddress,evm.address,summaryEvm].join('|');
  const projection=useMemo(()=>portfolioScope(walletAddress,summaryEvm,walletSummary.summary,rawSources,mapped),
    [walletAddress,summaryEvm,walletSummary.summary,rawSources,mapped]);
  const {sources:walletSources,totals:walletTotals}=projection;
  useEffect(()=>{setWalletScrolled(false);compactProgress.value=0},[identity,compactProgress]);
  const saveCompact = useCallback((value: PortfolioBalance) => setCompactPortfolioValue({ identity, value }), [identity]);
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
    // The chain row reads collateral directly through the mobile client.
    refreshEvm();
    // Purely visual — this just gives the pull a brief acknowledgement rather
    // than tracking the summary fetch's settle.
    setTimeout(() => setWalletRefreshing(false), 700);
  }, [retryWalletSummary, refreshEvm]);

  const handleMarketAppPress = useCallback((route: CatalogEntry['route']) => {
    if (route === 'swap') {
      setDestination('wallet');
      router.setParams({ openApp: 'swap' });
    } else {
      router.push(route);
    }
  }, [router]);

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

  // Solana is what sits on Solana (Spot, Meteora, Phoenix); EVM is the
  // Polymarket cash on Polygon. Polymarket is not counted under Solana, so the
  // same dollars never show under both chains (the portfolio total still counts
  // every venue once). Null means unknown — still loading, or the read failed —
  // and renders the unavailable marker rather than a zero we did not measure.
  const solanaChainUsd = useMemo(() => computeSolanaChainTotal(walletSources), [walletSources]);
  // The dormant-chain warning must still see legacy balances excluded from Portfolio.
  const dormantSolanaUsd = useMemo(() => computeSolanaChainTotal(rawSources), [rawSources]);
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
   * Only a measured balance for the current owner can trigger this notice.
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
            solana: dormantSolanaUsd,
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
      dormantSolanaUsd,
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
      enabled={rows.avoidKeyboard}
    >
      {focused ? <StatusBar style="light" /> : null}
      <Animated.View
        style={[
          StyleSheet.absoluteFill,
          {
            backgroundColor: destination === 'wallet' ? tokens.colors.walletCore : backgroundColor,
          },
        ]}
      />
      {rows.header && <View
        style={[
          styles.header,
          { paddingTop: insets.top + 4 },
          destination === 'wallet' && styles.headerWallet,
        ]}
      >
          <AppTopBarLogo
          tintColor={destination === 'wallet' ? '#FFFFFF' : undefined}
          logoHeight={destination === 'wallet' ? 30 : undefined}
        />
        {destination === 'wallet' && !walletCovered ? (
          <Motion.View style={[styles.compactWalletTotal, compactStyle]} pointerEvents={walletScrolled?'auto':'none'} aria-hidden={!walletScrolled}>
            <CompactBalance
              balance={compactPortfolioValue?.identity === identity ? compactPortfolioValue.value : null}
              hidden={hidden}
              onPress={() => walletScrollToTopRef.current?.()}
            />
          </Motion.View>
        ) : null}
        <View style={styles.headerSpacer} />
        {destination === 'apps' && <Pressable accessibilityRole="button" accessibilityLabel="Search apps"
          style={styles.headerAction} onPress={() => setSearchApps(true)}>
          <MaterialIcons name="search" size={24} color={semantic.text.primary} />
        </Pressable>}
        {destination === 'wallet' && <Pressable
          style={styles.headerAction}
          accessibilityRole="button"
          accessibilityLabel="Wallet activity"
          onPress={() => { Keyboard.dismiss(); setActivityOpen(true); }}
        >
          <MaterialIcons name="history" size={20} color={semantic.text.primary} />
        </Pressable>}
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
            color={destination === 'wallet' ? '#FFFFFF' : semantic.text.primary}
          />
        </Pressable>
          <AvatarTrigger
          onBeforeOpen={() => {
            Keyboard.dismiss();
            setSurfaceVersion((key) => key + 1);
          }}
        />
      </View>}

      <View style={[styles.destination, destination !== 'feed' && styles.hiddenDestination]}>
        <HomeFeedOverview
          active={focused && destination === 'feed'}
          onScroll={Animated.event([{ nativeEvent: { contentOffset: { y: scrollY } } }], { useNativeDriver: false })}
          bottomPadding={Math.max(insets.bottom, 18) + 24}
        />
      </View>

      <View style={[styles.destination, destination !== 'apps' && styles.hiddenDestination]}>
        <AppsLanding active={focused && destination === 'apps'} search={searchApps}
          closeSearch={() => setSearchApps(false)} navigate={handleMarketAppPress} />
      </View>

      <View style={[styles.destination, destination !== 'wallet' && styles.hiddenDestination]}>
        {/* Keep protected panels mounted while the same owner resolves a deposit account. */}
        <HomeWalletOverview key={JSON.stringify([walletAddress, evm.address])}
          portfolioSummary={projection.summary}
          legacyFunded={projection.legacyFunded}
          resolving={!summaryEvm && polymarket.isLoading} onWalletEntry={setEntry}
          active={walletSectionVisible}
          walletSelected={destination === 'wallet' && !activityOpen && !notificationsOpen && !connectSheet.isOpen}
          walletSessionKey={wallet.sessionKey}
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
          hidden={hidden}
          onToggleHidden={togglePrivacy}
          compactProgress={compactProgress} onWalletScroll={setWalletScrolled} onCoverChange={setWalletCovered}
          scrollToTopRef={walletScrollToTopRef}
          onCompactValue={saveCompact}
          onRetrySource={retryWalletSummary}
          prefillMint={prefillMint}
          onPrefillHandled={() => router.setParams({ prefillMint: undefined })}
          openApp={openApp}
          onReturnToMarket={() => {
            if (!router.canGoBack()) return false;
            router.back();
            return true;
          }}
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
              balanceUsd={entry.balanceUsd} hidden={hidden}
              onActivate={handleActivateDormantChain}
            />
          ))}
        />
      </View>
      {rows.tabs && <HomeNavigation
        selected={destination}
        bottomInset={insets.bottom}
        onSelect={(next) => {
          Keyboard.dismiss();
          setSurfaceVersion((key) => key + 1);
          setDestination(next);
        }}
      />}
      <WalletSecondarySheet
        visible={focused && notificationsOpen}
        title="Notifications"
        onClose={() => setNotificationsOpen(false)}
      >
        {Platform.OS === 'android' ? <>
          {focused && notificationsOpen ? <AlertSettings close={() => setNotificationsOpen(false)} /> : null}
          <View style={styles.notificationSection}>
            <Text accessibilityRole="header" style={styles.notificationTitle}>Calendar reminders</Text>
            <Text style={styles.notificationText}>
              Open an upcoming event in Calendar and tap “Remind me” to get a reminder on this device.
            </Text>
          </View>
        </> : <Text style={styles.notificationText}>Notifications are unavailable on this device.</Text>}
      </WalletSecondarySheet>
      {activityOpen ? <WalletActivity solana={walletAddress} evm={summaryEvm} hidden={hidden} onClose={() => setActivityOpen(false)} /> : null}

    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  destination: { flex: 1 },
  hiddenDestination: { display: 'none' },
  walletContent: { flexGrow: 1, backgroundColor: tokens.colors.walletCore },
  headerAction: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  notificationSection: { gap: 4, paddingVertical: 4 },
  notificationTitle: { color: semantic.text.primary, fontSize: 16, fontWeight: '600' },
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
    backgroundColor: tokens.colors.walletCore,
    paddingHorizontal: 12,
    paddingBottom: 12,
  },
  headerSpacer: {
    flex: 1,
  },
  compactCue: { color: semantic.text.dim, fontSize: 12, fontWeight: '600' },
  compactWalletTotal: {width:'36%',flexShrink:1, minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  compactWalletTotalText: { color: '#FFFFFF', fontSize: 18, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
