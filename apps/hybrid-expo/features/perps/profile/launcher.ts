import { useRef, useEffect } from 'react';
import { Platform, AccessibilityInfo, findNodeHandle, type View } from 'react-native';
import { useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
export function useProfileLauncher() {
  const ref = useRef<View>(null),
    opened = useRef(false),
    router = useRouter(),
    focused = useIsFocused();
  useEffect(() => {
    if (!focused || !opened.current) return;
    opened.current = false;
    const frame = requestAnimationFrame(() => {
      if (Platform.OS === 'web') return ref.current?.focus();
      const node = findNodeHandle(ref.current);
      if (node) AccessibilityInfo.setAccessibilityFocus(node);
    });
    return () => cancelAnimationFrame(frame);
  }, [focused]);
  return {
    ref,
    open: (source?: { route: string | null; id: string }) => {
      if (opened.current) return;
      opened.current = true;
      router.push({
        pathname: '/markets/phoenix/profile',
        params: source?.route ? { source: source.route, marketId: source.id } : {},
      });
    },
  };
}
