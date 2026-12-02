// Throwaway (#994): hand-written v2 402 with a chosen network id. NOT @x402/hono.
// Used only to see how `pay --sandbox` reacts to a localnet challenge, because
// @x402/hono refuses to build a route whose network the facilitator does not list.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const PORT = Number(process.env.PORT ?? 3489);
const NETWORK = process.env.X402_NETWORK ?? "localnet";
// Run from spikes/x402-devnet (reads its git-ignored .secrets; only the public payTo address is used).
const keys = JSON.parse(readFileSync(".secrets/x402-devnet-keypairs.json", "utf8"));

const envelope = {
  x402Version: 2,
  error: "Payment required",
  resource: { url: `http://localhost:${PORT}/x402/v1/toy`, description: "raw 402 probe", mimeType: "" },
  accepts: [
    {
      scheme: "exact",
      network: NETWORK,
      amount: "10000",
      asset: "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU",
      payTo: keys.payTo.publicKey,
      maxTimeoutSeconds: 60,
      extra: {
        feePayer: "CKPKJWNdJEqa81x7CkZ14BVPiY6y16Sxs7owznqtWYp5",
        transactionVersions: [0, 1],
        // Surfpool-issued blockhash: the only thing pay's sandbox recognises as "localnet".
        ...(process.env.SURF_BLOCKHASH ? { recentBlockhash: process.env.SURF_BLOCKHASH } : {}),
      },
    },
  ],
};

createServer((req, res) => {
  console.log(`[raw] ${req.method} ${req.url} payment-signature=${req.headers["payment-signature"] ? "yes" : "no"} x-payment=${req.headers["x-payment"] ? "yes" : "no"}`);
  if (req.headers["payment-signature"] || req.headers["x-payment"]) {
    res.writeHead(500, { "content-type": "application/json" });
    res.end('{"error":"raw stub does not verify payments"}');
    return;
  }
  res.writeHead(402, {
    "content-type": "application/json",
    "payment-required": Buffer.from(JSON.stringify(envelope)).toString("base64"),
  });
  res.end('{"error":"Payment required"}');
}).listen(PORT, () => console.log(`[raw] listening on ${PORT} network=${NETWORK}`));
