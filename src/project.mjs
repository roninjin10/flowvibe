import fs from "node:fs";
import { resolve, relative, join, dirname } from "node:path";
import { findBinary } from "vibelang/binary";
import { spawnSync } from "node:child_process";
import { eachMapping, TraceMap } from "@jridgewell/trace-mapping";
import {
  GenMapping,
  addMapping,
  setSourceContent,
  toEncodedMap,
} from "@jridgewell/gen-mapping";
import { analyze } from "./compiler.mjs";
const read = (p) => fs.readFileSync(p, "utf8");
export function moduleFor(path) {
  const fileName = relative(".", resolve(path));
  if (!fileName.endsWith(".flow") || fileName.startsWith("../"))
    throw Error("Expected project .flow path " + path);
  const source = read(fileName);
  return { fileName, source, ...analyze({ source, fileName }) };
}
export function column(mod, line, col) {
  const seg = mod.segments.find(
    ({ lowered: x }) =>
      x.line === line && col >= x.column && col < x.column + x.length,
  );
  return seg ? seg.source.column + col - seg.lowered.column : 1;
}
function compose(mod, out) {
  const base = join(out, mod.fileName);
  fs.copyFileSync(base + ".d.ts", base + ".d.vibe.ts");
  const path = base + ".js.map",
    map = JSON.parse(read(path)),
    gen = new GenMapping({ file: map.file });
  // Resolve sources relative to the published map, not the staging directory.
  const source = relative(join("dist", dirname(mod.fileName)), mod.fileName);
  setSourceContent(gen, source, mod.source);
  eachMapping(
    new TraceMap(map),
    ({ generatedLine, generatedColumn, originalLine, originalColumn }) => {
      if (originalLine)
        addMapping(gen, {
          source,
          generated: { line: generatedLine, column: generatedColumn },
          original: {
            line: originalLine,
            column: column(mod, originalLine, originalColumn + 1) - 1,
          },
        });
    },
  );
  fs.writeFileSync(path, JSON.stringify(toEncodedMap(gen)));
}
export function compile(paths, emit = false) {
  const mods = paths.map(moduleFor);
  const errors = mods.flatMap((m) =>
    m.diagnostics.map(
      (d) =>
        m.fileName +
        "(" +
        d.line +
        "," +
        d.column +
        "): " +
        d.code +
        " " +
        d.message,
    ),
  );
  // Keep config and files under the same physical root even for a symlinked cwd.
  const dir = fs.mkdtempSync(".flowvibe-"),
    config = resolve(dir, "tsconfig.json");
  try {
    const files = mods.map((m) => {
      const p = resolve(dir, m.fileName + ".vibe");
      fs.mkdirSync(dirname(p), { recursive: true });
      fs.writeFileSync(p, m.code);
      return p;
    });
    const { compilerOptions, vibe } = JSON.parse(
      read(new URL("../tsconfig.json", import.meta.url)),
    );
    fs.writeFileSync(
      config,
      JSON.stringify({
        compilerOptions: { ...compilerOptions, outDir: resolve(dir, "out") },
        vibe: { ...vibe, sidecarDir: "types" },
        files,
      }),
    );
    const binary = findBinary();
    const run = spawnSync(
      binary,
      [
        "-p",
        config,
        "--pretty",
        "false",
        ...(emit && !errors.length ? [] : ["--noEmit"]),
      ],
      { encoding: "utf8" },
    );
    if (run.error) throw run.error;
    const log = (run.stdout + run.stderr)
      .replaceAll(dir + "/", "")
      .replace(/([^\n]+?\.flow)\.vibe\((\d+),(\d+)\)/g, (_, p, l, c) => {
        const m = mods.find((m) => resolve(p) === resolve(m.fileName));
        return p + "(" + l + "," + (m ? column(m, +l, +c) : c) + ")";
      })
      .trim();
    if (
      run.status !== 0 ||
      /warning EK(?:5509|5801)/.test(log) ||
      errors.length
    )
      throw Error([...errors, log].filter(Boolean).join("\n") || "vibe failed");
    if (log) console.error(log);
    if (emit) {
      const out = join(dir, "out");
      for (const mod of mods) compose(mod, out);
      fs.cpSync(out, "dist", { recursive: true });
    }
    return mods;
  } finally {
    fs.rmSync(dir, { force: true, recursive: true });
  }
}
