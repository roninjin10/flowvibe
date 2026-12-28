import assert from "node:assert/strict";

const expected = {
  clock: [2, "EK5505"],
  random: [2, "EK5505"],
  global: [3, "EK5505"],
  loop: [2, "EK5506"],
  assign: [2, "EK5506"],
  cycle: [2, "EK5507", "FV1004"],
  boundary: [2, "EK2109"],
  tier: [1, "EK5801"],
  retry: [2, "FV1002", "EK5509"],
  key: [1, "FV1001"],
  unknown: [2, "FV1003"],
  type: [2, "TS2345"],
  outside: [4, "EK5502"],
  effect: [2, "EK5504"],
  duplicate: [2, "FV1005"],
};

export const invalid = Object.entries(expected).map(
  ([name, [line, ...codes]]) => ({
    fileName: `test/fixtures/bad-${name}.flow`,
    line,
    codes,
  }),
);

// Both native diagnostics and the lowerer's own diagnostics identify the input
// before the message. A code in a different file or the prose is not a match.
export function checkDiagnostics(log, cases) {
  const found = new Set();
  for (const row of log.split("\n")) {
    const hit =
      /^(.+\.flow)\((\d+),\d+\): (?:(?:error|warning) )?([A-Z]+\d+)\b/.exec(
        row,
      );
    if (hit) found.add(`${hit[1]}:${hit[2]} ${hit[3]}`);
  }
  for (const { fileName, line, codes } of cases) {
    for (const code of codes) {
      const key = `${fileName}:${line} ${code}`;
      assert.ok(found.has(key), `Missing ${key}\n${log}`);
    }
  }
}
