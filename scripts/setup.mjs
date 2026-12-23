#!/usr/bin/env node
// One-time local setup: `npm run setup`, after the Clerk keys are in .env.local.
//
// 1. Points Convex at your Clerk instance and at n8n.
// 2. Creates the two shared secrets (one per direction) and stores each in
//    Convex and in the matching n8n credential.
// 3. Starts n8n and Mailpit, imports the credentials and workflows, and
//    publishes the workflows.
//
// Safe to run again: existing secrets are reused, imports overwrite by id.
//
// Secrets never touch disk, argv or the terminal. They are generated here and
// handed to `npx convex env set` and `n8n import:credentials` on stdin. The
// only secret written to a file is n8n's own encryption key (n8n/.env, mode
// 600, gitignored), which n8n needs at every start.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";

const COMPOSE = ["compose", "-f", "n8n/docker-compose.yml"];
const N8N_URL = "http://127.0.0.1:5678";

// Fixed ids, matching the references inside n8n/workflows/*.json, so every
// node finds its credential and both workflows find their error handler.
const CREDENTIALS = {
  outbound: { id: "IXJjzfS75ScX2Vig", name: "LendLoop outbound (Convex to n8n)" },
  inbound: { id: "97HkRIcVauVLSppe", name: "LendLoop inbound (n8n to Convex)" },
  smtp: { id: "1AUXURFFKrcfwj8Z", name: "Mailpit (local)" },
};
// Error handler first: the other two name it as their error workflow.
const WORKFLOWS = ["lendloop-error-handler", "lendloop-request-notifications", "lendloop-overdue-reminders"];

// ---------------------------------------------------------------------------
// Output

const step = (title) => console.log(`\n\u25b8 ${title}`);
const ok = (message) => console.log(`  \u2713 ${message}`);
function fail(message) {
  console.error(`\n\u2717 ${message}`);
  process.exit(1);
}

// ---------------------------------------------------------------------------
// Commands. Values that are secret go in `input` (stdin), never in `args`.

function run(cmd, args, { input, interactive = false, allowFail = false } = {}) {
  const result = spawnSync(cmd, args, {
    input,
    encoding: "utf8",
    stdio: interactive ? "inherit" : ["pipe", "pipe", "pipe"],
  });
  if (result.error) fail(`Could not run ${cmd}: ${result.error.message}`);
  if (result.status !== 0 && !allowFail) {
    const output = interactive ? "" : `\n${(result.stderr || result.stdout || "").trim().split("\n").slice(-12).join("\n")}`;
    fail(`\`${[cmd, ...args].join(" ")}\` failed.${output}`);
  }
  return result;
}

const convex = (args, options) => run("npx", ["convex", ...args], options);
const n8n = (args, input, options = {}) =>
  run("docker", [...COMPOSE, "exec", "-T", "n8n", "n8n", ...args], { input, ...options });

