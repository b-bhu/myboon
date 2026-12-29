import type { Position, SecureClient } from '@polymarket/client';
import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useFocusedAppStateInterval } from '@/hooks/useFocusedAppStateInterval';
import { usePolymarketWallet } from '@/hooks/usePolymarketWallet';
import { semantic, tokens } from '@/theme';
import { matchesOwner } from '../operationRecovery';
import type { PolymarketInspectionTarget } from '../polymarket.navigation';
import { isPolymarketTradeEvent, usePolymarketUserStream } from '../usePolymarketUserStream';
import { ownedPositionHref } from './positionLink';
import { heldForEvent } from './readSale';

/** Only the expanded question performs a private read. The two assets remain
 * distinct even if the user changes which side's odds they are inspecting. */
export function OwnedPicks({ targets }: { targets: PolymarketInspectionTarget[] }) {
  const { client, polygonAddress: signer, tradingAddress: wallet } = usePolymarketWallet();
  if (!client || !wallet || !signer || !targets.length || !matchesOwner(client, { signer, wallet })) return null;
  return <Links key={JSON.stringify([wallet, signer, targets])}
    client={client} signer={signer} wallet={wallet} targets={targets} />;
}

function Links({ client, signer, wallet, targets }: {
  client: SecureClient; signer: string; wallet: string; targets: PolymarketInspectionTarget[];
}) {
  const router = useRouter();
  const id = targets[0].eventId;
  const [held, show] = useState<Position[] | null>();
  const active = useRef(false);
  const request = useRef<AbortController | null>(null);
  const load = useCallback(async () => {
    if (!active.current) return;
    request.current?.abort();
    const next = new AbortController();
    request.current = next;
    try {
      const positions = await heldForEvent(client, { signer, wallet }, id, next.signal);
      if (!next.signal.aborted) show(positions);
    } catch { if (!next.signal.aborted) show(null); }
  }, [client, wallet, signer, id]);
  useFocusEffect(useCallback(() => {
    active.current = true;
    return () => { active.current = false; request.current?.abort(); };
  }, []));
  useFocusedAppStateInterval(load, 30_000, { resetKey: load, runImmediately: true });
  usePolymarketUserStream(client, event => {
    if (isPolymarketTradeEvent(event) || (event && typeof event === 'object' && 'type' in event && event.type === 'order')) {
      void load();
    }
  }, load);
  if (held === null) return <Pressable accessibilityRole="button" style={s.link} onPress={load}>
    <Text style={s.note}>Couldn’t check your shares. Retry</Text>
  </Pressable>;
  return <>{targets.map(target => {
    const matches = held?.filter(row => row.assetId === target.assetId && row.conditionId === target.conditionId &&
      row.status === 'OPEN' && !row.archived && Number(row.currentSize) > 0 && (!row.eventId || row.eventId === id));
    if (matches?.length !== 1 || target.eventId !== id) return null;
    const label = 'Manage ' + matches[0].outcome + ' shares';
    return <Pressable accessibilityRole="button" accessibilityLabel={label} key={target.assetId} style={s.link}
      onPress={() => {
        if (active.current && matchesOwner(client, { signer, wallet })) router.push(ownedPositionHref({
          asset: target.assetId, conditionId: target.conditionId, proxyWallet: wallet,
        }));
      }}>
      <Text style={s.action}>{label}</Text>
    </Pressable>;
  })}</>;
}

const s = StyleSheet.create({
  link: { minHeight: 44, justifyContent: 'center' },
  action: { color: tokens.colors.accent, fontSize: 16, fontWeight: '600' },
  note: { color: semantic.text.dim, fontSize: 14 },
});
