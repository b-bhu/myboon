import { randomUUID } from 'expo-crypto';
import { useEffect, useRef } from 'react';
import { useIsFocused } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import { useWallet } from '@/hooks/useWallet';
import { clearPositionEditor, requestPositionEditor } from './phoenix-tpsl';
import type { WalletPerpPositionDetail } from '@myboon/shared/wallet-summary';

// Both Wallet entry points use the Profile editor. Wallet refreshes when the
// user returns, including when they closed or cancelled from Profile instead.
export function PhoenixTpslSheet({
  position,
  onClose,
  onUpdated,
}: {
  position: WalletPerpPositionDetail | null;
  onClose: () => void;
  onUpdated: () => void;
}) {
  const router = useRouter();
  const focused = useIsFocused();
  const { address } = useWallet();
  const opened = useRef<string | null>(null);
  const left = useRef(false);
  useEffect(() => {
    if (!focused) {
      left.current = true;
      return;
    }
    if (opened.current && left.current) {
      clearPositionEditor(opened.current);
      opened.current = null;
      left.current = false;
      onClose();
      onUpdated();
      return;
    }
    if (!position || opened.current) return;
    left.current = false;
    const edit = address ? requestPositionEditor(address, position, randomUUID()) : '';
    opened.current = edit || 'profile';
    router.push({ pathname: '/markets/phoenix/profile', params: { edit } });
  }, [focused, position, address, router, onClose, onUpdated]);
  return null;
}
