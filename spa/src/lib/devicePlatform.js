// Which build platform a connected device needs: 'OWL2', 'OWL3' or null when it cannot be told.
//
// OpenWare reports a firmware string that carries the product ("OWL Modular v21.2"), and the port is
// named OWL-*. A product name decides; a port name such as OWL-MIDI-1 does not, so those devices are
// asked about (the answer is kept per connection, in the owlState `platform` field).
const OWL3_PRODUCTS = /\b(OWL3|Genius|Xibeca)\b/i;
const OWL2_PRODUCTS = /\b(OWL1|OWL2|Pedal|Modular|Magus|Wizard|Alchemist|Witch|Lich)\b/i;

export const PLATFORMS = ['OWL2', 'OWL3'];

export function detectPlatform(...texts) {
  const text = texts.filter(Boolean).join(' ');
  const owl3 = OWL3_PRODUCTS.test(text);
  const owl2 = OWL2_PRODUCTS.test(text);
  if (owl3 && !owl2) return 'OWL3';
  if (owl2 && !owl3) return 'OWL2';
  return null;
}

// OWL3 detection is off for now: every connected device is taken to be OWL2, so Load and Store send the OWL2 build,
// no device is asked about, and no OWL3 build is asked for (the API's on-demand OWL3 builds are off as well,
// ON_DEMAND_BUILDS). setOwl3Detection(true) turns it on (the tests of the detection use it).
let owl3Detection = false;
export const setOwl3Detection = on => { owl3Detection = !!on; };
export const owl3DetectionOn = () => owl3Detection;

// The platform of the target device in an owlState: the one the user chose, else the one its names say.
export function devicePlatform(owlState) {
  if (!owlState || !owlState.isConnected) return null;
  if (!owl3Detection) return 'OWL2';
  if (owlState.platform) return owlState.platform;
  const target = (owlState.connections || []).find(c => c.id === owlState.targetId);
  return detectPlatform(target && target.name, owlState.firmWareVersion);
}
