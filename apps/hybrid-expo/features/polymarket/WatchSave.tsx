import AsyncStorage from '@react-native-async-storage/async-storage';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useFocusEffect } from 'expo-router';
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { ActionTray } from '@/components/ui/ActionTray';
import { ConnectionSheet } from '@/features/wallet/components/ConnectionSheet';
import { useConnectionSheet } from '@/features/wallet/components/useConnectionSheet';
import { semantic, tokens } from '@/theme';
import { changeWatchlist, loadWatchlist, saveOptions, watchKey, type SaveSelection, type WatchSave } from './watchlistState';

type Action = Parameters<typeof changeWatchlist>[3];

// A wallet change must clear private state without remounting the public
// detail or interrupting an independent access draft returning from login.
export function useWatchlist(wallet: string | null) {
  const [owner, setOwner] = useState(wallet);
  const [items, setItems] = useState<WatchSave[]>();
  const [failed, setFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const [removed, setRemoved] = useState<WatchSave>();
  const generation = useRef(0);
  const busy = useRef(false);
  if (owner !== wallet) {
    setOwner(wallet);
    setItems(undefined);
    setRemoved(undefined);
    setLoading(false);
    setSaving(false);
    setError(false);
    setFailed(false);
  }
  const refresh = useCallback(() => {
    if (!wallet) return;
    const id = ++generation.current;
    setLoading(true);
    void loadWatchlist(AsyncStorage, wallet).then(value => {
      if (id !== generation.current) return;
      setItems(value);
      setFailed(false);
    }).catch(() => {
      if (id === generation.current) setFailed(true);
    }).finally(() => { if (id === generation.current) setLoading(false); });
  }, [wallet]);
  useFocusEffect(useCallback(() => {
    refresh();
    return () => { generation.current++; busy.current = false; setSaving(false); };
  }, [refresh]));
  async function change(save: WatchSave, action: Action) {
    if (!wallet || busy.current || !items || loading || failed) return false;
    busy.current = true;
    const id = ++generation.current;
    setSaving(true);
    setError(false);
    try {
      const next = await changeWatchlist(AsyncStorage, wallet, save, action);
      if (generation.current !== id) return false;
      setItems(next);
      setRemoved(action === 'remove' ? save : undefined);
      return true;
    } catch {
      if (id === generation.current) setError(true);
      return false;
    } finally {
      if (id === generation.current) { busy.current = false; setSaving(false); }
    }
  }
  return { items, failed, loading, saving, removed, error, refresh, change };
}

type List = ReturnType<typeof useWatchlist>;

export function StorageStatus({ list }: { list: List }) {
  return <>
    {(list.loading || list.saving) && <ActivityIndicator color={tokens.colors.accent}
      accessibilityLabel={list.loading ? 'Reading Watchlist' : 'Updating Watchlist'} />}
    {list.failed && !list.loading && <WatchAction label="Couldn’t read Watchlist. Retry" press={list.refresh} />}
    {list.error && <Text accessibilityLiveRegion="polite" style={s.meta}>Couldn’t update Watchlist. Try again.</Text>}
    {list.removed && <WatchAction label="Undo removal" disabled={list.saving || list.loading || list.failed}
      press={() => void list.change(list.removed!, 'undo')} />}
  </>;
}

export function WatchAction({ label, press, disabled = false }: { label: string; press: () => void; disabled?: boolean }) {
  return <Pressable accessibilityLabel={label} accessibilityRole="button" disabled={disabled}
    accessibilityState={{ disabled }} style={s.link} onPress={press}>
    <Text style={disabled ? s.meta : s.action}>{label}</Text>
  </Pressable>;
}

export function WatchSignIn() {
  const sheet = useConnectionSheet('evm');
  return <>
    <Text style={s.meta}>Sign in to keep your saved markets on this device.</Text>
    <WatchAction label="Sign in" press={() => sheet.open('evm')} />
    <ConnectionSheet visible={sheet.visible} chain={sheet.chain} onClose={sheet.close} onConnected={sheet.close} />
  </>;
}

type Request = { selection: SaveSelection; current: () => SaveSelection };
const SaveContext = createContext<{
  items?: WatchSave[]; open: (request: Request, ref: View | null) => void;
} | null>(null);

export function SaveButton({ selection }: { selection: SaveSelection }) {
  const scope = useContext(SaveContext);
  const trigger = useRef<View>(null);
  const current = useRef(selection);
  useLayoutEffect(() => { current.current = selection; }, [selection]);
  if (!scope) return null;
  const options = saveOptions(selection, 0);
  if (!options.length) return null;
  const saved = scope.items?.some(item => options.some(option => same(item, option)));
  return <Pressable ref={trigger} accessibilityRole="button" accessibilityLabel="Save to Watchlist"
    accessibilityState={{ selected: !!saved }} style={s.bookmark}
    onPress={() => scope.open({ selection, current: () => current.current }, trigger.current)}>
    <MaterialIcons name={saved ? 'bookmark' : 'bookmark-border'} size={22} color={tokens.colors.accent} />
  </Pressable>;
}

function same(a: WatchSave, b: WatchSave) {
  return watchKey(a) === watchKey(b) && (a.kind !== 'outcome' ||
    (b.kind === 'outcome' && a.target.assetId === b.target.assetId && a.target.version === b.target.version));
}

export function WatchSaveScope({ walletKey, children }: { walletKey: string | null; children?: ReactNode }) {
  const list = useWatchlist(walletKey);
  const [active, show] = useState<Request & { owner: string | null }>();
  const request = active?.owner === walletKey ? active : undefined;
  if (active && !request) show(undefined);
  const trigger = useRef<View | null>(null);
  const open = (input: Request, button: View | null) => { trigger.current = button; show({ ...input, owner: walletKey }); };
  const options = request ? saveOptions(request.selection, 0) : [];
  return <SaveContext.Provider value={{ items: list.items, open }}>
    <View style={s.flex} accessibilityElementsHidden={!!request}
      importantForAccessibility={request ? 'no-hide-descendants' : 'auto'}>{children}</View>
    <ActionTray title="Save to Watchlist" visible={!!request} onDismiss={() => show(undefined)}
      restoreFocusRef={trigger} locked={list.saving}>
      <View style={s.body}>
        {!walletKey ? <WatchSignIn /> : <>
          <Text style={s.title}>{request?.selection.question}</Text>
          <StorageStatus list={list} />
          {list.items && options.map(option => {
            const old = list.items?.find(item => watchKey(item) === watchKey(option));
            const saved = old && same(old, option);
            const label = option.kind === 'rolling' ? 'Current ' + option.title + ' round' :
              option.kind === 'event' ? 'Whole event' : option.label + (option.target.roundSlug ? ' for this round' : '');
            const action = saved ? 'Remove ' : old ? 'Replace saved side with ' : 'Save ';
            return <View key={watchKey(option)}>
              <WatchAction label={action + label} disabled={list.loading || list.failed || list.saving} press={() => {
                if (saved) { void list.change(old, 'remove'); return; }
                const latest = request?.current();
                if (!latest) return;
                const choice = saveOptions(latest, Date.now()).find(item => same(item, option));
                if (choice) void list.change(choice, 'save');
              }} />
              {option.kind === 'rolling' && <Text style={s.meta}>Follows each new round without a starting price.</Text>}
              {old?.kind === 'outcome' && !saved && <Text style={s.meta}>Replaces {old.label} and resets its starting chance.</Text>}
            </View>;
          })}
        </>}
      </View>
    </ActionTray>
  </SaveContext.Provider>;
}

const s = StyleSheet.create({
  flex: { flex: 1 },
  body: { padding: tokens.spacing.lg, gap: tokens.spacing.sm },
  link: { minHeight: 44, justifyContent: 'center' },
  bookmark: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { color: semantic.text.primary, fontSize: tokens.fontSize.md, fontWeight: '700' },
  action: { color: tokens.colors.accent, fontSize: tokens.fontSize.md, fontWeight: '700' },
  meta: { color: semantic.text.dim, fontSize: tokens.fontSize.sm },
});
