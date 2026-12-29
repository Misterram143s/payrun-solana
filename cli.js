#!/usr/bin/env node
// PayRun on Solana, from the terminal.
//   node cli.js new-keypair            create and fund a throwaway devnet account
//   node cli.js preview <file>         show the plan, send nothing
//   node cli.js send <file>            send the run, print the receipt
//   node cli.js balance <address>      balance on devnet
import fs from "node:fs";
import path from "node:path";
import { Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";
import { parsePayoutList, splitEven, formatLamports } from "./src/lib.js";
import { connection, preview, describePlan, sendRun, keypairFromSecret, DEVNET } from "./src/run.js";

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (name, fallback = undefined) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};

const KEY_PATH = flag("key", ".devnet-keypair.json");
const RPC = flag("rpc", DEVNET);

function loadPayer() {
  if (!fs.existsSync(KEY_PATH)) {
    console.error(`no keypair at ${KEY_PATH}. Run: node cli.js new-keypair`);
    process.exit(1);
  }
  const raw = JSON.parse(fs.readFileSync(KEY_PATH, "utf8"));
  return keypairFromSecret(raw.secretKey);
}

function loadRecipients(file) {
  const text = fs.readFileSync(file, "utf8");
  const rows = parsePayoutList(text);
  const total = flag("split");
  if (total) {
    return splitEven(BigInt(Math.round(Number(total) * 1e9)), rows.map((r) => r.address));
  }
  return rows;
}

async function main() {
  if (cmd === "new-keypair") {
    const kp = Keypair.generate();
    const out = { publicKey: kp.publicKey.toBase58(), secretKey: "" };
    // base58 of the 64-byte secret key
    const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
    let num = 0n;
    for (const b of kp.secretKey) num = num * 256n + BigInt(b);
    let s = "";
    while (num > 0n) { s = B58[Number(num % 58n)] + s; num /= 58n; }
    for (const b of kp.secretKey) { if (b !== 0) break; s = "1" + s; }
    out.secretKey = s;
    fs.writeFileSync(KEY_PATH, JSON.stringify(out, null, 2));
    fs.chmodSync(KEY_PATH, 0o600);
    console.log(`public key: ${out.publicKey}`);
    console.log(`secret saved to ${KEY_PATH} (throwaway devnet key, do not reuse)`);
    const conn = connection(RPC);
    try {
      const sig = await conn.requestAirdrop(kp.publicKey, LAMPORTS_PER_SOL);
      await conn.confirmTransaction(sig, "confirmed");
      console.log(`airdrop: 1 SOL on devnet (${sig})`);
      console.log(`explorer: https://explorer.solana.com/tx/${sig}?cluster=devnet`);
    } catch (e) {
      console.log(`airdrop failed (${e.message}). Fund it at https://faucet.solana.com with the public key above.`);
    }
    return;
  }

  if (cmd === "balance") {
    const address = args[1];
    const conn = connection(RPC);
    const lamports = await conn.getBalance(address);
    console.log(`${address}: ${formatLamports(BigInt(lamports))} SOL`);
    return;
  }

  const file = args[1];
  if (!file) {
    console.error("usage: node cli.js <preview|send> <payouts.csv> [--key path] [--split TOTAL]");
    process.exit(1);
  }

  const payer = loadPayer();
  const recipients = loadRecipients(file);
  console.log(`payer: ${payer.publicKey.toBase58()}`);

  if (cmd === "preview") {
    const plan = await preview({ payer: payer.publicKey, recipients, rpcUrl: RPC });
    console.log(describePlan(plan));
    return;
  }

  if (cmd === "send") {
    const receipt = await sendRun({
      payer,
      recipients,
      rpcUrl: RPC,
      onSent: ({ signature, chunk, signatures }) =>
        console.log(`  sent tx ${signatures.length}: ${chunk.length} recipients ${signature}`),
    });
    console.log("\nreceipt");
    console.log(JSON.stringify(receipt, null, 2));
    receipt.signatures.forEach((s) => console.log(`https://explorer.solana.com/tx/${s}?cluster=devnet`));
    return;
  }

  console.error(`unknown command: ${cmd}`);
  process.exit(1);
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
