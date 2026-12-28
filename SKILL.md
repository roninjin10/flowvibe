---
name: flowvibe
description: Author, inspect, check and recover durable .flow workflows with VibeLang 0.0.16, Effect 4 and SQLite. Use for typed business steps, approvals, signals, compensation and replay tests.
---

# FlowVibe

Use Node 26.15.1 in an ESM project. In this checkout run `npm ci` and set `fv=./bin/flowvibe.mjs`. With the package installed use `npx flowvibe`. See [the grammar](docs/language.md).

1. Pick a starting workflow in examples. Use release-approval for human gates, order-fulfillment for keyed writes and parallel work, or saas-onboarding for delayed messaging.
2. Put business inputs and outcomes in Vibe schemas. Give each step an explicit annotated effect call. Move clocks, randomness, mutation and I/O into steps. Keep the flow deterministic. Export one entry flow per CLI module.
3. Classify side effects. Give irreversible writes a stable, operation-specific idempotency key, pass it to the destination and reject conflicting payloads. Bound retries with a positive integer maxAttempts or expirationMs. Make compensation an explicit branch.
4. Run `$fv inspect file.flow`, `$fv lower file.flow`, then `$fv check file.flow`. Review every irreversible task and gate. Keep compiler diagnostics enabled. Build with `$fv build file.flow`.
5. Start with `$fv run file.flow '{"id":"job-1"}' --db runs.db` using the actual named parameters. Copy the returned id. Deliver `$fv approve runs.db file.flow ID ship yes` or `$fv signal runs.db file.flow ID carrier '{"tracking":"A1","accepted":true}'` only after verifying authorization and the open wait.
6. Repeat the original run command with the same input and database. Preserve the workflow version and destination across retries. Reconcile an uncertain write by key before taking manual action.
7. Run `npm test` in the checkout. For new external adapters, kill a child after destination commit and before the step returns. Assert one receipt, two attempts, and no repeat of completed predecessors.

## Tested diagnostic

<!-- smithers:examples -->
- An irreversible payment step requires idempotency. The compiler reports `FV1001`. [Test](https://github.com/roninjin10/flowvibe/blob/main/test/docs.test.mjs#L23)
<!-- tests a90dca3b50b48de824b6e9304d8de817a3ceafb40f08fa0667f82736b5bc2d3a -->
<!-- /smithers:examples -->
