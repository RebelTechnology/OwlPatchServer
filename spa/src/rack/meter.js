// The level meters' colours. A meter is green until the signal comes near full scale, yellow from YELLOW_DB,
// orange from ORANGE_DB, and red only when the signal has gone above 0 dBFS (a peak over 1) within the last
// CLIP_HOLD_MS milliseconds; once that time has passed without another such peak, it is not red any more.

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
