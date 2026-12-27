import type { MeteoraPendingStorage } from './meteora.pending';

/**
 * Web execution controller.
 *
 * The engine in `meteora.execution.native.ts` is plain Solana/web3.js logic
 * with no React Native dependency except its `AsyncStorage`-backed pending
 * storage, which is already an injectable `pendingStorage` option. Re-export
 * that same engine here and swap in a browser-storage backend so web (via a
 * connected browser wallet, e.g. Phantom) can build, simulate, sign, submit,
 * and recover Meteora transactions exactly like native does. This exists for
 * local testing — myBoon does not ship Meteora execution as a web product
 * feature (see meteora.form-execution.web.ts).
 */
export * from './meteora.pending';
export {
  confirmationPollDelay, createMeteoraExecutionController, getMeteoraWalletReadiness,
  type MeteoraExecutionConnection, type MeteoraExecutionDependencies,
  type NativeMeteoraExecutionRequest, type NativeMeteoraExecutionController,
} from './meteora.execution.native';

export function createWebMeteoraPendingStorage(): MeteoraPendingStorage {
  return {
    async getItem(key) {
      return window.localStorage.getItem(key);
    },
    async setItem(key, value) {
      // The controller requires this save before opening the wallet. It
      // handles later, already-submitted writes as best effort itself.
      window.localStorage.setItem(key, value);
    },
    async removeItem(key) {
      window.localStorage.removeItem(key);
    },
  };
}

export { createWebMeteoraPendingStorage as createMeteoraPendingStorage };
