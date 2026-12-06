import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { openSession } from "../src/session.mjs";

const expected = {
  clock: "EK5505",
  random: "EK5505",
  global: "EK5505",
  loop: "EK5506",
  assign: "EK5506",
  cycle: "EK5507",
  boundary: "EK2109",
  tier: "EK5801",
  retry: "EK5509",
  key: "FV1001",
  unknown: "FV1003",
  type: "TS2345",
  outside: "EK5502",
  effect: "EK5504",
  duplicate: "FV1005",
};
const files = Object.keys(expected).map(
  (k) => "test/fixtures/bad-" + k + ".flow",
);
console.log(process.version, process.platform, process.arch, "vibelang 0.0.16");
for (const paths of [[files[0]], files]) {
  const start = performance.now();
  const r = spawnSync(
    process.execPath,
    ["bin/flowvibe.mjs", "check", ...paths],
    { encoding: "utf8" },
  );
  assert.equal(r.status, 1);
  assert.match(r.stderr, /EK5505/);
  console.log(
    "fresh CLI",
    paths.length,
    "files",
    Math.round(performance.now() - start),
    "ms",
  );
}
const start = performance.now();
const session = await openSession();
try {
  const good = {
    fileName: "good.flow",
    source: "export flow Good {\n effect call() { return 1 }\n}",
  };
  assert.deepEqual(await session.check(good), []);
  console.log(
    "LSP startup through first valid check",
    Math.round(performance.now() - start),
    "ms",
  );
  const times = [];
  for (const [k, code] of Object.entries(expected)) {
    const fileName = "test/fixtures/bad-" + k + ".flow",
      source = readFileSync(fileName, "utf8");
    const before = performance.now();
    const items = await session.check({ fileName, source });
    const elapsed = performance.now() - before;
    assert.ok(
      items.some((item) => item.code === code),
      JSON.stringify(items),
    );
    console.log(
      fileName,
      items.map((d) => d.code + "@" + d.line).join(","),
      elapsed.toFixed(1),
      "ms",
    );
    times.push(elapsed);
  }
  assert.deepEqual(await session.check(good), []);
  times.sort((a, b) => a - b);
  console.log(
    "warm edits median",
    times[7].toFixed(1),
    "ms, max",
    times.at(-1).toFixed(1),
    "ms",
  );
} finally {
  session.close();
}
