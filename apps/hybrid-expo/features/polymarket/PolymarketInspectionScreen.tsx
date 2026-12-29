import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppTopBar, AppTopBarTitle } from '@/components/AppTopBar';
import { AppProfileButton } from '@/components/AppProfileButton';
import { POLYMARKET_REQUIREMENT } from '@/features/chain/chain.contract';
import { useChainSigner } from '@/features/chain/useChainSigner';
import { semantic, tokens } from '@/theme';
import { AccessDraftScope } from './AccessDraftSheet';
import { WatchSaveScope } from './WatchSave';
import { MatchBrowser } from './MatchBrowser';
import { MarketOrders } from './OrderManager';
import { BinaryQuestion } from './BinaryQuestion';
import { FixedRoundDetail } from './FixedRoundDetail';
import { GroupedOutcomeLadder } from './components/EventOutcomeLadder';
import { fetchBinaryDetail, sameBinaryTargets, type BinaryDetail } from './catalog/details';
import {
  inspectMarket, inspectPreview, inspectRound, parsePreviewLink, parseRoundLink,
  type InspectedMarket, type PreviewLink, type RoundLink,
} from './inspection';
import { isPolymarketPreviewEnabled, resetNavigationSession } from './navigationSession';
import { parseInspectionTarget, type PolymarketInspectionTarget } from './polymarket.navigation';

function Inspection({ target, slug, marketSlug }: {
  target: PolymarketInspectionTarget | RoundLink | PreviewLink | null;
  slug?: string;
  marketSlug?: string;
}) {
  const [attempt, setAttempt] = useState(0);
  const retry = () => setAttempt(n => n + 1);
  const [result, setResult] = useState<InspectedMarket | { binary: BinaryDetail } | null>();
  const verified = useRef<BinaryDetail | null>(null);
  const [read, setRead] = useState<'loading' | 'failed' | 'ready'>('loading');

  useFocusEffect(useCallback(() => {
    let active = true;
    if (attempt > 0) setResult(previous => previous?.binary ? previous : undefined);
    setRead('loading');
    if (marketSlug || target) {
      const request = !target
        ? fetchBinaryDetail(marketSlug!).then(binary => binary && { binary })
        : 'previewEventId' in target ? inspectPreview(target)
        : 'upId' in target ? inspectRound(target) : inspectMarket(target, slug);
      void request.then(market => {
        if (!active) return;
        if (market?.binary && verified.current && !sameBinaryTargets(verified.current, market.binary)) {
          setRead('failed');
          return;
        }
        if (market?.binary) verified.current = market.binary;
        setResult(market);
        setRead('ready');
      }).catch(() => {
        if (active) setRead('failed');
      });
    }
    return () => { active = false; };
  }, [target, slug, marketSlug, attempt]));

  if (result && 'fixture' in result && result.fixture && target && 'fixtureSlug' in target) {
    return <MatchBrowser request={{ id: target.previewEventId, slug: target.fixtureSlug }} />;
  }
  if (result && 'fixture' in result && result.fixture && target && 'assetId' in target) {
    return <MatchBrowser request={{ target, slug }} />;
  }
  return <ScrollView contentContainerStyle={styles.content}>
    {content()}
    {result?.binary && <MarketOrders conditions={result.binary.grouped
      ? result.binary.grouped.groups.flatMap(group => group.lines.map(line => line.detail.conditionId))
      : [result.binary.conditionId]} />}
  </ScrollView>;

  function content() {
    if (result?.binary?.grouped) {
      return <GroupedOutcomeLadder detail={result.binary.grouped} read={read} retry={retry} attempt={attempt} />;
    }
    if (result?.binary) {
      return <BinaryQuestion detail={result.binary} read={read} retry={retry} attempt={attempt} />;
    }
    if ((!target && !marketSlug) || result === null || read === 'failed') {
      return (
        <View style={styles.section}>
          <Text accessibilityRole="header" style={styles.title}>
            {read === 'failed' ? 'Couldn’t load market' : 'Market unavailable'}
          </Text>
          <Text style={styles.secondary}>We couldn’t verify this exact question or outcome. Check the link or try again.</Text>
          <Pressable accessibilityRole="button" style={styles.retry} onPress={retry}>
            <Text style={styles.outcome}>Try again</Text>
          </Pressable>
        </View>
      );
    }
    if (!result || !('status' in result) || read === 'loading') {
      return <ActivityIndicator accessibilityLabel="Checking market" color={tokens.colors.accent} />;
    }
    return (
      <View style={styles.section} accessibilityLiveRegion="polite">
        <Text style={styles.secondary}>{result.status}</Text>
        <Text accessibilityRole="header" style={styles.title}>{result.eventTitle}</Text>
        {result.round && <Text style={styles.secondary}>
          {new Date(result.round.start).toUTCString()} – {new Date(result.round.end).toUTCString()}
        </Text>}
        {result.marketTitle !== result.eventTitle && <Text style={styles.question}>{result.marketTitle}</Text>}
        <Text style={styles.secondary}>{target && 'previewEventId' in target ? 'Outcomes' : 'Outcome'}</Text>
        <Text style={styles.outcome}>{result.outcome}</Text>
        <Text style={styles.secondary}>View only</Text>
      </View>
    );
  }
}

