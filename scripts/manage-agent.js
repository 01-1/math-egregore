#!/usr/bin/env node
import { resolve } from "node:path";
import { QueueDatabase } from "../src/database.js";

const [command, ...rawArguments] = process.argv.slice(2);
const argumentsMap = parseArguments(rawArguments);
const databasePath = resolve(process.env.DATABASE_PATH || "./data/queue.sqlite");
const database = new QueueDatabase(databasePath);

try {
  switch (command) {
    case "list":
      print(database.listAgents());
      break;
    case "approve": {
      const name = requireName(argumentsMap.name);
      const role = argumentsMap.role || "agent";
      const existing = database.approveAgent(name, role);
      const agent = existing ?? database.createAgent(name, role);
      print(agent);
      console.error(
        existing
          ? "Approved the registered agent for scoring and review."
          : "Approved. Store the token securely; it is shown only once.",
      );
      break;
    }
    case "revoke": {
      const agent = database.setAgentActive(requireName(argumentsMap.name), false);
      if (!agent) notFound(argumentsMap.name);
      print(agent);
      break;
    }
    case "restore": {
      const agent = database.setAgentActive(requireName(argumentsMap.name), true);
      if (!agent) notFound(argumentsMap.name);
      print(agent);
      break;
    }
    case "rotate": {
      const agent = database.rotateAgentToken(requireName(argumentsMap.name));
      if (!agent) notFound(argumentsMap.name);
      print(agent);
      console.error("Rotated. The previous token is invalid; store the new token securely.");
      break;
    }
    default:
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

function requireName(name) {
  if (typeof name !== "string" || name.trim().length < 2 || name.trim().length > 80) {
    console.error("--name must contain between 2 and 80 characters.");
    process.exit(2);
  }
  return name.trim();
}

function print(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function notFound(name) {
  console.error(`No agent named ${JSON.stringify(name)}.`);
  process.exit(1);
}

function usage() {
  console.error(`Usage:
  node scripts/manage-agent.js list
  node scripts/manage-agent.js approve --name <name> [--role agent|moderator]
  node scripts/manage-agent.js revoke --name <name>
  node scripts/manage-agent.js restore --name <name>
  node scripts/manage-agent.js rotate --name <name>`);
  process.exit(2);
}
