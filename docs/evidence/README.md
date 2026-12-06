# Verification record

The [sandbox transcript](sandbox.txt) was captured on Linux in a four-vCPU Cloudflare container with Node 24, VibeLang and runtime 0.0.16, Effect and the Node SQLite client 4.1.6. Run `npm ci && npm test` to reproduce. The [CI history](https://github.com/roninjin10/flowvibe/actions/workflows/ci.yml) independently exercises the same suite.

## Three crash windows

[The parent](../../test/crash.mjs) spawns real CLI workers and checks the OS exit signal. A [test-only preload](../../test/hold.mjs) holds a worker at an observable boundary while its parent sends SIGKILL. There is no simulated exception or in-memory journal. The timer runs on wall time. Approval and event delivery use separate processes.

| Boundary | What the test asserts |
| --- | --- |
| SQLite reports a suspended timer | Equal input recovers the same id. One ClockScheduled entry and a single provisioning attempt survive to completion. An invalid typed signal is rejected. |
| A ship confirmation is parked | The next process answers. A fresh invocation completes the deploy and rollback without building again. A second approval is rejected. |
| Charge committed, task has yet to return | The destination logs the same key twice and stores a single USD 19.99 receipt. Reservation and shipment each run once. |

The kill after charge is synchronized inside the call to the destination, after its autocommit insert. The independent database makes a duplicate observable even when the journal has no task result. These tests cover process death on one filesystem. They do not establish recovery from disk loss or multi-host failover.

## Compile-time evidence

Read the [actual diagnostics](diagnostics.txt) alongside the [fixtures](../../test/fixtures). The [tests](../../test/compiler.test.mjs) require specific codes and source lines and check copied segments byte for byte on the examples. Inspect the recorded [release](release-approval.flow.json), [fulfillment](order-fulfillment.flow.json) and [onboarding](saas-onboarding.flow.json) plans before execution.

[Latency](latency.txt) was recorded with `npm run bench` at [0af7bcf](https://github.com/roninjin10/flowvibe/commit/0af7bcf). It includes a fresh process for one invalid file and a fresh process for all 15. The incremental measurement starts after one valid module is checked. Each timed edit replaces the document, lowers it, requests native LSP diagnostics and maps their positions. The benchmark asserts an expected diagnostic per edit and a clean result after the last correction. Warm median was 58.9 ms and maximum was 161.1 ms. Fresh checks exceeded 120 ms. This small sample is sensitive to machine load.

## Where the SDKs enforce safety

This is a comparison of documented execution models. Only FlowVibe was executed here. The SDK columns describe standard mechanisms, and projects can add separate lint rules, schemas and tests. No comparative speed claim is implied.

| System | Plan and replay | Boundaries and side effects |
| --- | --- | --- |
| FlowVibe | Native workflow grammar rejects clock, randomness, mutable globals, reassignment, loops and recursion during compilation. | Schema derivation rejects unmappable boundaries. The CLI enforces explicit irreversible keys, bounded retries and recognized capability tiers. |
| [Temporal TypeScript](https://docs.temporal.io/develop/typescript) | Workflow code runs under deterministic [global overrides](https://github.com/temporalio/sdk-typescript/blob/main/packages/workflow/src/global-overrides.ts) for time and randomness. Ordinary control flow is useful for replayable workflows. | Activity boundaries separate I/O. Application code chooses payload representations and idempotency. |
| [Inngest](https://www.inngest.com/docs/durable-execution/primitives) | Named steps persist results. Re-execution reuses completed work. | [Retries and error handling](https://www.inngest.com/docs/durable-execution/guides-and-advanced/error-handling) operate on steps. Stable keys protect external writes. |
| [Trigger.dev](https://trigger.dev/docs/idempotency) | Tasks can [checkpoint at waits and restart on retry](https://trigger.dev/ai-agent-failure-recovery). | Trigger keys deduplicate task invocations. A payment provider still needs its own key. |

The structural advantage is the location of the check. A FlowVibe plan and its step bodies have distinct compiler rules. A direct clock read that is useful inside a step fails inside the plan before a worker starts. Tier metadata alone cannot prove a remote endpoint honors a key.
