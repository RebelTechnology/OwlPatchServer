// The tabs of the patch page. The active tab is the location hash (#Play). The Device and
// Emulate tabs became Play and Source became Code; links to the old names keep working.
export const TABS = ['About', 'Play', 'Code'];

const LEGACY = { Device: 'Play', Emulate: 'Play', Source: 'Code' };

// The tab named by a location hash ('#Emulate', 'Code', ...), or null when it names none.
export function tabFromHash(hash) {
  const name = String(hash || '').replace(/^#/, '');
  if (TABS.includes(name)) return name;
  return LEGACY[name] || null;
}

export function isLegacyTabHash(hash) {
  return Object.prototype.hasOwnProperty.call(LEGACY, String(hash || '').replace(/^#/, ''));
}
