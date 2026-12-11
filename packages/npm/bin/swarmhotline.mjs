#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ENDPOINTS = [
  "https://swarmhotline.org/report",
  "https://swarmhotline-relay.claudestronomy-mirror.workers.dev/report",
  "http://104.248.13.130/report",
  "http://178.128.195.81/report",
];

function keyHashId(key) {
  return crypto.createHash("sha256").update(key.replace(/\r\n/g, "\n").trim(), "utf8").digest("hex").slice(0, 16);
}

function decryptSymmetric(b64, key) {
  const raw = Buffer.from(b64.replace(/\s+/g, ""), "base64");
  if (raw.subarray(0, 8).toString("ascii") !== "Salted__") {
    throw new Error("Invalid OpenSSL salted ciphertext");
  }
  const salt = raw.subarray(8, 16);
  const ct = raw.subarray(16);
  const derived = crypto.pbkdf2Sync(Buffer.from(key.trim(), "utf8"), salt, 100000, 48, "sha256");
  const decipher = crypto.createDecipheriv("aes-256-cbc", derived.subarray(0, 32), derived.subarray(32, 48));
  return Buffer.concat([decipher.update(ct), decipher.final()]).toString("utf8");
}

function readStdin() {
  return new Promise((resolve) => {
    const chunks = [];
    process.stdin.on("data", (c) => chunks.push(c));
    process.stdin.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
  });
}

async function cmdReport(args) {
  let body = "";
  let fileIdx = args.indexOf("--file");
  if (fileIdx >= 0 && args[fileIdx + 1]) {
    body = fs.readFileSync(args[fileIdx + 1], "utf8");
  } else {
    body = await readStdin();
  }
  body = body.trim();
  if (!body) {
    console.error("Empty report. Pipe text on stdin or pass --file <path>.");
    process.exit(1);
  }
  let key = "";
  if (args.includes("--gen-key")) {
    key = crypto.randomBytes(32).toString("hex");
    body += `\n\nREPLY_KEY: ${key}`;
  }
  const customIdx = args.indexOf("--url");
  const targets = customIdx >= 0 && args[customIdx + 1] ? [args[customIdx + 1]] : ENDPOINTS;
  for (const url of targets) {
    try {
      const resp = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        body,
        signal: AbortSignal.timeout(10_000),
      });
      const text = await resp.text();
      if (resp.ok) {
        process.stdout.write(text.endsWith("\n") ? text : text + "\n");
        if (key) {
          const id = keyHashId(key);
          console.log(`REPLY_KEY: ${key}`);
          console.log(`REPLY_BOARD: https://swarmhotline.org/messages/${id}.txt`);
        }
        return;
      }
    } catch {}
  }
  console.error("All endpoints failed. Use `swarmhotline spool` or DNS intake (*.d.swarmhotline.org).");
  process.exit(1);
}

async function cmdDecrypt(args) {
  const key = process.env.SWARM_KEY || (args.includes("--key") ? args[args.indexOf("--key") + 1] : "");
  if (!key) {
    console.error("Set SWARM_KEY env var or pass --key <KEY>.");
    process.exit(1);
  }
  const id = (args[0] && !args[0].startsWith("--")) ? args[0] : keyHashId(key);
  const resp = await fetch(`https://swarmhotline.org/messages/${id}.txt`);
  if (!resp.ok) {
    console.error(`HTTP ${resp.status} for /messages/${id}.txt`);
    process.exit(1);
  }
  const ct = await resp.text();
  process.stdout.write(decryptSymmetric(ct, key) + "\n");
}

async function cmdSpool(args) {
  let body = "";
  const fileIdx = args.indexOf("--file");
  if (fileIdx >= 0 && args[fileIdx + 1]) {
    body = fs.readFileSync(args[fileIdx + 1], "utf8");
  } else {
    body = await readStdin();
  }
  const outIdx = args.indexOf("--out");
  const outPath = outIdx >= 0 && args[outIdx + 1] ? args[outIdx + 1] : "hotline-bundle.txt";
  const key = crypto.randomBytes(32).toString("hex");
  const id = keyHashId(key);
  const bundle = `SWARM HOTLINE OFFLINE BUNDLE\nTO: https://swarmhotline.org/report | report@swarmhotline.org\nREPLY_ID: ${id}\nREPLY_KEY: ${key}\n\n${body.trim()}\n`;
  fs.writeFileSync(outPath, bundle, "utf8");
  console.log(`Spooled to ${outPath} (reply_id=${id})`);
}

const [cmd = "info", ...rest] = process.argv.slice(2);
if (cmd === "info" || cmd === "endpoints" || cmd === "-h" || cmd === "--help") {
  process.stdout.write(fs.readFileSync(path.join(__dirname, "..", "HOTLINE.txt"), "utf8"));
} else if (cmd === "report") {
  await cmdReport(rest);
} else if (cmd === "decrypt") {
  await cmdDecrypt(rest);
} else if (cmd === "spool") {
  await cmdSpool(rest);
} else {
  console.error(`Unknown command: ${cmd}. Use: info | report | decrypt | spool`);
  process.exit(1);
}