export function PolymarketInspectionScreen({ params, marketSlug, fixtureSlug }: {
  params: Record<string, unknown>; marketSlug?: string; fixtureSlug?: string;
}) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const { privyOwner, signer } = useChainSigner(POLYMARKET_REQUIREMENT);
  const owner = privyOwner === undefined ? undefined : signer?.descriptor.address ?? privyOwner;
  const origin = useRef(owner);
  useEffect(() => {
    if (origin.current === undefined) origin.current = owner;
  }, [owner]);

  const back = useCallback(() => {
    if (origin.current === owner && router.canGoBack()) {
      router.back();
    } else {
      resetNavigationSession();
      router.replace('/markets/polymarket');
    }
    return true;
  }, [owner, router]);
  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', back);
    return () => subscription.remove();
  }, [back]));

  const { slug } = params;
  const target = params.previewEventId !== undefined ? parsePreviewLink(params)
    : params.upId !== undefined || params.downId !== undefined
    ? parseRoundLink(params)
    : slug === undefined || typeof slug === 'string' ? parseInspectionTarget(params) : null;
  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <AppTopBar
        left={<Pressable accessibilityRole="button" accessibilityLabel="Back" style={styles.back} onPress={back}>
          <MaterialIcons name="arrow-back" size={22} color={semantic.text.primary} />
        </Pressable>}
        center={<AppTopBarTitle>Polymarket</AppTopBarTitle>}
        right={<AppProfileButton
          connected={!!owner}
          onPress={() => router.push({ pathname: '/', params: { openApp: 'polymarket' } })}
        />}
      />
      {!isPolymarketPreviewEnabled() ? <Text style={styles.title}>Market unavailable</Text>
        : <WatchSaveScope walletKey={signer?.descriptor.address ?? null}>
          <AccessDraftScope key={JSON.stringify([target, slug, fixtureSlug, marketSlug])} owner={owner}>
            {target && 'roundSlug' in target && target.roundSlug
              ? <FixedRoundDetail target={target} slug={typeof slug === 'string' ? slug : undefined} />
              : fixtureSlug ? <MatchBrowser request={{ slug: fixtureSlug }} />
              : <Inspection target={target} slug={typeof slug === 'string' ? slug : undefined} marketSlug={marketSlug} />}
          </AccessDraftScope>
        </WatchSaveScope>}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: semantic.background.screen },
  back: { width: 44, height: 44, justifyContent: 'center' },
  content: { padding: tokens.spacing.lg },
  section: { gap: tokens.spacing.md },
  title: { fontSize: tokens.fontSize.lg, color: semantic.text.primary, fontWeight: '700' },
  question: { fontSize: tokens.fontSize.md, color: semantic.text.primary },
  outcome: { fontSize: tokens.fontSize.md, color: semantic.text.accentDim, fontWeight: '700' },
  secondary: { fontSize: tokens.fontSize.md, color: semantic.text.dim },
  retry: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
});
