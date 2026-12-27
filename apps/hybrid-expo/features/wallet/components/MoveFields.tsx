import { useState, type RefObject } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { SvgXml } from 'react-native-svg';
import { SwapTokenAvatar } from '@/features/swap/components/AssetSwap';
import { formatUsd, formatTokenNumber } from '@/features/swap/swap.format';
import { swapTheme as color } from '@/features/swap/swap.theme';
import { PACIFICA_MARK_SVG, PHOENIX_MARK_SVG, POLYMARKET_MARK_SVG } from '@/features/home/marketBrandAssets';
import { InlinePicker } from './WalletTokenPicker';
import type { MoveAppKey, MovePlace, MoveOption, MovePlan } from '../move/move-plan';
import type { MoveQuote } from '../move/move-quote';
import { authorization } from '../move/move-review';

const marks: Record<MoveAppKey, string> = {
  polymarket: POLYMARKET_MARK_SVG,
  phoenix: PHOENIX_MARK_SVG,
  pacifica: PACIFICA_MARK_SVG,
};
export type SidePick = { place: MovePlace; prefilled: boolean };
export type Side = 'from' | 'to';

export function currency(place: MovePlace) {
  return place.kind === 'token' ? place.token.symbol : place.app === 'polymarket' ? 'pUSD' : 'USDC';
}

function venue(place: MovePlace) {
  return place.kind === 'token' ? 'Solana' : place.app[0].toUpperCase() + place.app.slice(1);
}

function endpoint(place: MovePlace) {
  return venue(place) + ' · ' + currency(place);
}

function Mark({ place }: { place: MovePlace }) {
  return place.kind === 'app' ? (
    <View style={styles.mark}>
      <SvgXml xml={marks[place.app]} width={16} height={16} />
    </View>
  ) : (
    <SwapTokenAvatar token={place.token} size={24} />
  );
}

export function MoveEndpoint({
  side,
  pick,
  balance,
  open,
  button,
  unavailable,
}: {
  side: Side;
  pick: SidePick;
  balance: string;
  open: (side: Side) => void;
  button: RefObject<View | null>;
  unavailable?: boolean;
}) {
  const { width, fontScale } = useWindowDimensions();
  const place = pick.place;
  const label = unavailable ? 'Unavailable' : venue(place);
  return (
    <View style={{ width: width <= 355 ? '48%' : '45%', alignItems: 'flex-end', gap: 4 }}>
      <Pressable
        ref={button}
        onPress={() => open(side)}
        accessibilityRole="button"
        accessibilityLabel={
          'Choose ' +
          side +
          ', ' +
          (unavailable ? label : endpoint(place)) +
          (pick.prefilled ? ', prefilled' : '')
        }
        style={styles.pill}
      >
        {!unavailable && <Mark place={place} />}
        <View style={{ flexShrink: 1 }}>
          <Text numberOfLines={fontScale > 1 ? undefined : 1} adjustsFontSizeToFit style={styles.name}>
            {label}
          </Text>
          {!unavailable && <Text style={styles.label}>{currency(place)}</Text>}
        </View>
        <MaterialIcons
          name={pick.prefilled ? 'lock' : 'expand-more'}
          color={pick.prefilled ? color.gold : color.dim}
          size={14}
        />
      </Pressable>
      <Text
        testID={'move-' + side + '-balance'}
        style={styles.balance}
        accessibilityLabel={balance}
        adjustsFontSizeToFit
        minimumFontScale={0.75}
        numberOfLines={fontScale > 1 ? undefined : 2}
      >
        {balance}
      </Text>
    </View>
  );
}

export interface MoveChoice {
  option: MoveOption;
  selected: boolean;
  prefilled: boolean;
  disabled: boolean;
  detail: string;
}

