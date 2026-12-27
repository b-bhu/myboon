import { createContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
  type KeyboardEvent,
  type View as NativeView,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Motion, {
  SlideOutDown,
  Easing,
  LinearTransition,
  ReduceMotion,
  useReducedMotion,
} from "react-native-reanimated";
import { tokens } from "@/theme";

// Inline pickers share their containing tray's Back owner.
export const TrayBackHandledByParent = createContext(false);

// Inline Wallet content uses the same measured search height as its tray.
export const TrayCompactSearch = createContext(false);

// Android converts the IME origin and height to dp separately, with float rounding.
const keyboardEdgeTolerance = 0.001;

function useDockKeyboard(
  enabled: boolean,
  selectionId: number | undefined,
  width: number,
  height: number,
  inset: number,
  legacySwap: boolean,
) {
  const host = useRef<NativeView>(null);
  const [frame, setFrame] = useState<KeyboardEvent["endCoordinates"]>();
  const [bottom, setBottom] = useState<number>();
  const measure = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    // Changing editors with the keyboard open need not emit another didShow.
    setFrame(enabled && Keyboard.isVisible() ? Keyboard.metrics() : undefined);
    if (!enabled) return;
    let current = true;
    const show = Keyboard.addListener("keyboardDidShow", (event) => {
      if (current) setFrame(event.endCoordinates);
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => {
      if (current) setFrame(undefined);
    });
    return () => {
      current = false;
      show.remove();
      hide.remove();
    };
  }, [enabled, selectionId]);

  useLayoutEffect(() => {
    setBottom(undefined);
    if (!enabled) return;
    // A resize may finish measuring before an earlier layout callback returns.
    let revision = 0;
    measure.current = () => {
      const request = ++revision;
      host.current?.measureInWindow((_x, y, _w, h) => {
        if (request === revision && h > 0) setBottom(y + h);
      });
    };
    measure.current();
    return () => {
      revision++;
      measure.current = null;
    };
  }, [height, width, enabled, selectionId]);

  // A floating keyboard or a thin IME strip leaves the bottom safe area exposed.
  const docked = enabled && frame && Number.isFinite(frame.screenY) && (legacySwap || (
    Number.isFinite(frame.height) && Number.isFinite(frame.width) &&
    frame.height > inset && frame.width >= width - 1 &&
    frame.screenY + frame.height >= height - inset - keyboardEdgeTolerance
  ));
  const top = docked ? frame.screenY : null;
  return {
    host,
    measure,
    top,
    lift: top === null ? 0 : Math.max(0, (bottom ?? height) - top),
    compact: enabled && Math.min(height, top ?? height) < 485,
  };
}

