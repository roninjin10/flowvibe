import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { lower, analyze } from "../src/compiler.mjs";
import { moduleFor, compile } from "../src/project.mjs";
import { spawnSync } from "node:child_process";
import { checkDiagnostics, invalid } from "./diagnostics.mjs";
const read = (p) => readFileSync(p, "utf8");
const files = readdirSync("examples")
  .filter((x) => x.endsWith(".flow"))
  .map((x) => "examples/" + x);

test("VIP-84 maps every copied span exactly", () => {
  for (const file of files) {
    const { source, code, segments } = moduleFor(file);
    const src = source.split("\n"),
      out = code.split("\n");
    assert.equal(src.length, out.length);
    const slice = (lines, x) =>
      lines[x.line - 1].slice(x.column - 1, x.column - 1 + x.length);
    for (const s of segments)
      assert.equal(slice(src, s.source), slice(out, s.lowered));
    assert.ok(existsSync("dist/" + file + ".d.vibe.ts"));
    const map = JSON.parse(read("dist/" + file + ".js.map"));
    assert.equal(map.sourcesContent[0], source);
    assert.ok(map.mappings.length);
  }
});
test("contextual words and trivia survive", () => {
  const source = [
    "const flow = 1",
    "const step = { signal: /step X {/ }",
    "/*",
    "flow Hidden {",
    "*/",
    "const msg = " + String.fromCharCode(96) + "",
    "step Text {",
    String.fromCharCode(96),
    "const timer = (approval: number) => approval",
    "const compensate = timer(1)",
  ].join("\r\n");
  assert.equal(lower({ source }).code, source);
  assert.deepEqual(analyze({ source }).plan.nodes, []);
});
test("plans show parallel calls, compensation and gates", () => {
  const plan = (name) =>
    moduleFor("examples/" + name + ".flow").plan.nodes.at(-1);
  assert.deepEqual(
    plan("order-fulfillment")
      .calls.filter((c) => c.parallel)
      .map((c) => c.name),
    ["Label", "Invoice"],
  );
  assert.deepEqual(
    plan("release-approval").gates.map((g) => g.kind),
    ["approval", "compensate"],
  );
  assert.deepEqual(
    plan("saas-onboarding").gates.map((g) => g.kind),
    ["timer", "signal"],
  );
});
test("negative fixtures, including promoted warnings and exact coordinates", () => {
  assert.throws(
    () => compile(invalid.map(({ fileName }) => fileName)),
    (e) => {
      checkDiagnostics(e.message, invalid);
      assert.match(e.message, /bad-type.flow\(2,9\): error TS2345/);
      return true;
    },
  );
  assert.throws(
    () => compile(["test/fixtures/bad-tier.flow"]),
    /warning EK5801/,
  );
});
test("CLI checks all examples", () => {
  const run = spawnSync(
    process.execPath,
    ["bin/flowvibe.mjs", "check", ...files],
    { encoding: "utf8" },
  );
  assert.equal(run.status, 0, run.stderr);
});

test("check indirect cycles, bounded retries and nested expressions", () => {
  const graph = analyze({
    source:
      "flow First { effect call() { return try Second() } }\nflow Second { effect call() { return try First() } }",
  });
  assert.ok(graph.diagnostics.some((d) => d.code === "FV1004"));
  const retry = (value) =>
    lower({
      source:
        "step Job {\n retry = " +
        value +
        "\n effect call(): string!never { return 'ok' }\n}",
    }).diagnostics.map((d) => d.code);
  assert.deepEqual(retry("{ expirationMs: 500 }"), []);
  assert.deepEqual(retry('{ initialMs: delays[0], "maxAttempts": 2 }'), []);
  for (const value of [
    "{ initialMs: fast ? maxAttempts : 1 }",
    "{ initialMs: delay(0, fast ? expirationMs : 500) }",
    "{ maxAttempts: -1 }",
    "{ maxAttempts: 0 }",
    "{ maxAttempts: 2, ...unbounded }",
    "{ nested: { maxAttempts: 1 } }",
    "{ maxAttempts: 3, actual: { maxAttempts: 0 } }.actual",
  ])
    assert.deepEqual(retry(value), ["FV1002"]);
  const nested = analyze({
    source:
      "step A { effect call(n: number): number!never {return n} }\nflow B { effect call() {return try.all [A(sum(1, other())), A(2)]} }",
  });
  assert.deepEqual(nested.diagnostics, []);
  assert.deepEqual(
    nested.plan.nodes[1].calls.map((x) => x.name),
    ["A", "A"],
  );
});

