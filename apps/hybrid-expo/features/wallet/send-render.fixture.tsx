import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import ts from 'typescript';
import { walletSummaryFixture, type WalletSummary } from '@myboon/shared/wallet-summary';
import * as rules from './send-panel.state';
import * as address from './send-address';
import type { SendTransferInputs } from './useSendTransfer';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const modules: Record<string, string> = {
  '@/components/ui/ActionTray': '../../components/ui/ActionTray/index.tsx',
  '@/components/ui/AmountInput': '../../components/ui/AmountInput/index.tsx',
  '@/components/ui/StretchSlider': '../../components/ui/StretchSlider/index.tsx',
  '@/components/ui/HoldToConfirm': '../../components/ui/HoldToConfirm/index.tsx',
  '@/features/wallet/components/SendStrip': './components/SendStrip.tsx',
  '@/features/wallet/components/SendSlider': './components/SendSlider.tsx',
  './WalletAmountForm': './components/WalletAmountForm.tsx',
  Send: './components/SendPanel.tsx',
};
const compiled = new Map<string, string>();

export const recipient = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';

// Only replace the host, animation driver, external reads and signing. Keep the
// real tray, amount editor, keypad, slider, disclosure and hold mounted together.
export function renderSend(width = 390, height = 844) {
  const token = {
    mint: rules.SEND_USDC_MINT,
    symbol: 'USDC',
    iconUrl: null,
    balance: 125.28,
    priceUsd: 1,
    valueUsd: 125.28,
  };
  const summary: WalletSummary = structuredClone(walletSummaryFixture);
  summary.solana = 'sender';
  summary.apps.spot = { status: 'ok', valueUsd: token.valueUsd, summary: { tokenCount: 1, tokens: [token] } };
  const sent: SendTransferInputs[] = [];
  const state = {
    token,
    summary,
    sent,
    loading: false,
    error: null as string | null,
    owner: 'sender' as string | null,
    hidden: false,
    canSign: true,
    stage: 'idle' as rules.SendStage,
    rent: null as number | null,
    input: {} as SendTransferInputs,
    resets: 0,
    checks: 0,
    checked: null as string | null,
    retries: 0,
    closes: 0,
    read: async () => '',
    busy: false,
  };
  const onBusyChange = (v: boolean) => {
    state.busy = v;
  };
  const back = new Set<() => boolean>();
  const keyboard: Record<string, () => void> = {};
  const fake = (v: unknown) => v;
  const noop = () => {};
  const removable = () => ({ remove() {} });
  const chain: object = new Proxy({}, { get: () => () => chain });
  const host = {
    View: 'View',
    Text: 'Text',
    Pressable: 'Pressable',
    TextInput: 'TextInput',
    ScrollView: 'ScrollView',
    useWindowDimensions: () => ({ width, height, fontScale: 1 }),
    StyleSheet: { create: fake },
    AppState: { addEventListener: removable },
    Keyboard: {
      addListener(key: string, listener: () => void) {
        keyboard[key] = listener;
        return removable();
      },
      isVisible: () => false,
      dismiss: noop,
    },
    BackHandler: {
      addEventListener(_: string, listener: () => boolean) {
        back.add(listener);
        return { remove: () => back.delete(listener) };
      },
    },
    PanResponder: { create: () => ({ panHandlers: {} }) },
    AccessibilityInfo: { setAccessibilityFocus: noop },
    findNodeHandle: () => null,
    Animated: {
      Value: class {
        setValue() {}
        stopAnimation() {}
      },
      timing: () => ({ start: noop, stop: noop }),
    },
  };
  const mocks: Record<string, unknown> = {
    react: React,
    'react-native': host,
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({ top: 25, bottom: 12 }) },
    'react-native-gesture-handler': { Gesture: chain, GestureDetector: 'GestureDetector' },
    'react-native-reanimated': {
      __esModule: true,
      default: { View: 'MotionView', Text: 'MotionText' },
      useSharedValue: (value: unknown) => React.useRef({ value }).current,
      SlideOutDown: chain,
      LinearTransition: chain,
      FadeInUp: chain,
      Easing: chain,
      ReduceMotion: {},
      useReducedMotion: () => false,
      useAnimatedStyle: (f: () => unknown) => f(),
      withTiming: fake,
      withRepeat: fake,
      runOnJS: fake,
    },
    '@/theme': {
      tokens: { spacing: {}, radius: {}, fontSize: {}, colors: {} },
      semantic: { text: {}, background: {} },
    },
    '../haptics': { useInteractionHaptics: () => ({ threshold: noop, reset: noop }) },
    '../RollingNumber': 'RollingNumber',
    '@/components/ui/RollingNumber': 'RollingNumber',
    '@expo/vector-icons/MaterialIcons': 'Icon',
    'expo-clipboard': { getStringAsync: () => state.read() },
    '@/features/swap/swap.theme': { swapTheme: {} },
    '@/features/swap/components/AssetSwap': { SwapTokenAvatar: 'Avatar' },
    '@/features/swap/useSwapController': { USDC: { address: rules.SEND_USDC_MINT } },
    '@/features/wallet/send-panel.state': rules,
    '@/features/wallet/send-address': address,
    '@/features/wallet/useWalletSummary': {
      useWalletSummary: () => ({ ...state, retry: () => state.retries++ }),
    },
    '@/features/wallet/useSendTransfer': {
      useSendTransfer: (input: SendTransferInputs) => {
        state.input = input;
        return {
          stage: state.stage,
          canSign: state.canSign,
          rentLamports: state.rent,
          tookSeconds: 2,
          reset: () => {
            state.resets++;
            if (state.stage === 'failed' || state.stage === 'done') state.stage = 'idle';
          },
          send: () => sent.push(input),
          check: () => {
            state.checks++;
            state.checked = input.amountAtomic;
          },
        };
      },
    },
  };
  const load = (key: string): unknown => {
    if (key in mocks) return mocks[key];
    const path = modules[key];
    if (!path) throw Error('Unexpected import ' + key);
    if (!compiled.has(path))
      compiled.set(
        path,
        ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
          compilerOptions: {
            target: ts.ScriptTarget.ES2022,
            module: ts.ModuleKind.CommonJS,
            jsx: ts.JsxEmit.React,
            esModuleInterop: true,
          },
        }).outputText,
      );
    const exports = {};
    runInNewContext(
      compiled.get(path)!,
      {
        exports,
        React,
        require: load,
        setTimeout,
        clearTimeout,
        requestAnimationFrame: (f: () => void) => f(),
      },
      { filename: path },
    );
    return (mocks[key] = exports);
  };
  type Components = Record<string, React.ComponentType<Record<string, unknown>>>;
  const { ActionTray } = load('@/components/ui/ActionTray') as Components;
  const { SendPanel } = load('Send') as Components;
  function Harness() {
    const [entry, setEntry] = React.useState<string | null>(null);
    const amountRef = React.useRef<{ blur: () => void } | null>(null);
    return (
      <ActionTray
        visible
        title="Send"
        walletDock={{ expanded: false, setExpanded: noop, amountForm: true }}
        entering={entry === 'amount'}
        keyboardHandledByParent
        dismissEntry={() => amountRef.current?.blur()}
        onDismiss={() => state.closes++}
      >
        <SendPanel
          solanaAddress={state.owner}
          evmAddress={null}
          hidden={state.hidden}
          onEntryChange={setEntry}
          amountFieldRef={amountRef}
          onBusyChange={onBusyChange}
        />
      </ActionTray>
    );
  }
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<Harness />, {
      createNodeMock: (node) => {
        const p = node.props as Record<string, () => void>;
        return node.type === 'TextInput' ? { focus: () => p.onFocus?.(), blur: () => p.onBlur?.() } : null;
      },
    });
  });
  const find = (accessibilityLabel: string) => tree.root.findByProps({ accessibilityLabel });
  const press = (label: string) =>
    act(() => {
      find(label).props.onPress();
    });
  const enter = (amount: string) =>
    act(() => {
      tree.root.findAllByType('TextInput' as never)[0].props.onChangeText(amount);
    });
  const to = (address: string) =>
    act(() => {
      find('Recipient Solana address').props.onChangeText(address);
    });
  return {
    tree,
    state,
    find,
    press,
    enter,
    to,
    back: () =>
      act(() => {
        Array.from(back).at(-1)?.();
      }),
    hideKeyboard: () =>
      act(() => {
        keyboard.keyboardDidHide?.();
      }),
    refresh: () =>
      act(() => {
        tree.update(<Harness />);
      }),
    close: () => act(() => tree.unmount()),
    text: () =>
      tree.root
        .findAllByType('Text' as never)
        .map((n) => n.props.children)
        .join(' '),
  };
}
