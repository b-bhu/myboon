import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Rect, Stop, SvgXml } from 'react-native-svg';
import { SOLANA_MARK_SVG } from '@/features/wallet/components/ChainMarks';
import { CONNECT_COPY } from '@/features/wallet/components/connect.flow';
import { tokens } from '@/theme';

const { bone, accent, walletCore, viridian } = tokens.colors;
const coral = '#ff876e';
const wave = Array.from({ length: 18 }, (_, i) =>
  `M${36 + i * 3} ${95 + i * 4} c92 -4 68 -104 125 -99 q28 1 41 49`,
).join(' ');

export type WalletRow = {
  key: string;
  label: string;
  address: string | null;
  status: string;
};

export function shortWalletAddress(address: string) {
  return address.length > 10 ? `${address.slice(0, 4)}…${address.slice(-4)}` : address;
}

function CardArt({ evm }: { evm: boolean }) {
  return (
    <Svg pointerEvents="none" style={StyleSheet.absoluteFill} width="100%" height="100%" viewBox="0 0 180 90" preserveAspectRatio="none">
      <Defs>
        <LinearGradient id="tint" x1="0%" y1={evm ? '0%' : '100%'} x2="100%" y2={evm ? '100%' : '0%'}>
          <Stop offset="0" stopColor={evm ? '#203760' : '#07514e'} />
          <Stop offset="0.5" stopColor={evm ? '#2c3f70' : '#16364f'} />
          <Stop offset="1" stopColor={evm ? '#384780' : '#442d6c'} />
        </LinearGradient>
      </Defs>
      <Rect width="180" height="90" fill="url(#tint)" />
      <Path d={wave} fill="none" stroke={bone} opacity={0.21} strokeWidth={0.55} />
    </Svg>
  );
}

export function WalletCards({ rows, copiedKey, handleCopy }: {
  rows: WalletRow[];
  copiedKey: string | null;
  handleCopy: (key: string, address: string) => Promise<void>;
}) {
  return (
    <View style={s.cards}>
      {rows.map(({ key, label, address, status }) => {
        const evm = key === 'evm';
        const copied = copiedKey === key;
        const name = key === 'embedded' ? 'Embedded Solana' : label;
        const content = (
          <View style={s.cardTitle}>
            {evm ? (
              <Svg width={24} height={24} viewBox="0 0 24 24">
                <Path fill="#b3c7ff" d="M12 0 3.8 12 12 16.5 20.2 12ZM12 18.3 3.8 14 12 24 20.2 14Z" />
              </Svg>
            ) : <SvgXml xml={SOLANA_MARK_SVG} width={24} height={22} />}
            <Text style={s.chain}>{name}</Text>
            {!!address && <MaterialIcons name={copied ? 'check' : 'content-copy'} size={20} color={bone} />}
          </View>
        );
        if (!address) {
          return (
            <View key={key} accessible accessibilityLabel={name + ', ' + status}
              style={[s.card, s.offline, evm && s.evmOffline]}>
              {content}
              <Text style={[s.status, evm && s.evmStatus]}>{status}</Text>
            </View>
          );
        }
        return (
          <Pressable
            key={key}
            accessibilityRole="button"
            accessibilityLabel={copied ? name + ' address copied' : 'Copy ' + name + ' address'}
            accessibilityHint={address}
            onPress={() => void handleCopy(key, address)}
            style={({ pressed }) => [s.card, pressed && s.pressed]}
          >
            <CardArt evm={evm} />
            {content}
            <Text accessibilityLiveRegion="polite" style={s.address}>
              {copied ? CONNECT_COPY.copied : shortWalletAddress(address)}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function SheetHeading({ title, detail, badge, status }: {
  title: string;
  detail?: string;
  badge?: 'wallet' | 'logout' | 'error' | 'account';
  status?: 'ready' | 'offline';
}) {
  return (
    <View style={s.heading}>
      {badge && (
        <View style={s.badge}>
          {badge === 'account' ? <Text style={s.initial}>{title.charAt(0).toUpperCase()}</Text>
            : <MaterialIcons name={badge === 'wallet' ? 'account-balance-wallet' : badge === 'error' ? 'error-outline' : 'logout'} size={25} color={walletCore} />}
        </View>
      )}
      <View style={s.headingText}>
        <Text accessibilityRole="header" style={s.title}>{title}</Text>
        {!!detail && (
          <View style={s.detailRow}>
            {status && <View style={[s.dot, status === 'offline' && s.amber]} />}
            <Text style={s.detail}>{detail}</Text>
          </View>
        )}
      </View>
    </View>
  );
}

export function AccountFooter({ busy, restoring, onExport, onLogout }: {
  busy: boolean;
  restoring: boolean;
  onExport?: () => void;
  onLogout: () => void;
}) {
  return (
    <View style={s.footer}>
      {onExport && (
        <>
          <Pressable accessibilityRole="button" disabled={busy} onPress={onExport} style={s.action}>
            <MaterialIcons name="key" color={bone} size={22} />
            <Text style={s.label}>Export &amp; recovery</Text>
          </Pressable>
          <View style={s.rule} />
        </>
      )}
      <Pressable accessibilityRole="button" disabled={busy || restoring} onPress={onLogout} style={s.action}>
        <MaterialIcons name="logout" size={21} color={coral} />
        <Text style={[s.label, s.danger]}>{busy ? 'Logging out…' : CONNECT_COPY.logout}</Text>
      </Pressable>
    </View>
  );
}

const s = StyleSheet.create({
  heading: { flex: 1, flexDirection: 'row', gap: 12, alignItems: 'center', minHeight: 48 },
  headingText: { flex: 1, gap: 4 },
  title: { fontSize: 21, fontWeight: '700', color: bone, letterSpacing: -0.55 },
  detailRow: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  dot: { width: 11, height: 11, borderRadius: 6, backgroundColor: viridian },
  amber: { backgroundColor: accent },
  detail: { flexShrink: 1, fontSize: 15, color: bone },
  badge: { width: 49, height: 49, borderRadius: 25, backgroundColor: accent, alignItems: 'center', justifyContent: 'center' },
  initial: { fontSize: 25, fontWeight: '800', color: walletCore },
  cards: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  card: {
    flexGrow: 1, flexBasis: 138, minWidth: 0, paddingHorizontal: 12, paddingVertical: 13,
    borderWidth: 1, borderRadius: 16, borderColor: '#ffffff35', overflow: 'hidden', gap: 10,
  },
  pressed: { opacity: 0.8 },
  cardTitle: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  chain: { flex: 1, fontSize: 18, fontWeight: '700', color: bone },
  address: { fontSize: 17, fontFamily: 'monospace', color: bone },
  offline: { backgroundColor: '#073745', borderColor: '#61e6bd' },
  evmOffline: { borderColor: '#b2c5ff' },
  status: { fontSize: 14, fontWeight: '600', color: '#61e6bd' },
  evmStatus: { color: '#b2c5ff' },
  footer: { borderTopColor: '#508090', borderTopWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingTop: 4 },
  rule: { backgroundColor: '#508090', height: 24, width: 1, marginHorizontal: 'auto' },
  action: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, flexShrink: 1 },
  label: { flexShrink: 1, fontWeight: '700', fontSize: 16, color: bone },
  danger: { color: coral },
});
