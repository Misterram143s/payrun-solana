import test from "node:test";
import assert from "node:assert/strict";
import {
  parsePayoutList, mergeDuplicates, splitEven, toLamports, formatLamports,
  packTransactions, runCost, runReceipt, totalLamports, PayoutError,
} from "../src/lib.js";

const A = "9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM";
const B = "So11111111111111111111111111111111111111112";
const C = "11111111111111111111111111111111";

test("amounts parse to lamports without float error", () => {
  assert.equal(toLamports("1.5"), 1_500_000_000n);
  assert.equal(toLamports("0.000000001"), 1n);
  assert.equal(toLamports("2"), 2_000_000_000n);
  assert.equal(formatLamports(1_500_000_000n), "1.5");
  assert.equal(formatLamports(1n), "0.000000001");
  assert.throws(() => toLamports("1.0000000001"), PayoutError);
  assert.throws(() => toLamports("abc"), PayoutError);
});

test("parses a list, skips comments, rejects bad lines", () => {
  const text = `# moderators\n${A},1.5\n\n${B} 2.5\n${C},1\n`;
  const rows = parsePayoutList(text);
  assert.equal(rows.length, 3);
  assert.equal(rows[1].lamports, 2_500_000_000n);
  assert.throws(() => parsePayoutList("notanaddress,1"), PayoutError);
  assert.throws(() => parsePayoutList(`${A}`), PayoutError);
  assert.throws(() => parsePayoutList(""), PayoutError);
});

test("duplicates merge into one payment", () => {
  const rows = parsePayoutList(`${A},1\n${B},2\n${A},0.5\n`);
  const merged = mergeDuplicates(rows);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].lamports, 1_500_000_000n);
  assert.equal(merged[0].mergedCount, 2);
  assert.deepEqual(merged[0].lines, [1, 3]);
  assert.equal(totalLamports(merged), 3_500_000_000n);
});

test("even split adds back up exactly", () => {
  const parts = splitEven(10_000_000_000n, [A, B, C]);
  assert.equal(parts[0].lamports, 3_333_333_334n);
  assert.equal(parts[1].lamports, 3_333_333_333n);
  assert.equal(totalLamports(parts), 10_000_000_000n);
});

test("packs into as few transactions as the size limit allows", () => {
  const recipients = Array.from({ length: 100 }, (_, i) => ({ address: A, lamports: 1n, i }));
  const measure = (n) => 300 + n * 100;
  const chunks = packTransactions(recipients, measure);
  assert.ok(chunks.length > 1, "100 recipients cannot fit in one Solana transaction");
  assert.equal(chunks.flat().length, 100);
  for (const c of chunks) assert.ok(measure(c.length) <= 1232);
  assert.equal(packTransactions(recipients.slice(0, 5), measure).length, 1);
});

test("packing refuses when one recipient cannot fit", () => {
  assert.throws(() => packTransactions([{ address: A, lamports: 1n }], () => 5000), PayoutError);
});

test("affordability keeps the rent reserve and the fees", () => {
  const ok = runCost({ balanceLamports: 2_000_000_000n, payoutsLamports: 1_000_000_000n, transactionCount: 3 });
  assert.equal(ok.affordable, true);
  assert.equal(ok.fees, 15_000n);
  assert.equal(ok.remaining, 999_985_000n);
  assert.ok(ok.remaining > 890_880n);

  const short = runCost({ balanceLamports: 1_000_000_000n, payoutsLamports: 1_000_000_000n, transactionCount: 1 });
  assert.equal(short.affordable, false);
  assert.ok(short.shortfall > 0n);
});

test("receipt is stable and names every transaction", () => {
  const recipients = [{ address: A }, { address: B }];
  const r1 = runReceipt({ signatures: ["sig1", "sig2"], recipients, total: 3_000_000_000n });
  const r2 = runReceipt({ signatures: ["sig1", "sig2"], recipients, total: 3_000_000_000n });
  const r3 = runReceipt({ signatures: ["sig1", "other"], recipients, total: 3_000_000_000n });
  assert.equal(r1.runId, r2.runId);
  assert.notEqual(r1.runId, r3.runId);
  assert.equal(r1.transactions, 2);
  assert.equal(r1.total, "3");
});
