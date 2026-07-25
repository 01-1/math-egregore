import { createServer } from "node:http";
import { dirname, join, resolve } from "node:path";
import { createApp } from "./app.js";
import { QueueDatabase } from "./database.js";
import { BaseUsdcVerifier, parseUsdc } from "./payments.js";

const host = process.env.HOST || "127.0.0.1";
const port = envInteger("PORT", 7414);
const databasePath = resolve(process.env.DATABASE_PATH || "./data/queue.sqlite");
const proofDirectory = resolve(
  process.env.PROOF_DIRECTORY || join(dirname(databasePath), "proofs"),
);
const database = new QueueDatabase(databasePath);
const paymentVerifier = new BaseUsdcVerifier({
  rpcUrl: process.env.BASE_RPC_URL || "https://mainnet.base.org",
  recipient: process.env.PAYMENT_RECIPIENT,
  feeBaseUnits: parseUsdc(process.env.SUBMISSION_FEE_USDC || ""),
  confirmations: envInteger("PAYMENT_CONFIRMATIONS", 6),
});

const server = createServer(
  createApp({
    database,
    config: {
      trustProxy: process.env.TRUST_PROXY === "1",
      corsOrigin: process.env.CORS_ORIGIN || null,
      readLimit: envInteger("RATE_LIMIT_READS_PER_MINUTE", 180),
      writeLimit: envInteger("RATE_LIMIT_WRITES_PER_MINUTE", 60),
      paymentVerifier,
      proofDirectory,
    },
  }),
);

server.listen(port, host, () => {
  console.log(JSON.stringify({
    level: "info",
    message: "AI Math Scrutiny Queue API listening",
    host,
    port,
    database_path: databasePath,
    proof_directory: proofDirectory,
  }));
});

function shutdown(signal) {
  console.log(JSON.stringify({ level: "info", message: "Shutting down", signal }));
  server.close(() => {
    database.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));

function envInteger(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined) return fallback;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed <= 0) throw new Error(`${name} must be a positive integer.`);
  return parsed;
}
