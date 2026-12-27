import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { runInNewContext } from 'node:vm';
import React from 'react';
import ts from 'typescript';

const modules: Record<string, string> = {
  '@/components/ui/ActionTray': '../../components/ui/ActionTray/index.tsx',
  '@/components/ui/AmountInput': '../../components/ui/AmountInput/index.tsx',
  '@/components/ui/StretchSlider': '../../components/ui/StretchSlider/index.tsx',
  '@/components/ui/HoldToConfirm': '../../components/ui/HoldToConfirm/index.tsx',
  '@/features/wallet/components/SendStrip': './components/SendStrip.tsx',
  '@/features/wallet/components/SendSlider': './components/SendSlider.tsx',
  '@/features/wallet/WalletSecondarySheet': './WalletSecondarySheet.tsx',
  './WalletAmountForm': './components/WalletAmountForm.tsx',
  './WalletTokenPicker': './components/WalletTokenPicker.tsx',
  './MoveFields': './components/MoveFields.tsx',
  './MoveRunStatus': './components/MoveRunStatus.tsx',
  './useMoveSizing': './components/useMoveSizing.ts',
  Send: './components/SendPanel.tsx',
  Swap: '../swap/components/AssetSwap.tsx',
  WalletActionPanel: './WalletActionPanel.tsx',
};
const compiled = new Map<string, string>();

export function walletFormFixture(width: number, height: number) {
  const back = new Set<() => boolean>();
  const keyboard: Record<string, () => void> = {};
  // An Android IME may remain on screen after a native blur. Keep the actual
  // hide event separate from requesting dismissal to exercise that transition.
  const observers = new Set<() => void>();
  const ime = {
    visible: false,
    dismissals: [] as boolean[],
    show(visible: boolean) {
      ime.visible = visible;
      observers.forEach((notify) => notify());
      if (!visible) keyboard.keyboardDidHide?.();
    },
  };
  const fake = (v: unknown) => v;
  const noop = () => {};
  const removable = () => ({ remove() {} });
  const chain: object = new Proxy({}, { get: () => () => chain });
  const window = { width, height, fontScale: 1, scale: 3 };
  const insets = { top: 25, bottom: 12 };
  const appListeners = new Set<(state: string) => void>();
  const appState = {
    currentState: 'active',
    addEventListener(_event: string, listener: (state: string) => void) {
      appListeners.add(listener);
      return { remove: () => appListeners.delete(listener) };
    },
    change(state: string) {
      appState.currentState = state;
      appListeners.forEach((listener) => listener(state));
    },
  };
  const host = {
    Platform: { OS: 'android' },
    Modal: 'Modal',
    View: 'View',
    ActivityIndicator: 'ActivityIndicator',
    Text: 'Text',
    Pressable: 'Pressable',
    TextInput: 'TextInput',
    ScrollView: 'ScrollView',
    useWindowDimensions: () => window,
    StyleSheet: { create: fake },
    AppState: appState,
    Keyboard: {
      addListener(key: string, listener: () => void) {
        keyboard[key] = listener;
        return removable();
      },
      isVisible: () => ime.visible,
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
    'expo-image': { Image: 'Image' },
    'react-native-keyboard-controller': {
      KeyboardController: {
        isVisible: () => ime.visible,
        dismiss: async (options?: { keepFocus?: boolean }) => {
          ime.dismissals.push(options?.keepFocus === true);
        },
      },
      useKeyboardState: (select: (state: { isVisible: boolean }) => boolean) =>
        React.useSyncExternalStore(
          (notify) => {
            observers.add(notify);
            return () => {
              observers.delete(notify);
            };
          },
          () => select({ isVisible: ime.visible }),
        ),
    },
    'react-native-safe-area-context': { useSafeAreaInsets: () => insets },
    'react-native-gesture-handler': { Gesture: chain, GestureDetector: 'GestureDetector' },
    'react-native-reanimated': {
      __esModule: true,
      default: { View: 'MotionView', Text: 'MotionText' },
      useSharedValue: (value: unknown) => React.useRef({ value }).current,
      SlideOutDown: chain,
      LinearTransition: chain,
      FadeIn: chain,
      FadeInUp: chain,
      Easing: chain,
      ReduceMotion: {},
      useReducedMotion: () => false,
      useAnimatedStyle: (f: () => unknown) => f(),
      withTiming: fake,
      withRepeat: fake,
      runOnJS: fake,
    },
    '@/features/swap/swap.format': {},
    '@/features/swap/swap.picker': {},
    '@/theme': {
      tokens: { spacing: {}, radius: {}, fontSize: {}, colors: {} },
      semantic: { text: {}, background: {} },
    },
    '../haptics': { useInteractionHaptics: () => ({ threshold: noop, reset: noop }) },
    '../RollingNumber': 'RollingNumber',
    '@/components/ui/RollingNumber': 'RollingNumber',
    '@expo/vector-icons/MaterialIcons': 'Icon',
    '@/features/swap/swap.theme': { swapTheme: {} },
    '@/features/swap/components/AssetSwap': { SwapTokenAvatar: 'Avatar' },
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
        setInterval,
        clearInterval,
        clearTimeout,
        requestAnimationFrame: (f: () => void) => f(),
      },
      { filename: path },
    );
    return (mocks[key] = exports);
  };

  return { host, back, keyboard, ime, mocks, load, noop, window, insets };
}
