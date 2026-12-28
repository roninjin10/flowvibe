import { Effect, Layer, Schema, Stream } from "effect";
import { Experimental } from "vibelang-runtime";
import { SqliteClient } from "@effect/sql-sqlite-node";

const { Durable, Human } = Experimental;
export function sqliteLayer(workflow, filename) {
  const store = Layer.provide(
    Durable.layerSql,
    SqliteClient.layer({ filename }),
  );
  return Layer.provideMerge(workflow.layer, store);
}

// A suspended journal can outlive the deadline while no worker is running.
// Keep expired questions in the engine so it can settle its timeout race.
function isOpenApproval(wait) {
  return (
    wait.reason === "approval" &&
    (wait.wakeAt == null || wait.wakeAt > Date.now())
  );
}

// Keep a worker through timers. Return control at external waits once
// RunSuspended has committed. Each delivery can use a fresh process.
export function execute(options) {
  const {
    workflow,
    db,
    input,
    id,
    approval,
    signal,
    value,
    report = () => {},
  } = options;
  const delivery =
    id !== undefined ||
    "approval" in options ||
    "signal" in options ||
    "value" in options;
  if (delivery && (typeof id !== "string" || !id))
    return Promise.reject(Error("Expected a nonempty delivery run id"));
  return Effect.runPromise(
    Effect.provide(
      Effect.gen(function* () {
        if (delivery) {
          const runs = yield* Stream.runCollect(Durable.runs());
          const row = runs.find((r) => r.run === id);
          if (!row || row.workflow !== workflow.key)
            throw Error("Unknown run or wrong workflow " + id);
          const waits = yield* Durable.waiting(id);
          if (approval) {
            if (
              typeof value !== "boolean" ||
              !waits.some((w) => isOpenApproval(w) && w.name === approval)
            )
              throw Error("Expected open approval and boolean");
            yield* Human.answer(workflow, id, approval, value);
          } else {
            if (
              !signal ||
              !waits.some((w) => w.reason === "event" && w.name === signal.name)
            )
              throw Error("Expected open signal");
            yield* signal.send(
              workflow,
              id,
              Schema.decodeUnknownSync(signal.schema)(value),
            );
          }
          return { id, delivered: approval ?? signal.name };
        }
        const handle = yield* Durable.spawn(
          workflow,
          Schema.decodeUnknownSync(Schema.Struct(workflow.schemas.payload))(
            input,
          ),
        );
        report({ id: handle.id });
        const parked = Effect.gen(function* () {
          let previous = "";
          while (true) {
            const waits = yield* Durable.waiting(handle.id);
            if (waits.length) {
              const journal = yield* Stream.runCollect(
                Durable.history(handle.id),
              );
              if (journal.at(-1)?.eventType === "RunSuspended") {
                const wait = waits.find(
                  (w) => isOpenApproval(w) || w.reason === "event",
                );
                if (wait)
                  return {
                    id: handle.id,
                    parked: wait.reason,
                    name: wait.name,
                    request: wait.request,
                  };
                if (waits[0].reason === "timer" && previous !== waits[0].name) {
                  previous = waits[0].name;
                  report({ id: handle.id, timer: previous });
                }
              }
            }
            yield* Effect.sleep(25);
          }
        });
        return yield* Effect.raceFirst(
          Effect.map(handle.result, (result) => ({ id: handle.id, result })),
          parked,
        );
      }),
      sqliteLayer(workflow, db),
    ),
  );
}
