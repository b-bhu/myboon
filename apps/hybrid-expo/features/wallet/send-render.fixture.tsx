import { walletFormFixture } from './wallet-form.fixture';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { walletSummaryFixture, type WalletSummary } from '@myboon/shared/wallet-summary';
import * as rules from './send-panel.state';
import * as address from './send-address';
import type { SendTransferInputs } from './useSendTransfer';

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

export const recipient = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';

// Only replace the host, animation driver, external reads and signing. Keep the
// real tray, amount editor, keypad, slider, disclosure and hold mounted together.
export function renderSend(width = 390, height = 844) {
  const token = {
    mint: rules.SEND_USDC_MINT,
    symbol: 'USDC',
    iconUrl: null,
    balance: 125.28,
    priceUsd: 1,
    valueUsd: 125.28,
  };
  const summary: WalletSummary = structuredClone(walletSummaryFixture);
  summary.solana = 'sender';
  summary.apps.spot = { status: 'ok', valueUsd: token.valueUsd, summary: { tokenCount: 1, tokens: [token] } };
  const sent: SendTransferInputs[] = [];
  const state = {
    token,
    summary,
    sent,
    loading: false,
    error: null as string | null,
    owner: 'sender' as string | null,
    hidden: false,
    canSign: true,
    stage: 'idle' as rules.SendStage,
    rent: null as number | null,
    input: {} as SendTransferInputs,
    resets: 0,
    checks: 0,
    checked: null as string | null,
    retries: 0,
    closes: 0,
    read: async () => '',
    busy: false,
  };
  const onBusyChange = (v: boolean) => {
    state.busy = v;
  };
  const { load, mocks, back, keyboard, ime, noop } = walletFormFixture(width, height);
  Object.assign(mocks, {
    'expo-clipboard': { getStringAsync: () => state.read() },
    '@/features/swap/useSwapController': { USDC: { address: rules.SEND_USDC_MINT } },
    '@/features/wallet/send-panel.state': rules,
    '@/features/wallet/send-address': address,
    '@/features/wallet/useWalletSummary': {
      useWalletSummary: () => ({ ...state, retry: () => state.retries++ }),
    },
    '@/features/wallet/useSendTransfer': {
      useSendTransfer: (input: SendTransferInputs) => {
        state.input = input;
        return {
          stage: state.stage,
          canSign: state.canSign,
          rentLamports: state.rent,
          tookSeconds: 2,
          reset: () => {
            state.resets++;
            if (state.stage === 'failed' || state.stage === 'done') state.stage = 'idle';
          },
          send: () => sent.push(input),
          check: () => {
            state.checks++;
            state.checked = input.amountAtomic;
          },
        };
      },
    },
  });
  type Components = Record<string, React.ComponentType<Record<string, unknown>>>;
  const { ActionTray } = load('@/components/ui/ActionTray') as Components;
  const { SendPanel } = load('Send') as Components;
  function Harness() {
    const [entry, setEntry] = React.useState<string | null>(null);
    const amountRef = React.useRef<{ blur: () => void } | null>(null);
    return (
      <ActionTray
        visible
        title="Send"
        walletDock={{ expanded: false, setExpanded: noop, amountForm: true }}
        entering={entry === 'amount'}
        keyboardHandledByParent
        dismissEntry={() => amountRef.current?.blur()}
        onDismiss={() => state.closes++}
      >
        <SendPanel
          solanaAddress={state.owner}
          evmAddress={null}
          hidden={state.hidden}
          onEntryChange={setEntry}
          amountFieldRef={amountRef}
          onBusyChange={onBusyChange}
        />
      </ActionTray>
    );
  }
  let tree!: ReactTestRenderer;
  act(() => {
    tree = create(<Harness />, {
      createNodeMock: (node) => {
        const p = node.props as Record<string, () => void>;
        return node.type === 'TextInput' ? { focus: () => p.onFocus?.(), blur: () => p.onBlur?.() } : null;
      },
    });
  });
  const find = (accessibilityLabel: string) => tree.root.findByProps({ accessibilityLabel });
  const press = (label: string) =>
    act(() => {
      find(label).props.onPress();
    });
  const enter = (amount: string) =>
    act(() => {
      tree.root.findAllByType('TextInput' as never)[0].props.onChangeText(amount);
    });
  const to = (address: string) =>
    act(() => {
      find('Recipient Solana address').props.onChangeText(address);
    });
  return {
    tree,
    ime,
    state,
    find,
    press,
    enter,
    to,
    back: () =>
      act(() => {
        Array.from(back).at(-1)?.();
      }),
    hideKeyboard: () =>
      act(() => {
        keyboard.keyboardDidHide?.();
      }),
    refresh: () =>
      act(() => {
        tree.update(<Harness />);
      }),
    close: () => act(() => tree.unmount()),
    text: () =>
      tree.root
        .findAllByType('Text' as never)
        .map((n) => n.props.children)
        .join(' '),
  };
}
