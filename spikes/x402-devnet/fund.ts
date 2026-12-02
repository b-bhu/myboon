// Generates the devnet-only test keypairs and funds them with devnet SOL.
// Secrets live in .secrets/ (git-ignored), are never printed, never committed.
// Devnet USDC for the payer must come from Circle's manual faucet (faucet.circle.com);
// if that blocks you, mint your own devnet SPL token instead — see README.
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { createKeyPairSignerFromPrivateKeyBytes } from "@solana/kit";

const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const SECRETS_DIR = ".secrets";
const KEYPARIS_FILE = `${SECRETS_DIR}/x402-devnet-keypairs.json`;

async function rpc(method: string, params: unknown): Promise<any> {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const json = (await res.json()) as { result?: unknown; error?: { message: string } };
  if (json.error) throw new Error(`${method}: ${json.error.message}`);
  return json.result;
}

async function solBalance(pubkey: string): Promise<bigint> {
  return BigInt((await rpc("getBalance", [pubkey])).value);
}

async function airdropSol(pubkey: string, lamports: number, attempts: number): Promise<boolean> {
  for (let i = 0; i < attempts; i++) {
    const res = await fetch("https://faucet.solana.com/api/request-airdrop", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wallet: pubkey, amount: lamports / 1e9 }),
    });
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok || json.error) {
      console.log(`[fund] faucet attempt ${i + 1} failed (${res.status}) ${json.error ?? ""}`);
      await new Promise(r => setTimeout(r, 5000));
      continue;
    }
    await new Promise(r => setTimeout(r, 8000)); // let devnet land it
    const bal = Number(await solBalance(pubkey)) / 1e9;
    if (bal > 0) {
      console.log(`[fund] ${pubkey}: SOL=${bal}`);
      return true;
    }
  }
  return false;
}

mkdirSync(SECRETS_DIR, { recursive: true });
let file = KEYPARIS_FILE;
if (!existsSync(KEYPARIS_FILE)) {
  const payerSeedBytes = randomBytes(32);
  const payToSeedBytes = randomBytes(32);
  const payer = await createKeyPairSignerFromPrivateKeyBytes(payerSeedBytes);
  const payTo = await createKeyPairSignerFromPrivateKeyBytes(payToSeedBytes);
  const payload = {
    note: "devnet-only throwaway keys, never commit, never print",
    createdAt: new Date().toISOString(),
    payer: { seedBase64: Buffer.from(payerSeedBytes).toString("base64"), publicKey: payer.address },
    payTo: { seedBase64: Buffer.from(payToSeedBytes).toString("base64"), publicKey: payTo.address },
  };
  writeFileSync(KEYPARIS_FILE, JSON.stringify(payload, null, 2), { mode: 0o600 });
  console.log(`[fund] generated payer=${payload.payer.publicKey} payTo=${payload.payTo.publicKey}`);
  console.log(`[fund] saved to ${KEYPARIS_FILE} (mode 600, git-ignored)`);
} else {
  const loaded = JSON.parse(readFileSync(KEYPARIS_FILE, "utf8")) as { payer: { publicKey: string }; payTo: { publicKey: string } };
  console.log(`[fund] keypairs exist: payer=${loaded.payer.publicKey} payTo=${loaded.payTo.publicKey}`);
}

const kp = JSON.parse(readFileSync(KEYPARIS_FILE, "utf8")) as { payer: { publicKey: string }; payTo: { publicKey: string } };
console.log(`[fund] NOTE (Dec 2026): automated devnet funding is blocked — faucet.solana.com requires a GitHub login + Turnstile captcha in a browser, the devnet RPC faucet is closed, Circle's USDC faucet needs a manual login. Fund the payer manually (0.5 SOL via the browser faucet + 0.01 USDC via Circle), or mint our own token with mint.ts`);
console.log(`[fund] payer=${kp.payer.publicKey} payTo=${kp.payTo.publicKey}`);

const payerFunded = await airdropSol(kp.payer.publicKey, 1_000_000_000, 3);
const payToFunded = await airdropSol(kp.payTo.publicKey, 500_000_000, 2);
console.log(`[fund] payer SOL funded=${payerFunded} payTo SOL funded=${payToFunded}`);
console.log(`[fund] file=${file}`);