function readEnvFile(path) {
  const values = {};
  if (!existsSync(path)) return values;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (match) values[match[1]] = match[2].replace(/^["']|["']$/g, "");
  }
  return values;
}

/**
 * Waits until n8n can take CLI commands. `/healthz` answers as soon as the
 * process is up; `/healthz/readiness` waits for the database and its
 * migrations. A CLI command started before that runs the same migrations at
 * the same time and fails ("duplicate column name").
 */
async function waitForN8n() {
  await waitFor(`${N8N_URL}/healthz`, "n8n");
  await waitFor(`${N8N_URL}/healthz/readiness`, "n8n's database");
}

async function waitFor(url, what) {
  for (let i = 0; i < 90; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  fail(`${what} did not come up at ${url} within 90 seconds. Check \`npm run n8n:logs\`.`);
}

/** The Clerk Frontend API URL is encoded in the publishable key. */
function clerkFrontendApiUrl(publishableKey) {
  const encoded = publishableKey.split("_")[2] ?? "";
  const host = Buffer.from(encoded, "base64").toString("utf8").replace(/\$$/, "");
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) fail("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY does not look like a Clerk key.");
  return `https://${host}`;
}

const newSecret = () => randomBytes(32).toString("hex");

// ---------------------------------------------------------------------------

step("Checking prerequisites");

const nodeMajor = Number(process.versions.node.split(".")[0]);
if (nodeMajor < 22) fail(`Node 22 or newer is required (found ${process.versions.node}).`);
ok(`Node ${process.versions.node}`);

if (run("docker", ["info"], { allowFail: true }).status !== 0) {
  fail("Docker is not running. Start Docker Desktop and run `npm run setup` again.");
}
ok("Docker is running");

const local = readEnvFile(".env.local");
const publishableKey = local.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ?? "";
if (!publishableKey.startsWith("pk_") || !(local.CLERK_SECRET_KEY ?? "").startsWith("sk_")) {
  fail(
    "Clerk keys are missing. Copy .env.example to .env.local and paste\n" +
      "  NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY and CLERK_SECRET_KEY from Clerk Dashboard > API keys.\n" +
      "  See README, step 1.",
  );
}
ok("Clerk keys found in .env.local");

// ---------------------------------------------------------------------------

step("Configuring Convex");

if (!local.CONVEX_DEPLOYMENT) {
  console.log("  No Convex deployment yet. Choose a local deployment when asked; no account is needed.\n");
  convex(["init"], { interactive: true });
}
ok("Convex project configured");

const clerkUrl = clerkFrontendApiUrl(publishableKey);
convex(["env", "set", "CLERK_FRONTEND_API_URL", clerkUrl]);
ok(`CLERK_FRONTEND_API_URL = ${clerkUrl}`);
convex(["env", "set", "N8N_WEBHOOK_BASE_URL", N8N_URL]);
ok(`N8N_WEBHOOK_BASE_URL = ${N8N_URL}`);

const secrets = {};
for (const [direction, name] of [
  ["outbound", "N8N_OUTBOUND_SECRET"],
  ["inbound", "N8N_INBOUND_SECRET"],
]) {
  const existing = convex(["env", "get", name], { allowFail: true });
  const current = existing.status === 0 ? existing.stdout.trim() : "";
  if (/^[0-9a-f]{64}$/.test(current)) {
    secrets[direction] = current;
    ok(`${name} already set, reusing it`);
  } else {
    secrets[direction] = newSecret();
    convex(["env", "set", name], { input: secrets[direction] });
    ok(`${name} generated and stored (not shown)`);
  }
}

// ---------------------------------------------------------------------------

step("Starting n8n and Mailpit");

if (existsSync("n8n/.env") && readEnvFile("n8n/.env").N8N_ENCRYPTION_KEY) {
  ok("n8n/.env exists, keeping its encryption key");
} else {
  writeFileSync(
    "n8n/.env",
    "# Generated by `npm run setup`. n8n encrypts stored credentials with this key:\n" +
      "# keep it, or the credentials become unreadable.\n" +
      `N8N_ENCRYPTION_KEY=${newSecret()}\n`,
    { mode: 0o600 },
  );
  ok("n8n/.env created with a new encryption key (mode 600, gitignored)");
}

run("docker", [...COMPOSE, "up", "-d"]);
await waitForN8n();
ok(`n8n is up at ${N8N_URL}, Mailpit at http://127.0.0.1:8025`);

// ---------------------------------------------------------------------------

step("Importing n8n credentials and workflows");

const credentials = [
  {
    ...CREDENTIALS.outbound,
    type: "jwtAuth",
    data: { keyType: "passphrase", algorithm: "HS256", secret: secrets.outbound },
  },
  {
    ...CREDENTIALS.inbound,
    type: "jwtAuth",
    data: { keyType: "passphrase", algorithm: "HS256", secret: secrets.inbound },
  },
  { ...CREDENTIALS.smtp, type: "smtp", data: { host: "mailpit", port: 1025, secure: false } },
];
// n8n encrypts plain credential data with N8N_ENCRYPTION_KEY on import.
// First n8n command on a fresh install: if it still collides with n8n's own
// startup, wait and try once more.
if (n8n(["import:credentials", "--input=/dev/stdin"], JSON.stringify(credentials), { allowFail: true }).status !== 0) {
  await new Promise((resolve) => setTimeout(resolve, 10_000));
  n8n(["import:credentials", "--input=/dev/stdin"], JSON.stringify(credentials));
}
ok("3 credentials imported (secrets sent on stdin, never written to disk)");

for (const name of WORKFLOWS) {
  const json = readFileSync(`n8n/workflows/${name}.json`, "utf8");
  const { id } = JSON.parse(json);
  n8n(["import:workflow", "--input=/dev/stdin"], json);
  n8n(["publish:workflow", `--id=${id}`]);
  ok(`${name} imported and published`);
}

// The running n8n only registers webhooks and schedules for published
// workflows when it starts.
run("docker", [...COMPOSE, "restart", "n8n"]);
await waitForN8n();

// n8n answers /healthz before it has registered the published workflows, and
// a busy machine can take a while. Poll until an unsigned call is refused
// (401 or 403). Anything else after a minute is a failure: 404 means the
// workflow is not live, 200 would mean it accepts unsigned calls.
const refused = (status) => status === 401 || status === 403;
let probe = 0;
for (let i = 0; i < 60 && !refused(probe); i++) {
  if (i > 0) await new Promise((resolve) => setTimeout(resolve, 1_000));
  try {
    probe = (await fetch(`${N8N_URL}/webhook/lendloop-request-event`, { method: "POST" })).status;
  } catch {
    probe = 0; // restarting
  }
}
if (probe === 404 || probe === 0) {
  fail("The request-notifications webhook is not live after a minute. Run `npm run setup` again, or check `npm run n8n:logs`.");
}
if (!refused(probe)) {
  fail(`The request-notifications webhook answered ${probe} to an unsigned call instead of refusing it. Check its authentication in n8n.`);
}
ok(`Webhook is live and refuses unsigned calls (${probe})`);

// ---------------------------------------------------------------------------

console.log(`
Setup complete. Next:

  1. npm run dev            starts Convex and the app (keep it running)
  2. open http://localhost:3000 and sign in
                            tip: an email like you+clerk_test@example.com
                            signs in with the code 424242, no real email needed
  3. npm run seed           adds demo neighbors, tools and requests, and makes you admin
  4. npm test               access control and data minimization (no services needed)
     npm run test:security  signed-request checks against Convex and n8n

Emails land in Mailpit: http://127.0.0.1:8025
n8n editor: ${N8N_URL} (create an owner account on first visit to look around)
`);
