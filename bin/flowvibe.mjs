#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { compile, moduleFor } from "../src/project.mjs";
const usage =
  "flowvibe lower|inspect file.flow | check|build files... | run file.flow input-json --db db | approve db file.flow run-id gate yes|no | signal db file.flow run-id binding value-json | prompt";
const [command, ...args] = process.argv.slice(2);
const print = (obj) => console.log(JSON.stringify(obj));
try {
  if (!command || ["help", "--help"].includes(command)) console.log(usage);
  else if (command === "prompt")
    process.stdout.write(readFileSync(new URL("../SKILL.md", import.meta.url)));
  else if (["lower", "inspect"].includes(command) && args.length === 1) {
    const m = moduleFor(args[0]);
    if (command === "lower") process.stdout.write(m.code);
    else
      console.log(
        JSON.stringify({ ...m.plan, diagnostics: m.diagnostics }, null, 2),
      );
    if (m.diagnostics.length) {
      if (command === "lower") console.error(m.diagnostics);
      process.exitCode = 1;
    }
  } else if (["check", "build"].includes(command) && args.length)
    compile(args, command === "build");
  else if (["run", "approve", "signal"].includes(command)) {
    const start = command === "run";
    if (start ? args.length !== 4 || args[2] !== "--db" : args.length !== 5)
      throw Error(usage);
    const [db, file, id, name, raw] = start ? [args[3], args[0]] : args;
    const [m] = compile([file], true);
    const flows = m.plan.nodes.filter(
      (n) => n.exported && n.kind === "workflow",
    );
    if (flows.length !== 1)
      throw Error("Export exactly one workflow for the CLI");
    process.env.FLOWVIBE_DESTINATION ??= resolve(db) + ".destination.db";
    const mod = await import(
      pathToFileURL(resolve("dist", m.fileName + ".js"))
    );
    const { execute } = await import("../src/runner.mjs");
    const opts = { db, workflow: mod[flows[0].name], id, report: print };
    if (start) opts.input = JSON.parse(args[1]);
    else if (command === "approve") {
      if (!["yes", "no"].includes(raw)) throw Error(usage);
      opts.approval = name;
      opts.value = raw === "yes";
    } else {
      opts.signal = mod[name];
      opts.value = JSON.parse(raw);
    }
    print(await execute(opts));
  } else throw Error(usage);
} catch (e) {
  console.error(e.message || e);
  process.exitCode = 1;
}
