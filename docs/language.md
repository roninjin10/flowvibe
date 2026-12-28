# The .flow language

A module is VibeLang 0.0.16 with contextual declarations. Ordinary TypeScript expressions, Vibe `schema`, `schema error`, `task`, `workflow`, `effect call`, `try`, `try.all`, branches and returns keep their native spelling. There is no expression interpreter. Put each new declaration at the beginning of its own line. Indentation is free.

## Forms

| Position | Write | Lowered Vibe |
| --- | --- | --- |
| Module | `step Debit {` | `task Debit {` |
| Module | `export flow Checkout {` | `export workflow Checkout {` |
| Module | `signal paid = ("paid", Payment)` | `export const paid = Experimental.Durable.signal ("paid", Payment)` |
| Step member | `tier = "irreversible"` | `static readonly tier = "irreversible"` |
| Step member | `idempotency = paymentKey` | `static readonly idempotencyKey = paymentKey` |
| Step member | `retry = { initialMs: 50, factor: 2, maxMs: 500, maxAttempts: 4 }` | Same object assigned to `static readonly retryPolicy` |
| Workflow statement | `approval ok = ("ship", prompt, { timeout: "6 hours" })` | `const ok = try Experimental.Human.confirm ("ship", prompt, { timeout: "6 hours" })` |
| Workflow statement | `timer delay = (delayMs)` | `const delay = try Experimental.Durable.sleep (delayMs)` |
| Workflow statement | `compensate undo = Rollback(receipt)` | `const undo = try Rollback(receipt)` |

An optional `export` is allowed on steps, flows and signals. A signal is always exported so the CLI can find its schema. Use `const event = try paid.wait()` in the flow. The CLI takes the **binding** name and checks the wire name against the parked wait. A timer binds the void result. Put the argument list in parentheses for timers, approvals and signals. Compensation runs where written. No inverse operation is inferred. If compensation fails, inspect the receipt before intervening.

Use a schema type for each task argument and write the result as `Success!Error`. Use `never` for an impossible failure. In a task, wrap a throwing library call with `try Effect.try({ try: () => operation(), catch: (e) => String(e) })` and declare a string error. Workflow returns may be inferred. Use a deterministic plan to decide which steps to run. Assign a new input identity when starting a distinct business operation.

## Compiler contract

```js
import { lower, analyze } from "flowvibe/compiler"
const input = { fileName: "job.flow", source: "export flow Job { effect call() { return 1 } }" }
const { code, diagnostics, segments } = lower(input)
const { plan } = analyze(input)
```

Both functions are pure. The proposed [VIP-84](https://github.com/smithersai/vibelang/blob/vibe/docs/design/vips/0084-project-file-types.md) contract uses 1-based line and column positions. Each copied span has `{source, lowered}` positions with identical UTF-16 lengths. Replacements preserve newlines. A diagnostic in generated glue falls back to column 1 of that line. The CLI stages lowered modules in a private temporary directory and enables experimental builtins. It invokes the native binary shipped by vibelang, adds `--noEmit` for checks and composes output maps through the copied spans. The staging directory is removed on exit. VIP-84 registration remains a proposal.

Run from the root of an ESM package on Node 26.15.1 or later. Pass project-relative .flow files together to check or build. Package imports work directly. For local dependencies in the staged project, pass both .flow files and import the emitted relative name such as `./other.flow.js`. The CLI runner compiles one entry file, so use self-contained workflows with package imports for run and delivery. Keep native helpers in packages. Output under dist mirrors the input path, including `.flow.js`, `.flow.d.ts`, `.flow.d.vibe.ts` and `.flow.js.map`.

`inspect` is static. Each workflow's ordered calls reference nodes by name. Read parallel flags and gates with their line numbers. Both branches can appear. This graph describes source dependencies. The analyzer recognizes direct names, child calls and step arrays within the module. Imported targets are resolved by Vibe. Use simple literal tiers and retry objects and a named key function for review. Native dynamic expressions and aliases cannot generally be resolved by inspection.

| Diagnostic | Rule |
| --- | --- |
| FV1001 | An irreversible task needs an explicit key declaration. Its stability and use at the destination remain application responsibilities. |
| FV1002 | A retry object needs a positive safe integer literal for maxAttempts or expirationMs. |
| FV1003 | A direct step reference must use a declared name or local import name. After `import { Charge as Pay }`, call `Pay()`. |
| FV1004 | Local workflow dependencies must be acyclic. |
| FV1005 | A durable declaration name must be unique. |
| FV1006 | The module could not be scanned to its end, so later declarations were not analyzed. |
| EK5502 / EK5504 | Task outside a workflow, or a workflow trying a non-step effect |
| EK5505 | Clock, random or module-level mutable binding in a plan |
| EK5506 / EK5507 | Loop or reassignment, or recursion |
| EK2109 | Boundary type lacks a derived schema |
| EK5509 / EK5801 | Unbounded retry, or missing tier for a recognized HTTP client or process spawner capability |

The last two codes are native warnings promoted by check and build. Native TypeScript diagnostics retain TS codes. A local `let` alone is distinct from reading a mutable module global. The checks do not prove arbitrary imported JavaScript pure or discover every possible side effect.

## Embedding

```js
import { openSession } from "flowvibe/session"
const session = await openSession()
try {
  console.log(await session.check({ fileName: "draft.flow", source: draft }))
} finally {
  session.close()
}
```

Use one session per standalone document and submit edits sequentially. The Vibe language server sees an in-memory module inside a temporary ESM project. It also returns editor hints. Use the CLI as the release gate.

```js
import { execute } from "flowvibe"
import { Onboard } from "./dist/examples/saas-onboarding.flow.js"
process.env.FLOWVIBE_DESTINATION = "receipts.db"
const options = { db: "runs.db", workflow: Onboard, input: { tenant: "demo", delayMs: 100 } }
const outcome = await execute(options)
```

`execute` returns a Promise of a result, an external wait, or a delivery acknowledgement with the run id. Deliver with `{ workflow, db, id, signal, value }` or `{ workflow, db, id, approval: "ship", value: true }`. Call again with the original input to drive the run. For custom workers supply `sqliteLayer(workflow, filename)` to Effect and use Experimental.Durable directly.

## Operations

Treat database access and the delivery CLI as privileged. Authenticate callers and authorize each run and gate before exposing an endpoint. Keep the journal and destination durable, restrict their permissions, back them up with SQLite-aware tooling and retain keys across the full retry horizon. An offline process needs a scheduler or operator to start it again for timeouts. The runner rejects late approvals and drives expired waits on replay. Handle approval failures explicitly, for example with `catch (error) => error.code` as in the release example. The pinned SQLite runtime can fail to encode an unhandled approval error. Avoid changing task order, keys, schemas, tier, arguments or branching on in-flight runs. Plan digests only cover part of these changes. Drain or version old workflows before upgrading the experimental runtime.

## Tested diagnostic

<!-- smithers:examples -->
- An irreversible payment step requires idempotency. The compiler reports `FV1001`. [Test](https://github.com/roninjin10/flowvibe/blob/main/test/docs.test.mjs#L23)
<!-- tests a90dca3b50b48de824b6e9304d8de817a3ceafb40f08fa0667f82736b5bc2d3a -->
<!-- /smithers:examples -->
