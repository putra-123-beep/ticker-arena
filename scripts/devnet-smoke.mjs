// End-to-end devnet smoke test for Ticker Arena.
// Usage: node scripts/devnet-smoke.mjs <payer-keypair.json>
// Flow: initialize arena (if needed) -> request_shock (MagicBlock VRF)
//       -> wait for oracle callback -> settle_round -> print arena state.
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  Connection, Keypair, PublicKey, SystemProgram,
  Transaction, TransactionInstruction,
} from "@solana/web3.js";

const PROGRAM_ID = new PublicKey("CP1Pfe71wboM1BBwhx9YFb5PhmCz4zhZEGWRVf1QfbCZ");
const VRF_PROGRAM = new PublicKey("Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz");
const ORACLE_QUEUE = new PublicKey("Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh");
const SLOT_HASHES = new PublicKey("SysvarS1otHashes111111111111111111111111111");
const RPC = process.env.RPC_URL || "https://rpc.magicblock.app/devnet";

const disc = (name) =>
  createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);

const payer = Keypair.fromSecretKey(
  Uint8Array.from(JSON.parse(readFileSync(process.argv[2], "utf8"))));
const conn = new Connection(RPC, "confirmed");
const [arena] = PublicKey.findProgramAddressSync(
  [Buffer.from("arena"), payer.publicKey.toBuffer()], PROGRAM_ID);
const [identity] = PublicKey.findProgramAddressSync(
  [Buffer.from("identity")], PROGRAM_ID);

console.log("payer ", payer.publicKey.toBase58());
console.log("arena ", arena.toBase58());
console.log("balance", (await conn.getBalance(payer.publicKey)) / 1e9, "SOL");

async function readArena() {
  const info = await conn.getAccountInfo(arena);
  if (!info) return null;
  const d = info.data;
  return {
    bestScore: Number(d.readBigUInt64LE(40)),
    rounds: d.readUInt32LE(48),
    shockCount: d.readUInt32LE(52),
    lastAsset: d[56],
    lastUp: d[57] !== 0,
    lastBps: d.readUInt16LE(58),
  };
}

async function sendAndPoll(tx) {
  tx.feePayer = payer.publicKey;
  tx.recentBlockhash = (await conn.getLatestBlockhash()).blockhash;
  tx.sign(payer);
  const signature = await conn.sendRawTransaction(tx.serialize());
  for (let i = 0; i < 60; i++) {
    const st = (await conn.getSignatureStatuses([signature])).value[0];
    if (st && st.err) throw new Error(JSON.stringify(st.err));
    if (st && (st.confirmationStatus === "confirmed" || st.confirmationStatus === "finalized"))
      return signature;
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error("tx not confirmed in 60s: " + signature);
}

const ixs = [];
let before = await readArena();
if (!before) {
  ixs.push(new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: payer.publicKey, isSigner: true, isWritable: true },
      { pubkey: arena, isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
    data: disc("initialize"),
  }));
  before = { shockCount: 0 };
}
const seed = Math.floor(Math.random() * 256);
ixs.push(new TransactionInstruction({
  programId: PROGRAM_ID,
  keys: [
    { pubkey: payer.publicKey, isSigner: true, isWritable: true },
    { pubkey: arena, isSigner: false, isWritable: true },
    { pubkey: ORACLE_QUEUE, isSigner: false, isWritable: true },
    { pubkey: identity, isSigner: false, isWritable: false },
    { pubkey: VRF_PROGRAM, isSigner: false, isWritable: false },
    { pubkey: SLOT_HASHES, isSigner: false, isWritable: false },
    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
  ],
  data: Buffer.concat([disc("request_shock"), Buffer.from([seed])]),
}));
const sig = await sendAndPoll(new Transaction().add(...ixs));
console.log("request_shock tx", `https://explorer.solana.com/tx/${sig}?cluster=devnet`);

const target = before.shockCount + 1;
let after = null;
for (let i = 0; i < 60; i++) {
  await new Promise((r) => setTimeout(r, 1000));
  after = await readArena();
  if (after && after.shockCount >= target) break;
}
if (!after || after.shockCount < target) {
  console.error("VRF callback did not land within 60s; arena:", after);
  process.exit(1);
}
console.log("VRF callback landed:", after);

const settleData = Buffer.alloc(16);
disc("settle_round").copy(settleData, 0);
settleData.writeBigUInt64LE(12345n, 8);
const sig2 = await sendAndPoll(new Transaction().add(
  new TransactionInstruction({
    programId: PROGRAM_ID,
    keys: [
      { pubkey: payer.publicKey, isSigner: true, isWritable: false },
      { pubkey: arena, isSigner: false, isWritable: true },
    ],
    data: settleData,
  })), [payer]);
console.log("settle_round tx", `https://explorer.solana.com/tx/${sig2}?cluster=devnet`);
console.log("final arena:", await readArena());
