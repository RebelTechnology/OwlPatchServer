'use strict';

const router = require('express').Router();

const PatchModel = require('../models/patch');
const CounterModel = require('../models/counter');
const RunModel = require('../models/run');
const runs = require('../lib/runs');
const errorResponse = require('../lib/error-response');
const { requireUser } = require('../middleware/session');

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_PATCHES = 100;

const requireAdmin = (req, res, next) => {
  if (!res.locals.userInfo.isAdmin) {
    return errorResponse({ public: true, status: 403, message: 'Admins only.' }, res);
  }
  return next();
};

router.use(requireUser('Access denied.'), requireAdmin);

const seoNames = (db, ids) => {
  const model = new PatchModel(db);
  return Promise.all(ids.map(id => Promise.resolve().then(() => model.getById(id)).then(p => (p ? p.seoName : null), () => null)));
};

/**
 * GET /stats[?from=YYYY-MM-DD&to=YYYY-MM-DD]   Admin only. Default: the last 30 days (UTC).
 * { success, result: { from, to, totals: { loads, stores }, days: [ { day, loads, stores } ],
 *   patches: [ { patchId, seoName, loads, stores } ] } }, patches by loads + stores, at most 100.
 */
router.get('/', (req, res) => Promise.resolve()
  .then(() => {
    const to = req.query.to || CounterModel.dayOf();
    const from = req.query.from || CounterModel.dayOf(new Date(new Date(to).getTime() - 29 * 86400000));
    if (!DAY.test(to) || !DAY.test(from) || Number.isNaN(new Date(to).getTime()) || Number.isNaN(new Date(from).getTime())) {
      throw { public: true, status: 400, message: 'from and to must be days as YYYY-MM-DD.' };
    }
    return new CounterModel(req.db).between(from, to).then(docs => ({ from, to, docs }));
  })
  .then(({ from, to, docs }) => {
    const totals = { loads: 0, stores: 0 };
    const days = new Map();
    const patches = new Map();
    docs.forEach(doc => {
      totals.loads += doc.loads || 0;
      totals.stores += doc.stores || 0;
      const d = days.get(doc.day) || { day: doc.day, loads: 0, stores: 0 };
      d.loads += doc.loads || 0;
      d.stores += doc.stores || 0;
      days.set(doc.day, d);
      const p = patches.get(doc.patchId) || { patchId: doc.patchId, loads: 0, stores: 0 };
      p.loads += doc.loads || 0;
      p.stores += doc.stores || 0;
      patches.set(doc.patchId, p);
    });
    const top = [ ...patches.values() ].sort((a, b) => (b.loads + b.stores) - (a.loads + a.stores)).slice(0, MAX_PATCHES);
    return seoNames(req.db, top.map(p => p.patchId)).then(names => res.status(200).json({
      success: true,
      result: {
        from,
        to,
        totals,
        days: [ ...days.values() ].sort((a, b) => (a.day < b.day ? -1 : 1)),
        patches: top.map((p, i) => Object.assign({}, p, { seoName: names[i] })),
      },
    }));
  })
  .catch(error => errorResponse(error, res)));

/**
 * GET /stats/regressions   Admin only. Patches whose CPU or memory changed between two compiler versions on the
 * same device (thresholds in lib/runs.js and docs/api.md).
 * { success, result: [ { patchId, seoName, device, platform, from, to, cpuDelta, memDelta, rose } ] }
 */
router.get('/regressions', (req, res) => new RunModel(req.db).all()
  .then(all => {
    const byPatch = new Map();
    all.forEach(run => byPatch.set(run.patchId, (byPatch.get(run.patchId) || []).concat([ run ])));
    const found = [];
    byPatch.forEach((list, patchId) => runs.changes(list).forEach(change => found.push(Object.assign({ patchId }, change))));
    const ids = [ ...new Set(found.map(f => f.patchId)) ];
    return seoNames(req.db, ids).then(names => {
      const byId = new Map(ids.map((id, i) => [ id, names[i] ]));
      return res.status(200).json({ success: true, result: found.map(f => Object.assign({}, f, { seoName: byId.get(f.patchId) })) });
    });
  })
  .catch(error => errorResponse(error, res)));

module.exports = router;
