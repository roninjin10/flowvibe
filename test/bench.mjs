import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { openSession } from "../src/session.mjs";
import { checkDiagnostics, invalid } from "./diagnostics.mjs";

console.log(process.version, process.platform, process.arch, "vibelang 0.0.16");
for (const cases of [invalid.slice(0, 1), invalid]) {
  const paths = cases.map(({ fileName }) => fileName);
  const start = performance.now();
  const r = spawnSync(
    process.execPath,
    ["bin/flowvibe.mjs", "check", ...paths],
    { encoding: "utf8" },
  );
  const elapsed = performance.now() - start;
  assert.ifError(r.error);
  assert.equal(r.status, 1, r.stderr);
  checkDiagnostics(r.stderr, cases);
  console.log("fresh CLI", paths.length, "files", Math.round(elapsed), "ms");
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
  for (const { fileName, line, codes } of invalid) {
    const source = readFileSync(fileName, "utf8");
    const before = performance.now();
    const items = await session.check({ fileName, source });
    const elapsed = performance.now() - before;
    for (const code of codes)
      assert.ok(
        items.some((item) => item.code === code && item.line === line),
        `${fileName}:${line} missing ${code} in ${JSON.stringify(items)}`,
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
    times[Math.floor(times.length / 2)].toFixed(1),
    "ms, max",
    times.at(-1).toFixed(1),
    "ms",
  );
} finally {
  session.close();
}
