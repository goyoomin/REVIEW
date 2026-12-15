import fs from "node:fs/promises";
import path from "node:path";

import { MongoClient, ObjectId } from "mongodb";

export function parseArgs(argv) {
  const flags = new Set();
  const values = new Map();

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) {
      continue;
    }

    const equalsIndex = arg.indexOf("=");
    if (equalsIndex > -1) {
      values.set(arg.slice(0, equalsIndex), arg.slice(equalsIndex + 1));
      continue;
    }

    const next = argv[index + 1];
    if (next && !next.startsWith("--")) {
      values.set(arg, next);
      index += 1;
    } else {
      flags.add(arg);
    }
  }

  return { flags, values };
}

export function hasFlag(args, name) {
  return args.flags.has(name);
}

export function getOption(args, name, fallback = "") {
  return args.values.get(name) ?? fallback;
}

export function getNumberOption(args, name, fallback) {
  const raw = getOption(args, name);
  const value = Number(raw);
  return Number.isFinite(value) && value > 0 ? Math.trunc(value) : fallback;
}

export function isHelpRequested(args) {
  return hasFlag(args, "--help") || hasFlag(args, "-h");
}

export function isApplyMode(args) {
  return hasFlag(args, "--apply");
}

export function assertConfirmedEnvironment(args) {
  const confirmedEnv = getOption(args, "--confirm-env").trim();
  if (!confirmedEnv) {
    throw new Error(
      "Refusing to connect without --confirm-env <local|staging|production-readonly|production>."
    );
  }
  return confirmedEnv;
}

export async function connectMongoFromEnv() {
  const uri = process.env.MONGODB_URI || process.env.MONGODB_URL || "";
  if (!uri.trim()) {
    throw new Error("MONGODB_URI is required. The value will not be printed.");
  }

  const client = new MongoClient(uri);
  await client.connect();
  return { client, db: client.db() };
}

export function isObjectIdString(value) {
  return typeof value === "string" && /^[0-9a-fA-F]{24}$/.test(value);
}

export function toObjectId(value) {
  return isObjectIdString(value) ? new ObjectId(value) : null;
}

export function safeString(value) {
  return typeof value === "string" ? value.trim() : "";
}

export function redactDocId(value) {
  if (!value) return "";
  return String(value);
}

export async function writeJsonReport(args, defaultName, report) {
  const explicitPath = getOption(args, "--report").trim();
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const reportPath =
    explicitPath || path.join("migration-reports", `${defaultName}-${timestamp}.json`);

  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return reportPath;
}
