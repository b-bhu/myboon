/**
 * usePolymarketSettings — the Polymarket profile screen's settings-sheet
 * state machine (#740, extracted verbatim from `polymarket.portfolio.tsx`).
 *
 * Owns the sheet's open / view state, the profile currency (display choice,
 * the background USD→INR rate and its 6-hour refresh), the quick-amounts
 * draft and the MyBoon sign-out flow. The screen and
 * `PolymarketSettingsSheet` both read it, so the pasted sheet JSX is one
 * copy. `dismissSettings` stays a stable `() => void` for
 * `usePolymarketAccountSetup` (it closes the sheet without clearing errors;
 * `closeSettings` is the user-facing close that does).
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import {
  formatProfileCurrency,
  POLYMARKET_PROFILE_CURRENCY_KEY,
  POLYMARKET_PROFILE_FALLBACK_USD_TO_INR,
  type PolymarketProfileCurrency,
  type PolymarketSettingsView,
} from '@/features/portfolio/polymarket/polymarket.format';
import { usePolymarketQuickAmounts } from '@/features/polymarket/usePolymarketQuickAmounts';
import type { PrivyWalletState } from '@/hooks/usePrivyWallet';

const RATE_REFRESH_MS = 6 * 60 * 60 * 1000;
const MAX_PROVIDER_AGE_MS = 24 * 60 * 60 * 1000;
const USD_INR_RATE_URL = 'https://open.er-api.com/v6/latest/USD';

type RateQuote = { rate: number; expiresAt: number };

async function fetchVerifiedUsdToInrRate(): Promise<RateQuote | null> {
  try {
    const response = await fetch(USD_INR_RATE_URL);
    if (!response.ok) return null;
    const data = await response.json();
    const rate: unknown = data?.rates?.INR;
    const updated = data?.time_last_update_unix;
    const next = data?.time_next_update_unix;
    const now = Date.now();
    // The provider updates daily. Fetching a cached response must never renew its lifetime.
    if (data?.result !== 'success' || data.base_code !== 'USD' ||
        typeof rate !== 'number' || !Number.isFinite(rate) || rate <= 0 ||
        !Number.isSafeInteger(updated) || !Number.isSafeInteger(next) ||
        updated * 1000 > now || next * 1000 <= now || now - updated * 1000 >= MAX_PROVIDER_AGE_MS) return null;
    return { rate, expiresAt: Math.min(next * 1000, updated * 1000 + MAX_PROVIDER_AGE_MS) };
  } catch {
    return null;
  }
}

interface UsePolymarketSettingsOptions {
  privyDisconnect: PrivyWalletState['disconnect'];
}

export function usePolymarketSettings({ privyDisconnect }: UsePolymarketSettingsOptions) {
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsView, setSettingsView] = useState<PolymarketSettingsView>('menu');
  const [quote, setQuote] = useState<RateQuote | null>(null);
  const verifiedRate = quote && Date.now() < quote.expiresAt ? quote.rate : null;
  const usdToInrRate = verifiedRate ?? POLYMARKET_PROFILE_FALLBACK_USD_TO_INR;
  const [currencyFormat, setCurrencyFormat] = useState<PolymarketProfileCurrency>('INR');
  const { quickAmounts, setQuickAmounts } = usePolymarketQuickAmounts();
  const [quickAmountDraft, setQuickAmountDraft] = useState(() => quickAmounts.map(String));
  const [quickAmountError, setQuickAmountError] = useState<string | null>(null);
  const [quickAmountSaving, setQuickAmountSaving] = useState(false);
  const [signOutBusy, setSignOutBusy] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  const dismissSettings = useCallback(() => setSettingsOpen(false), []);

  const openSettings = useCallback(() => {
    setSettingsView('menu');
    setSettingsOpen(true);
  }, []);

  const userSelected = useRef(false);
  useEffect(() => {
    let mounted = true;
    AsyncStorage.getItem(POLYMARKET_PROFILE_CURRENCY_KEY)
      .then((stored) => {
        if (mounted && !userSelected.current && (stored === 'USD' || stored === 'INR')) setCurrencyFormat(stored);
      })
      .catch(() => {});
    return () => { mounted = false; };
  }, []);

  const selectCurrencyFormat = useCallback((next: PolymarketProfileCurrency) => {
    userSelected.current = true;
    setCurrencyFormat(next);
    setSettingsOpen(false);
    setSettingsView('menu');
    AsyncStorage.setItem(POLYMARKET_PROFILE_CURRENCY_KEY, next).catch(() => {});
  }, []);

  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
    setSettingsView('menu');
    setQuickAmountError(null);
    setSignOutError(null);
  }, []);

  const handleSignOut = useCallback(async () => {
    if (signOutBusy) return;
    setSignOutBusy(true);
    setSignOutError(null);
    try {
      await privyDisconnect();
      closeSettings();
    } catch (error) {
      setSignOutError(error instanceof Error ? error.message : 'Could not sign out. Try again.');
    } finally {
      setSignOutBusy(false);
    }
  }, [closeSettings, privyDisconnect, signOutBusy]);

  useEffect(() => {
    if (settingsOpen && settingsView === 'amounts') {
      setQuickAmountDraft(quickAmounts.map(String));
      setQuickAmountError(null);
    }
  }, [quickAmounts, settingsOpen, settingsView]);

  const saveQuickAmounts = useCallback(async () => {
    setQuickAmountSaving(true);
    setQuickAmountError(null);
    try {
      await setQuickAmounts(quickAmountDraft.map((value) => Number.parseFloat(value)));
      setSettingsView('menu');
    } catch (error) {
      setQuickAmountError(error instanceof Error ? error.message : 'Could not save quick amounts.');
    } finally {
      setQuickAmountSaving(false);
    }
  }, [quickAmountDraft, setQuickAmounts]);

  useEffect(() => {
    let generation = 0;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    async function refreshRate() {
      const request = ++generation;
      const expiresAt = Date.now() + RATE_REFRESH_MS;
      setQuote(null);
      clearTimeout(expiry);
      const result = await fetchVerifiedUsdToInrRate();
      if (request !== generation || !result) return;
      const until = Math.min(expiresAt, result.expiresAt);
      const remaining = until - Date.now();
      if (remaining <= 0) return;
      setQuote({ rate: result.rate, expiresAt: until });
      if (until < expiresAt) expiry = setTimeout(() => void refreshRate(), remaining);
    }
    void refreshRate();
    const interval = setInterval(() => void refreshRate(), RATE_REFRESH_MS);
    return () => {
      generation += 1;
      clearInterval(interval);
      clearTimeout(expiry);
    };
  }, []);

  const profileMoney = useMemo(() => {
    function format(value: number | null | undefined, signed: boolean): string {
      if (value == null || !Number.isFinite(value)) return '--';
      const prefix = signed && value > 0 ? '+' : '';
      const native = `${prefix}${formatProfileCurrency(value, 'USD')} pUSD`;
      if (currencyFormat !== 'INR' || !quote || Date.now() >= quote.expiresAt ||
          !Number.isFinite(value * quote.rate)) return native;
      return `${native} · ${prefix}${formatProfileCurrency(value, 'INR', quote.rate)}`;
    }
    return {
      amount: (value: number | null | undefined) => format(value, false),
      signed: (value: number | null | undefined) => format(value, true),
    };
  }, [currencyFormat, quote]);

  return {
    profileMoney,
    rateVerified: verifiedRate !== null,
    open: settingsOpen,
    /** Raw setter — the identity header's gear tap opens the sheet directly. */
    setSettingsOpen,
    view: settingsView,
    /** Raw setter — the identity header and the sheet navigate between views. */
    setSettingsView,
    /** Replaced the two top-bar lambdas: reset to menu, then open. */
    openSettings,
    dismissSettings,
    closeSettings,
    currencyFormat,
    usdToInrRate,
    selectCurrencyFormat,
    quickAmounts,
    quickAmountDraft,
    setQuickAmountDraft,
    quickAmountError,
    quickAmountSaving,
    saveQuickAmounts,
    signOutBusy,
    signOutError,
    handleSignOut,
  };
}
