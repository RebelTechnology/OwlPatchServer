'use strict';
// Checks a running server's web builds (issue95): every patch the API says has a web build (`jsAvailable` in
// GET /patch/<id>) must answer 200 for GET /builds/<id>?format=js, and every patch in the seeding manifest
// (test/preview/seed-and-build.js's patches.json) must have one.
//
//   node test/preview/check-builds.js <api url, e.g. http://127.0.0.1:8750/api> [patches.json]
//
// Exits 1 and says which patches fail. Used by test/testserver-serve.sh after all the seeding, and with a stub
// API by ci/quick.d/55-testserver-builds.sh.

const fs = require('fs');

const main = async () => {
  const api = (process.argv[2] || '').replace(/\/+$/, '');
  if (!api) {
    process.stderr.write('usage: node test/preview/check-builds.js <api url> [patches.json]\n');
    process.exit(2);
  }
  const manifest = process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8')) : [];
  const get = async (url, method = 'GET') => fetch(api + url, { method, signal: AbortSignal.timeout(30000) });

  const listed = await (await get('/patches')).json();
  const ids = new Map(); // id -> name
  (listed.result || []).forEach(p => ids.set(String(p._id), p.seoName || p.name));
  manifest.forEach(p => ids.set(String(p.id), p.seoName || p.name));

  const problems = [];
  let withBuild = 0;
  for (const [ id, name ] of ids) {
    const info = await get(`/patch/${id}`);
    const found = info.status === 200 ? (await info.json()).result : null;
    const required = manifest.some(p => String(p.id) === id);
    if (!found) {
      problems.push(`${name} (${id}): GET /patch answers ${info.status}`);
      continue;
    }
    if (!found.jsAvailable) {
      if (required) {
        problems.push(`${name} (${id}): a seeded fixture without a web build`);
      }
      continue;
    }
    withBuild++;
    const build = await get(`/builds/${id}?format=js`);
    await build.arrayBuffer();
    if (build.status !== 200) {
      problems.push(`${name} (${id}): GET /builds/${id}?format=js answers ${build.status}`);
    }
  }
  if (problems.length) {
    process.stderr.write(`check-builds: ${problems.length} problem(s):\n  ${problems.join('\n  ')}\n`);
    process.exit(1);
  }
  process.stdout.write(`check-builds: ${withBuild} patches with a web build, all answer 200 (${manifest.length} seeded fixtures)\n`);
};

main().catch(error => {
  process.stderr.write(`check-builds: ${error && error.message}\n`);
  process.exit(1);
});
