import test from "node:test";
import assert from "node:assert/strict";
import { analyze } from "../src/compiler.mjs";

const replay = process.env.FLOWVIBE_SEED;
const seeds =
  replay === undefined
    ? Array.from({ length: 100 }, (_, i) => 24301 + i)
    : [Number(replay)];
const marks = ["\n", "\r\n", "\r", "\u2028", "\u2029"];
const breaks = /\r\n|[\n\r\u2028\u2029]/g;
const body = "  effect call(id: string): string!never { return id }";
const words = {
  step: "task",
  flow: "workflow",
  tier: "static readonly tier",
  retry: "static readonly retryPolicy",
  idempotency: "static readonly idempotencyKey",
};

function generator(seed) {
  const next = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  };
  const pick = (xs) => xs[Math.floor(next() * xs.length)];
  const shuffle = (xs) =>
    xs
      .map((x) => [next(), x])
      .sort((a, b) => a[0] - b[0])
      .map(([, x]) => x);
  return { pick, shuffle };
}
// `<FV1234>` marks where a diagnostic belongs, independently of the compiler.
function locate(marked) {
  const expected = [];
  const lines = marked.map((text, i) =>
    text.replace(/<(FV\d+)>/, (_, code, offset) => {
      expected.push({ code, line: i + 1, column: offset + 1 });
      return "";
    }),
  );
  return { lines, expected };
}
const join = (lines, mark) =>
  lines.map((x, i) => (i ? mark() : "") + x).join("");
const locations = ({ diagnostics }) =>
  diagnostics
    .map(({ code, line, column }) => ({ code, line, column }))
    .sort((a, b) => a.line - b.line || a.column - b.column);
function check(seed, source, run) {
  try {
    run();
  } catch (cause) {
    const command = `FLOWVIBE_SEED=${seed} node --test test/locations.test.mjs`;
    throw new Error(
      `Replay: ${command}\nSource: ${JSON.stringify(source)}\n${cause.message}`,
      { cause },
    );
  }
}

// Each member carries the literal it declares at the top level, if any.
function retryStep({ pick, shuffle }) {
  const attempts = pick([
    [],
    ["maxAttempts: 3", { maxAttempts: 3 }],
    ['"maxAttempts": 0x10', { maxAttempts: 16 }],
    ["maxAttempts /* tries */ : 1_000", { maxAttempts: 1000 }],
    ["maxAttempts: 0", { maxAttempts: 0 }],
    ["maxAttempts: -2"],
    ["maxAttempts: 2 * limit"],
  ]);
  const expiry = pick([
    [],
    [],
    ["expirationMs: 500", { expirationMs: 500 }],
    ["expirationMs: 0", { expirationMs: 0 }],
    ["expirationMs: limit"],
  ]);
  const open = pick([[], [], [], ["...defaults"], ['["maxAttempts"]: 2']]);
  const decoys = shuffle([
    ["initialMs: 25", { initialMs: 25 }],
    ["nested: { maxAttempts: 4, expirationMs: 9 }"],
    ["delays: [1, { maxAttempts: 5 }]"],
    ["note: 'maxAttempts: 6'"],
    ["pause: wait(0, fast ? expirationMs : 7)"],
    ["label: `${{ maxAttempts: 8 }.maxAttempts}, maxAttempts: 9`"],
  ]).slice(0, pick([1, 2, 3]));
  const members = shuffle(
    [attempts, expiry, open, ...decoys].filter(([text]) => text),
  );
  const literals = Object.assign({}, ...members.map(([, value]) => value));
  const bounded =
    !open.length && (literals.maxAttempts > 0 || literals.expirationMs > 0);
  const object = members
    .map(([text]) => text)
    .reduce(
      (all, text) =>
        all + pick([", ", ",\n    ", ", // maxAttempts: 7\n    "]) + text,
    );
  const [head, name] = pick([
    ["  ", "retry"],
    ['  tier = "sealed"; ', "retry"],
    ["  static readonly ", "retryPolicy"],
  ]);
  const field = `${head}${bounded ? "" : "<FV1002>"}${name} = {`;
  const text = `${field}${pick([" ", "\n    "])}${object}${pick(["", ","])} }`;
  return { literals, lines: ["step Retry {", ...text.split("\n"), body, "}"] };
}

