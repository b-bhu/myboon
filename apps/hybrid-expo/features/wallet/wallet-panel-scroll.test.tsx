import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { URL } from "node:url";
import test from "node:test";
import React from "react";
import { act, create, type ReactTestRenderer } from "react-test-renderer";
import { walletSummaryFixture } from "@myboon/shared/wallet-summary";
import ts from "typescript";
import { loadReceivePanel } from "./components/receive-panel.fixture";
import { useBalancePrivacy } from "./wallet-visibility";
import { polymarketView } from "./app-view/polymarket-view.fixture";

(
  globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const require = createRequire(import.meta.url);

const units = {} as { UnpricedHoldings: React.ComponentType<RenderProps> };
runInNewContext(ts.transpileModule(
  readFileSync(new URL("./components/PortfolioOverview.tsx", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } },
).outputText, {
  exports: units, React,
  require: (name: string) => ({
    "react-native": { Text: "Text", StyleSheet: { create: (style: unknown) => style } },
    "@/features/swap/swap.theme": { swapTheme: {} },
    "./WalletRead": { s: { note: { lineHeight: 18 } } },
  } as RenderProps)[name],
});

type RenderProps = Record<string, unknown>;
type DrawerReads = {
  polymarket?: ReturnType<typeof polymarketView>;
  cashNode?: object;
  getPool?: (address: string) => Promise<unknown>;
  liquidity?: {
    read: (owner: string | null) => RenderProps;
    node: (label?: string) => unknown;
    reject: boolean;
  };
};

function host(name: string) {
  const Component = React.forwardRef(
    (props: RenderProps, ref: React.Ref<unknown>) => {
      React.useImperativeHandle(ref, () => ({
        tag: ["Return to portfolio overview", "Show holdings list"].includes(String(props.accessibilityLabel)) ? 9 : undefined,
        scrollTo: () => {},
      }));
      return React.createElement(
        name,
        props,
        props.children as React.ReactNode,
      );
    },
  );
  Component.displayName = name;
  return Component;
}

// Render the actual adaptive layout with local history and native drawing stubs.
function loadChart(
  subscribe?: (path: string) => { promise: Promise<unknown>; release(): void },
  now?: number,
) {
  const source = ts.transpileModule(
    readFileSync(
      new URL("./components/WalletChart.tsx", import.meta.url),
      "utf8",
    ),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const exports = {} as Record<
    "TokenChart" | "Trace" | "Periods",
    React.ComponentType<RenderProps>
  >;
  const mocks: Record<string, unknown> = {
    react: React,
    "react-native": { View: "View", Text: "Text", Pressable: "Pressable",
      ScrollView: "ScrollView", useWindowDimensions: () => ({ fontScale: 1 }) },
    "./TokenMark": { TokenMark: "TokenMark" },
    "../token-price": require("./token-price"),
    "react-native-reanimated": {useAnimatedProps:(f:()=>unknown)=>f()},
    "./MarketMarkers": {Guide:"Path",Endpoint:"Circle"},
    "react-native-svg": {
      default: "Svg",
      Path: "Path",
      Circle: "Circle", Line: "Line",
      Defs: "Defs",
      LinearGradient: "LinearGradient",
      Stop: "Stop",
    },
    "@/features/swap/swap.theme": { swapTheme: { dim: "neutral", error: "down", positive: "up" } },
    "../../feed/use-replay": {
      subscribeHistory: subscribe ?? (() => ({
        promise: Promise.resolve([
          { time: 1, value: 10 },
          { time: 2, value: 11 },
        ]),
        release() {},
      })),
    },
    "../token-history": now != null ? require("./token-history") : {
      ...require("./token-history"),
      comparisonWindow: (period: string) => period,
      periods: ["1D", "1W"],
      tokenInstrument: (address: string) => address,
      historyWindow: (period: string) => period,
      marketPath: (address: string, period: string) => address + period,
      marketGrid: (samples: unknown) => samples,
    },
    "@/components/MarketCredit": { MarketCredit: "MarketCredit" },
    "../app-view/spot-token-list": require("./app-view/spot-token-list"),
    "./WalletRead": { s: {}, Action: "Action" },
    "@/components/ui/useTimeScrubber": require("../../components/ui/useTimeScrubber"),
    "@/components/ui/SegmentedControl": { default: "SegmentedControl" },
  };
  runInNewContext(source, {
    Date: now == null ? Date : class extends Date { static now = () => now!; },
    React,
    exports,
    require: (name: string) => mocks[name],
  });
  return exports;
}

for (const surface of ["Swap", "detail"]) {
  test(surface + " compares exact close boundaries and retires stale prices", async () => {
    const now = Date.parse("2026-12-27T06:42Z");
    const start = Date.parse("2026-12-26T06:00Z");
    const hour = 3_600_000;
    const end = start + 24 * hour;
    const mint = "So11111111111111111111111111111111111111112";
    const requests: { query: URLSearchParams; respond: (points: number[][]) => void; released: boolean }[] = [];
    const { TokenChart, Periods } = loadChart((path) => {
      const query = new URL(path, "https://market.example").searchParams;
      const from = Date.parse(query.get("from")!);
      const to = Date.parse(query.get("to")!);
      let complete!: (data: unknown) => void;
      const promise = new Promise(resolve => { complete = resolve; });
      const request = {
        query, released: false,
        respond(points: number[][]) {
          complete({
            instrument: query.get("instrument"), interval: query.get("interval"), currency: "USD",
            points: points.filter(([at]) => at > from && at <= to)
              .map(([at, close]) => ({ time: new Date(at).toISOString(), close })),
          });
        },
      };
      requests.push(request);
      return { promise, release: () => { request.released = true; } };
    }, now);
    const render = (native = true, preview = false) => React.createElement(TokenChart, {
      address: mint, native, symbol: native ? "SOL" : "Wrapped SOL", adaptive: true, preview,
      detail: surface === "detail" ? { mint, assetKey: native ? "native" : "spl" } : undefined,
    });
    let tree!: ReactTestRenderer;
    await act(async () => { tree = create(render()); });
    const resize = (height: number) => act(() => tree.root
      .find(node => typeof node.props.onLayout === "function" && !node.props.accessible)
      .props.onLayout({ nativeEvent: { layout: { height, width: 400 } } }));
    resize(360);
    const graph = () => tree.root.findByProps({ accessibilityRole: "adjustable" });
    const spoken = (): string => graph().props.accessibilityValue.text;
    const action = (actionName: string) => act(() => graph().props.onAccessibilityAction({ nativeEvent: { actionName } }));
    const labels = () => tree.root.findAllByType("Text" as never).map(t => t.children.join(""));
    const endpoint = () => graph().findAllByType("Circle" as never).filter(n => n.props.animatedProps);
    const trend = () => graph().findByProps({ fill: "none" }).props.stroke;
    const respond = async (points: number[][], request = requests.at(-1)!) =>
      act(async () => { request.respond(points); });
    const choose = (period: string) => act(() => tree.root.findByType(Periods).props.choose(period));
    const example = [[start, 100], [start + hour, 110], [end, 105]];
    await respond(example);
    assert.ok(labels().includes("+5.00%"), labels().join(" "));
    assert.equal(requests[0].query.get("instrument"), "coin:solana");
    assert.equal(requests[0].query.get("from"), "2026-12-26T05:00:00.000Z");
    assert.equal(requests[0].query.get("to"), "2026-12-27T06:00:00.000Z");
    assert.equal(spoken(), new Date(end).toLocaleString() + " · $105.00 · +5.00%");
    assert.equal(trend(), "up");
    assert.equal(endpoint()[0].props.cx, 356);
    assert.match(graph().findByProps({ fill: "none" }).props.d, /^M[^M]+L[^M]+M356 /);
    action("decrement");
    assert.match(spoken(), /Gap$/);
    assert.equal(endpoint().length, 0);
    assert.equal(trend(), "neutral");
    action("increment");
    assert.match(spoken(), /\+5\.00%$/);
    act(() => graph().props.onLayout({ nativeEvent: { layout: { width: 360 } } }));
    act(() => graph().props.onResponderGrant({ nativeEvent: { locationX: 19 } }));
    assert.equal(spoken(), new Date(start + hour).toLocaleString() + " · $110.00 · +10.00%");
    assert.equal(endpoint()[0].props.cx, 4 + 352 / 24);
    act(() => graph().props.onResponderTerminate());
    assert.match(spoken(), /\+5\.00%$/);
    resize(84);
    assert.match(spoken(), /\+5\.00%$/);
    resize(360);
    assert.equal(requests.length, 1);

    // Native and wrapped SOL share an address. A late preview must not replace the latest selection.
    action("decrement");
    await act(async () => tree.update(render(false, true)));
    assert.equal(requests[1].query.get("instrument"), "solana:token:" + mint);
    assert.equal(requests[0].released, true);
    await act(async () => tree.update(render()));
    assert.equal(requests[1].released, true);
    await respond(example.slice(1));
    await respond([[start, 50], [end, 300]], requests[1]);
    assert.equal(spoken(), new Date(end).toLocaleString() + " · $105.00");
    assert.equal(trend(), "neutral");
    assert.ok(!labels().some(text => text.includes("%")));

    choose("1W");
    const week = start - 6 * 24 * hour;
    await respond([[week, 120], [end, 90]]);
    assert.match(spoken(), /-25\.00%$/);
    assert.equal(trend(), "down");
    choose("1D");
    await respond([[start, 100], [end, 100]]);
    assert.match(spoken(), /\+0\.00%$/);
    assert.equal(trend(), "neutral");
    choose("1W");
    await respond([[week, 120]]);
    assert.match(spoken(), /Gap$/);
    assert.equal(endpoint().length, 0);
    act(() => graph().props.onLayout({ nativeEvent: { layout: { width: 360 } } }));
    act(() => graph().props.onResponderGrant({ nativeEvent: { locationX: 4 } }));
    assert.equal(spoken(), new Date(week).toLocaleString() + " · $120.00");
    act(() => graph().props.onResponderRelease());
    assert.match(spoken(), /Gap$/);
    choose("1D");
    await respond([]);
    act(() => tree.root.findByProps({ label: "Price history unavailable · Retry" }).props.onPress());
    await respond(example);
    action("decrement");
    action("activate");
    assert.match(spoken(), /\+5\.00%$/);
    await act(async () => tree.unmount());
  });
}

function loadOverview(
  TokenChartNode: React.ElementType = host("TokenChart"),
  realPosition = false,
  ReceivePanel: React.ComponentType<RenderProps> = () => null,
  previewProfile = false,
  takeFunding: (deposit: string) => unknown = () => undefined,
) {
  const source = ts.transpileModule(
    readFileSync(new URL("./HomeWalletOverview.tsx", import.meta.url), "utf8"),
    {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
      },
    },
  ).outputText;
  const exports: { HomeWalletOverview?: React.ComponentType<RenderProps> } = {};
  const navigation = { focused: true, routes: [] as { pathname: string; params: Record<string, string> }[], focus: [] as number[] };
  const frames = new Set<() => void>();
  const launcher = {};
  runInNewContext(ts.transpileModule(
    readFileSync(new URL("../perps/profile/launcher.ts", import.meta.url), "utf8"),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
  ).outputText, {
    exports: launcher,
    require: (id: string) => ({
      react: React,
      "@react-navigation/native": { useNavigation: () => ({ isFocused: () => navigation.focused }) },
      "expo-router": { useRouter: () => ({ push: (route: typeof navigation.routes[number]) => navigation.routes.push(route) }) },
      "react-native": {
        Platform: { OS: "android" }, findNodeHandle: (node: { tag?: number }) => node.tag ?? node,
        AccessibilityInfo: { setAccessibilityFocus: (node: number) => navigation.focus.push(node) },
      },
    } as RenderProps)[id],
    requestAnimationFrame: (fn: () => void) => { frames.add(fn); return fn; },
    cancelAnimationFrame: (fn: () => void) => frames.delete(fn),
  });
  const View = host("View");
  const ActionTrayBody = host("ActionTrayBody");
  const ActionTrayAbove = host("ActionTrayAbove");
  const ScrollView = host("ScrollView");
  const scrollCalls: unknown[][] = [];
  const AnimatedScrollView = React.forwardRef(
    (props: RenderProps, ref: React.Ref<unknown>) => {
      React.useImperativeHandle(ref, () => ({
        scrollTo: (...args: unknown[]) => scrollCalls.push(args),
      }));
      return React.createElement(
        "AnimatedScrollView",
        props,
        props.children as React.ReactNode,
      );
    },
  );
  AnimatedScrollView.displayName = "AnimatedScrollView";
  const Pressable = host("Pressable");
  const Text = host("Text");
  const RefreshControl = host("RefreshControl");
  const ModeSwitchHost = host("WalletModeSwitch");
  const overviewRenders: RenderProps[] = [];
  const holdingsRenders: RenderProps[] = [];
  const holdingsReads: unknown[][] = [];
  const holdingsState = {
    data: {
      asOf: "2026-12-21T00:00:00.000Z",
      gaps: [],
      partial: false,
      items: [] as unknown[],
    },
    loading: false,
    error: undefined as string | undefined,
    retry: () => {},
  };
  const HoldingsHeader = host("HoldingsHeader");
  const sourcePanel: { tray?: RenderProps; lens?: string } = {};
  function useHoldings(props: RenderProps) {
    holdingsRenders.push(props);
    return {
      isVenueLoading: () => false,
      cancelReveal() {},
      spotValues: new Map(),
      assetTray: (props.assetActions as RenderProps).active && (props.assetActions as RenderProps).selection
        ? sourcePanel.tray : null,
      header: React.createElement(HoldingsHeader, {
        accessibilityRole: "button",
        accessibilityLabel: props.holdingsInView
          ? "Return to portfolio overview"
          : "Show holdings list",
        onToggle: props.onToggle,
      }),
      body: React.createElement("HoldingsBody", { lens: sourcePanel.lens ?? "protocol" }),
    };
  }
  function useWalletRead<T>(scope: string, path: string | null) {
    holdingsReads.push([scope, path]);
    return holdingsState as {
      data?: T;
      loading: boolean;
      error?: string;
      retry: () => void;
    };
  }
  function ActionTrayHost(props: RenderProps) {
    return props.visible
      ? React.createElement(
          "ActionTray",
          props,
          React.createElement(Pressable, {
            accessibilityRole: "button",
            accessibilityLabel: "Close",
            onPress: props.onDismiss,
          }),
          React.createElement("TrayGrip", { accessibilityLabel: "Tray grip" }),
          props.above
            ? React.createElement(
                ActionTrayAbove,
                null,
                props.above as React.ReactNode,
              )
            : null,
          React.createElement(
            ActionTrayBody,
            null,
            props.children as React.ReactNode,
          ),
          props.footer as React.ReactNode,
        )
      : null;
  }
  function PortfolioOverviewHost(props: RenderProps) {
    overviewRenders.push(props);
    return React.createElement("PortfolioOverview", props);
  }
  const actionRenders: RenderProps[] = [];
  // Records what the Move panel is handed, so a test can read its `evmAddress`.
  const moveRenders: RenderProps[] = [];
  const pending = { recovered: false };
  const appViewRenders: RenderProps[] = [];
  const positionRenders: RenderProps[] = [];
  const heldTokenRenders: RenderProps[] = [];
  function MovePanel(props: RenderProps) {
    const instance = React.useRef({});
    moveRenders.push({ ...props, instance: instance.current });
    React.useEffect(() => {
      if (pending.recovered) (props.onBusyChange as (busy: boolean) => void)(true);
    }, [props.onBusyChange]);
    return null;
  }
  function AppViewHost(props: RenderProps) {
    appViewRenders.push(props);
    return React.createElement("AppView", props);
  }
  const venue: { AppView: React.ComponentType<RenderProps> } = { AppView: AppViewHost };
  function WalletPositionHost(props: RenderProps) {
    positionRenders.push(props);
    return React.createElement("WalletPosition", props);
  }
  function HeldTokensHost(props: RenderProps) {
    heldTokenRenders.push(props);
    return React.createElement("HeldTokens", props);
  }
  let actionMounts = 0;
  let actionUnmounts = 0;
  function WalletActionPanel(props: RenderProps) {
    actionRenders.push(props);
    React.useEffect(() => {
      actionMounts += 1;
      return () => {
        actionUnmounts += 1;
      };
    }, []);
    return React.createElement("WalletActionPanel", props);
  }
  const Animated = {
    View: host("AnimatedView"),
    ScrollView: AnimatedScrollView,
  };
  // Model shared-value boundary reactions without claiming native animation timing.
  const reactions = new Set<() => void>();
  const backHandlers = new Set<() => boolean>();
  const keyboard = { visible: false };
  const reanimated = {
    __esModule: true,
    default: Animated,
    runOnJS: (callback: (...args: unknown[]) => void) => callback,
    useSharedValue: (initial: number) => {
      const ref = React.useRef<{ value: number } | null>(null);
      if (!ref.current) {
        let value = initial;
        ref.current = {
          get value() {
            return value;
          },
          set value(next: number) {
            value = next;
            for (const reaction of reactions) reaction();
          },
        };
      }
      return ref.current;
    },
    useReducedMotion:()=>false,
    useAnimatedStyle: (update: () => unknown) => update(),
    useAnimatedScrollHandler(handlers: { onScroll: (event: unknown, context: RenderProps) => void }) {
      const context = React.useRef({});
      return (event: { nativeEvent: unknown }) => handlers.onScroll(event.nativeEvent, context.current);
    },
    useAnimatedReaction: (
      prepare: () => boolean,
      react: (value: boolean, previous: boolean | null) => void,
      dependencies: React.DependencyList,
    ) => {
      const latest = React.useRef({ prepare, react });
      latest.current = { prepare, react };
      const previous = React.useRef<boolean | null>(null);
      React.useEffect(() => {
        const evaluate = () => {
          const next = latest.current.prepare();
          const before = previous.current;
          previous.current = next;
          latest.current.react(next, before);
        };
        reactions.add(evaluate);
        evaluate();
        return () => {
          reactions.delete(evaluate);
        };
      }, dependencies);
    },
  };
  const mocks: Record<string, unknown> = {
    react: React,
    "react-native": {
      Platform: { OS: "android" },
      Keyboard: {isVisible:()=>keyboard.visible,dismiss() { keyboard.visible = false; },
        addListener: () => ({ remove() {} }),
      },
      BackHandler: {
        addEventListener: (_name: string, handler: () => boolean) => {
          backHandlers.add(handler);
          return { remove: () => backHandlers.delete(handler) };
        },
      },
      Pressable,
      RefreshControl,
      ScrollView,
      StyleSheet: { create: (styles: unknown) => styles },
      Text,
      View,
      useWindowDimensions: () => ({
        width: 390,
        height: 844,
        scale: 1,
        fontScale: 1,
      }),
    },
    "react-native-reanimated": reanimated,
    "@/features/swap/swap.theme": {
      swapTheme: {
        navy: "#000",
        gold: "#fff",
        dim: "#777",
        border: "#333",
        text: "#111",
        card: "#eee",
        panelOverlap: 24,
        composerInset: 14,
      },
    },
    "@/features/wallet/WalletActionPanel": { WalletActionPanel },
    "./wallet-layout": require("./wallet-layout"),
    "@/features/wallet/components/ReceivePanel": { ReceivePanel },
    "@/features/wallet/components/WalletNotConnectedPanel": {
      WalletNotConnectedPanel: () => null,
    },
    "@/features/wallet/components/WalletModeSwitch": {
      WalletModeSwitch: ModeSwitchHost,
    },
    "@/components/ui/ActionTray": { ActionTray: ActionTrayHost },
    "@/features/wallet/components/PortfolioOverview": {
      PortfolioOverview: PortfolioOverviewHost,
      UnpricedHoldings: units.UnpricedHoldings,
    },
    "@/features/wallet/components/WalletChart": { TokenChart: TokenChartNode },
    "@/features/wallet/components/Holdings": { useHoldings },
    "@/features/perps/profile/launcher": launcher,
    "@/features/wallet/components/WalletRead": {
      useWalletRead,
      Action: () => null,
    },
    "@/features/wallet/components/WalletInsights": {
      WalletInsights: () => null,
    },
    "@/features/wallet/wallet-mode": { WALLET_ACTION_BODY_HEIGHT: 430 },
    "@/features/wallet/components/ChainRow": { ChainRow: host("ChainRow") },
    "@/features/wallet/components/LegalLinks": { LegalLinks: host("LegalLinks") },
    "@/features/wallet/components/SendPanel": { SendPanel: host("SendPanel") },
    "@/features/wallet/components/MovePanel": { MovePanel },
    "@/features/wallet/components/HeldTokens": { HeldTokens: HeldTokensHost },
    "@/features/wallet/app-view/WalletPosition": {
      WalletPosition: WalletPositionHost,
    },
    "@/features/wallet/components/PortfolioSection": {
      PortfolioSection: () => null,
    },
    "@/features/wallet/app-view/AppView": venue,
    "@/features/home/open-app-param": require("../home/open-app-param"),
    "@/features/polymarket/navigationSession": { isPolymarketPreviewEnabled: () => previewProfile },
    "@/features/polymarket/fundingReturn": { takeFunding },
    "./useWalletController": {},
    "./useVenueReturn": {},
    "@/features/chain/chain.contract": {},
    "@/features/wallet/wallet.types": {},
  };
  for (const file of ["./useWalletController", "./useVenueReturn"]) runInNewContext(ts.transpileModule(
    readFileSync(new URL(file + ".ts", import.meta.url), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
  ).outputText, {
    exports: mocks[file],
    requestAnimationFrame: (fn: () => void) => { frames.add(fn); return fn; },
    cancelAnimationFrame: (fn: () => void) => frames.delete(fn),
    require: (name: string) => name in mocks ? mocks[name] : require(name),
  });
  function mountHoldings(reads: DrawerReads = {}) {
    const dependencies: RenderProps = {
      ...mocks,
      "react-native-reanimated": {
        ...reanimated, ReduceMotion: { System: 0 },
        FadeIn: { duration: () => ({ reduceMotion: () => null }) },
        LinearTransition: { duration: () => ({ reduceMotion: () => null }) },
      },
      "react-native-svg": { SvgXml: "Mark" },
      "@expo/vector-icons/MaterialIcons": { default: "Icon" },
      "@/theme": { semantic: { background: {}, text: {} }, tokens: { radius: {}, spacing: {}, fontSize: {} } },
      "@/features/home/marketBrandAssets": {},
      "./holding-allocation": require("./components/holding-allocation"),
      "./useAllocation": {},
      "./ChainMarks": {},
      "../phoenix-cash": require("./phoenix-cash"),
      "../asset-ownership": require("./asset-ownership"),
      "../wallet.types": require("./wallet.types"),
      "../wallet-portfolio.rows": { appSummaryLines: () => ({}) },
      "../app-view/useMeteoraPositions": {
        useMeteoraPositions: () => ({ positions: reads.getPool ? [{ poolAddress: "pool" }] : [], retry() {} }),
      },
      "../app-view/useMeteoraPoolsMeta": {},
      "@/features/meteora/meteora.client": { meteoraClient: { getPool: reads.getPool } },
      "@myboon/shared/meteora/data-api": {},
      "../app-view/HoldingCards": { h: {}, usd: String, Link: "Link", LiquidityCards: "LiquidityCards" },
      "../app-view/PolymarketAppView": { PolymarketAppView: reads.polymarket?.PolymarketAppView ?? "CompactPolymarket" },
      "./AssetTray": { useAssetTray: () => ({ tray: null }) },
      "./AssetHoldings": {
        AssetHoldings: ({ profile }: RenderProps) => React.createElement("LongList", { profile, style: { height: 1400 } }),
      },
      "@/components/ui/SegmentedControl": {},
    };
    const lp = reads.liquidity;
    if (lp) {
      const Button = React.forwardRef((props: RenderProps, ref: React.Ref<unknown>) => {
        React.useImperativeHandle(ref, () => lp.node(props.accessibilityLabel as string));
        return React.createElement("Pressable", props, props.children as React.ReactNode);
      });
      Button.displayName = "PositionButton";
      dependencies["react-native"] = { ...mocks["react-native"] as object, Pressable: Button, Modal: "Modal" };
      dependencies["expo-router"] = { useRouter: () => ({ push: (route: typeof navigation.routes[number]) => {
        if (lp.reject) throw new Error("rejected push");
        navigation.routes.push(route);
      } }) };
      dependencies["@/components/ui/RangeIndicator"] = { default: "Range" };
      dependencies["./meteora-positions-view"] = {
        rangeLabel: (min: number, max: number) => min + "–" + max,
        shortPosition: String, poolMetaLine: () => "0.04%",
      };
      dependencies["../app-view/useMeteoraPositions"] = { useMeteoraPositions: lp.read };
      dependencies["../app-view/HoldingCards"] = {};
    }
    for (const [path, name] of [
      ["../../components/ui/SegmentedControl/index.tsx", "@/components/ui/SegmentedControl"],
      ["./components/useAllocation.tsx", "./useAllocation"],
      ["./app-view/useMeteoraPoolsMeta.ts", "../app-view/useMeteoraPoolsMeta"],
      ...(lp ? [["./app-view/HoldingCards.tsx", "../app-view/HoldingCards"]] : []),
      ["./components/Holdings.tsx", "@/features/wallet/components/Holdings"],
    ]) {
      const code = ts.transpileModule(readFileSync(new URL(path, import.meta.url), "utf8"), {
        compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
      }).outputText;
      runInNewContext(code, { React, exports: dependencies[name], require: (id: string) => dependencies[id] });
      if (lp && name === "../app-view/useMeteoraPoolsMeta") {
        // The metadata read has dedicated venue coverage. Control the position read independently.
        Object.assign(dependencies[name] as object, { useMeteoraDrawerMeta: () => ({ meta: new Map(), loading: false }) });
      }
    }
  }
  if (realPosition) {
    const position = ts.transpileModule(
      readFileSync(new URL("./app-view/WalletPosition.tsx", import.meta.url), "utf8"),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React } },
    ).outputText;
    const positionMocks: Record<string, unknown> = {
      react: React,
      "react-native": { View, Text },
      "@/features/swap/useSwapController": { SOL: { address: solMint }, USDC: { address: "USDC" } },
      "./holding-detail": require("./app-view/holding-detail"),
      "../components/WalletRead": { Action: "Action", State: () => null, s: {}, useWalletRead: () => ({}) },
      "../components/HeldTokens": { TokenDetail: "TokenDetail" },
    };
    runInNewContext(position, {
      React,
      exports: mocks["@/features/wallet/app-view/WalletPosition"],
      require: (name: string) => positionMocks[name],
    });
  }
  runInNewContext(
    source,
    {
      exports,
      React,
      URLSearchParams,
      require: (name: string) => (name in mocks ? mocks[name] : require(name)),
    },
    { filename: "HomeWalletOverview.fixture.js" },
  );
  return {
    Overview: exports.HomeWalletOverview!,
    mountHoldings,
    navigation,
    flush: () => { for (const fn of frames) fn(); frames.clear(); },
    View,
    ScrollView,
    AnimatedScrollView,
    AnimatedView: Animated.View,
    ModeSwitchHost,
    Pressable,
    ActionTrayHost,
    ActionTrayAbove,
    ActionTrayBody,
    TokenChartNode,
    AppViewHost,
    venue,
    HeldTokensHost,
    overviewRenders,
    sourcePanel,
    holdingsRenders,
    holdingsReads,
    holdingsState,
    HoldingsHeader,
    RefreshControl,
    actionRenders,
    moveRenders,
    pending,
    appViewRenders,
    positionRenders,
    heldTokenRenders,
    scrollCalls,
    keyboard,
    backHandlers,
    pressBack: () => [...backHandlers].reverse().some((handler) => handler()),
    get actionMounts() {
      return actionMounts;
    },
    get actionUnmounts() {
      return actionUnmounts;
    },
  };
}

