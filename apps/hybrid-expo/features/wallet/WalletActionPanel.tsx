import { TrayCompactSearch } from '@/components/ui/ActionTray';
import { useContext, useEffect, useState, useRef } from 'react';
import type { RefObject } from 'react';
import { Text, View, type TextInput } from 'react-native';
import { swapTheme as color } from '@/features/swap/swap.theme';
import { SwapComposer } from '@/features/swap/components/SwapComposer';
import {
  SOL,
  USDC,
  useSwapController,
  type SwapControllerOptions,
  type SwapFormMemory,
} from '@/features/swap/useSwapController';
import type { SwapToken } from '@/features/swap/swap.types';
import { isSwapPrefillPending, nextSwapPrefillStep } from '@/features/wallet/swap-prefill';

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
  useEffect(() => {
    onPickerDismiss?.(controller.phase === 'picker' ? controller.cancelPicker : null);
    return () => onPickerDismiss?.(null);
  }, [controller.phase, controller.cancelPicker, onPickerDismiss]);
  const stableOutput =
    outputToken.address === USDC.address ||
    (outputToken.verified === true && ['USDT', 'USDC', 'PYUSD'].includes(outputToken.symbol));
  const pair = [inputToken, outputToken]
    .map((t) => t.address + ':' + !!t.verified)
    .sort()
    .join('|');
  const [choice, choose] = useState<{ pair: string; mint: string }>();
  const [preview, setPreview] = useState<SwapToken | null>(null);
  const preferred = stableOutput ? inputToken : outputToken;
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
      active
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
  }, [active, shown, chartToken, alternate, pair, preview, controller.phase, onChartTokenChange]);
  // The hook loads the token for requestedMint; move it into the pay side once.
  const selectedToken =
    prefillMint === SOL.address
      ? SOL
      : prefillMint === USDC.address
        ? USDC
        : (controller.heldTokens.find((token) => token.address === prefillMint) ?? controller.selectedToken);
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
    else if (step === 'select' && selectedToken) {
      selectToken(selectedToken);
      if (swapPrefill) setConsumedPrefill(swapPrefill);
    } else if (activePrefillMint && controller.inputToken.address === activePrefillMint && swapPrefill) {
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
  if (activePrefillMint && inputToken.address !== activePrefillMint && !controller.interactionBusy) {
    return (
      <View
        style={{
          minHeight: 380,
          justifyContent: 'center',
          alignItems: 'center',
          backgroundColor: color.navy,
        }}
      >
        <Text accessibilityLiveRegion="polite" style={{ color: color.text }}>
          {selectedToken || (!controller.balancesResolved && !controller.balancesError)
            ? 'Loading token…'
            : 'This token is unavailable for Swap.'}
        </Text>
      </View>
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
