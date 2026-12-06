// The licences offered on the patch editor (DEL18). The field is free form: these are suggestions, stored as
// SPDX identifiers (what tools/licence-analysis proposes). The default for a new patch is set by the API
// (api/lib/licence.js); api/test/publish-check-sync.test.js checks it is in this list.
export const DEFAULT_LICENCE = 'GPL-3.0-only';

export const LICENCES = [
  { value: 'GPL-3.0-only', label: 'GPL v3' },
  { value: 'GPL-3.0-or-later', label: 'GPL v3 or later' },
  { value: 'GPL-2.0-only', label: 'GPL v2' },
  { value: 'LGPL-3.0-or-later', label: 'LGPL v3 or later' },
  { value: 'AGPL-3.0-or-later', label: 'AGPL v3 or later' },
  { value: 'MIT', label: 'MIT' },
  { value: 'ISC', label: 'ISC' },
  { value: 'BSD-2-Clause', label: 'BSD 2-clause' },
  { value: 'BSD-3-Clause', label: 'BSD 3-clause' },
  { value: 'Apache-2.0', label: 'Apache 2.0' },
  { value: 'MPL-2.0', label: 'Mozilla Public License 2.0' },
  { value: 'Zlib', label: 'zlib' },
  { value: 'CC0-1.0', label: 'CC0 (public domain)' },
  { value: 'CC-BY-4.0', label: 'Creative Commons Attribution 4.0' },
  { value: 'CC-BY-SA-4.0', label: 'Creative Commons Attribution-ShareAlike 4.0' },
  { value: 'CC-BY-NC-4.0', label: 'Creative Commons Attribution-NonCommercial 4.0' },
  { value: 'CC-BY-NC-SA-4.0', label: 'Creative Commons Attribution-NonCommercial-ShareAlike 4.0' },
  { value: 'CC-BY-ND-4.0', label: 'Creative Commons Attribution-NoDerivatives 4.0' },
  { value: 'CC-BY-NC-ND-4.0', label: 'Creative Commons Attribution-NonCommercial-NoDerivatives 4.0' },
];

// The licence as shown on the patch page; empty when the patch has none (nothing is shown then).
export const licenceLabel = value => {
  if (!value) {
    return '';
  }
  const known = LICENCES.find(l => l.value === value);
  return known ? `${known.label} (${known.value})` : value;
};
