import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppTopBar, AppTopBarTitle } from '@/components/AppTopBar';
import { POLYMARKET_REQUIREMENT } from '@/features/chain/chain.contract';
import { useChainSigner } from '@/features/chain/useChainSigner';
import { semantic, tokens } from '@/theme';
import { inspectMarket, inspectRound, parseRoundLink, type InspectedMarket, type RoundLink } from './inspection';
import { isPolymarketPreviewEnabled, resetNavigationSession } from './navigationSession';
import { parseInspectionTarget, type PolymarketInspectionTarget } from './polymarket.navigation';

function Inspection({ target, slug, retry }: {
  target: PolymarketInspectionTarget | RoundLink | null;
  slug?: string;
  retry: () => void;
}) {
  const [result, setResult] = useState<InspectedMarket | null>();

  useFocusEffect(useCallback(() => {
    let active = true;
    setResult(undefined);
    if (target) {
      const request = 'upId' in target ? inspectRound(target) : inspectMarket(target, slug);
      void request.catch(() => null).then(market => {
        if (active) setResult(market);
      });
    }
    return () => { active = false; };
  }, [target, slug]));

  if (!target || result === null) {
    return (
      <View style={styles.section}>
        <Text accessibilityRole="header" style={styles.title}>Market unavailable</Text>
        <Text style={styles.secondary}>We couldn’t verify this exact outcome. Check the link or try again.</Text>
        <Pressable accessibilityRole="button" style={styles.retry} onPress={retry}>
          <Text style={styles.outcome}>Try again</Text>
        </Pressable>
      </View>
    );
  }
  if (!result) return <ActivityIndicator accessibilityLabel="Checking market" color={tokens.colors.accent} />;
  return (
    <View style={styles.section} accessibilityLiveRegion="polite">
      <Text style={styles.secondary}>{result.status}</Text>
      <Text accessibilityRole="header" style={styles.title}>{result.eventTitle}</Text>
      {result.round && <Text style={styles.secondary}>
        {new Date(result.round.start).toUTCString()} – {new Date(result.round.end).toUTCString()}
      </Text>}
      {result.marketTitle !== result.eventTitle && <Text style={styles.question}>{result.marketTitle}</Text>}
      <Text style={styles.secondary}>Outcome</Text>
      <Text style={styles.outcome}>{result.outcome}</Text>
      <Text style={styles.secondary}>View only</Text>
    </View>
  );
}

export function PolymarketInspectionScreen({ params }: { params: Record<string, unknown> }) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [attempt, retry] = useState(0);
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
  const target = params.upId !== undefined || params.downId !== undefined
    ? parseRoundLink(params)
    : slug === undefined || typeof slug === 'string' ? parseInspectionTarget(params) : null;
  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <AppTopBar
        left={<Pressable accessibilityRole="button" accessibilityLabel="Back" style={styles.back} onPress={back}>
          <MaterialIcons name="arrow-back" size={22} color={semantic.text.primary} />
        </Pressable>}
        center={<AppTopBarTitle>Polymarket</AppTopBarTitle>}
        right={<View style={styles.back} />}
      />
      <ScrollView contentContainerStyle={styles.content}>
        {isPolymarketPreviewEnabled()
          ? <Inspection
              key={JSON.stringify([target, slug, owner, attempt])}
              target={target}
              slug={typeof slug === 'string' ? slug : undefined}
              retry={() => retry(n => n + 1)}
            />
          : <Text style={styles.title}>Market unavailable</Text>}
      </ScrollView>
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
