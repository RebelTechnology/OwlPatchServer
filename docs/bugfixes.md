# Bug fixes

Every bug fix made while moving the patch library, with what was wrong and the commit.

- `lib/owlCmd.js` imported a named export (`availableParameterIds`) that does not exist and never used it;
  `lib/index.js` re-exported a default that `owlCmd.js` does not have. Babel let both through as `undefined`.
  Fixed in "Replace webpack 1, Babel 6 and karma with Vite".
- `SearchInput.spec.js` used an undefined `SET_PATCHLIST_SEARCH_TERM`; fixed in "Port the unit tests to Vitest,
  add tests for the dev proxy".
- The Source tab of every patch page crashed (React error #130, "element type is invalid: got object"):
  `react-ace` 3 is CommonJS with `exports.default`, and because `spa/package.json` is `"type": "module"`
  the bundler imports CommonJS as Node does, so `import AceEditor from 'react-ace'` gave the `exports`
  object. Fixed in "Fix the Source tab: unwrap react-ace's CommonJS default export".
- A patch page opened with a tab in its URL (`/patch/<name>#Source`, as the tabs link) threw
  `ReferenceError: _ is not defined` and rendered nothing; the Edit button had the same call.
  `PatchDetailsPage` passed a bare `_` as an unused argument, which only worked because WordPress
  loads underscore.js as a global. Fixed in "Fix patch pages opened with a #tab: do not rely on
  WordPress's global _".
- On the device page with no device connected, switching between the Patches and Resources tabs threw
  `TypeError: Cannot read properties of undefined (reading 'send')`: `DevicePage` asked the device for
  its lists over a MIDI output that does not exist. The lists only show when a device is connected.
  Fixed in "Fix the device page tabs without a device: only ask a connected device".
