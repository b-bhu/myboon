import React from 'react';
import { PrivyProvider as BasePrivyProvider } from '@privy-io/react-auth';

/**
 * Web counterpart of providers/PrivyProvider.tsx. Same app ID as native, so one
 * login is one Privy user on both platforms and the same embedded wallets show.
 *
 * The app ID has no fallback, for the same reason as native: a misconfigured
 * build must fail at startup instead of quietly pointing at another app.
 *
 * Native also passes a client ID. That one is a *mobile* client (it is tied to
 * the Expo app identifier), so it is not sent to the web SDK; the web origin is
 * allowed on the Privy app itself instead (see README, "Web Privy setup").
 */
function requiredEnv(name: string, value: string | undefined): string {
  const trimmed = value?.trim();
  if (!trimmed) {
    throw new Error(
      `Privy is not configured — missing ${name}. Both EXPO_PUBLIC_PRIVY_APP_ID and `
      + 'EXPO_PUBLIC_PRIVY_CLIENT_ID are required for mobile (see .env.example); '
      + 'copy them from the Privy dashboard.',
    );
  }
  return trimmed;
}

const PRIVY_APP_ID = requiredEnv('EXPO_PUBLIC_PRIVY_APP_ID', process.env.EXPO_PUBLIC_PRIVY_APP_ID);

export function PrivyProvider({ children }: { children: React.ReactNode }) {
  return (
    <BasePrivyProvider
      appId={PRIVY_APP_ID}
      config={{
        embeddedWallets: {
          // Both chains are 'off' deliberately, exactly as on native
          // (providers/PrivyProvider.tsx). Wallets are created on activation
          // via the create-wallet hooks, never at login — see
          // docs/modules/wallet/specs/wallet_connectivity.md ("Dormancy").
          solana: {
            createOnLogin: 'off',
          },
          ethereum: {
            createOnLogin: 'off',
          },
          // Native signs headlessly; keep the web build from popping Privy's
          // own confirmation modals so the existing screens behave the same.
          showWalletUIs: false,
        },
      }}
    >
      {children}
    </BasePrivyProvider>
  );
}