function overviewProps(
  surfaceVersion = 1,
  extra: RenderProps = {},
): RenderProps {
  const source = {
    status: "idle",
    valueUsd: null,
    resolvedAt: null,
    error: null,
    loading: false,
  };
  return {
    active: true,
    walletSelected: true,
    walletSessionKey: "session-a",
    surfaceVersion,
    chains: [],
    chainAddress: () => null,
    chainBalance: () => null,
    summaryEvm: null,
    walletSummary: {
      summary: null,
      loading: false,
      error: null,
      errorStatus: null,
      retry: () => {},
    },
    solanaConnected: true,
    onDisconnectChain: () => {},
    walletTotals: { totalUsd: null },
    walletSources: {
      spot: source,
      phoenix: source,
      pacifica: source,
      meteora: source,
      polymarket: source,
    },
    walletRefreshing: false,
    onWalletRefresh: () => {},
    onRetrySource: () => {},
    onConnect: () => {},
    ...extra,
  };
}

test("Profile is a guarded round trip, preserving only its own Wallet context", () => {
  const l = loadOverview();
  let tree!: ReactTestRenderer;
  const render = (overrides: RenderProps = {}) => React.createElement(l.Overview, overviewProps(1, overrides));
  const update = (changes: RenderProps = {}) => act(() => tree.update(render(changes)));
  const last = () => l.holdingsRenders.at(-1)!;
  const launcher = () => last().profile as {
    open: (kind: string) => void; orders: { current: number | null }; heading: { current: number };
  };
  act(() => { tree = create(render()); });
  const scroll = () => tree.root.findByType(l.AnimatedScrollView);
  act(() => scroll().props.onScroll({ nativeEvent: { contentOffset: { y: 345 } } }));
  const prior = launcher().open;
  act(() => { prior("orders"); prior("asset"); });
  assert.equal(l.navigation.routes.length, 1);
  assert.equal(l.navigation.routes[0].pathname, "/markets/phoenix/profile");
  assert.deepEqual({ ...l.navigation.routes[0].params }, { tab: "orders" });
  assert.equal(l.appViewRenders.length, 0);
  update({ active: false });
  assert.equal(last().reset, false);
  assert.equal(last().active, false);
  act(() => launcher().open("positions"));
  update();
  launcher().orders.current = 17;
  act(l.flush);
  assert.deepEqual(l.navigation.focus, [17]);
  assert.equal((l.scrollCalls.at(-1)![0] as { y: number }).y, 345);
  act(() => prior("positions"));
  assert.equal(l.navigation.routes.length, 1);
  act(() => launcher().open("orders"));
  update({ active: false });
  update({ hidden: true });
  launcher().orders.current = null;
  launcher().heading.current = 19;
  act(l.flush);
  assert.deepEqual(l.navigation.focus, [17, 19]);
  act(() => launcher().open("asset"));
  assert.deepEqual({ ...l.navigation.routes[2].params }, {});
  update({ active: false });
  update({ active: false, walletSelected: false });
  assert.equal(last().reset, true);
  update();
  act(() => launcher().open("positions"));
  update({ active: false });
  update({ active: false, walletSessionKey: "session-b" });
  assert.equal(last().reset, true);
  update();
  act(l.flush);
  assert.deepEqual(l.navigation.focus, [17, 19]);
  act(() => launcher().open("positions"));
  update({ active: false });
  update({ openApp: "phoenix" });
  act(l.flush);
  assert.deepEqual(l.navigation.focus, [17, 19]);
  assert.ok(l.appViewRenders.length);
  act(() => launcher().open("asset"));
  assert.equal(l.navigation.routes.length, 5);
  act(() => tree.unmount());
});

test("late layout follows the Profile return until a new scroll intent, handoff or session", () => {
  const l = loadOverview();
  const scrollToTopRef = { current: null as (() => void) | null };
  const render = (changes: RenderProps = {}) =>
    React.createElement(l.Overview, overviewProps(1, { scrollToTopRef, ...changes }));
  let tree!: ReactTestRenderer;
  act(() => { tree = create(render()); });
  const update = (changes: RenderProps = {}) => act(() => tree.update(render(changes)));
  const scroll = () => tree.root.findByType(l.AnimatedScrollView).props;
  const last = () => l.holdingsRenders.at(-1)!;
  const lastY = () => (l.scrollCalls.at(-1)![0] as { y: number }).y;
  const trip = (jumpBeforeFrame = false) => {
    const routes = l.navigation.routes.length;
    act(() => scroll().onScroll({ nativeEvent: { contentOffset: { y: 0 } } }));
    act(() => scroll().onScroll({ nativeEvent: { contentOffset: { y: 345 } } }));
    act(() => (last().profile as { open: (entry: string) => void }).open("orders"));
    assert.equal(l.navigation.routes.length, routes + 1);
    update({ active: false });
    update();
    if (jumpBeforeFrame) act(() => scrollToTopRef.current!());
    act(l.flush);
    assert.equal(lastY(), jumpBeforeFrame ? 0 : 345);
  };
  const assertReleased = () => {
    const count = l.scrollCalls.length;
    act(() => scroll().onContentSizeChange(390, 1400));
    assert.equal(l.scrollCalls.length, count);
  };
  trip();
  const oldLayout = scroll().onContentSizeChange;
  const count = l.scrollCalls.length;
  act(() => oldLayout(390, 1100));
  assert.equal(l.scrollCalls.length, count + 1);
  assert.equal(lastY(), 345);
  act(() => scrollToTopRef.current!());
  assertReleased();
  assert.equal(lastY(), 0);
  trip();
  const beforeStale = l.scrollCalls.length;
  act(() => oldLayout(390, 1600));
  assert.equal(l.scrollCalls.length, beforeStale, "old layout cannot replay a later visit");
  act(() => (last().onToggle as () => void)());
  assertReleased();
  trip();
  act(() => (last().revealRow as (y: number) => void)(79));
  assertReleased();
  assert.equal(lastY(), 79);
  for (const action of ["onTouchStart", "onScrollBeginDrag"]) {
    trip();
    act(() => scroll()[action]());
    assertReleased();
  }
  trip();
  update({ walletSessionKey: "session-b" });
  assertReleased();
  update();
  assertReleased();
  trip();
  update({ summaryEvm: "new-identity" });
  assertReleased();
  update();
  trip();
  update({ openApp: "wallet" });
  update();
  assertReleased();
  trip(true);
  assertReleased();
  act(() => tree.unmount());
});

test("Wallet keeps the action switch at rest and opens the selected existing form in ActionTray", async () => {
  const loaded = loadOverview();
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(React.createElement(loaded.Overview, overviewProps()));
  });
  const switchNode = renderer.root.findAllByType(loaded.ModeSwitchHost)[0];
  assert.equal(switchNode.props.mode, null);
  assert.equal(
    renderer.root.findByType(loaded.ActionTrayHost).props.visible,
    false,
  );
  await act(async () => {
    switchNode.props.onSelect("move");
  });
  assert.equal(
    renderer.root.findByType(loaded.ActionTrayHost).props.visible,
    true,
  );
  assert.equal(
    renderer.root.findAllByType(loaded.ModeSwitchHost)[0].props.mode,
    "move",
  );
  assert.equal(
    renderer.root.findByType(loaded.ActionTrayHost).props
      .keyboardHandledByParent,
    true,
  );
  assert.ok(
    renderer.root
      .findAllByType(loaded.Pressable)
      .some((node) => node.props.accessibilityLabel === "Close"),
  );
  assert.ok(loaded.moveRenders.length > 0);
  assert.equal(renderer.root.findAllByType(loaded.ModeSwitchHost).length, 2);
});

test("the native action dock boundary stays mounted while Receive opens in its overlay", async () => {
  const loaded = loadOverview();
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(React.createElement(loaded.Overview, overviewProps()));
  });
  const dock = renderer.root
    .findAllByType(loaded.View)
    .find((node) => node.props.collapsable === false)!;
  assert.ok(dock);
  const dockSwitch = renderer.root.findAllByType(loaded.ModeSwitchHost)[0];
  assert.equal(dock.props.collapsable, false);
  await act(async () => dockSwitch.props.onSelect("receive"));
  assert.equal(renderer.root.findByType(loaded.ActionTrayHost).props.visible, true);
  assert.equal(renderer.root.findAllByType(loaded.ModeSwitchHost)[0], dockSwitch);
  assert.equal(
    renderer.root.findAllByType(loaded.View).find((node) => node.props.collapsable === false),
    dock,
  );
  assert.equal(dock.props.pointerEvents, "none");
  assert.equal(dock.props.accessibilityElementsHidden, true);
  await act(async () => renderer.unmount());
});

test("Receive uses the current owner and retires Copy across cover, dismissal and session changes", async () => {
  const writes: string[] = [];
  const Panel = loadReceivePanel({
    setStringAsync: async (value: string) => { writes.push(value); return true; },
  });
  const l = loadOverview(undefined, false, Panel);
  const owner = "0x1234567890abcdef1234567890abcdef12345678";
  const sol = "11111111111111111111111111111111";
  const view = (changes: RenderProps = {}) => React.createElement(l.Overview, overviewProps(1, {
    chains: ["solana", "evm"],
    chainAddress: (chain: string) => chain === "evm" ? owner : sol,
    summaryEvm: "0x9876543210abcdef1234567890abcdef12345678",
    ...changes,
  }));
  let tree!: ReactTestRenderer;
  act(() => { tree = create(view()); });
  const receive = () => tree.root.findAllByType(l.ModeSwitchHost)[0].props.onSelect("receive");
  const copy = (label: string) => tree.root.findByProps({ accessibilityLabel: label }).props.onPress;
  const copyEvm = () => copy("Copy EVM address");
  act(receive);
  act(() => tree.root.findByType("Segments" as never).props.onValueChange("evm"));
  const beforeCover = copyEvm();
  assert.equal(tree.root.findByType("QRCode" as never).props.value, owner);
  act(() => tree.update(view({ walletSelected: false })));
  await act(async () => beforeCover());
  act(() => tree.update(view()));
  await act(async () => beforeCover());
  const beforeClose = copyEvm();
  await act(async () => beforeClose());
  assert.deepEqual(writes, [owner]);
  await act(async () => {
    l.pressBack();
    await beforeClose();
  });
  await act(async () => beforeClose());
  act(receive);
  const previous = copy("Copy Solana address");
  act(() => tree.update(view({ walletSessionKey: "second" })));
  await act(async () => previous());
  assert.deepEqual(writes, [owner]);
  act(() => tree.unmount());
});

test("closing the tray preserves the same Portfolio scroller and its position", async () => {
  const loaded = loadOverview();
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(React.createElement(loaded.Overview, overviewProps()));
  });
  const scroll = renderer.root.findByType(loaded.AnimatedScrollView);
  await act(async () => {
    scroll.props.onScroll({ nativeEvent: { contentOffset: { y: 120 } } });
  });
  await act(async () => {
    renderer.root
      .findAllByType(loaded.ModeSwitchHost)[0]
      .props.onSelect("swap");
  });
  await act(async () => {
    renderer.root
      .findAllByType(loaded.ModeSwitchHost)[0]
      .props.onSelect("swap");
  });
  assert.equal(renderer.root.findByType(loaded.AnimatedScrollView), scroll);
  assert.equal(
    renderer.root.findByType(loaded.ActionTrayHost).props.visible,
    false,
  );
});

