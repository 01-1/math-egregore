#!/usr/bin/env node
import { resolve } from "node:path";
import { QueueDatabase } from "../src/database.js";
import { BaseUsdcVerifier, parseUsdc } from "../src/payments.js";

const [command, ...rawArguments] = process.argv.slice(2);
const argumentsMap = parseArguments(rawArguments);
const databasePath = resolve(process.env.DATABASE_PATH || "./data/queue.sqlite");
const database = new QueueDatabase(databasePath);

try {
  if (command === "list") {
    print(database.listPayments());
  } else if (command === "spend") {
    const resultId = requireValue(argumentsMap.result, "--result");
    const note = requireValue(argumentsMap.note, "--note");
    if (note.length > 500) fail("--note must be at most 500 characters.");
    const amount = parseUsdc(requireValue(argumentsMap.amount, "--amount"));
    const payment = database.recordPaymentSpend(resultId, amount, note);
    if (!payment) fail(`No payment exists for result ${JSON.stringify(resultId)}.`);
    print(payment);
  } else if (command === "refund") {
    const resultId = requireValue(argumentsMap.result, "--result");
    const txHash = requireValue(argumentsMap.tx, "--tx");
    const payment = database.getPayment(resultId);
    if (!payment) fail(`No payment exists for result ${JSON.stringify(resultId)}.`);
    if (payment.refund_tx_hash) fail("That result already has a recorded refund.");
    const amount = BigInt(payment.refundable_base_units);
    if (amount <= 0n) fail("There is no refundable balance.");

    const verifier = new BaseUsdcVerifier({
      rpcUrl: process.env.BASE_RPC_URL || "https://mainnet.base.org",
      recipient: process.env.PAYMENT_RECIPIENT,
      feeBaseUnits: parseUsdc(process.env.SUBMISSION_FEE_USDC || ""),
      confirmations: envInteger("PAYMENT_CONFIRMATIONS", 6),
    });
    await verifier.verifyRefund(txHash, {
      refundAddress: payment.refund_address,
      amountBaseUnits: amount,
    });
    print(database.recordPaymentRefund(resultId, txHash, amount));
  } else {
    usage();
  }
} finally {
  database.close();
}

function parseArguments(args) {
  const parsed = {};
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index]?.replace(/^--/, "");
    const value = args[index + 1];
    if (!key || value === undefined) usage();
    parsed[key] = value;
  }
  return parsed;
}

function requireValue(value, flag) {
  if (typeof value !== "string" || !value.trim()) fail(`${flag} is required.`);
  return value.trim();
}

function envInteger(name, fallback) {
  const value = process.env[name];
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) fail(`${name} must be a positive integer.`);
  return parsed;
}

function print(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function usage() {
  console.error(`Usage:
  node scripts/manage-payment.js list
  node scripts/manage-payment.js spend --result <uuid> --amount <USDC> --note <reason>
  node scripts/manage-payment.js refund --result <uuid> --tx <Base transaction hash>`);
  process.exit(2);
}
