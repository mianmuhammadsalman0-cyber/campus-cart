import fs from "node:fs";
import path from "node:path";

function loadLocalEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  for (const line of fs.readFileSync(filePath, "utf8").split(/\r?\n/)) {
    const match = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (match && process.env[match[1]] === undefined) {
      process.env[match[1]] = match[2].replace(/^['"]|['"]$/g, "");
    }
  }
}

loadLocalEnv(path.resolve(".env.local"));

const isWalletMode = process.env.ALLOW_TEST_TOPUP === "true";

const required = [
  ["NEXT_PUBLIC_SUPABASE_URL", "Copy the Project URL from Supabase Project Settings -> Data API."],
  ["NEXT_PUBLIC_SUPABASE_ANON_KEY", "Copy the publishable or anon key from Supabase Project Settings -> API Keys."],
  ["SUPABASE_SERVICE_ROLE_KEY", "Copy the service_role key from Supabase Project Settings -> API Keys. Never use this in browser code."],
  ["ALLOWED_EMAIL_DOMAINS", "Set exact university domains without @ and mirror them in supabase/post-setup.sql."],
  ["NEXT_PUBLIC_SITE_URL", "Set the deployed app origin, including https://, for email verification callbacks."],
  ["NEXT_PUBLIC_APP_URL", "Set the deployed app origin used by redirects."],
  ...(!isWalletMode ? [
    ["STRIPE_SECRET_KEY", "Copy a Stripe test secret key beginning sk_test_ from Stripe Developers -> API keys."],
    ["STRIPE_WEBHOOK_SECRET", "Copy the signing secret beginning whsec_ from Stripe CLI or Stripe Developers -> Webhooks."],
  ] : []),
];

let failed = 0;
for (const [name, fix] of required) {
  const value = process.env[name]?.trim();
  if (value) console.log(`PASS ${name} is set`);
  else {
    console.log(`FAIL ${name} is empty. Fix: ${fix}`);
    failed++;
  }
}

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
if (supabaseUrl) {
  try {
    const url = new URL(supabaseUrl);
    if (!/^https?:$/.test(url.protocol)) throw new Error("URL must use http or https");
    const response = await fetch(`${url.origin}/rest/v1/`, { method: "GET", signal: AbortSignal.timeout(10000) });
    if (response.ok || response.status === 401 || response.status === 403) console.log(`PASS Supabase URL is reachable (${response.status})`);
    else {
      console.log(`FAIL Supabase URL returned HTTP ${response.status}. Fix: verify NEXT_PUBLIC_SUPABASE_URL in Supabase Project Settings.`);
      failed++;
    }
  } catch (error) {
    console.log(`FAIL Supabase URL is not reachable. Fix: verify NEXT_PUBLIC_SUPABASE_URL. ${error instanceof Error ? error.message : error}`);
    failed++;
  }
}

const stripeSecret = process.env.STRIPE_SECRET_KEY?.trim();
if (stripeSecret) {
  if (stripeSecret.startsWith("sk_test_")) console.log("PASS STRIPE_SECRET_KEY has the Stripe test prefix");
  else {
    console.log("FAIL STRIPE_SECRET_KEY must begin with sk_test_ for this setup. Fix: copy a Stripe test secret key.");
    failed++;
  }
}

const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
if (webhookSecret) {
  if (webhookSecret.startsWith("whsec_")) console.log("PASS STRIPE_WEBHOOK_SECRET has the Stripe webhook prefix");
  else {
    console.log("FAIL STRIPE_WEBHOOK_SECRET must begin with whsec_. Fix: copy the Stripe CLI or Dashboard webhook signing secret.");
    failed++;
  }
}

if (process.env.ALLOW_TEST_TOPUP !== undefined && process.env.ALLOW_TEST_TOPUP !== "false" && process.env.ALLOW_TEST_TOPUP !== "true") {
  console.log("FAIL ALLOW_TEST_TOPUP must be true or false. Recommended: false.");
  failed++;
} else if (process.env.ALLOW_TEST_TOPUP === "true") {
  console.log("PASS ALLOW_TEST_TOPUP=true: Student Campus Wallet escrow enabled.");
} else console.log("PASS Legacy test wallet is disabled by default");

if (failed) {
  console.log(`\nDOCTOR FAILED: ${failed} issue(s) remain. Update .env.local, then run npm run doctor again.`);
  process.exit(1);
}
console.log("\nDOCTOR PASS: local configuration and provider endpoints are ready.");
