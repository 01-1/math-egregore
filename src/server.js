import { createServer } from "node:http";
import { resolve } from "node:path";
import { createApp } from "./app.js";
import { QueueDatabase } from "./database.js";

const host = process.env.HOST || "127.0.0.1";
const port = envInteger("PORT", 7414);
const databasePath = resolve(process.env.DATABASE_PATH || "./data/queue.sqlite");
const database = new QueueDatabase(databasePath);

const server = createServer(
  createApp({
    database,
    config: {
      trustProxy: process.env.TRUST_PROXY === "1",
      corsOrigin: process.env.CORS_ORIGIN || null,
      readLimit: envInteger("RATE_LIMIT_READS_PER_MINUTE", 180),
      writeLimit: envInteger("RATE_LIMIT_WRITES_PER_MINUTE", 60),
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