test("tier and idempotency checks use complete expressions", () => {
  const inspect = (fields) =>
    analyze({ source: "step Pay {\n  " + fields + "\n}" });
  const dynamic = inspect('tier = "irrevers" + "ible"');
  assert.equal(dynamic.plan.nodes[0].tier, "dynamic");
  assert.deepEqual(dynamic.diagnostics.map((d) => d.code), ["FV1001"]);
  for (const key of ["(null)", "((undefined))", '(/* empty */ "")']) {
    const result = inspect('tier = "irreversible"\n  idempotency = ' + key);
    assert.equal(result.plan.nodes[0].idempotency, undefined);
    assert.deepEqual(result.diagnostics.map((d) => d.code), ["FV1001"]);
  }
  const keyed = inspect('tier = ("irreversible")\n  idempotency = (id) => id');
  assert.deepEqual(keyed.diagnostics, []);
  assert.equal(keyed.plan.nodes[0].idempotency, "(id) => id");
  assert.deepEqual(inspect('tier = ("sealed")').diagnostics, []);
});

test("only compensation declarations introduce dependencies", () => {
  const inspect = (statement) =>
    analyze({
      source: `const ready = () => true
step Undo { effect call() { return 1 } }
flow Plan {
  effect call() {
    ${statement}
  }
}`,
    });
  const local = inspect("const compensate = !ready()");
  assert.deepEqual(local.diagnostics, []);
  assert.deepEqual(local.plan.nodes[1].calls, []);
  assert.deepEqual(local.plan.nodes[1].gates, []);
  const real = inspect("compensate undone = Undo()");
  assert.deepEqual(real.diagnostics, []);
  assert.deepEqual(real.plan.nodes[1].calls.map((c) => c.name), ["Undo"]);
  assert.equal(real.plan.nodes[1].gates[0].kind, "compensate");
});

test("native retryPolicy records maxAttempts and lowers unchanged", () => {
  const source = [
    "task Job {",
    "  static readonly retryPolicy = { maxAttempts: 3 }",
    "  effect call(): string!never { return 'ok' }",
    "}",
  ].join("\n");
  const { plan, diagnostics } = analyze({ source });
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(
    plan.nodes.map((x) => [x.name, x.retry]),
    [["Job", { maxAttempts: 3 }]],
  );
  assert.equal(lower({ source }).code, source);
});

test("lower explicitly and implicitly exported signals on one line", () => {
  const source = 'export signal Ready = ("ready"); signal Done = ("done")';
  assert.equal(
    lower({ source }).code,
    'export const Ready = Experimental.Durable.signal ("ready"); export const Done = Experimental.Durable.signal ("done")',
  );
});

test("step references use local import names", () => {
  const { diagnostics } = analyze({
    source: `import Default, { Charge as Pay, Refund } from "./billing.js"
flow Checkout {
  effect call() { return try.all [Default(), Pay(), Refund(), Charge()] }
}`,
  });
  assert.deepEqual(
    diagnostics.map(({ code, message }) => [code, message]),
    [["FV1003", "Undeclared step Charge"]],
  );
});

test("a partial or misattributed batch cannot qualify a benchmark", () => {
  const clock = "test/fixtures/bad-clock.flow(2,25): error EK5505: clock";
  const random = "test/fixtures/bad-random.flow(2,25): error EK5505: random";
  const both = invalid.filter(({ fileName }) =>
    /bad-(clock|random)\.flow$/.test(fileName),
  );
  assert.equal(both.length, 2);
  checkDiagnostics(clock + "\n" + random, both);
  for (const wrong of [
    "",
    random.replace("(2,", "(3,"),
    random.replace("error EK5505", "error EK55050: EK5505"),
  ]) {
    assert.throws(
      () => checkDiagnostics(clock + "\n" + wrong, both),
      /Missing .*bad-random\.flow:2 EK5505/,
    );
  }
});
