import { Buffer } from 'buffer';
import { PublicKey, VersionedTransaction } from '@solana/web3.js';
import type { Sign } from './trade/execution';

export type Registration = {
  feePayer: string;
  feeLamports: string;
  rentLamports: string;
  expiry: number;
  kind: 'standard' | 'referral';
  referralCode?: string;
  requiredSigners: string[];
  unsignedTransaction: string;
};

// Rise RegisterTrader and OnboardTraderDelegated for portfolio 0, subaccount 0.
const program = new PublicKey('EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih');
export function registrationTransaction(plan: Registration, owner: string, missing: boolean) {
  const tx = VersionedTransaction.deserialize(Buffer.from(plan.unsignedTransaction, 'base64'));
  const m = tx.message;
  const [trader] = PublicKey.findProgramAddressSync(
    [Buffer.from('trader'), new PublicKey(owner).toBuffer(), new Uint8Array(2)],
    program,
  );
  const keys = m.staticAccountKeys.map((k) => k.toBase58());
  const ixs = m.compiledInstructions;
  if (
    plan.feePayer !== owner ||
    keys[0] !== owner ||
    !['standard', 'referral'].includes(plan.kind) ||
    ![plan.feeLamports, plan.rentLamports].every((v) => typeof v === 'string' && /^\d+$/.test(v)) ||
    !Number.isSafeInteger(plan.expiry) ||
    plan.expiry <= 0 ||
    tx.signatures.length !== 2 ||
    plan.requiredSigners.length !== 2 ||
    tx.signatures.some((s, i) => s.some(Boolean) || plan.requiredSigners[i] !== keys[i]) ||
    m.version !== 0 ||
    m.addressTableLookups.length ||
    ixs.length !== (missing ? 2 : 1) ||
    ixs.some(
      (ix) =>
        keys[ix.programIdIndex] !== program.toBase58() || keys[ix.accountKeyIndexes[5]] !== trader.toBase58(),
    )
  )
    throw Error('Unexpected Phoenix registration');
  const first = ixs[0],
    last = ixs[ixs.length - 1];
  const bytes = Buffer.from(first.data);
  if (
    missing &&
    (bytes.length !== 18 ||
      bytes.toString('hex', 0, 8) !== '4bf3e0a701053320' ||
      bytes.readUInt16LE(16) !== 0 ||
      first.accountKeyIndexes[3] !== 0 ||
      first.accountKeyIndexes[4] !== 0)
  )
    throw Error('Unexpected trader');
  if (
    last.accountKeyIndexes[3] !== 1 ||
    Buffer.from(last.data).toString('hex') !== 'cfaa11153523589706000000000101010301020104010501'
  )
    throw Error('Unexpected activation');
  return tx;
}

export async function signRegistration(tx: VersionedTransaction, sign: Sign) {
  const expected = Buffer.from(tx.message.serialize());
  const signed = await sign(tx);
  if (
    !expected.equals(Buffer.from(signed.message.serialize())) ||
    signed.signatures.length !== 2 ||
    !signed.signatures[0].some(Boolean) ||
    signed.signatures[1].some(Boolean)
  )
    throw Error('Unexpected signature');
  return Buffer.from(signed.serialize()).toString('base64');
}
