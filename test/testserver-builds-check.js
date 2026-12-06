'use strict';
// A fixture's web build survives the real-data staging (issue95), offline. The test server writes the six fixtures'
// builds into JS_PATH and SYSEX_PATH first, then loads the real patches into the same directories
// (test/stage-live-subset.sh, test/preview/seed-real.js, migrate/lib/apply.js). This runs the last step, the one that
// writes into those directories, on a staged selection with the fixtures' files already there, and checks that they
// are still there and unchanged, that the selection's own builds arrived, and that the fixtures' patches are kept.
//
//   node test/testserver-builds-check.js <selection dir> <data dir>
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const source = require('../migrate/lib/source');
const plan = require('../migrate/lib/plan');
const apply = require('../migrate/lib/apply');
const store = require('../migrate/lib/store');
const { ObjectId } = require('../migrate/lib/values');

const main = async () => {
  const [ selection, data ] = process.argv.slice(2).map(p => path.resolve(p));
  const dirs = { uploads: path.join(data, 'uploads'), sysex: path.join(data, 'build'), js: path.join(data, 'build-js'), c: path.join(data, 'build-c') };
  Object.values(dirs).forEach(d => fs.mkdirSync(d, { recursive: true }));
  const fixtures = [ 'FixtureCpp', 'FixtureFaust', 'FixtureHeavyPd', 'FixtureGen', 'FixtureSoul', 'FixtureMaxi' ]; // names the subset does not have
  fixtures.forEach(name => {
    fs.writeFileSync(path.join(dirs.js, `${name}.min.js`), `// web build of ${name}\n`);
    fs.writeFileSync(path.join(dirs.sysex, `${name}.syx`), `syx ${name}\n`);
  });

  const wanted = plan.make(source.load(selection, {}));
  const target = { store: store.memory(), dirs };
  const fixtureId = 'ffffffffffffffffffffff01';
  await target.store.insertPatch({ _id: new ObjectId(fixtureId), seoName: 'FixtureCpp', name: 'FixtureCpp' });
  const result = await apply.run(wanted, target, { apply: true });

  fixtures.forEach(name => {
    assert.strictEqual(fs.readFileSync(path.join(dirs.js, `${name}.min.js`), 'utf8'), `// web build of ${name}\n`, `${name}'s web build was changed or removed`);
    assert.strictEqual(fs.readFileSync(path.join(dirs.sysex, `${name}.syx`), 'utf8'), `syx ${name}\n`, `${name}'s .syx was changed or removed`);
  });
  assert.strictEqual(result.kept, 1, 'the fixture patch was not kept');
  assert.ok(await target.store.findPatch(fixtureId), 'the fixture patch is gone');
  const arrived = fs.readdirSync(dirs.js).filter(f => !fixtures.some(n => f === `${n}.min.js`));
  assert.ok(arrived.length >= 1, 'the selection brought no web build');
  process.stdout.write(`ok: ${fixtures.length} fixture builds untouched by the real-data load, ${arrived.length} web builds of the selection added\n`);
};

main().catch(error => {
  process.stderr.write(`testserver-builds-check: ${error && error.stack || error}\n`);
  process.exit(1);
});
