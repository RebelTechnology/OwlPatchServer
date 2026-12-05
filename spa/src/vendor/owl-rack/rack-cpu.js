// owl-gen-patches web page (DEL6): the rack page's CPU budget (task R5's page half; docs/patching-multi.md section
// 2, The CPU budget; docs/decisions.md D148-D150, D155-D158). The estimate is web/rack-budget.js's; this module
// holds the cost table the page fetched once, the limit the worklet answers to `budget`, the rack's builds as the
// estimate wants them, and the header strips' CPU shares. rack-component.js calls it from its add, patch-change,
// header and message paths only.
// GPLv3, owl-gen-patches (see ../LICENSE, ../ATTRIBUTIONS.md).
import { LIMIT, checkLoad, costOf, formatShare } from "./rack-budget.js";

/** The page's CPU state: `table` the parsed data/rack-cost.json (undefined until fetched, null when it could not be
 * fetched or read), `limit` the worklet's watchdog limit (its `budget` answer; null when the watchdog is off),
 * `last` the time (ms) of the last shown figures, `shown` the shares shown, by slot, and their sum. */
export const cpu = { table: undefined, limit: LIMIT, problem: null, last: -Infinity, shown: null, refused: null };

/** How often the header strips' figures change, ms (about once a second: the worklet's window, D148). */
export const SHOW_MS = 1000;

/** Fetch data/rack-cost.json once. A missing or broken file leaves `table` null (and `problem` saying why): the
 * estimate then never refuses (D156). */
export async function fetchCosts(url = "data/rack-cost.json") {
  if (cpu.table !== undefined) return cpu.table;
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const t = await r.json();
    if (!t || typeof t.costs !== "object") throw new Error("no costs in it");
    cpu.table = t;
  } catch (err) {
    cpu.table = null;
    cpu.problem = `no CPU estimate before a load (${url}: ${err.message || err}); the worklet's watchdog still applies`;
  }
  return cpu.table;
}

/** The worklet's `budget` answer: its limit is the estimate's too (D156). */
export function setBudget(m) {
  if (m && (m.limit === null || (Number.isFinite(m.limit) && m.limit > 0))) cpu.limit = m.limit;
}

const isBuild = (meter, slot) => !!(meter && meter.slots && meter.slots[slot] && meter.slots[slot].kind === "build");

/**
 * The rack's builds as rack-budget.js wants them, [{slot, model, route, cpu, age}], from the row's devices and the
 * worklet's last meter: a device whose build is loaded and in the meter has its measured share and age; one still
 * loading, not yet measured or with no meter (before Play) counts at its estimate (`young`).
 */
export function runningOf(row, meter) {
  const out = [];
  for (const s of row) {
    // an empty device (no patch, D212) costs nothing
    if (s.kind !== "device" || s.removed || (s.spec && s.spec.empty)) continue;
    const model = s.model.model, route = s.route;
    const mine = s.loaded && s.loaded.model === model && s.loaded.route === route && isBuild(meter, s.slot);
    out.push(mine ? { slot: s.slot, model, route, cpu: meter.slots[s.slot].cpu, age: meter.slots[s.slot].age }
      : { slot: s.slot, model, route, young: true });
  }
  return out;
}

/**
 * Whether the rack can take `build` ({model, route}; with `replaces`, a model or route change of that slot):
 * null when it can, else checkLoad's message. A missing table, a build the table lacks or the watchdog off never
 * refuse (D156). The last decision is kept in `cpu.refused` for the tests.
 */
export function refusal(row, meter, build, replaces = null) {
  const table = cpu.table;
  if (!table || cpu.limit === null || !costOf(table, build.model, build.route)) { cpu.refused = null; return null; }
  const r = checkLoad(table, { ...build, name: build.model }, runningOf(row, meter), { limit: cpu.limit, replaces });
  cpu.refused = r.ok ? null : { ...r, build };
  return r.ok ? null : r.message;
}

/** A header strip's CPU share: an element the page puts in a device's header (D157). */
export function cpuBadge(s) {
  const el = document.createElement("span");
  el.className = "head-cpu";
  el.dataset.act = "cpu";
  el.title = "this device's share of the audio thread (the worklet's meter, about once a second)";
  const x = cpu.shown && cpu.shown.slots[s.slot];
  el.textContent = cpuText(x);
  s.cpuEl = el;
  return el;
}

/** "CPU 12%", "CPU 1.8%", or "CPU -" with no figure. */
export function cpuText(x) {
  return Number.isFinite(x) ? `CPU ${formatShare(x)}` : "CPU -";
}

/** The rack's line: "CPU 14% of 70%" (the sum of the devices' shares shown, and the limit). */
export function rackText(sum) {
  const lim = cpu.limit === null ? "" : ` of ${formatShare(cpu.limit)}`;
  return Number.isFinite(sum) ? `CPU ${formatShare(sum)}${lim}` : `CPU -${lim}`;
}

/**
 * Show each device's share and the rack's sum, at most every SHOW_MS (or at once with `force`); `meter` null (the
 * rack stopped) shows "-". The figures are plain text, not a live region, so a screen reader reads them where they
 * are without a message every second (D157). The sum is the shown devices' (not the meter's `cpu`, which may still
 * count a build the page has just removed), so it is their total within rounding.
 */
export function showCpu(row, meter, { force = false, now = performance.now(), rackEl = document.getElementById("rackCpu") } = {}) {
  if (!force && now - cpu.last < SHOW_MS) return;
  cpu.last = now;
  const slots = {};
  let sum = 0, any = false;
  for (const s of row) {
    if (s.kind !== "device") continue;
    const x = isBuild(meter, s.slot) && Number.isFinite(meter.slots[s.slot].cpu) ? meter.slots[s.slot].cpu : null;
    if (x !== null) { slots[s.slot] = x; sum += x; any = true; }
    if (s.cpuEl) s.cpuEl.textContent = cpuText(x);
  }
  cpu.shown = { slots, sum: any ? sum : null };
  if (rackEl) {
    rackEl.textContent = rackText(any ? sum : null);
    rackEl.classList.toggle("over", any && cpu.limit !== null && sum > cpu.limit);
  }
}