function moduleLines(random, broken) {
  const { pick, shuffle } = random;
  const pad = () => pick(["", "  ", "\t", "/* é😀 */ "]);
  const blocks = shuffle([
    [
      `${pad()}step <FV1001>Pay {`,
      `  tier = ${pick(['"irreversible"', "risk"])}`,
      pick(["  idempotency = null", "  // idempotency = id"]),
      body,
      "}",
    ],
    [
      `${pad()}export step Keyed {`,
      '  tier = "irreversible"',
      "  idempotency = (id: string) =>",
      '    "pay:" + id',
      body,
      "}",
    ],
    retryStep(random).lines,
    ["step Twice {", body, "}", `${pad()}task <FV1005>Twice {`, body, "}"],
    [
      "flow Ping {",
      "  effect call() { return try Pong() }",
      "}",
      "flow Pong {",
      `  effect call() { ${pad()}return try <FV1004>Ping() }`,
      "}",
    ],
    [
      `${pad()}flow Plan {`,
      "  effect call() {",
      "    const pair = try.all [",
      `      Keyed("a"), ${pad()}<FV1003>Missing("b"),`,
      "    ]",
      "    return pair",
      "  }",
      "}",
    ],
    ["const text = `flow Ghost {", "  ${1 + 1} step Ghost {`"],
    ["/* step Ghost {", "flow Ghost { */", "// signal Ghost = ("],
  ]).flat();
  if (broken)
    blocks.push(`${pad()}const broken = <FV1006>${pick(['"open', "/* open"])}`);
  return blocks;
}

// Rebuild the lowered lines from copied segments and the contextual words.
function rebuild(lines, segments) {
  return lines.map((text, i) => {
    let pos = 0,
      out = "";
    const gap = (to) => {
      if (to <= pos) return;
      const word = text.slice(pos, to);
      assert.ok(Object.hasOwn(words, word), `Unmapped source: ${word}`);
      out += words[word];
    };
    for (const { source, lowered } of segments) {
      if (source.line !== i + 1) continue;
      const start = source.column - 1;
      gap(start);
      assert.deepEqual(lowered, {
        line: i + 1,
        column: out.length + 1,
        length: source.length,
      });
      pos = start + source.length;
      out += text.slice(start, pos);
    }
    gap(text.length);
    return out;
  });
}

test("retry bounds come only from literal top-level members", () => {
  for (const seed of seeds) {
    const random = generator(seed);
    const { literals, lines: marked } = retryStep(random);
    const { lines, expected } = locate(marked);
    const source = join(lines, () => random.pick(marks));
    check(seed, source, () => {
      const result = analyze({ source });
      assert.deepEqual(result.plan.nodes[0].retry, literals);
      assert.deepEqual(locations(result), expected);
    });
  }
});

test("line endings never move diagnostics, plans or copied source", () => {
  const plan = ({ plan }) =>
    plan.nodes.map((node) => ({
      ...node,
      idempotency: node.idempotency?.replace(breaks, "\n"),
    }));
  for (const seed of seeds) {
    const random = generator(seed);
    const { lines, expected } = locate(moduleLines(random, seed % 2 === 0));
    const baseline = plan(analyze({ source: lines.join("\n") }));
    const mixed = () => random.pick(marks);
    for (const mark of [...marks.map((x) => () => x), mixed]) {
      const source = join(lines, mark);
      check(seed, source, () => {
        const result = analyze({ source });
        assert.deepEqual(locations(result), expected);
        assert.deepEqual(plan(result), baseline);
        assert.deepEqual(result.code.match(breaks), source.match(breaks));
        assert.deepEqual(
          rebuild(lines, result.segments),
          result.code.split(breaks),
        );
      });
    }
  }
});
