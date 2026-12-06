import { Effect, Schema } from "effect";
export declare const Probe: import("vibelang-runtime").Workflow<[id: string], string, never, {
    readonly payload: {
        id: Schema.String;
    };
}, never>;
export declare function main(): Effect.Effect<void, import("effect/sql/SqlError").SqlError, never>;