test("a held token opens in the existing tray and hands its exact identity to Move", async () => {
  const loaded = loadOverview();
  const holding = {
    assetKey: "solana:spl:" + "a".repeat(32),
    kind: "spl",
    mint: "a".repeat(32),
    symbol: "AAA",
    quantityRaw: "1234",
    decimals: 3,
    valueUsd: null,
    priceUsd: null,
    move24hPct: null,
    quoteAt: null,
    freshness: "missing",
    source: "helius",
  };
  loaded.holdingsState.data.items = [holding];
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      React.createElement(
        loaded.Overview,
        overviewProps(1, {
          chainAddress: (chain: string) =>
            chain === "solana" ? "sol-address" : null,
          walletSummary: { summary: { ...walletSummaryFixture, solana: "sol-address" }, retry() {} },
          hidden: true,
        }),
      ),
    );
  });
  const scroll = renderer.root.findByType(loaded.AnimatedScrollView);
  const holdingsProps = loaded.holdingsRenders.at(-1)!;
  const renderedSlot = (
    holdingsProps.renderTokens as (items: unknown[]) => React.ReactNode
  )([holding]);
  const slotElement = renderedSlot as React.ReactElement<{
    hidden?: boolean;
    items?: unknown[];
  }>;
  assert.equal(slotElement.type, loaded.HeldTokensHost);
  assert.equal(slotElement.props.hidden, true);
  assert.equal(slotElement.props.items instanceof Array, true);

  await act(async () =>
    (holdingsProps.onToken as (item: typeof holding) => void)(holding),
  );
  assert.equal(
    renderer.root.findByType(loaded.ActionTrayHost).props.visible,
    true,
  );
  assert.equal(loaded.appViewRenders.length, 0);
  const detail = loaded.positionRenders.at(-1)!;
  assert.equal(detail.mint, holding.mint);
  assert.equal(detail.assetKey, holding.assetKey);
  assert.equal(detail.holdings, loaded.holdingsState.data);
  assert.equal(detail.hidden, true);
  assert.equal(renderer.root.findByType(loaded.AnimatedScrollView), scroll);

  assert.equal(detail.onClose, undefined);
  await act(async () => renderer.root.findByType(loaded.ActionTrayHost).props.onDismiss());
  assert.equal(
    renderer.root.findByType(loaded.ActionTrayHost).props.visible,
    false,
  );
  assert.equal(renderer.root.findByType(loaded.AnimatedScrollView), scroll);
  await act(async () =>
    (loaded.holdingsRenders.at(-1)?.onToken as (item: typeof holding) => void)(
      holding,
    ),
  );
  const footer = renderer.root.findByType(loaded.ActionTrayHost).props.footer;
  assert.ok(footer.props.actions.includes("move"));
  await act(async () => footer.props.onSelect("move"));
  assert.equal(
    renderer.root.findAllByType(loaded.ModeSwitchHost)[0].props.mode,
    "move",
  );
  assert.equal(
    loaded.moveRenders.at(-1)?.prefill &&
      (loaded.moveRenders.at(-1)?.prefill as { fromWalletToken: unknown })
        .fromWalletToken !== undefined,
    true,
  );
  assert.equal(
    JSON.stringify(loaded.moveRenders.at(-1)?.prefill),
    JSON.stringify({
      fromWalletToken: {
        source: "solana",
        assetKey: holding.assetKey,
        kind: holding.kind,
        mint: holding.mint,
        quantityRaw: holding.quantityRaw,
        decimals: holding.decimals,
      },
    }),
  );
  assert.equal(loaded.moveRenders.at(-1)?.holdings, loaded.holdingsState.data);
  assert.equal(
    new Set(loaded.holdingsReads.map((read) => JSON.stringify(read))).size,
    1,
  );
});

test("the standalone Spot view keeps the shared holdings and summary and closes before Send", async () => {
  const loaded = loadOverview();
  const holding = {
    assetKey: "spl:usdc",
    kind: "spl",
    mint: "usdc-mint",
    symbol: "USDC",
    quantityRaw: "1",
    decimals: 6,
    valueUsd: "1",
    priceUsd: "1",
    move24hPct: null,
    quoteAt: null,
    freshness: "fresh",
    source: "helius",
  };
  loaded.holdingsState.data.items = [holding];
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      React.createElement(
        loaded.Overview,
        overviewProps(1, {
          chainAddress: (chain: string) =>
            chain === "solana" ? "sol-address" : null,
          walletSummary: {
            summary: { apps: { spot: { status: "ok" } } },
            loading: false,
            error: null,
            errorStatus: null,
            retry: () => {},
          },
        }),
      ),
    );
  });
  await act(async () =>
    (loaded.holdingsRenders.at(-1)?.onSelectApp as (app: string) => void)(
      "spot",
    ),
  );
  const app = loaded.appViewRenders.at(-1)!;
  assert.equal(app.holdings, loaded.holdingsState.data);
  assert.equal(app.walletSummary && typeof app.walletSummary, "object");
  await act(async () =>
    (app.onOpenSpotMint as (mint: string) => void)(holding.mint),
  );
  const openedApp = loaded.appViewRenders.at(-1)!;
  assert.equal(openedApp.selectedSpotMint, holding.mint);
  await act(async () => (openedApp.onSendFromSpot as () => void)());
  assert.equal(renderer.root.findAllByType(loaded.AppViewHost).length, 0);
  assert.equal(
    renderer.root.findAllByType(loaded.ModeSwitchHost)[0].props.mode,
    "send",
  );
});

test("the overview shares masking and shows the compact header only after its headline scrolls away", async () => {
  const loaded = loadOverview();
  let scrolledPastHeadline = false;
  let compactValue: unknown;
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      React.createElement(
        loaded.Overview,
        overviewProps(1, {
          hidden: true,
          onWalletScroll: (scrolled: boolean) => {
            scrolledPastHeadline = scrolled;
          },
          onCompactValue: (value: unknown) => {
            compactValue = value;
          },
        }),
      ),
    );
  });
  const overview = loaded.overviewRenders.at(-1)!;
  assert.equal(overview.hidden, true);
  await act(async () => {
    (overview.onMainBalanceBottom as (bottom: number) => void)(90);
    (overview.onCompactValue as (value: unknown) => void)({ text: "••••", cue: "", status: "" });
  });
  await act(async () => {
    renderer.root
      .findByType(loaded.AnimatedScrollView)
      .props.onScroll({ nativeEvent: { contentOffset: { y: 100 } } });
  });
  assert.equal(scrolledPastHeadline, true);
  assert.deepEqual(compactValue, { text: "••••", cue: "", status: "" });
});

test("unpriced units follow either holdings body outside the sticky header and retire with the account", () => {
  const l = loadOverview();
  const summary = structuredClone(walletSummaryFixture);
  const tokens = Array.from({ length: 50 }, (_, i) => ({
    ...summary.apps.spot.summary!.tokens[0], symbol: i ? "Token" + i : null,
    mint: "1".repeat(31) + "23456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"[i],
    balance: 1.25, priceUsd: null, valueUsd: null,
  }));
  summary.apps.spot.summary = { tokenCount: tokens.length, tokens };
  l.holdingsState.data.items = tokens.map(({ symbol, mint }) => ({
    symbol, mint, assetKey: "solana:spl:" + mint, kind: "spl", quantityRaw: "125", decimals: 2, valueUsd: null,
  }));
  const render = (extra: RenderProps = {}) => React.createElement(l.Overview, overviewProps(1, {
    portfolioSummary: summary, chainAddress: () => summary.solana, walletTotals: { totalUsd: 12 }, ...extra,
  }));
  let tree!: ReactTestRenderer;
  act(() => { tree = create(render()); });
  const scroll = tree.root.findByType(l.AnimatedScrollView);
  const rows = () => tree.root.findAllByType("Text" as never).filter((node) =>
    React.Children.toArray(node.props.children).join("").endsWith("units · Unpriced"));
  for (const lens of ["protocol", "asset"]) {
    l.sourcePanel.lens = lens;
    act(() => tree.update(render()));
    assert.equal(tree.root.findByType(l.AnimatedScrollView), scroll);
    const section = scroll.findByType(units.UnpricedHoldings);
    assert.equal(section.props.coverage, l.overviewRenders.at(-1)!.coverage);
    const body = scroll.findByType("HoldingsBody" as never);
    assert.equal(body.props.lens, lens);
    assert.equal(section.parent, body.parent);
    const nodes = scroll.findAll(() => true);
    const order = [scroll.findByType("PortfolioOverview" as never), scroll.findByType(l.HoldingsHeader),
      body, section, scroll.findByProps({ children: "Pacifica exits" })].map((node) => nodes.indexOf(node));
    assert.ok(order.every((index, i) => index >= 0 && (!i || index > order[i - 1])));
    assert.deepEqual(rows().map((node) => React.Children.toArray(node.props.children).join("")),
      tokens.map((t) => (t.symbol ?? t.mint) + " · 1.25 units · Unpriced"));
    for (const node of rows()) assert.equal(node.props.numberOfLines, undefined);
  }
  act(() => tree.update(render({ hidden: true })));
  assert.equal(rows().length, 0);
  act(() => tree.update(render()));
  assert.equal(rows().length, 50);
  const dock = () => tree.root.findAllByType(l.ModeSwitchHost)[0].props;
  act(() => dock().onSelect("receive"));
  assert.equal(scroll.props.accessibilityElementsHidden, true);
  assert.equal(scroll.props.importantForAccessibility, "no-hide-descendants");
  act(() => dock().onSelect("receive"));
  assert.equal(scroll.props.accessibilityElementsHidden, false);
  assert.equal(rows().length, 50);
  // The displayed decimal must come from the matched raw quantity, not "1e-9".
  summary.apps.spot.summary = { tokenCount: 1, tokens: [{
    ...tokens[0], mint: solMint, symbol: "SOL", balance: 1e-9,
  }] };
  l.holdingsState.data.items = [{
    assetKey: "solana:native:" + solMint, kind: "native", mint: solMint, symbol: "SOL",
    quantityRaw: "1", decimals: 9, valueUsd: null,
  }];
  act(() => tree.update(render()));
  assert.equal(React.Children.toArray(rows()[0].props.children).join(""), "SOL · 0.000000001 units · Unpriced");
  // A retained detail read must not provide quantities after a summary change.
  const token = { ...tokens[0], symbol: "Next", balance: null };
  summary.apps.spot.summary = { tokens: [token], tokenCount: 1 };
  act(() => tree.update(render()));
  assert.equal(rows().length, 1);
  assert.equal(React.Children.toArray(rows()[0].props.children).join(""), "Next · Unknown units · Unpriced");
  act(() => tree.update(render({ portfolioSummary: null, chainAddress: () => "replacement" })));
  assert.equal(rows().length, 0);
  act(() => tree.unmount());
});

test("the sticky Holdings header shares one holdings read and toggles the same scroller", async () => {
  const loaded = loadOverview();
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      React.createElement(
        loaded.Overview,
        overviewProps(1, {
          chainAddress: (chain: string) =>
            chain === "solana" ? "sol-address" : null,
        }),
      ),
    );
  });
  const scroll = renderer.root.findByType(loaded.AnimatedScrollView);
  assert.deepEqual(
    Array.from(scroll.props.stickyHeaderIndices as number[]),
    [1],
  );
  assert.equal(
    new Set(loaded.holdingsReads.map((read) => JSON.stringify(read))).size,
    1,
  );
  assert.equal(
    loaded.holdingsReads[0]?.[1],
    "/wallet/holdings?solana=sol-address",
  );
  assert.equal(loaded.overviewRenders.at(-1)?.holdings, loaded.holdingsState);
  assert.equal(
    loaded.holdingsRenders.at(-1)?.holdings,
    loaded.holdingsState.data,
  );
  const header = renderer.root.findByType(loaded.HoldingsHeader);
  const wrapper = header.parent!;
  await act(async () => {
    wrapper.props.onLayout({ nativeEvent: { layout: { y: 390 } } });
  });
  await act(async () => {
    header.props.onToggle();
  });
  assert.equal(
    (loaded.scrollCalls.at(-1)?.[0] as { y: number; animated: boolean }).y,
    390,
  );
  assert.equal(
    (loaded.scrollCalls.at(-1)?.[0] as { y: number; animated: boolean })
      .animated,
    true,
  );
  await act(async () => {
    scroll.props.onScroll({ nativeEvent: { contentOffset: { y: 390 } } });
  });
  const stickyHeader = renderer.root.findByType(loaded.HoldingsHeader);
  assert.equal(
    stickyHeader.props.accessibilityLabel,
    "Return to portfolio overview",
  );
  await act(async () => {
    stickyHeader.props.onToggle();
  });
  assert.equal(
    (loaded.scrollCalls.at(-1)?.[0] as { y: number; animated: boolean }).y,
    0,
  );
  assert.equal(
    (loaded.scrollCalls.at(-1)?.[0] as { y: number; animated: boolean })
      .animated,
    true,
  );
  assert.equal(renderer.root.findByType(loaded.AnimatedScrollView), scroll);
});

function measuredHoldings(initial: RenderProps = {}, reads?: DrawerReads) {
  const l = loadOverview();
  l.mountHoldings(reads);
  const scrollToTopRef = { current: null as (() => void) | null };
  const summary = walletSummaryFixture;
  const render = (changes: RenderProps = {}) => React.createElement(l.Overview, overviewProps(1, {
    scrollToTopRef, chains: ["solana"], chainAddress: () => summary.solana,
    walletSummary: { summary, loading: false, retry() {} },
    ...initial,
    ...changes,
  }));
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(render(), {
      createNodeMock: (node) => {
        const { children } = node.props as { children?: React.ReactElement<{ children: string }> };
        return node.type === "Pressable" && children?.props?.children === "Move" ? reads?.cashNode : null;
      },
    });
  });
  const update = (changes: RenderProps = {}) => act(() => tree.update(render(changes)));
  const scroller = () => tree.root.findByType(l.AnimatedScrollView);
  const scroll = scroller();
  const move = (y: number, timestamp?: number) => act(() => scroll.props.onScroll({
    nativeEvent: { contentOffset: { y }, ...(timestamp === undefined ? {} : { timestamp }) },
  }));
  const heading = () => scroll.props.children[1].props.onLayout;
  const measure = (y: number, layout = heading()) => act(() => layout({ nativeEvent: { layout: { y } } }));
  const button = (label: string) => tree.root.findByProps({ accessibilityLabel: label });
  const press = (label: string) => act(() => button(label).props.onPress());
  const expand = () => {
    press("Expand Solana");
    return button("Collapse Solana").parent!.parent!.parent!.props.onLayout;
  };
  const targets = () => l.scrollCalls.map(([call]) => ({ ...call as { y: number; animated: boolean } }));
  act(() => scroll.props.onLayout({ nativeEvent: { layout: { height: 640 } } }));
  measure(390);
  return { ...l, tree, scroll, scroller, scrollToTopRef, update, move, measure, heading, button, press, expand, targets };
}

function venueVisit(name = "Polymarket", offset = 714, deposit: string | null = "deposit", reads?: DrawerReads) {
  const h = measuredHoldings({ summaryEvm: deposit }, reads);
  const content = {};
  h.scroll.props.innerViewRef.current = content;
  const header = (height: number) => act(() => h.heading()({ nativeEvent: { layout: { y: 390, height } } }));
  const resize = (height: number) => act(() => h.scroll.props.onContentSizeChange(390, height));
  header(90);
  resize(1680);
  h.move(offset);
  h.press("Expand " + name);
  const link = () => h.tree.root.findByType("Link" as never).props;
  const layout = { top: 814, height: 44, defer: false };
  const queue: (() => void)[] = [];
  link().buttonRef.current = {
    tag: 51,
    measureLayout(parent: unknown, callback: (...values: number[]) => void) {
      assert.equal(parent, content);
      const { top, height } = layout;
      const send = () => callback(0, top, 240, height);
      if (layout.defer) queue.push(send);
      else send();
    },
  };
  const app = () => h.tree.root.findByType(h.AppViewHost).props;
  const back = () => act(() => { assert.ok(h.pressBack()); });
  const open = () => act(() => link().press());
  const flush = () => act(h.flush);
  const close = () => act(() => h.tree.unmount());
  return { ...h, layout, queue, header, resize, app, open, back, flush, close };
}

function cashVisit(offset = 714) {
  const poly = polymarketView(false, true);
  const layout = { top: 814, height: 44, defer: false };
  const queue: (() => void)[] = [];
  const cashNode = {
    tag: 53,
    measureLayout(parent: unknown, callback: (...values: number[]) => void) {
      assert.equal(parent, h.scroll.props.innerViewRef.current);
      const { top, height } = layout;
      const send = () => callback(0, top, 70, height);
      if (layout.defer) queue.push(send);
      else send();
    },
  };
  const h = venueVisit("Polymarket", offset, "deposit", { polymarket: poly, cashNode });
  const cash = () => h.tree.root.findAllByType("Pressable" as never)
    .find(node => node.props.children?.props?.children === "Move")!.props;
  const tray = () => h.tree.root.findByType(h.ActionTrayHost).props;
  const dock = () => h.tree.root.findAllByType(h.ModeSwitchHost)[0].props;
  const launch = () => act(() => cash().onPress());
  const closeMove = (back = true) => {
    if (back) h.back();
    else act(() => tray().onDismiss());
    assert.equal(tray().visible, false);
    // ActionTray captures this getter on closing, then reads it next frame.
    const target = tray().restoreFocusRef;
    h.flush();
    assert.equal(target.current, null, "the tray cannot restore an older row or the grip");
  };
  return { ...h, poly, cash, cashLayout: layout, pendingCash: queue, launch, tray, dock, closeMove };
}

test("compact Move follows cash from last to first after a partial summary recovers", () => {
  const h = cashVisit();
  const summary = structuredClone(walletSummaryFixture);
  summary.apps.polymarket = { status: "unavailable", summary: null, valueUsd: null, error: "offline" };
  const update = () => h.update({ walletSummary: { summary, loading: false } });
  update();
  const order = () => h.tree.root.findAllByType(h.Pressable)
    .map(row => row.props.accessibilityLabel).filter(label => /^(Expand |Collapse )/.test(label) && !label.includes("wallet"));
  assert.equal(order().at(-1), "Collapse Polymarket");
  act(() => h.dock().rememberTarget({ tag: 90 }));
  const press = h.cash().onPress;
  act(() => { press(); press(); });
  assert.deepEqual({ ...(h.moveRenders.at(-1)!.prefill as object) }, { from: "polymarket" });
  assert.equal(h.tray().selectionId, 1);
  summary.apps.polymarket = { ...walletSummaryFixture.apps.polymarket, valueUsd: 60000 };
  h.cashLayout.top = 614;
  update();
  assert.equal(order()[0], "Collapse Polymarket");
  h.flush();
  assert.deepEqual(h.targets(), []);
  h.closeMove();
  assert.deepEqual(h.targets(), [{ y: 514, animated: false }]);
  assert.deepEqual(h.navigation.focus, [53]);
  h.cashLayout.top = 830;
  h.resize(1760);
  act(() => press());
  h.flush();
  assert.equal(h.tray().visible, false);
  assert.equal(h.targets().length, 1);
  assert.deepEqual(h.navigation.focus, [53]);
  h.close();
});

test("cash returns once on final dismissal, preserving stable, reflowed and clamped positions", () => {
  for (const offset of [714, 280]) {
    const h = cashVisit(offset);
    h.launch();
    const panel = h.moveRenders.at(-1)!;
    const picker = panel.onPickerDismiss as (fn: (() => void) | null) => void;
    const busy = panel.onBusyChange as (locked: boolean) => void;
    act(() => {
      (panel.onEntryChange as (entry: string) => void)("amount");
      picker(() => picker(null));
      h.keyboard.visible = true;
    });
    h.back();
    assert.equal(h.keyboard.visible, false);
    h.back();
    h.back();
    act(() => busy(true));
    h.back();
    act(() => h.tray().onDismiss());
    h.flush();
    assert.equal(h.tray().visible, true);
    assert.deepEqual(h.navigation.focus, []);
    act(() => busy(false));
    h.closeMove(false);
    assert.deepEqual(h.targets(), []);
    h.launch();
    h.header(120);
    h.cashLayout.top = 780;
    h.closeMove();
    assert.deepEqual(h.targets(), [{ y: offset === 714 ? 650 : 246, animated: false }]);
    h.move(h.targets()[0].y);
    h.launch();
    h.cashLayout.height = 180;
    h.cashLayout.top = 890;
    if (offset === 714) h.resize(1160);
    h.closeMove(false);
    assert.equal(h.targets().at(-1)!.y, offset === 714 ? 520 : 430);
    assert.deepEqual(h.navigation.focus, [53, 53, 53]);
    h.close();
  }
});

