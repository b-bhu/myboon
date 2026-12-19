import { useIsFocused } from '@react-navigation/native';
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/** Keep pending recovery active on the visible pool, and quote only an open form. */
export function useMeteoraSheet() {
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => setForeground(state === 'active'));
    return () => sub.remove();
  }, []);
  const visible = focused && foreground;
  return { visible, editing: visible && open, setOpen };
}
