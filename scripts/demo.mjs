#!/usr/bin/env node
// Lets you play the other side: Alice and Bob, the demo neighbors, answer your
// requests and take their tools back.
//
//   npm run demo:approve   a neighbor approves your newest pending request
//   npm run demo:decline   a neighbor declines it
//   npm run demo:return    a neighbor marks a tool you borrowed as returned
//
// Demo neighbors cannot sign in to Clerk, so this calls the app's ordinary
// public functions through the Convex CLI with their identity (`--identity`).
// That is the same path, and the same access checks, as a signed-in user:
// nothing here can do what Alice or Bob could not do in the app.
import { execFileSync } from "node:child_process";

const NEIGHBORS = [
  { key: "alice", name: "Alice Chen" },
  { key: "bob", name: "Bob Lin" },
];
const ACTIONS = {
  approve: { past: "approved", needs: "a pending request" },
  decline: { past: "declined", needs: "a pending request" },
  return: { past: "marked as returned", needs: "a tool you have on loan" },
};

const action = process.argv[2];
if (!ACTIONS[action]) {
  console.error("Usage: npm run demo:approve | demo:decline | demo:return");
  process.exit(2);
}

/** Runs a public Convex function as a demo neighbor and returns its JSON result. */
function runAs(neighbor, fn, args = {}) {
  const identity = { tokenIdentifier: `seed|${neighbor.key}`, issuer: "seed", subject: neighbor.key, name: neighbor.name };
  try {
    // Piped output (not a terminal) makes the CLI print JSON.
    const out = execFileSync(
      "npx",
      ["convex", "run", fn, JSON.stringify(args), "--identity", JSON.stringify(identity)],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    return out.trim() ? JSON.parse(out) : null;
  } catch (err) {
    const detail = (err.stderr || err.message || "").toString().trim().split("\n").slice(-3).join("\n");
    console.error(`${neighbor.name} could not run ${fn}:\n${detail}`);
    console.error("\nIs `npm run dev` running, and has `npm run seed` been run?");
    process.exit(1);
  }
}

// What each neighbor sees in Incoming requests, newest first.
const candidates = [];
for (const neighbor of NEIGHBORS) {
  for (const row of runAs(neighbor, "requests:listIncoming") ?? []) {
    const fits = action === "return" ? row.loan?.status === "active" : row.status === "pending";
    if (fits) candidates.push({ neighbor, row });
  }
}
candidates.sort((a, b) => b.row.createdAt - a.row.createdAt);
const pick = candidates[0];
if (!pick) {
  console.log(`Nothing to do: Alice and Bob have ${ACTIONS[action].needs} from no one.`);
  console.log(action === "return" ? "Borrow one of their tools and get it approved first." : "Request one of their tools first.");
  process.exit(0);
}

const { neighbor, row } = pick;
if (action === "return") runAs(neighbor, "loans:markReturned", { loanId: row.loan._id });
else runAs(neighbor, `requests:${action}`, { requestId: row._id });

if (action === "return") {
  console.log(`${neighbor.name} marked the ${row.toolName} as returned (lent to ${row.otherPartyName}, due ${row.loan.dueDate}).`);
  console.log("See My requests in the app.");
} else {
  console.log(
    `${neighbor.name} ${ACTIONS[action].past} ${row.otherPartyName}'s request for the ${row.toolName} ` +
      `(${row.startDate} to ${row.endDate}).`,
  );
  console.log("See My requests in the app, and the email in Mailpit: http://127.0.0.1:8025");
}
