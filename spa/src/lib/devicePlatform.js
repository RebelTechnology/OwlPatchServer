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

// The platform of the target device in an owlState: the one the user chose, else the one its names say.
export function devicePlatform(owlState) {
  if (!owlState || !owlState.isConnected) return null;
  if (owlState.platform) return owlState.platform;
  const target = (owlState.connections || []).find(c => c.id === owlState.targetId);
  return detectPlatform(target && target.name, owlState.firmWareVersion);
}
