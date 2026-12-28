import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { execute } from "flowvibe";
import { deliver } from "flowvibe/destination";
import { Release } from "../dist/examples/release-approval.flow.js";
import { Onboard, engagement } from "../dist/examples/saas-onboarding.flow.js";
import { Fulfill, carrier } from "../dist/examples/order-fulfillment.flow.js";

test("declines, failed smoke checks, activation and carrier exceptions", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "branches-"));
  const db = join(dir, "runs.db");
  const dest = (process.env.FLOWVIBE_DESTINATION = join(dir, "provider.db"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const order = {
    workflow: Fulfill,
    db,
    input: {
      order: { id: "review", sku: "book", cents: 500, address: "Main" },
    },
  };
  const value = { tracking: "C123", accepted: true };
  for (const delivery of [
    { id: "", signal: carrier, value },
    { signal: carrier, value },
    { approval: "ship", value: true },
  ])
    await assert.rejects(
      execute({ ...order, ...delivery }),
      /Expected a nonempty delivery run id/,
    );
  assert.equal(existsSync(dest), false, "no destination receipts created");
  const ship = {
    workflow: Release,
    db,
    input: {
      request: {
        version: "decline",
        bundle: "export default 1",
        healthy: true,
      },
    },
  };
  await assert.rejects(
    execute({ ...ship, input: { request: { version: "missing" } } }),
    /Missing key/,
  );
  const gate = await execute(ship);
  assert.equal(gate.name, "ship");
  await execute({
    workflow: Release,
    db,
    id: gate.id,
    approval: "ship",
    value: false,
  });
  assert.equal((await execute(ship)).result, "declined");
  const smoke = {
    ...ship,
    input: { request: { version: "smoke", bundle: "broken", healthy: true } },
  };
  assert.equal((await execute(smoke)).result, "smoke failed");
  const trial = {
    workflow: Onboard,
    db,
    input: { tenant: "active", delayMs: 10 },
  };
  const wait = await execute(trial);
  await execute({
    workflow: Onboard,
    db,
    id: wait.id,
    signal: engagement,
    value: { activated: true },
  });
  assert.equal((await execute(trial)).result, "activated");
  const pickup = await execute(order);
  // Reject a malformed payload without consuming the pending carrier wait.
  await assert.rejects(
    execute({
      workflow: Fulfill,
      db,
      id: pickup.id,
      signal: carrier,
      value: { accepted: false },
    }),
    /Missing key/,
  );
  await execute({
    workflow: Fulfill,
    db,
    id: pickup.id,
    signal: carrier,
    value: { tracking: "", accepted: false },
  });
  assert.equal((await execute(order)).result, "manual review");
  const conn = new DatabaseSync(dest, { readOnly: true });
  try {
    assert.deepEqual(
      conn
        .prepare("select key from receipts order by key")
        .all()
        .map((r) => r.key),
      ["charge:review", "provision:active", "reserve:review"],
    );
    assert.throws(
      () => deliver("charge:review", "different amount"),
      /conflict/,
    );
  } finally {
    conn.close();
  }
});

test(
  "a replay after the approval deadline resumes the timeout",
  { timeout: 5000 },
  async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "deadline-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const opts = {
      workflow: Release,
      db: join(dir, "runs.db"),
      input: {
        request: {
          version: "expiry",
          bundle: "export default 1",
          healthy: true,
        },
      },
    };
    const parked = await execute(opts);
    assert.equal(parked.parked, "approval");
    // Resume beyond the six-hour deadline without sleeping.
    const now = Date.now;
    t.mock.method(Date, "now", () => now() + 7 * 60 * 60 * 1000);
    await assert.rejects(
      execute({ ...opts, id: parked.id, approval: "ship", value: true }),
      /Expected open approval/,
    );
    assert.deepEqual(await execute(opts), { id: parked.id, result: "timeout" });
  },
);
