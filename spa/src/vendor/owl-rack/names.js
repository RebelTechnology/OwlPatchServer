// owl-gen-patches web page (DEL6): readable names and the order of the OwlProgram ids (issue 2470592c).
// GPLv3, owl-gen-patches (see ../LICENSE, ../ATTRIBUTIONS.md).
//
// OwlProgram numbers its parameters A..H (0..7), then AA..AH (8..15), BA..BH, CA..CH, DA..DH (16..39), and its
// buttons PUSHBUTTON 1, GREEN_BUTTON 2, RED_BUTTON 3, BUTTON_A..BUTTON_H 4..11 (OpenWareMidiControl.h). The
// page shows "Parameter AA", "Button A", "Pushbutton", never PARAMETER_AA, BUTTON_A or GenPatch's ButtonA, and
// sorts its tables in that order: the parameters by number, then the buttons by number.

const LETTERS = "ABCDEFGH";
const SPECIAL = { 1: "Pushbutton", 2: "Green button", 3: "Red button" };
const SPECIAL_IDS = { PUSHBUTTON: 1, GREEN_BUTTON: 2, RED_BUTTON: 3 };

/** The OwlProgram number of a parameter id ("A", "AA", "PARAMETER_DH"), or -1. */
export function paramNumber(id) {
  const s = String(id).replace(/^PARAMETER_/, "");
  if (/^[A-H]$/.test(s)) return LETTERS.indexOf(s);
  const m = /^([A-D])([A-H])$/.exec(s);
  return m ? 8 * (1 + "ABCD".indexOf(m[1])) + LETTERS.indexOf(m[2]) : -1;
}

/** The OwlProgram number of a button id ("BUTTON_A", GenPatch's "ButtonA", "PUSHBUTTON", 4), or -1. */
export function buttonNumber(id) {
  if (typeof id === "number") return id;
  const s = String(id);
  if (s in SPECIAL_IDS) return SPECIAL_IDS[s];
  if (s === "Push") return 1;
  const m = /^(?:BUTTON_|Button ?)([A-H])$/.exec(s);
  return m ? 4 + LETTERS.indexOf(m[1]) : -1;
}

/** "Button A" for a button number (4) or id; "Pushbutton", "Green button", "Red button". */
export function buttonName(id) {
  const n = buttonNumber(id);
  return SPECIAL[n] || (n >= 4 && n < 12 ? `Button ${LETTERS[n - 4]}` : String(id));
}

/** "Parameter AA" for "AA" or "PARAMETER_AA". */
export function paramName(id) {
  const s = String(id).replace(/^PARAMETER_/, "");
  return paramNumber(s) >= 0 ? `Parameter ${s}` : String(id);
}

/** The readable name of any OwlProgram id: a parameter ("A", "PARAMETER_F") or a button ("BUTTON_B", 5). */
export function idName(id) {
  return typeof id !== "number" && paramNumber(id) >= 0 ? paramName(id) : buttonName(id);
}

/** The sort key of an id: the parameters in OwlProgram order, then the buttons by number, then the rest. */
export function idOrder(id) {
  if (typeof id !== "number") {
    const p = paramNumber(id);
    if (p >= 0) return p;
  }
  const b = buttonNumber(id);
  return b >= 0 ? 100 + b : 1000;
}

/** `list` sorted by the OwlProgram id `key(item)` gives (stable: equal ids keep their order). */
export function byId(list, key) {
  return list.map((x, i) => [x, i]).sort((a, b) => idOrder(key(a[0])) - idOrder(key(b[0])) || a[1] - b[1]).map((e) => e[0]);
}
