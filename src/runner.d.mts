import type { Effect, Layer, Schema } from "effect";
import type { SqliteClient } from "@effect/sql-sqlite-node";
import type {
  layerSql,
  Signal,
  WorkflowTarget,
} from "vibelang-runtime/experimental/Durable";

type Workflow = Extract<
  WorkflowTarget,
  { readonly key: string; readonly layer: unknown }
>;
type Store = Layer.Success<typeof layerSql>;

export interface RunOptions<W extends Workflow = Workflow> {
  workflow: W;
  db: string;
  input: unknown;
  report?: (event: { id: string; timer?: string }) => void;
}
export type DeliveryOptions<S extends Schema.Top = Schema.Top> = {
  workflow: Workflow;
  db: string;
  id: string;
} & (
  | { approval: string; value: boolean }
  | { signal: Signal<string, S>; value: unknown }
);
export type RunOutcome<A = unknown> =
  | { id: string; result: A; parked?: undefined }
  | {
      id: string;
      parked: "approval" | "event";
      name: string;
      request?: unknown;
      result?: undefined;
    };
export function sqliteLayer<W extends Workflow>(
  workflow: W,
  filename: string,
): Layer.Layer<
  Store,
  Layer.Error<ReturnType<typeof SqliteClient.layer>>,
  Exclude<Layer.Services<W["layer"]>, Store>
>;
export function execute<W extends Workflow>(
  options: RunOptions<W>,
): Promise<RunOutcome<Effect.Success<ReturnType<W>>>>;
export function execute<S extends Schema.Top>(
  options: DeliveryOptions<S>,
): Promise<{ id: string; delivered: string }>;
