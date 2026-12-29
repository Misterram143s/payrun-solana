// A tiny server so the browser UI has a preview endpoint and, on devnet only,
// a way to send with a local throwaway key. The UI never sees a secret key.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parsePayoutList, formatLamports } from "./src/lib.js";
import { preview, describePlan, sendRun, keypairFromSecret, DEVNET } from "./src/run.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8787);
const KEY_PATH = process.env.PAYRUN_KEY || ".devnet-keypair.json";

function json(res, code, body) {
  const s = JSON.stringify(body);
  res.writeHead(code, { "content-type": "application/json", "content-length": Buffer.byteLength(s) });
  res.end(s);
}

async function readBody(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  return Buffer.concat(chunks).toString("utf8");
}

function loadPayer() {
  if (!fs.existsSync(KEY_PATH)) throw new Error(`no keypair at ${KEY_PATH}`);
  return keypairFromSecret(JSON.parse(fs.readFileSync(KEY_PATH, "utf8")).secretKey);
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "GET" && (req.url === "/" || req.url === "/index.html")) {
      const html = fs.readFileSync(path.join(here, "index.html"));
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      return res.end(html);
    }
    if (req.method === "POST" && req.url === "/api/preview") {
      const body = JSON.parse(await readBody(req));
      const rows = parsePayoutList(body.list || "");
      const payer = loadPayer();
      const plan = await preview({ payer: payer.publicKey, recipients: rows, rpcUrl: body.rpc || DEVNET });
      return json(res, 200, {
        payer: payer.publicKey.toBase58(),
        describe: describePlan(plan),
        transactions: plan.chunks.map((c) => ({
          recipients: c.length,
          total: formatLamports(c.reduce((s, r) => s + r.lamports, 0n)),
        })),
        affordable: plan.cost.affordable,
        shortfall: formatLamports(plan.cost.shortfall),
      });
    }
    if (req.method === "POST" && req.url === "/api/send") {
      const body = JSON.parse(await readBody(req));
      const rows = parsePayoutList(body.list || "");
      const payer = loadPayer();
      const receipt = await sendRun({ payer, recipients: rows, rpcUrl: body.rpc || DEVNET });
      return json(res, 200, receipt);
    }
    json(res, 404, { error: "not found" });
  } catch (e) {
    json(res, 400, { error: e.message });
  }
});

server.listen(PORT, () => console.log(`PayRun on Solana: http://localhost:${PORT}`));
