import { View } from 'react-native';

import { MarketChart } from '@/features/charts/market-chart';
import {
  MarketChartToolbar,
  type MarketChartToolbarProps,
} from '@/features/charts/market-chart-toolbar';
import { marketChartTheme } from '@/features/charts/market-chart.theme';
import { PriceChartPanel, priceProps } from './price-chart';
import type { LegacyMarketChartProps, MarketChartV2Props } from '@/features/charts/market-chart.types';

export type MarketChartPanelProps = LegacyPanelProps | MarketChartV2Props;

interface LegacyPanelProps
  extends Omit<LegacyMarketChartProps, 'mode'>,
    Omit<MarketChartToolbarProps, 'price'> {
  /** The price at the left of the toolbar. Defaults to the latest close, formatted. */
  readonly price?: MarketChartToolbarProps['price'];
}

/**
 * The chart with its toolbar on top: price left, interval dropdown and
 * candles/line switch right. A dumb component: the screen passes the candles,
 * the mode, the intervals and the formatters; it fetches nothing.
 */
export function MarketChartPanel(props: MarketChartPanelProps) {
  return props.preset === 'v2' ? <PriceChartPanel {...priceProps(props)} /> : <LegacyPanel {...props} />;
}

function LegacyPanel({
  price,
  timeframes,
  timeframeKey,
  onTimeframeChange,
  mode,
  onModeChange,
  extraControls,
  ...chartProps
}: LegacyPanelProps) {
  const latest = chartProps.candles.at(-1);
  const priceText = price ?? (latest ? chartProps.formatPrice(latest.close) : '—');

  return (
    <View style={{ backgroundColor: marketChartTheme.colors.canvas }}>
      <MarketChartToolbar
        price={priceText}
        timeframes={timeframes}
        timeframeKey={timeframeKey}
        onTimeframeChange={onTimeframeChange}
        mode={mode}
        onModeChange={onModeChange}
        extraControls={extraControls}
      />
      <MarketChart {...chartProps} mode={mode} />
    </View>
  );
}