export type ActionTrayProps = {
  foreground?: boolean;
  backHandledByParent?: boolean;
  selectionId?: number;
  walletDock?: {
    amountForm?: boolean;
    /** Reserve the compact public price strip above scrollable token details. */
    market?: boolean;
    onBack?: () => void;
    pulledHeight?: number;
    measuredFit?: React.MutableRefObject<number>;
    expanded: boolean;
    setExpanded: (value: boolean) => void;
  };
  swap?: boolean;
  entering?: boolean;
  searching?: boolean;
  recipient?: boolean;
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
  recipient,
  dismissEntry,
  title,
  onDismiss,
  children: content,
  above,
  footer,
  locked = false,
  compact = false,
  maxHeight,
  scrollable = true,
  restoreFocusRef,
  keyboardHandledByParent = false,
  foreground = true,
  backHandledByParent = false,
  selectionId,
}: ActionTrayProps) {
  const insets = useSafeAreaInsets();
  const { height: windowHeight, width } = useWindowDimensions();
  const reduced = useReducedMotion();
  // Mount both siblings at the same boundary before the first layout transition.
  const isDock = !!walletDock;
  const [opened, setOpened] = useState(false);
  useEffect(() => {
    if ((!swap && !isDock) || !visible) {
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
  }, [swap, visible, isDock]);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [hostWidth, setHostWidth] = useState<number>();
  const keyboard = useDockKeyboard(
    visible && foreground && !!(searching || recipient),
    selectionId, width, windowHeight, insets.bottom, !!swap && !walletDock,
  );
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
    if (!visible || backHandledByParent) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (Keyboard.isVisible()) {
        Keyboard.dismiss();
        return true;
      }
      if (entering && dismissEntry) {
        dismissEntry();
        return true;
      }
      if (!lockedRef.current) (dock.current?.onBack ?? dismissRef.current)();
      return true;
    });
    return () => subscription.remove();
  }, [visible, entering, dismissEntry, backHandledByParent]);

  const [dragHeight, setDragHeight] = useState<number | null>(null);
  const area = useRef(windowHeight);
  const panel = useRef(0);
  const fitted = useRef(0);
  const origin = useRef(0);
  const dragSelection = useRef<number | null>(null);
  const pulling = walletDock?.pulledHeight;
  const directHeight = pulling ?? dragHeight;
  const dock = useRef(walletDock);
  dock.current = walletDock;
  useEffect(() => {
    setDragHeight(null);
    dragSelection.current = null;
  }, [visible, title, locked, selectionId]);
  const pan = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => false,
        onMoveShouldSetPanResponder: (_, gesture) =>
          !lockedRef.current &&
          (dock.current ? Math.abs(gesture.dy) > 5 : gesture.dy > 8) &&
          Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.2,
        onPanResponderGrant: () => {
          origin.current = panel.current;
          dragSelection.current = selectionId ?? null;
        },
        onPanResponderMove: (_, gesture) => {
          if (selectionId !== undefined && dragSelection.current !== selectionId) return;
          if (dock.current) {
            if (!lockedRef.current)
              setDragHeight(Math.min(area.current, Math.max(104, origin.current - gesture.dy)));
            return;
          }
          if (!locked && !swap) translateY.setValue(Math.max(0, gesture.dy));
        },
        onPanResponderRelease: (_, gesture) => {
          if (selectionId !== undefined && dragSelection.current !== selectionId) return;
          dragSelection.current = null;
          if (dock.current) {
            setDragHeight(null);
            if (lockedRef.current) return;
            const target = origin.current - gesture.dy - 120 * Math.max(-1, Math.min(1, gesture.vy || 0));
            const fit = Math.min(
              dock.current.measuredFit?.current || fitted.current || area.current * 0.65,
              area.current,
            );
            if (target < (104 + fit) / 2) dismissRef.current();
            else dock.current.setExpanded(target > (area.current + fit) / 2);
            return;
          }
          if (!lockedRef.current && gesture.dy > 90) dismissRef.current();
          else
            Animated.spring(translateY, {
              toValue: 0,
              useNativeDriver: false,
            }).start();
        },
        onPanResponderTerminate: () => {
          dragSelection.current = null;
          if (dock.current) {
            setDragHeight(null);
            return;
          }
          Animated.spring(translateY, {
            toValue: 0,
            useNativeDriver: false,
          }).start();
        },
      }),
    [locked, translateY, swap, selectionId],
  );

  if (!visible) return null;
  const children = backHandledByParent
    ? <TrayBackHandledByParent.Provider value>{content}</TrayBackHandledByParent.Provider>
    : content;
  if (swap || walletDock) {
    const Host = walletDock ? Motion.View : View;
    const exit =
      walletDock && !reduced
        ? SlideOutDown.duration(380).easing(Easing.bezier(0.22, 0.86, 0.22, 1))
        : undefined;
    const transition = LinearTransition.duration(searching ? 260 : 380)
      .easing(Easing.bezier(0.22, 0.86, 0.22, 1))
      .reduceMotion(ReduceMotion.System);
    const gutter = (hostWidth ?? width) <= 355 ? 11 : 17;
    const compactSearch = !!searching && keyboard.compact;
    const grip = <View style={{ width: 48, height: 5, borderRadius: 3, backgroundColor: "#6B95A1" }} />;
    return (
      <Host
        {...(exit ? { exiting: exit } : {})}
        ref={keyboard.host}
        accessibilityViewIsModal={foreground}
        accessibilityElementsHidden={!foreground || !!pulling}
        importantForAccessibility={foreground && !pulling ? "auto" : "no-hide-descendants"}
        pointerEvents={!foreground || pulling ? "none" : "auto"}
        onLayout={(event) => {
          area.current = event.nativeEvent.layout.height;
          setHostWidth(event.nativeEvent.layout.width);
          keyboard.measure.current?.();
        }}
        style={{
          position: "absolute",
          inset: 0,
          backgroundColor: swap || walletDock ? "#031F2C" : "#0006",
          paddingTop: entering ? insets.top : 0,
          paddingBottom: keyboard.lift,
        }}
      >
        <Motion.View
          layout={directHeight == null ? transition : undefined}
          style={{ flex: 1, overflow: "hidden", minHeight: walletDock?.market ? "23%" : undefined }}
        >
          {above}
        </Motion.View>
        <Motion.View
          layout={directHeight == null ? transition : undefined}
          ref={trayRef}
          onLayout={(e) => {
            panel.current = e.nativeEvent.layout.height;
            if (
              walletDock &&
              !walletDock.expanded &&
              directHeight == null &&
              opened &&
              !entering &&
              !searching && !recipient
            ) {
              fitted.current = panel.current;
              if (walletDock.measuredFit) walletDock.measuredFit.current = panel.current;
            }
          }}
          pointerEvents={opened || reduced ? "auto" : "none"}
          accessibilityElementsHidden={!opened && !reduced}
          style={{
            ...(walletDock
              ? {
                  height: directHeight ?? (walletDock.expanded ? ("100%" as const) : undefined),
                  overflow: "hidden" as const,
                }
              : {}),
            ...(!opened && !reduced && !pulling
              ? { height: walletDock ? 105 : 0, overflow: "hidden" as const }
              : {}),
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
            paddingHorizontal: walletDock && !walletDock.amountForm ? 16 : gutter,
            paddingBottom: entering
              ? Math.max(14, insets.bottom)
              : (searching || recipient) && keyboard.top === null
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
                minHeight: compactSearch ? 38 : 42,
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
              }}
            >
              <Text accessibilityRole="header" style={{ color: "#F5FAFC", fontSize: 18, fontWeight: "600", maxWidth: walletDock?.onBack ? "38%" : undefined }}>
                {title}
              </Text>
              <View
                accessible={!!walletDock}
                accessibilityRole="button"
                accessibilityLabel="Collapse wallet actions"
                accessibilityActions={[{ name: "activate" }]}
                onAccessibilityAction={() => {
                  if (!locked) onDismiss();
                }}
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
                {walletDock ? (
                  <Pressable
                    disabled={locked}
                    onPress={onDismiss}
                    style={{ width: 72, height: 42, alignItems: "center", justifyContent: "center" }}
                  >
                    {grip}
                  </Pressable>
                ) : (
                  grip
                )}
              </View>
              <Pressable
                accessibilityRole="button"
                disabled={locked}
                onPress={onDismiss}
                style={{
                  minWidth: 52,
                  minHeight: compactSearch ? 38 : 42,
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
          {/* Keep the same parent across focus and picker transitions. Reparenting remounts
              the Swap controller, closing its keyboard and discarding the draft. */}
          {walletDock ? (
            <ScrollView
              keyboardShouldPersistTaps="handled"
              onContentSizeChange={(_, height) => {
                if (walletDock.measuredFit && !entering && !searching && !recipient)
                  walletDock.measuredFit.current = Math.min(
                    area.current,
                    height + 42 + (footer ? 74 : 0) + 3,
                  );
              }}
              scrollEnabled={!searching}
              style={{ flexShrink: 1, flexGrow: walletDock.expanded ? 1 : 0 }}
            >
              <TrayCompactSearch.Provider value={compactSearch}>{children}</TrayCompactSearch.Provider>
            </ScrollView>
          ) : (
            children
          )}
          {footer && <View style={{ paddingTop: walletDock ? 0 : 8 }}>{footer}</View>}
        </Motion.View>
      </Host>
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
