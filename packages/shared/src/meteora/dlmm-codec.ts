// Server decoder only. Keep the installed SDK and its Anchor version together.
import { createProgram, IDL } from '@meteora-ag/dlmm'
import { Connection } from '@solana/web3.js'
import bs58 from 'bs58'
import { METEORA_DLMM_PROGRAM_IDS } from './config.js'

export { IDL, bs58 }
export const programId = METEORA_DLMM_PROGRAM_IDS['mainnet-beta']
// Anchor requires a provider to construct the IDL coder. No requests use this connection.
export const coder: ReturnType<typeof createProgram>['coder'] =
  createProgram(new Connection('https://unused.invalid')).coder
