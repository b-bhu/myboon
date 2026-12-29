import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useLayoutEffect, useRef } from 'react';
import { BackHandler } from 'react-native';
import { isPolymarketPreviewEnabled } from './navigationSession';

/** Legacy detail screens are also reachable by a cold external slug link.
 * Native Modal owns onRequestClose before Android sends hardwareBackPress.
 * Clear transient UI on navigation blur, never on ordinary app backgrounding.
 */
export function useDetailBack(clearTransient?: () => void) {
  const router = useRouter();
  const clear = useRef(clearTransient);
  useLayoutEffect(() => { clear.current = clearTransient; });
  const back = useCallback(() => {
    if (isPolymarketPreviewEnabled() && !router.canGoBack()) router.replace('/markets/polymarket');
    else router.back();
  }, [router]);

  useFocusEffect(useCallback(() => {
    if (!isPolymarketPreviewEnabled()) return;
    const listener = BackHandler.addEventListener('hardwareBackPress', () => {
      back();
      return true;
    });
    return () => {
      listener.remove();
      clear.current?.();
    };
  }, [back]));
  return back;
}
