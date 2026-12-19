/**
 * Shared detail-frame sections for the one MarketScreen (#651).
 *
 * Presentational only: venue logic builds a MarketDetailViewModel and this
 * file renders it. Only the chart body is venue-swapped; everything below is
 * identical across Phoenix, Pacifica, Polymarket and Meteora.
 */

import { Image } from 'expo-image';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { semantic, tokens } from '@/theme';
import type {
  MarketDetailActionBarVM,
  MarketDetailActionButtonVM,
  MarketDetailPriceRowVM,
  MarketDetailRangeVM,
  MarketDetailTopBarVM,
  NewsStoryCard,
  PositionRowVM,
  ValueTone,
} from '@/features/markets/detail-view-model';

const mono = { fontFamily: 'monospace' } as const;

function toneStyle(tone: ValueTone) {
  if (tone === 'up') return styles.toneUp;
  if (tone === 'down') return styles.toneDown;
  return styles.toneFlat;
}

export function TopBarSection({ vm }: { vm: MarketDetailTopBarVM }) {
  return (
    <View style={[styles.topBar, vm.backButton != null && { paddingVertical: 4, paddingHorizontal: 16 }]}>
      {vm.backButton ?? <Pressable hitSlop={12} onPress={vm.onBack} style={styles.backButton}>
        <Text style={styles.backGlyph}>&#8249;</Text>
      </Pressable>}
      <View style={styles.titleBlock}>
        <View style={styles.titleRow}>
          <Text
            numberOfLines={1}
            style={vm.tag || vm.titleAccessory ? styles.marketNameTagged : styles.marketName}
          >
            {vm.marketName}
          </Text>
          {vm.tag ? (
            <View style={styles.titleTag}>
              <Text style={styles.titleTagText}>{vm.tag}</Text>
            </View>
          ) : null}
          {vm.titleAccessory}
        </View>
        {vm.subtitle ? (
          <Text numberOfLines={1} style={styles.subtitle}>
            {vm.subtitle}
          </Text>
        ) : null}
      </View>
      {vm.actions ? (
        vm.actions
      ) : (
        <View style={styles.badgeRowWrap}>
          <View style={styles.venueBadge}>
            <Text style={styles.venueBadgeText}>{vm.venueBadge}</Text>
          </View>
          {vm.onInfoPress ? (
            <Pressable hitSlop={12} onPress={vm.onInfoPress} style={styles.infoButton}>
              <Text style={styles.infoGlyph}>i</Text>
            </Pressable>
          ) : null}
        </View>
      )}
    </View>
  );
}

export function PriceRowSection({ vm }: { vm: MarketDetailPriceRowVM }) {
  return (
    <View style={styles.priceRow}>
      <Text style={styles.priceBig}>{vm.price}</Text>
      {vm.caption ? <Text style={styles.priceCaption}>{vm.caption}</Text> : null}
      {vm.change ? <Text style={[styles.changeText, toneStyle(vm.change.tone)]}>{vm.change.text}</Text> : null}
      {vm.live ? <View style={styles.liveDotRow} /> : null}
      {vm.secondaryStat ? (
        <View style={styles.secondaryStat}>
          <Text style={styles.secondaryStatLabel}>{vm.secondaryStat.label}</Text>
          <Text style={styles.secondaryStatValue}>{vm.secondaryStat.value}</Text>
        </View>
      ) : null}
      {vm.trailing ? <View style={styles.priceTrailing}>{vm.trailing}</View> : null}
    </View>
  );
}

