import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs, {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { resolve, join } from "node:path";
import { compile } from "../src/project.mjs";

function cli(cwd, args, status = 0) {
  const run = spawnSync(
    process.execPath,
    [resolve("bin/flowvibe.mjs"), ...args],
    {
      cwd,
      timeout: 30000,
      encoding: "utf8",
    },
  );
  assert.ifError(run.error);
  assert.equal(run.status, status, args[0] + ": " + run.stdout + run.stderr);
  return run;
}

test("inspect emits JSON diagnostics while lower keeps them off the source stream", () => {
  const file = "test/fixtures/bad-key.flow";
  const inspect = cli(".", ["inspect", file], 1);
  assert.equal(inspect.stderr, "");
  const plan = JSON.parse(inspect.stdout);
  assert.equal(plan.fileName, file);
  assert.equal(plan.nodes[0].name, "Payment");
  assert.deepEqual(plan.diagnostics, [
    {
      code: "FV1001",
      line: 1,
      column: 6,
      message: "Irreversible step Payment needs idempotency",
    },
  ]);
  const lower = cli(".", ["lower", file], 1);
  assert.match(lower.stdout, /^task Payment \{/);
  assert.doesNotMatch(lower.stdout, /FV1001/);
  assert.match(lower.stderr, /FV1001/);
});

test("run rejects a missing --db flag before compiling", () => {
  const run = cli(".", ["run", "absent.flow", "{}", "--output", "file"], 1);
  assert.equal(run.stdout, "");
  assert.match(run.stderr, /run file.flow input-json --db db/);
});

test("approval and signal use the same run across processes and resolve the signal binding", (t) => {
  const cwd = mkdtempSync("test/cli-");
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const file = "review.flow";
  writeFileSync(
    join(cwd, file),
    `schema Reply { note: string }
signal answer = ("reviewed", Reply)
export flow Review {
  effect call(title: string) {
    approval ok = ("publish", title, { timeout: "6 hours" }) catch (error) => error.code
    const reply = try answer.wait()
    return (ok === false ? "declined: " : "accepted: ") + reply.note
  }
}
`,
  );
  const db = "runs.db";
  const start = ["run", file, '{"title":"Draft"}', "--db", db];
  const events = (args) =>
    cli(cwd, args)
      .stdout.trim()
      .split("\n")
      .map((line) => JSON.parse(line));
  const [started, gate] = events(start);
  const { id } = started;
  assert.ok(id);
  assert.equal(gate.id, id);
  assert.equal(gate.parked, "approval");
  assert.equal(gate.name, "publish");
  const approve = ["approve", db, file, id, "publish"];
  assert.match(cli(cwd, [...approve, "false"], 1).stderr, /yes\|no/);
  assert.deepEqual(events([...approve, "no"]), [{ id, delivered: "publish" }]);
  const wait = events(start).at(-1);
  assert.equal(wait.id, id);
  assert.equal(wait.parked, "event");
  assert.equal(wait.name, "reviewed");
  const signal = ["signal", db, file, id];
  const payload = '{"note":"revise"}';
  assert.match(
    cli(cwd, [...signal, "reviewed", payload], 1).stderr,
    /Expected open signal/,
  );
  assert.deepEqual(events([...signal, "answer", payload]), [
    { id, delivered: "reviewed" },
  ]);
  assert.deepEqual(events(start).at(-1), { id, result: "declined: revise" });
});

test("valid source can be inspected and lowered without an exported workflow, but cannot run", (t) => {
  const cwd = mkdtempSync("test/cli-");
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const file = "private.flow";
  writeFileSync(
    join(cwd, file),
    "flow Hidden { effect call() { return 1 } }\n",
  );
  const plan = JSON.parse(cli(cwd, ["inspect", file]).stdout);
  assert.deepEqual(plan.diagnostics, []);
  assert.equal(plan.nodes[0].exported, false);
  assert.equal(
    cli(cwd, ["lower", file]).stdout,
    "workflow Hidden { effect call() { return 1 } }\n",
  );
  const failed = cli(cwd, ["run", file, "{}", "--db", "private.db"], 1);
  assert.equal(failed.stdout, "");
  assert.match(failed.stderr, /Export exactly one workflow for the CLI/);
});

test("help, prompt and malformed commands work outside the project root", (t) => {
  const cwd = mkdtempSync("test/cli-");
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const help = cli(cwd, ["--help"]).stdout;
  assert.match(help, /run file\.flow input-json --db db/);
  assert.equal(cli(cwd, []).stdout, help);
  assert.equal(cli(cwd, ["prompt"]).stdout, readFileSync("SKILL.md", "utf8"));
  for (const args of [["build"], ["inspect"], ["approve", "db"], ["typo"]]) {
    const error = cli(cwd, args, 1);
    assert.equal(error.stdout, "");
    assert.equal(error.stderr, help);
  }
  assert.deepEqual(readdirSync(cwd), []);
});

test("check emits nothing and a failed build preserves the last good output", (t) => {
  const cwd = mkdtempSync("test/cli-");
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const file = "demo.flow";
  const input = join(cwd, file);
  const output = join(cwd, "dist", file + ".js");
  writeFileSync(input, "export flow Demo { effect call() { return 1 } }\n");
  cli(cwd, ["check", file]);
  assert.deepEqual(readdirSync(cwd), [file]);
  cli(cwd, ["build", file]);
  const good = readFileSync(output, "utf8");
  assert.match(good, /\bDemo\b/);
  assert.deepEqual(JSON.parse(readFileSync(output + ".map", "utf8")).sources, [
    "../demo.flow",
  ]);
  writeFileSync(input, "export flow Demo { effect call() { return 2 } }\n");
  const previous = process.cwd();
  const read = fs.readFileSync;
  const mock = t.mock.method(fs, "readFileSync", (path, ...args) =>
    String(path).endsWith(file + ".js.map") ? "{" : read(path, ...args),
  );
  try {
    process.chdir(cwd);
    assert.throws(() => compile([file], true), SyntaxError);
  } finally {
    process.chdir(previous);
    mock.mock.restore();
  }
  assert.equal(readFileSync(output, "utf8"), good);
  assert.deepEqual(readdirSync(cwd).sort(), [file, "dist"]);
  writeFileSync(input, readFileSync("test/fixtures/bad-key.flow"));
  const failed = cli(cwd, ["build", file], 1);
  assert.match(failed.stderr, /demo\.flow\(1,6\): FV1001/);
  assert.equal(readFileSync(output, "utf8"), good);
  assert.deepEqual(readdirSync(cwd).sort(), [file, "dist"]);
});
