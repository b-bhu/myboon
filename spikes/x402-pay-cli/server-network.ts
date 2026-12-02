// Throwaway (#994): the #987 toy server with the network id set by env, so we can
// test which network id `pay --sandbox` accepts. Paid route only. Not wired anywhere.
// Run from spikes/x402-devnet (it reads .secrets there): X402_NETWORK=localnet npx tsx ../x402-pay-cli/server-network.ts
import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { serve } from "@hono/node-server";
import { paymentMiddleware, x402ResourceServer } from "@x402/hono";
import { ExactSvmScheme } from "@x402/svm/exact/server";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { SOLANA_DEVNET_CAIP2 } from "@x402/svm";

const PORT = Number(process.env.PORT ?? 3488);
const NETWORK = process.env.X402_NETWORK ?? SOLANA_DEVNET_CAIP2;
const FACILITATOR_URL = process.env.FACILITATOR_URL ?? "https://www.x402.org/facilitator";

const keypairs = JSON.parse(readFileSync(".secrets/x402-devnet-keypairs.json", "utf8")) as {
  payTo: { publicKey: string };
};
const PAY_TO = keypairs.payTo.publicKey;
const caip2 = NETWORK as `${string}:${string}`;

const subApp = new Hono();
subApp.get("/toy", c => c.json({ service: "x402-pay-cli-spike", paid: true }));

const resourceServer = new x402ResourceServer(new HTTPFacilitatorClient({ url: FACILITATOR_URL }))
  // SURF_RPC (optional): embed a blockhash from that RPC in every 402, e.g. pay's sandbox
  // https://402.surfnet.dev:8899, which issues SURFNETxSAFEHASH... blockhashes (the sandbox marker).
  .register(caip2, new ExactSvmScheme(process.env.SURF_RPC ? { rpcUrl: process.env.SURF_RPC } : {}));

const app = new Hono();
app.use("*", cors());
app.use(
  "*",
  paymentMiddleware(
    {
      "GET /x402/v1/toy": {
        accepts: { scheme: "exact", price: "$0.01", network: caip2, payTo: PAY_TO, maxTimeoutSeconds: 60 },
        description: "Toy paid endpoint for the #994 pay CLI spike",
      },
    },
    resourceServer,
  ),
);
app.route("/x402/v1", subApp);

serve({ fetch: app.fetch, port: PORT }, info => {
  console.log(`[srv] listening on http://localhost:${info.port} network=${NETWORK}`);
});
