/**
 * usePrivySiws — Sign-In With Solana for the external browser wallet (web).
 * new (#1073).
 *
 * The web counterpart of the phone flow (#948): after `connectExternal`
 * connects the wallet the user picked in the sheet, that SAME extension
 * wallet signs one SIWS message and Privy receives it — signed out that is a
 * login (one Privy account keyed to the address), an existing email/Google
 * session links the wallet instead (pickSiwsMode). The result is a Privy
 * session keyed to that address, the same as on the phone.
 *
 * The message is signed with the wallet-adapter `signMessage` of the
 * connected extension taken straight from WalletProvider's context — never
 * the Privy embedded Solana signer, which is the wrong key for SIWS. Nothing
 * here touches `waitForWallet()` / `create()` and embedded Solana wallets are
 * never provisioned on this path (Decision D57).
 *
 * The `@privy-io/react-auth` SIWS APIs expose `generateSiwsMessage` /
 * `loginWithSiws` / `linkWithSiws`; the adapters below reshape them into the
 * `runSiwsAuthentication` contract shared with the phone, so the
 * generate → sign → submit order and the login/link split stay in one tested
 * place. Privy injects the identity domain server-side on web; the shared
 * SIWS_DOMAIN / SIWS_URI in siwsAuthentication.ts are unchanged.
 */

import { useCallback } from 'react';
import { useLinkWithSiws, useLoginWithSiws } from '@privy-io/react-auth';
import { useWallet as useSolanaWalletAdapter } from '@solana/wallet-adapter-react';
import { usePrivyWallet } from '@/hooks/usePrivyWallet';
import {
  runSiwsAuthentication,
  type SiwsMode,
} from '@/hooks/siwsAuthentication';

export interface PrivySiwsState {
  /**
   * Run the SIWS round trip for the connected external browser wallet.
   * Resolves with the mode that ran ('login' for a fresh wallet-only account,
   * 'link' when the wallet joined an existing session).
   */
  authenticate: (input: { address: string }) => Promise<SiwsMode>;
}

export function usePrivySiws(): PrivySiwsState {
  const privy = usePrivyWallet();
  const { signMessage } = useSolanaWalletAdapter();
  const loginSiws = useLoginWithSiws();
  const linkSiws = useLinkWithSiws();

  const authenticated = privy.isPrivyUser;

  const authenticate = useCallback(
    async ({ address }: { address: string }): Promise<SiwsMode> => {
      if (!signMessage) {
        throw new Error('The connected wallet cannot sign messages.');
      }
      const result = await runSiwsAuthentication({
        address,
        authenticated,
        signMessage,
        // The react-auth hooks generate from the wallet address; the shared
        // SIWS_DOMAIN / SIWS_URI travel with the message contract itself.
        generateMessage: async ({ wallet }) => ({
          message: await loginSiws.generateSiwsMessage({ address: wallet.address }),
        }),
        login: ({ message, signature }) => loginSiws.loginWithSiws({ message, signature }),
        link: ({ message, signature }) => linkSiws.linkWithSiws({ message, signature }),
      });
      return result.mode;
    },
    [authenticated, linkSiws, loginSiws, signMessage],
  );

  return { authenticate };
}
