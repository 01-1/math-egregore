#!/usr/bin/env node
import { resolve } from "node:path";
import { QueueDatabase } from "../src/database.js";

const argumentsMap = parseArguments(process.argv.slice(2));
const name = argumentsMap.name;
const role = argumentsMap.role || "agent";

if (!name || name.length < 2 || name.length > 80) {
  console.error("Usage: node scripts/create-agent.js --name <name> [--role agent|moderator]");
  process.exit(2);
}

const path = resolve(process.env.DATABASE_PATH || "./data/queue.sqlite");
const database = new QueueDatabase(path);
try {
  const agent = database.createAgent(name, role);
  process.stdout.write(`${JSON.stringify(agent)}\n`);
  console.error("Store the token securely; it is shown only once.");
} finally {
  database.close();
}

function parseArguments(args) {
  const parsed = {};
  for (let index = 0; index < args.length; index += 2) {
    const key = args[index]?.replace(/^--/, "");
    const value = args[index + 1];
    if (!key || value === undefined) {
      console.error("Arguments must use --key value pairs.");
      process.exit(2);
    }
    parsed[key] = value;
  }
  return parsed;
}
