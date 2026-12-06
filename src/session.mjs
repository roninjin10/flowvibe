import { findBinary } from "vibelang/binary";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";
import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { column } from "./project.mjs";
import { lower } from "./compiler.mjs";

// One document per session. The caller serializes edits and closes the
// session after use. The LSP owns the incremental compiler graph.
export async function openSession() {
  const dir = resolve(mkdtempSync(".flowvibe-bench-"));
  const file = dir + "/edit.vibe",
    uri = pathToFileURL(file).href;
  writeFileSync(
    dir + "/tsconfig.json",
    JSON.stringify({
      compilerOptions: {
        module: "NodeNext",
        target: "ES2022",
        strict: true,
        skipLibCheck: true,
        types: [],
      },
      include: ["*.vibe"],
      vibe: { experimental: ["builtins"] },
    }),
  );
  writeFileSync(file, "export workflow Tick { effect call(){return 1} }");
  const p = spawn(findBinary(), ["--lsp", "--stdio"], {
    cwd: dir,
    stdio: ["pipe", "pipe", "inherit"],
  });
  let buf = Buffer.alloc(0),
    id = 0;
  const pending = new Map();
  function send(packet) {
    const data = JSON.stringify({ jsonrpc: "2.0", ...packet });
    p.stdin.write(
      "Content-Length: " + Buffer.byteLength(data) + "\r\n\r\n" + data,
    );
  }
  function request(method, params) {
    return new Promise((resolve, reject) => {
      pending.set(++id, { resolve, reject });
      send({ method, params, id });
    });
  }
  p.stdout.on("data", (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      const end = buf.indexOf("\r\n\r\n");
      if (end === -1) return;
      const size = Number(
        buf
          .subarray(0, end)
          .toString()
          .match(/Content-Length: (\d+)/i)[1],
      );
      if (buf.length < end + 4 + size) return;
      const msg = JSON.parse(buf.subarray(end + 4, end + 4 + size));
      buf = buf.subarray(end + 4 + size);
      if (msg.method) {
        if (msg.id != null) send({ id: msg.id, result: null });
        continue;
      }
      const cb = pending.get(msg.id);
      if (cb) {
        pending.delete(msg.id);
        if (msg.error) cb.reject(Error(JSON.stringify(msg.error)));
        else cb.resolve(msg.result);
      }
    }
  });
  let closed = false;
  function close() {
    if (closed) return;
    closed = true;
    p.kill();
    rmSync(dir, { recursive: true, force: true });
    for (const cb of pending.values())
      cb.reject(Error("Vibe language server closed"));
    pending.clear();
  }
  p.on("exit", close);
  p.on("error", close);
  p.stdin.on("error", close);
  try {
    const rootUri = pathToFileURL(dir).href;
    await request("initialize", {
      processId: process.pid,
      rootUri,
      workspaceFolders: [{ uri: rootUri, name: "bench" }],
      capabilities: { textDocument: { diagnostic: {} } },
    });
    send({ method: "initialized", params: {} });
    send({
      method: "textDocument/didOpen",
      params: {
        textDocument: {
          uri,
          languageId: "vibe",
          version: 1,
          text: "export workflow Tick { effect call(){return 1} }",
        },
      },
    });
    let version = 1;
    return {
      close,
      async check(input) {
        if (closed) throw Error("Session closed");
        const mod = lower(input);
        send({
          method: "textDocument/didChange",
          params: {
            textDocument: { uri, version: ++version },
            contentChanges: [{ text: mod.code }],
          },
        });
        const { items } = await request("textDocument/diagnostic", {
          textDocument: { uri },
        });
        return [
          ...mod.diagnostics,
          ...items.map((d) => {
            const { line, character } = d.range.start;
            return {
              line: line + 1,
              column: column(mod, line + 1, character + 1),
              code: d.source.toUpperCase() + d.code,
              message: d.message,
              severity: d.severity,
            };
          }),
        ];
      },
    };
  } catch (e) {
    close();
    throw e;
  }
}
