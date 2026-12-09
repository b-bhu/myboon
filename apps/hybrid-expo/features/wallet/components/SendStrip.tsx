/**
 * SendStrip — the line pair above Send's slider (issue #1121, mock wallet.html
 * `.dstrip`, frames "Send", "Send · in progress", "Send · done", "Send · failed").
 *
 * One strip for every stage: the fee and the Solana-only line when idle, the
 * rent line in place of the second line when the recipient needs a USDC
 * account, the sending and receipt lines, the checking line (#1122) and the
 * failed box. Each line is one line long and ends with an ellipsis. Pure copy
 * lives in ../send-panel.state; this file only draws it.
 */

import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View, type TextStyle } from 'react-native';
import { swapTheme as color } from '@/features/swap/swap.theme';
import {
  SEND_CHECKING_STRIP,
  rentLineText,
  shortSendAddress,
  type SendStage,
} from '@/features/wallet/send-panel.state';

export interface SendStripProps {
  stage: SendStage;
  /** The USDC amount as written in copy (see `sendAmountLabel`), or ''. */
  amountLabel: string;
  /** The recipient address as typed; shortened here. */
  address: string;
  /** The recipient's USDC account rent, or null when no account is needed. */
  rentLamports: number | null;
}

/** A strip line: dim mono text, with the amount and address in bold ink. */
function Line({ children }: { children: ReactNode }) {
  return (
    <Text style={styles.line} numberOfLines={1} ellipsizeMode="tail">
      {children}
    </Text>
  );
}

function Strong({ children }: { children: ReactNode }) {
  return <Text style={styles.strong}>{children}</Text>;
}

export function SendStrip({ stage, amountLabel, address, rentLamports }: SendStripProps) {
  const short = shortSendAddress(address);
  const amountText = `${amountLabel} USDC`;

  if (stage === 'failed') {
    return (
      <View style={styles.box} accessibilityLiveRegion="polite">
        <MaterialIcons name="error-outline" size={18} color={color.error} />
        <Text style={styles.boxText} numberOfLines={1} ellipsizeMode="tail">
          {`Send failed. Solana did not confirm it. Your ${amountText} is still in your wallet.`}
        </Text>
      </View>
    );
  }

  let first: ReactNode;
  let second: ReactNode = null;
  if (stage === 'checking') {
    first = SEND_CHECKING_STRIP;
  } else if (stage === 'pending') {
    first = (
      <>
        Sending <Strong>{amountText}</Strong> to <Strong>{short}</Strong>
      </>
    );
    second = 'Confirming on Solana · about 1 sec';
  } else if (stage === 'done') {
    first = (
      <>
        Receipt: sent <Strong>{amountText}</Strong> to <Strong>{short}</Strong>
      </>
    );
    second = rentLamports !== null ? rentLineText(rentLamports) : null;
  } else {
    first = 'Network fee ~$0.001 · arrives in ~1 sec';
    second = rentLamports !== null ? rentLineText(rentLamports) : 'Solana only · tokens you hold · no address book';
  }

  return (
    <View style={styles.strip} accessibilityLiveRegion="polite">
      <Line>{first}</Line>
      {second !== null ? <Line>{second}</Line> : null}
    </View>
  );
}

const lineStyle: TextStyle = { fontSize: 11, fontFamily: 'monospace', color: color.dim };

const styles = StyleSheet.create({
  // Mock `.dstrip`: a 52-tall column, centred, 4 gap.
  strip: { height: 52, justifyContent: 'center', gap: 4, paddingHorizontal: 4 },
  line: lineStyle,
  strong: { color: color.text, fontWeight: '600' },
  // Mock `.dstrip.err`: a bordered row, 52 tall, with the failed icon.
  box: {
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: color.border,
    backgroundColor: color.card,
  },
  boxText: { flex: 1, minWidth: 0, fontSize: 12, color: color.text },
});
