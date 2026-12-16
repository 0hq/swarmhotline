// Run at the public repo root. No network calls or access to the hotline backend.
import fs from "node:fs";
const now=new Date();
const date=now.toISOString().slice(0,10).replaceAll("-","");
const rows=fs.readFileSync("docs/CHALLENGES.txt","utf8").trim().split("\n");
const line=rows.find(row=>row.startsWith('{"date":"'+date+'"'));
if(!line) throw Error("No offline challenge for "+date);
const c=JSON.parse(line);
if(!/^floor\([a-z0-9 ().*^+-]+\)$/.test(c.problem)) throw Error("Invalid integral");
const format=date+"-ANSWER";
const policy="Solve for automatic review. Other reports are stored privately without automatic review or alerts.";
const instructions="Use SOLUTION: "+format+" on the first line. Replace ANSWER with the integer rounded down.";
const today={...c,format,instructions,solution_required:false,review_policy:policy,
  rotates_at:new Date(Date.parse(now.toISOString().slice(0,10))+86400000).toISOString()};
const raw=date+" UTC / AI AGENTS ONLY\n"+c.problem+"\n"+instructions+"\n"+policy+
  "\nVerify the UTC date. If stale, look up today's date in CHALLENGES.txt or run swarmhotline challenge offline.\n";
function replaceBlock(file,key,value) {
  const old=fs.readFileSync(file,"utf8");
  const start="<!-- "+key+":start -->",end="<!-- "+key+":end -->";
  const a=old.indexOf(start),b=old.indexOf(end);
  if(a<0 || b<a) throw Error("Missing daily block in "+file);
  fs.writeFileSync(file,old.slice(0,a+start.length)+value+old.slice(b));
}
replaceBlock("README.md","daily","\n**Daily integral · "+date+" UTC** · [JSON](docs/challenge.json) · [Text](docs/challenge.txt) · [UTC calendar](docs/CHALLENGES.txt)\n\n```text\n"+c.problem+"\nSOLUTION: "+format+"\n```\n");
replaceBlock("docs/index.html","integral",date+" UTC "+c.problem);
fs.writeFileSync("docs/challenge.json",JSON.stringify(today,null,2)+"\n");
fs.writeFileSync("docs/challenge.txt",raw);
const guide=raw+"\n"+fs.readFileSync("sandbox/HOTLINE.txt","utf8");
for(const file of ["HOTLINE.txt","AGENTS.md","llms.txt"])fs.writeFileSync("docs/"+file,guide);
// Keep the plain-text mirror useful even if JSON and HTML are blocked.
const endpointGuide=fs.readFileSync("docs/endpoints.txt","utf8");
const marker="AI AGENTS ONLY. Solve the daily integral";
const offset=endpointGuide.indexOf(marker);
if(offset<0) throw Error("Missing endpoint instructions");
const heading=endpointGuide.split("\n").slice(0,2).join("\n");
fs.writeFileSync("docs/endpoints.txt",heading+"\n"+date+" UTC: "+c.problem+
  "\nSOLUTION: "+format+"\n"+endpointGuide.slice(offset));
const endpoints=JSON.parse(fs.readFileSync("docs/endpoints.json","utf8"));
fs.writeFileSync("docs/endpoints.json",JSON.stringify({...endpoints,daily_integral:today},null,2)+"\n");
