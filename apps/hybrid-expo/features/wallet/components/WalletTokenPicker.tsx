import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BackHandler, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Animated, { FadeIn, ReduceMotion } from 'react-native-reanimated';
import { swapTheme as color } from '@/features/swap/swap.theme';
import { buildPickerView } from '@/features/swap/swap.picker';
import { SwapTokenAvatar } from '@/features/swap/components/AssetSwap';
import { formatTokenAtomic } from '@/features/swap/swap.format';
import type { SwapController } from '@/features/swap/useSwapController';
import type { SwapToken } from '@/features/swap/swap.types';

export function InlinePicker({title, onClose, children, search, scrolling = true}: {
  title: string; onClose: () => void; children: ReactNode; search?: ReactNode; scrolling?: boolean;
}) {
  useEffect(() => {
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      if (Keyboard.isVisible()) Keyboard.dismiss();
      else onClose();
      return true;
    });
    return () => listener.remove();
  }, [onClose]);
  return <Animated.View entering={FadeIn.duration(150).reduceMotion(ReduceMotion.System)} style={styles.frame}>
    <View style={styles.head}>
      <Text accessibilityRole="header" style={styles.name}>{title}</Text>
      <Pressable hitSlop={10} accessibilityRole="button" onPress={onClose}><Text style={styles.link}>Cancel</Text></Pressable>
    </View>
    {search}
    <ScrollView nestedScrollEnabled scrollEnabled={scrolling} keyboardShouldPersistTaps="handled">{children}</ScrollView>
  </Animated.View>;
}

export function WalletTokenPicker({controller:c, onPreview, chartToken}: {
  controller: SwapController; onPreview?: (token: SwapToken) => void; chartToken?: SwapToken;
}) {
  const pay = c.pickerSide === 'input';
  const excluded = pay ? c.outputToken : c.inputToken;
  const query = c.tokenQuery.trim();
  const {sections} = buildPickerView({
    held: c.heldTokens,
    remote: pay || c.tokenResultsFor !== query ? [] : c.tokenResults,
    remoteFor: c.tokenResultsFor, query,
  });
  const results = sections.flatMap(s => s.tokens).filter(t => t.address !== excluded.address);
  const [limit, setLimit] = useState(20);
  const [highlight, setHighlight] = useState<SwapToken | null>(null);
  const gliding = useRef(false);
  const boxes = useRef(new Map<string, {x:number;y:number;width:number;height:number}>());
  const nodes = useRef(new Map<string, View>());
  const preview = useRef(onPreview);
  preview.current = onPreview;
  useEffect(() => {
    if (!highlight) {
      if (chartToken) preview.current?.(chartToken);
      return;
    }
    const timer = setTimeout(() => preview.current?.(highlight), 120);
    return () => clearTimeout(timer);
  }, [highlight, chartToken]);
  function restore() {
    gliding.current = false;
    setHighlight(null);
    if (chartToken) preview.current?.(chartToken);
  }
  function start(token: SwapToken) {
    gliding.current = true;
    setHighlight(token);
    boxes.current.clear();
    nodes.current.forEach((node, mint) => node.measureInWindow((x,y,width,height) => {
      boxes.current.set(mint, {x,y,width,height});
    }));
  }
  function hit(x:number, y:number) {
    return results.find(token => {
      const b = boxes.current.get(token.address);
      return b && x >= b.x && x < b.x+b.width && y >= b.y && y < b.y+b.height;
    }) ?? null;
  }
  const failed = pay ? !!c.balancesError : c.tokenError;
  const loading = pay ? !c.balancesResolved : c.tokenLoading;
  return <InlinePicker title={pay ? 'Pay with' : 'Receive'} scrolling={!gliding.current}
    onClose={() => { restore(); c.cancelPicker(); }}
    search={<TextInput value={c.tokenQuery} style={styles.search} placeholder="Name, symbol or mint"
      accessibilityLabel="Search tokens by name or mint" placeholderTextColor={color.dim}
      autoCorrect={false} autoCapitalize="none" onChangeText={q => {setLimit(20); c.setTokenQuery(q);}} />}>
    {failed ? <Pressable accessibilityRole="button" onPress={() => pay ? void c.retryBalances().catch(() => {}) : c.retryTokenSearch()}>
      <Text style={styles.link}>{pay ? 'Balances unavailable' : 'Search failed'} · Retry</Text>
    </Pressable> : loading ? <Text style={styles.note}>Loading…</Text> : !results.length ?
      <Text style={styles.note}>{pay ? 'No matching holdings' : 'No tokens found'}</Text> : null}
    <View style={styles.grid}
      onTouchMove={({nativeEvent:e}) => { if (gliding.current) setHighlight(hit(e.pageX,e.pageY)); }}
      onTouchCancel={restore}
      onTouchEnd={({nativeEvent:e}) => {
        if (!gliding.current) return;
        const token = hit(e.pageX,e.pageY);
        restore();
        if (token) c.selectToken(token);
      }}>
      {(!pay || (!failed && !loading)) && results.slice(0,limit).map(token =>
        <Pressable key={token.address} accessibilityRole="button"
          ref={node => {if (node) nodes.current.set(token.address,node); else nodes.current.delete(token.address);}}
          accessibilityLabel={token.symbol+', '+token.name+', mint '+token.address+(token.verified === false ? ', unverified' : '')}
          style={[styles.pill, highlight?.address === token.address && styles.selected]}
          onLongPress={() => start(token)} delayLongPress={240}
          onPress={() => c.selectToken(token)}>
          <SwapTokenAvatar token={token} />
          <View style={{flex:1}}>
            <Text numberOfLines={1} style={styles.name}>{token.symbol}</Text>
            <Text style={styles.note}>{token.address.slice(0,4)}…{token.address.slice(-4)}</Text>
            {token.verified === false && <Text style={styles.link}>Unverified</Text>}
            {token.balanceAtomic && <Text numberOfLines={1} style={styles.note}>{formatTokenAtomic(token.balanceAtomic,token.decimals)}</Text>}
          </View>
        </Pressable>)}
    </View>
    {results.length > limit && <Pressable accessibilityRole="button" onPress={() => setLimit(limit+20)}><Text style={styles.link}>More tokens</Text></Pressable>}
  </InlinePicker>;
}
const styles = StyleSheet.create({
  frame:{height:380,backgroundColor:color.navy,borderRadius:color.composerRadius,padding:12,gap:10},
  head:{flexDirection:'row',alignItems:'center',justifyContent:'space-between'},
  search:{borderRadius:16,backgroundColor:color.card,color:color.text,padding:12},
  grid:{flexDirection:'row',flexWrap:'wrap',gap:8},
  pill:{width:'48%',padding:10,borderRadius:26,borderWidth:1,borderColor:color.border,backgroundColor:color.card,flexDirection:'row',alignItems:'center',gap:8},
  selected:{borderColor:color.gold},
  name:{color:color.text,fontWeight:'600',fontSize:15},
  note:{color:color.dim,fontSize:12},
  link:{color:color.gold,fontSize:13,paddingVertical:4},
});