test("cash waits for compact and summary reads and only honors the newest layout", () => {
  const h = cashVisit();
  h.launch();
  h.poly.data.refreshing = true;
  h.update({ walletRefreshing: true });
  h.closeMove();
  h.update();
  h.flush();
  assert.deepEqual(h.navigation.focus, []);
  h.cashLayout.defer = true;
  h.poly.data.refreshing = false;
  h.update();
  h.flush();
  h.cashLayout.top = 670;
  h.header(110);
  h.flush();
  assert.equal(h.pendingCash.length, 2);
  h.pendingCash.pop()!();
  h.pendingCash.pop()!();
  h.flush();
  assert.deepEqual(h.targets(), [{ y: 550, animated: false }]);
  assert.deepEqual(h.navigation.focus, [53]);
  h.close();
});

test("missing, disabled or unmeasurable cash focuses Holdings without a late retry jump", () => {
  for (const failure of ["missing", "disabled", "invalid"]) {
    const h = cashVisit();
    h.launch();
    h.poly.data.refreshing = true;
    h.update();
    h.closeMove();
    assert.deepEqual(h.navigation.focus, []);
    if (failure === "missing") h.update({ walletSummary: { summary: null, loading: false, error: "offline" } });
    else {
      h.poly.data.refreshing = false;
      if (failure === "disabled") h.poly.data.error = "offline";
      else h.cashLayout.top = NaN;
      h.update();
    }
    h.flush();
    assert.deepEqual(h.navigation.focus, [9], failure);
    h.poly.data.error = null;
    h.poly.data.refreshing = false;
    h.cashLayout.top = 600;
    h.update();
    h.flush();
    assert.deepEqual(h.targets(), []);
    assert.deepEqual(h.navigation.focus, [9]);
    h.close();
  }
});

test("a disabled cash button at settlement cannot reclaim focus before the first frame", () => {
  const h = cashVisit();
  h.launch();
  h.cashLayout.top = 645;
  h.poly.data.error = "offline";
  h.update();
  h.back();
  assert.equal(h.cash().disabled, true);
  h.poly.data.error = null;
  h.update();
  h.flush();
  assert.deepEqual(h.targets(), []);
  assert.deepEqual(h.navigation.focus, [9]);
  h.close();
});

test("a compact refresh starting during dismissal still yields to its first result", () => {
  const h = cashVisit();
  h.launch();
  h.cashLayout.top = 645;
  h.poly.data.refreshing = true;
  h.closeMove();
  assert.deepEqual(h.navigation.focus, []);
  h.poly.data.refreshing = false;
  h.update();
  h.flush();
  assert.deepEqual(h.targets(), [{ y: 545, animated: false }]);
  assert.deepEqual(h.navigation.focus, [53]);
  h.close();
});

test("accessible retries take priority over a pending cash return even without a touch", async () => {
  for (const source of ["holdings", "compact"]) {
    const h = cashVisit();
    h.launch();
    h.cashLayout.top = 645;
    let retries = 0;
    const summary = structuredClone(walletSummaryFixture);
    summary.apps.polymarket = { status: "unavailable", summary: null, valueUsd: null, error: "offline" };
    h.poly.data.refreshing = source === "holdings";
    h.poly.data.error = source === "compact" ? "offline" : null;
    h.update({
      walletRefreshing: source === "compact",
      walletSummary: { summary, loading: false, retry() { retries++; } },
    });
    h.closeMove();
    if (source === "holdings") {
      h.press("Retry holdings");
      assert.equal(retries, 1);
    } else {
      const retry = h.tree.root.findAllByType("Pressable" as never)
        .find(node => node.props.children?.props?.children === "Could not refresh · Retry")!;
      await act(async () => { await retry.props.onPress(); });
      assert.equal(h.poly.data.reads, 1);
    }
    h.poly.data.refreshing = false;
    h.poly.data.error = null;
    h.update();
    h.flush();
    assert.deepEqual(h.targets(), [], source);
    assert.deepEqual(h.navigation.focus, [], source);
    h.close();
  }
});

test("replaced, masked, blurred or interrupted cash visits never regain scroll or focus", () => {
  for (const change of [
    { walletSessionKey: "next" }, { summaryEvm: "other" }, { hidden: true }, { active: false }, { walletSelected: false },
  ]) {
    const h = cashVisit();
    h.launch();
    h.cashLayout.top = 655;
    h.update(change);
    h.update();
    if (h.tray().visible) h.closeMove();
    h.flush();
    assert.deepEqual(h.targets(), []);
    assert.deepEqual(h.navigation.focus, []);
    h.close();
  }
  const h = cashVisit();
  h.launch();
  h.cashLayout.defer = true;
  h.cashLayout.top = 700;
  h.closeMove();
  act(() => h.scroll.props.onScrollBeginDrag());
  h.pendingCash.pop()!();
  h.flush();
  h.cashLayout.defer = false;
  h.launch();
  act(() => h.dock().onSelect("send"));
  h.back();
  h.flush();
  assert.deepEqual(h.targets(), []);
  assert.deepEqual(h.navigation.focus, []);
  h.close();
});

test("full Withdraw and dock Move do not inherit a compact cash visit or suppress dock focus", () => {
  const h = cashVisit();
  const old = h.cash().onPress;
  h.open();
  act(() => old());
  assert.equal(h.tray().visible, false);
  act(() => h.app().onOpenMove({ from: "polymarket" }));
  h.cashLayout.top = 640;
  h.back();
  h.flush();
  const node = { tag: 87 };
  act(() => { h.dock().rememberTarget(node); h.dock().onSelect("move"); });
  h.back();
  h.flush();
  assert.equal(h.tray().restoreFocusRef.current, node);
  assert.deepEqual(h.navigation.focus, []);
  assert.deepEqual(h.targets(), []);
  h.close();
});

function positionVisit() {
  const a = {
    poolAddress: "pool", poolName: "SOL / USDC", address: "A",
    lowerBinId: 1, upperBinId: 8, minPrice: 134, maxPrice: 166, outOfRange: false,
  };
  const b = { ...a, address: "B", lowerBinId: 7, upperBinId: 11, minPrice: 163, maxPrice: 180 };
  const read = { positions: [a, b], loading: false, error: null as string | null };
  const layout = { y: 814, height: 134, defer: false };
  const queue: (() => void)[] = [];
  const content = {};
  const selected = {
    tag: 52,
    measureLayout(parent: unknown, callback: (...values: number[]) => void) {
      assert.equal(parent, content);
      const { y, height } = layout;
      const send = () => callback(0, y, 180, height);
      if (layout.defer) queue.push(send);
      else send();
    },
  };
  const liquidity = {
    read: (owner: string | null) => owner ? read : { positions: null },
    node: (label?: string) => label?.includes(", B,") ? selected : { tag: label?.includes(", A,") ? 51 : 9 },
    reject: false,
  };
  const h = measuredHoldings({ summaryEvm: "deposit" }, { liquidity });
  h.scroll.props.innerViewRef.current = content;
  act(() => h.heading()({ nativeEvent: { layout: { y: 390, height: 90 } } }));
  const resize = (height: number) => act(() => h.scroll.props.onContentSizeChange(390, height));
  resize(1680);
  h.move(714);
  h.press("Expand Meteora");
  const buttons = () => h.tree.root.findAllByType("Pressable" as never);
  const select = () => act(() => buttons().find(n => n.props.accessibilityLabel?.includes("163–180, B,"))!.props.onPress());
  const action = (name: "manage" | "add" = "manage") => buttons()
    .find(n => n.props.children?.props?.children === (name === "manage" ? "Manage position ↗" : "Add liquidity ↗"))!.props.onPress;
  const launch = () => { select(); act(action()); };
  const blur = () => h.update({ active: false });
  const flush = () => act(h.flush);
  const close = () => act(() => h.tree.unmount());
  return { ...h, a, b, layout, queue, liquidity, read, select, action, launch, blur, flush, resize, close };
}

test("Manage and Add keep the same sibling visible across the external positions route", () => {
  for (const action of ["manage", "add"] as const) {
    const h = positionVisit();
    h.select();
    const start = h.action(action);
    const competing = h.action(action === "manage" ? "add" : "manage");
    const browse = h.tree.root.findAllByType("Pressable" as never)
      .find(n => n.props.children?.props?.children === "Browse pools ↗")!.props.onPress;
    act(() => { start(); competing(); start(); browse(); });
    assert.equal(h.tree.root.findAllByType("Modal" as never).length, 0);
    h.flush();
    h.blur();
    h.read.loading = true;
    h.read.positions = [];
    h.update();
    h.flush();
    assert.ok(h.button("Collapse Meteora"));
    assert.deepEqual(h.navigation.focus, []);
    assert.deepEqual(h.targets(), []);
    h.read.positions = [h.b, h.a];
    h.layout.y = 934;
    h.read.loading = false;
    h.update();
    h.flush();
    act(start);
    h.layout.y = 800;
    h.resize(1800);
    h.flush();
    assert.deepEqual(h.targets(), [{ y: 834, animated: false }]);
    assert.deepEqual(h.navigation.focus, [52]);
    assert.deepEqual(JSON.parse(JSON.stringify(h.navigation.routes)), [{
      pathname: "/markets/meteora/positions",
      params: { poolAddress: "pool", positionAddress: "B", action },
    }]);
    h.close();
  }
});

test("position return clamps to content, keeps unchanged geometry and falls back once on lost evidence", () => {
  for (const mode of ["unchanged", "limited", "missing", "failed", "invalid", "changed"]) {
    const h = positionVisit();
    h.launch();
    h.blur();
    if (mode === "missing") h.read.positions = [h.a];
    if (mode === "failed") h.read.error = "offline";
    if (mode === "changed") h.read.positions = [{ ...h.b, upperBinId: 12 }];
    if (mode === "invalid") h.layout.y = NaN;
    if (mode === "limited") { h.layout.y = 1040; h.resize(1500); }
    h.update();
    h.flush();
    h.layout.y = 908;
    h.read.error = null;
    h.read.positions = [h.a, h.b];
    h.update();
    h.flush();
    assert.deepEqual(h.targets(), mode === "limited" ? [{ y: 860, animated: false }] : [], mode);
    assert.deepEqual(h.navigation.focus, [mode === "unchanged" || mode === "limited" ? 52 : 9], mode);
    h.close();
  }
});

test("new intent, privacy or changed identity retires a pending position return", () => {
  for (const change of [
    { hidden: true }, { walletSessionKey: "next" }, { summaryEvm: "other" }, { walletSelected: false }, {},
  ]) {
    const h = positionVisit();
    h.launch();
    h.blur();
    h.layout.y = 980;
    h.layout.defer = true;
    h.update(change);
    h.flush();
    if (!Object.keys(change).length) {
      assert.ok(h.queue.length);
      act(() => h.scroll.props.onScrollBeginDrag());
    }
    h.update();
    h.queue.forEach(fn => fn());
    h.flush();
    assert.deepEqual(h.targets(), []);
    assert.deepEqual(h.navigation.focus, []);
    h.close();
  }
});

test("a rejected push is released and Back or refresh recovers an ignored position route", () => {
  const h = positionVisit();
  h.liquidity.reject = true;
  h.launch();
  assert.equal(h.navigation.routes.length, 0);
  h.liquidity.reject = false;
  h.launch();
  h.flush();
  assert.equal(h.navigation.routes.length, 1);
  act(() => { assert.equal(h.pressBack(), true); });
  h.launch();
  assert.equal(h.navigation.routes.length, 2);
  act(() => h.scroll.props.refreshControl.props.onRefresh());
  h.launch();
  assert.equal(h.navigation.routes.length, 3);
  h.close();
});

test("venue Back restores the link itself after a warning disappears or content moves within the same height", () => {
  for (const [name, id] of [["Polymarket", "polymarket"], ["Meteora", "meteora"], ["Solana", "spot"]]) {
    const h = venueVisit(name);
    h.open();
    assert.equal(h.app().app, id);
    h.layout.top = 768;
    h.resize(1634);
    assert.deepEqual(h.targets(), []);
    h.back();
    h.flush();
    assert.deepEqual(h.targets(), [{ y: 668, animated: false }]);
    assert.deepEqual(h.navigation.focus, [51]);
    assert.ok(h.button("Collapse " + name));
    h.move(668);
    h.open();
    h.layout.top = 905;
    h.header(120);
    act(() => h.app().onBack());
    h.flush();
    assert.equal(h.targets().at(-1)?.y, 775); // still ten below the new pinned controls
    h.move(775);
    h.open();
    h.back();
    h.flush();
    h.layout.top = 822;
    h.resize(1700);
    h.flush();
    assert.equal(h.targets().length, 2, "stable return and unrelated later read never scroll");
    assert.deepEqual(h.navigation.focus, [51, 51, 51]);
    h.close();
  }
});

test("venue return respects viewport, content limits and an unpinned opening", () => {
  const h = venueVisit("Solana", 280);
  h.open();
  h.layout.top = 762;
  h.back();
  h.flush();
  assert.equal(h.targets().at(-1)?.y, 228); // retain the original screen y of 534
  h.move(228);
  h.open();
  h.layout.height = 160;
  h.back();
  h.flush();
  assert.equal(h.targets().at(-1)?.y, 282); // 480 + 160 fits above the dock
  h.move(282);
  h.open();
  h.layout.height = 620;
  h.back();
  h.flush();
  assert.equal(h.targets().at(-1)?.y, 672); // prioritize the start
  h.move(672);
  h.open();
  h.layout.height = 44;
  h.resize(1030);
  h.back();
  h.flush();
  assert.equal(h.targets().at(-1)?.y, 390);
  h.close();
});

test("hydrated Orders waits for the real compact warning to settle before restoring its link", () => {
  const poly = polymarketView();
  poly.data.error = "Could not refresh";
  const h = venueVisit("Polymarket", 714, "deposit", { polymarket: poly });
  h.venue.AppView = poly.AppView;
  const warning = () => h.tree.root.findByType("Compact" as never).props.warning;
  assert.equal(warning(), "Could not refresh");
  h.open();
  poly.data.error = null;
  poly.data.refreshing = true; // Shared read. The first-load flag stays false.
  h.update();
  h.back();
  h.flush();
  assert.equal(warning(), "Positions may be stale");
  assert.deepEqual(h.navigation.focus, []);
  h.layout.top = 768;
  poly.data.refreshing = false;
  h.update();
  h.flush();
  assert.equal(warning(), null);
  assert.deepEqual(h.targets(), [{ y: 668, animated: false }]);
  assert.deepEqual(h.navigation.focus, [51]);
  h.close();
});

test("Meteora waits for the drawer's existing pool read, including failure, after positions settle", async () => {
  for (const valid of [true, false]) {
    let finish!: (data: unknown) => void;
    const calls: string[] = [];
    const h = venueVisit("Meteora", 714, "deposit", {
      getPool: (address) => {
        calls.push(address);
        return new Promise(resolve => { finish = resolve; });
      },
    });
    h.open();
    h.back();
    h.flush();
    assert.deepEqual(h.navigation.focus, []);
    if (valid) h.layout.top = 836;
    await act(async () => finish({
      data: { address: "pool", approvedByMeteora: valid, tokenX: { address: "A" }, tokenY: { address: "B" } },
      freshness: { state: "live" },
    }));
    h.flush();
    const cards = h.tree.root.findByType("LiquidityCards" as never);
    assert.equal(cards.props.meta.has("pool"), valid);
    assert.deepEqual(calls, ["pool"]);
    assert.deepEqual(h.targets(), valid ? [{ y: 736, animated: false }] : []);
    assert.deepEqual(h.navigation.focus, [51]);
    h.close();
  }
});

test("pending venue data can fail and settle once, with only the last measurement allowed to restore", () => {
  const h = venueVisit();
  const compact = () => h.tree.root.findByType("CompactPolymarket" as never).props;
  h.open();
  act(() => compact().onCompactLoading(true));
  h.back();
  h.flush();
  assert.deepEqual(h.navigation.focus, []);
  h.layout.defer = true;
  act(() => compact().onCompactLoading(false));
  h.flush();
  h.layout.top = 860;
  h.resize(1726);
  h.flush();
  assert.equal(h.queue.length, 2);
  h.queue.pop()!();
  h.queue.pop()!();
  h.flush();
  assert.deepEqual(h.targets(), [{ y: 760, animated: false }]);
  assert.deepEqual(h.navigation.focus, [51]);
  h.layout.defer = false;
  h.move(760);
  h.open();
  h.update({ walletSummary: { summary: walletSummaryFixture, loading: true } });
  h.back();
  h.flush();
  h.layout.top = 765;
  h.update({ walletSummary: { summary: walletSummaryFixture, loading: false, error: "offline" } });
  h.flush();
  assert.equal(h.targets().at(-1)?.y, 665);
  assert.deepEqual(h.navigation.focus, [51, 51]);
  h.close();
});

test("a delayed measurement cannot steal focus after a drag, later visit or grouping switch", () => {
  const h = venueVisit();
  h.open();
  h.layout.defer = true;
  h.back();
  h.flush();
  act(() => h.scroll.props.onScrollBeginDrag());
  h.queue.pop()!();
  h.flush();
  h.layout.defer = false;
  h.open();
  h.layout.defer = true;
  h.back();
  h.flush();
  h.layout.defer = false;
  h.open();
  h.queue.pop()!();
  h.flush();
  h.back();
  h.press("By asset");
  h.flush();
  assert.deepEqual(h.targets(), [{ y: 390, animated: false }]);
  assert.deepEqual(h.navigation.focus, []);
  h.close();
});

test("an unresolved deposit can complete setup before a late anchor measurement", () => {
  const h = venueVisit("Polymarket", 714, null);
  h.layout.defer = true;
  h.open();
  h.update({ summaryEvm: "deposit" });
  h.back();
  h.flush();
  assert.equal(h.queue.length, 1);
  h.layout.top = 878;
  h.layout.defer = false;
  h.queue.pop()!();
  h.flush();
  assert.deepEqual(h.targets(), [{ y: 778, animated: false }]);
  assert.deepEqual(h.navigation.focus, [51]);
  h.close();
});

test("Spot waits for the final pop and relinquishes a handoff or a direct venue launch", () => {
  const h = venueVisit("Solana");
  const item = { mint: "usdc", assetKey: "spl:usdc", kind: "spl", decimals: 6, quantityRaw: "42" };
  h.holdingsState.data.items = [item];
  h.open();
  act(() => h.app().onOpenSpotMint(item.mint));
  h.layout.top = 768;
  h.back();
  h.flush();
  assert.deepEqual(h.targets(), []);
  assert.deepEqual(h.navigation.focus, []);
  assert.equal(h.app().selectedSpotMint, undefined);
  h.back();
  h.flush();
  assert.equal(h.targets().at(-1)?.y, 668);
  h.move(668);
  h.open();
  h.layout.top = 880;
  act(() => h.app().onMoveFromSpot(item));
  h.back();
  h.flush();
  h.update({ openApp: "spot" });
  h.back();
  h.flush();
  assert.equal(h.targets().length, 1);
  assert.deepEqual(h.navigation.focus, [51]);
  h.close();
});

test("a lost link, invalid measurement, privacy or account change cannot restore a private target", () => {
  for (const changes of [
    { hidden: true }, { walletSummary: { summary: null, loading: false } },
    { summaryEvm: "replacement" }, { walletSessionKey: "next" }, {},
  ]) {
    const h = venueVisit();
    h.open();
    h.layout.top = Object.keys(changes).length ? 700 : NaN;
    h.update(changes);
    if (h.tree.root.findAllByType(h.AppViewHost).length) {
      h.update();
      h.back();
    }
    h.flush();
    assert.deepEqual(h.targets(), []);
    assert.ok(!h.navigation.focus.includes(51));
    h.close();
  }
});

