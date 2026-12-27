import type { Diagnostic, Input } from "./compiler.mjs";

export interface Session {
  close(): void;
  check(input: Input): Promise<(Diagnostic & { severity?: number })[]>;
}
export function openSession(): Promise<Session>;
