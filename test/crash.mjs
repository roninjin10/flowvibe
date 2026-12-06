import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { DatabaseSync } from "node:sqlite";

const dir = mkdtempSync(join(tmpdir(), "fv-")),
  db = join(dir, "runs.db"),
  dest = db + ".destination.db";
const release = "examples/release-approval.flow",
  saas = "examples/saas-onboarding.flow",
  order = "examples/order-fulfillment.flow";
function query(file, sql, ...args) {
  const conn = new DatabaseSync(file, { readOnly: true });
  try {
    return conn.prepare(sql).all(...args);
  } finally {
    conn.close();
  }
}
const attempts = (key) =>
  query(dest, "SELECT key FROM attempts WHERE key=?", key).length;
function command(args, barrier, expected = 0) {
  return new Promise((resolve, reject) => {
    const env = {
      ...process.env,
      FLOWVIBE_DESTINATION: dest,
      FLOWVIBE_BARRIER: barrier ?? "",
    };
    const child = spawn(
      process.execPath,
      [
        ...(barrier ? ["--import", "./test/hold.mjs"] : []),
        "bin/flowvibe.mjs",
        ...args,
      ],
      { env },
    );
    let out = "",
      err = "",
      matched = false;
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(Error("timeout " + out + err));
    }, 30000);
    child.stdout.on("data", (chunk) => {
      out += chunk;
      if (barrier && !matched && out.includes(barrier)) {
        matched = true;
        child.kill("SIGKILL");
      }
    });
    child.stderr.on("data", (chunk) => (err += chunk));
    child.on("error", reject);
    child.on("close", (code, signal) => {
      clearTimeout(timeout);
      console.log(
        "pid",
        child.pid,
        args[0],
        signal ?? code,
        out.trim() || err.trim(),
      );
      try {
        if (barrier) {
          assert.ok(matched, out + err);
          assert.equal(signal, "SIGKILL");
        } else assert.equal(code, expected, out + err);
        resolve(out);
      } catch (e) {
        reject(e);
      }
    });
  });
}
const run = (file, input) => ["run", file, JSON.stringify(input), "--db", db];
const id = (out) => JSON.parse(out.split("\n")[0]).id;
const last = (out) => JSON.parse(out.trim().split("\n").at(-1));
function suspended(runId) {
  const [row] = query(db, "SELECT status FROM durable_runs WHERE run=?", runId);
  assert.equal(row.status, "suspended");
}
try {
  const trial = run(saas, { tenant: "north", delayMs: 2500 });
  const first = await command(trial, '"timer":');
  suspended(id(first));
  const second = await command(trial);
  assert.equal(id(second), id(first));
  assert.equal(last(second).name, "engagement");
  assert.equal(attempts("provision:north"), 1);
  const events = query(
    db,
    "SELECT * FROM durable_journal WHERE run=?",
    id(first),
  );
  console.log("timer journal", events.map((e) => e.event_type).join(" "));
  assert.equal(
    events.filter((e) => e.event_type === "ClockScheduled").length,
    1,
  );
  const send = ["signal", db, saas, id(first), "engagement"];
  await command([...send, '{"activated":"no"}'], undefined, 1);
  await command([...send, '{"activated":false}']);
  assert.equal(last(await command(trial)).result, "reminded");
  assert.equal(attempts("provision:north"), 1);
  console.log("PASS timer retained one schedule and one provisioning attempt");

  const ship = run(release, {
    request: { version: "v1", bundle: "export default 1", healthy: false },
  });
  const parked = await command(ship, '"parked":"approval"');
  suspended(id(parked));
  const answer = ["approve", db, release, id(parked), "ship", "yes"];
  const delivered = await command(answer);
  assert.equal(last(delivered).delivered, "ship");
  const finished = await command(ship);
  assert.equal(id(finished), id(parked));
  assert.doesNotMatch(delivered + finished, /building v1/);
  assert.equal(last(finished).result, "rollback:deploy:v1");
  assert.equal(attempts("deploy:v1"), 1);
  assert.equal(attempts("rollback:deploy:v1"), 1);
  await command(answer, undefined, 1);
  console.log("PASS approval, independent answer, replay and compensation");

  const purchase = run(order, {
    order: { id: "o1", sku: "A", cents: 1999, address: "42 Elm" },
  });
  const charged = await command(purchase, '"key":"charge:o1"');
  assert.equal(attempts("charge:o1"), 1);
  const resumed = await command(purchase);
  assert.equal(id(charged), id(resumed));
  assert.match(resumed, /"delivery":"duplicate"/);
  assert.equal(last(resumed).name, "carrier");
  await command([
    "signal",
    db,
    order,
    id(resumed),
    "carrier",
    '{"tracking":"C123","accepted":true}',
  ]);
  assert.equal(last(await command(purchase)).result, "ship:o1");
  assert.equal(attempts("reserve:o1"), 1);
  assert.equal(attempts("charge:o1"), 2);
  assert.equal(attempts("ship:o1"), 1);
  const receipts = query(dest, "SELECT * FROM receipts WHERE key='charge:o1'");
  assert.equal(receipts.length, 1);
  assert.equal(JSON.parse(receipts[0].payload).cents, 1999);
  console.log("PASS charge:o1 two attempts, one receipt", receipts[0].payload);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
