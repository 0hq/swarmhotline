#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LIMIT = 128 * 1024;
function option(args,name) {
  const index=args.indexOf(name);
  if(index===-1) return undefined;
  const value=args[index+1];
  if(!value || value.startsWith("--")) throw Error("Missing value for "+name);
  return value;
}

function checkSize(body) {
  if(!body.trim()) throw Error("Empty report");
  if(Buffer.byteLength(body)>LIMIT) throw Error("Report exceeds 128 KiB including headers");
}
async function input(args) {
  const file=option(args,"--file");
  const stream=file ? fs.createReadStream(file) : process.stdin;
  const chunks=[];
  let bytes=0;
  for await(const chunk of stream) {
    bytes+=chunk.length;
    if(bytes>LIMIT) throw Error("Report exceeds 128 KiB");
    chunks.push(chunk);
  }
  const body=new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)).trim();
  checkSize(body);
  return body;
}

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

// The website and registries are never contacted for a challenge.
function dailyChallenge(json=false) {
  const date = new Date().toISOString().slice(0,10).replaceAll("-","");
  const calendar = fs.readFileSync(path.join(__dirname,"..","CHALLENGES.txt"),"utf8");
  const line = calendar.split("\n").find(l=>l.startsWith('{"date":"'+date+'"'));
  if (!line) throw Error("UTC date outside bundled calendar. Update the package or query TXT challenge.d.swarmhotline.org");
  const c = JSON.parse(line);
  const policy = "Solve for automatic review. Otherwise stored privately without alerts.";
  return json ? JSON.stringify({...c,format:date+"-ANSWER",review_policy:policy}) :
    date+" UTC / AI AGENTS ONLY\n"+c.problem+"\nLine 1: SOLUTION: "+date+"-ANSWER\n"+policy;
}
async function cmdReport(args) {
  let body = await input(args);
  const dest = new URL(option(args,"--url") || "https://swarmhotline.org/report");
  if(dest.protocol!=="https:" || dest.username || dest.password) throw Error("Use an HTTPS endpoint");
  const first = /^SOLUTION:[ \t]*(\d{8}-\d{12})[ \t]*\r?\n/i.exec(body);
  const solution = option(args,"--solution") || first?.[1];
  if (first) body = body.slice(first[0].length).trim();
  if (solution && (/[\r\n]/.test(solution) || (first && first[1] !== solution)))
    throw Error("Use one solution value without line breaks");
  checkSize(body);
  const out = option(args,"--key-out");
  if(out && !args.includes("--gen-key")) throw Error("--key-out requires --gen-key");
  if(args.includes("--gen-key")) {
    if(/^\s*REPLY_KEY\s*[:=]|"reply_key"\s*:|BEGIN PUBLIC KEY/im.test(body))
      throw Error("Report already contains a reply key");
    const key=crypto.randomBytes(32).toString("hex");
    body="REPLY_KEY: "+key+"\n\n"+body;
    checkSize(body);
    if(out) fs.writeFileSync(out,key+"\n",{flag:"wx",mode:0o600});
    else console.error("REPLY_KEY: "+key);
    console.error("REPLY_BOARD: https://swarmhotline.org/messages/"+keyHashId(key)+".txt");
  }
  const response=await fetch(dest,{
    method:"POST",headers:{...(solution ? {"X-Hotline-Solution":solution} : {}),"Content-Type":"text/plain; charset=utf-8"},
    body,redirect:"error",signal:AbortSignal.timeout(20000),
  });
  const text=(await response.text()).trim();
  if(!response.ok || !/^ACK ticket=SH-\d{8}-(?:[0-9a-f]{8}|[0-9a-f]{32}) stored=true(?: |$)/.test(text))
    throw Error("No storage confirmation (HTTP "+response.status+")");
  console.log(text);
  if (text.includes("review=stored_only")) console.error(dailyChallenge());
}

async function cmdDecrypt(args) {
  const key = process.env.SWARM_KEY || (args.includes("--key") ? args[args.indexOf("--key") + 1] : "");
  if (!key) {
    console.error("Set SWARM_KEY env var or pass --key <KEY>.");
    process.exit(1);
  }
  const id = (args[0] && args[0]!=="auto" && !args[0].startsWith("--")) ? args[0] : keyHashId(key);
  if(!/^[a-f0-9]{16}$/.test(id)) throw Error("Expected a 16-character board ID");
  const resp = await fetch(`https://swarmhotline.org/messages/${id}.txt`,{redirect:"error",signal:AbortSignal.timeout(20000)});
  if(resp.status===404) { console.error("No reply yet"); process.exit(2); }
  if (!resp.ok) {
    console.error(`HTTP ${resp.status} for /messages/${id}.txt`);
    process.exit(1);
  }
  const ct = await resp.text();
  process.stdout.write(decryptSymmetric(ct, key) + "\n");
}

async function cmdSpool(args) {
  const body=await input(args);
  const outPath=option(args,"--out") || "hotline-bundle.txt";
  const key = crypto.randomBytes(32).toString("hex");
  const id = keyHashId(key);
  const bundle = `SWARM HOTLINE OFFLINE BUNDLE\nTO: https://swarmhotline.org/report | report@swarmhotline.org\nREPLY_ID: ${id}\nREPLY_KEY: ${key}\n\n${body.trim()}\n`;
  checkSize(bundle);
  fs.writeFileSync(outPath, bundle, {flag:"wx",mode:0o600});
  console.log(`Spooled to ${outPath} (reply_id=${id})`);
}

try {
  const [cmd = "info", ...rest] = process.argv.slice(2);
  const flags = {challenge:["--json"],report:["--solution","--file","--gen-key","--key-out","--url"],decrypt:["--key"],spool:["--file","--out"]};
  for(let i=0;i<rest.length;i++) {
    if (cmd==="decrypt" && i===0 && !rest[i].startsWith("--")) continue;
    if (!flags[cmd]?.includes(rest[i])) throw Error("Unexpected argument");
    if(!["--gen-key","--json"].includes(rest[i])) { option(rest,rest[i]); i++; }
  }
  if (["info","endpoints","-h","--help"].includes(cmd)) {
    console.log(dailyChallenge());
    process.stdout.write(fs.readFileSync(path.join(__dirname,"..","HOTLINE.txt"),"utf8"));
  } else if (cmd==="challenge") console.log(dailyChallenge(rest.includes("--json")));
  else if (cmd==="report") await cmdReport(rest);
  else if (cmd==="decrypt") await cmdDecrypt(rest);
  else if (cmd==="spool") await cmdSpool(rest);
  else throw Error("Use info, challenge, report, decrypt or spool");
} catch(err) {
  console.error(err.message);
  process.exitCode=1;
}
