import { TrayBackHandledByParent } from '@/components/ui/ActionTray';
import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  BackHandler,
  useWindowDimensions,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import Animated, { FadeInUp, FadeIn, ReduceMotion } from 'react-native-reanimated';
import { swapTheme as color } from '@/features/swap/swap.theme';
import { formatTokenAtomic } from '@/features/swap/swap.format';
import { walletPickerRows } from '@/features/swap/swap.picker';
import { SwapTokenAvatar, travelFrom, type PillBounds } from '@/features/swap/components/AssetSwap';

import type { SwapController } from '@/features/swap/useSwapController';
import type { SwapToken } from '@/features/swap/swap.types';

export function InlinePicker({
  swapHeight,
  title,
  onClose,
  scrollKey,
  children,
  search,
  scrolling = true,
}: {
  swapHeight?: number;
  title: string;
  onClose: () => void;
  scrollKey?: string;
  children: ReactNode;
  search?: ReactNode;
  scrolling?: boolean;
}) {
  const backHandled = useContext(TrayBackHandledByParent);
  useEffect(() => {
    if (backHandled) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (Keyboard.isVisible()) Keyboard.dismiss();
      else onClose();
      return true;
    });
    return () => listener.remove();
  }, [backHandled, onClose]);
  return (
    <Animated.View
      entering={FadeIn.duration(150).reduceMotion(ReduceMotion.System)}
      style={
        swapHeight
          ? {
              ...styles.frame,
              height: swapHeight,
              flexShrink: 1,
              paddingHorizontal: 10,
              paddingVertical: 6,
              gap: 8,
              borderRadius: 17,
              overflow: 'hidden',
            }
          : styles.frame
      }
    >
      <Animated.View
        entering={
          swapHeight
            ? FadeInUp.delay(90)
                .duration(240)
                .withInitialValues({ opacity: 0, transform: [{ translateY: -12 }] })
                .reduceMotion(ReduceMotion.System)
            : undefined
        }
        style={styles.head}
      >
        {swapHeight ? (
          <>
            <Text accessibilityRole="header" style={[styles.name, { marginRight: 6 }]}>
              {title}
            </Text>
            <View
              style={{
                flex: 1,
                flexDirection: 'row',
                alignItems: 'center',
                borderRadius: 24,
                borderWidth: 1,
                borderColor: color.border,
                backgroundColor: '#063343',
                paddingLeft: 10,
                marginRight: 6,
              }}
            >
              <View style={{ width: 11, height: 11, borderWidth: 1, borderColor: color.dim, borderRadius: 6 }}>
                <View
                  style={{
                    position: 'absolute',
                    right: -4,
                    bottom: -2,
                    width: 5,
                    height: 1,
                    backgroundColor: color.dim,
                    transform: [{ rotate: '45deg' }],
                  }}
                />
              </View>
              {search}
            </View>
          </>
        ) : (
          <Text accessibilityRole="header" style={styles.name}>
            {title}
          </Text>
        )}
        <Pressable
          hitSlop={swapHeight ? undefined : 10}
          accessibilityRole="button"
          accessibilityLabel={swapHeight ? 'Close token picker' : undefined}
          style={
            swapHeight
              ? {
                  minHeight: 40,
                  minWidth: 40,
                  borderRadius: 20,
                  alignItems: 'center',
                  backgroundColor: '#063343',
                  justifyContent: 'center',
                }
              : undefined
          }
          onPress={onClose}
        >
          <Text style={[styles.link, !!swapHeight && { fontSize: 21 }]}>{swapHeight ? '×' : 'Cancel'}</Text>
        </Pressable>
      </Animated.View>
      {!swapHeight && search}
      <ScrollView
        key={scrollKey}
        showsVerticalScrollIndicator={!swapHeight}
        fadingEdgeLength={swapHeight ? 16 : undefined}
        nestedScrollEnabled
        scrollEnabled={scrolling}
        keyboardShouldPersistTaps="handled"
      >
        {children}
      </ScrollView>
    </Animated.View>
  );
}

