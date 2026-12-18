/**
 * ConnectionSheet — the one connection surface in the product.
 *
 * The first step is an email field and Continue (Privy email OTP) and Connect external wallet underneath when the signed-out
 * entry list offers it. That wallet action calls `connectExternal` (Mobile
 * Wallet Adapter on the phone, the selected extension on web) and then signs
 * the Privy session in with that wallet via SIWS (#948) — one Privy account
 * keyed to the wallet address, never an embedded Solana wallet. From a sheet a
 * Polymarket gate opened for 'evm', the same wallet sign-in then provisions
 * that account's embedded EVM wallet silently (#1079). Login and wallet setup
 * are separate tries: a bad code stays on the code step, and a failed
 * `waitForWallet` / `create()` retries only the wallet.
 *
 * Visual language follows the connect mock (`docs/design/wallet-connect/index.html`)
 * using this app's theme tokens. Auth, clipboard, and export are the real
 * calls, not the mock's timers.
 *
 * Model: docs/modules/wallet/specs/wallet_connectivity.md ("The connection modal")
 *
 * The step screens live in ConnectionSheetSteps.tsx (#739); this file keeps the
 * Modal, the header and the step switch.
 */

import MaterialIcons from '@expo/vector-icons/MaterialIcons';
import { useCallback, useEffect, useState } from 'react';
import {
  Animated,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AccountFooter, SheetHeading, WalletCards, shortWalletAddress } from '@/features/wallet/components/ConnectionAccount';
import { KeyboardAvoidingView } from 'react-native-keyboard-controller';
import type { Chain } from '@/features/chain/chain.contract';
import { useChainActivation } from '@/features/chain/activation';
import { usePrivyEvmWallet } from '@/features/chain/usePrivyEvmWallet';
import { availableOptions, signedOutEntryOptions } from '@/features/wallet/components/connect.options';
import {
  CONNECT_COPY,
  canGoBack,
  connectedChainLabel,
  sheetChrome,
  showsLogout,
  type LinkedKind,
} from '@/features/wallet/components/connect.flow';
import { usePrivyWallet } from '@/hooks/usePrivyWallet';
import { useWallet } from '@/hooks/useWallet';
import { semantic } from '@/theme';
import { styles } from '@/features/wallet/components/ConnectionSheet.styles';
import {
  FailBlock,
  PrimaryButton,
  SecondaryButton,
  WaitBlock,
} from '@/features/wallet/components/ConnectionSheetParts';
import { useKeyboardLift } from '@/features/wallet/components/useKeyboardLift';
import { useConnectFlow } from '@/features/wallet/components/useConnectFlow';
import { useEmailOtp } from '@/features/wallet/components/useEmailOtp';
import { useWalletSetup } from '@/features/wallet/components/useWalletSetup';
import { useSheetDisconnect } from '@/features/wallet/components/useSheetDisconnect';
import { useCopyAddress } from '@/features/wallet/components/useCopyAddress';
import { usePrivyExport } from '@/features/wallet/components/usePrivyExport';
import { usePrivySiws } from '@/hooks/usePrivySiws';
import {
  AccountDetails,
  ConfirmDisconnectStep,
  EntryStep,
  ExportSteps,
  OtpStep,
} from '@/features/wallet/components/ConnectionSheetSteps';

