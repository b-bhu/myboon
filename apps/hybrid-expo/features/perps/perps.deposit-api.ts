import type { PublicKey, TransactionInstruction } from '@solana/web3.js';

// Keep old callers safe, including a mounted deposit sheet from a stale link.
export function buildDepositInstruction(_owner: PublicKey, _amount: number): TransactionInstruction {
  throw new Error('Pacifica is exit only. Open Wallet to manage funds.');
}
