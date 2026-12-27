import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Pressable, Text, View, useWindowDimensions } from 'react-native';
import RangeIndicator from '@/components/ui/RangeIndicator';
import { TokenIcon } from '@/components/TokenIcon';
import { swapTheme as c } from '@/features/swap/swap.theme';
import { account, useMarkets, useRead } from '@/features/perps/profile/reads';
import { focusOrigin, type WalletProfileLauncher } from '@/features/perps/profile/launcher';
import {
  accountLifetime,
  renewAfter,
  amount,
  estimate,
  markAt,
  rows,
  type Position,
  type Listing,
} from '@/features/perps/profile/model';
import { usd, wrapSymbol } from '@/features/perps/profile/ui';
import { decimal } from '@/features/perps/trade/draft';
import { Link, Tray, h } from './HoldingCards';

type Props = {
  solana: string;
  session: string;
  active: boolean;
  epoch: number;
  profile: WalletProfileLauncher;
  links: (count?: number) => ReactNode;
  canMove: boolean;
  move: () => void;
};

// Unmount the entire private reader, including cached listings, on loss of visibility.
export function PhoenixHoldingCards(props: Props) {
  const [foreground, set] = useState(AppState.currentState === 'active');
  useLayoutEffect(() => {
    const listener = AppState.addEventListener('change', (state) => set(state === 'active'));
    set(AppState.currentState === 'active');
    return () => listener.remove();
  }, []);
  return foreground && props.active ? (
    <Snapshot key={JSON.stringify([props.session, props.solana])} {...props} />
  ) : null;
}

async function loadSnapshot(owner: string, signal: AbortSignal) {
  const data = await account(owner, signal);
  // Do not let an unusable position become a false empty state or an unstable tray key.
  const seen = new Set<string>();
  for (const child of data.accounts ?? []) {
    if (!Number.isSafeInteger(child.subaccountIndex) || child.subaccountIndex < 0) throw Error();
    for (const p of child.positions) {
      const key = child.subaccountIndex + ':' + p.symbol + ':' + p.positionSequenceNumber;
      if (
        !p.symbol?.trim() ||
        !/^\d+$/.test(p.positionSequenceNumber) ||
        seen.has(key) ||
        (!/^-?\d+$/.test(p.basePositionLots) && !/^-?\d+(\.\d{1,18})?$/.test(p.basePositionUnits ?? ''))
      )
        throw Error();
      seen.add(key);
    }
  }
  return data;
}

