import { useCallback, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { readFeed } from '../feed/use-replay';
import { connectionPath, connections, identityFor, stillAvailable, type Section, type Target } from './connections';
import { styles } from './TokenChecks';

const sectionNames = { jupiter: 'Jupiter', phoenix: 'Phoenix', story: 'Story', updates: 'Updates' };

function Links({ mint, section, onOpen }: { mint: string; section: Section; onOpen?: () => void }) {
  const router = useRouter();
  const [items, setItems] = useState<Target[]>([]);
  const [busy, setBusy] = useState('initial');
  const [message, setMessage] = useState('');
  const request = useRef<AbortController | null>(null);
  const path = connectionPath(mint, section);
  const load = useCallback(async (target?: Target) => {
    if (!path || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(target?.id ?? 'initial');
    setMessage('');
    try {
      const result = await readFeed<Parameters<typeof connections>[2]>(path, controller.signal);
      if (controller.signal.aborted) return;
      const rows = connections(mint, section, result);
      setItems(rows);
      if (!target) return;
      const current = stillAvailable(target, rows);
      if (!current) {
        setMessage('This link is no longer available.');
        return;
      }
      onOpen?.();
      router.push(current.route);
    } catch {
      if (!controller.signal.aborted) setMessage(sectionNames[section] + ' unavailable');
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy('');
      }
    }
  }, [mint, path, section, router, onOpen]);
  useFocusEffect(useCallback(() => {
    void load();
    return () => {
      request.current?.abort();
      request.current = null;
    };
  }, [load]));
  if (!path) return null;
  const article = section === 'updates';
  return <>
    {items.map(target => <Pressable key={target.id} accessibilityRole="link"
      accessibilityState={{ busy: busy === target.id, disabled: !!busy }} disabled={!!busy}
      style={[styles.section, { paddingVertical: 8, minHeight: 44, justifyContent: 'center' }]}
      onPress={() => void load(target)}>
      {target.date && <Text style={styles.note}>{new Date(target.date).toLocaleString(undefined, {
        day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit',
      })}</Text>}
      <Text style={article ? styles.value : styles.link}>{target.label}  ›</Text>
      {busy === target.id && <Text style={styles.note}>Checking availability…</Text>}
    </Pressable>)}
    {!!message && <Pressable accessibilityRole="button" onPress={() => void load()}>
      <Text accessibilityLiveRegion="polite" style={styles.link}>{message} · Retry</Text>
    </Pressable>}
    {!items.length && busy === 'initial' && <Text style={styles.note}>Checking {sectionNames[section]}…</Text>}
    {article && !busy && !items.length && !message && <Text style={styles.note}>No public updates for this token yet.</Text>}
  </>;
}

export function TokenActions({ mint, onOpen }: { mint: string; onOpen?: () => void }) {
  return <View key={mint}>
    <Links mint={mint} section="phoenix" onOpen={onOpen} />
    <Links mint={mint} section="jupiter" onOpen={onOpen} />
  </View>;
}

export function TokenConnections({ mint }: { mint: string }) {
  return <>
    <TokenActions mint={mint} />
    {identityFor(mint) && <View key={mint} style={styles.panel}>
      <Text accessibilityRole="header" style={styles.value}>MyBoon updates</Text>
      <Links mint={mint} section="story" />
      <Links mint={mint} section="updates" />
    </View>}
  </>;
}
