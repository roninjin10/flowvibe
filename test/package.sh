set -euo pipefail
root="$PWD"
consumer=$(mktemp -d)
trap 'rm -rf "$consumer"' EXIT
tarball=$(npm pack --silent --pack-destination "$consumer")
cd "$consumer"
echo '{"name":"consumer","type":"module","private":true}' >package.json
npm install --no-audit --no-fund "./$tarball"
cat >consumer.ts <<'EOF'
import { execute, sqliteLayer } from "flowvibe";
import { analyze, lower } from "flowvibe/compiler";
import { deliver, digest } from "flowvibe/destination";
import { openSession } from "flowvibe/session";
const code: string = lower({ source: "" }).code;
export const names = analyze({ source: code }).plan.nodes.map((n) => n.name);
export const receipt: string = deliver(digest("key"), code);
export async function columns() {
  const session = await openSession();
  const items = await session.check({ source: code });
  session.close();
  return items.map((d) => d.column);
}
import { Onboard, engagement } from "./dist/saas-onboarding.flow.js";
const options = { workflow: Onboard, db: "demo.db" };
export const layer = sqliteLayer(Onboard, options.db);
export async function run() {
  const outcome = await execute({ ...options, input: { tenant: "test", delayMs: 1 } });
  if (!outcome.parked) {
    const result: "activated" | "reminded" = outcome.result;
    return result;
  }
  return execute({ ...options, id: outcome.id, signal: engagement, value: { activated: true } });
}
// @ts-expect-error approval answers must be boolean
execute({ ...options, id: "test", approval: "ship", value: 1 });
EOF
cat >consumer.json <<'EOF'
{"compilerOptions":{"target":"ES2022","module":"NodeNext","moduleResolution":"NodeNext","strict":true,"skipLibCheck":true,"types":[],"noEmit":true},"files":["consumer.ts"]}
EOF
checker=$(node --input-type=module -e 'import { findBinary } from "vibelang/binary"; process.stdout.write(findBinary())')
cp "$root"/examples/*.flow .
fv=node_modules/.bin/flowvibe
"$fv" prompt | grep -q 'FlowVibe'
"$fv" check *.flow
"$fv" build *.flow
"$checker" -p consumer.json
"$fv" inspect order-fulfillment.flow | grep -q Charge
"$fv" lower release-approval.flow >release.txt
grep -q "Human.confirm" release.txt
"$fv" run saas-onboarding.flow '{"tenant":"pack","delayMs":10}' --db pack.db | tee run.txt
grep -q engagement run.txt
echo "PASS installed package"
