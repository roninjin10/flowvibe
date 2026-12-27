import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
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
  const order = {
    workflow: Fulfill,
    db,
    input: {
      order: { id: "review", sku: "book", cents: 500, address: "Main" },
    },
  };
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
