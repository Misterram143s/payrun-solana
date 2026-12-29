// Pure logic for PayRun on Solana: parse, merge, split, pack, check, receipt.
// No network, no keys. Everything here is unit-testable.

export const LAMPORTS_PER_SOL = 1_000_000_000n;

// A legacy Solana transaction is capped at 1232 bytes of serialized message
// plus signatures. We pack by measuring the real serialized message, so the
// number of recipients per transaction is whatever actually fits.
export const MAX_TX_BYTES = 1232;
// Rent-exempt minimum for a system account with no data. Keeping it in the
// source account is what stops a payout from closing the wallet.
export const RENT_EXEMPT_MIN_LAMPORTS = 890_880n;
export const BASE_FEE_PER_SIGNATURE = 5_000n;

const ADDRESS_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

export class PayoutError extends Error {}

// "1.5" -> 1500000000n lamports, without floating point anywhere.
export function toLamports(amount) {
  const s = String(amount).trim();
  if (!/^\d+(\.\d{1,9})?$/.test(s)) {
    throw new PayoutError(`not an amount: ${JSON.stringify(amount)}`);
  }
  const [whole, frac = ""] = s.split(".");
  const padded = (frac + "000000000").slice(0, 9);
  return BigInt(whole) * LAMPORTS_PER_SOL + BigInt(padded);
}

export function formatLamports(lamports) {
  const v = BigInt(lamports);
  const whole = v / LAMPORTS_PER_SOL;
  const frac = (v % LAMPORTS_PER_SOL).toString().padStart(9, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : `${whole}`;
}

// One "address,amount" per line. Blank lines and # comments are skipped.
export function parsePayoutList(text) {
  const out = [];
  const lines = String(text).split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = raw.replace(/#.*$/, "").trim();
    if (!line) return;
    const parts = line.split(/[,\s]+/).filter(Boolean);
    if (parts.length < 2) {
      throw new PayoutError(`line ${i + 1}: expected "address,amount", got ${JSON.stringify(raw.trim())}`);
    }
    const [address, amount, ...rest] = parts;
    if (rest.length) {
      throw new PayoutError(`line ${i + 1}: too many fields: ${JSON.stringify(raw.trim())}`);
    }
    if (!ADDRESS_RE.test(address)) {
      throw new PayoutError(`line ${i + 1}: not a base58 Solana address: ${address}`);
    }
    out.push({ address, lamports: toLamports(amount), line: i + 1 });
  });
  if (!out.length) throw new PayoutError("no payouts in the list");
  return out;
}

// Same address twice becomes one payment with the sum, so nobody is paid
// twice by accident and the total stays honest.
export function mergeDuplicates(entries) {
  const byAddress = new Map();
  for (const e of entries) {
    const prev = byAddress.get(e.address);
    if (prev) {
      prev.lamports += e.lamports;
      prev.mergedCount += 1;
      prev.lines.push(e.line);
    } else {
      byAddress.set(e.address, {
        address: e.address,
        lamports: e.lamports,
        mergedCount: 1,
        lines: [e.line],
      });
    }
  }
  return [...byAddress.values()];
}

// Split a total evenly. The remainder goes to the first address so the parts
// add back up to the total exactly.
export function splitEven(totalLamports, addresses) {
  const total = BigInt(totalLamports);
  if (!addresses.length) throw new PayoutError("no addresses to split across");
  if (total <= 0n) throw new PayoutError("total must be positive");
  const n = BigInt(addresses.length);
  const each = total / n;
  const remainder = total - each * n;
  if (each <= 0n) throw new PayoutError(`total ${formatLamports(total)} is too small to split across ${addresses.length}`);
  return addresses.map((address, i) => ({
    address,
    lamports: each + (i === 0 ? remainder : 0n),
    mergedCount: 1,
    lines: [],
  }));
}

export function totalLamports(entries) {
  return entries.reduce((sum, e) => sum + BigInt(e.lamports), 0n);
}

// Pack recipients into as few transactions as the 1232-byte limit allows.
// `measure(n)` must return the serialized size for a transaction carrying the
// first n recipients; the caller supplies it because only it can serialize.
export function packTransactions(recipients, measure, maxBytes = MAX_TX_BYTES) {
  if (!recipients.length) throw new PayoutError("nothing to pack");
  const chunks = [];
  let start = 0;
  while (start < recipients.length) {
    let n = 1;
    let best = 0;
    while (start + n <= recipients.length) {
      const size = measure(n);
      if (size > maxBytes) break;
      best = n;
      n += 1;
    }
    if (best === 0) {
      throw new PayoutError(
        `a single recipient does not fit in ${maxBytes} bytes - this payout needs a different account setup`
      );
    }
    chunks.push(recipients.slice(start, start + best));
    start += best;
  }
  return chunks;
}

// What the run costs on top of the payouts: one base fee per transaction,
// and the rent-exempt minimum that has to stay behind in the source account.
export function runCost({ balanceLamports, payoutsLamports, transactionCount }) {
  const balance = BigInt(balanceLamports);
  const payouts = BigInt(payoutsLamports);
  const fees = BASE_FEE_PER_SIGNATURE * BigInt(transactionCount);
  const needed = payouts + fees + RENT_EXEMPT_MIN_LAMPORTS;
  return {
    payouts,
    fees,
    rentReserve: RENT_EXEMPT_MIN_LAMPORTS,
    needed,
    balance,
    shortfall: needed > balance ? needed - balance : 0n,
    affordable: needed <= balance,
    remaining: balance - payouts - fees,
  };
}

// One receipt for the whole run: every signature, in order, hashed together.
export function runReceipt({ signatures, recipients, total }) {
  const payload = [signatures.join(","), recipients.length, String(total)].join("|");
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < payload.length; i++) {
    const c = payload.charCodeAt(i);
    h1 = (h1 ^ c) * 0x01000193 >>> 0;
    h2 = (h2 + c * (i + 7)) >>> 0;
  }
  const hex = h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0");
  return {
    runId: hex.toUpperCase(),
    transactions: signatures.length,
    recipients: recipients.length,
    total: formatLamports(total),
    signatures,
  };
}