export function ConnectionSheet({
  visible,
  chain,
  onClose,
  onConnected,
  externalOnly = false,
  preparingSolana = false,
}: {
  externalOnly?: boolean;
  preparingSolana?: boolean;
  visible: boolean;
  /** The chain the requesting application needs. Drives which choices exist. */
  chain: Chain;
  onClose: () => void;
  /** Fired after a backend resolves and the chain has been activated. */
  onConnected?: () => void;
}) {
  const android = Platform.OS === 'android';
  const insets = useSafeAreaInsets();
  const privy = usePrivyWallet();
  const evm = usePrivyEvmWallet();
  const solana = useWallet();
  const siws = usePrivySiws();
  const { activate, deactivate } = useChainActivation();

  const walletLogin = privy.authMethod === 'wallet';
  const external = solana.connected && solana.source === 'mwa'
    && (!walletLogin || !!solana.address && privy.linkedSolanaAddresses?.includes(solana.address));
  const linked: LinkedKind | null = chain === 'solana'
    ? (external && solana.address
      ? 'external'
      : !walletLogin && privy.connected && privy.address
        ? 'privy'
        : null)
    : (privy.isPrivyUser && evm.isProvisioned && evm.address ? 'privy' : null);

  const { flow, dispatch, deciding } = useConnectFlow(visible, {
    linked: externalOnly ? null : linked,
    privyAuthenticated: !externalOnly && privy.isPrivyUser,
    hasEmbeddedWallet: chain === 'solana'
      ? Boolean(privy.connected && privy.address)
      : Boolean(evm.isProvisioned && evm.address),
    walletLogin: chain === 'solana' && privy.authMethod === 'wallet',
    privyReady: privy.isReady,
  });

  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [restoring, setRestoring] = useState(false);
  useEffect(() => {
    if (!visible) setActionError(null);
  }, [visible]);
  const { keyboardLift, lifted, setLifted } = useKeyboardLift();

  const requestClose = useCallback(() => {
    // The typed email stays. Closing and reopening, or backing out of the
    // code step, should still show it.
    setLifted(false);
    keyboardLift.setValue(0);
    onClose();
  }, [keyboardLift, onClose, setLifted]);

  const { runWalletSetup, handleExternalWallet, handleRetryWallet } = useWalletSetup({
    chain,
    dispatch,
    privy,
    evm,
    siws,
    activate,
    onClose,
    onConnected,
    solana,
    busy,
    setBusy,
    setActionError,
  });

  const {
    resetEmail,
    emailInput,
    setEmailInput,
    emailError,
    setEmailError,
    emailFocused,
    setEmailFocused,
    emailField,
    sentEmail,
    otpCode,
    setOtpCode,
    otpError,
    setOtpError,
    otpSession,
    otpClock,
    handleContinue,
    handleResend,
    handleVerifyOTP,
  } = useEmailOtp({ flow, dispatch, privy, busy, setBusy, setActionError, runWalletSetup });

  // The entry step's row list. With no Privy session the wallet row offers
  // Sign-In With Solana on every sheet (#1079); signed in, the list stays
  // backend-derived and `external_mwa` cannot reach EVM.
  const options = flow.step.kind === 'entry' && !privy.isPrivyUser
    ? signedOutEntryOptions(chain)
    : availableOptions(chain);
  const reconnect = chain === 'solana' && privy.isPrivyUser && privy.authMethod === 'wallet';
  const emailAvailable = !externalOnly && !reconnect && options.includes('email');
  const externalAvailable = options.includes('external_wallet');
  const chrome = sheetChrome(flow, { email: sentEmail });

  const { handleLogout, confirmDisconnect } = useSheetDisconnect({
    flow,
    dispatch,
    privy,
    solana,
    chain,
    deactivate,
    onClose,
    busy,
    setBusy,
    setActionError,
    resetEmail,
  });
  const { copiedKey, handleCopy } = useCopyAddress();
  const { handleExportContinue } = usePrivyExport({ flow, dispatch });

  const goBack = useCallback(() => {
    setOtpError(null);
    setActionError(null);
    dispatch({ type: 'back' });
  }, [dispatch, setOtpError]);

  const step = flow.step.kind;
  const showAccount = !externalOnly && (showsLogout(flow)
    || (privy.isPrivyUser && (flow.step.kind === 'entry' || flow.step.kind === 'otp' || flow.step.kind === 'fail_login')));
  const primaryAddress = external ? solana.address : !walletLogin && privy.connected ? privy.address : null;
  const linkedAddress = privy.authMethod === 'wallet' ? privy.linkedSolanaAddresses?.[0] : null;
  const identity = privy.identityEmail ?? privy.identityName ?? (linkedAddress
    ? `${linkedAddress.slice(0, 6)}…${linkedAddress.slice(-4)}`
    : external ? CONNECT_COPY.externalWallet : 'MyBoon account');
  const offline = walletLogin && !external;
  const solanaWaiting = preparingSolana && !flow.setupFailure;
  const failed = step === 'fail_setup' && flow.setupFailure;
  const failureStatus = failed === 'timeout' ? 'Timed out' : failed === 'recovery' ? 'Restore failed' : 'Setup failed';
  const chainRows = [
    {
      key: 'solana', label: connectedChainLabel('solana'), address: primaryAddress,
      status: primaryAddress ? external ? 'External · Connected' : 'Connected'
        : offline ? linkedAddress ? shortWalletAddress(linkedAddress) : 'Disconnected'
          : solanaWaiting || (restoring && chain === 'evm') ? 'Checking…' : failed && chain === 'solana' ? failureStatus
          : privy.needsRecovery ? 'Restore needed' : 'Setup needed',
    },
    ...(external && privy.connected && privy.address && privy.address !== primaryAddress
      ? [{ key: 'embedded', label: 'Solana', address: privy.address, status: 'Embedded · Available' }]
      : []),
    ...(!walletLogin || evm.isProvisioned || evm.needsRecovery || evm.isProvisioning || chain === 'evm' ? [{
      key: 'evm', label: connectedChainLabel('evm'), address: evm.isProvisioned ? evm.address : null,
      status: evm.isProvisioned ? 'Connected' : restoring && chain === 'solana' ? 'Checking…' : failed && chain === 'evm' ? failureStatus
        : evm.isProvisioning ? 'Checking…' : evm.needsRecovery ? 'Restore needed' : 'Setup needed',
    }] : []),
  ];
  const checkingSolana = chain === 'solana' && solanaWaiting;
  const recovery = flow.setupFailure === 'recovery'
    || (chain === 'solana' ? privy.needsRecovery : evm.needsRecovery);

  const canExport = step === 'connected' && flow.linked === 'privy' && !walletLogin;
  const accountTitle = walletLogin || (!privy.identityEmail && external) ? CONNECT_COPY.externalWallet : identity;
  const status = walletLogin || (external && !privy.identityEmail)
    ? offline ? 'Disconnected' : 'Connected'
    : privy.authMethod === 'google' ? 'Signed in with Google' : 'Signed in with email';
  const approvalError = android && step === 'entry' && !showAccount && !externalOnly && flow.externalError;
  const title = deciding ? 'Connect' : showAccount ? accountTitle
    : approvalError ? approvalError === CONNECT_COPY.approvalCancelled ? 'Approval cancelled' : 'Wallet unavailable'
    : step === 'confirm_disconnect' ? 'Log out?'
    : step.startsWith('export') ? 'Export & recovery'
    : step === 'connecting_external' ? CONNECT_COPY.approveTitle
    : externalOnly && step === 'entry' ? 'Connect Solana' : chrome.title;
  const detail = deciding ? undefined : showAccount ? status
    : step === 'confirm_disconnect' ? walletLogin && primaryAddress ? 'External wallet · ' + shortWalletAddress(primaryAddress) : accountTitle
    : chrome.subtitle;
  const badge = deciding ? undefined : showAccount ? accountTitle === CONNECT_COPY.externalWallet ? 'wallet' : 'account'
    : step === 'confirm_disconnect' ? 'logout' : step === 'fail_login' ? 'error' : step === 'entry' ? 'wallet' : undefined;
  // Repair a secondary wallet in place. It must not activate the requesting
  // app's chain, fire onConnected or dismiss the healthy account.
  const otherChain = chain === 'solana' ? 'evm' : 'solana';
  const otherNetwork = connectedChainLabel(otherChain);
  const otherNeedsRecovery = otherChain === 'evm' ? evm.needsRecovery : privy.needsRecovery;
  const embeddedLogin = privy.authMethod === 'email' || privy.authMethod === 'google';
  const setupOther = android && step === 'connected' && (otherChain === 'evm'
    ? !evm.isProvisioned && !evm.isProvisioning && (embeddedLogin || evm.needsRecovery)
    : embeddedLogin && !primaryAddress && !solanaWaiting);
  const setupSecondary = async () => {
    if (busy || restoring) return;
    setRestoring(true);
    setActionError(null);
    try {
      if (otherChain === 'evm') await evm.provision();
      else await privy.waitForWallet();
    } catch {
      setActionError(`We couldn’t finish ${otherNetwork} setup. Try again.`);
    } finally {
      setRestoring(false);
    }
  };
  const network = connectedChainLabel(chain);
  const setupMessage = recovery
    ? failed ? `We couldn’t restore your ${network} wallet on this device. Try again.`
      : `Restore your existing ${network} wallet to use it on this device.`
    : failed === 'timeout' ? `${network} setup timed out. You’re still signed in.`
      : failed ? `We couldn’t finish setting up ${network}. You’re still signed in.`
      : chain === 'solana' ? 'Finish setting up Solana to swap.' : 'Finish setting up your EVM wallet.';
  const setupButton = recovery ? 'Restore wallet' : failed ? CONNECT_COPY.retryWallet : `Finish ${network} setup`;
  const cancelLogout = () => {
    setActionError(null);
    dispatch({ type: 'cancel_disconnect' });
  };
  const handleBack = () => {
    if (approvalError) dispatch({ type: 'dismiss_external_error' });
    else if (step === 'confirm_disconnect' && !busy) cancelLogout();
    else if (canGoBack(flow) && !busy) goBack();
    else requestClose();
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={android ? handleBack : requestClose} statusBarTranslucent navigationBarTranslucent>
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? undefined : 'padding'}
      >
        {android && <Pressable accessible={false} style={styles.scrim} onPress={requestClose} />}
        <Animated.View
          style={[
            styles.sheet,
            android && { paddingBottom: insets.bottom },
            Platform.OS === 'ios' && lifted && styles.sheetLifted,
            { transform: [{ translateY: Animated.multiply(keyboardLift, -1) }] },
          ]}
        >
          <View style={styles.handle} />
          <View style={styles.header}>
            {canGoBack(flow) ? (
              <Pressable
                onPress={goBack}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Back"
                style={styles.iconBtn}
              >
                <MaterialIcons name="chevron-left" size={28} color={semantic.text.dim} />
              </Pressable>
            ) : !android && <View style={styles.iconBtn} />}
            {android ? (
              <SheetHeading title={title} detail={detail} badge={badge}
                status={showAccount && !deciding ? offline ? 'offline' : 'ready' : undefined} />
            ) : (
              <View style={styles.headerText}>
                <Text style={styles.title}>
                  {deciding ? 'Connect' : showAccount ? 'My account' : externalOnly && flow.step.kind === 'entry' ? 'Connect Solana' : chrome.title}
                </Text>
                {!deciding && chrome.subtitle ? (
                  <Text style={styles.subtitle}>{chrome.subtitle}</Text>
                ) : null}
              </View>
            )}
            <Pressable
              onPress={requestClose}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel="Close"
              style={styles.iconBtn}
            >
              <MaterialIcons name="close" size={22} color={semantic.text.dim} />
            </Pressable>
          </View>

          <ScrollView
            keyboardShouldPersistTaps="handled"
            bounces={false}
            contentContainerStyle={[
              styles.body,
              flow.step.kind === 'export' && styles.exportBody,
              lifted && styles.bodyLifted,
            ]}
          >
            {deciding ? (
              <WaitBlock title="Connect" body="Checking your session." />
            ) : (
              <View style={styles.stack}>
                {showAccount && (android ? (
                  <WalletCards rows={chainRows} copiedKey={copiedKey} handleCopy={handleCopy} />
                ) : (
                  <AccountDetails
                    identity={identity}
                    external={!privy.identityEmail && (external || reconnect)}
                    chainRows={chainRows}
                    copiedKey={copiedKey}
                    handleCopy={handleCopy}
                  />
                ))}
                {flow.step.kind === 'entry' && (externalOnly || reconnect) && (
                  <Text style={styles.subtitle}>
                    {reconnect
                      ? 'Reconnect the Solana wallet you signed in with.'
                      : 'Phoenix needs an external Solana wallet to sign and send orders. Connecting makes it your active Solana account.'}
                  </Text>
                )}

                {approvalError ? (
                  <>
                    <Text style={styles.plain} accessibilityLiveRegion="polite">{approvalError}</Text>
                    <PrimaryButton label="Try again" busy={busy} onPress={() => void handleExternalWallet()} />
                    <SecondaryButton label="Back to sign-in" onPress={() => dispatch({ type: 'dismiss_external_error' })} />
                  </>
                ) : android && step === 'entry' && reconnect && !externalOnly ? (
                  <>
                    {flow.externalError && <Text style={styles.errorText} accessibilityLiveRegion="polite">{flow.externalError}</Text>}
                    <PrimaryButton label="Reconnect wallet" busy={busy} onPress={() => void handleExternalWallet()} />
                  </>
                ) : step === 'entry' && (!android || !showAccount) ? (
                  <EntryStep
                    flow={flow}
                    emailAvailable={emailAvailable}
                    externalAvailable={externalAvailable}
                    busy={busy}
                    emailField={emailField}
                    emailInput={emailInput}
                    emailError={emailError}
                    emailFocused={emailFocused}
                    otpSession={otpSession}
                    handleContinue={handleContinue}
                    handleExternalWallet={handleExternalWallet}
                    setEmailInput={setEmailInput}
                    setEmailError={setEmailError}
                    setEmailFocused={setEmailFocused}
                  />
                ) : null}

                {flow.step.kind === 'otp' ? (
                  <OtpStep
                    busy={busy}
                    otpClock={otpClock}
                    otpCode={otpCode}
                    otpError={otpError}
                    otpSession={otpSession}
                    handleResend={handleResend}
                    handleVerifyOTP={handleVerifyOTP}
                    setOtpCode={setOtpCode}
                    setOtpError={setOtpError}
                  />
                ) : null}

                {flow.step.kind === 'creating' ? (
                  <WaitBlock title={CONNECT_COPY.creatingTitle} body={android && recovery ? `Restoring your ${network} wallet…` : CONNECT_COPY.creatingBody} />
                ) : null}

                {flow.step.kind === 'connecting_external' ? (
                  <WaitBlock title={CONNECT_COPY.approveTitle} body={CONNECT_COPY.approveBody} />
                ) : null}

                {flow.step.kind === 'fail_login' ? (
                  <FailBlock title={CONNECT_COPY.signInFailedTitle} body={CONNECT_COPY.signInFailedBody}>
                    <PrimaryButton
                      label={CONNECT_COPY.trySignInAgain}
                      onPress={() => dispatch({ type: 'retry_login' })}
                    />
                  </FailBlock>
                ) : null}

                {flow.step.kind === 'fail_setup' && checkingSolana ? (
                  <WaitBlock title="Setting up Solana" body="Checking your Solana wallet." />
                ) : android && step === 'fail_setup' ? (
                  <>
                    <Text style={styles.plain} accessibilityLiveRegion="polite">{setupMessage}</Text>
                    <PrimaryButton label={setupButton} disabled={busy} onPress={() => void handleRetryWallet()} />
                  </>
                ) : flow.step.kind === 'fail_setup' ? (
                  <FailBlock
                    icon={false}
                    title={recovery ? 'Restore your wallet' : flow.setupFailure ? CONNECT_COPY.setupFailedTitle : CONNECT_COPY.finishSetupTitle}
                    body={recovery
                      ? flow.setupFailure ? CONNECT_COPY.setupRecoveryDetail : 'Restore your existing wallet to use it on this device.'
                      : flow.setupFailure === 'timeout'
                        ? CONNECT_COPY.setupTimeoutDetail
                        : flow.setupFailure ? CONNECT_COPY.setupCreateDetail
                        : chain === 'solana' ? 'Finish setting up Solana to swap.' : CONNECT_COPY.finishSetupBody}
                  >
                    <PrimaryButton
                      label={recovery ? 'Restore wallet' : chain === 'solana' && !flow.setupFailure ? 'Finish Solana setup' : CONNECT_COPY.retryWallet}
                      disabled={busy}
                      onPress={() => void handleRetryWallet()}
                    />
                  </FailBlock>
                ) : null}

                {!android && canExport && (
                  <SecondaryButton label={CONNECT_COPY.export} disabled={busy} onPress={() => dispatch({ type: 'open_export' })} />
                )}
                {android && showAccount ? (
                  <>
                    {actionError && <Text accessibilityLiveRegion="polite" style={styles.errorText}>{actionError}</Text>}
                    {setupOther && (
                      <>
                        <Text style={styles.plain}>
                          {otherNeedsRecovery
                            ? `Restore your ${otherNetwork} wallet on this device. ${network} is still available.`
                            : `Finish setting up your ${otherNetwork} wallet.`}
                        </Text>
                        <PrimaryButton
                          label={otherNeedsRecovery ? 'Restore wallet' : `Finish ${otherNetwork} setup`}
                          disabled={busy}
                          busy={restoring}
                          onPress={() => void setupSecondary()}
                        />
                      </>
                    )}
                    <AccountFooter
                      busy={busy}
                      restoring={restoring}
                      onExport={canExport && !setupOther ? () => dispatch({ type: 'open_export' }) : undefined}
                      onLogout={() => step === 'connected' ? dispatch({ type: 'request_disconnect' }) : void handleLogout()}
                    />
                  </>
                ) : showAccount && (
                  <>
                    {actionError && <Text accessibilityLiveRegion="polite" style={styles.errorText}>{actionError}</Text>}
                    <SecondaryButton
                      label={CONNECT_COPY.switchMethod}
                      disabled={busy}
                      onPress={() => void handleLogout(true)}
                    />
                    <Pressable
                      disabled={busy}
                      accessibilityRole="button"
                      style={styles.logoutBtn}
                      onPress={() => flow.step.kind === 'connected'
                        ? dispatch({ type: 'request_disconnect' })
                        : void handleLogout()}
                    >
                      <Text style={styles.logoutText}>{busy ? 'Logging out…' : CONNECT_COPY.logout}</Text>
                    </Pressable>
                  </>
                )}

                {flow.step.kind === 'export'
                  || flow.step.kind === 'export_opening'
                  || flow.step.kind === 'export_failed' ? (
                  <ExportSteps
                    dispatch={dispatch}
                    onContinue={handleExportContinue}
                    step={flow.step}
                  />
                ) : null}

                {flow.step.kind === 'confirm_disconnect' ? (
                  <ConfirmDisconnectStep
                    actionError={actionError}
                    busy={busy}
                    confirmDisconnect={confirmDisconnect}
                    onCancel={cancelLogout}
                    flow={flow}
                  />
                ) : null}
              </View>
            )}
          </ScrollView>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
