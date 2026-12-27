import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { analyze, lower } from "../src/compiler.mjs";

test("a non-null assertion before division keeps analysis running", () => {
  const source = (word) =>
    [
      "const half = (n?: number) => n! / 2",
      "export " + word + " Pay {",
      '  static readonly tier = "irreversible"',
      "  effect call(id: string): string!never { return id }",
      "}",
    ].join("\n");
  for (const word of ["task", "step"]) {
    const { code, diagnostics, plan } = analyze({ source: source(word) });
    assert.equal(code, source("task"));
    assert.deepEqual(
      plan.nodes.map((n) => n.name),
      ["Pay"],
    );
    assert.deepEqual(
      diagnostics.map((d) => d.code),
      ["FV1001"],
    );
  }
});

test("a prefix negation still precedes a regular expression", () => {
  const source =
    "const bad = (s: string) => !/[{]/.test(s)\nflow Job { effect call() { return 1 } }";
  const { diagnostics, plan } = analyze({ source });
  assert.deepEqual(diagnostics, []);
  assert.equal(plan.nodes[0]?.name, "Job");
});

test("an incomplete scan is reported", () => {
  const { diagnostics } = analyze({
    source: "const broken = 'open\nstep Job {\n}",
  });
  assert.deepEqual(
    diagnostics.map((d) => [d.code, d.line, d.column]),
    [["FV1006", 1, 16]],
  );
});

test("inspect keeps multiline keys and gate arguments", () => {
  const key = '(o: Order) =>\n    "charge:" + o.id';
  const gate =
    '(\n      "ship",\n      describe(o, (1 + 2)),\n      { timeout: "6 hours" }\n    )';
  const { plan, diagnostics } = analyze({
    source: [
      "step Charge {",
      '  tier = "irreversible"',
      "  idempotency = " + key + " // stable",
      "  effect call(o: Order): string!never { return o.id }",
      "}",
      "flow Ship {",
      "  effect call(o: Order) {",
      "    approval ok = " + gate + " // human",
      "    return ok",
      "  }",
      "}",
    ].join("\n"),
  });
  assert.deepEqual(diagnostics, []);
  assert.equal(plan.nodes[0].idempotency, key);
  assert.equal(plan.nodes[1].gates[0].target, gate);
});

test("Unicode line separators keep edits aligned", () => {
  for (const mark of ["\u2028", "\u2029"]) {
    const source =
      'const sep = "' + mark + '"\nflow Job { effect call() { return 1 } }';
    assert.equal(
      lower({ source }).code,
      source.replace("flow Job", "workflow Job"),
    );
  }
});

test("diagnostics use the exact file's column map", (t) => {
  const cwd = mkdtempSync("test/columns-");
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, "sub"));
  writeFileSync(join(cwd, "a.flow"), "export const a = {\n  b: 1,\n}\n");
  writeFileSync(
    join(cwd, "sub/a.flow"),
    "export function f() {\n  // line 2\n  const x: string = 1\n  return x\n}\n",
  );
  for (const paths of [
    ["a.flow", "sub/a.flow"],
    ["sub/a.flow", "a.flow"],
  ]) {
    const run = spawnSync(
      process.execPath,
      [resolve("bin/flowvibe.mjs"), "check", ...paths],
      { cwd, encoding: "utf8" },
    );
    assert.equal(run.status, 1, run.stderr);
    assert.match(run.stderr, /^sub\/a\.flow\(3,9\): error TS2322/m);
  }
});