function Snapshot({ solana, epoch, profile, links, canMove, move }: Props) {
  const [attempt, bump] = useState(0);
  const [selected, select] = useState<string | null>(null);
  const [now, tick] = useState(Date.now);
  const load = useCallback((signal: AbortSignal) => loadSnapshot(solana, signal), [solana]);
  const read = useRead(true, epoch + attempt, load);
  const { at, value: data, renew, loading, failed } = read;
  const expired = (time: number) => at === undefined || time < at || time - at >= accountLifetime;
  const asOf = Date.now();
  const stale = expired(asOf) || !!failed || (!!loading && !read.background);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (at !== undefined && !failed && !loading && (asOf < at || now - at >= renewAfter))
      renew();
  }, [at, failed, loading, now, renew, asOf]);
  // A manual refresh pauses markets until the replacement account arrives.
  // Its re-enable already loads the catalog, without a second epoch request.
  const markets = useMarkets(data, {}, !!data?.accounts && !stale, 0);
  const { positions, orders } = useMemo(() => rows(data?.accounts ?? [], markets), [data, markets]);
  const current = positions.find((p) => p.key === selected);
  const confirmed =
    !stale && !!data?.accounts && data.status !== 'activation_required' && data.status !== 'unregistered';
  const count = confirmed && !orders.some((o) => o.state === 'unknown') ? orders.length : undefined;
  const pending = !!data?.pending;
  const restricted = data?.status === 'restricted';
  const canManage = confirmed && data.status === 'ready' && data.pending === null;
  const origin = useRef<View | null>(null);
  const live = useRef<object | null>(null);
  const generation = {};
  useLayoutEffect(() => {
    live.current = generation;
    return () => {
      live.current = null;
    };
  });
  useLayoutEffect(() => {
    if (selected && !current) select(null);
  }, [selected, current]);
  function dismiss() {
    if (live.current !== generation) return;
    live.current = null;
    select(null);
    requestAnimationFrame(() => {
      if (live.current) focusOrigin(origin.current ?? profile.positions.current ?? profile.heading.current);
    });
  }
  function depart(market?: Listing) {
    if (live.current !== generation || !current || !canManage || expired(Date.now())) return;
    if (market && (!market.route || market.stale || markets.get(current.symbol) !== market)) return;
    live.current = null;
    select(null);
    profile.open('positions', market?.route ? { route: market.route, id: market.id } : undefined);
  }
  const setup = data?.status === 'activation_required' || data?.status === 'unregistered';
  const status =
    failed && !data
      ? 'Positions unavailable'
      : !data
        ? 'Loading positions…'
        : stale
          ? 'Positions may be stale'
          : setup
            ? 'Finish setup in Profile'
            : restricted
              ? 'Trading restricted · Read-only'
              : pending
                ? 'Account update pending'
                : positions.length
                  ? positions.length + ' open'
                  : 'No open positions';
  const listing = current && markets.get(current.symbol);
  const facts = current && describe(current, listing, asOf, stale);
  return (
    <>
      <View style={h.row}>
        <Text style={h.note}>{status}</Text>
        <Link
          disabled={!canMove}
          press={() => {
            if (live.current === generation && canMove) move();
          }}
        >
          Move USDC
        </Link>
      </View>
      {pending && (setup || restricted) && <Text style={h.note}>Account update pending</Text>}
      {stale && (failed || data) && (
        <Link
          disabled={!!loading}
          press={() => {
            if (live.current === generation) bump((n) => n + 1);
          }}
        >
          {loading ? 'Refreshing positions…' : 'Retry'}
        </Link>
      )}
      {setup && !stale && <Link press={() => profile.open('positions')}>Open Profile ↗</Link>}
      <View style={h.grid}>
        {positions.map((p) => (
          <PositionCard
            key={p.key}
            p={p}
            listing={markets.get(p.symbol)}
            now={asOf}
            stale={stale}
            selected={selected === p.key}
            inspect={(node) => {
              if (live.current !== generation || selected) return;
              origin.current = node;
              select(p.key);
            }}
          />
        ))}
      </View>
      {links(count)}
      {current && facts && (
        <Tray title={facts.title} close={dismiss}>
          {stale && <Text style={h.note}>Positions may be stale</Text>}
          {restricted && <Text style={h.note}>Trading restricted · Read-only</Text>}
          {pending && <Text style={h.note}>Account update pending</Text>}
          <Text style={h.label}>
            {facts.account} · {facts.size}
          </Text>
          <View style={h.row}>
            <Text style={h.note}>Entry {usd(amount(current.entry), false, true)}</Text>
            <Text style={h.note}>{facts.mark}</Text>
            {current.liq !== null && (
              <Text style={h.note}>Est. liquidation {usd(current.liq, false, true)}</Text>
            )}
          </View>
          <Text style={h.label}>Est. gross P&amp;L {facts.result}</Text>
          <Text style={h.note}>Before fees and funding</Text>
          <Text style={h.label}>{facts.exits}</Text>
          <Text style={h.note}>
            Reported triggers may cover only part of the position. Execution is not guaranteed.
          </Text>
          {canManage && <Link press={() => depart()}>Manage in Profile ↗</Link>}
          {canManage && !!listing?.route && !listing.stale && (
            <Link press={() => depart(listing)}>View market ↗</Link>
          )}
        </Tray>
      )}
    </>
  );
}

