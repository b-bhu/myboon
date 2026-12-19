import type { MeteoraPoolDetail } from '@myboon/shared/meteora';
import { View } from 'react-native';
import { TokenIcon } from '@/components/TokenIcon';
import { mintRef, useTokenIdentities } from '@/lib/token-identity';
import { tokens } from '@/theme';

type Token = MeteoraPoolDetail['tokenX'];

export function PositionTokenIcon({ token, size }: { token: Token; size: number }) {
  const ref = mintRef(token.address);
  const identities = useTokenIdentities([ref]);
  return <TokenIcon identity={identities.get(ref)} venueIconUrl={token.iconUrl} letter={token.symbol} size={size} />;
}

export function PairIcons({ pool, size }: { pool: MeteoraPoolDetail; size: number }) {
  return <View style={{ flexDirection: 'row', alignItems: 'center' }}>
    <PositionTokenIcon token={pool.tokenX} size={size} />
    <View style={{ marginLeft: -size * 0.3, padding: 2, borderRadius: size, backgroundColor: tokens.colors.ground }}>
      <PositionTokenIcon token={pool.tokenY} size={size} />
    </View>
  </View>;
}
