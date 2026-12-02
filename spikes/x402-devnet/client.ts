// Test client for the x402 devnet spike (issue #987). Throwaway code.
// Modes: unpaid | paid | paid-error | replay | balance
// Uses the payer keypair in .secrets/ (never printed; fund.ts creates it).
import { readFileSync } from "node:fs";
import { ExactSvmScheme } from "@x402/svm";
import { SOLANA_DEVNET_CAIP2 } from "@x402/svm";
import { x402Client, wrapFetchWithPayment } from "@x402/fetch";
import { createKeyPairSignerFromPrivateKeyBytes } from "@solana/kit";

const BASE = process.env.BASE ?? "http://localhost:3487";
const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const NETWORK = SOLANA_DEVNET_CAIP2;
const DEVNET_USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

const keypairs = JSON.parse(readFileSync(".secrets/x402-devnet-keypairs.json", "utf8")) as {
  payer: { seedBase64: string; publicKey: string };
  payTo: { seedBase64: string; publicKey: string };
};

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
  const r = await rpc("getBalance", [pubkey]);
  return BigInt(r.value);
}

async function tokenBalance(owner: string, mint: string): Promise<number> {
  const r = await rpc("getTokenAccountsByOwner", [owner, { mint }, { encoding: "jsonParsed" }]);
  let total = 0;
  for (const acc of r.value ?? []) total += acc.account?.data?.parsed?.info?.tokenAmount?.uiAmount ?? 0;
  return total;
}

function decodeHeader(b64: string): unknown {
  try {
    return JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
  } catch {
    return `unparseable: ${b64.slice(0, 80)}…`;
  }
}

async function printBalances(label: string) {
  const payerSol = Number(await solBalance(keypairs.payer.publicKey)) / 1e9;
  const payToSol = Number(await solBalance(keypairs.payTo.publicKey)) / 1e9;
  const payerUsdc = await tokenBalance(keypairs.payer.publicKey, DEVNET_USDC);
  const payToUsdc = await tokenBalance(keypairs.payTo.publicKey, DEVNET_USDC);
  console.log(`[bal] ${label}: payer SOL=${payerSol} USDC=${payerUsdc} | payTo SOL=${payToSol} USDC=${payToUsdc}`);
  return { payerUsdc, payToUsdc };
}

const mode = process.argv[2] ?? "unpaid";

// --- unpaid: no payment header, expect 402 + PAYMENT-REQUIRED (question 2, 6)
if (mode === "unpaid") {
  const res = await fetch(`${BASE}/x402/v1/toy`);
  console.log(`[unpaid] status=${res.status}`);
  console.log(`[unpaid] headers:`, JSON.stringify(Object.fromEntries(res.headers)))
  const req = res.headers.get("PAYMENT-REQUIRED");
  if (req) {
    console.log(`[unpaid] decoded PAYMENT-REQUIRED:\n`, JSON.stringify(decodeHeader(req), null, 2));
  } else {
    console.log(`[unpaid] no PAYMENT-REQUIRED header`);
  }
  process.exit(0);
}

// --- paid / paid-error: pay, expect 200 (or 400 for the error route)
if (mode === "paid" || mode === "paid-error") {
  const path = mode === "paid" ? "/x402/v1/toy" : "/x402/v1/toy-error";
  const before = { payToUsdc: await tokenBalance(keypairs.payTo.publicKey, DEVNET_USDC), payerUsdc: await tokenBalance(keypairs.payer.publicKey, DEVNET_USDC) };
  await printBalances("before");

  const signer = await createKeyPairSignerFromPrivateKeyBytes(Buffer.from(keypairs.payer.seedBase64, "base64"));
  const client = new x402Client().register(NETWORK, new ExactSvmScheme(signer));
  const fetchWithPay = wrapFetchWithPayment(fetch, client);

  const res = await fetchWithPay(`${BASE}${path}`);
  console.log(`[${mode}] final status=${res.status}`);
  const bodyText = await res.text();
  if (!res.ok || !res.headers.get("PAYMENT-RESPONSE")) console.log(`[${mode}] body:`, bodyText.slice(0, 800));
  const pr = res.headers.get("PAYMENT-RESPONSE");
  if (pr) {
    console.log(`[${mode}] decoded PAYMENT-RESPONSE:\n`, JSON.stringify(decodeHeader(pr), null, 2));
  } else {
    console.log(`[${mode}] no PAYMENT-RESPONSE header`);
  }
  const after = { payToUsdc: await tokenBalance(keypairs.payTo.publicKey, DEVNET_USDC), payerUsdc: await tokenBalance(keypairs.payer.publicKey, DEVNET_USDC) };
  await printBalances("after");
  console.log(
    `[${mode}] delta: payTo USDC ${after.payToUsdc - before.payToUsdc} payer USDC ${after.payerUsdc - before.payerUsdc}`,
  );
  process.exit(0);
}

// --- replay: resend the stored PAYMENT-SIGNATURE header raw (question 4)
if (mode === "replay") {
  const lines = readFileSync(".secrets/last-payment-signature.txt", "utf8").trim().split("\n");
  const sig = lines[lines.length - 1];
  if (!sig) {
    console.log("no stored PAYMENT-SIGNATURE — run a paid call first");
    process.exit(1);
  }
  await printBalances("before");
  const res = await fetch(`${BASE}/x402/v1/toy`, { headers: { "PAYMENT-SIGNATURE": sig } });
  const body = await res.text();
  console.log(`[replay] status=${res.status}`);
  console.log(`[replay] body=${body.slice(0, 600)}`);
  const pr = res.headers.get("PAYMENT-RESPONSE");
  if (pr) console.log(`[replay] decoded PAYMENT-RESPONSE:\n`, JSON.stringify(decodeHeader(pr), null, 2));
  await printBalances("after");
  process.exit(0);
}

// --- balance: print both wallets
if (mode === "balance") {
  await printBalances("now");
  process.exit(0);
}

console.log("usage: tsx client.ts unpaid|paid|paid-error|replay|balance");
process.exit(1);
