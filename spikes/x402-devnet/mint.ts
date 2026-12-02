// Creates a throwaway 6-decimals SPL token on Solana devnet and mints test units
// to the payer as the x402 asset fallback when the devnet USDC faucet is not
// reachable from the builder (see README "Funding reality"). Devnet-only.
// Usage: npx tsx mint.ts [amount-units] [--create-payto-ata]
import { readFileSync } from "node:fs";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  MINT_SIZE,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction,
  createInitializeMint2Instruction,
  createMintToInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";

const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";

const stored = JSON.parse(readFileSync(".secrets/x402-devnet-keypairs.json", "utf8")) as {
  payer: { seedBase64: string; publicKey: string };
  payTo: { seedBase64: string; publicKey: string };
};
const authority = Keypair.fromSeed(Buffer.from(stored.payer.seedBase64, "base64")); // payer doubles as mint authority
const payTo = new PublicKey(stored.payTo.publicKey);
const connection = new Connection(RPC, "confirmed");

const amountUnits = BigInt(process.argv[2] ?? "20000"); // 2.0 units at 6 decimals
const createPayToAta = process.argv.includes("--create-payto-ata");

async function main() {
  const mint = Keypair.generate();
  const lamports = await connection.getMinimumBalanceForRentExemption(MINT_SIZE);
  const payerAta = getAssociatedTokenAddressSync(mint.publicKey, authority.publicKey);
  const payToAta = getAssociatedTokenAddressSync(mint.publicKey, payTo);

  const tx = new Transaction().add(
    SystemProgram.createAccount({
      fromPubkey: authority.publicKey,
      newAccountPubkey: mint.publicKey,
      space: MINT_SIZE,
      lamports,
      programId: TOKEN_PROGRAM_ID,
    }),
    createInitializeMint2Instruction(mint.publicKey, 6, authority.publicKey, authority.publicKey),
    createAssociatedTokenAccountIdempotentInstruction(authority.publicKey, payerAta, authority.publicKey, mint.publicKey),
    createMintToInstruction(mint.publicKey, payerAta, authority.publicKey, amountUnits),
  );
  if (createPayToAta) {
    // Only for the "pre-existing destination" leg of question 5; by default leave
    // it absent so the facilitator's settle path decides.
    tx.add(
      createAssociatedTokenAccountIdempotentInstruction(authority.publicKey, payToAta, payTo, mint.publicKey),
    );
  }

  const sig = await sendAndConfirmTransaction(connection, tx, [authority, mint]);
  console.log(`[mint] token mint: ${mint.publicKey.toBase58()}`);
  console.log(`[mint] minted ${amountUnits} units (6 decimals) to payer; signature: ${sig}`);
  console.log(`[mint] payTo=${payTo.toBase58()} payTo ATA ${createPayToAta ? "pre-created" : "NOT created (default: leave it for the facilitator)"}`);
  console.log(`[mint] Run the server with: X402_ASSET=${mint.publicKey.toBase58()} X402_AMOUNT=${amountUnits} npx tsx server.ts`);
}

void main();
