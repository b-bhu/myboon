import { validateSvmAddress } from '@x402/svm'

/** The X402_* settings (#988, #990) as ApiConfig carries them. bootstrap/config.ts reads the env. */
export interface X402ConfigInput {
  x402Enabled?: boolean
  x402Network?: string
  x402PayTo?: string
  x402FacilitatorUrl?: string
  x402PriceUsd?: string
  x402BazaarEnabled?: boolean
}

export interface X402Settings {
  network: `${string}:${string}`
  payTo: string
  facilitatorUrl: string
  priceUsd: string
  /** X402_BAZAAR_ENABLED (#990): declare the Bazaar discovery extension on each paid route. Default off. */
  bazaarEnabled: boolean
}

export const X402_DEFAULT_NETWORK = 'solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1'
export const X402_DEFAULT_FACILITATOR_URL = 'https://x402.org/facilitator'
export const X402_DEFAULT_PRICE_USD = '0.01'

const SOLANA_NETWORK_RE = /^solana:[1-9A-HJ-NP-Za-km-z]{32}$/
/** A USD price: digits with up to six decimals. Shared with pricing.ts (#990). */
export const PRICE_USD_RE = /^\d+(\.\d{1,6})?$/

/**
 * `disabled` when X402_ENABLED is not on; `invalid` when it is on but a setting is wrong
 * (the caller logs one warning and does not mount the prefix); otherwise the settings with
 * defaults applied.
 */
export function parseX402Config(input: X402ConfigInput): { disabled: true } | { invalid: string } | X402Settings {
  if (input.x402Enabled !== true) return { disabled: true }
  const network = input.x402Network || X402_DEFAULT_NETWORK
  const payTo = input.x402PayTo ?? ''
  const priceUsd = input.x402PriceUsd || X402_DEFAULT_PRICE_USD
  if (!SOLANA_NETWORK_RE.test(network)) return { invalid: 'X402_NETWORK is not a Solana network id (solana:<32 base58 chars>)' }
  if (!payTo || !validateSvmAddress(payTo)) return { invalid: 'X402_PAY_TO is missing or not a valid base58 Solana address' }
  if (!PRICE_USD_RE.test(priceUsd) || Number(priceUsd) <= 0) return { invalid: 'X402_PRICE_USD is not a positive USD amount with up to 6 decimals' }
  return {
    network: network as `${string}:${string}`,
    payTo,
    facilitatorUrl: input.x402FacilitatorUrl || X402_DEFAULT_FACILITATOR_URL,
    priceUsd,
    bazaarEnabled: input.x402BazaarEnabled === true,
  }
}
