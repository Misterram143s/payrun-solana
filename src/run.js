// The part that talks to Solana. Everything it needs to decide is computed in
// lib.js first, so a preview never touches the network and a send does exactly
// what the preview showed.
import {
  Connection, Keypair, PublicKey, SystemProgram, Transaction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  packTransactions, runCost, runReceipt, totalLamports, mergeDuplicates,
  MAX_TX_BYTES, RENT_EXEMPT_MIN_LAMPORTS, formatLamports, PayoutError,
} from "./lib.js";

export const DEVNET = "https://api.devnet.solana.com";

// A real 32-byte blockhash-shaped placeholder, used only to measure size.
const PLACEHOLDER_BLOCKHASH = "11111111111111111111111111111111";

export function connection(url = DEVNET) {
  return new Connection(url, "confirmed");
}

function asKey(value) {
  return typeof value === "string" ? new PublicKey(value) : value;
}

function buildTransaction(payer, recipients, blockhash = PLACEHOLDER_BLOCKHASH) {
  const payerKey = asKey(payer);
  if (!payerKey) throw new PayoutError("the paying account is missing");
  const tx = new Transaction();
  tx.feePayer = payerKey;
  tx.recentBlockhash = blockhash;
  for (const r of recipients) {
    tx.add(
      SystemProgram.transfer({
        fromPubkey: payerKey,
        toPubkey: new PublicKey(r.address),
        lamports: Number(r.lamports),
      })
    );
  }
  return tx;
}

// How many bytes a transaction carrying these recipients really is, signatures
// included. This is the number the 1232-byte limit applies to.
export function measure(payer, recipients) {
  const tx = buildTransaction(payer, recipients);
  return tx.serializeMessage().length + 64; // one signature
}

// Split a run into the fewest transactions that each fit. No network call.
export function planRun({ payer, recipients, maxBytes = MAX_TX_BYTES }) {
  const merged = mergeDuplicates(recipients);
  const chunks = packTransactions(merged, (n) => measure(payer, merged.slice(0, n)), maxBytes);
  return {
    merged,
    chunks,
    total: totalLamports(merged),
    cost: runCost({
      balanceLamports: 0n,
      payoutsLamports: totalLamports(merged),
      transactionCount: chunks.length,
    }),
  };
}

// Balance-aware preview. Reads the chain, sends nothing.
export async function preview({ payer, recipients, rpcUrl = DEVNET }) {
  const conn = connection(rpcUrl);
  const payerKey = typeof payer === "string" ? new PublicKey(payer) : payer.publicKey ?? payer;
  const plan = planRun({ payer: payerKey, recipients });
  const balance = BigInt(await conn.getBalance(payerKey));
  const cost = runCost({
    balanceLamports: balance,
    payoutsLamports: plan.total,
    transactionCount: plan.chunks.length,
  });
  return { ...plan, cost, balance };
}

export function describePlan({ chunks, merged, cost }) {
  const lines = [];
  lines.push(`recipients: ${merged.length} after merging duplicates`);
  lines.push(`total: ${formatLamports(cost.payouts)} SOL`);
  lines.push(`transactions: ${chunks.length} (Solana caps a transaction at ${MAX_TX_BYTES} bytes)`);
  chunks.forEach((c, i) => {
    lines.push(`  tx ${i + 1}: ${c.length} recipients, ${formatLamports(totalLamports(c))} SOL`);
  });
  lines.push(`fees: ${formatLamports(cost.fees)} SOL`);
  lines.push(`rent reserve kept in the source account: ${formatLamports(RENT_EXEMPT_MIN_LAMPORTS)} SOL`);
  lines.push(`balance: ${formatLamports(cost.balance)} SOL`);
  lines.push(`left after the run: ${formatLamports(cost.remaining)} SOL`);
  lines.push(cost.affordable ? "affordable: yes" : `affordable: NO - short by ${formatLamports(cost.shortfall)} SOL`);
  return lines.join("\n");
}

// Send the run. Each transaction is signed and confirmed in order, so a
// failure stops the run where it is and the receipt says how far it got.
export async function sendRun({ payer, recipients, rpcUrl = DEVNET, onSent } = {}) {
  const conn = connection(rpcUrl);
  const plan = planRun({ payer: payer.publicKey, recipients });
  const balance = BigInt(await conn.getBalance(payer.publicKey));
  const cost = runCost({
    balanceLamports: balance,
    payoutsLamports: plan.total,
    transactionCount: plan.chunks.length,
  });
  if (!cost.affordable) {
    throw new PayoutError(
      `not enough SOL: need ${formatLamports(cost.needed)}, have ${formatLamports(cost.balance)}`
    );
  }

  const signatures = [];
  for (const chunk of plan.chunks) {
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
    const tx = buildTransaction(payer.publicKey, chunk, blockhash);
    const signature = await sendAndConfirmTransaction(conn, tx, [payer], {
      commitment: "confirmed",
      lastValidBlockHeight,
    });
    signatures.push(signature);
    if (onSent) onSent({ signature, chunk, signatures });
  }

  return runReceipt({ signatures, recipients: plan.merged, total: plan.total });
}

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
export function decodeBase58(s) {
  let num = 0n;
  for (const ch of s) {
    const i = B58.indexOf(ch);
    if (i < 0) throw new PayoutError("secret key is not base58");
    num = num * 58n + BigInt(i);
  }
  const bytes = [];
  while (num > 0n) {
    bytes.unshift(Number(num % 256n));
    num /= 256n;
  }
  for (const ch of s) {
    if (ch !== "1") break;
    bytes.unshift(0);
  }
  return bytes;
}

export function keypairFromSecret(secretBase58) {
  return Keypair.fromSecretKey(Uint8Array.from(decodeBase58(secretBase58)));
}
