// Throwaway (#994): logs request headers and the response status/body of the retry, then relays.
import { createServer, request } from "node:http";

const PORT = Number(process.env.PORT ?? 3493);
const TARGET = { host: "localhost", port: Number(process.env.TARGET_PORT ?? 3492) };

createServer((req, res) => {
  const chunks = [];
  req.on("data", c => chunks.push(c));
  req.on("end", () => {
    const sig = req.headers["payment-signature"];
    console.log(`[proxy] -> ${req.method} ${req.url} payment-signature=${sig ? `yes (${sig.length} chars)` : "no"}`);
    if (sig) {
      try {
        const decoded = JSON.parse(Buffer.from(sig, "base64").toString("utf8"));
        console.log(`[proxy]    signature header keys: ${Object.keys(decoded).join(",")} x402Version=${decoded.x402Version} accepted.network=${decoded.accepted?.network} scheme=${decoded.accepted?.scheme}`);
      } catch {
        console.log("[proxy]    signature header is not base64 JSON");
      }
    }
    const up = request({ ...TARGET, path: req.url, method: req.method, headers: req.headers }, upRes => {
      const body = [];
      upRes.on("data", c => body.push(c));
      upRes.on("end", () => {
        const text = Buffer.concat(body).toString("utf8");
        console.log(`[proxy] <- ${upRes.statusCode} body=${text.slice(0, 400)}`);
        const pr = upRes.headers["payment-response"];
        if (pr) console.log(`[proxy]    payment-response=${pr.slice(0, 200)}`);
        res.writeHead(upRes.statusCode, upRes.headers);
        res.end(Buffer.concat(body));
      });
    });
    up.on("error", e => { console.log(`[proxy] upstream error ${e.message}`); res.writeHead(502); res.end(); });
    up.end(Buffer.concat(chunks));
  });
}).listen(PORT, () => console.log(`[proxy] :${PORT} -> :${TARGET.port}`));
