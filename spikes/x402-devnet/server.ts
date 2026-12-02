// Toy x402 v2 server on Solana devnet — spike for issue #987.
// Throwaway code. Nothing here is wired into packages/, CI, or the database.
//
// Serves a paid route mounted as a sub-app under a prefix (question 6), a handler
// that returns 400 (settlement-skip, question 4), and logs request/handler order.
// The last PAYMENT-SIGNATURE header is persisted (git-ignored) so client.ts can
// replay it.
import { readFileSync } from "node:fs";
import { appendFileSync, mkdirSync } from "node:fs";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { serve } from "@hono/node-server";
import { paymentMiddleware, x402ResourceServer } from "@x402/hono";
import { ExactSvmScheme } from "@x402/svm/exact/server";
import { HTTPFacilitatorClient } from "@x402/core/server";
import { SOLANA_DEVNET_CAIP2 } from "@x402/svm";

const PORT = Number(process.env.PORT ?? 3487);
const NETWORK = SOLANA_DEVNET_CAIP2; // "solana:EtWTRABZaYq6iMfeYKouRu166VU2xqa1"
const FACILITATOR_URL = process.env.FACILITATOR_URL ?? "https://www.x402.org/facilitator";
const SECRETS_DIR = ".secrets";
const LAST_PAYMENT_HEADER_FILE = `${SECRETS_DIR}/last-payment-signature.txt`;

const keypairs = JSON.parse(readFileSync(`${SECRETS_DIR}/x402-devnet-keypairs.json`, "utf8")) as {
  payer: { publicKey: string };
  payTo: { publicKey: string };
};
const PAY_TO = keypairs.payTo.publicKey;

// Question 6: default cors() exposes nothing — toggle with X402_EXPOSE=1 to compare.
const corsOptions =
  process.env.X402_EXPOSE === "1" ? { exposeHeaders: ["PAYMENT-REQUIRED", "PAYMENT-RESPONSE"] } : {};

// Asset override for the self-minted-token fallback: X402_ASSET=<mint> X402_AMOUNT=<units>.
// Without it, price "$0.01" resolves through the scheme's default assets table to
// devnet USDC 4zMMC9... (question 8 fallback wiring).
const caip2 = NETWORK as `${string}:${string}`;
const accepts = process.env.X402_ASSET
  ? { scheme: "exact", price: { amount: process.env.X402_AMOUNT ?? "10000", asset: process.env.X402_ASSET }, network: caip2, payTo: PAY_TO, maxTimeoutSeconds: 60 }
  : { scheme: "exact", price: "$0.01", network: caip2, payTo: PAY_TO, maxTimeoutSeconds: 60 };

const subApp = new Hono();
subApp.get("/toy", c => {
  console.log(`[srv] handler-enter GET ${c.req.path} settle-after-handler`);
  return c.json({ service: "x402-devnet-spike", data: "toy content", paid: true });
});
subApp.get("/toy-error", c => {
  console.log(`[srv] handler-enter GET ${c.req.path} returns-400`);
  return c.json({ error: "toy handler failed after payment was verified" }, 400);
});

const resourceServer = new x402ResourceServer(new HTTPFacilitatorClient({ url: FACILITATOR_URL }))
  .register(NETWORK, new ExactSvmScheme());

const app = new Hono();
app.use("*", cors(corsOptions));
app.use(
  "*",
  paymentMiddleware(
    {
      // Route keys use the FULL path because the request path is /x402/v1/... even
      // inside the mounted sub-app (question 6).
      "GET /x402/v1/toy": {
        accepts,
        description: "Toy paid endpoint for the #987 spike (devnet only)",
      },
      "GET /x402/v1/toy-error": {
        accepts,
        description: "Handler that fails (400) to test settlement skip",
      },
    },
    resourceServer,
  ),
);
app.route("/x402/v1", subApp);

// Persist the client's payment header so client.ts replay can re-send it (question 4).
if (process.env.X402_NO_SAVE_HEADER !== "1") {
  mkdirSync(SECRETS_DIR, { recursive: true });
  app.use("*", async (c, next) => {
    const payment = c.req.header("PAYMENT-SIGNATURE");
    if (payment) {
      appendFileSync(LAST_PAYMENT_HEADER_FILE, `${payment}\n`);
      console.log(`[srv] received PAYMENT-SIGNATURE (saved, ${payment.length} chars)`);
    }
    await next();
    console.log(`[srv] <- ${c.req.method} ${c.req.path} status=${c.res.status}`);
  });
}

serve({ fetch: app.fetch, port: PORT }, info => {
  console.log(`[srv] listening on http://localhost:${info.port}`);
  console.log(`[srv] network=${NETWORK} payTo=${PAY_TO}`);
  console.log(`[srv] facilitator=${FACILITATOR_URL} cors.exposeHeaders=${process.env.X402_EXPOSE === "1"}`);
  console.log(`[srv] paid route: GET /x402/v1/toy, failing route: GET /x402/v1/toy-error`);
});
