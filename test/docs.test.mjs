import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { lower } from "../src/compiler.mjs";

test("the documented .flow examples lower to VibeLang without diagnostics", () => {
  const examples = readdirSync("examples").filter(name => name.endsWith(".flow"));
  const guide = readFileSync("README.md", "utf8");
  for (const file of ["order-fulfillment.flow", "release-approval.flow", "saas-onboarding.flow"]) {
    assert.ok(guide.includes(file), "missing README example " + file);
    assert.ok(examples.includes(file), "missing example file " + file);
  }
  for (const name of examples) {
    const fileName = "examples/" + name;
    const source = readFileSync(fileName, "utf8");
    const result = lower({ fileName, source });
    assert.deepEqual(result.diagnostics, [], fileName);
    assert.ok(result.code.trim(), fileName);
    assert.notEqual(result.code, source, fileName);
  }
});

test("Docs: An irreversible payment step requires idempotency. The compiler reports `FV1001`.", () => {
  const fileName = "test/fixtures/bad-key.flow";
  const source = readFileSync(fileName, "utf8");
  const { diagnostics } = lower({ fileName, source });
  assert.ok(diagnostics.some(d => d.code === "FV1001" && d.line === 1),
    JSON.stringify(diagnostics));
});