export function RangeNewsStrip({ vm }: { vm: MarketDetailRangeVM }) {
  if (vm.ranges.length === 0 && !vm.onToggleNews) return null;
  return (
    <View style={styles.rangeStrip}>
      <View style={styles.rangePills}>
        {vm.ranges.map((range) => {
          const active = range === vm.activeRange;
          return (
            <Pressable key={range} onPress={() => vm.onSelectRange(range)} style={[styles.rangePill, active && styles.rangePillActive]}>
              <Text style={[styles.rangePillText, active && styles.rangePillTextActive]}>{range}</Text>
            </Pressable>
          );
        })}
      </View>
      {vm.onToggleNews ? (
        <Pressable hitSlop={8} onPress={vm.onToggleNews} style={[styles.newsToggle, !vm.newsVisible && styles.newsToggleOff]}>
          <Text style={[styles.newsToggleText, !vm.newsVisible && styles.newsToggleTextOff]}>News</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function NewsRailSection({ stories }: { stories: readonly NewsStoryCard[] }) {
  if (stories.length === 0) return null;
  return (
    <View style={styles.newsRail}>
      {stories.map((story) => {
        const body = (
          <View style={styles.newsCard}>
            {story.imageUrl ? (
              <Image source={story.imageUrl} style={styles.newsThumbWrap} contentFit="cover" />
            ) : (
              <View style={styles.newsThumbWrap}>
                <Text style={styles.newsFallback}>{story.fallbackText ?? '&#10022;'}</Text>
              </View>
            )}
            <View style={styles.newsBody}>
              <Text style={styles.newsLabel} numberOfLines={1}>
                {story.label}
              </Text>
              <Text style={styles.newsTime}>{story.timeLabel}</Text>
            </View>
          </View>
        );
        if (story.onOpen) {
          return (
            <Pressable key={story.id} onPress={story.onOpen}>
              {body}
            </Pressable>
          );
        }
        return <View key={story.id}>{body}</View>;
      })}
    </View>
  );
}

export function PositionRowsSection({
  title,
  rows,
  footer,
}: {
  title: string;
  rows: readonly PositionRowVM[];
  footer?: string;
}) {
  if (rows.length === 0 && !footer) return null;
  return (
    <View style={styles.positionsSection}>
      <Text style={styles.positionsTitle}>{title}</Text>
      {rows.map((row) => {
        const body = (
          <View style={styles.positionRow}>
            <View style={styles.positionLeft}>
              <Text style={styles.positionTitle} numberOfLines={1}>
                {row.title}
              </Text>
              <Text style={styles.positionDetail} numberOfLines={1}>
                {row.detail}
              </Text>
            </View>
            <View style={styles.positionRight}>
              <Text style={[styles.positionValue, mono, toneStyle(row.tone)]}>{row.value}</Text>
              {row.actions?.length ? (
                <View style={styles.positionActions}>
                  {row.actions.map((action) => (
                    <Pressable key={action.label} hitSlop={8} onPress={action.onPress} style={styles.positionAction}>
                      <Text style={styles.positionActionText}>{action.label}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
            </View>
          </View>
        );
        if (row.onRowPress) {
          return (
            <Pressable key={row.id} onPress={row.onRowPress}>
              {body}
            </Pressable>
          );
        }
        return <View key={row.id}>{body}</View>;
      })}
      {footer ? <Text style={styles.positionsFooter}>{footer}</Text> : null}
    </View>
  );
}

// #1125: per-variant bar skins, additive over the shared pair — 'outline'
// (Meteora pool detail's gold bar) joins without touching 'primary'/'secondary'.
function actionButtonSkin(variant: MarketDetailActionButtonVM['variant']) {
  if (variant === 'primary') return styles.actionBarPrimary;
  if (variant === 'outline') return styles.actionBarOutline;
  return styles.actionBarSecondary;
}

function actionButtonText(variant: MarketDetailActionButtonVM['variant']) {
  if (variant === 'primary') return styles.actionBarPrimaryText;
  if (variant === 'outline') return styles.actionBarOutlineText;
  return styles.actionBarSecondaryText;
}

function actionButtonSpinnerColor(variant: MarketDetailActionButtonVM['variant']) {
  if (variant === 'primary') return styles.actionBarPrimaryText.color;
  if (variant === 'outline') return styles.actionBarOutlineText.color;
  return semantic.text.accent;
}

export function PinnedActionBarSection({ vm }: { vm: MarketDetailActionBarVM }) {
  const bar = vm.transparent ? [styles.actionBar, styles.transparentBar] : styles.actionBar;
  if (!vm.connected) {
    return (
      <View style={bar}>
        <Pressable onPress={vm.onConnect} style={styles.connectButton}>
          <Text style={styles.connectButtonText}>{vm.connectLabel ?? vm.connectReason ?? 'Connect wallet to trade'}</Text>
        </Pressable>
      </View>
    );
  }
  const buttons = vm.buttons.map((button) => (
    <Pressable
      key={button.label}
      onPress={button.onPress}
      disabled={button.disabled}
      style={[
        styles.actionBarButton,
        actionButtonSkin(button.variant),
        button.disabled && styles.actionBarBarButtonDisabled,
      ]}
    >
      {button.busy ? (
        <ActivityIndicator size="small" color={actionButtonSpinnerColor(button.variant)} />
      ) : (
        <Text style={actionButtonText(button.variant)}>{button.label}</Text>
      )}
    </Pressable>
  ));
  // #1164: without a line, skeleton or caption the bar stays the single
  // button row it has always been (every venue but Meteora's pool bar).
  if (vm.line == null && !vm.lineLoading && vm.footnote == null) {
    return <View style={bar}>{buttons}</View>;
  }
  return (
    <View style={bar}>
      <View style={styles.actionBarStack}>
        {vm.lineLoading ? (
          <View style={styles.actionBarLineSkeleton} />
        ) : vm.line ? (
          <Text style={styles.actionBarLine}>{vm.line}</Text>
        ) : null}
        <View style={styles.actionBarButtonRow}>{buttons}</View>
        {vm.footnote ? <Text style={styles.actionBarFootnote}>{vm.footnote}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: tokens.spacing.md,
    paddingVertical: tokens.spacing.sm,
    gap: tokens.spacing.sm,
  },
  backButton: {
    width: 28,
    height: 28,
    borderRadius: tokens.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: semantic.background.lift,
  },
  backGlyph: {
    color: semantic.text.primary,
    fontSize: tokens.fontSize.lg,
    marginTop: -2,
  },
  marketName: {
    flex: 1,
    color: semantic.text.primary,
    fontSize: tokens.fontSize.lg,
    fontWeight: '700',
  },
  // The title block holds the name row and, under it, an optional subtitle
  // (Meteora pool detail: the fee and bin step).
  titleBlock: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  subtitle: {
    color: semantic.text.dim,
    fontSize: tokens.fontSize.xs,
    fontVariant: ['tabular-nums'],
  },
  // Name + tag row (#1095): when a tag is present, the name sizes to its
  // content (and truncates) so the tag sits right after it, mock-style.
  titleRow: {
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: tokens.spacing.xs,
  },
  marketNameTagged: {
    flexShrink: 1,
    color: semantic.text.primary,
    fontSize: tokens.fontSize.lg,
    fontWeight: '700',
  },
  titleTag: {
    paddingHorizontal: tokens.spacing.sm,
    paddingVertical: 2,
    borderRadius: tokens.radius.full,
    backgroundColor: semantic.background.lift,
  },
  titleTagText: {
    color: semantic.text.dim,
    fontSize: tokens.fontSize.xs,
    fontWeight: '600',
  },
  badgeRowWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: tokens.spacing.xs,
  },
  venueBadge: {
    paddingHorizontal: tokens.spacing.sm,
    paddingVertical: 2,
    borderRadius: tokens.radius.full,
    backgroundColor: semantic.background.topCardOverlay,
    overflow: 'hidden',
  },
  venueBadgeText: {
    color: semantic.text.accentDim,
    fontSize: tokens.fontSize.xs,
    fontWeight: '700',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
  },
  infoButton: {
    width: 24,
    height: 24,
    borderRadius: tokens.radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: semantic.border.muted,
  },
  infoGlyph: {
    color: semantic.text.dim,
    fontSize: tokens.fontSize.sm,
    fontWeight: '700',
  },
  priceRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    paddingHorizontal: tokens.spacing.md,
    paddingBottom: tokens.spacing.xs,
    gap: tokens.spacing.sm,
  },
  priceBig: {
    color: semantic.text.primary,
    fontSize: tokens.fontSize.xl,
    fontWeight: '700',
  },
  priceCaption: {
    color: semantic.text.dim,
    fontSize: tokens.fontSize.sm,
  },
  // Trailing control (#1095): vertically centered — a baseline-aligned
  // bordered control next to the tall price would ride on the text baseline.
  priceTrailing: {
    alignSelf: 'center',
    marginLeft: 'auto',
  },
  changeText: {
    fontSize: tokens.fontSize.md,
    fontWeight: '600',
  },
  liveDotRow: {
    width: 6,
    height: 6,
    borderRadius: tokens.radius.full,
    backgroundColor: tokens.colors.live,
    alignSelf: 'center',
  },
  secondaryStat: {
    marginLeft: 'auto',
    alignItems: 'flex-end',
  },
  secondaryStatLabel: {
    color: semantic.text.faint,
    fontSize: tokens.fontSize.xs,
    textTransform: 'uppercase',
  },
  secondaryStatValue: {
    color: semantic.text.dim,
    fontSize: tokens.fontSize.sm,
    fontWeight: '600',
  },
  rangeStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: tokens.spacing.md,
    paddingVertical: tokens.spacing.xs,
    gap: tokens.spacing.sm,
  },
  rangePills: {
    flexDirection: 'row',
    gap: tokens.spacing.xs,
  },
  rangePill: {
    paddingHorizontal: tokens.spacing.sm,
    paddingVertical: 3,
    borderRadius: tokens.radius.sm,
    backgroundColor: semantic.background.lift,
  },
  rangePillActive: {
    backgroundColor: semantic.text.accent,
  },
  rangePillText: {
    color: semantic.text.dim,
    fontSize: tokens.fontSize.xs,
    fontWeight: '700',
  },
  rangePillTextActive: {
    color: semantic.text.primary,
  },
  newsToggle: {
    marginLeft: 'auto',
    paddingHorizontal: tokens.spacing.sm,
    paddingVertical: 3,
    borderRadius: tokens.radius.sm,
    backgroundColor: semantic.background.lift,
  },
  newsToggleOff: {
    opacity: 0.45,
  },
  newsToggleText: {
    color: semantic.text.dim,
    fontSize: tokens.fontSize.xs,
    fontWeight: '700',
  },
  newsToggleTextOff: {
    color: semantic.text.faint,
  },
  newsRail: {
    paddingHorizontal: tokens.spacing.md,
    paddingBottom: tokens.spacing.sm,
    gap: tokens.spacing.xs,
  },
  newsCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: semantic.background.surfaceRaised,
    borderRadius: tokens.radius.md,
    borderWidth: 1,
    borderColor: semantic.border.muted,
    padding: tokens.spacing.sm,
    gap: tokens.spacing.sm,
  },
  newsThumbWrap: {
    width: 34,
    height: 34,
    borderRadius: tokens.radius.sm,
    backgroundColor: semantic.background.lift,
    alignItems: 'center',
    justifyContent: 'center',
  },
  newsFallback: {
    color: semantic.text.accentDim,
    fontSize: tokens.fontSize.md,
  },
  newsBody: {
    flex: 1,
    gap: 2,
  },
  newsLabel: {
    color: semantic.text.primary,
    fontSize: tokens.fontSize.md,
    fontWeight: '600',
  },
  newsTime: {
    color: semantic.text.faint,
    fontSize: tokens.fontSize.xs,
  },
  positionsSection: {
    paddingHorizontal: tokens.spacing.md,
    paddingBottom: tokens.spacing.md,
    gap: tokens.spacing.xs,
  },
  positionsTitle: {
    color: semantic.text.dim,
    fontSize: tokens.fontSize.sm,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
  },
  actionBarBarButtonDisabled: {
    opacity: 0.45,
  },
  positionsFooter: {
    color: semantic.text.faint,
    fontSize: tokens.fontSize.xs,
  },
  positionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: semantic.background.surfaceRaised,
    borderRadius: tokens.radius.md,
    borderWidth: 1,
    borderColor: semantic.border.muted,
    paddingVertical: tokens.spacing.sm,
    paddingHorizontal: tokens.spacing.md,
  },
  positionLeft: {
    flex: 1,
    gap: 2,
    paddingRight: tokens.spacing.sm,
  },
  positionTitle: {
    color: semantic.text.primary,
    fontSize: tokens.fontSize.md,
    fontWeight: '700',
  },
  positionDetail: {
    color: semantic.text.faint,
    fontSize: tokens.fontSize.xs,
  },
  positionRight: {
    alignItems: 'flex-end',
    gap: 4,
  },
  positionValue: {
    fontSize: tokens.fontSize.md,
    fontWeight: '700',
  },
  positionActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: tokens.spacing.xs,
  },
  positionAction: {
    paddingHorizontal: tokens.spacing.sm,
    paddingVertical: 3,
    borderRadius: tokens.radius.sm,
    backgroundColor: semantic.background.lift,
  },
  positionActionText: {
    color: semantic.text.dim,
    fontSize: tokens.fontSize.xs,
    fontWeight: '700',
  },
  actionBar: {
    flexDirection: 'row',
    gap: tokens.spacing.sm,
    paddingHorizontal: tokens.spacing.md,
    paddingTop: tokens.spacing.sm,
    paddingBottom: tokens.spacing.lg,
    backgroundColor: semantic.background.nav,
    borderTopWidth: 1,
    borderTopColor: semantic.border.nav,
  },
  transparentBar: { backgroundColor: 'transparent', borderTopWidth: 0 },
  actionBarButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: tokens.spacing.md,
    borderRadius: tokens.radius.md,
  },
  // #1164: the buttons row when the bar carries a line/caption — the same
  // row `styles.actionBar` draws by itself for bars without them.
  actionBarButtonRow: {
    flexDirection: 'row',
    gap: tokens.spacing.sm,
  },
  actionBarPrimary: {
    backgroundColor: semantic.text.accent,
  },
  actionBarSecondary: {
    backgroundColor: semantic.background.lift,
    borderWidth: 1,
    borderColor: semantic.border.muted,
  },
  actionBarPrimaryText: {
    color: semantic.background.screen,
    fontSize: tokens.fontSize.md,
    fontWeight: '800',
  },
  actionBarSecondaryText: {
    color: semantic.text.primary,
    fontSize: tokens.fontSize.md,
    fontWeight: '800',
  },
  // #1125: Meteora pool detail's Create position bar — the mock's .btn
  // (1px gold outline, gold text, transparent fill, 48px tall, radius 6).
  actionBarOutline: {
    minHeight: 48,
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: semantic.text.accentDim,
  },
  actionBarOutlineText: {
    color: semantic.text.accentDim,
    fontSize: 15,
    fontWeight: '600',
  },
  // #1164: Meteora pool detail's optional line above the buttons — the
  // mock's .sticky p (small dim text, 8px under it), with `actionBarStack`
  // turning the bar into a column when any of line / skeleton / caption
  // is set (bars without them keep the single button row, exactly as is).
  actionBarStack: {
    flex: 1,
    gap: tokens.spacing.sm,
  },
  actionBarLine: {
    color: semantic.text.dim,
    fontSize: 12,
  },
  actionBarLineSkeleton: {
    height: 12,
    width: '60%',
    borderRadius: 4,
    backgroundColor: semantic.background.lift,
    opacity: 0.6,
  },
  // #1164: the refresh caption under the bar's buttons (the mock's 11px
  // faint "Updated … ago" line).
  actionBarFootnote: {
    color: semantic.text.faint,
    fontSize: 11,
  },
  connectButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: tokens.spacing.md,
    borderRadius: tokens.radius.md,
    backgroundColor: semantic.background.lift,
    borderWidth: 1,
    borderColor: semantic.border.nav,
  },
  connectButtonText: {
    color: semantic.text.accentDim,
    fontSize: tokens.fontSize.md,
    fontWeight: '700',
  },
  toneUp: {
    color: semantic.sentiment.positive,
  },
  toneDown: {
    color: semantic.sentiment.negative,
  },
  toneFlat: {
    color: semantic.text.dim,
  },
});
