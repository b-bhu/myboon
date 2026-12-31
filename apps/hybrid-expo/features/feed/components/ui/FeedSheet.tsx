import { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Modal,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { FEED_TOKENS } from '../../feed-design';

/**
 * use-reduced-motion.ts imports react-native, which plain-node harnesses
 * cannot load; Metro resolves the same require normally in app builds.
 * The declare mirrors the module-scope require Metro injects.
 */
declare const require: (moduleId: string) => unknown;

type ReducedMotionHook = () => boolean;

let resolvedHook: ReducedMotionHook | null = null;
try {
  const reducedMotionModule = require('../../use-reduced-motion') as {
    useReducedMotion?: ReducedMotionHook;
  };
  resolvedHook =
    typeof reducedMotionModule?.useReducedMotion === 'function'
      ? reducedMotionModule.useReducedMotion
      : null;
} catch {
  resolvedHook = null;
}

// Resolved to a non-null constant at module scope so the component calls this
// hook unconditionally on every render (react-hooks/rules-of-hooks).
const noReducedMotion: ReducedMotionHook = () => false;
const useMaybeReducedMotion: ReducedMotionHook = resolvedHook ?? noReducedMotion;

const CLOSE_DRAG_DISTANCE = 80;
const CLOSE_DRAG_VELOCITY = 0.8;

interface FeedSheetProps {
  visible: boolean;
  reducedMotion?: boolean;
  /** The caller supplies one retained scroll surface per page of a nested reader. */
  ownsScroll?: boolean;
  /** Fit the body up to this height, keeping the toolbar outside the scroll view. */
  detail?: { toolbar: ReactNode; maxHeight: number };
  onClose: () => void;
  children?: ReactNode;
}

const styles = StyleSheet.create({
  host: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: FEED_TOKENS.colors.backdrop,
  },
  detailBackdrop: {
    opacity: 0.72,
  },
  sheet: {
    borderColor: FEED_TOKENS.colors.border,
    overflow: 'hidden',
  },
  fixedSheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '90%',
    borderTopLeftRadius: FEED_TOKENS.radius.sheet,
    borderTopRightRadius: FEED_TOKENS.radius.sheet,
    borderWidth: 1,
    backgroundColor: FEED_TOKENS.colors.ground,
  },
  detailSheet: {
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderTopWidth: 1,
    backgroundColor: FEED_TOKENS.colors.screen,
  },
  detailScroll: {
    flexGrow: 0,
    flexShrink: 1,
  },
  grabberArea: {
    alignItems: 'center',
    paddingTop: FEED_TOKENS.space.sm,
    paddingBottom: FEED_TOKENS.space.xs,
  },
  grabber: {
    width: 36,
    height: 4,
    borderRadius: FEED_TOKENS.radius.chip,
    backgroundColor: FEED_TOKENS.colors.border,
  },
  content: {
    paddingHorizontal: FEED_TOKENS.space.lg,
    paddingBottom: FEED_TOKENS.space.xl,
  },
});

interface SheetBackdropProps {
  onPress: () => void;
  style?: StyleProp<ViewStyle>;
  /**
   * Test id for the backdrop boundary. Kept on the component instance and not
   * forwarded onto the Pressable (the prototype test harness counts fibers).
   */
  testID?: string;
}

function SheetBackdrop({ onPress, style }: SheetBackdropProps) {
  return (
    <Pressable
      accessibilityLabel="Dismiss feed sheet"
      accessibilityRole="button"
      onPress={onPress}
      style={style}
    />
  );
}

interface SheetGrabberProps {
  style?: StyleProp<ViewStyle>;
  /** Test id for the grabber boundary; not forwarded onto the inner View. */
  testID?: string;
}

function SheetGrabber({ style }: SheetGrabberProps) {
  return <View style={style} />;
}

/**
 * Bottom sheet (DESIGN.md §12): dimmed backdrop, grabber, ground fill with 12
 * top corners and a hairline border. Closes via backdrop tap, Android back,
 * or dragging the grabber area down at least 80px (or a fast 0.8 vy flick);
 * shorter drags spring back.
 */
export function FeedSheet({ visible, reducedMotion, detail, onClose, children, ownsScroll }: FeedSheetProps) {
  const systemReducedMotion = useMaybeReducedMotion();
  const reduced = reducedMotion ?? systemReducedMotion;
  // Android recreates the dialog if animationType changes while it is visible.
  const [openingReducedMotion, setOpeningReducedMotion] = useState(reduced);
  useEffect(() => {
    if (!visible) setOpeningReducedMotion(reduced);
  }, [visible, reduced]);
  const scroll = useRef<ScrollView>(null);
  const offset = useRef(0);
  // The dialog can show before revalidated charts or related links have laid out.
  const restoring = useRef(0);
  useEffect(() => {
    if (!visible) restoring.current = offset.current;
  }, [visible]);
  function restoreOffset() {
    if (visible && restoring.current > 0) scroll.current?.scrollTo({ y: restoring.current, animated: false });
  }
  const translateY = useRef(new Animated.Value(0)).current;
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: (_event, gesture) =>
        gesture.dy > 2 && gesture.dy > Math.abs(gesture.dx),
      onPanResponderMove: (_event, gesture) => {
        if (gesture.dy > 0) translateY.setValue(gesture.dy);
      },
      onPanResponderRelease: (_event, gesture) => {
        if (gesture.dy > CLOSE_DRAG_DISTANCE || gesture.vy > CLOSE_DRAG_VELOCITY) {
          // A nested reader can go back without dismissing this dialog.
          if (ownsScroll) translateY.setValue(0);
          onCloseRef.current();
          return;
        }
        Animated.spring(translateY, {
          toValue: 0,
          bounciness: 0,
          useNativeDriver: true,
        }).start();
      },
      onPanResponderTerminate: () => {
        Animated.spring(translateY, {
          toValue: 0,
          bounciness: 0,
          useNativeDriver: true,
        }).start();
      },
    }),
  ).current;

  return (
    <Modal
      visible={visible}
      onShow={restoreOffset}
      transparent
      statusBarTranslucent
      animationType={openingReducedMotion ? 'none' : 'slide'}
      onRequestClose={onClose}
    >
      <View style={styles.host}>
        <SheetBackdrop onPress={onClose} style={[styles.backdrop, detail && styles.detailBackdrop]} testID="feed-sheet-backdrop" />
        <Animated.View style={[styles.sheet, detail ? [styles.detailSheet, { maxHeight: detail.maxHeight }] : styles.fixedSheet,
          { transform: [{ translateY }] }]}>
          <View style={styles.grabberArea} {...panResponder.panHandlers}>
            <SheetGrabber style={styles.grabber} testID="feed-sheet-grabber" />
          </View>
          {detail?.toolbar}
          {ownsScroll ? children : <ScrollView ref={scroll} style={detail ? styles.detailScroll : undefined}
            onLayout={restoreOffset} onContentSizeChange={restoreOffset}
            onScrollBeginDrag={() => { restoring.current = 0; }}
            onScroll={event => {
              if (!visible) return;
              const y = event.nativeEvent.contentOffset.y;
              if (y < restoring.current - 1) return;
              restoring.current = 0;
              offset.current = Math.max(0, y);
            }} scrollEventThrottle={16}
            contentContainerStyle={detail ? undefined : styles.content} showsVerticalScrollIndicator={false}>
            {children}
          </ScrollView>}
        </Animated.View>
      </View>
    </Modal>
  );
}
