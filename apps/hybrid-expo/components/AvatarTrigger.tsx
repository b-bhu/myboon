/**
 * AvatarTrigger — opens the wallet sheet from any header.
 *
 * Previously opened the side drawer. The drawer is gone; the sheet is the one
 * place wallet connection state is presented, so the avatar goes there.
 */

import React from 'react';
import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { useWalletSheet } from '@/features/wallet/WalletSheetProvider';
import { useWallet } from '@/hooks/useWallet';
import { semantic, tokens } from '@/theme';

export function AvatarTrigger({ onPress, onBeforeOpen, tone }: { onPress?: () => void; onBeforeOpen?: () => void; tone?: 'wallet' }) {
  const { open, access } = useWalletSheet();
  const { shortAddress } = useWallet();
  const connected = access.kind !== 'signedOut';

  const letter = access.kind === 'restoring' ? '�' : shortAddress ? shortAddress.charAt(0).toUpperCase() : 'U';

  return (
    <Pressable
      onPress={() => {
        onBeforeOpen?.();
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
        (onPress ?? open)();
      }}
      accessibilityRole="button"
      accessibilityLabel={access.kind === 'connected' ? 'Wallet account and connection' : access.label}
      style={[styles.trigger, tone === 'wallet' && styles.walletTrigger]}
    >
      <View
        style={[
          styles.ring,
          tone === 'wallet' && connected && styles.walletRing,
          !connected && styles.ringDisconnected,
        ]}
      >
        <View style={[styles.inner, tone === 'wallet' && connected && styles.walletInner]}>
          {connected ? (
            <Text style={[styles.letter, tone === 'wallet' && styles.walletLetter]}>{letter}</Text>
          ) : (
            <MaterialIcons name="account-balance-wallet" size={12} color={semantic.text.dim} />
          )}
        </View>
      </View>
      {access.kind === 'connected' && <View style={styles.dot} />}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  trigger: {
    width: 30,
    height: 30,
    position: 'relative',
  },
  walletTrigger: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  // Wallet tone, connected (mock wallet.html .av): 30px circle filled #021B26
  // with the gold mark, in place of the gold border ring. Not connected keeps
  // the dashed state — only size and fill change there.
  walletRing: {
    borderWidth: 0,
    backgroundColor: '#021B26',
  },
  walletInner: {
    backgroundColor: 'transparent',
  },
  walletLetter: {
    color: tokens.colors.primaryDim,
  },
  ring: {
    width: 30,
    height: 30,
    borderRadius: 15,
    borderWidth: 1.5,
    borderColor: tokens.colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ringDisconnected: {
    borderColor: semantic.text.dim,
    borderStyle: 'dashed',
  },
  inner: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: semantic.background.lift,
    alignItems: 'center',
    justifyContent: 'center',
  },
  letter: {
    fontFamily: 'monospace',
    fontSize: 10,
    fontWeight: '700',
    color: tokens.colors.primary,
  },
  dot: {
    position: 'absolute',
    top: -1,
    right: -1,
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: tokens.colors.viridian,
    borderWidth: 2,
    borderColor: semantic.background.screen,
  },
});
