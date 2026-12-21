import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import {
  AccessibilityInfo,
  Animated,
  BackHandler,
  findNodeHandle,
  Keyboard,
  PanResponder,
  Pressable,
  ScrollView,
  Text,
  View,
  useWindowDimensions,
  type View as NativeView,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useReducedMotion } from "react-native-reanimated";
import { tokens } from "@/theme";

export type ActionTrayProps = {
  visible: boolean;
  title: string;
  onDismiss: () => void;
  children: ReactNode;
  /** Fixed content above the scrollable body, kept visible while it overflows. */
  above?: ReactNode;
  footer?: ReactNode;
  locked?: boolean;
  compact?: boolean;
  maxHeight?: number;
  scrollable?: boolean;
  restoreFocusRef?: React.RefObject<NativeView | null>;
  keyboardHandledByParent?: boolean;
};

/** Controlled bottom surface for interruptible content. Dragging begins on the handle. */
export function ActionTray({
  visible,
  title,
  onDismiss,
  children,
  above,
  footer,
  locked = false,
  compact = false,
  maxHeight,
  scrollable = true,
  restoreFocusRef,
  keyboardHandledByParent = false,
}: ActionTrayProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const reduced = useReducedMotion();
  const available = Math.max(220, windowHeight - insets.top - 12);
  const bound = Math.min(maxHeight ?? available, available);
  const translateY = useRef(new Animated.Value(bound)).current;
  const animatedHeight = useRef(new Animated.Value(bound)).current;
  const trayRef = useRef<NativeView>(null);
  const wasVisible = useRef(false);
  const dismissRef = useRef(onDismiss);
  const lockedRef = useRef(locked);
  dismissRef.current = onDismiss;
  lockedRef.current = locked;
  const [measuredHeight, setMeasuredHeight] = useState(0);
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    if (keyboardHandledByParent) return;
    const show = Keyboard.addListener("keyboardDidShow", (event) =>
      setKeyboardHeight(event.endCoordinates.height),
    );
    const hide = Keyboard.addListener("keyboardDidHide", () =>
      setKeyboardHeight(0),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, [keyboardHandledByParent]);

  useEffect(() => {
    const targetHeight = Math.min(measuredHeight || bound, bound);
    const duration = reduced ? 0 : 220;
    Animated.parallel([
      Animated.timing(animatedHeight, {
        toValue: visible ? targetHeight : 0,
        duration,
        useNativeDriver: false,
      }),
      Animated.timing(translateY, {
        toValue: visible ? 0 : targetHeight,
        duration,
        useNativeDriver: true,
      }),
    ]).start();
    if (visible) {
      requestAnimationFrame(() => {
        const tag = findNodeHandle(trayRef.current);
        if (tag) AccessibilityInfo.setAccessibilityFocus(tag);
      });
    } else if (wasVisible.current) {
      requestAnimationFrame(() => {
        const tag = findNodeHandle(restoreFocusRef?.current ?? null);
        if (tag) AccessibilityInfo.setAccessibilityFocus(tag);
      });
    }
    wasVisible.current = visible;
  }, [
    animatedHeight,
    bound,
    measuredHeight,
    reduced,
    restoreFocusRef,
    translateY,
    visible,
  ]);

  useEffect(() => {
    if (!visible) return;
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        if (Keyboard.isVisible()) {
          Keyboard.dismiss();
          return true;
        }
        if (!lockedRef.current) dismissRef.current();
        return true;
      },
    );
    return () => subscription.remove();
  }, [visible]);

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, gesture) =>
          !locked &&
          gesture.dy > 8 &&
          Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.2,
        onPanResponderMove: (_, gesture) => {
          if (!locked) translateY.setValue(Math.max(0, gesture.dy));
        },
        onPanResponderRelease: (_, gesture) => {
          if (!locked && gesture.dy > 90) onDismiss();
          else
            Animated.spring(translateY, {
              toValue: 0,
              useNativeDriver: true,
            }).start();
        },
        onPanResponderTerminate: () =>
          Animated.spring(translateY, {
            toValue: 0,
            useNativeDriver: true,
          }).start(),
      }),
    [locked, onDismiss, translateY],
  );

  const onContentLayout = useCallback(
    (event: { nativeEvent: { layout: { height: number } } }) => {
      const bottomInset = keyboardHandledByParent
        ? insets.bottom
        : Math.max(insets.bottom - keyboardHeight, 0);
      const next = Math.min(
        event.nativeEvent.layout.height + Math.max(bottomInset, 12),
        bound,
      );
      setMeasuredHeight((previous) =>
        Math.abs(previous - next) < 1 ? previous : next,
      );
    },
    [bound, insets.bottom, keyboardHandledByParent, keyboardHeight],
  );

  if (!visible) return null;
  return (
    <View
      pointerEvents="box-none"
      style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Close"
        disabled={locked}
        onPress={onDismiss}
        style={{ position: "absolute", inset: 0, backgroundColor: "#0008" }}
      />
      <Animated.View
        ref={trayRef}
        accessibilityViewIsModal
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: keyboardHeight,
          backgroundColor: tokens.colors.walletCore,
          borderTopLeftRadius: 24,
          borderTopRightRadius: 24,
          paddingBottom: Math.max(insets.bottom - keyboardHeight, 12),
          maxHeight: bound,
          height: animatedHeight,
          overflow: "hidden",
          transform: [{ translateY }],
        }}
      >
        <View
          onLayout={onContentLayout}
          style={{ maxHeight: bound, flexShrink: 0 }}
        >
          <View
            {...pan.panHandlers}
            style={{ paddingHorizontal: 18, paddingTop: 10, flexShrink: 0 }}
          >
            <View
              style={{
                flexDirection: "row",
                alignItems: "center",
                minHeight: 44,
              }}
            >
              <View
                style={{
                  width: 38,
                  height: 4,
                  borderRadius: 3,
                  backgroundColor: "#8AA5AE",
                  marginRight: 10,
                }}
              />
              <Text
                accessibilityRole="header"
                style={{
                  color: "#FFFFFF",
                  fontSize: 18,
                  fontWeight: "700",
                  flex: 1,
                }}
              >
                {title}
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                disabled={locked}
                onPress={onDismiss}
                style={{
                  minWidth: 44,
                  minHeight: 44,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Text style={{ color: "#FFD166", fontSize: 22 }}>×</Text>
              </Pressable>
            </View>
          </View>
          {above ? <View style={{ flexShrink: 0 }}>{above}</View> : null}
          {scrollable ? (
            <ScrollView
              keyboardShouldPersistTaps="handled"
              style={{
                maxHeight: compact ? bound * 0.55 : bound * 0.76,
                flexShrink: 1,
              }}
            >
              {children}
            </ScrollView>
          ) : (
            <View style={{ flexShrink: 1 }}>{children}</View>
          )}
          {footer && (
            <View
              style={{ paddingHorizontal: 18, paddingTop: 8, flexShrink: 0 }}
            >
              {footer}
            </View>
          )}
        </View>
      </Animated.View>
    </View>
  );
}
