import { Image, View } from 'react-native';
import Svg, { Path, SvgXml } from 'react-native-svg';
import { tokens } from '@/theme';
import { METEORA_MARK_SVG, ORCA_MARK_SVG, PHOENIX_MARK_SVG, POLYMARKET_MARK_SVG, RAYDIUM_MARK_SVG } from '../marketBrandAssets';
import type { AppId } from '../shortcuts/preferences';

const c = tokens.colors;
const badges = {
  polymarket: POLYMARKET_MARK_SVG.replace('<path ', '<path fill-rule="evenodd" '),
  phoenix: PHOENIX_MARK_SVG, meteora: METEORA_MARK_SVG, orca: ORCA_MARK_SVG,
  raydium: RAYDIUM_MARK_SVG,
};

export function LauncherMark({ id, size }: { id: AppId; size: number }) {
  const large = size > 34;
  const native = id === 'spot' || id === 'swap';
  const backgroundColor = id === 'polymarket' ? c.bone : id === 'kamino' ? '#051D38'
    : !large ? 'transparent' : native ? c.lift : c.backgroundDark;
  const scale = id === 'orca' || id === 'kamino' || id === 'meteora' ? 1
    : id === 'polymarket' ? 0.66 : !large ? 0.9 : id === 'raydium' ? 0.76 : 0.64;
  const width = Math.round(size * scale);
  return <View style={{ width: size, height: size, borderRadius: size * 0.26, alignItems: 'center',
    justifyContent: 'center', backgroundColor, overflow: 'hidden' }}>
    {id === 'kamino' ? <Image source={require('../../../assets/branding/kamino.png')} style={{ width, height: width }} />
      : native ? <Svg width={width} height={width} viewBox="0 0 38 38" fill="none">
        {id === 'swap' ? <>
          <Path d="M3 15V11H32L24 3" stroke={c.bone} strokeWidth={3.5} strokeLinejoin="round" />
          <Path d="M35 23V27H6L14 35" stroke={c.accent} strokeWidth={3.5} strokeLinejoin="round" />
        </> : <>
          <Path d="M6 31V17m17 16V15m9 7V5" stroke={c.bone} strokeWidth={2} />
          <Path d="M6 27v-6m17 7v-9m9-2V9" stroke={c.bone} strokeWidth={6} />
          <Path d="M14.5 3v20" stroke={c.accent} strokeWidth={2} />
          <Path d="M14.5 8v10" stroke={c.accent} strokeWidth={6} />
        </>}
      </Svg> : <SvgXml xml={badges[id]} width={width} height={width} />}
  </View>;
}
