export interface Span {
  line: number;
  column: number;
  length: number;
}
export interface Segment {
  source: Span;
  lowered: Span;
}
export interface Diagnostic {
  code: string;
  line: number;
  column: number;
  message: string;
}
export interface Call {
  name: string;
  line: number;
  column: number;
  parallel: boolean;
}
export interface Gate {
  kind: "approval" | "timer" | "compensate" | "signal";
  line: number;
  binding?: string;
  target: string;
}
export interface PlanNode {
  kind: "task" | "workflow";
  name: string;
  line: number;
  column: number;
  exported: boolean;
  tier?: string;
  idempotency?: string;
  retry?: Record<string, unknown>;
  calls: Call[];
  gates: Gate[];
}
export interface Plan {
  fileName?: string;
  nodes: PlanNode[];
  signals: { name: string; line: number; key?: string }[];
}
export interface Input {
  source: string;
  fileName?: string;
}
export interface Lowered {
  code: string;
  diagnostics: Diagnostic[];
  segments: Segment[];
}
export function analyze(input: Input): Lowered & { plan: Plan };
export function lower(input: Input): Lowered;