test("switching pinned Holdings discards list depth in both directions, even during remeasurement", () => {
  const h = measuredHoldings();
  const { scroll, press, move, measure, button, targets } = h;
  assert.equal(scroll.props.contentContainerStyle[1].minHeight, 1030);
  assert.equal(scroll.props.contentContainerStyle[0].paddingBottom, 24);
  assert.ok(scroll.parent!.parent!.parent!.children[1] === button("Expand wallet actions").parent!.parent);
  move(471);
  const oldHeading = h.heading();
  const tab = button("By asset");
  const obsolete = h.expand();
  press("By asset");
  assert.ok(h.scroller() === scroll);
  assert.ok(button("By asset") === tab);
  assert.equal(tab.props.accessibilityState.selected, true);
  assert.equal(button("Return to portfolio overview").props.accessibilityState.expanded, true);
  assert.equal(h.tree.root.findByType("LongList" as never).props.style.height, 1400);
  assert.deepEqual(targets(), [{ y: 390, animated: false }]);
  measure(115, obsolete);
  move(483); // final momentum event before the native scroll command lands
  measure(415);
  move(390); // acknowledgement of the superseded target
  measure(390, oldHeading);
  assert.deepEqual(targets().slice(1), [{ y: 415, animated: false }]);
  assert.equal(scroll.props.contentContainerStyle[1].minHeight, 1055);
  move(415);
  move(552);
  press("By asset");
  h.update({ hidden: true });
  h.update({ walletRefreshing: true });
  act(() => scroll.props.onContentSizeChange(390, 1610));
  assert.equal(targets().length, 2);
  press("By protocol");
  assert.deepEqual(targets().slice(2), [{ y: 415, animated: false }]);
  act(() => scroll.props.onScrollBeginDrag());
  move(452);
  measure(400);
  assert.equal(targets().at(-1)?.y, 437, "a new drag retains its own depth");
  move(170);
  press("By asset");
  press("By protocol");
  assert.equal(targets().length, 4);
  press("Show holdings list");
  assert.equal(targets().at(-1)?.y, 400);
  move(400);
  act(() => h.scrollToTopRef.current!());
  assert.equal(targets().at(-1)?.y, 0);
  act(() => h.tree.unmount());
});

test("after native acknowledgement only a strictly older finite scroll is obsolete", () => {
  for (const timestamp of [110, 130, 160, undefined, -Infinity]) {
    const h = measuredHoldings();
    h.move(471, 100);
    h.press("By asset");
    h.move(390, 130);
    h.move(483, timestamp);
    h.measure(415);
    assert.equal(h.targets().at(-1)?.y, timestamp === 110 ? 415 : 508, String(timestamp));
    act(() => h.tree.unmount());
  }
});

for (const interaction of ["second switch", "touch without drag"]) {
  test("pending Holdings alignment survives a " + interaction, () => {
    const h = measuredHoldings();
    h.move(471);
    h.press("By asset");
    if (interaction === "second switch") h.press("By protocol");
    else act(() => h.scroll.props.onTouchStart());
    h.move(483); // old momentum before the native acknowledgement
    h.measure(415);
    assert.deepEqual(h.targets().at(-1), { y: 415, animated: false });
    act(() => h.scroll.props.onScrollBeginDrag());
    h.move(452);
    h.measure(400);
    assert.equal(h.targets().at(-1)?.y, 437, "drag takes over the pending correction");
    act(() => h.tree.unmount());
  });
}

test("obsolete row measurements and selectors cannot move a replacement list", () => {
  const h = measuredHoldings();
  const { scroll, press, move, measure, button, targets } = h;
  move(471);
  let row = h.expand();
  act(() => scroll.props.onScrollBeginDrag());
  move(492);
  measure(115, row);
  assert.deepEqual(targets(), []);
  press("Collapse Solana");
  row = h.expand();
  const stale = button("By asset").props.onPress;
  h.update({ walletSessionKey: "session-b" });
  const current = h.expand();
  measure(115, row);
  act(() => stale());
  assert.deepEqual(targets(), []);
  assert.equal(button("By protocol").props.accessibilityState.selected, true);
  measure(115, current);
  assert.deepEqual(targets(), [{ y: 505, animated: true }]);
  const previous = button("By asset").props.onPress;
  act(() => h.tree.root.findByType(h.ModeSwitchHost).props.onSelect("receive"));
  act(() => previous());
  press("Close");
  h.update({ active: false });
  act(() => previous());
  assert.equal(targets().length, 1);
  act(() => h.tree.unmount());
});

test("a grouping change releases the Profile anchor, including before its return frame", () => {
  const h = measuredHoldings();
  for (const pending of [false, true]) {
    h.move(0);
    h.press("By asset");
    h.move(496);
    act(() => h.tree.root.findByType("LongList" as never).props.profile.open("asset"));
    h.update({ active: false });
    h.measure(415);
    assert.deepEqual(h.targets(), [], "covered layout only measures");
    h.update();
    if (!pending) {
      act(h.flush);
      assert.deepEqual(h.targets(), [{ y: 521, animated: false }]);
    }
    h.scrollCalls.length = 0;
    h.press("By protocol");
    act(h.flush);
    act(() => h.scroll.props.onContentSizeChange(390, 1700));
    assert.deepEqual(h.targets(), [{ y: 415, animated: false }]);
    h.move(415);
    h.scrollCalls.length = 0;
  }
  act(() => h.tree.unmount());
});

test("new Holdings status and retry content starts below the heading after a switch", () => {
  const h = measuredHoldings();
  for (const [summary, message] of [
    [{ loading: true }, "Updating holdings…"],
    [{ error: "Offline" }, "Could not load holdings · Retry"],
    [{}, "Connect a wallet to view holdings"],
  ] as const) {
    h.update({ walletSummary: { summary: null, retry() {}, ...summary } });
    h.move(471);
    h.press("By asset");
    assert.ok(h.tree.root.findByProps({ children: message }));
    assert.deepEqual(h.targets(), [{ y: 390, animated: false }]);
    h.move(390);
    h.press("By protocol");
    h.move(390);
    h.scrollCalls.length = 0;
  }
  act(() => h.tree.unmount());
});

test("a running Move locks mode changes and cannot be dismissed by Android Back", async () => {
  const loaded = loadOverview();
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(React.createElement(loaded.Overview, overviewProps()));
  });
  await act(async () => {
    renderer.root
      .findAllByType(loaded.ModeSwitchHost)[0]
      .props.onSelect("move");
  });
  await act(async () => {
    (
      loaded.moveRenders.at(-1)?.onBusyChange as
        | ((busy: boolean) => void)
        | undefined
    )?.(true);
  });
  const traySwitch = renderer.root.findAllByType(loaded.ModeSwitchHost).at(-1)!;
  assert.equal(traySwitch.props.locked, true);
  assert.equal(loaded.pressBack(), true);
  assert.equal(
    renderer.root.findByType(loaded.ActionTrayHost).props.visible,
    true,
  );
  assert.equal(
    renderer.root.findAllByType(loaded.ModeSwitchHost)[0].props.mode,
    "move",
  );
  assert.equal(
    renderer.root.findAllByType(loaded.ModeSwitchHost).at(-1)?.props.mode,
    "move",
  );
});

test("Spot prefill explicitly opens Swap and consumes its route parameter once", async () => {
  const loaded = loadOverview();
  let handled = 0;
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      React.createElement(
        loaded.Overview,
        overviewProps(1, {
          prefillMint: "mint-1",
          onPrefillHandled: () => {
            handled += 1;
          },
        }),
      ),
    );
  });
  assert.equal(
    renderer.root.findAllByType(loaded.ModeSwitchHost)[0].props.mode,
    "swap",
  );
  assert.equal(
    (loaded.actionRenders.at(-1)?.swapPrefill as { mint?: string })?.mint,
    "mint-1",
  );
  assert.equal(handled, 1);
});

test("a prefill arriving before Wallet is active is not cleared by the inactive transition", async () => {
  const loaded = loadOverview();
  let handled = 0;
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      React.createElement(
        loaded.Overview,
        overviewProps(1, {
          active: false,
          prefillMint: "mint-2",
          onPrefillHandled: () => {
            handled += 1;
          },
        }),
      ),
    );
  });
  assert.equal(
    renderer.root.findByType(loaded.ActionTrayHost).props.visible,
    false,
  );
  await act(async () => {
    renderer.update(
      React.createElement(
        loaded.Overview,
        overviewProps(1, {
          active: true,
          prefillMint: "mint-2",
          onPrefillHandled: () => {
            handled += 1;
          },
        }),
      ),
    );
  });
  assert.equal(
    renderer.root.findByType(loaded.ActionTrayHost).props.visible,
    true,
  );
  assert.equal(
    (loaded.actionRenders.at(-1)?.swapPrefill as { mint?: string })?.mint,
    "mint-2",
  );
  assert.equal(handled, 1);
});

test("the tray Close control dismisses the action", async () => {
  const loaded = loadOverview();
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(React.createElement(loaded.Overview, overviewProps()));
  });
  await act(async () => {
    renderer.root
      .findAllByType(loaded.ModeSwitchHost)[0]
      .props.onSelect("swap");
  });
  const close = renderer.root
    .findAllByType(loaded.Pressable)
    .find((node) => node.props.accessibilityLabel === "Close");
  assert.ok(close);
  await act(async () => {
    close!.props.onPress();
  });
  assert.equal(
    renderer.root.findByType(loaded.ActionTrayHost).props.visible,
    false,
  );
});

test("Swap adapts the selected chart to the height above its tray and preserves Wallet scroll", async () => {
  const { TokenChart, Trace, Periods } = loadChart();
  const loaded = loadOverview(TokenChart);
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(React.createElement(loaded.Overview, overviewProps()));
  });
  const scroll = renderer.root.findByType(loaded.AnimatedScrollView);
  await act(async () => {
    scroll.props.onScroll({ nativeEvent: { contentOffset: { y: 287 } } });
  });
  await act(async () => {
    renderer.root
      .findAllByType(loaded.ModeSwitchHost)[0]
      .props.onSelect("swap");
  });
  await act(async () => {
    (
      loaded.actionRenders.at(-1)?.onChartTokenChange as (
        selection: unknown,
      ) => void
    )({
      address: "exact-token-mint",
      symbol: "AAA",
      native: false,
    });
  });

  const chart = renderer.root.findByType(loaded.TokenChartNode);
  assert.equal(chart.props.address, "exact-token-mint");
  assert.equal(chart.props.symbol, "AAA");
  assert.equal(chart.props.native, false);
  assert.equal(chart.parent?.type, "ActionTrayAbove");
  assert.equal(
    renderer.root
      .findByType(loaded.ActionTrayBody)
      .findAllByType(loaded.TokenChartNode).length,
    0,
  );
  assert.equal(chart.props.adaptive, true);
  const resize = async (height: number) => {
    await act(async () => {
      chart
        .find((node) => node.parent === chart && typeof node.props.onLayout === "function")
        .props.onLayout({ nativeEvent: { layout: { height } } });
    });
  };
  const setEntry = async (active: boolean) => {
    await act(async () => {
      (
        loaded.actionRenders.at(-1)?.onAmountEntryChange as (
          active: boolean,
        ) => void
      )(active);
    });
    assert.equal(
      renderer.root.findByType(loaded.ActionTrayHost).props.entering,
      active,
    );
  };
  await resize(187);
  await act(async () => chart.findByType(Periods).props.choose("1W"));
  await setEntry(true);
  assert.equal(chart.findByType(Periods).props.period, "1W");
  await resize(186);
  assert.equal(chart.findAllByType(Periods).length, 0);
  await resize(89);
  assert.equal(chart.findByType(Trace).props.small, false);
  await resize(88);
  assert.equal(chart.findByType(Trace).props.small, true);
  await setEntry(false);
  assert.equal(chart.findByType(Trace).props.small, true);
  await resize(187);
  assert.equal(chart.findByType(Periods).props.period, "1W");
  assert.equal(chart.props.address, "exact-token-mint");

  const tray = renderer.root.findByType(loaded.ActionTrayHost);
  await act(async () => (tray.props.onDismiss as () => void)());
  assert.equal(renderer.root.findByType(loaded.AnimatedScrollView), scroll);
  assert.equal(loaded.scrollCalls.length, 0);
  assert.equal(renderer.root.findAllByType(loaded.TokenChartNode).length, 0);
});

test("Move reads Polymarket cash from the deposit wallet, not the Privy owner address", async () => {
  const OWNER = "0xOwnerSignerAddress";
  const DEPOSIT = "0xPolymarketDepositWallet";
  const loaded = loadOverview();
  // Trigger the Move selection through the always-visible dock control.
  // Keep a renderer so this follows the real mounted action path.
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(
      React.createElement(
        loaded.Overview,
        overviewProps(1, {
          chains: ["evm"],
          chainAddress: (chain: string) => (chain === "evm" ? OWNER : null),
          summaryEvm: DEPOSIT,
        }),
      ),
    );
  });
  await act(async () => {
    renderer.root
      .findAllByType(loaded.ModeSwitchHost)[0]
      .props.onSelect("move");
  });
  assert.equal(loaded.moveRenders.at(-1)?.evmAddress, DEPOSIT);
});

test("Repeated mint handoffs, busy Move and layered Swap Back are independent",async()=>{
 const l=loadOverview();
 let tree!:ReactTestRenderer;
 let handled=0;
 const render=(prefillMint?:string,openApp?:string)=>React.createElement(l.Overview,overviewProps(1,{prefillMint,openApp,onPrefillHandled:()=>handled++}));
 await act(async()=>{tree=create(render("mint"))});
 const first=l.actionRenders.at(-1)!.swapPrefill;
 await act(async()=>tree.update(render("mint")));
 assert.equal(handled,1);
 await act(async()=>tree.update(render()));
 await act(async()=>tree.update(render("mint")));
 assert.equal(handled,2);
 assert.notEqual(l.actionRenders.at(-1)!.swapPrefill,first);
 const mode=()=>tree.root.findAllByType(l.ModeSwitchHost)[0].props.mode;
 const action=()=>l.actionRenders.at(-1)!;
 await act(async()=>{(action().onAmountEntryChange as (v:boolean)=>void)(true)});
 await act(async()=>{assert.equal(l.pressBack(),true)});
 assert.equal(mode(),"swap");
 assert.equal(tree.root.findByType(l.ActionTrayHost).props.entering,false);
 let dismissed=0;
 await act(async()=>{(action().onAmountEntryChange as (active:boolean,dismiss:()=>void)=>void)(true,()=>dismissed++)});
 await act(async()=>{tree.root.findByType(l.ActionTrayHost).props.dismissEntry()});
 assert.equal(dismissed,1);
 assert.equal(tree.root.findByType(l.ActionTrayHost).props.entering,false);
 let picker=0;
 await act(async()=>{(action().onPickerDismiss as (fn:()=>void)=>void)(()=>picker++)});
 await act(async()=>{l.pressBack()});
 assert.equal(picker,1);
 await act(async()=>{(action().onPickerDismiss as (v:null)=>void)(null)});
 await act(async()=>{l.pressBack()});
 assert.equal(mode(),null);
 await act(async()=>tree.update(render(undefined,"swap")));
 assert.equal(mode(),"swap");
 await act(async()=>tree.update(render()));
 await act(async()=>{(l.holdingsRenders.at(-1)!.onOpenMove as (p:object)=>void)({from:"polymarket"})});
 const prefill=l.moveRenders.at(-1)!.prefill;
 await act(async()=>{(l.moveRenders.at(-1)!.onBusyChange as (v:boolean)=>void)(true)});
 await act(async()=>{(l.holdingsRenders.at(-1)!.profile as {open:(v:string)=>void}).open("orders")});
 assert.equal(l.navigation.routes.length,0);
 await act(async()=>tree.update(render("mint")));
 await act(async()=>{(l.holdingsRenders.at(-1)!.onOpenMove as (p:object)=>void)({to:"polymarket"})});
 assert.equal(mode(),"move");
 assert.equal(l.moveRenders.at(-1)!.prefill,prefill);
 await act(async()=>tree.unmount());
});
function mountWallet(extra: RenderProps = {}) {
  const fixture = loadOverview();
  const render = (changes: RenderProps = {}) =>
    React.createElement(fixture.Overview, overviewProps(1, { ...extra, ...changes }));
  let tree!: ReactTestRenderer;
  act(() => { tree = create(render()); });
  const dock = () => tree.root.findAllByType(fixture.ModeSwitchHost)[0].props;
  return {
    ...fixture, tree, dock,
    update: (changes: RenderProps = {}) => act(() => tree.update(render(changes))),
    tray: () => tree.root.findByType(fixture.ActionTrayHost).props,
    move: () => fixture.moveRenders.at(-1)! as {
      instance: object; prefill: { fromWalletToken: { quantityRaw: string } };
      onBusyChange: (busy: boolean) => void;
      onEntryChange: (entry: string) => void;
      onPickerDismiss: (close: (() => void) | null) => void;
    },
    holdings: () => fixture.holdingsRenders.at(-1)! as {
      onOpenMove: (prefill: object) => void; onSelectApp: (app: string) => void; onToken: (item: object) => void;
    },
    back: (handled = true) => act(() => { assert.equal(fixture.pressBack(), handled); }),
    close: () => act(() => tree.unmount()),
  };
}

test("Polymarket Orders restores the expanded protocol across deposit setup but not account replacement", () => {
  const l = loadOverview();
  l.mountHoldings();
  const poly = polymarketView();
  l.venue.AppView = poly.AppView;
  let tree!: ReactTestRenderer;
  const render = (summaryEvm: string | null, walletSessionKey = "session-a") => React.createElement(
    l.Overview, overviewProps(1, {
      chainAddress: (chain: string) => chain === "solana" ? walletSummaryFixture.solana : "owner",
      walletSummary: { summary: walletSummaryFixture, loading: false, retry() {} },
      summaryEvm, walletSessionKey,
    }),
  );
  const button = (verb: string) => tree.root.findByProps({ accessibilityLabel: verb + " Polymarket" });
  const open = () => act(() => tree.root.findByProps({ children: "Open Polymarket · Orders ↗" }).props.press());
  const back = () => act(() => { assert.ok(l.pressBack()); });
  const verifyExpanded = () => {
    assert.ok(button("Collapse"));
    assert.equal(tree.root.findByType("CompactPolymarket" as never).props.compact, true);
  };
  act(() => { tree = create(render(null)); });
  act(() => button("Expand").props.onPress());
  open();
  act(() => tree.update(render("deposit")));
  assert.equal(poly.bodies.at(-1), "orders");
  back();
  verifyExpanded();
  open();
  act(() => tree.update(render("DEPOSIT")));
  act(() => tree.root.findByProps({ accessibilityLabel: "Back to Portfolio" }).props.onPress());
  verifyExpanded();
  open();
  act(() => tree.update(render("new-deposit")));
  assert.ok(button("Expand"));
  assert.equal(tree.root.findAllByProps({ testID: "polymarket-app-view" }).length, 0);
  act(() => button("Expand").props.onPress());
  open();
  act(() => tree.update(render("new-deposit", "session-b")));
  assert.ok(button("Expand"));
  assert.equal(tree.root.findAllByProps({ testID: "polymarket-app-view" }).length, 0);
  act(() => tree.unmount());
});

test("preview Profile returns to its invoking market and restores the tab after a detail push", () => {
  const l = loadOverview(undefined, false, undefined, true);
  const poly = polymarketView();
  l.venue.AppView = poly.AppView;
  let returns = 0;
  let tree!: ReactTestRenderer;
  const render = (changes: RenderProps = {}) => React.createElement(l.Overview, overviewProps(1, {
    chainAddress: (chain: string) => chain === "solana" ? "solana" : "owner",
    summaryEvm: "deposit", walletSelected: true, onReturnToMarket: () => { returns++; return true; }, ...changes,
  }));
  act(() => { tree = create(render({ openApp: "polymarket" })); });
  const tabs = () => tree.root.findAllByProps({ accessibilityRole: "tab" });
  act(() => tabs()[2].props.onPress());
  act(() => tree.root.findByProps({ tabKey: "history" }).props.tab.sections[0].rows[0].onPress());
  assert.deepEqual(poly.markets, ["fed"]);
  act(() => tree.update(render({ active: false })));
  assert.equal(tabs().length, 0);
  act(() => tree.update(render()));
  assert.equal(tabs()[2].props.accessibilityState.selected, true);
  assert.ok(tree.root.findByProps({ accessibilityLabel: "Back to markets" }));
  act(() => { assert.ok(l.pressBack()); });
  assert.equal(returns, 1);
  act(() => tree.unmount());
});

