set -euo pipefail
root="$PWD"
tarball=$(npm pack --silent --pack-destination /tmp)
consumer=$(mktemp -d)
cd "$consumer"
echo '{"name":"consumer","type":"module","private":true}' >package.json
npm install --no-audit --no-fund "/tmp/$tarball"
cp "$root"/examples/*.flow .
fv=node_modules/.bin/flowvibe
"$fv" prompt | grep -q 'FlowVibe'
"$fv" check *.flow
"$fv" build *.flow
"$fv" inspect order-fulfillment.flow | grep -q Charge
"$fv" lower release-approval.flow >release.txt
grep -q "Human.confirm" release.txt
"$fv" run saas-onboarding.flow '{"tenant":"pack","delayMs":10}' --db pack.db | tee run.txt
grep -q engagement run.txt
echo "PASS installed package"
