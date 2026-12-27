import test from "node:test";
import assert from "node:assert/strict";
import { lower } from "../src/compiler.mjs";
import { column } from "../src/project.mjs";

const breaks = ["\r", "\n", "\r\n", "\u2028", "\u2029"];

// Construct both texts and one source column per output code unit directly
// from the language forms. Never split the lowered text or consult its spans.
function line(parts) {
  let source = "";
  let code = "";
  const columns = [];
  for (const part of parts) {
    const copied = typeof part === "string";
    const [from, to] = copied ? [part, part] : part;
    for (let i = 0; i < to.length; i++) {
      columns.push(copied ? source.length + i + 1 : 1);
    }
    source += from;
    code += to;
  }
  return { source, code, columns };
}

function declaration(i, kind, padding, exported) {
  const prefix = padding + (exported ? "export " : "");
  if (kind === "signal") {
    return line([
      prefix,
      ["signal", exported ? "const" : "export const"],
      ` event${i} /*🚀*/ `,
      ["=", "= Experimental.Durable.signal"],
      ` ("event${i}", Payload)`,
    ]);
  }
  return line([
    prefix,
    [kind, kind === "flow" ? "workflow" : "task"],
    ` Job${i} { effect call() { return "🚀" } }`,
  ]);
}

function check(lines, separators, label) {
  const join = (key) =>
    lines.map((row, i) => row[key] + (separators[i] ?? "")).join("");
  const mod = lower({ source: join("source"), fileName: "columns.flow" });
  assert.deepEqual(mod.diagnostics, [], label);
  assert.equal(mod.code, join("code"), label);
  lines.forEach(({ columns }, i) => {
    columns.forEach((expected, j) => {
      assert.equal(
        column(mod, i + 1, j + 1),
        expected,
        `${label} at lowered line ${i + 1}, column ${j + 1}`,
      );
    });
  });
}

test("every ordered line-break pair preserves copied and generated columns", () => {
  for (const first of breaks) {
    for (const second of breaks) {
      for (const padding of ["", "/*🚀*/ "]) {
        for (const exported of [false, true]) {
          const lines = ["step", "signal", "flow"].map((kind, i) =>
            declaration(i, kind, padding, exported),
          );
          check(
            lines,
            [first, second],
            JSON.stringify({ first, second, padding, exported }),
          );
        }
      }
    }
  }
});

test("seeded mixed terminators preserve one-based UTF-16 columns", () => {
  const replay = process.env.COLUMN_SEED;
  const seeds =
    replay === undefined
      ? Array.from({ length: 256 }, (_, i) => i + 1)
      : [Number(replay)];
  for (const seed of seeds) {
    assert.ok(Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff);
    let state = Math.imul(seed, 0x9e3779b9) >>> 0;
    function draw(n) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor((state / 2 ** 32) * n);
    }
    const pick = (xs) => xs[draw(xs.length)];
    const lines = Array.from({ length: 3 + draw(10) }, (_, i) =>
      declaration(
        i,
        pick(["flow", "step", "signal"]),
        pick(["", "  ", "\t", "/*🚀*/ ", "/*𝒜🚀e\u0301*/\t"]),
        Boolean(draw(2)),
      ),
    );
    const separators = Array.from({ length: lines.length - 1 }, () =>
      pick(breaks),
    );
    check(
      lines,
      separators,
      `COLUMN_SEED=${seed} node --test test/columns.property.test.mjs`,
    );
  }
});
