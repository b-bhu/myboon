import { TrayCompactSearch } from '@/components/ui/ActionTray';
import { useContext, useEffect, useLayoutEffect, useState, useRef } from 'react';
import type { RefObject } from 'react';
import { Pressable, Text, View, type TextInput } from 'react-native';
import { swapTheme as color } from '@/features/swap/swap.theme';
import { SwapComposer } from '@/features/swap/components/SwapComposer';
import {
  SOL,
  useSwapController,
  type SwapController,
  type SwapControllerOptions,
  type SwapFormMemory,
} from '@/features/swap/useSwapController';
import type { SwapToken } from '@/features/swap/swap.types';
import { isSwapPrefillPending, isSwapStablecoin, nextSwapPrefillStep } from '@/features/wallet/swap-prefill';

// Wallet and every routed Spot trade render the same controlled composer.
export { SwapComposer as WalletActionPanelView } from '@/features/swap/components/SwapComposer';

// The Wallet unmounts this panel for Move, Send and Receive. Keeping the Swap
// form here (outside the component) lets it come back with the same pay/receive
// tokens and amount.
const walletSwapForm: SwapFormMemory = { current: null };

/** A Spot token the Wallet's Swap mode opens with as the pay card (#906). */
export type SwapPrefill = { mint: string; source: 'spot' };
export type WalletChartSelection = Pick<SwapToken, 'address' | 'symbol' | 'logoURI'> & {
  native: boolean;
  preview: boolean;
  alternate?: string;
  switchAsset?: () => void;
};

export function WalletActionPanel({
  onPickerDismiss,
  onChartTokenChange,
  active,
  hidden = false,
  controllerActive = active,
  surfaceKey,
  onBusyChange,
  controllerOptions,
  swapPrefill = null,
  sliderRowRef,
  onSliderRowLayout,
  amountFieldRef,
  onAmountEntryChange,
  searching,
  onSearchChange,
}: {
  onPickerDismiss?: (dismiss: (() => void) | null) => void;
  onChartTokenChange?: (token: WalletChartSelection | null) => void;
  active: boolean;
  hidden?: boolean;
  controllerActive?: boolean;
  surfaceKey: string;
  onBusyChange: (busy: boolean) => void;
  controllerOptions?: SwapControllerOptions['controllerOptions'];
  swapPrefill?: SwapPrefill | null;
  sliderRowRef?: RefObject<View | null>;
  onSliderRowLayout?: () => void;
  amountFieldRef?: RefObject<TextInput | null>;
  searching?: boolean;
  onSearchChange?: (value: boolean) => void;
  onAmountEntryChange?: (active: boolean, dismiss?: () => void) => void;
}) {
  const compactSearch = useContext(TrayCompactSearch);
  const prefillMint = swapPrefill?.mint ?? null;
  const [consumedPrefill, setConsumedPrefill] = useState<SwapPrefill | null>(null);
  const activePrefillMint = isSwapPrefillPending(swapPrefill, consumedPrefill) ? prefillMint : null;
  const controller = useSwapController({
    mode: 'swap',
    active: controllerActive,
    requestedMint: prefillMint ?? undefined,
    controllerOptions,
    walletTray: true,
    formMemory: walletSwapForm,
  });
  const { inputToken, outputToken } = controller;
  const resolving = !!activePrefillMint && inputToken.address !== activePrefillMint;
  useEffect(() => {
    onPickerDismiss?.(!resolving && controller.phase === 'picker' ? controller.cancelPicker : null);
    return () => onPickerDismiss?.(null);
  }, [resolving, controller.phase, controller.cancelPicker, onPickerDismiss]);
  const pair = [inputToken, outputToken]
    .map((t) => t.address + ':' + !!t.verified)
    .sort()
    .join('|');
  const [choice, choose] = useState<{ pair: string; mint: string }>();
  const [preview, setPreview] = useState<SwapToken | null>(null);
  const seedPay = activePrefillMint === inputToken.address && !isSwapStablecoin(inputToken);
  const preferred = isSwapStablecoin(outputToken) || seedPay ? inputToken : outputToken;
  // Preserve an explicit choice or the current market across a pivot, never across a new pair.
  const previous = useRef({ pair, mint: preferred.address });
  const mint =
    choice?.pair === pair
      ? choice.mint
      : previous.current.pair === pair
        ? previous.current.mint
        : preferred.address;
  const chartToken = mint === inputToken.address ? inputToken : outputToken;
  const alternate = chartToken === inputToken ? outputToken : inputToken;
  const shown = controller.phase === 'picker' && preview ? preview : chartToken;
  useEffect(() => {
    previous.current = { pair, mint: chartToken.address };
    if (choice && choice.pair !== pair) choose(undefined);
    if (controller.phase !== 'picker' || !active) setPreview(null);
  }, [controller.phase, active, pair, chartToken, choice]);
  useEffect(() => {
    onChartTokenChange?.(
      active && !resolving
        ? {
            address: shown.address,
            symbol: shown.symbol,
            native: shown.address === SOL.address,
            logoURI: shown.logoURI,
            preview: !!preview && controller.phase === 'picker',
            alternate: alternate.symbol,
            switchAsset:
              controller.phase === 'picker' ? undefined : () => choose({ pair, mint: alternate.address }),
          }
        : null,
    );
  }, [active, resolving, shown, chartToken, alternate, pair, preview, controller.phase, onChartTokenChange]);
  // Either read can supply Pay. Never present the controller's temporary input picker.
  const selectedToken =
    controller.heldTokens.find((token) => token.address === activePrefillMint) ??
    controller.selectedToken;
  const step = !controllerActive
    ? null
    : nextSwapPrefillStep({
        prefillMint: activePrefillMint,
        loadedMint: selectedToken?.address ?? null,
        payMint: controller.inputToken.address,
        phase: controller.phase,
        pickerSide: controller.pickerSide,
      });
  const { openPicker, selectToken } = controller;
  useEffect(() => {
    if (step === 'open-picker') openPicker('input');
    else if (step === 'select' && selectedToken) selectToken(selectedToken);
    else if (activePrefillMint && controller.inputToken.address === activePrefillMint && swapPrefill) {
      setConsumedPrefill(swapPrefill);
    }
  }, [
    step,
    openPicker,
    selectToken,
    selectedToken,
    swapPrefill,
    activePrefillMint,
    controller.inputToken.address,
  ]);
  if (resolving) {
    return (
      <PrefillStatus
        active={active && controllerActive}
        controller={controller}
        identified={selectedToken?.address === activePrefillMint}
        onBusyChange={onBusyChange}
      />
    );
  }
  return (
    <SwapComposer
      hidden={hidden}
      active={active}
      surfaceKey={surfaceKey}
      onBusyChange={onBusyChange}
      onPreview={(token, temporary) => setPreview(temporary ? token : null)}
      chartToken={chartToken}
      controller={controller}
      walletSheet={controllerOptions?.walletSheet}
      inWallet
      payFromSpot={prefillMint !== null}
      sliderRowRef={sliderRowRef}
      onSliderRowLayout={onSliderRowLayout}
      amountFieldRef={amountFieldRef}
      searching={searching}
      compactSearch={compactSearch}
      onSearchChange={onSearchChange}
      onAmountEntryChange={onAmountEntryChange}
    />
  );
}

