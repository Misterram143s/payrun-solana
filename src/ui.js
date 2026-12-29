// Browser entry. The same lib.js and run.js the CLI uses, bundled for the page,
// so the preview you see in the browser is the plan the CLI would send.
import { parsePayoutList, splitEven, formatLamports, totalLamports, PayoutError } from "./lib.js?v=2";
import { planRun, measure, preview, sendRun, keypairFromSecret, DEVNET } from "./run.js?v=4";
import { PublicKey } from "@solana/web3.js";

const $ = (id) => document.getElementById(id);
const listEl = $("list");
const out = $("out");
const status = $("status");

function show(html, cls = "") {
  out.className = cls;
  out.innerHTML = html;
}

function currentRecipients() {
  const rows = parsePayoutList(listEl.value);
  const split = $("split").value.trim();
  if (split) return splitEven(BigInt(Math.round(Number(split) * 1e9)), rows.map((r) => r.address));
  return rows;
}

function renderPlan(plan, balanceLamports) {
  const rows = plan.chunks
    .map((c, i) => `<tr><td>${i + 1}</td><td>${c.length}</td><td>${formatLamports(totalLamports(c))} SOL</td></tr>`)
    .join("");
  const balanceLine = balanceLamports === null
    ? `<p class="muted">Balance not read. Connect to devnet to check affordability.</p>`
    : `<p>Balance: <b>${formatLamports(balanceLamports)} SOL</b> · left after the run: <b>${formatLamports(
        balanceLamports - plan.total - plan.cost.fees
      )} SOL</b></p>`;
  show(`
    <h2>Plan</h2>
    <p>${plan.merged.length} recipients after merging duplicates · total <b>${formatLamports(plan.total)} SOL</b></p>
    <p><b>${plan.chunks.length}</b> transaction${plan.chunks.length === 1 ? "" : "s"} — ${plan.chunks.length === 1 ? "the whole list fits inside the 1232-byte limit." : "a Solana transaction is capped at 1232 bytes, so this list cannot go in one."}</p>
    <table><thead><tr><th>tx</th><th>recipients</th><th>amount</th></tr></thead><tbody>${rows}</tbody></table>
    <p>Fees: ${formatLamports(plan.cost.fees)} SOL · rent reserve kept: 0.00089088 SOL</p>
    ${balanceLine}
  `);
}

async function doPreview() {
  try {
    const recipients = currentRecipients();
    const split = $("split").value.trim();
    if (split) {
      // no payer needed for a split preview
      const plan = planRun({ payer: "11111111111111111111111111111111", recipients });
      renderPlan(plan, null);
      return;
    }
    const plan = planRun({ payer: "11111111111111111111111111111111", recipients });
    renderPlan(plan, null);
  } catch (e) {
    show(`<p class="err">${e.message}</p>`);
  }
}

async function doChainPreview() {
  const payer = $("payer").value.trim();
  if (!payer) return show(`<p class="err">Paste a devnet address in "Pay from" first.</p>`);
  status.textContent = "reading devnet…";
  try {
    const recipients = currentRecipients();
    const plan = await preview({ payer: new PublicKey(payer), recipients, rpcUrl: DEVNET });
    renderPlan(plan, plan.balance);
    status.textContent = "";
  } catch (e) {
    status.textContent = "";
    show(`<p class="err">${e.message}</p>`);
  }
}

async function doSend() {
  const secret = $("secret").value.trim();
  if (!secret) return show(`<p class="err">Paste the devnet secret key of the paying account. It never leaves this page.</p>`);
  status.textContent = "sending…";
  try {
    const payer = keypairFromSecret(secret);
    const recipients = currentRecipients();
    const receipt = await sendRun({
      payer,
      recipients,
      rpcUrl: DEVNET,
      onSent: ({ signature, signatures }) => {
        status.textContent = `sent ${signatures.length}…`;
      },
    });
    status.textContent = "";
    show(`
      <h2>Receipt</h2>
      <p>Run <b>${receipt.runId}</b> · ${receipt.recipients} recipients · ${receipt.total} SOL · ${receipt.transactions} transaction${receipt.transactions === 1 ? "" : "s"}</p>
      <ul>${receipt.signatures
        .map((s) => `<li><a href="https://explorer.solana.com/tx/${s}?cluster=devnet" target="_blank" rel="noopener">${s.slice(0, 20)}…</a></li>`)
        .join("")}</ul>
    `, "ok");
  } catch (e) {
    status.textContent = "";
    show(`<p class="err">${e.message}</p>`);
  }
}

$("preview").addEventListener("click", doPreview);
$("chain").addEventListener("click", doChainPreview);
$("send").addEventListener("click", doSend);