export function MovePicker({
  side,
  choices,
  loading,
  failed,
  close,
  select,
  onSearch,
  retry,
}: {
  side: Side;
  choices: MoveChoice[];
  loading: boolean;
  failed: boolean;
  close: () => void;
  select: (place: MovePlace) => void;
  onSearch: (focused: boolean) => void;
  retry: () => void;
}) {
  const [query, setQuery] = useState('');
  const { height, fontScale } = useWindowDimensions();
  const search = query.trim().toLowerCase();
  const visible = choices.filter(({ option: { name, id, place } }) =>
    [name, id, currency(place), venue(place), place.kind === 'token' ? place.token.name : ''].some((value) =>
      value?.toLowerCase().includes(search),
    ),
  );
  const wide = fontScale > 1.1;
  return (
    <InlinePicker
      title={side === 'from' ? 'From' : 'To'}
      onClose={close}
      scrollKey={search}
      swapHeight={Math.max(1, fontScale) * (height <= 760 ? 199 : 227)}
      search={
        <TextInput
          value={query}
          onChangeText={setQuery}
          accessibilityLabel="Search app or token"
          autoCorrect={false}
          autoCapitalize="none"
          onFocus={() => onSearch(true)}
          onPressIn={() => onSearch(true)}
          onBlur={() => onSearch(false)}
          style={{ flex: 1, color: color.text, paddingHorizontal: 8, fontSize: 13, minHeight: 40 }}
          placeholder="Search app or token"
          placeholderTextColor={color.dim}
        />
      }
    >
      {failed ? (
        <Pressable accessibilityRole="button" style={styles.retry} onPress={retry}>
          <Text style={styles.name}>Balances unavailable · Retry</Text>
        </Pressable>
      ) : loading ? (
        <Text style={styles.label}>Loading balances…</Text>
      ) : (
        !visible.length && <Text style={styles.label}>No matching places</Text>
      )}
      {(['app', 'token'] as const).map((kind) => {
        const rows = visible.filter((row) => row.option.place.kind === kind);
        if (!rows.length) return null;
        return (
          <View key={kind} style={{ gap: 5, paddingBottom: 9 }}>
            <Text style={styles.label}>{kind === 'app' ? 'APPS' : 'SOLANA'}</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
              {rows.map(({ option, selected, prefilled, disabled, detail }, index) => {
                const place = option.place;
                const name = place.kind === 'app' ? endpoint(place) : option.name;
                const small = (prefilled ? 'Prefilled · ' : '') + detail;
                return (
                  <Pressable
                    key={option.id + index}
                    disabled={disabled}
                    onPress={disabled ? undefined : () => select(place)}
                    accessibilityRole="button"
                    accessibilityLabel={'Move ' + side + ' ' + name}
                    accessibilityValue={{ text: small }}
                    accessibilityState={{ selected, disabled }}
                    style={[
                      styles.pill,
                      {
                        width: wide ? '100%' : '48.5%',
                        borderRadius: 14,
                        opacity: disabled ? 0.55 : 1,
                        borderColor: selected ? color.gold : '#185A70',
                      },
                    ]}
                  >
                    <Mark place={place} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.name}>{name}</Text>
                      <Text style={styles.label}>{small}</Text>
                    </View>
                  </Pressable>
                );
              })}
            </View>
          </View>
        );
      })}
    </InlinePicker>
  );
}