function PrefillStatus({
  active, controller: c, identified, onBusyChange,
}: {
  active: boolean;
  controller: SwapController;
  identified: boolean;
  onBusyChange: (busy: boolean) => void;
}) {
  const [retryingBalances, setRetryingBalances] = useState(false);
  const balanceRead = c.wallet.connected && !!c.wallet.address;
  const balanceFailed = balanceRead && !!c.balancesError;
  const searchFailed = c.requestedTokenStatus === 'failed';
  const loading = identified || retryingBalances || c.requestedTokenStatus === 'loading' ||
    (balanceRead && !c.balancesResolved && !balanceFailed);
  useEffect(() => {
    if (!c.interactionBusy) return;
    onBusyChange(true);
    return () => onBusyChange(false);
  }, [c.interactionBusy, onBusyChange]);

  let status = 'This token is unavailable for Swap.';
  let action: { label: string; run: () => void } | undefined;
  // A previous submission may need attention before the input picker can run.
  if (c.pendingError) {
    status = 'Couldn’t check previous swap';
    action = { label: 'Retry pending status check', run: c.reconcilePending };
  } else if (c.interactionBusy) {
    status = c.resultMessage ?? 'Checking your swap…';
  } else if (c.phase === 'confirmed' || c.phase === 'failed') {
    status = c.resultMessage ?? (c.phase === 'confirmed' ? 'Swap complete' : 'Swap failed');
    action = { label: 'Continue', run: c.invalidatePreparedTrade };
  } else if (loading) {
    status = 'Loading token…';
  } else if (searchFailed || balanceFailed) {
    status = 'Couldn’t load token';
    action = {
      label: 'Retry',
      run: () => {
        if (searchFailed) c.retryRequestedToken();
        if (balanceFailed) {
          setRetryingBalances(true);
          void c.retryBalances().catch(() => null).finally(() => setRetryingBalances(false));
        }
      },
    };
  }

  // Retire the handler on dismissal or replacement and lock it before the next render.
  const live = useRef<typeof action>(undefined);
  useLayoutEffect(() => {
    live.current = active ? action : undefined;
    return () => { live.current = undefined; };
  }, [active, action]);
  return (
    <View style={{ minHeight: 380, justifyContent: 'center', alignItems: 'center', backgroundColor: color.navy }}>
      <Text accessibilityLiveRegion="polite" style={{ color: color.text, textAlign: 'center' }}>
        {status}
      </Text>
      {action && (
        <Pressable
          accessibilityRole="button"
          disabled={!active}
          style={{ minHeight: 44, padding: 12, justifyContent: 'center' }}
          onPress={() => {
            if (!action || action !== live.current) return;
            live.current = undefined;
            action.run();
          }}
        >
          <Text style={{ color: color.gold, textAlign: 'center' }}>{action.label}</Text>
        </Pressable>
      )}
    </View>
  );
}
