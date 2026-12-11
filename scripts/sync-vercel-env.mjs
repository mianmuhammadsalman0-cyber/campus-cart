import { execSync } from "child_process";
import fs from "fs";

const envLines = fs.readFileSync(".env.local", "utf8").split(/\r?\n/);
const vars = {};
for (const line of envLines) {
  const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
  if (match) {
    const key = match[1];
    const val = match[2].trim().replace(/^['"]|['"]$/g, "");
    if (val) vars[key] = val;
  }
}

for (const [key, val] of Object.entries(vars)) {
  console.log(`Adding ${key} to Vercel...`);
  try {
    execSync(`vercel env add ${key} production,preview,development --value "${val}" --yes --force`, { stdio: "inherit" });
  } catch (err) {
    console.error(`Error adding ${key}:`, err.message);
  }
}
console.log("Finished syncing environment variables to Vercel.");
