import type { MeteoraPoolDetail } from '@myboon/shared/meteora';
import { StyleSheet, Text, View } from 'react-native';

import { TokenIcon } from '@/components/TokenIcon';
import { reserveSplit, thinPool } from '../meteora.pool-numbers';
import { METEORA_COLORS as c } from '../meteora.theme';

function amountLabel(value: number) {
  if (value > 0 && value < 0.0001) return value.toExponential(2);
  return value.toLocaleString('en-US', { maximumFractionDigits: value >= 100 ? 0 : value >= 1 ? 2 : 5 });
}

function shareLabel(share: number, rounded: number) {
  if (share > 0 && rounded === 0) return '<1%';
  if (share < 1 && rounded === 100) return '>99%';
  return rounded + '%';
}

export function PoolComposition({ pool, iconX, iconY, reloadKey }: {
  pool: MeteoraPoolDetail; iconX: string | null; iconY: string | null; reloadKey: number;
}) {
  const split = reserveSplit(pool.tokenXAmount, pool.tokenYAmount, pool.currentPrice);
  const percent = split ? Math.round(split.shareX * 100) : 0;
  function reserve(symbol: string, iconUrl: string | null, tint: string, share: string, amount: number) {
    return <View style={s.row}>
      <TokenIcon identity={{ iconUrl }} letter={symbol} size={24} tint={tint} reloadKey={reloadKey} />
      <Text style={s.symbol} numberOfLines={1}>{symbol}</Text>
      <Text style={[s.share, { color: tint }]}>{share}</Text>
      <Text style={s.amount} numberOfLines={1} adjustsFontSizeToFit>{amountLabel(amount)}</Text>
    </View>;
  }
  return <>
    {thinPool(pool.tvlUsd) && <Text style={s.warning}>Very little liquidity. Review the pool size before depositing.</Text>}
    {split && <View style={s.section}>
      <Text style={s.title} accessibilityRole="header">Pool composition</Text>
      <View style={s.bar}>
        {split.shareX > 0 && <View style={{ flex: split.shareX, backgroundColor: c.reserveX }} />}
        {split.shareY > 0 && <View style={{ flex: split.shareY, backgroundColor: c.reserveY }} />}
      </View>
      {reserve(pool.tokenX.symbol, iconX, c.reserveX, shareLabel(split.shareX, percent), split.amountX)}
      {reserve(pool.tokenY.symbol, iconY, c.reserveY, shareLabel(split.shareY, 100 - percent), split.amountY)}
    </View>}
  </>;
}

const s = StyleSheet.create({
  section: { marginTop: 12, borderTopWidth: 1, borderTopColor: c.border, paddingTop: 14, paddingBottom: 12 },
  title: { fontSize: 16, color: c.text, fontWeight: '700' },
  bar: { marginTop: 13, marginBottom: 8, height: 8, flexDirection: 'row', gap: 3, overflow: 'hidden', borderRadius: 3 },
  row: { minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 9 },
  symbol: { fontSize: 14, fontWeight: '700', color: c.text, maxWidth: '32%' },
  share: { fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] },
  amount: { textAlign: 'right', flex: 1, fontSize: 14, fontWeight: '600', fontVariant: ['tabular-nums'], color: c.text },
  warning: { fontSize: 13, paddingVertical: 8, color: c.accent },
});
