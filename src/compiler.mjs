import { tokenizer } from "acorn";

// Only tokens drive structure. Vibe owns expression grammar and typing.
function scan(source) {
  const lexer = tokenizer(source, {
    ecmaVersion: "latest",
    locations: true,
    sourceType: "module",
  });
  const tokens = [];
  let failure;
  for (;;) {
    let t;
    const operand = !lexer.exprAllowed;
    try {
      t = lexer.getToken();
    } catch (e) {
      if (source[lexer.pos] === "@") {
        lexer.pos++;
        continue;
      }
      failure = {
        line: e.loc.line,
        column: e.loc.column + 1,
        message: e.message.replace(/ \(\d+:\d+\)$/, ""),
      };
      break;
    }
    if (t.type.label === "eof") break;
    const s = source.slice(t.start, t.end);
    // Acorn reads TypeScript's postfix `!` as a prefix operator. Keep it in
    // operand position so a following slash is division, not a regex.
    if (
      operand &&
      t.type.prefix &&
      s === "!" &&
      tokens.at(-1)?.loc.end.line === t.loc.start.line
    )
      lexer.exprAllowed = false;
    tokens.push({
      ...t,
      s,
      line: t.loc.start.line,
      column: t.loc.start.column + 1,
      kind: t.type.label,
      // True while the expression still needs an operand. A trailing `>`
      // usually closes type arguments.
      open:
        /^\??\.$/.test(s) ||
        (t.type.beforeExpr && lexer.exprAllowed && !/^>+$/.test(s)),
    });
  }
  return { tokens, failure };
}
function rewrite(source, edits) {
  const segments = [];
  let offset = 0;
  // Split where Acorn and TypeScript count lines, keeping each terminator.
  const code = source
    .split(/(\n|\r(?!\n)|[\u2028\u2029])/)
    .map((text, index) => {
      if (index % 2) {
        offset += text.length;
        return text;
      }
      const line = index / 2 + 1;
      let out = "",
        pos = 0;
      function copy(to) {
        const length = to - pos;
        if (length)
          segments.push({
            source: { line, column: pos + 1, length },
            lowered: { line, column: out.length + 1, length },
          });
        out += text.slice(pos, to);
        pos = to;
      }
      for (const [t, replacement] of edits.get(line) ?? []) {
        copy(t.start - offset);
        out += replacement;
        pos = t.end - offset;
      }
      copy(text.length);
      offset += text.length;
      return out;
    })
    .join("");
  return { code, segments };
}

