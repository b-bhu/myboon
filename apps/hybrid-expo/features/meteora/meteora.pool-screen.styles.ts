import { StyleSheet } from 'react-native';
import { tokens } from '@/theme/tokens';
import { METEORA_COLORS } from './meteora.theme';
import { METEORA_SCREEN_MARGIN } from './meteora.layout';

export const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: METEORA_COLORS.screen,
  },
  // #1110: the chart block escapes the screen gutter only so the price
  // chart's canvas runs edge to edge; the block's own padding puts the
  // numbers block, the "Price Chart" title, the timeframe row and the legend
  // back inside the METEORA_SCREEN_MARGIN gutter. Margin and padding must
  // stay exactly balanced against the constant.
  fullWidthChart: {
    marginHorizontal: -METEORA_SCREEN_MARGIN,
    paddingHorizontal: METEORA_SCREEN_MARGIN,
  },
  // #1110: blocks outside the chart block (the on-screen notices and the
  // positions block below the chart) sit inside the same gutter.
  screenSideMargin: {
    marginHorizontal: METEORA_SCREEN_MARGIN,
  },
  // The tier-count tag after the pair name in the header (mock: Pool detail >
  // top; the same small outlined tag the Pools list uses): layers glyph and
  // the number of tiers.
  tiersTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    borderWidth: 1,
    borderColor: METEORA_COLORS.border,
    borderRadius: tokens.radius.xs,
    paddingHorizontal: 4,
    height: 17,
  },
  tiersTagCount: {
    fontFamily: 'monospace',
    fontSize: tokens.fontSize.xs,
    fontWeight: '600',
    color: METEORA_COLORS.textDim,
  },  // Chart skeleton (#1095): the pool body's loading bars were folded into
  // MeteoraPoolSkeleton (#1126); the style stays pinned at the gutter for
  // the layout contract (#1110).
  chartSkeleton: {
    minHeight: 232,
    paddingVertical: 8,
    paddingHorizontal: METEORA_SCREEN_MARGIN,
    gap: 10,
    justifyContent: 'flex-start',
  },
  // Header controls (#1095): the favourite star and the profile icon with
  // its open-position badge — the Pools header's overlay (#1090).
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  favoriteButton: {
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerProfile: {
    width: 44,
    height: 44,
  },
  headerProfileBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: METEORA_COLORS.text,
    paddingHorizontal: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerProfileBadgeText: {
    color: METEORA_COLORS.onAccent,
    fontFamily: 'monospace',
    fontSize: 11,
    fontWeight: '700',
    lineHeight: 16,
    textAlign: 'center',
  },
  headerPressed: {
    opacity: 0.68,
  },
  // Inline notice (pool fetch failed)
  noticeCard: {
    padding: 14,
    marginHorizontal: METEORA_SCREEN_MARGIN,
    gap: 6,
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: METEORA_COLORS.border,
    backgroundColor: METEORA_COLORS.surfaceRaised,
  },
  noticeTitle: {
    color: METEORA_COLORS.text,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '800',
  },
  // #1126: the could-not-load states. `dimmedBlock` sits over the earlier
  // data the strip keeps on screen; the centered block is the no-data state
  // (mock frame `Pool detail > could not load, no data yet`).
  dimmedBlock: {
    opacity: 0.55,
  },
  loadErrorCenter: {
    minHeight: 480,
    gap: 12,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  loadErrorCenterTitle: {
    color: METEORA_COLORS.text,
    fontSize: 18,
    lineHeight: 24,
    fontWeight: '700',
    textAlign: 'center',
  },
  loadErrorCenterText: {
    color: METEORA_COLORS.textDim,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
  },
  loadErrorRetryButton: {
    minHeight: 44,
    marginTop: 4,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: METEORA_COLORS.accent,
  },
  loadErrorRetryText: {
    color: METEORA_COLORS.accent,
    fontSize: 14,
    fontWeight: '600',
  },
  // Position draft sheet
  presetRow: { flexDirection: 'row', gap: 5 },
  preset: { flex: 1, paddingVertical: 10, borderRadius: 8, alignItems: 'center', backgroundColor: METEORA_COLORS.surfaceRaised },
  presetOn: { backgroundColor: METEORA_COLORS.primary },
  presetText: { color: METEORA_COLORS.text, fontWeight: '600', fontSize: 13 },
  orderSheet: {
    gap: 8,
    paddingBottom: 8,
  },
  // #1149: the mock sheet's h3 heading with the fee tier in dim text.
  sheetHeading: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingTop: 4,
  },
  sheetHeadingTitle: {
    color: METEORA_COLORS.text,
    fontSize: 17,
    lineHeight: 22,
    fontWeight: '700',
  },
  sheetHeadingTag: {
    color: METEORA_COLORS.textDim,
    fontSize: 14,
    lineHeight: 19,
    fontWeight: '400',
  },
  amountSection: {
    gap: 8,
    paddingTop: 8,
    paddingBottom: 12,
  },
  amountHeading: {
    minHeight: 32,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  // #1149: mono label row, like the mock's lbl2 line.
  amountTitle: {
    color: METEORA_COLORS.textFaint,
    fontSize: 11,
    lineHeight: 16,
    fontWeight: '600',
    letterSpacing: 0.8,
    textTransform: 'uppercase',
  },
  // #1149: the two amount rows live in one bordered card.
  amountCard: {
    borderRadius: 8,
    borderWidth: 1,
    borderColor: METEORA_COLORS.border,
    backgroundColor: METEORA_COLORS.surfaceLift,
    overflow: 'hidden',
  },
  ctaGap: {
    marginTop: 8,
  },
  priceFields: { flexDirection: 'row', gap: 10 },
  selectionExplanation: {
    color: METEORA_COLORS.textDim,
    fontSize: 11,
    lineHeight: 16,
  },
  costSummary: {
    gap: 5,
    padding: 10,
    borderRadius: 10,
    backgroundColor: METEORA_COLORS.surfaceRaised,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: METEORA_COLORS.border,
  },
  costSummaryRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 10 },
  costSummaryLabel: { flex: 1, color: METEORA_COLORS.textDim, fontSize: 11, lineHeight: 16 },
  costSummaryValue: { color: METEORA_COLORS.text, fontFamily: 'monospace', fontSize: 11, lineHeight: 16 },
  rangeSection: {
    gap: 8,
    paddingTop: 0,
    paddingBottom: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: METEORA_COLORS.border,
  },
  fieldErrorText: {
    color: METEORA_COLORS.negative,
    fontSize: 11,
    lineHeight: 15,
  },
  formLabelHint: {
    color: METEORA_COLORS.textDim,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
  },
  formLabelLink: {
    color: METEORA_COLORS.accent,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
  },
  snapRows: {
    gap: 8,
    padding: 12,
    borderRadius: tokens.radius.md,
    backgroundColor: METEORA_COLORS.surface,
  },
  previewRow: {
    minHeight: 22,
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  previewRowLabel: {
    flex: 1,
    color: METEORA_COLORS.textDim,
    fontSize: 11,
    lineHeight: 16,
  },
  previewRowValue: {
    maxWidth: '58%',
    color: METEORA_COLORS.text,
    fontFamily: 'monospace',
    fontSize: 11,
    lineHeight: 16,
    textAlign: 'right',
  },
  previewRowAccent: {
    color: METEORA_COLORS.accent,
  },
  cta: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 9,
    borderRadius: tokens.radius.md,
    backgroundColor: METEORA_COLORS.accent,
  },
  ctaDisabled: {
    backgroundColor: METEORA_COLORS.surfaceLift,
    opacity: 0.72,
  },
  ctaSuccess: {
    backgroundColor: METEORA_COLORS.positive,
    opacity: 1,
  },
  ctaError: {
    backgroundColor: METEORA_COLORS.negative,
    opacity: 1,
  },
  ctaPressed: {
    transform: [{ scale: 0.992 }],
    opacity: 0.9,
  },
  ctaText: {
    color: METEORA_COLORS.onAccent,
    fontSize: 14,
    lineHeight: 18,
    fontWeight: '900',
  },
  limitPriceField: {
    minHeight: 70,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: METEORA_COLORS.border,
    borderRadius: tokens.radius.md,
    backgroundColor: METEORA_COLORS.surfaceLift,
  },
  limitPriceInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 58,
    color: METEORA_COLORS.text,
    fontFamily: 'monospace',
    fontSize: 21,
    lineHeight: 27,
  },
  limitPriceSuffix: {
    maxWidth: 82,
    color: METEORA_COLORS.textDim,
    fontSize: 9,
    lineHeight: 13,
    textAlign: 'right',
  },
});
