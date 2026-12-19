/**
 * View-model contract for the shared market detail screen (#651).
 *
 * Pure-refactor frame: the venue composition modules build this object from
 * data lifted verbatim from the four legacy detail screens. Only the chart
 * body is venue-swapped; every other section renders from these props.
 */

import type { ReactNode } from 'react';

import type { RsiPaneData } from '@/features/charts/market-chart.rsi';

export type ValueTone = 'up' | 'down' | 'flat';

export interface MarketDetailTopBarVM {
  /** Market name, truncating to one line. */
  marketName: string;
  /** Venue badge word inside the bar. */
  venueBadge: string;
  backButton?: React.ReactNode;
  onBack: () => void;
  onInfoPress?: () => void;
  /**
   * Small tag right after the name (Meteora pool detail: "0.04% · bin 4",
   * #1095). When present the name sizes to its content and truncates
   * instead of filling the bar.
   */
  tag?: string;
  /** A second line under the name (Meteora pool detail: the fee and bin step). */
  subtitle?: string;
  /** Control placed right after the name on its line (Meteora pool detail: the tier-count tag). */
  titleAccessory?: ReactNode;
  /**
   * Venue controls replacing the badge + "i" button block at the bar's
   * right edge (Meteora pool detail: favourite star + AppProfileButton with
   * the open-position count, #1095). No "i" button renders when present.
   */
  actions?: ReactNode;
}

export interface MarketDetailPriceRowVM {
  /** Formatted price, already scrub/live resolved. */
  price: string;
  change?: { text: string; tone: ValueTone } | null;
  /** Small quote caption right after the price ("USDC per SOL", #1095). */
  caption?: string;
  /**
   * Trailing control at the row's right edge (Meteora pool detail: the
   * reading-window dropdown, #1095); centered instead of baseline-aligned.
   */
  trailing?: ReactNode;
  /** One venue-supplied secondary stat (perp funding, volume, resolution date). */
  secondaryStat?: { label: string; value: string } | null;
  /** Liveness indicator for venues with a push feed. */
  live?: boolean;
}

export interface MarketDetailRangeVM {
  ranges: readonly string[];
  activeRange: string;
  onSelectRange: (range: string) => void;
  /** News toggle rendered on the same line, right-aligned. */
  newsVisible: boolean;
  onToggleNews?: () => void;
}

export interface NewsStoryCard {
  id: string;
  label: string;
  timeLabel: string;
  imageUrl?: string | null;
  fallbackText?: string;
  onOpen?: () => void;
}

export interface PositionRowVM {
  id: string;
  title: string;
  detail: string;
  value: string;
  tone: ValueTone;
  onRowPress?: () => void;
  actions?: { label: string; onPress: () => void }[];
}

export interface MarketDetailActionButtonVM {
  label: string;
  /** Bar buttons always open the action sheet; a venue handler runs first. */
  onPress?: () => void;
  /**
   * Bar look per venue, additive (#1125): 'primary' and 'secondary' stay the
   * shared filled/lifted pair every venue keeps; 'outline' is the Meteora
   * pool detail bar — 1px gold outline, gold text, transparent fill.
   */
  variant: 'primary' | 'secondary' | 'outline';
  disabled?: boolean;
  busy?: boolean;
  /** Opt out of the frame sheet (venue opens its own surface instead). */
  opensSheet?: boolean;
}

export interface MarketDetailActionBarVM {
  /** Use the surrounding screen surface instead of the navigation background. */
  transparent?: boolean;
  connected: boolean;
  /** Shown as the single connect action + reason when no wallet is linked. */
  connectReason?: string;
  /** Word for the single action's button (defaults to the connect wording). */
  connectLabel?: string;
  onConnect?: () => void;
  /**
   * #1164, Meteora pool detail: one small dim line above the buttons — the
   * position's native cost, the could-not-load refresh prompt, or nothing.
   * `lineLoading` draws a skeleton bar in the line's place instead (the
   * estimate or pool still loading). `footnote` is the quiet "Updated …
   * ago" caption under the buttons while a refresh runs. Other venues set
   * none of these and render exactly as before.
   */
  line?: string;
  lineLoading?: boolean;
  footnote?: string;
  /**
   * One or two actions; the sticky bar's buttons read left to right
   * (Meteora pool detail renders one since #1095 — refresh rides on the
   * scroll's pull-to-refresh instead of a bar button).
   */
  buttons: [MarketDetailActionButtonVM, ...MarketDetailActionButtonVM[]];
}

export interface MarketDetailViewModel {
  topBar: MarketDetailTopBarVM;
  /** Omit where the chart's own toolbar carries the price (Meteora pool detail). */
  priceRow?: MarketDetailPriceRowVM;
  range: MarketDetailRangeVM;
  /** Inline market-level notice (failed fetch with retry); null hides it. */
  notice?: ReactNode;
  /** Chart body — the only venue-swapped region of the screen. */
  chartBody: ReactNode;
  /**
   * RSI pane inputs from the venue's candle chart (#656). Omit on venues
   * without a candle chart (Polymarket renders outcome probability lines) —
   * the frame then hides the pane entirely rather than leaving an empty stub.
   */
  rsi?: RsiPaneData;
  /** News marker cards; an empty list hides the rail entirely. */
  newsStories: readonly NewsStoryCard[];
  positionsTitle: string;
  positionRows: readonly PositionRowVM[];
  /**
   * Venue body replacing the frame's position rows when supplied (Polymarket's
   * picks/stats panel). Empty positionRows hide the section when no body given.
   */
  positionsBody?: ReactNode;
  /** Transient position-action feedback (submitted, failures). */
  positionsMessage?: string;
  actionBar: MarketDetailActionBarVM;
  /** Sheet content opened by the action bar (moved order form until C lands). */
  actionSheet?: ReactNode;
}

export const MARKET_DETAIL_RANGES = ['1H', '4H', '1D', '1W'] as const;
