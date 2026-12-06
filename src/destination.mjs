import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";

// Independent destination. Its unique constraint, not the workflow journal,
// makes the committed operation safe to encounter a second time.
export function deliver(key, payload) {
  const db = new DatabaseSync(process.env.FLOWVIBE_DESTINATION);
  try {
    db.exec(
      "PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS receipts (key TEXT PRIMARY KEY, payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS attempts (key TEXT NOT NULL)",
    );
    db.prepare("INSERT INTO attempts VALUES (?)").run(key);
    const { changes } = db
      .prepare("INSERT INTO receipts VALUES (?,?) ON CONFLICT(key) DO NOTHING")
      .run(key, payload);
    if (
      db.prepare("SELECT payload FROM receipts WHERE key=?").get(key)
        .payload !== payload
    )
      throw Error("Idempotency conflict for " + key);
    console.log(
      JSON.stringify({ key, delivery: changes ? "committed" : "duplicate" }),
    );
    return key;
  } finally {
    db.close();
  }
}
export function digest(text) {
  return createHash("sha256").update(text).digest("hex");
}