function endpoint(level: Position['left']) {
  const price = amount(level.price);
  return {
    price,
    text:
      level.exit + ' ' + (price !== null ? usd(price, false, true) : level.ambiguous ? 'uncertain' : 'unset'),
    color: price === null ? c.dim : level.exit === 'TP' ? c.positive : c.error,
  };
}
function describe(p: Position, listing: Listing | undefined, now: number, stale: boolean) {
  const mark = markAt(listing, now);
  const value = estimate(p, mark, stale);
  const crossed = p.left.price !== null && p.right.price !== null && p.left.price > p.right.price;
  const left = endpoint(crossed ? p.right : p.left);
  const right = endpoint(crossed ? p.left : p.right);
  const distinct = left.price !== null && right.price !== null && left.price !== right.price;
  const side = p.long ? 'Long' : 'Short';
  const units = p.quantity === null ? '—' : decimal(p.quantity < 0n ? -p.quantity : p.quantity);
  return {
    title: p.symbol + '-PERP · ' + side,
    side,
    account: p.child ? 'Isolated ' + p.child : 'Cross',
    size: units + ' ' + p.symbol,
    mark: mark
      ? 'Mark ' +
        usd(mark.value, false, true) +
        (mark.stale ? ' (' + Math.floor(mark.age / 1000) + 's ago)' : '')
      : 'Mark unavailable',
    result: usd(value, true),
    color: value === null ? c.dim : value === 0 ? c.text : value > 0 ? c.positive : c.error,
    left,
    right,
    crossed,
    exits: left.text + ' · ' + right.text + (crossed ? ' · Range uncertain' : ''),
    min: distinct ? left.price : 0,
    max: distinct ? right.price : 1,
    dot: !mark || mark.stale || stale || crossed ? null : distinct ? mark.value : 0.5,
  };
}

function PositionCard({
  p,
  listing,
  now,
  stale,
  selected,
  inspect,
}: {
  p: Position;
  listing?: Listing;
  now: number;
  stale: boolean;
  selected: boolean;
  inspect: (node: View | null) => void;
}) {
  const ref = useRef<View>(null);
  const { width, fontScale } = useWindowDimensions();
  const f = describe(p, listing, now, stale);
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityState={{ expanded: selected }}
      accessibilityLabel={[
        f.title,
        f.account,
        stale && 'Stale',
        'Est. gross P&L ' + f.result,
        f.mark,
        f.exits,
      ]
        .filter(Boolean)
        .join('. ')}
      onPress={() => inspect(ref.current)}
      style={[
        h.card,
        {
          width: width / fontScale < 350 ? '100%' : '49%',
          backgroundColor: c.navy,
          borderColor: selected ? c.gold : c.border,
          padding: 0,
        },
      ]}
    >
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ paddingHorizontal: 10, paddingTop: 9, gap: 4, flexGrow: 1 }}
      >
        <View style={h.row}>
          <TokenIcon size={21} identity={{ iconUrl: listing?.icon ?? null }} letter={p.symbol[0]} />
          <Text style={[h.label, { fontSize: 13, flex: 1 }]}>{wrapSymbol(p.symbol)}</Text>
          <Text style={[h.note, { color: p.long ? c.positive : c.error, fontWeight: '600' }]}>{f.side}</Text>
        </View>
        <Text style={h.note}>{f.account}</Text>
        <Text style={[h.label, { fontSize: 17, color: f.color }]}>{f.result}</Text>
        <Text style={h.note}>Est. gross P&amp;L</Text>
        <Text style={h.note}>{f.mark}</Text>
        {f.crossed && <Text style={h.note}>Range uncertain</Text>}
        <RangeIndicator
          splitEdge
          min={f.min}
          max={f.max}
          mark={f.dot}
          startColor={f.left.color}
          endColor={f.right.color}
          startLabel={f.left.text}
          endLabel={f.right.text}
          description={f.exits}
        />
      </View>
    </Pressable>
  );
}