test("Polymarket Orders intent survives setup and applies once per opening through the actual venue", () => {
  const l = loadOverview();
  const poly = polymarketView();
  l.venue.AppView = poly.AppView;
  let tree!: ReactTestRenderer;
  const render = (changes: RenderProps = {}) => React.createElement(l.Overview, overviewProps(1, {
    chainAddress: (chain: string) => chain === "solana" ? "solana" : "owner",
    summaryEvm: "deposit", ...changes,
  }));
  act(() => { tree = create(render({ summaryEvm: null })); });
  const update = (changes: RenderProps = {}) => act(() => tree.update(render(changes)));
  const holdings = () => l.holdingsRenders.at(-1)!;
  const launch = () => holdings().onSelectApp as (app: string, tab?: "orders") => void;
  const orders = () => launch()("polymarket", "orders");
  const active = () => tree.root.findAllByProps({ accessibilityRole: "tab" })
    .filter(t => t.props.accessibilityState.selected).map(t => t.findAllByType("Text" as never)[0].props.children);
  const headerBack = () => tree.root.findByProps({ accessibilityLabel: "Back to Portfolio" }).props.onPress();
  const back = () => act(() => { assert.ok(l.pressBack()); });
  const retired = launch();
  poly.data.loading = true;
  act(() => { orders(); retired("polymarket"); });
  assert.equal(poly.bars[0], "orders");
  assert.equal(poly.bodies[0], "orders");
  act(() => tree.root.findAllByProps({ accessibilityRole: "tab" })[2].props.onPress());
  poly.data.loading = false;
  update();
  update({ summaryEvm: "DEPOSIT" });
  act(() => { orders(); retired("polymarket", "orders"); });
  assert.deepEqual(active(), ["History"]);
  (holdings().profile as { heading: { current: number } }).heading.current = 37;
  back();
  l.flush();
  assert.deepEqual(l.navigation.focus, [37]);
  act(() => retired("polymarket", "orders"));
  assert.deepEqual(active(), []);
  act(orders);
  assert.deepEqual(active(), ["Orders"]);
  assert.ok(tree.root.findAllByType("Text" as never).some(node => String(node.props.children).includes("$15.20 reserved")));
  act(headerBack);
  l.flush();
  assert.deepEqual(l.navigation.focus, [37, 37]);
  act(() => launch()("polymarket"));
  assert.deepEqual(active(), ["Positions"]);
  back();
  act(orders);
  update({ openApp: "polymarket" });
  assert.deepEqual(active(), ["Positions"]);
  back();
  update({ hidden: true });
  act(orders);
  assert.deepEqual(active(), []);
  assert.equal(tree.root.findAllByProps({ accessibilityLabel: "Back to Portfolio" }).length, 0);
  update();
  act(orders);
  update({ hidden: true });
  assert.deepEqual(active(), []);
  update();
  assert.deepEqual(active(), ["Positions"]);
  back();
  act(orders);
  const beforeReplacement = poly.bodies.length;
  update({ summaryEvm: "replacement" });
  assert.equal(poly.bodies.length, beforeReplacement);
  assert.deepEqual(active(), []);
  update();
  act(orders);
  update({ walletSessionKey: "new-session" });
  assert.deepEqual(active(), []);
  update({ active: false });
  act(orders);
  update();
  assert.deepEqual(active(), []);
  act(() => (holdings().onOpenMove as (prefill: object) => void)({ to: "polymarket" }));
  act(() => (l.moveRenders.at(-1)!.onBusyChange as (busy: boolean) => void)(true));
  act(orders);
  assert.deepEqual(active(), []);
  assert.equal(tree.root.findByType(l.ActionTrayHost).props.visible, true);
  act(() => tree.unmount());
});

test("Pacifica, chain controls and legal links stay reachable without a summary", () => {
  const disconnect: string[] = [];
  let connect = 0;
  const l = mountWallet({
    chains: ["solana", "evm"], chainAddress: (chain: string) => chain + "-owner",
    onDisconnectChain: (chain: string) => disconnect.push(chain), onConnect: () => { connect++; },
  });
  const rows = l.tree.root.findAllByType("ChainRow" as never);
  assert.deepEqual(rows.map(r => r.props.address), ["solana-owner", "evm-owner"]);
  for (const row of rows) row.props.onDisconnect(row.props.chain);
  assert.deepEqual(disconnect, ["solana", "evm"]);
  assert.ok(l.tree.root.findByType("LegalLinks" as never));
  act(() => l.tree.root.findAllByType(l.Pressable)
    .find(node => node.findAll(child => child.children.includes("Pacifica exits")).length)!.props.onPress());
  assert.equal(l.tree.root.findByType(l.AppViewHost).props.app, "pacifica");
  l.back();
  l.update({ solanaConnected: false, chains: ["evm"], chainAddress: (chain: string) => chain === "evm" ? "evm-owner" : null });
  act(() => l.tree.root.findByProps({ accessibilityLabel: "Connect Solana wallet" }).props.onPress());
  assert.equal(connect, 1);
  assert.equal(l.tree.root.findAllByProps({ children: "Pacifica exits" }).length, 0);
  l.close();
});

test("venue reveal respects Wallet privacy through Back, replacement, re-hiding and account changes", () => {
  const l = loadOverview();
  function Wallet({ changes }: { changes: RenderProps }) {
    const [hidden, toggle] = useBalancePrivacy();
    return React.createElement(l.Overview, overviewProps(1, {
      chainAddress: () => "owner",
      ...changes,
      hidden,
      onToggleHidden: toggle,
    }));
  }
  let tree!: ReactTestRenderer;
  act(() => { tree = create(<Wallet changes={{}} />); });
  const update = (changes: RenderProps) => act(() => tree.update(<Wallet changes={changes} />));
  const portfolio = () => l.overviewRenders.at(-1)!;
  const toggle = () => (portfolio().toggle as () => void)();
  const venue = () => tree.root.findByType(l.AppViewHost).props;
  const exits = () => tree.root.findAllByType(l.Pressable)
    .find(node => node.findAll(child => child.children.includes("Pacifica exits")).length)!.props.onPress();
  try {
    act(toggle);
    act(exits);
    assert.equal(venue().app, "pacifica");
    assert.equal(venue().hidden, true);
    const retired = venue().onShowBalances;
    act(() => { venue().onBack(); retired(); });
    assert.equal(portfolio().hidden, true);
    act(exits);
    act(retired);
    assert.equal(venue().hidden, true);
    act(() => { assert.ok(l.pressBack()); });
    assert.equal(portfolio().hidden, true);

    act(() => (l.holdingsRenders.at(-1)!.onSelectApp as (id: string) => void)("polymarket"));
    assert.equal(venue().app, "polymarket");
    assert.equal(venue().hidden, true);
    const residual = venue().onShowBalances;
    update({ openApp: "phoenix" });
    act(residual);
    assert.equal(venue().app, "phoenix");
    assert.equal(venue().hidden, true);
    const stale = venue().onShowBalances;
    act(() => { toggle(); toggle(); stale(); });
    assert.equal(venue().hidden, true, "a newer privacy choice wins before React renders");
    const show = venue().onShowBalances;
    act(() => { show(); show(); });
    assert.equal(venue().app, "phoenix");
    assert.equal(venue().hidden, false);
    assert.equal(portfolio().hidden, false);
    act(() => { assert.ok(l.pressBack()); });
    assert.equal(portfolio().hidden, false);

    act(toggle);
    act(show);
    assert.equal(portfolio().hidden, true);
    update({ openApp: "meteora" });
    const oldAccount = venue().onShowBalances;
    update({ summaryEvm: "deposit" });
    act(oldAccount);
    assert.equal(venue().hidden, true);
    const beforeCover = venue().onShowBalances;
    update({ summaryEvm: "deposit", walletSelected: false });
    act(() => { beforeCover(); venue().onShowBalances(); });
    assert.equal(venue().hidden, true);
    update({ summaryEvm: "deposit" });
    const oldSession = venue().onShowBalances;
    update({ walletSessionKey: "session-b" });
    act(oldSession);
    assert.equal(portfolio().hidden, true);
    act(exits);
    const oldOwner = venue().onShowBalances;
    update({ walletSessionKey: "session-b", chainAddress: () => "replacement" });
    act(oldOwner);
    assert.equal(portfolio().hidden, true);
  } finally {
    if (portfolio().hidden) act(toggle);
    act(() => tree.unmount());
  }
});

test("accepted Profile owns navigation until blur, rejected Profile leaves Wallet available", () => {
  for (const batched of [true, false]) {
    const l = mountWallet();
    const scroll = l.tree.root.findByType(l.AnimatedScrollView);
    act(() => scroll.props.onScroll({nativeEvent: {contentOffset: {y: 345}}}));
    const launch = () => l.holdings().onOpenMove({ from: "phoenix" });
    const profile = () => l.holdingsRenders.at(-1)!.profile as {
      open: (kind: string) => void; orders: { current: number | null }; preserve: boolean;
    };
    profile().orders.current = 17;
    act(() => {
      profile().open("orders");
      if (batched) launch();
    });
    if (!batched) act(launch);
    assert.equal(l.dock().mode, null);
    act(() => l.dock().onSelect("receive"));
    l.update({ openApp: "swap" });
    assert.equal(l.navigation.routes.length, 1);
    assert.equal(l.dock().mode, null);
    assert.equal(profile().preserve, true);
    l.update({ active: false });
    l.update();
    act(l.flush);
    assert.equal(l.scrollCalls.length, 1);
    assert.equal((l.scrollCalls[0][0] as { y: number }).y, 345);
    assert.deepEqual(l.navigation.focus, [17]);
    l.update({ hidden: true });
    act(() => {
      profile().open("orders");
      launch();
    });
    assert.equal(l.navigation.routes.length, 1);
    assert.equal(l.dock().mode, "move");
    l.close();
  }
});

for (const origin of ["profile", "liquidity"]) {
  test(origin + " releases a rejected push and only abandons its own focused, unacknowledged visit", () => {
    const l = mountWallet();
    const latest = () => l.holdingsRenders.at(-1)!;
    const launcher = () => latest().profile as {
      open: (origin: string) => void; isOpening: () => boolean; preserve: boolean;
    };
    const refresh = () => l.tree.root.findByType(l.AnimatedScrollView).props.refreshControl.props.onRefresh;
    const begin = () => {
      if (origin === "profile") {
        act(() => launcher().open("orders"));
        return;
      }
      const asset = () => latest().assetActions as {
        select: (next: object | null) => void;
        openLiquidity: (push: () => void) => void;
      };
      act(() => asset().select({ venue: "meteora", liquidity: true }));
      act(() => {
        asset().select(null);
        asset().openLiquidity(() => l.navigation.routes.push({ pathname: "/markets/meteora/positions", params: {} }));
      });
    };

    const push = l.navigation.routes.push;
    let attempts = 0;
    l.navigation.routes.push = () => { attempts++; throw new Error("navigation unavailable"); };
    begin();
    assert.equal(attempts, 1);
    assert.equal(launcher().isOpening(), false);
    assert.equal(launcher().preserve, false);
    act(() => l.dock().onSelect("receive"));
    assert.equal(l.dock().mode, "receive");
    l.back();

    l.navigation.routes.push = () => { attempts++; return 0; };
    begin();
    assert.equal(attempts, 2);
    assert.equal(launcher().isOpening(), true);
    const oldRefresh = refresh();
    act(l.flush);
    l.update();
    act(() => l.dock().onSelect("send"));
    assert.equal(l.dock().mode, null, "a delayed push still owns the transition");
    l.navigation.focused = false;
    l.back(false);
    assert.equal(launcher().isOpening(), true);
    l.navigation.focused = true;
    l.back();
    assert.equal(launcher().isOpening(), false);
    l.back(false);

    begin();
    act(oldRefresh);
    assert.equal(launcher().isOpening(), true, "a retired refresh cannot release a successor");
    act(refresh());
    assert.equal(launcher().isOpening(), false);
    assert.equal(l.navigation.routes.length, 0);

    l.navigation.routes.push = push;
    begin();
    assert.equal(l.navigation.routes.length, 1);
    const lateRefresh = refresh();
    l.update({ active: false });
    act(lateRefresh);
    l.update();
    act(l.flush);
    assert.equal(l.scrollCalls.length, 1, "only the successful visit can restore");
    act(() => l.dock().onSelect("move"));
    act(() => l.move().onBusyChange(true));
    act(lateRefresh);
    l.back();
    assert.equal(l.dock().locked, true);
    act(() => l.move().onBusyChange(false));
    l.close();
  });
}

test("Back during LP management handoff belongs to a pending push on focused Home only", () => {
  const l = mountWallet();
  const latest = () => l.holdingsRenders.at(-1)!;
  const asset = () => latest().assetActions as {
    select: (next: object | null) => void;
    openLiquidity: (push: () => void) => void;
  };
  const opening = () => (latest().profile as { isOpening: () => boolean }).isOpening();
  l.sourcePanel.tray = {
    title: "LP", body: null, footer: null, dismiss: () => assert.fail("retired asset dismissed"),
  };
  for (const result of ["closed", "rejected", "pending", "navigated"]) {
    act(() => asset().select({ venue: "meteora", liquidity: true }));
    assert.equal(l.tray().title, "LP");
    act(() => {
      asset().select(null);
      if (result !== "closed") asset().openLiquidity(() => {
        if (result === "rejected") throw new Error("navigation unavailable");
        l.navigation.routes.push({ pathname: "/markets/meteora/positions", params: {} });
        if (result === "navigated") l.navigation.focused = false;
      });
      assert.equal(l.pressBack(), result === "pending", result);
    });
    assert.equal(opening(), result === "pending" || result === "navigated");
    if (result === "pending") l.back();
    if (result === "navigated") {
      l.update({ active: false });
      l.navigation.focused = true;
      l.update();
      act(l.flush);
    }
    assert.equal(opening(), false);
    l.back(false);
  }
  assert.equal(l.navigation.routes.length, 2);
  assert.equal(l.scrollCalls.length, 1);
  l.close();
});

test("hardware Back during a switch consumes the press without closing the successor", () => {
  const l = mountWallet();
  l.back(false);
  for (const destination of ["move", "swap"]) {
    act(() => {
      l.dock().onSelect("receive");
      assert.equal(l.pressBack(), true);
    });
    const stale = l.tray().onDismiss;
    act(() => {
      l.dock().onSelect(destination);
      stale();
      assert.equal(l.pressBack(), true);
    });
    assert.equal(l.dock().mode, destination);
    l.back();
    l.back(false);
  }
  l.update({ active: false });
  l.back(false);
  l.close();
});

function mountHomeWallet() {
  // Mount the actual parent so the React key and the controller both participate.
  const l = loadOverview();
  const wallet = { connected: true, address: "solana-a", sessionKey: "session-a" };
  const evm = { address: "evm-a" };
  const poly = { isReady: false, polygonAddress: "evm-a", tradingAddress: "deposit-a" };
  const defaults = overviewProps();
  const params = { openApp: "wallet" };
  const screen = {focused:true};
  const deps: RenderProps = {
    react: React,
    "react-native": {
      Animated: { View: "Background", Value: class { interpolate() {} }, event() {} },
      Platform: {OS: "android"}, View: "Container", Text: "Text", Pressable: "Pressable",
      StyleSheet: {create: (styles: unknown) => styles}, useWindowDimensions: () => ({fontScale: 1}),
    },
    "react-native-reanimated": {
      __esModule: true, default: { View: "Motion" }, useAnimatedStyle: () => ({}),
      useSharedValue: (value: number) => React.useRef({ value }).current,
    },
    "react-native-keyboard-controller": {KeyboardAvoidingView: "Home"},
    "@expo/vector-icons/MaterialIcons": "Icon",
    "expo-router": {
      useRouter: () => ({setParams: (next: object) => Object.assign(params, next)}),
      useLocalSearchParams: () => params,
    },
    "@react-navigation/native": {useIsFocused: () => screen.focused},
    "expo-status-bar": {StatusBar: "Status"},
    "react-native-safe-area-context": {useSafeAreaInsets: () => ({top: 0, bottom: 0})},
    "@/components/AppTopBar": {AppTopBarLogo: "Logo"},
    "@/components/AvatarTrigger": {AvatarTrigger: "Avatar"},
    "./components/AppsLanding": {AppsLanding: "Apps"},
    "@/features/home/components/HomeFeedOverview": {HomeFeedOverview: "Feed"},
    "@/features/home/components/HomeNavigation": {HomeNavigation: "Navigation"},
    "@/features/wallet/HomeWalletOverview": { HomeWalletOverview: l.Overview },
    "@/features/wallet/wallet-layout": require("./wallet-layout"),
    "@/features/wallet/WalletSecondarySheet": {WalletDialogHost: React.Fragment, WalletSecondarySheet: "Sheet"},
    "@/features/wallet/wallet-visibility": {useBalancePrivacy: () => [false, () => {}]},
    "@/features/wallet/dormantBalance": {findFundedDormantChains: () => [], observeChains: () => []},
    "@/features/wallet/wallet-summary-evm": require("./wallet-summary-evm"),
    "@/features/wallet/value-history": {compactBalanceLabel: () => "Balance"},
    "@/features/wallet/wallet.totals": {computeSolanaChainTotal: () => null, portfolioScope: () => ({
      sources: defaults.walletSources, totals: defaults.walletTotals,
    })},
    "@/features/wallet/WalletSheetProvider": {useWalletSheet: () => ({isOpen: false})},
    "@/features/wallet/useEvmBalance": {useEvmBalance: () => ({})},
    "@/features/wallet/useWalletSourcesFromSummary": {useWalletSourcesFromSummary: () => ({})},
    "@/features/wallet/useWalletSummary": {useWalletSummary: () => defaults.walletSummary},
    "@/hooks/usePolymarketWallet": {usePolymarketWallet: () => poly},
    "@/features/chain/activation": {activeChains: () => ["solana","evm"], useChainActivation: () => ({})},
    "@/features/chain/usePrivyEvmWallet": {usePrivyEvmWallet: () => evm},
    "@/hooks/useWallet": {useWallet: () => wallet},
    "@/theme": {semantic: {text: {}}, tokens: {colors: {}, spacing: {}}},
  };
  const home = {} as {default: React.ComponentType};
  runInNewContext(ts.transpileModule(
    readFileSync(new URL("../home/HomeScreen.tsx", import.meta.url), "utf8"),
    {compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React, esModuleInterop: true}},
  ).outputText, {exports: home, React, require: (name: string) => deps[name]});
  let tree!: ReactTestRenderer;
  const update = () => act(() => tree.update(React.createElement(home.default)));
  act(() => { tree = create(React.createElement(home.default)); });
  const dock = () => tree.root.findAllByType(l.ModeSwitchHost)[0].props;
  const move = () => l.moveRenders.at(-1)!;
  return { l, tree, move, dock, update, wallet, evm, poly, screen };
}