export function MoveFacts({
  from,
  to,
  plan,
  quote,
  open,
  show,
  close,
  pending,
  failure,
  canRetry,
}: {
  from: MovePlace;
  to: MovePlace;
  plan: MovePlan;
  quote: MoveQuote | null;
  open: boolean;
  show: () => void;
  close: () => void;
  pending: boolean;
  failure: string | null;
  canRetry: boolean;
}) {
  const steps = plan.ok ? plan.steps : [];
  const count = steps.length + (steps.length === 1 ? ' step' : ' steps');
  const time =
    quote &&
    (quote.timeSeconds >= 120
      ? '~' + Math.round(quote.timeSeconds / 60) + ' min'
      : '~' + quote.timeSeconds + ' sec');
  const previous = !!quote && (pending || !!failure);
  const facts = quote ? count + ' · ' + formatUsd(quote.fees.totalUsd) + ' fees · ' + time : count;
  const status = failure ?? (pending ? (quote ? 'Refreshing quote…' : 'Getting a quote…') : null);
  const caption = previous ? 'Previous estimate · ' + facts : facts;
  return (
    <View testID="move-facts" style={{ minHeight: 39, justifyContent: 'center' }}>
      {!!steps.length && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={'Review route, ' + caption + (status ? ', ' + status : '')}
          onPress={show}
          style={{
            minHeight: 39,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'center',
            opacity: previous ? 0.65 : 1,
          }}
        >
          <Text style={[styles.name, { color: color.dim, flexShrink: 1, textAlign: 'center' }]}>{caption}</Text>
          <MaterialIcons name="chevron-right" size={17} color={color.dim} />
        </Pressable>
      )}
      {open && (
        <Modal transparent visible onRequestClose={close}>
          <View
            accessibilityViewIsModal
            style={{ flex: 1, backgroundColor: '#0008', justifyContent: 'flex-end' }}
          >
            <View
              style={{
                backgroundColor: '#031F2C',
                borderRadius: 20,
                padding: 20,
                paddingBottom: 40,
                maxHeight: '85%',
              }}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Back to Move"
                onPress={close}
                style={{ minHeight: 44, justifyContent: 'center' }}
              >
                <Text style={styles.name}>Back to Move</Text>
              </Pressable>
              <ScrollView contentContainerStyle={{ gap: 14 }}>
                <Text accessibilityRole="header" style={styles.name}>
                  {endpoint(from)} → {endpoint(to)}
                </Text>
                {steps.length > 1 && (
                  <Text style={styles.label}>Via Solana · USDC</Text>
                )}
                {steps.map((step, index) => (
                  <View key={index} style={{ gap: 4 }}>
                    <Text style={styles.name}>{index + 1}. {step.name}</Text>
                    <Text style={styles.label}>{authorization(step)}</Text>
                  </View>
                ))}
                {!steps.length && <Text style={styles.label}>Route unavailable</Text>}
                {status && (
                  <Text accessibilityLiveRegion="polite" style={styles.name}>
                    {status}{canRetry ? '. Go back to Move to retry.' : ''}
                  </Text>
                )}
                {quote && (
                  <View style={{ gap: 8, opacity: previous ? 0.65 : 1 }}>
                    <Text style={styles.name}>{previous ? 'Previous estimate' : 'Estimated costs'}</Text>
                    <Text style={styles.label}>Network · {formatUsd(quote.fees.networkUsd)}</Text>
                    {(quote.fees.appUsd > 0 || steps.some((step) => step.kind !== 'swap')) && (
                      <Text style={styles.label}>App or bridge · {formatUsd(quote.fees.appUsd)}</Text>
                    )}
                    {(quote.fees.swapUsd > 0 || steps.some((step) => step.kind === 'swap')) && (
                      <Text style={styles.label}>Swap · {formatUsd(quote.fees.swapUsd)}</Text>
                    )}
                    <Text style={styles.name}>Total estimated fees · {formatUsd(quote.fees.totalUsd)}</Text>
                    <Text style={styles.label}>Estimated time · {time}</Text>
                    <Text style={styles.name}>
                      Estimated receipt · {formatTokenNumber(quote.receiveUi)} {currency(to)}
                    </Text>
                  </View>
                )}
              </ScrollView>
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  mark: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#031F2C',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pill: {
    flexDirection: 'row',
    gap: 5,
    alignItems: 'center',
    paddingVertical: 5,
    paddingHorizontal: 8,
    minHeight: 44,
    borderRadius: 24,
    backgroundColor: '#063343',
    borderWidth: 1,
    borderColor: '#185A70',
  },
  name: { color: color.text, fontSize: 13, fontWeight: '600' },
  label: { color: color.dim, fontSize: 11, fontVariant: ['tabular-nums'] },
  balance: { fontSize: 11, fontVariant: ['tabular-nums'], color: color.dim, textAlign: 'right' },
  retry: { minHeight: 44, justifyContent: 'center' },
});
