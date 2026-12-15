import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Linking, Text, View, type StyleProp, type TextStyle } from 'react-native';

type Props = {
  sources?: string | readonly string[];
  detail?: string;
  style: StyleProp<TextStyle>;
};

const Group = createContext<React.Dispatch<React.SetStateAction<number>> | null>(null);

// Independent panels can load, fail or collapse in any order. Only count visible credits.
export function MarketCreditGroup({ children, style, detail }: Omit<Props, 'sources'> & { children: ReactNode }) {
  const [count, setCount] = useState(0);
  return <>
    <Group.Provider value={setCount}>{children}</Group.Provider>
    {count > 0 && <MarketCredit style={style} detail={detail} sources="coingecko" />}
  </>;
}

export function useMarketCredit(visible: boolean) {
  const setCount = useContext(Group);
  useEffect(() => {
    if (!visible || !setCount) return;
    setCount(n => n + 1);
    return () => setCount(n => n - 1);
  }, [visible, setCount]);
  return !!setCount;
}

// Keep the link independently focusable, even alongside timestamps and other providers.
export function MarketCredit({ sources, detail, style }: Props) {
  const labels = typeof sources === 'string' ? [sources] : sources ?? [];
  const gecko = labels.some(label => /coingecko/i.test(label));
  const grouped = useMarketCredit(gecko);
  const other = [...new Set(labels.filter(label => label && !/coingecko/i.test(label)))];
  const text = [...other, detail].filter(Boolean).join(' · ');
  if (!gecko || grouped) return text ? <Text style={style}>{text}</Text> : null;
  return <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 6 }}>
    {text ? <Text style={style}>{text}</Text> : null}
    <Text accessibilityRole="link" style={[style, { textDecorationLine: 'underline' }]}
      onPress={event => {
        event.stopPropagation();
        void Linking.openURL('https://www.coingecko.com/en/api').catch(() => {});
      }}>Powered by Coingecko API</Text>
  </View>;
}
