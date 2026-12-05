// owl-gen-patches web page (DEL6): the rack's CPU budget before a load, the estimate (task R5 of the rack page;
// docs/patching-multi.md section 2, The CPU budget; docs/decisions.md D138-D140, D148-D150).
// GPLv3, owl-gen-patches (see ../LICENSE, ../ATTRIBUTIONS.md).
//
// A build's cost is not known until it runs, and a heavy one can stall the rack at once, so the page estimates it
// first from data/rack-cost.json (each build's steady-state share of the quantum in node, `share`, D138), scaled by
// this machine's ratio of measured to node cost over the builds already running and past their transient (D140;
// 1 when none), and refuses a load or a model change that would push the rack's sum past the limit (70%, ESC10)
// with a message naming the cost. The worklet's watchdog (owl-worklet.js) catches what the estimate misses.
//
// No DOM: the page and node (scripts/test-rack-budget.mjs) use it alike. `table` is data/rack-cost.json as parsed;
// `running` is the rack's builds as the worklet's meter reports them, [{slot, model, route, cpu, age}] (`cpu` the
// slot's measured share, `age` its seconds since the load; `young: true` may stand for an age under YOUNG_S).

/** The rack's limit, a share of the audio thread (the operator, ESC10). */
export const LIMIT = 0.7;
/** A build younger than this (seconds) is still in its transient (D139): its measured cost is not used. */
export const YOUNG_S = 5;
/** The ratio is 1 while the running builds' node cost sums to less than this: their timing is mostly noise. */
export const MIN_BASIS = 0.01;

/** A share as the messages say it: "48%", under 10% with a decimal ("1.8%"). */
export function formatShare(x) {
  return x < 0.1 ? `${(Math.round(x * 1000) / 10).toFixed(1)}%` : `${Math.round(x * 100)}%`;
}

/** The table's entry {share, p90, start} of a model on a route, or null when it has none. */
export function costOf(table, model, route) {
  const e = table && table.costs && table.costs[model] && table.costs[model][route];
  return e && Number.isFinite(e.share) ? e : null;
}

/** The median `share` of the table: the estimate of a build it does not have. */
function medianShare(table) {
  const xs = [];
  for (const routes of Object.values((table && table.costs) || {})) {
    for (const e of Object.values(routes)) if (e && Number.isFinite(e.share)) xs.push(e.share);
  }
  xs.sort((a, b) => a - b);
  return xs.length ? xs[Math.floor(xs.length / 2)] : 0;
}

const isYoung = (r) => (r.young !== undefined ? !!r.young : !(r.age >= YOUNG_S));
const measured = (r) => (Number.isFinite(r.cpu) && r.cpu >= 0 ? r.cpu : null);

/**
 * This machine's ratio of measured to node cost (D140): over the running builds past their transient, with a
 * table entry and a measured share, the sum of their measured shares over the sum of their `share`s; 1 when there
 * are none or their `share`s sum to under MIN_BASIS.
 */
export function machineRatio(table, running = []) {
  let cpu = 0, node = 0;
  for (const r of running) {
    const e = costOf(table, r.model, r.route), c = measured(r);
    if (!e || c === null || isYoung(r)) continue;
    cpu += c;
    node += e.share;
  }
  return node >= MIN_BASIS && cpu > 0 ? cpu / node : 1;
}

/** A build's estimated share on this machine: its `share` (the table's median when it has none) times the ratio.
 * Returns {share, known, ratio}. */
export function estimate(table, build, running = []) {
  const e = costOf(table, build.model, build.route), ratio = machineRatio(table, running);
  return { share: (e ? e.share : medianShare(table)) * ratio, known: !!e, ratio };
}

/** The rack's share now: each running build's measured share, or its estimate while it is young or unmeasured. */
export function rackShare(table, running = []) {
  let sum = 0;
  for (const r of running) {
    const c = measured(r);
    sum += c !== null && !isYoung(r) ? c : estimate(table, r, running).share;
  }
  return sum;
}

/**
 * Whether a load (or, with `replaces`, a model change of that slot) fits the budget: {ok, share (the new build's
 * estimate), rack (the rack's share without the slot it replaces), total, limit, ratio, known, message}. The
 * message, when refused, names the cost: "delays-delays would take about 48% of the audio thread; the rack is at
 * 40% of 70%". `build` is {model, route, name}; the name defaults to the model.
 */
export function checkLoad(table, build, running = [], { limit = LIMIT, replaces = null } = {}) {
  const others = replaces === null || replaces === undefined ? running : running.filter((r) => r.slot !== replaces);
  // the ratio over every build past its transient, the one replaced included (it is this machine's all the same)
  const est = estimate(table, build, running);
  const rack = rackShare(table, others);
  const total = rack + est.share;
  const ok = !(total > limit);
  const name = build.name || build.model;
  return { ok, share: est.share, rack, total, limit, ratio: est.ratio, known: est.known,
    message: ok ? null : `${name} would take about ${formatShare(est.share)} of the audio thread; the rack is at ${formatShare(rack)} of ${formatShare(limit)}` };
}
