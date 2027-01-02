import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  BackHandler,
  findNodeHandle,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { swapTheme as color } from '@/features/swap/swap.theme';

// An Android Modal takes focus from the activity. Keep Wallet Swap details in
// the Home window so an external blur can still cancel an unsigned proposal.
type PresentDialog = (node: ReactNode) => void;
const DialogHost = createContext<PresentDialog | null>(null);

export function WalletDialogHost({ children }: { children: ReactNode }) {
  const [dialog, present] = useState<ReactNode>(null);
  if (Platform.OS !== 'android') return <>{children}</>;
  return (
    <DialogHost.Provider value={present}>
      <View
        style={{ flex: 1 }}
        pointerEvents={dialog ? 'none' : 'auto'}
        importantForAccessibility={dialog ? 'no-hide-descendants' : 'auto'}
      >
        {children}
      </View>
      {dialog}
    </DialogHost.Provider>
  );
}

function InWindowDialog({ present, children, close }: {
  present: PresentDialog;
  children: ReactNode;
  close: () => void;
}) {
  useLayoutEffect(() => {
    present(<View style={StyleSheet.absoluteFill} accessibilityViewIsModal>{children}</View>);
    return () => present(null);
  }, [children, present]);
  useLayoutEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      close();
      return true;
    });
    return () => back.remove();
  }, [close]);
  return null;
}

export function WalletSecondarySheet({
  visible,
  title,
  onClose,
  children,
  headingAside,
  footer,
  busy = false,
  presentation = 'sheet',
  inWindow = false,
}: {
  visible: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  headingAside?: ReactNode;
  footer?: ReactNode;
  busy?: boolean;
  presentation?: 'sheet' | 'dialog';
  inWindow?: boolean;
}) {
  const insets = useSafeAreaInsets();
  const [reducedMotion, setReducedMotion] = useState(true);
  const headingRef = useRef<Text>(null);
  const dialog = presentation === 'dialog';
  const present = useContext(DialogHost);
  const inline = dialog && inWindow && present;
  useEffect(() => {
    let mounted = true;
    void AccessibilityInfo.isReduceMotionEnabled().then((value) => {
      if (mounted) setReducedMotion(value);
    });
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      setReducedMotion,
    );
    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);
  const close = () => {
    if (!busy) onClose();
  };
  const focusHeading = () => {
    if (!dialog || Platform.OS === 'web') return;
    const heading = findNodeHandle(headingRef.current);
    if (heading !== null) AccessibilityInfo.setAccessibilityFocus(heading);
  };
  const content = (
      <KeyboardAvoidingView
        style={[styles.overlay, dialog && styles.dialogOverlay]}
        behavior="padding"
      >
        <Pressable
          style={styles.backdrop}
          onPress={close}
          accessibilityRole={dialog ? undefined : 'button'}
          accessibilityLabel={dialog ? undefined : `Close ${title}`}
          accessibilityState={{ disabled: busy }}
          disabled={busy}
          accessible={!dialog}
          importantForAccessibility={dialog ? 'no' : 'auto'}
        />
        <View
          style={[
            styles.sheet,
            { paddingBottom: Math.max(insets.bottom, 14), marginTop: insets.top + 12 },
            dialog && styles.dialog,
          ]}
          accessibilityViewIsModal
        >
          <View style={styles.heading}>
            <Text ref={headingRef} onLayout={inline ? focusHeading : undefined} accessibilityRole="header"
              style={[styles.title, headingAside != null && styles.inlineTitle]}>
              {title}
            </Text>
            {headingAside != null && <View style={styles.aside}>{headingAside}</View>}
            <Pressable
              onPress={close}
              accessibilityRole="button"
              accessibilityLabel={`Close ${title}`}
              disabled={busy}
              accessibilityState={{ disabled: busy }}
              style={styles.close}
            >
              <MaterialIcons name="close" size={24} color={color.text} />
            </Pressable>
          </View>
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            contentContainerStyle={styles.body}
          >
            {children}
          </ScrollView>
          {footer}
        </View>
      </KeyboardAvoidingView>
  );
  if (inline) {
    return visible ? <InWindowDialog present={inline} close={close}>{content}</InWindowDialog> : null;
  }
  return (
    <Modal
      visible={visible}
      transparent
      animationType={reducedMotion ? 'none' : dialog ? 'fade' : 'slide'}
      onRequestClose={close}
      statusBarTranslucent
      navigationBarTranslucent
      onShow={focusHeading}
    >
      {content}
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  dialogOverlay: { justifyContent: 'center', paddingHorizontal: 20 },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: 'rgba(3,31,44,0.75)' },
  sheet: {
    maxHeight: '90%',
    backgroundColor: color.navy,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderCurve: 'continuous',
    borderWidth: 1,
    borderColor: color.border,
  },
  dialog: { maxHeight: '85%', borderRadius: 22, marginTop: 0 },
  heading: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 18,
    paddingRight: 8,
    paddingVertical: 8,
    gap: 8,
  },
  title: { flex: 1, color: color.text, fontSize: 21, fontWeight: '700' },
  inlineTitle: { flex: 0, flexShrink: 1 },
  aside: { flexGrow: 1, flexShrink: 1 },
  close: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 18, paddingBottom: 14, gap: 12 },
});