test("Home and the mounted Wallet agree on action rows, editing, keyboard ownership and return", () => {
  const { l, tree, move, dock, update, screen } = mountHomeWallet();
  const tray = () => tree.root.findByType(l.ActionTrayHost).props;
  const select = (mode: string) => act(() => dock().onSelect(mode));
  const swap = () => tree.root.findByType("WalletActionPanel" as never);
  const rows = (header: boolean, tabs: boolean, actions: boolean) => {
    assert.equal(tree.root.findAllByType("Logo" as never).length, Number(header));
    assert.equal(tree.root.findAllByType("Navigation" as never).length, Number(tabs));
    assert.equal(tree.root.findByType("Home" as never).props.enabled, tabs);
    const switches = tree.root.findAllByType(l.ModeSwitchHost);
    const resting = tree.root.findAllByType(l.View).find((node) => node.props.collapsable === false &&
      node.findAllByType(l.ModeSwitchHost).length === 1)!;
    const covered = !!tray().visible;
    assert.equal(resting.props.pointerEvents, covered || !screen.focused ? "none" : "auto");
    assert.equal(resting.props.importantForAccessibility, covered || !screen.focused ? "no-hide-descendants" : "auto");
    assert.equal(switches.length - Number(covered || !screen.focused), Number(actions));
    if (actions && covered) assert.equal(switches[1].props.mode, dock().mode);
  };
  rows(true, true, true);
  select("swap");
  rows(true, true, true);
  const original = swap();
  act(() => original.props.onAmountEntryChange(true));
  rows(false, false, false);
  assert.equal(tray().entering, true);
  act(() => original.props.onSearchChange(true));
  rows(true, false, true);
  assert.equal(tray().entering, false);
  update();
  assert.equal(swap(), original);
  assert.equal(l.actionMounts, 1);
  act(() => original.props.onSearchChange(false));
  rows(false, false, false);
  act(() => original.props.onAmountEntryChange(false));
  rows(true, true, true);
  const retired = original.props.onSearchChange;
  select("receive");
  act(() => retired(true));
  rows(true, true, true);
  select("swap");
  rows(true, true, true);
  select("move");
  const firstMove = move().instance;
  const report = move().onEntryChange as (entry: string | null) => void;
  act(() => report("amount"));
  rows(false, false, false);
  act(() => report("recipient"));
  rows(true, false, false);
  act(() => report(null));
  rows(true, true, true);
  assert.equal(move().instance, firstMove);
  select("send");
  const send = tree.root.findByType("SendPanel" as never);
  act(() => send.props.onEntryChange("recipient"));
  rows(true, false, false);
  act(() => { send.props.onEntryChange(null); send.props.onBusyChange(true); });
  screen.focused = false;
  update();
  assert.equal(tray().foreground, false);
  assert.equal(tray().locked, true);
  screen.focused = true;
  update();
  rows(true, true, true);
  assert.equal(tree.root.findByType("SendPanel" as never), send);
  act(() => send.props.onBusyChange(false));
  select("receive");
  rows(true, true, true);
  act(() => tree.unmount());
});

test("Home keeps protected Move across deposit resolution and retires it on owner change", () => {
  const { l, tree, move, dock, update, wallet, evm, poly } = mountHomeWallet();
  const request = {from: "phoenix"};
  act(() => (l.holdingsRenders.at(-1)!.onOpenMove as (value: object) => void)(request));
  const original = move();
  const preview = l.overviewRenders.at(-1)!.onPreviewChange as (node: string) => void;
  act(() => preview("Previous balance"));
  const above = () => tree.root.findByType(l.ActionTrayHost).props.above;
  assert.equal(above(), "Previous balance");
  act(() => (original.onBusyChange as (value: boolean) => void)(true));
  for (const deposit of ["deposit-a", "deposit-b", null]) {
    poly.isReady = !!deposit;
    poly.tradingAddress = deposit ?? "";
    update();
    act(() => dock().onSelect("send"));
    assert.equal(dock().mode, "move");
    assert.equal(dock().locked, true);
    assert.equal(move().instance, original.instance);
    assert.equal(move().prefill, request);
    assert.equal(move().evmAddress, deposit);
    assert.equal(above(), null);
    assert.equal(l.holdingsReads.at(-1)![0], "solana-a|" + (deposit ?? ""));
  }
  evm.address = "evm-b";
  update();
  assert.equal(dock().mode, null);
  assert.equal(dock().locked, false);
  act(() => dock().onSelect("receive"));
  assert.equal(dock().mode, "receive");
  wallet.address = "solana-b";
  update();
  assert.equal(dock().mode, null);
  act(() => tree.unmount());
});

test("consumed launch, dock and close cannot replace an active Move, even in a batch", () => {
  for (const batched of [true, false]) {
    const l = mountWallet();
    const launch = l.holdings().onOpenMove;
    const first = { from: "phoenix" };
    const profile = l.holdingsRenders.at(-1)!.profile as { open: (kind: string) => void };
    act(() => {
      launch(first);
      profile.open("orders");
    });
    assert.equal(l.navigation.routes.length, 0);
    const move = l.move();
    const select = l.dock().onSelect;
    const dismiss = l.tray().onDismiss;
    if (!batched) act(() => move.onBusyChange(true));
    act(() => {
      if (batched) move.onBusyChange(true);
      launch({ to: "polymarket" });
      select("receive");
      dismiss();
      assert.equal(l.pressBack(), true);
    });
    assert.equal(l.dock().mode, "move");
    assert.equal(l.dock().locked, true);
    assert.equal(l.move().instance, move.instance);
    assert.equal(l.move().prefill, first);
    act(() => move.onBusyChange(false));
    const second = { to: "polymarket" };
    act(() => l.holdings().onOpenMove(second));
    assert.notEqual(l.move().instance, move.instance);
    assert.equal(l.move().prefill, second);
    act(() => {
      move.onBusyChange(true);
      move.onEntryChange("amount");
      move.onPickerDismiss(() => assert.fail("retired picker"));
      select("send");
      dismiss();
    });
    assert.equal(l.tray().locked, false);
    assert.equal(l.tray().entering, false);
    assert.equal(l.move().prefill, second);
    l.back();
    l.back(false);
    l.close();
  }
});

test("changing only one owner or session clears the lock and retires every old callback", () => {
  for (const changed of ["solana", "evm", "session"]) {
    const l = mountWallet({ chainAddress: () => "owner-a" });
    const launch = l.holdings().onOpenMove;
    act(() => launch({ from: "phoenix" }));
    const old = l.move();
    const close = l.tray().onDismiss;
    const target = l.tray().restoreFocusRef;
    act(() => old.onBusyChange(true));
    l.update(changed === "session" ? { walletSessionKey: "replacement" } : {
      chainAddress: (chain: string) => chain === changed ? "owner-b" : "owner-a",
    });
    assert.equal(l.dock().mode, null);
    assert.equal(l.dock().locked, false);
    assert.equal(target.current, null);
    l.back(false);
    act(() => l.dock().onSelect("receive"));
    assert.equal(l.tray().title, "Receive");
    act(() => l.dock().onSelect("move"));
    const current = l.move();
    assert.equal(current.prefill, undefined);
    act(() => current.onBusyChange(true));
    act(() => {
      old.onBusyChange(false);
      old.onEntryChange("amount");
      old.onPickerDismiss(() => assert.fail("retired owner"));
      launch({ to: "polymarket" });
      close();
    });
    l.back();
    assert.equal(l.tray().locked, true);
    assert.equal(l.tray().entering, false);
    assert.equal(l.move().instance, current.instance);
    act(() => current.onBusyChange(false));
    l.back();
    l.close();
  }
});

test("a recovered Move reports its own lock after session replacement", () => {
  const l = mountWallet();
  act(() => l.dock().onSelect("move"));
  const retired = l.move();
  act(() => retired.onBusyChange(true));
  l.update({ walletSessionKey: "replacement" });
  assert.equal(l.dock().locked, false);
  l.pending.recovered = true;
  act(() => l.dock().onSelect("move"));
  const recovered = l.move();
  assert.notEqual(recovered.instance, retired.instance);
  act(() => retired.onBusyChange(false));
  l.back();
  assert.equal(l.dock().locked, true);
  act(() => recovered.onBusyChange(false));
  l.back();
  l.back(false);
  l.close();
});

test("Home consumes collisions once, including deferred entry, busy rejection and reissue", () => {
  let apps = 0;
  let mints = 0;
  const l = mountWallet({ onOpenAppHandled: () => apps++, onPrefillHandled: () => mints++ });
  const pair = { prefillMint: "mint-A", openApp: "swap" };
  l.update({ ...pair, active: false, walletSelected: false });
  assert.equal(l.tray().visible, false);
  l.update({ active: false });
  l.update();
  const action = () => l.actionRenders.at(-1)!;
  const first = action().swapPrefill;
  assert.equal((first as RenderProps).mint, "mint-A");
  l.update(pair);
  l.update(pair);
  assert.deepEqual([apps, mints], [2, 2]);
  assert.notEqual(action().swapPrefill, first);
  const oldSwap = action();
  l.update();
  l.update({ ...pair, openApp: "phoenix" });
  assert.equal(l.tray().visible, false);
  assert.equal(l.tree.root.findByType(l.AppViewHost).props.app, "phoenix");
  l.update();
  l.update({ ...pair, openApp: "wallet" });
  assert.equal(l.tree.root.findAllByType(l.AppViewHost).length, 0);
  l.back(false);
  l.update();
  act(() => l.dock().onSelect("move"));
  const active = l.move();
  act(() => active.onBusyChange(true));
  l.update(pair);
  l.update(pair);
  assert.deepEqual([apps, mints], [5, 5]);
  act(() => active.onBusyChange(false));
  l.update(pair);
  assert.equal(l.dock().mode, "move");
  assert.equal(l.move().instance, active.instance);
  l.update({ openApp: "unknown" });
  assert.equal(l.move().instance, active.instance);
  assert.equal(apps, 5);
  l.update(pair);
  act(() => {
    (oldSwap.onAmountEntryChange as (busy: boolean) => void)(true);
    (oldSwap.onBusyChange as (busy: boolean) => void)(true);
  });
  assert.equal(l.tray().entering, false);
  assert.equal(l.dock().locked, false);
  assert.equal((action().swapPrefill as RenderProps).mint, "mint-A");
  l.close();
});

test("one Wallet Back path yields on coverage and blur, then unwinds keyboard, picker, draft and action", () => {
  const l = mountWallet();
  l.back(false);
  act(() => l.dock().onSelect("move"));
  const move = l.move();
  let cancelled = 0;
  act(() => {
    move.onEntryChange("amount");
    move.onPickerDismiss(() => { cancelled++; move.onPickerDismiss(null); });
    move.onBusyChange(true);
  });
  assert.equal(l.tray().backHandledByParent, true);
  assert.equal(l.backHandlers.size, 1);
  l.update({ walletSelected: false });
  l.back(false);
  l.update({ active: false });
  l.back(false);
  l.update();
  assert.equal(l.move().instance, move.instance);
  l.keyboard.visible = true;
  l.back();
  assert.equal(l.keyboard.visible, false);
  assert.equal(cancelled, 0);
  l.back();
  assert.equal(cancelled, 1);
  assert.equal(l.tray().entering, true);
  l.back();
  assert.equal(l.tray().locked, true);
  act(() => move.onBusyChange(false));
  l.back();
  assert.equal(l.tray().entering, false);
  l.back();
  l.back(false);
  l.close();
});

test("Spot Back removes one layer, a handoff replaces both and failed refresh keeps an exact row", () => {
  const l = mountWallet({ chainAddress: () => "owner" });
  const item = { mint: "b".repeat(32), assetKey: "solana:spl:" + "b".repeat(32), kind: "spl", decimals: 6, quantityRaw: "42" };
  l.holdingsState.data.items = [item];
  act(() => l.holdings().onSelectApp("spot"));
  const app = () => l.tree.root.findByType(l.AppViewHost).props;
  act(() => app().onOpenSpotMint(item.mint));
  assert.equal(app().selectedSpotMint, item.mint);
  l.back();
  assert.equal(app().selectedSpotMint, undefined);
  l.back();
  l.back(false);
  act(() => l.holdings().onSelectApp("spot"));
  act(() => app().onOpenSpotMint(item.mint));
  act(() => app().onMoveFromSpot(item));
  assert.equal(l.tree.root.findAllByType(l.AppViewHost).length, 0);
  assert.equal(l.move().prefill.fromWalletToken.quantityRaw, "42");
  l.back();
  l.back(false);
  const scroll = l.tree.root.findByType(l.AnimatedScrollView);
  act(() => l.holdings().onToken(item));
  let retries = 0;
  l.holdingsState.retry = () => { retries++; };
  l.holdingsState.error = "failed read";
  l.update();
  const detail = l.positionRenders.at(-1)!;
  const retained = l.tray().footer.props.onSelect;
  assert.equal(detail.holdingsError, "failed read");
  act(() => (detail.retry as () => void)());
  assert.equal(retries, 1);
  l.holdingsState.data.items = [item, { ...item }];
  l.update();
  assert.equal(l.tray().visible, false);
  l.holdingsState.data.items = [item];
  l.update();
  act(() => retained("move"));
  assert.equal(l.tray().visible, false);
  assert.equal(l.tree.root.findByType(l.AnimatedScrollView), scroll);
  l.close();
});

test("Move entry reclaims Wallet chrome, picker Back returns to the draft before leaving", async () => {
  const l = loadOverview();
  let tree!: ReactTestRenderer;
  const entries: unknown[] = [];
  await act(async () => {
    tree = create(
      React.createElement(l.Overview, {
        ...overviewProps(),
        hidden: true,
        onWalletEntry: (entry: unknown) => entries.push(entry),
      }),
    );
  });
  const tray = () => tree.root.findByType(l.ActionTrayHost);
  const move = () => l.moveRenders.at(-1)!;
  await act(async () => tree.root.findAllByType(l.ModeSwitchHost)[0].props.onSelect("move"));
  assert.equal(move().hidden, true);
  assert.equal(tray().props.walletDock.amountForm, true);
  const change = move().onEntryChange as (entry: "amount" | "recipient" | null) => void;
  await act(async () => change("amount"));
  assert.equal(tray().props.entering, true);
  assert.equal(tray().props.footer, undefined);
  assert.equal(entries.at(-1), "amount");
  await act(async () => { l.pressBack(); });
  assert.equal(entries.at(-1), null);
  assert.ok(tray().props.footer);
  let dismissed = 0;
  const register = move().onPickerDismiss as (close: (() => void) | null) => void;
  await act(async () => {
    register(() => { dismissed++; });
    change("recipient");
  });
  assert.equal(entries.at(-1), "search");
  assert.equal(tray().props.footer, undefined);
  await act(async () => change("amount"));
  await act(async () => { l.pressBack(); });
  assert.equal(dismissed, 1);
  assert.equal(tray().props.entering, true);
  assert.equal(tray().props.title, "Move");
  await act(async () => register(null));
  await act(async () => { l.pressBack(); });
  assert.equal(tray().props.entering, false);
  await act(async () => { l.pressBack(); });
  assert.equal(tray().props.visible, false);
  await act(async () => tree.unmount());
});

test("Send releases the dock while editing, then Android Back restores one layer at a time", async () => {
  const l = loadOverview();
  let tree!: ReactTestRenderer;
  const entries: unknown[] = [];
  await act(async () => {
    tree = create(
      React.createElement(l.Overview, {
        ...overviewProps(),
        hidden: true,
        onWalletEntry: (entry: unknown) => entries.push(entry),
      }),
    );
  });
  const tray = () => tree.root.findByType(l.ActionTrayHost);
  const send = () => tree.root.findByType("SendPanel" as never);
  await act(async () => tree.root.findAllByType(l.ModeSwitchHost)[0].props.onSelect("send"));
  assert.equal(send().props.hidden, true);
  const original = send();
  await act(async () => send().props.onEntryChange("amount"));
  assert.equal(tray().props.entering, true);
  assert.equal(tray().props.footer, undefined);
  assert.equal(entries.at(-1), "amount");
  await act(async () => {
    l.pressBack();
  });
  assert.equal(send(), original);
  assert.ok(tray().props.footer);
  assert.equal(entries.at(-1), null);
  await act(async () => send().props.onEntryChange("recipient"));
  assert.equal(tray().props.entering, false);
  assert.equal(tray().props.footer, undefined);
  assert.equal(entries.at(-1), "search");
  assert.equal(tray().props.recipient, true);
  await act(async () => send().props.onEntryChange(null));
  await act(async () => {
    l.pressBack();
  });
  assert.equal(tree.root.findAllByType("SendPanel" as never).length, 0);
  await act(async () => tree.unmount());
});

test("Each action returns to one scroller and the grip remembers the last action",async()=>{
 const l=loadOverview();
 let tree!:ReactTestRenderer;
 await act(async()=>{tree=create(React.createElement(l.Overview,overviewProps()))});
 const scroll=tree.root.findByType(l.AnimatedScrollView);
 const grip=()=>tree.root.findByProps({accessibilityLabel:"Expand wallet actions"});
 const tray=()=>tree.root.findByType(l.ActionTrayHost);
 await act(async()=>scroll.props.onScroll({nativeEvent:{contentOffset:{y:253}}}));
 for(const mode of ["swap","move","send","receive"]){
   await act(async()=>tree.root.findAllByType(l.ModeSwitchHost)[0].props.onSelect(mode));
   assert.equal(scroll.props.pointerEvents,"none");
   assert.equal(scroll.props.accessibilityElementsHidden,true);
   await act(async()=>tray().props.onDismiss());
   assert.equal(tree.root.findByType(l.AnimatedScrollView),scroll);
   assert.equal(scroll.props.pointerEvents,"auto");
   await act(async()=>grip().props.onPress());
   assert.equal(tree.root.findAllByType(l.ModeSwitchHost)[0].props.mode,mode);
   await act(async()=>tray().props.onDismiss());
 }
 assert.equal(l.scrollCalls.length,0);
 await act(async()=>tree.unmount());
});

test('SOL plot maps taps to the inset trace, moves the marker and hides it in a gap',()=>{
  const {Trace}=loadChart();
  const samples=[{time:1,value:10},{time:2,value:null},{time:3,value:12}];
  let coordinate:number[]=[],released=0;
  const draw=(selectedTime:number|null)=>React.createElement(Trace,{
    data:samples,selectedTime,trend:'green',collapse:{scroll:{value:0},distance:300},
    begin:(x:number,w:number)=>{coordinate=[x,w]},end:()=>released++,
  });
  let tree!:ReactTestRenderer;
  act(()=>{tree=create(draw(null))});
  const plot=()=>tree.root.findByProps({accessibilityRole:'adjustable'});
  act(()=>plot().props.onLayout({nativeEvent:{layout:{width:360}}}));
  act(()=>plot().props.onTouchStart({nativeEvent:{locationX:4}}));
  assert.deepEqual(coordinate,[0,352]);
  act(()=>tree.update(draw(1)));
  assert.equal(tree.root.findAllByType('Circle' as never).find(n=>n.props.r===4)?.props.cx,4);
  assert.equal(tree.root.findByType('Line' as never).props.strokeDasharray,'3 4');
  act(()=>tree.update(draw(2)));
  assert.equal(tree.root.findAllByType('Circle' as never).some(n=>n.props.r===4),false);
  act(()=>plot().props.onTouchEnd());
  assert.equal(released,1);
  act(()=>tree.unmount());
});

test('closed grip drag uses the mounted tray and cancellation restores the original overview',async()=>{
  const l=loadOverview();
  let tree!:ReactTestRenderer;
  const ref={current:null as null|(()=>void)};
  await act(async()=>{tree=create(React.createElement(l.Overview,overviewProps(1,{scrollToTopRef:ref})))});
  const grip=()=>tree.root.findByProps({accessibilityLabel:'Expand wallet actions'});
  await act(async()=>tree.root.findAllByType('View' as never)[0].props.onLayout({nativeEvent:{layout:{height:800}}}));
  const event=(pageY:number,timestamp:number)=>({nativeEvent:{pageY,timestamp}});
  await act(async()=>grip().props.onTouchStart(event(700,0)));
  await act(async()=>grip().props.onTouchMove(event(720,50)));
  assert.equal(tree.root.findByType(l.ActionTrayHost).props.visible, false);
  await act(async()=>grip().props.onTouchMove(event(500,100)));
  const tray=()=>tree.root.findByType(l.ActionTrayHost);
  assert.equal(tray().props.walletDock.pulledHeight,305);
  assert.equal(tray().props.visible,true);
  assert.equal(ref.current,null);
  const stale = grip().props;
  await act(async()=>grip().props.onTouchCancel());
  await act(async()=>stale.onTouchEnd(event(90,120)));
  assert.equal(tray().props.visible,false);
  await act(async()=>grip().props.onTouchStart(event(700,200)));
  await act(async()=>grip().props.onTouchMove(event(500,260)));
  await act(async()=>tree.update(React.createElement(l.Overview,overviewProps(1,{scrollToTopRef:ref,openApp:"phoenix"}))));
  await act(async()=>stale.onTouchEnd(event(90,290)));
  assert.equal(tree.root.findByType(l.AppViewHost).props.app,"phoenix");
  await act(async()=>{ l.pressBack(); });
  assert.equal(tray().props.visible,false);
  assert.equal(typeof ref.current,'function');
  await act(async()=>tree.unmount());
});

