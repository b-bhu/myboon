import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { Text, View, type StyleProp, type TextStyle } from 'react-native';

type Props = {
  sources?: string | readonly string[];
  detail?: string;
  style: StyleProp<TextStyle>;
};

const Group = createContext<React.Dispatch<React.SetStateAction<number>> | null>(null);

const Visible = createContext(false);
const credit = 'Powered by CoinGecko API';

// Panels load and collapse independently. The screen owns one credit slot,
// while each panel keeps its timestamp and any other providers in place.
export function MarketCreditScope({ children }: { children: ReactNode }) {
  const [count, setCount] = useState(0);
  return <Group.Provider value={setCount}>
    <Visible.Provider value={count > 0}>{children}</Visible.Provider>
  </Group.Provider>;
}

export function MarketCreditSummary({ style, detail }: Omit<Props, 'sources'>) {
  const visible = useContext(Visible);
  if (!visible) return null;
  return <Text style={style}>{detail ? detail + ' · ' + credit : credit}</Text>;
}

export function MarketCreditGroup({ children, style, detail }: Omit<Props, 'sources'> & { children: ReactNode }) {
  return <MarketCreditScope>
    {children}
    <MarketCreditSummary style={style} detail={detail} />
  </MarketCreditScope>;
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

export function MarketCredit({ sources, detail, style, standalone }: Props & { standalone?: boolean }) {
  const labels = typeof sources === 'string' ? [sources] : sources ?? [];
  const gecko = labels.some(label => /coingecko/i.test(label));
  const grouped = useMarketCredit(gecko && !standalone);
  const other = [...new Set(labels.filter(label => label && !/coingecko/i.test(label)))];
  const text = [...other, detail].filter(Boolean).join(' · ');
  if (!gecko || (grouped && !standalone)) return text ? <Text style={style}>{text}</Text> : null;
  return <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 6 }}>
    {text ? <Text style={style}>{text}</Text> : null}
    <Text style={style}>{credit}</Text>
  </View>;
}
