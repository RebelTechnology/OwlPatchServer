#!/bin/sh
# The one-off licence analysis tool (tools/licence-analysis, DEL18): its unit tests (each licence family, conflicts,
# no evidence), then the tool over the API fixtures and the migration's synthetic dump with its source files,
# CSV and JSON. Offline, a second or two.
set -u
cd "$(dirname "$0")/../.." || exit 2
command -v node >/dev/null 2>&1 || { echo "15-licence-analysis: node not found"; exit 1; }
out=build/licence-analysis
mkdir -p "$out" || exit 2

echo "== unit tests"
if ! node --test tools/licence-analysis/test/*.test.js > "$out/unit.log" 2>&1; then
  grep -v '^ *at ' "$out/unit.log" | tail -n 60
  echo "15-licence-analysis: unit tests failed (log $out/unit.log)"; exit 1
fi
grep -E '^ℹ (tests|pass|fail)' "$out/unit.log"

tool="node tools/licence-analysis/analyse.js"
echo "== fixtures (API records, descriptions only)"
$tool --input test/fixtures/api --out "$out/fixtures.csv" || { echo "15-licence-analysis: the tool failed on the fixtures"; exit 1; }
head -n 1 "$out/fixtures.csv" | grep -q '^patch_id,name,proposed_licence,confidence,' || { echo "15-licence-analysis: bad CSV header"; exit 1; }
# the fixtures have no licence text: a patch without evidence must be unknown, never a default licence
if grep -E ',(GPL|MIT|BSD|Apache|CC)[^,]*,none,' "$out/fixtures.csv"; then
  echo "15-licence-analysis: a patch without evidence got a licence"; exit 1
fi

echo "== synthetic migration dump, with source files"
src=migrate/fixtures/synthetic
$tool --input "$src/dump/patches.json" --files "$src/patch-files" --out "$out/synthetic.json" || { echo "15-licence-analysis: the tool failed on the synthetic dump"; exit 1; }
$tool --input migrate/fixtures/patches.bson --out "$out/bson.json" > /dev/null || { echo "15-licence-analysis: the tool failed on the BSON dump"; exit 1; }
node -e '
const a = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
if (!Array.isArray(a) || !a.length) { console.error("no results"); process.exit(1); }
for (const r of a) {
  if (!r.patchId || !r.name && r.name !== "" || !r.proposedLicence || !r.confidence || !Array.isArray(r.evidence)) { console.error("bad row", r); process.exit(1); }
  if (r.confidence === "none" && r.proposedLicence !== "unknown") { console.error("licence without evidence", r); process.exit(1); }
}' "$out/synthetic.json" || { echo "15-licence-analysis: bad JSON report"; exit 1; }
echo "== synthetic records with licence evidence"
lic=tools/licence-analysis/fixtures
$tool --input $lic/patches.json --files $lic/patch-files --github $lic/github.json --out "$out/evidence.json" > /dev/null || { echo "15-licence-analysis: the tool failed on its fixtures"; exit 1; }
node -e '
const r = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
const want = [ ["Spdx", "GPL-3.0-or-later", "high"], ["Conflict", "unknown", "low"], ["Described", "CC-BY-SA-4.0", "medium"], ["Github", "BSD-3-Clause", "medium"], ["Nothing", "unknown", "none"] ];
for (const [name, lic, conf] of want) {
  const x = r.find(y => y.name === name);
  if (!x || x.proposedLicence !== lic || x.confidence !== conf) { console.error("expected", name, lic, conf, "got", x); process.exit(1); }
}
if (!r.find(y => y.name === "Conflict").conflict) { console.error("no conflict flagged"); process.exit(1); }' "$out/evidence.json" || { echo "15-licence-analysis: wrong proposals"; exit 1; }
echo "15-licence-analysis: ok"
