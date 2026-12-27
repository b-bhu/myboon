import { Text, View } from 'react-native';
import type { Holding } from '@myboon/shared/wallet-summary';
import { SvgXml } from 'react-native-svg';
import { TokenIcon } from '@/components/TokenIcon';
import { POLYMARKET_MARK_SVG } from '@/features/home/marketBrandAssets';
import { SOLANA_MARK_SVG } from './ChainMarks';
import { USDC } from '../asset-ownership';
import { swapTheme as c } from '@/features/swap/swap.theme';
import { SOL_ADDRESS } from '../token-history';
import { polymarketCash } from '../asset-sources';
import { tokenName } from './holding-allocation';

export function TokenMark({ item, icon = null }: { item: Holding; icon?: string | null }) {
  const cash = polymarketCash(item);
  const dollar = item.kind === 'spl' && item.mint === USDC;
  if (!cash && !dollar && item.mint !== SOL_ADDRESS) {
    return <TokenIcon key={item.assetKey + ':' + icon} identity={{ iconUrl: icon }} letter={tokenName(item)} size={32} />;
  }
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center',
        backgroundColor: cash ? '#F5FAFC' : dollar ? '#2775ca' : c.card,
      }}
    >
      {dollar ? (
        <Text allowFontScaling={false} style={{ fontSize: 20, fontWeight: '600', color: 'white' }}>$</Text>
      ) : (
        <SvgXml xml={cash ? POLYMARKET_MARK_SVG : SOLANA_MARK_SVG} width={22} height={22} />
      )}
    </View>
  );
}
