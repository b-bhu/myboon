import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import Motion, {
  Easing,
  LinearTransition,
  ReduceMotion,
  SlideOutDown,
  useReducedMotion,
} from "react-native-reanimated";
import { tokens } from "@/theme";

export type ActionTrayProps = {
  walletDock?: { height: number; dragging: boolean; grip: ReactNode };
  swap?: boolean;
  entering?: boolean;
  searching?: boolean;
  dismissEntry?: () => void;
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
  walletDock,
  swap,
  entering,
  searching,
  dismissEntry,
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
  const docked = !!walletDock || !!swap;
  const insets = useSafeAreaInsets();
  const { height: windowHeight, width } = useWindowDimensions();
  const reduced = useReducedMotion();
  // Mount both siblings at the same boundary before the first layout transition.
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if (!docked || !visible) {
      setOpened(false);
      return;
    }
    let current = true;
    requestAnimationFrame(() => {
      if (current) setOpened(true);
    });
    return () => {
      current = false;
    };
  }, [docked, visible]);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [hostWidth, setHostWidth] = useState<number>();
  const [keyboardTop, setTop] = useState<number | null>(null);
  const [hostBottom, setBottom] = useState(windowHeight);
  const host = useRef<NativeView>(null);
  useEffect(() => {
    if (!swap) return;
    const show = Keyboard.addListener("keyboardDidShow", (e) => setTop(e.endCoordinates.screenY));
    const hide = Keyboard.addListener("keyboardDidHide", () => setTop(null));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [swap]);
  const available = Math.max(0, windowHeight - insets.top - keyboardHeight - 12);
  const bound = Math.min(maxHeight ?? available, available);
  const translateY = useRef(new Animated.Value(bound)).current;
  const trayRef = useRef<NativeView>(null);
  const wasVisible = useRef(false);
  const dismissRef = useRef(onDismiss);
  const lockedRef = useRef(locked);
  dismissRef.current = onDismiss;
  lockedRef.current = locked;

  useEffect(() => {
    if (keyboardHandledByParent) return;
    const show = Keyboard.addListener("keyboardDidShow", (event) =>
      setKeyboardHeight(event.endCoordinates.height),
    );
    const hide = Keyboard.addListener("keyboardDidHide", () => setKeyboardHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [keyboardHandledByParent]);

  useEffect(() => {
    if (!visible) {
      if (wasVisible.current) {
        requestAnimationFrame(() => {
          const tag = findNodeHandle(restoreFocusRef?.current ?? null);
          if (tag) AccessibilityInfo.setAccessibilityFocus(tag);
        });
      }
      wasVisible.current = false;
      return;
    }
    const animation = Animated.timing(translateY, {
      toValue: 0,
      duration: reduced ? 0 : 220,
      useNativeDriver: false,
    });
    animation.start();
    if (visible) {
      requestAnimationFrame(() => {
        const tag = findNodeHandle(trayRef.current);
        if (tag) AccessibilityInfo.setAccessibilityFocus(tag);
      });
    }
    wasVisible.current = visible;
    return () => {
      animation.stop();
      translateY.stopAnimation();
    };
  }, [bound, reduced, restoreFocusRef, translateY, visible]);

  useEffect(() => {
    if (!visible) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (Keyboard.isVisible()) {
        Keyboard.dismiss();
        return true;
      }
      if (swap && entering) {
        dismissEntry?.();
        return true;
      }
      if (!lockedRef.current) dismissRef.current();
      return true;
    });
    return () => subscription.remove();
  }, [visible, swap, entering, dismissEntry]);

  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, gesture) =>
          !locked && gesture.dy > 8 && Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.2,
        onPanResponderMove: (_, gesture) => {
          if (!locked && !swap) translateY.setValue(Math.max(0, gesture.dy));
        },
        onPanResponderRelease: (_, gesture) => {
          if (!locked && gesture.dy > 90) onDismiss();
          else
            Animated.spring(translateY, {
              toValue: 0,
              useNativeDriver: false,
            }).start();
        },
        onPanResponderTerminate: () =>
          Animated.spring(translateY, {
            toValue: 0,
            useNativeDriver: false,
          }).start(),
      }),
    [locked, onDismiss, translateY, swap],
  );

  if (!visible) return null;
  if (docked) {
    const transition = walletDock?.dragging
      ? undefined
      : LinearTransition.duration(searching ? 260 : 380)
          .easing(Easing.bezier(0.22, 0.86, 0.22, 1))
          .reduceMotion(ReduceMotion.System);
    const gutter = (hostWidth ?? width) <= 355 ? 11 : 17;
    const lift = searching && keyboardTop !== null ? Math.max(0, hostBottom - keyboardTop) : 0;
    const grip = <View style={{ width: 48, height: 5, borderRadius: 3, backgroundColor: "#6B95A1" }} />;
    return (
      <View
        ref={host}
        accessibilityViewIsModal
        onLayout={(event) => {
          setHostWidth(event.nativeEvent.layout.width);
          host.current?.measureInWindow((_x, y, _w, h) => setBottom(y + h));
        }}
        style={{
          position: "absolute",
          inset: 0,
          backgroundColor: swap ? "#031F2C" : "transparent",
          paddingTop: entering ? insets.top : 0,
          paddingBottom: lift,
        }}
      >
        <Motion.View layout={transition} style={{ flex: 1, overflow: "hidden" }}>
          {above}
        </Motion.View>
        <Motion.View
          ref={trayRef}
          exiting={
            walletDock && !reduced
              ? SlideOutDown.duration(380).easing(Easing.bezier(0.22, 0.86, 0.22, 1))
              : undefined
          }
          layout={transition}
          pointerEvents={opened || reduced ? "auto" : "none"}
          accessibilityElementsHidden={!opened && !reduced}
          style={{
            ...(walletDock && !entering && !searching
              ? { height: walletDock.height || undefined, overflow: "hidden" as const }
              : {}),
            ...(!opened && !reduced ? { height: walletDock ? 105 : 0, overflow: "hidden" as const } : {}),
            flexShrink: 1,
            shadowColor: "#000",
            shadowOpacity: 0.22,
            shadowRadius: 14,
            shadowOffset: { width: 0, height: -5 },
            borderTopLeftRadius: walletDock ? 24 : 25,
            borderTopRightRadius: walletDock ? 24 : 25,
            backgroundColor: "#063343",
            borderTopWidth: 1,
            borderColor: "#185A70",
            paddingHorizontal: gutter,
            paddingBottom: entering
              ? Math.max(14, insets.bottom)
              : searching && keyboardTop === null
                ? Math.max(2, insets.bottom)
                : 2,
          }}
        >
          {entering ? (
            <Pressable
              accessibilityLabel="Dismiss keypad"
              accessibilityRole="button"
              onPress={dismissEntry}
              style={{
                minHeight: windowHeight <= 610 ? 22 : 30,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {grip}
              <View
                style={{
                  position: "absolute",
                  right: 16,
                  width: 10,
                  height: 10,
                  borderRightWidth: 2,
                  borderBottomWidth: 2,
                  borderColor: "#FFD166",
                  transform: [{ rotate: "45deg" }],
                }}
              />
            </Pressable>
          ) : (
            <View
              style={{
                minHeight: searching && keyboardTop !== null && keyboardTop < 485 ? 38 : 42,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <Text accessibilityRole="header" style={{ color: "#F5FAFC", fontSize: 18, fontWeight: "600" }}>
                {title}
              </Text>
              {walletDock?.grip ?? (
                <View
                  {...pan.panHandlers}
                  style={{
                    position: "absolute",
                    left: "50%",
                    marginLeft: -36,
                    width: 72,
                    height: 42,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  {grip}
                </View>
              )}
              <Pressable
                accessibilityRole="button"
                disabled={locked}
                onPress={onDismiss}
                style={{
                  minWidth: 52,
                  minHeight: searching && keyboardTop !== null && keyboardTop < 485 ? 38 : 42,
                  alignItems: "flex-end",
                  justifyContent: "center",
                }}
              >
                <Text style={{ color: "#FFD166", fontSize: gutter === 11 ? 12 : 13, fontWeight: "600" }}>
                  Close
                </Text>
              </Pressable>
            </View>
          )}
          {walletDock && !swap ? (
            <ScrollView
              keyboardShouldPersistTaps="handled"
              style={{ flex: 1 }}
              contentContainerStyle={{ flexGrow: 1 }}
            >
              {children}
            </ScrollView>
          ) : (
            children
          )}
          {footer && <View style={{ paddingTop: walletDock ? 0 : 8 }}>{footer}</View>}
        </Motion.View>
      </View>
    );
  }
  return (
    <View pointerEvents="box-none" style={{ position: "absolute", left: 0, right: 0, top: 0, bottom: 0 }}>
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
          maxHeight: "100%",
          overflow: "hidden",
          transform: [{ translateY }],
        }}
      >
        <View style={{ maxHeight: bound, flexShrink: 0 }}>
          <View {...pan.panHandlers} style={{ paddingHorizontal: 18, paddingTop: 10, flexShrink: 0 }}>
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
          {footer && <View style={{ paddingHorizontal: 18, paddingTop: 8, flexShrink: 0 }}>{footer}</View>}
        </View>
      </Animated.View>
    </View>
  );
}