test("Wallet sends current privacy to memoized Swap from the dock, return and mint handoff", async () => {
  const l = loadOverview();
  let tree!: ReactTestRenderer;
  const render = (hidden: boolean, prefillMint?: string) =>
    React.createElement(l.Overview, overviewProps(1, { hidden, prefillMint }));
  await act(async () => { tree = create(render(true)); });
  const select = (mode: string) => tree.root.findAllByType(l.ModeSwitchHost)[0].props.onSelect(mode);
  await act(async () => { select("swap"); });
  const latest = () => l.actionRenders.at(-1)!;
  assert.equal(latest().hidden, true);
  await act(async () => tree.update(render(false)));
  assert.equal(latest().hidden, false);
  await act(async () => { select("move"); });
  await act(async () => tree.update(render(true)));
  await act(async () => { select("swap"); });
  assert.equal(latest().hidden, true);
  await act(async () => tree.update(render(true, "mint-a")));
  assert.equal((latest().swapPrefill as { mint: string }).mint, "mint-a");
  assert.equal(latest().hidden, true);
  await act(async () => tree.unmount());
});

test("By asset keeps the scroller, replaces the dock and restores the row or Holdings", async () => {
  const l = loadOverview();
  let tree!: ReactTestRenderer;
  let dismissed = 0;
  let popped = 0;
  const render = () => React.createElement(l.Overview, overviewProps(1, {chainAddress: () => 'owner'}));
  await act(async () => { tree = create(render()); });
  const scroll = tree.root.findByType(l.AnimatedScrollView);
  const props = l.holdingsRenders.at(-1)!;
  const row = {current: {} as object | null};
  const slot = (props.renderTokens as (items: never[]) => React.ReactElement<{rememberTarget:(ref:unknown)=>void}>)([]);
  slot.props.rememberTarget(row);
  const heading = (props.profile as {heading: {current: object | null}}).heading;
  heading.current = {};
  const actions = () => l.holdingsRenders.at(-1)!.assetActions as {
    move: (item: unknown) => void;
    select: (selection: object | null) => void;
    selection: { venue: string };
  };
  l.sourcePanel.tray = {
    title: "Meteora",
    chart: {
      item: { mint: "a".repeat(32), kind: "spl", symbol: "USDC", assetKey: "solana:spl:" + "a".repeat(32) },
    },
    body: React.createElement("Positions"),
    footer: null,
    dismiss: () => { dismissed++; actions().select(null); },
    back: () => { popped++; actions().select({ venue: "phoenix" }); },
  };
  await act(async () => {actions().select({ venue: 'meteora', liquidity: true });});
  const dock = () => tree.root.findByType(l.ActionTrayHost).props;
  assert.equal(dock().visible,true);
  assert.equal(scroll.props.scrollEnabled,false);
  assert.equal(scroll.props.accessibilityElementsHidden,true);
  assert.equal(tree.root.findByType(l.TokenChartNode).props.adaptive,true);
  assert.equal(dock().restoreFocusRef.current,row.current);
  row.current = null;
  assert.equal(dock().restoreFocusRef.current,heading.current);
  await act(async () => {assert.equal(l.pressBack(), true);});
  assert.equal(popped,1);
  assert.equal(actions().selection.venue, 'phoenix');
  assert.equal(dismissed,0);
  await act(async () => {dock().onDismiss();});
  assert.equal(dismissed,1);
  assert.equal(dock().visible, false);
  await act(async () => {actions().select({venue: 'spot'});});
  const item = {assetKey:"solana:spl:mint",kind:"spl",mint:"mint",decimals:6,quantityRaw:"125280000"};
  await act(async () => {actions().move(item);});
  assert.equal(dock().title,"Move");
  assert.equal(actions().selection, null);
  assert.deepEqual({...((l.moveRenders.at(-1)!.prefill as RenderProps).fromWalletToken as RenderProps)},{...item,source:"solana"});
  assert.equal(tree.root.findByType(l.AnimatedScrollView),scroll);
  assert.equal(l.scrollCalls.length,0);
  await act(async () => {assert.equal(l.pressBack(), true);});
  assert.equal(dock().visible, false);
  assert.equal(dock().restoreFocusRef.current, heading.current);
  assert.equal(l.pressBack(), false);
  await act(async () => tree.unmount());
});

test("LP management preserves the asset anchor only for its originating session", () => {
  const l = loadOverview();
  let tree!: ReactTestRenderer;
  const render = (extra: RenderProps = {}) => React.createElement(l.Overview, overviewProps(1, extra));
  const update = (changes: RenderProps = {}) => act(() => tree.update(render(changes)));
  const last = () => l.holdingsRenders.at(-1)!;
  const actions = () => last().assetActions as {
    select: (next: object | null) => void;
    openLiquidity: (push: () => void) => void;
  };
  act(() => { tree = create(render()); });
  const visit = () => {
    act(() => actions().select({venue:'meteora'}));
    act(() => {
      actions().select(null);
      actions().openLiquidity(() => {});
    });
    update({active:false});
    assert.equal(last().reset,false);
  };
  const scroll = tree.root.findByType(l.AnimatedScrollView);
  act(() => scroll.props.onScroll({nativeEvent:{contentOffset:{y:471}}}));
  visit();
  update();
  act(l.flush);
  assert.equal((l.scrollCalls.at(-1)![0] as {y:number}).y,471);
  const before = l.scrollCalls.length;
  visit();
  update({active:false,walletSessionKey:"replaced"});
  assert.equal(last().reset,true);
  update({walletSessionKey:"replaced"});
  act(l.flush);
  assert.equal(l.scrollCalls.length,before);
  act(() => tree.unmount());
});

test("Move never reuses an action preview after masking or changing deposit accounts", async () => {
  const loaded = loadOverview();
  const render = (summaryEvm: string, hidden = false) => React.createElement(
    loaded.Overview,
    overviewProps(1, { summaryEvm, hidden, chainAddress: () => "wallet" }),
  );
  let tree!: ReactTestRenderer;
  await act(async () => { tree = create(render("first")); });
  const show = () => loaded.overviewRenders.at(-1)!.onPreviewChange as (node: React.ReactNode) => void;
  const above = () => tree.root.findByType(loaded.ActionTrayHost).props.above;
  const publish = show();
  await act(async () => {
    publish("Stale · $12");
    tree.root.findAllByType(loaded.ModeSwitchHost)[0].props.onSelect("move");
  });
  assert.equal(above(), "Stale · $12");
  await act(async () => tree.update(render("first", true)));
  assert.equal(above(), null);
  await act(async () => show()("••••"));
  assert.equal(above(), "••••");
  await act(async () => tree.update(render("second")));
  assert.equal(above(), null);
  await act(async () => publish("Stale · $12"));
  assert.equal(above(), null);
  await act(async () => show()("Scoped · $10"));
  assert.equal(above(), "Scoped · $10");
  await act(async () => tree.unmount());
});

test("a protocol holding stays selected across repricing but retires on identity loss", () => {
  const l = loadOverview();
  const holding = { assetKey: "solana:spl:mint-a", kind: "spl", mint: "mint-a",
    symbol: "AAA", quantityRaw: "1234", decimals: 3, valueUsd: "1.23" };
  const render = (extra: RenderProps = {}) => React.createElement(
    l.Overview, overviewProps(1, { chainAddress: () => "wallet-a", ...extra }),
  );
  let tree!: ReactTestRenderer;
  l.holdingsState.data.items = [holding];
  act(() => { tree = create(render()); });
  const visible = () => tree.root.findByType(l.ActionTrayHost).props.visible;
  const update = (extra: RenderProps = {}) => act(() => tree.update(render(extra)));
  for (const invalidate of [
    () => update({ walletSessionKey: "other" }),
    () => update({ chainAddress: () => "wallet-b" }),
    () => update({ chainAddress: () => null }),
    () => { l.holdingsState.data.items = []; update(); },
    () => { l.holdingsState.data.items = [{ ...holding, decimals: 6 }]; update(); },
  ]) {
    act(() => { (l.holdingsRenders.at(-1)!.onToken as (item: object) => void)(holding); });
    assert.equal(visible(), true);
    l.holdingsState.data.items = [{ ...holding, valueUsd: "1.25" }];
    update();
    assert.equal(visible(), true);
    invalidate();
    assert.equal(visible(), false);
    l.holdingsState.data.items = [holding];
    update();
    assert.equal(visible(), false);
  }
  act(() => tree.unmount());
});

const solMint = "So11111111111111111111111111111111111111112";

for (const change of ["removed", "reissued with different decimals"]) {
  test("protocol detail closes when switched Wrapped SOL is " + change, () => {
    const l = loadOverview(undefined, true);
    const native = { assetKey: "solana:native", kind: "native", mint: solMint, symbol: "SOL",
      quantityRaw: "1000000000", decimals: 9 };
    const wrapped = { ...native, assetKey: "solana:spl:" + solMint, kind: "spl", quantityRaw: "2000000000" };
    const render = () => React.createElement(l.Overview, overviewProps(1, { chainAddress: () => "owner" }));
    let tree!: ReactTestRenderer;
    l.holdingsState.data.items = [native, wrapped];
    act(() => { tree = create(render()); });
    const tray = () => tree.root.findByType(l.ActionTrayHost).props.visible;
    const refresh = (items: unknown[]) => {
      l.holdingsState.data.items = items;
      act(() => tree.update(render()));
    };
    act(() => { (l.holdingsRenders.at(-1)!.onToken as (item: object) => void)(native); });
    const detail = () => tree.root.findByType("TokenDetail" as React.ElementType).props.item;
    assert.equal(detail().assetKey, native.assetKey);
    const switchToWrapped = tree.root.findByProps({ label: "Wrapped SOL" }).props.onPress;
    act(() => switchToWrapped());
    assert.equal(detail().assetKey, wrapped.assetKey);
    assert.equal(detail().decimals, 9);
    const footer = tree.root.findByType(l.ActionTrayHost).props.footer;
    assert.deepEqual([...footer.props.actions], ["receive"]);
    const move = () => footer.props.onSelect("move");
    refresh(change === "removed" ? [native] : [native, { ...wrapped, decimals: 6 }]);
    assert.equal(tray(), false);
    refresh([native, wrapped]);
    act(() => { switchToWrapped(); move(); });
    assert.equal(tray(), false);
    assert.equal(l.moveRenders.length, 0);
    act(() => tree.unmount());
  });
}

test("Solana protocol details share one dock and revalidate the entire inventory before handoff", () => {
  const l = loadOverview(undefined, true);
  l.mountHoldings();
  const summary = structuredClone(walletSummaryFixture);
  const native = { kind: "native", mint: solMint, assetKey: "solana:native:" + solMint,
    symbol: "SOL", decimals: 9, quantityRaw: "1250000000", valueUsd: "1" };
  const wrapped = { ...native, kind: "spl", assetKey: "solana:spl:" + solMint, quantityRaw: "2200000000" };
  const render = (props: RenderProps = {}) => React.createElement(l.Overview, overviewProps(1, {
    chains: ["solana"], chainAddress: () => summary.solana, walletSummary: { summary, retry() {} }, ...props,
  }));
  const setRows = (items: unknown[]) => {
    l.holdingsState.data.items = items;
    summary.apps.spot.valueUsd = items.length;
  };
  setRows([native]);
  let tree!: ReactTestRenderer;
  act(() => { tree = create(render()); });
  act(() => tree.root.findByProps({ accessibilityLabel: "Expand Solana" }).props.onPress());
  const open = () => act(() => {
    const list = tree.root.findByType(l.HeldTokensHost).props;
    list.open(list.items[0]);
  });
  const tray = () => tree.root.findByType(l.ActionTrayHost).props;
  const footer = () => tray().footer.props;
  const refresh = (items: unknown[], props?: RenderProps) => {
    setRows(items);
    act(() => tree.update(render(props)));
  };
  const scroll = tree.root.findByType(l.AnimatedScrollView);
  open();
  assert.equal(tray().walletDock.market, true);
  assert.ok(tray().above.props.native);
  assert.equal(tray().title, "SOL");
  assert.deepEqual([...footer().actions], ["swap", "move", "receive"]);
  assert.equal(footer().locked, false);
  assert.equal(tree.root.findAllByProps({ label: "Back to tokens" }).length, 0);
  const old = footer().onSelect;
  refresh([native, wrapped]);
  assert.deepEqual([...footer().actions], ["swap", "receive"]);
  act(() => { old("move"); footer().onSelect("move"); });
  assert.equal(l.moveRenders.length, 0);
  act(() => tree.root.findByProps({ label: "Wrapped SOL" }).props.onPress());
  assert.deepEqual([...footer().actions], ["receive"]);
  assert.equal(tray().title, "Wrapped SOL");
  assert.equal(tray().above.props.native, false);
  const retired = footer().onSelect;
  refresh([native, wrapped], { walletSelected: false });
  refresh([native, wrapped]);
  act(() => retired("receive"));
  assert.equal(tray().title, "Wrapped SOL");
  act(() => { assert.ok(l.pressBack()); });
  assert.equal(tree.root.findByType(l.AnimatedScrollView), scroll);
  assert.ok(tree.root.findByProps({ accessibilityLabel: "Collapse Solana" }));
  open();
  l.holdingsState.loading = true;
  refresh([native]);
  assert.equal(footer().locked, true);
  act(() => footer().onSelect("move"));
  assert.equal(l.moveRenders.length, 0);
  l.holdingsState.loading = false;
  refresh([native]);
  const launch = footer().onSelect;
  act(() => { launch("move"); launch("swap"); });
  assert.deepEqual({ ...(l.moveRenders.at(-1)!.prefill as { fromWalletToken: object }).fromWalletToken },
    { source: "solana", kind: "native", mint: solMint, assetKey: native.assetKey,
      decimals: 9, quantityRaw: "1250000000" });
  assert.equal(l.actionRenders.length, 0);
  act(() => tree.unmount());
});

test("detail prices respect mint, precision, gaps, accessibility, compact layout and late results", async () => {
  const usdc = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
  const { tokenPrice } = require("./token-price") as typeof import("./token-price");
  assert.equal(tokenPrice("Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", 1), "$1.00000");
  assert.equal(tokenPrice(solMint, 0.9999998765432101), "$1.00");
  assert.equal(tokenPrice(solMint, 0.00001599111), "$0.00001599");
  assert.equal(tokenPrice(solMint, 0.0000000002345), "<$0.00000001");
  assert.equal(tokenPrice(solMint, 2.345e-10, true), "$0.0000000002345");
  assert.equal(tokenPrice(solMint, 1.2e21, true), "$1200000000000000000000");
  const requests: ((samples: unknown) => void)[] = [];
  const { TokenChart, Periods } = loadChart(() => ({
    promise: new Promise(resolve => requests.push(resolve)), release() {},
  }));
  let tree!: ReactTestRenderer;
  let note: string | null = null;
  const read = (value: string | null) => { note = value; };
  const render = (address: string) => React.createElement(TokenChart, {
    detail: { mint: address, assetKey: "solana:spl:" + address },
    adaptive: true, address, native: false, symbol: "USDC", onOverflow: read,
  });
  const prices = [{ time: 1, value: 2 }, { time: 2, value: null }, { time: 3, value: 0.9999998765432101 }];
  await act(async () => { tree = create(render(usdc)); });
  await act(async () => { requests[0](prices); });
  const resize = (height: number, width: number) => act(() => tree.root.findByType("ScrollView" as never)
    .props.onLayout({ nativeEvent: { layout: { height, width } } }));
  const price = (full = false) => tree.root.findByProps({
    accessibilityLabel: full ? "Show compact price" : "Show full price",
  });
  const graph = () => tree.root.findByProps({ accessibilityRole: "adjustable" });
  const step = (actionName: string) => act(() => graph().props.onAccessibilityAction({ nativeEvent: { actionName } }));
  resize(350, 600);
  assert.equal(price().props.accessibilityValue.text, "$1.00000");
  act(() => price().props.onPress());
  assert.equal(price(true).props.accessibilityValue.text, "$0.9999998765432101");
  assert.equal(note, null);
  resize(100, 280);
  assert.match(String(note), /0\.9999998765432101/);
  assert.ok(tree.root.findByProps({ sources: "CoinGecko" }).props.standalone);
  step("decrement");
  assert.match(graph().props.accessibilityValue.text, /Gap$/);
  assert.equal(note, null);
  assert.equal(tree.root.findAllByProps({ accessibilityLabel: "Show compact price" }).length, 0);
  step("decrement");
  assert.match(graph().props.accessibilityValue.text, /\$2 · \+0\.00%/);
  step("activate");
  assert.equal(price(true).props.accessibilityValue.text, "$0.9999998765432101");
  act(() => graph().props.onLayout({ nativeEvent: { layout: { width: 360 } } }));
  act(() => graph().props.onResponderGrant({ nativeEvent: { locationX: 4 } }));
  assert.equal(price(true).props.accessibilityValue.text, "$2");
  act(() => graph().props.onResponderRelease());
  assert.equal(price(true).props.accessibilityValue.text, "$0.9999998765432101");
  act(() => tree.root.findByType(Periods).props.choose("1W"));
  assert.equal(note, null);
  await act(async () => { requests[1](prices); });
  assert.equal(price().props.accessibilityValue.text, "$1.00000");
  act(() => tree.root.findByType(Periods).props.choose("1D"));
  act(() => tree.update(render(solMint)));
  await act(async () => { requests[3]([]); requests[2](prices); });
  const retry = tree.root.findByProps({ label: "Price history unavailable · Retry" });
  act(() => retry.props.onPress());
  await act(async () => { requests[4](prices); });
  assert.equal(price().props.accessibilityValue.text, "$1.00");
  act(() => tree.unmount());
});

test("preview Profile Move preserves direction and Back, fresh Add funds returns only from its opening", () => {
  let returns = 0;
  let credits = 0;
  let direct = false;
  const l = loadOverview(undefined, false, undefined, true, deposit =>
    direct && deposit === "deposit" ? () => { credits++; } : undefined);
  let tree!: ReactTestRenderer;
  const render = (openApp?: string) => React.createElement(l.Overview, overviewProps(1, {
    chainAddress: (chain: string) => chain === "solana" ? "solana" : "owner",
    summaryEvm: "DEPOSIT", walletSelected: true, openApp,
    onReturnToMarket: () => { returns++; return true; },
  }));
  act(() => { tree = create(render("polymarket")); });
  act(() => tree.update(render()));
  const prefill = () => l.moveRenders.at(-1)!.prefill as { from?: string; to?: string; onCredit(run: unknown): void; onComplete(): void };
  const profile = () => l.appViewRenders.at(-1)!.onOpenMove as (move: RenderProps) => void;
  act(() => profile()({ from: "polymarket" }));
  assert.equal(prefill().from, "polymarket");
  const stale = prefill().onCredit;
  act(() => { assert.ok(l.pressBack()); });
  assert.equal(returns, 0);
  act(() => profile()({ to: "polymarket" }));
  assert.equal(prefill().to, "polymarket");
  const run = { polymarket: { owner: { wallet: "deposit" } } };
  act(() => stale(run));
  act(() => prefill().onCredit(run));
  act(() => prefill().onComplete());
  assert.equal(returns, 0);
  act(() => { assert.ok(l.pressBack()); });
  assert.equal(returns, 1);
  direct = true;
  act(() => tree.update(render("polymarket")));
  assert.equal(prefill().to, "polymarket");
  act(() => prefill().onCredit(run));
  assert.equal(credits, 1);
  assert.equal(returns, 1);
  act(() => { assert.ok(l.pressBack()); });
  act(() => prefill().onComplete());
  assert.equal(returns, 2);
  act(() => tree.unmount());
});
