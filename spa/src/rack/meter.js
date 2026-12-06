// The level meters' colours. A meter is green until the signal comes near full scale, yellow from YELLOW_DB,
// orange from ORANGE_DB, and red only when the signal has gone above 0 dBFS (a peak over 1) within the last
// CLIP_HOLD_MS milliseconds; once that time has passed without another such peak, it is not red any more.
//
// A bar is not drawn in one colour: it is green up to YELLOW_DB, yellow from there to ORANGE_DB and orange (or red,
// while clipping) above that, so only the part of the bar over a threshold takes that threshold's colour (meterBands).

export const YELLOW_DB = -6;
export const ORANGE_DB = -3;
export const CLIP_HOLD_MS = 500;

/** A peak (linear, 1 is 0 dBFS) in dBFS. */
export const toDb = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);

/**
 * The colour of a meter showing `peak` at time `now` (ms): "green", "yellow", "orange" or "red". `clipAt` is the
 * time (ms) of the last peak over 1, or -Infinity; it is returned too, updated.
 */
export function meterColour(peak, now, clipAt = -Infinity) {
  if (peak > 1) clipAt = now;
  const db = toDb(peak);
  const colour = now - clipAt < CLIP_HOLD_MS ? "red" : db >= ORANGE_DB ? "orange" : db >= YELLOW_DB ? "yellow" : "green";
  return { colour, clipAt };
}

/** A level in dBFS as a fraction of a meter's scale, 0 at -60 dBFS and 1 at 0 dBFS. */
export const dbToFraction = (db) => Math.max(0, Math.min(1, (db + 60) / 60)) || 0;

/** The colours the parts of a bar take: each threshold's fraction of the scale (YELLOW_DB, ORANGE_DB). */
export const YELLOW_AT = dbToFraction(YELLOW_DB);
export const ORANGE_AT = dbToFraction(ORANGE_DB);

/**
 * The parts of a bar filled to `fill` (0..1 of the scale), bottom or left first: [{ colour, from, to }], from and
 * to as fractions of the scale. Green up to YELLOW_DB, yellow from YELLOW_DB to ORANGE_DB, orange above that, or red
 * above that when `clipping`. A part the bar does not reach is left out.
 */
export function meterBands(fill, clipping = false) {
  const edges = [[0, "green"], [YELLOW_AT, "yellow"], [ORANGE_AT, clipping ? "red" : "orange"]];
  const bands = [];
  edges.forEach(([from, colour], i) => {
    const to = i + 1 < edges.length ? edges[i + 1][0] : 1;
    if (fill > from) bands.push({ colour, from, to: Math.min(to, fill) });
  });
  return bands;
}
