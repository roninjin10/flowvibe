# FlowVibe

[![CI](https://github.com/roninjin10/flowvibe/actions/workflows/ci.yml/badge.svg)](https://github.com/roninjin10/flowvibe/actions/workflows/ci.yml)

Write a business process in a `.flow` module. Review its irreversible writes before deployment. Resume the same run after a worker dies.

FlowVibe lowers contextual declarations line for line to **VibeLang 0.0.16** and runs native workflows on **Effect 4.2.1** with SQLite. The compiler sees the difference between a journaled step and the plan that calls it. Put `Date.now()` in a plan and get `EK5505` at the original source line. Omit a payment key and get `FV1001`.

```ts
export flow Fulfill {
  effect call(order: Order) {
    try Reserve(order)
    const receipt = try Charge(order)
    const [label, invoice] = try.all [Label(order), Invoice(order, receipt)]
    const event = try carrier.wait()
    if (!event.accepted || !event.tracking) return "manual review"
    return try Finalize(order.id, label, invoice, event.tracking)
  }
}
```

[Full order workflow](examples/order-fulfillment.flow) · [Language reference](docs/language.md) · [Agent skill](SKILL.md) · [Verification and SDK comparison](docs/evidence/README.md)

## Run a release

Use Node 26.15.1. From the repository root, run the following commands.

```sh
npm ci
fv=./bin/flowvibe.mjs
file=examples/release-approval.flow
$fv check examples/*.flow
$fv inspect "$file"
input='{"request":{"version":"v1","bundle":"export default 1","healthy":true}}'
$fv run "$file" "$input" --db runs.db
```

The last line contains a run id and the open question. Copy the id and check the artifact digest before approving.

```sh
$fv approve runs.db "$file" RUN_ID ship yes
$fv run "$file" "$input" --db runs.db
```

The result is `deploy:v1`. Repeating the command returns the journaled result. Use a new version with `healthy: false` to exercise rollback. Use `no` to decline. If the six-hour deadline passes first, the runner rejects late answers. Repeat the run to record `timeout` without deploying.

## Try the other workflows

```sh
file=examples/order-fulfillment.flow
input='{"order":{"id":"o1","sku":"A","cents":1999,"address":"42 Elm"}}'
$fv run "$file" "$input" --db runs.db
$fv signal runs.db "$file" RUN_ID carrier '{"tracking":"C123","accepted":true}'
$fv run "$file" "$input" --db runs.db

file=examples/saas-onboarding.flow
input='{"tenant":"north","delayMs":2500}'
$fv run "$file" "$input" --db runs.db
$fv signal runs.db "$file" RUN_ID engagement '{"activated":false}'
$fv run "$file" "$input" --db runs.db
```

Replace each RUN_ID with the matching parked run. External waits return control to the caller. Deliveries acknowledge the message. Repeat the run to drive it through the next wait or completion. A live worker waits through timers.

## Safety and limits

- [Release](examples/release-approval.flow) hashes a bundle, checks the digest and export marker, requests a six-hour approval and records rollback when the supplied health observation fails.
- [Orders](examples/order-fulfillment.flow) validate the reservation request, record a keyed charge, prepare a label and invoice in parallel and wait for carrier acceptance.
- [Onboarding](examples/saas-onboarding.flow) records provisioning, sleeps durably and sends a reminder only for inactive tenants.

The examples use a second SQLite database as a local destination for business operations. Its unique receipt key deduplicates deliveries and conflicts on changed payloads. The default is `<db>.destination.db`. Set `FLOWVIBE_DESTINATION` to share a stable destination. These are runnable reference workflows. They make no external charges, deployments or shipments. Substitute authenticated provider adapters and real health checks before production use.

**Delivery is at least once.** The journal protects completed steps. A worker killed after payment but before recording success may repeat the call. Pass the declared key to a destination that durably enforces it. The [SIGKILL transcript](docs/evidence/sandbox.txt) shows two charge attempts and one receipt.

## Develop

```sh
$fv lower examples/release-approval.flow
$fv build examples/*.flow
$fv prompt
npm test
npm run bench
bash test/package.sh
```

The [diagnostic column tests](test/columns.property.test.mjs) cover all 25 ordered pairs of CR, LF, CRLF, U+2028 and U+2029 with and without exports and an astral prefix. Another 256 seeded modules mix three to twelve declarations. An independent model checks copied UTF-16 columns and the column-1 fallback for generated text. It checks line breaks in the output and leaves positions on terminators and at EOF unspecified.

After `npm ci`, run the column suite or replay a reported seed.

```sh
node --test test/columns.property.test.mjs
COLUMN_SEED=17 node --test test/columns.property.test.mjs
```

Build emits JavaScript, declarations and maps back to the original source. Import the runner from `flowvibe`, the pure lowering API from `flowvibe/compiler` and an incremental checker from `flowvibe/session`. The [recorded benchmark](docs/evidence/latency.txt) measured 58.9 ms median warm feedback across 15 invalid edits. Fresh CLI checks took 438 ms for one fixture and 515 ms for the batch. Both fresh and incremental checks require the expected diagnostic codes on the original line for each fixture. A missing diagnostic stops the benchmark and identifies its source. Latency varies with the host and workload.

The pinned VibeLang builtins are experimental. Keep running versions available until their journals have drained. See [operations and limits](docs/language.md#operations).

## Tested diagnostic

<!-- smithers:examples -->
- An irreversible payment step requires idempotency. The compiler reports `FV1001`. [Test](https://github.com/roninjin10/flowvibe/blob/main/test/docs.test.mjs#L23)
<!-- tests a90dca3b50b48de824b6e9304d8de817a3ceafb40f08fa0667f82736b5bc2d3a -->
<!-- /smithers:examples -->

[Refresh this example](https://github.com/smithersai/action/blob/40d0826e9f0fab38e189aa64ab8fa6a25af23303/docs/README.md) after changing the test.