export function analyze({ source, fileName }) {
  const { tokens: ts, failure } = scan(source),
    edits = new Map(),
    diagnostics = [],
    nodes = [],
    signals = [],
    imports = new Set();
  const at = (i) => ts[i]?.s;
  const error = (code, t, message) =>
    diagnostics.push({ code, line: t.line, column: t.column, message });
  if (failure)
    error("FV1006", failure, "Cannot scan module: " + failure.message);
  function edit(t, value) {
    if (!edits.has(t.line)) edits.set(t.line, []);
    edits.get(t.line).push([t, value]);
  }
  // Last token of the expression, including continuations across lines.
  function expressionEnd(start) {
    let end = start,
      level = 0;
    for (; ts[end + 1]; end++) {
      const t = ts[end],
        n = ts[end + 1];
      if (["(", "[", "{", "${"].includes(t.kind)) level++;
      if ([")", "]", "}"].includes(t.kind)) level--;
      if (level > 0) continue;
      if ([";", ")", "]", "}"].includes(n.kind)) break;
      if (
        n.line !== t.loc.end.line &&
        !t.open &&
        n.type.binop == null &&
        ![".", "?.", "?", ":", ",", "=>", "(", "[", "`", "**"].includes(n.kind)
      )
        break;
    }
    return end;
  }
  function expression(start, end = expressionEnd(start)) {
    return ts[start] ? source.slice(ts[start].start, ts[end].end) : "";
  }
  function singleToken(start, end) {
    while (start < end && at(start) === "(" && at(end) === ")") {
      start++;
      end--;
    }
    return start === end ? ts[start] : undefined;
  }
  let depth = 0,
    node,
    compensationCall,
    parallel = 0,
    brackets = 0,
    parens = 0,
    parallelParens = 0;
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i];
    if (t.kind === "template" || t.kind === "invalidTemplate") continue;
    const s = t.s,
      n = ts[i + 1],
      first = ts[i - 1]?.line !== t.line || at(i - 1) === ";";
    const exported = at(i - 1) === "export" && ts[i - 1].line === t.line;
    if (!depth && s === "import" && at(i + 1) !== "(" && at(i + 1) !== ".") {
      // Each import specifier ends with the name bound in this module.
      let j = i + 1;
      if (ts[j]?.kind === "name" && [",", "from"].includes(at(j + 1))) {
        imports.add(at(j));
        j += 2;
      }
      if (at(j) === "*" && at(j + 1) === "as") imports.add(at(j + 2));
      if (at(j) === "{") {
        for (j++; ts[j] && at(j) !== "}"; j++) {
          if (ts[j].kind === "name" && [",", "}"].includes(at(j + 1)))
            imports.add(at(j));
        }
      }
    }
    if (
      !depth &&
      (first || exported) &&
      n?.kind === "name" &&
      n.line === t.line
    ) {
      if (
        ["step", "task", "flow", "workflow"].includes(s) &&
        at(i + 2) === "{"
      ) {
        const kind = ["step", "task"].includes(s) ? "task" : "workflow";
        if (s !== kind) edit(t, kind);
        node = {
          kind,
          name: n.s,
          line: t.line,
          column: n.column,
          exported,
          tier: kind === "task" ? "sealed" : undefined,
          calls: [],
          gates: [],
        };
        if (nodes.some((x) => x.name === n.s))
          error("FV1005", n, "Duplicate durable declaration " + n.s);
        nodes.push(node);
      } else if (s === "signal" && at(i + 2) === "=" && at(i + 3) === "(") {
        edit(t, (exported ? "" : "export ") + "const");
        edit(ts[i + 2], "= Experimental.Durable.signal");
        signals.push({ name: n.s, line: t.line, key: ts[i + 4]?.value });
      }
    }
    if (node?.kind === "task" && depth === 1) {
      const field = {
        tier: "tier",
        retry: "retryPolicy",
        idempotency: "idempotencyKey",
      }[s];
      const native = at(i - 2) === "static" && at(i - 1) === "readonly";
      if (n?.s === "=" && (native || (first && typeof field === "string"))) {
        const key = native ? s : field,
          start = i + 2,
          end = expressionEnd(start),
          v = singleToken(start, end);
        if (!native) edit(t, "static readonly " + key);
        if (key === "tier") {
          node.tier = v?.kind === "string" ? v.value : "dynamic";
        }
        if (
          key === "idempotencyKey" &&
          ts[start] &&
          !["undefined", "null"].includes(v?.s) &&
          v?.value !== ""
        ) {
          node.idempotency = expression(start, end);
        }
        if (key === "retryPolicy") {
          const retry = {};
          let uncertain = false;
          let level = 0,
            j = start;
          for (; ts[j] && at(start) === "{"; j++) {
            const kind = ts[j].kind;
            // Inspect only keys at the start of an outer object member.
            if (level === 1 && ["{", ","].includes(ts[j - 1].kind)) {
              if (kind === "..." || kind === "[") uncertain = true;
              if (
                at(j + 1) === ":" &&
                ts[j + 2]?.kind === "num" &&
                [",", "}"].includes(at(j + 3))
              )
                retry[ts[j].value] = ts[j + 2].value;
            }
            if (["{", "[", "(", "${"].includes(kind)) level++;
            if (["}", "]", ")"].includes(kind) && !--level) break;
          }
          node.retry = j === end ? retry : {};
          if (
            uncertain ||
            ![node.retry.maxAttempts, node.retry.expirationMs].some(
              (x) => Number.isSafeInteger(x) && x > 0,
            )
          )
            error(
              "FV1002",
              t,
              "Declare a positive literal maxAttempts or expirationMs",
            );
        }
      }
    }
    if (node?.kind === "workflow" && depth >= 2) {
      if (
        first &&
        n?.kind === "name" &&
        at(i + 2) === "=" &&
        ts[i + 2].line === t.line &&
        ["approval", "timer", "compensate"].includes(s)
      ) {
        if (s === "compensate") compensationCall = i + 3;
        edit(t, "const");
        edit(
          ts[i + 2],
          "= try" +
            {
              approval: " Experimental.Human.confirm",
              timer: " Experimental.Durable.sleep",
              compensate: "",
            }[s],
        );
        node.gates.push({
          kind: s,
          line: t.line,
          binding: n.s,
          target: expression(i + 3),
        });
      }
      if (s === "(") parens++;
      if (s === ")") parens--;
      if (s === "[" && at(i - 2) === "." && at(i - 3) === "try") {
        parallel = brackets + 1;
        parallelParens = parens;
      }
      if (s === "[") brackets++;
      if (s === "]" && brackets-- === parallel) parallel = 0;
      const direct =
        at(i - 1) === "try" ||
        i === compensationCall ||
        (parallel &&
          parallel === brackets &&
          parallelParens === parens &&
          ["[", ","].includes(at(i - 1)));
      if (
        direct &&
        t.kind === "name" &&
        (n?.s === "(" || (n?.s === "." && at(i + 2) === "child"))
      ) {
        node.calls.push({
          name: s,
          line: t.line,
          column: t.column,
          parallel: !!parallel,
        });
      }
      if (n?.s === "." && at(i + 2) === "wait" && at(i - 1) === "try")
        node.gates.push({ kind: "signal", line: t.line, target: s });
    }
    if (t.kind === "{" || t.kind === "$" + "{") depth++;
    if (t.kind === "}" && --depth === 0 && node) {
      if (
        (node.tier === "irreversible" || node.tier === "dynamic") &&
        !node.idempotency
      )
        error(
          "FV1001",
          node,
          "Irreversible step " + node.name + " needs idempotency",
        );
      node = undefined;
    }
  }
  const seen = new Set(),
    stack = new Set();
  function visit(node) {
    if (seen.has(node)) return;
    stack.add(node);
    for (const call of node.calls) {
      const target = nodes.find((x) => x.name === call.name);
      if (!target && !imports.has(call.name))
        error("FV1003", call, "Undeclared step " + call.name);
      else if (stack.has(target))
        error("FV1004", call, "Dependency cycle through " + call.name);
      else if (target) visit(target);
    }
    stack.delete(node);
    seen.add(node);
  }
  nodes.forEach(visit);
  return {
    ...rewrite(source, edits),
    diagnostics,
    plan: { fileName, nodes, signals },
  };
}
export function lower(input) {
  const { code, segments, diagnostics } = analyze(input);
  return { code, diagnostics, segments };
}