export function WalletTokenPicker({
  controller: c,
  hidden = false,
  sourcePill,
  onCardBounds,
  onSearchChange,
  onPreview,
  chartToken,
}: {
  onSearchChange?: (active: boolean) => void;
  controller: SwapController;
  hidden?: boolean;
  sourcePill?: PillBounds;
  onCardBounds?: (bounds: PillBounds) => void;
  onPreview?: (token: SwapToken, preview?: boolean) => void;
  chartToken?: SwapToken;
}) {
  const { width, height, fontScale = 1 } = useWindowDimensions();
  const [gridWidth, setGridWidth] = useState(width - (width <= 355 ? 42 : 54));
  const availableColumns = Math.floor((gridWidth + 6) / (96 * fontScale + 6));
  const columns = Math.max(1, Math.min(width <= 355 ? 2 : 3, availableColumns));
  const pillWidth = Math.floor((gridWidth - (columns - 1) * 6) / columns);
  const suppress = useRef(false);
  const origin = useRef({ x: 0, y: 0 });
  useEffect(() => () => onSearchChange?.(false), [onSearchChange]);
  const pay = c.pickerSide === 'input';
  const current = pay ? c.inputToken : c.outputToken;
  const opposite = (pay ? c.outputToken : c.inputToken).address;
  const query = c.tokenQuery.trim();
  // Balance retries retain the old error until the request settles. Treat that
  // interval as loading, then allow another attempt even for the same error.
  const [balanceRetry, setBalanceRetry] = useState({ pending: false });
  const failed = pay ? !!c.balancesError && !balanceRetry.pending : c.tokenError;
  const loading = pay ? !c.balancesResolved || balanceRetry.pending : c.tokenLoading;
  const enabled = c.pickerActive !== false && !c.interactionBusy && !c.tradeInteractionBusy;
  const remote = !pay && !failed && !loading && c.tokenResultsFor === query ? c.tokenResults : null;
  const held = c.heldTokens;
  const blocked = pay && (failed || loading);
  const scope = JSON.stringify([c.wallet?.address, c.wallet?.sessionKey, c.pickerSide, current.address, opposite, query]);
  const [page, setPage] = useState({ scope, limit: 20 });
  const limit = page.scope === scope ? page.limit : 20;
  const results = useMemo(
    () => blocked ? [] : walletPickerRows({ pay, current, opposite, held, remote: remote ?? [], query }),
    [blocked, pay, current, opposite, held, remote, query],
  );
  // A result can disappear during a touch, then return with different metadata.
  // Native callbacks must still belong to this exact page and account.
  const visit = useMemo(
    () => ({ scope, results, limit, enabled, failed, loading, balanceRetry }),
    [scope, results, limit, enabled, failed, loading, balanceRetry],
  );
  const retried = useRef<typeof visit | null>(null);
  const live = useRef<typeof visit | null>(null);
  const changingQuery = useRef(false);
  const valid = () => live.current === visit && visit.enabled && !changingQuery.current;
  const [highlight, setHighlight] = useState<SwapToken | null>(null);
  const gliding = useRef(false);
  const boxes = useRef(new Map<string, { x: number; y: number; width: number; height: number }>());
  const nodes = useRef(new Map<string, View>());
  const measurement = useRef(0);
  useLayoutEffect(() => {
    live.current = visit;
    changingQuery.current = false;
    suppress.current = false;
    setHighlight(null);
    return () => {
      live.current = null;
      gliding.current = false;
    };
  }, [visit]);
  const preview = useRef(onPreview);
  preview.current = onPreview;
  useEffect(() => {
    if (!highlight || !gliding.current) {
      if (chartToken) preview.current?.(chartToken);
      return;
    }
    preview.current?.(highlight, true);
  }, [highlight, chartToken]);
  function restore() {
    measurement.current++;
    gliding.current = false;
    setHighlight(null);
    if (chartToken) preview.current?.(chartToken);
  }
  const pointer = useRef<{ x: number; y: number } | null>(null);
  function start(token: SwapToken) {
    if (!valid() || suppress.current) return;
    suppress.current = true;
    gliding.current = true;
    setHighlight(token);
    pointer.current = null;
    const generation = ++measurement.current;
    boxes.current.clear();
    nodes.current.forEach((node, mint) =>
      node.measureInWindow((x, y, width, height) => {
        if (!valid() || measurement.current !== generation || !gliding.current) return;
        boxes.current.set(mint, { x, y, width, height });
        const p = pointer.current;
        if (p && p.x >= x && p.x < x + width && p.y >= y && p.y < y + height) setHighlight(hit(p.x, p.y));
      }),
    );
  }
  function hit(x: number, y: number) {
    return (
      results.slice(0, limit).find(({ token }) => {
        const b = boxes.current.get(token.address);
        return b && x >= b.x && x < b.x + b.width && y >= b.y && y < b.y + b.height;
      })?.token ?? null
    );
  }
  function retry() {
    if (!valid() || !failed || retried.current === visit) return;
    retried.current = visit;
    if (!pay) return c.retryTokenSearch();
    const attempt = { pending: true };
    setBalanceRetry(attempt);
    void c.retryBalances().catch(() => {}).finally(() => {
      setBalanceRetry(current => current === attempt ? { pending: false } : current);
    });
  }
  function measureCard(token: SwapToken) {
    if (!valid()) return;
    const node = nodes.current.get(token.address);
    node?.measureInWindow((x, y, width, height) => {
      if (valid() && node === nodes.current.get(token.address)) onCardBounds?.({ x, y, width, height });
    });
  }
  function choose(token: SwapToken, accessibility = false) {
    if (!valid() || gliding.current || (suppress.current && !accessibility)) return;
    measureCard(token);
    live.current = null;
    Keyboard.dismiss();
    c.selectToken(token);
  }
  return (
    <InlinePicker
      scrollKey={scope}
      swapHeight={height <= 760 ? 199 : 227}
      title={pay ? 'Pay' : 'Receive'}
      scrolling={!gliding.current}
      onClose={() => {
        if (!valid()) return;
        restore();
        if (Keyboard.isVisible()) Keyboard.dismiss();
        else {
          live.current = null;
          c.cancelPicker();
        }
      }}
      search={
        <TextInput
          value={c.tokenQuery}
          style={[
            styles.search,
            { flex: 1, minHeight: 38, fontSize: 13, backgroundColor: 'transparent', paddingVertical: 4 },
          ]}
          onPressIn={() => onSearchChange?.(true)}
          onFocus={() => onSearchChange?.(true)}
          onBlur={() => onSearchChange?.(false)}
          placeholder="Search tokens or mint"
          accessibilityLabel="Search tokens by name, symbol or mint"
          placeholderTextColor={color.dim}
          autoCorrect={false}
          autoCapitalize="none"
          onChangeText={(q) => {
            if (live.current !== visit || !enabled) return;
            restore();
            changingQuery.current = q.trim() !== query;
            setPage({ scope, limit: 20 });
            c.setTokenQuery(q);
          }}
        />
      }
    >
      {failed ? (
        <Pressable
          accessibilityRole="button"
          onPress={retry}
        >
          <Text style={styles.link}>Couldn’t load tokens · Retry</Text>
        </Pressable>
      ) : loading ? (
        <Text style={styles.note}>Searching…</Text>
      ) : !results.length ? (
        <Text style={styles.note}>No tokens found</Text>
      ) : null}
      <View
        style={styles.grid}
        onLayout={(e) => {
          const measured = e.nativeEvent.layout.width;
          if (live.current === visit && measured > 0) setGridWidth(measured);
        }}
        onTouchStart={({ nativeEvent: e }) => {
          if (!valid()) return;
          suppress.current = false;
          origin.current = { x: e.pageX, y: e.pageY };
        }}
        onTouchMove={({ nativeEvent: e }) => {
          if (!valid()) return;
          if (gliding.current) {
            pointer.current = { x: e.pageX, y: e.pageY };
            setHighlight(hit(e.pageX, e.pageY));
          } else if (Math.hypot(e.pageX - origin.current.x, e.pageY - origin.current.y) > 7)
            suppress.current = true;
        }}
        onTouchCancel={() => {
          if (!valid()) return;
          suppress.current = true;
          restore();
        }}
        onTouchEnd={() => {
          if (!valid()) return;
          if (gliding.current) restore();
        }}
      >
        {results.slice(0, limit).map(({ token, mintLabel }, index) => (
            <Animated.View
              key={token.address}
              style={{ width: mintLabel && mintLabel.length > 10 ? gridWidth : pillWidth }}
              entering={
                token.address === current.address && !query && sourcePill
                  ? travelFrom(sourcePill, 440)
                  : FadeInUp.duration(305)
                      .delay(85 + index * 18)
                      .withInitialValues({ opacity: 0, transform: [{ translateY: 12 }] })
                      .reduceMotion(ReduceMotion.System)
              }
            >
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: current.address === token.address }}
                accessibilityHint="Tap to select, or hold to preview price history"
                onLayout={() => {
                  if (token.address === current.address) measureCard(token);
                }}
                ref={(node) => {
                  if (node) nodes.current.set(token.address, node);
                  else nodes.current.delete(token.address);
                }}
                accessibilityLabel={
                  token.symbol +
                  ', ' +
                  token.name +
                  ', mint ' +
                  token.address +
                  (token.verified === false ? ', unverified' : '')
                }
                style={[
                  styles.pill,
                  current.address === token.address && styles.selected,
                  highlight?.address === token.address && styles.preview,
                ]}
                onLongPress={() => start(token)}
                delayLongPress={330}
                disabled={!enabled}
                onPress={() => choose(token)}
                accessibilityActions={[{ name: 'activate' }]}
                onAccessibilityAction={({ nativeEvent }) => {
                  if (nativeEvent.actionName === 'activate') choose(token, true);
                }}
              >
                <SwapTokenAvatar token={token} size={26} />
                <View style={{ flex: 1 }}>
                  <Text numberOfLines={1} style={styles.name}>
                    {token.symbol}
                  </Text>
                  <Text style={[styles.note, { fontSize: 10 }]} numberOfLines={1}>
                    {token.verified === false ? '⚠ ' : ''}
                    {token.balanceAtomic &&
                    /^\d+$/.test(token.balanceAtomic) &&
                    BigInt(token.balanceAtomic) > 0n
                      ? hidden
                        ? '••••'
                        : formatTokenAtomic(token.balanceAtomic, token.decimals)
                      : token.name}
                  </Text>
                  {mintLabel && <Text style={styles.mint}>{mintLabel}</Text>}
                </View>
              </Pressable>
            </Animated.View>
          ))}
      </View>
      {results.length > limit && (
        <Pressable accessibilityRole="button" onPress={() => valid() && setPage({ scope, limit: limit + 20 })}>
          <Text style={styles.link}>More tokens</Text>
        </Pressable>
      )}
    </InlinePicker>
  );
}
const styles = StyleSheet.create({
  frame: { height: 380, backgroundColor: color.navy, borderRadius: color.composerRadius, padding: 12, gap: 10 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  search: { borderRadius: 16, backgroundColor: color.card, color: color.text, padding: 12 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pill: {
    flexGrow: 1,
    minHeight: 44,
    padding: 4,
    borderRadius: 30,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: '#063343',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  mint: { color: color.text, fontSize: 10, flexShrink: 1 },
  selected: { borderColor: color.gold, backgroundColor: '#203535' },
  preview: { borderColor: color.positive, backgroundColor: '#064D50' },
  name: { color: color.text, fontWeight: '600', fontSize: 13 },
  note: { color: color.dim, fontSize: 10 },
  link: { color: color.gold, fontSize: 13, paddingVertical: 4 },
});
