// Takes the market maker's CSD out: the keys derived from MM_CSD_SEED (key 0 holds the inventory;
// sales can leave CSD on later keys until it's swept), paid to an address of yours.
//
//   npx tsx scripts/withdraw-csd.ts                         # what each key holds, nothing sent
//   npx tsx scripts/withdraw-csd.ts --to <address>          # what it would send, nothing sent
//   npx tsx scripts/withdraw-csd.ts --to <address> --yes    # send it all
//   ... --amount 100                                         # or just this much CSD
//
// Stop the bot first (with --drain, so no trade is left half-done): it spends from the same keys.
// Settings come from the same environment as the bot (MM_CSD_SEED, CSD_API_URL).

import { csdNode, deriveCsdWallet, buildPayment, type CsdUtxo } from "../src/csd-wallet.js";
import type { Hex } from "viem";

const arg = (k: string) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : undefined; };
const seed = process.env.MM_CSD_SEED;
if (!seed) { console.error("missing MM_CSD_SEED (run it with the bot's settings, e.g. `set -a; . ./.env; set +a` first)"); process.exit(1); }
const node = csdNode(process.env.CSD_API_URL || "http://127.0.0.1:8887");
const wallet = deriveCsdWallet(seed as Hex);
const scan = Number(arg("--scan") ?? 200);
const csd = (v: bigint) => (Number(v) / 1e8).toLocaleString("en-US", { maximumFractionDigits: 8 });

// every key with coins, from 0 up to --scan (default 200); a run of 50 empty keys ends the search
const utxos: CsdUtxo[] = [];
let empty = 0;
for (let i = 0; i < scan && empty < 50; i++) {
  const key = wallet.key(i);
  const us = await node.utxos(key);
  const held = us.reduce((s, u) => s + u.value, 0n);
  if (held > 0n) { console.log(`key ${i}  ${key.addr20.slice(2)}  ${csd(held)} CSD (${us.length} coins)`); utxos.push(...us); empty = 0; }
  else if (i > 0) empty++;
}
const total = utxos.reduce((s, u) => s + u.value, 0n);
console.log(`total: ${csd(total)} CSD`);

const to = arg("--to")?.toLowerCase().replace(/^0x/, "");
if (!to) process.exit(0);
if (!/^[0-9a-f]{40}$/.test(to)) { console.error("--to takes a CSD address: 40 hex characters"); process.exit(1); }
const fee = 100_000n * BigInt(Math.max(1, Math.ceil(utxos.length / 10)));
const amount = arg("--amount") ? BigInt(Math.round(Number(arg("--amount")) * 1e8)) : total - fee;
if (amount <= 0n || amount + fee > total) { console.error(`not enough: ${csd(total)} CSD held, ${csd(amount)} asked plus a ${csd(fee)} fee`); process.exit(1); }
const { tx, txid } = buildPayment({ utxos, to: [{ value: amount, addr20: ("0x" + to) as Hex }], change: wallet.key(0).addr20, fee });
console.log(`send ${csd(amount)} CSD to ${to}, fee ${csd(fee)}, from ${tx.inputs.length} coins${amount + fee < total ? `, the rest back to key 0` : ""}`);
if (!process.argv.includes("--yes")) { console.log("nothing sent: run again with --yes to send it"); process.exit(0); }
const sent = await node.submit(tx);
console.log(`sent: ${sent || txid}. It's spendable at the new address from the next block, in about two minutes.`);
