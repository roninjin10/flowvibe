// Test-only barrier. Stop the main thread after the receipt commits and
// before control can return to the task, or just as the parked CLI reports.
import { writeSync } from "node:fs";
const log = console.log;
console.log = (...args) => {
  if (String(args[0]).includes(process.env.FLOWVIBE_BARRIER)) {
    writeSync(1, args.join(" ") + "\n");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  }
  log(...args);
};
