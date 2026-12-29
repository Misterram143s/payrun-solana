# PayRun on Solana

Pay a whole team in one payout run. Paste a list of `address,amount`, and PayRun merges duplicates, checks the paying account can cover it while keeping the rent-exempt reserve, previews exactly what will be sent, sends it, and hands you one receipt for the run.

This is the Solana port of [PayRun for Stellar](https://github.com/Misterram143s/stellar-payout), built for **Colosseum Eternal, week 2**. The interesting part is not that the code was ported. It is that the same promise means something different on Solana, and the tool tells you the truth about that instead of hiding it.

## What changes on Solana

On Stellar you can put **100 payments in a single transaction**. On Solana you cannot: a transaction is capped at **1232 bytes** serialized, signatures included, and every new recipient costs about 55 bytes of account keys and instruction data.

So PayRun does not promise "one transaction". It promises **one run, the fewest transactions that fit, and one receipt**. It measures the real serialized message while packing, so the split is whatever actually fits rather than a guessed constant.

Measured on this build (devnet, legacy transactions, one signature):

| recipients | transactions | per transaction |
|---|---|---|
| 3 | 1 | 3 |
| 20 | 1 | 20 |
| 30 | 2 | 21, 9 |
| 50 | 3 | 21, 21, 8 |
| 100 | 5 | 21, 21, 21, 21, 16 |

**21 recipients per transaction** is the real ceiling here, and that number is a consequence of the byte limit, not a setting.

## Verified on devnet

Real runs, real signatures, devnet only:

- 3 recipients, 0.4 SOL total, one transaction:
  `2jkTqn9B1J5LcKve9drqoZYB8z8tJ6birVShqZTn8HTcEZEtVkpW3oMFjvGs3xkymrwMBTjVchWymJ7gnK7Xj6Em`
- 30 recipients, 0.3 SOL total, two transactions (21 + 9):
  `BkUxrhipfHs3nEoV7cgntnmyBR2KeGnC1bBoNv7uzFCW1as4yUuGke2vqAn7B2Hks8gkXiHR4gJBHf84KgNKYrS`
  `3HASKF6PXr5EXJ2kVV8wu7KPnejTpSi4biRRXd7tWGixr67PcwWWQvGLYk9fDYw2QXDVbFk9FyLYRnxH7HP5HgXz`
- Paying account (devnet, funded from the Solana faucet): `A8M9CH9SZ3DnaTy4D6EmPrR4TtVMH31sVassEMxyP7Fr`
- Explorer: `https://explorer.solana.com/tx/<signature>?cluster=devnet`

Both receipts came from the same CLI that is in this repo, against `https://api.devnet.solana.com`.

## What works today

- Build a payout from a CSV or text list: `address,amount` per line, `#` comments allowed.
- Merge duplicate addresses so nobody is paid twice by accident (the merged row keeps the line numbers it came from).
- Split a total evenly across the list; the remainder goes to the first address so the parts add back up exactly.
- Check the paying account covers the run **while keeping the 890,880-lamport rent-exempt minimum**, so a payout cannot close the wallet.
- Preview before sending: the plan, the transaction split, the fees, and what is left afterwards.
- Send the run in order, confirming each transaction before the next one, so a failure stops the run where it is.
- One receipt for the whole run: a run id, every signature, recipient count and total.
- Amounts are handled in lamports with `BigInt` end to end. No floating point touches an amount.
- CLI, a browser UI, and unit tests for parsing, merging, splitting, packing, affordability and receipts.

## How to run

Requires Node 18+ (tested on Node 22).

```bash
npm install
npm test          # unit tests
node cli.js new-keypair          # throwaway devnet key, prints its public key
node cli.js preview examples/mods.csv
node cli.js send examples/mods.csv
node cli.js balance <address>
```

`node cli.js new-keypair` writes `.devnet-keypair.json` (gitignored, mode 600). The public faucet at `api.devnet.solana.com` is closed; fund the printed address at https://faucet.solana.com (GitHub sign-in required).

Browser UI:

```bash
node server.js    # http://localhost:8787
```

The page bundles the same `lib.js` and `run.js` the CLI uses, so the preview in the browser is the plan the CLI would send. `public/bundle.js` is built with `npx esbuild src/ui.js --bundle --format=iife --minify --outfile=public/bundle.js`.

## What is not built yet

- SOL only. SPL token payouts are not wired up.
- Legacy transactions only. Versioned transactions with an address lookup table would raise the per-transaction ceiling; that is the obvious next step and it is not done.
- No scheduling, no retries on a dropped transaction beyond the client's confirmation window.
- Devnet only. Nothing here has touched mainnet, and the UI is built so it cannot.

## Honest disclosure

This repo was written by an AI agent working under Parsika Jampanna's direction. The design decisions, the measurements in the table above, and the devnet runs are from that work; the account on the explorer is a throwaway devnet key generated for this demo. Recipient addresses in `examples/` are freshly generated for the demo and hold no real funds. No real money, wallet or mainnet account was used at any point.

## License

MIT
